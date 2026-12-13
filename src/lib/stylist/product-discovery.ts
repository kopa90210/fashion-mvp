import 'server-only'
import {isAuthorizedPilot,isQaMode} from '@/src/lib/config/environment'
import type { Intent, Collection } from './intent'
import {validateCriteria,type PurchaseCriteria} from './purchase-criteria'
import { adultLead } from './fashion-quality'

export const pilotRetailerHosts = ['www.defacto.com.eg','www.lcwaikiki.eg'] as const
const hosts = pilotRetailerHosts
export type RetailerLead = { title:string; url:string; retailer:string }
export type RetailerVerification =
 | { state: 'discovered' }
 | { state: 'verified_available' | 'unavailable' | 'unknown_availability' | 'stale_verification'; checkedAt: string }
export type Discovery = { status:'ok'|'unavailable'|'disabled'; leads:(RetailerLead & { verification?: RetailerVerification })[] }
export function currentRetailerVerification(verification: RetailerVerification | undefined, now = Date.now()): RetailerVerification {
 if (!verification || verification.state === 'discovered') return { state: 'discovered' }
 const age = now - Date.parse(verification.checkedAt)
 return !Number.isFinite(age) || age < 0 || age > 48 * 60 * 60 * 1000
  ? { ...verification, state: 'stale_verification' }
  : verification
}
const categories = {base_layer:'shirts tops',bottom:'trousers chinos',one_piece:'dresses jumpsuits',footwear:'shoes',outerwear:'jackets coats'} as const
export function discoveryQuery(intent:Intent,collection:Collection,criteria?:PurchaseCriteria|null):string {
 const safe=intent.role&&criteria?validateCriteria(criteria,intent.role):null
 return [collection==='masculine'?'men':'women', safe?.subtype??(intent.role?categories[intent.role]:'clothing'), safe?.color, 'Egypt', 'EGP'].filter(Boolean).join(' ')
}
export function normalizeLeads(raw:unknown, intent?:Intent, collection?:Collection):RetailerLead[] {
 if(!raw||typeof raw!=='object'||!('results' in raw)||!Array.isArray(raw.results))return []
 const found=new Map<string,RetailerLead>()
 for(const entry of raw.results.slice(0,8)){
  if(!entry||typeof entry!=='object'||typeof entry.url!=='string'||entry.url.length>500||typeof entry.title!=='string')continue
  let u:URL
  try{u=new URL(entry.url)}catch{continue}
  if(u.protocol!=='https:'||u.username||u.password||u.port||u.search||u.hash||!hosts.some(h=>h===u.hostname))continue
  if(/%(?:2f|5c|00|2e)/i.test(u.pathname))continue
  // Require known product-shaped paths; do not accept search/category pages.
  const productPath=/(?:^|\/)[^/]+-\d{5,}\/?$/i.test(u.pathname)
  if(!productPath||/(?:^|\/)(?:login|account|cart|checkout|redirect|search|collections|category|categories)(?:\/|$)/i.test(u.pathname))continue
  const title=entry.title.trim().slice(0,160)
  if(!title||found.has(u.href)||(intent&&collection&&!adultLead(title,u.href,collection,intent.role)))continue
  found.set(u.href,{title,url:u.href,retailer:u.hostname})
 }
 return [...found.values()].slice(0,5)
}
export function discoveryEnabled(env:Readonly<Record<string,string|undefined>>=process.env):boolean {
 return !isQaMode(env)&&isAuthorizedPilot(env)&&!!env.TAVILY_API_KEY
}
export async function discoverRetailerLeads(intent:Intent,collection:Collection,fetcher:typeof fetch=fetch,criteria?:PurchaseCriteria|null):Promise<Discovery>{
 if(!discoveryEnabled()||intent.mode!=='shop'||!intent.budget||intent.budget<1)return {status:'disabled',leads:[]}
 try{
  const res=await fetcher('https://api.tavily.com/search',{method:'POST',redirect:'error',cache:'no-store',signal:AbortSignal.timeout(5000),headers:{Authorization:'Bearer '+process.env.TAVILY_API_KEY,'Content-Type':'application/json'},body:JSON.stringify({query:discoveryQuery(intent,collection,criteria),search_depth:'basic',auto_parameters:false,max_results:8,include_domains:hosts,include_answer:false,include_raw_content:false})})
  if(!res.ok){console.info(JSON.stringify({event:'stylist.discovery',status:'provider_error',httpStatus:res.status}));return {status:'unavailable',leads:[]}}
  const raw: unknown = await res.json()
  const rawCount = raw && typeof raw === 'object' && 'results' in raw && Array.isArray(raw.results) ? raw.results.length : 0
  const leads=normalizeLeads(raw,intent,collection)
  console.info(JSON.stringify({event:'stylist.discovery',status:'ok',rawCount,count:leads.length}))
  return {status:'ok',leads}
 }catch{console.info(JSON.stringify({event:'stylist.discovery',status:'unavailable'}));return {status:'unavailable',leads:[]}}
}
