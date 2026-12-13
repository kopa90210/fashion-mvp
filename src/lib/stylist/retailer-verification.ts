import 'server-only'
import { qaModeEnabled } from '@/src/lib/config/pilot'
import {createHash} from 'node:crypto'
import {readCatalog,type Product} from './catalog'
import {adultLead} from './fashion-quality'
import {normalizeLeads,type RetailerLead,type RetailerVerification} from './product-discovery'
import type {Collection,Intent} from './intent'

type Obj=Record<string,unknown>
const object=(v:unknown):v is Obj=>!!v&&typeof v==='object'&&!Array.isArray(v)
const roles={base_layer:/\b(shirt|shirts|t-shirt|polo|blouse|sweater|top)\b/i,bottom:/\b(trousers|pants|chinos|jeans)\b/i,one_piece:/\b(dress|jumpsuit)\b/i,footwear:/\b(shoes|sneakers|loafers|boots)\b/i,outerwear:/\b(jacket|coat|blazer|overshirt)\b/i}
export function productFromHtml(html:string,lead:RetailerLead,intent:Intent,collection:Collection,now=Date.now(),reject:(reason:string)=>void=()=>{}):Product|null {
 if(!intent.role||!intent.budget||!normalizeLeads({results:[lead]}).length){reject('invalid_input');return null}
 const nodes:Obj[]=[]
 for(const m of html.matchAll(/<script\b[^>]*type\s*=\s*["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script\s*>/gi)){
  try{
   const v:unknown=JSON.parse(m[1]);const roots=Array.isArray(v)?v:[v]
   for(const x of roots)if(object(x)){nodes.push(x);if(Array.isArray(x['@graph']))nodes.push(...x['@graph'].filter(object))}
  }catch{/* malformed markup is not evidence */}
 }
 const products=nodes.filter(n=>n['@type']==='Product'||(Array.isArray(n['@type'])&&n['@type'].includes('Product')))
 if(products.length!==1){reject(products.length?'ambiguous_product':'missing_product_jsonld');return null}
 const p=products[0]
 if(typeof p.name!=='string'||!adultLead(p.name,lead.url,collection,intent.role)||!roles[intent.role].test(p.name)||p.name.length>100){reject('product_category_or_name');return null}
 // Require explicit collection evidence, not the search query.
 const gender=typeof p.audience==='object'&&object(p.audience)?p.audience.suggestedGender:null
 const evidence=String(gender??'')+' '+p.name
 const male=/\b(male|men|man|men's|mens)\b/i.test(evidence)
 const female=/\b(female|women|woman|women's|womens)\b/i.test(evidence)
 if(collection==='masculine'?(!male||female):(!female||male)){reject('collection_evidence');return null}
 const offers=Array.isArray(p.offers)?p.offers:[p.offers]
 const exact=offers.filter(object).filter(o=>o['@type']==='Offer'&&o.url===lead.url)
 const unavailable=new Set(['https://schema.org/OutOfStock','https://schema.org/SoldOut','https://schema.org/Discontinued'])
 if(exact.length&&exact.every(o=>typeof o.availability==='string'&&unavailable.has(o.availability))){
  reject('confirmed_unavailable');return null
 }
 const eligible=exact.filter(o=>o.priceCurrency==='EGP'&&o.availability==='https://schema.org/InStock')
 const prices=eligible.map(o=>typeof o.price==='number'?o.price:typeof o.price==='string'&&/^\d+(\.\d{1,2})?$/.test(o.price)?Number(o.price):NaN)
 if(!prices.length){reject('missing_exact_egp_instock_offer');return null}
 if(prices.some(v=>!Number.isFinite(v)||v<=0)||new Set(prices).size!==1){reject('ambiguous_price');return null}
 if(prices[0]>intent.budget){reject('over_budget');return null}
 const result=readCatalog(JSON.stringify([{id:createHash('sha256').update(lead.url).digest('hex').slice(0,32),title:p.name,url:lead.url,priceEgp:prices[0],currency:'EGP',stock:'in_stock',checkedAt:new Date(now).toISOString(),collection,role:intent.role,occasions:[intent.occasion],styleTags:{}}]),now)[0]
 if(!result){reject('catalog_validation');return null}
 const imageValue=Array.isArray(p.image)?p.image[0]:p.image
 let imageUrl:string|undefined
 if(typeof imageValue==='string'&&imageValue.length<=1000){
  try{
   const u=new URL(imageValue,lead.url)
   // Restrict direct browser image requests to retailer-owned domains or the retailer's documented CDN hostname.
   const allowed=u.hostname==='www.defacto.com.eg'||u.hostname==='dfcdn.defacto.com.tr'||u.hostname==='www.lcwaikiki.eg'||u.hostname==='concrete.store'
   if(allowed&&u.protocol==='https:'&&!u.username&&!u.password&&!u.port&&/\.(?:jpg|jpeg|png|webp)$/i.test(u.pathname))imageUrl=u.href
  }catch{/* no image is better than an untrusted URL */}
 }
 const material=typeof p.material==='string'&&/^[\p{L}\p{N} %,/().-]{1,80}$/u.test(p.material.trim())?p.material.trim():undefined
 return {...result,liveVerified:true,...(imageUrl?{imageUrl}:{}),...(material?{material}:{})}
}
export async function verifyRetailerOffers(leads:RetailerLead[],intent:Intent,collection:Collection,fetcher:typeof fetch=fetch){
 const evidence = await Promise.all(leads.map(async (lead,index) => {
  if (qaModeEnabled() || index >= 3) return { lead, product: null, verification: { state: 'discovered' } satisfies RetailerVerification }
  const checkedAt = new Date().toISOString()
  let state: RetailerVerification['state'] = 'unknown_availability'
  const reject = (reason: string) => {
   if (reason === 'confirmed_unavailable') state = 'unavailable'
   console.info(JSON.stringify({event:'stylist.retailer_rejected',retailer:lead.retailer,reason}))
  }
  const product = await inspect()
  const verification: RetailerVerification = { state: product ? 'verified_available' : state, checkedAt }
  return { lead, product, verification }

  async function inspect(): Promise<Product | null> {
  if(!normalizeLeads({results:[lead]}).length){reject('invalid_url');return null}
  try{
   const response=await fetcher(lead.url,{redirect:'error',cache:'no-store',signal:AbortSignal.timeout(3500),headers:{Accept:'text/html'}})
   if(!response.ok){reject('http_'+response.status);return null}
   if(!response.headers.get('content-type')?.includes('text/html')||!response.body){reject('non_html');return null}
   const reader=response.body.getReader();const decoder=new TextDecoder();let size=0,html=''
   try{for(;;){const {done,value}=await reader.read();if(done)break;size+=value.byteLength;if(size>1000000){await reader.cancel();reject('body_limit');return null}html+=decoder.decode(value,{stream:true})}html+=decoder.decode()}finally{reader.releaseLock()}
   return productFromHtml(html,lead,intent,collection,Date.now(),reject)
  }catch{reject('fetch_failed_or_redirect');return null}
  }
 }))
 return {
  products: evidence.flatMap(({product}) => product ? [product] : []),
  leads: evidence.map(({lead,verification}) => ({...lead,verification})),
 }
}

export async function verifyRetailerProducts(leads:RetailerLead[],intent:Intent,collection:Collection,fetcher:typeof fetch=fetch):Promise<Product[]>{
 return (await verifyRetailerOffers(leads,intent,collection,fetcher)).products
}
