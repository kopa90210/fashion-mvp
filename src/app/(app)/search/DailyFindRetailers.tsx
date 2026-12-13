'use client'

import { useEffect, useRef, useState } from 'react'
import type { EditorialBrief } from './daily-find-client'
import type { EditorialLanguage } from './daily-find-copy'
import styles from './editorial.module.css'

type Offer = { title: string; priceEgp: number; checkedAt: string }
type Lead = { title: string; url: string; retailer: string; offer: Offer | null }
type Status = 'idle' | 'loading' | 'ok' | 'error'
const brands: Record<string, string> = {
  'www.defacto.com.eg': 'DeFacto Egypt', 'www.lcwaikiki.eg': 'LC Waikiki Egypt',
}
function readLeads(raw: unknown, budget: number): Lead[] {
  if (!Array.isArray(raw)) return []
  return raw.slice(0, 5).flatMap((value: unknown) => {
    if (!value || typeof value !== 'object') return []
    const item = value as Partial<Lead>
    if (typeof item.title !== 'string' || typeof item.url !== 'string' || typeof item.retailer !== 'string') return []
    try {
      const url = new URL(item.url)
      if (url.protocol !== 'https:' || url.username || url.password || url.port || url.search || url.hash ||
          !Object.hasOwn(brands, url.hostname) || url.hostname !== item.retailer) return []
      const offer = item.offer
      const age = Date.now() - Date.parse(offer?.checkedAt ?? '')
      const checked = offer && typeof offer.title === 'string' && typeof offer.priceEgp === 'number' &&
        Number.isFinite(offer.priceEgp) && offer.priceEgp > 0 && offer.priceEgp <= budget &&
        Number.isFinite(age) && age >= 0 && age <= 48 * 60 * 60 * 1000
      return [{ title: item.title.slice(0, 160), url: url.href, retailer: item.retailer,
        offer: checked ? { title: offer.title.slice(0, 100), priceEgp: offer.priceEgp, checkedAt: offer.checkedAt } : null }]
    } catch { return [] }
  })
}

export default function DailyFindRetailers({ brief, language }: { brief: EditorialBrief; language: EditorialLanguage }) {
  const [collection, setCollection] = useState<'masculine' | 'feminine' | ''>('')
  const [status, setStatus] = useState<Status>('idle')
  const [leads, setLeads] = useState<Lead[]>([])
  const pending = useRef<AbortController | null>(null)
  useEffect(() => () => pending.current?.abort(), [])
  const ar = language === 'ar'
  const [exploreBudget, setExploreBudget] = useState(brief.limit?.toString() ?? '')
  const buy = brief.verdict === 'BUY' && !!brief.retailerDecisionId && !!brief.limit
  const budget = buy ? brief.limit : Number(exploreBudget)
  const validBudget = typeof budget === 'number' && Number.isInteger(budget) && budget > 0 && budget <= 100000
  async function search() {
    if (pending.current || !collection || !validBudget || !budget || status === 'ok') return
    const controller = new AbortController()
    pending.current = controller
    setStatus('loading')
    setLeads([])
    try {
      const res = await fetch(buy ? '/api/wardrobe/intelligence/retailers' : '/api/stylist', {
        method: 'POST', credentials: 'same-origin', cache: 'no-store',
        signal: AbortSignal.any([controller.signal, AbortSignal.timeout(buy ? 25000 : 90000)]),
        headers: { 'Content-Type': 'application/json', 'Idempotency-Key': crypto.randomUUID() },
        body: JSON.stringify(buy ? { occasion: brief.occasion, maximumBudgetEgp: budget, collection, decisionId: brief.retailerDecisionId } : { view: 'ask', question: 'Shop for a useful wardrobe addition for ' + (brief.occasion === 'going-out' ? 'going out' : brief.occasion), collection, budget }),
      })
      const data = await res.json()
      if (controller.signal.aborted) return
      if (!res.ok || (buy ? data?.status !== 'ok' : data?.discovery?.status !== 'ok')) { setStatus('error'); return }
      setLeads(readLeads(buy ? data.leads : data?.discovery?.leads, budget))
      setStatus('ok')
    } catch { if (!controller.signal.aborted) setStatus('error') }
    finally { if (pending.current === controller) pending.current = null }
  }
  if (brief.verdict === 'NEED_MORE_DATA' || brief.limit === 0) return null
  return (
    <section className={styles.evidence} aria-labelledby="daily-retailer-heading">
      <p className={styles.eyebrow}>{ar ? 'من الفكرة إلى المتجر' : 'FROM WARDROBE TO STORE'}</p>
      <h2 id="daily-retailer-heading">{buy ? (ar ? 'اعثر على القطعة المناسبة' : 'Find your missing piece') : (ar ? 'اكتشف ما يناسب أسلوبك' : 'Discover your style')}</h2>
      <p>{buy ? (ar ? 'نبحث عن القطعة المقترحة لدى متجرين في مصر.' : 'Find the proposed garment at two Egyptian retailers.') : (ar ? 'استكشف منتجات تناسب خزانتك دون أن يعني ذلك أنك تحتاج للشراء.' : 'Optional wardrobe-aware exploration, not a recommendation to buy.')}</p>
      <div className={styles.lookGrid}>
        {Object.entries(brands).map(([host, name]) => (
          <article key={host} className={styles.look}>
            <h3>{name}</h3>
            {status === 'ok' && leads.filter(lead => lead.retailer === host).length === 0 &&
              <p>{ar ? 'لم نجد صفحة مطابقة في البحث.' : 'No matching page found in this search.'}</p>}
            {leads.filter(lead => lead.retailer === host).map(lead => (
              <div key={lead.url} className="my-3 border-t pt-3">
                <a href={lead.url} target="_blank" rel="noopener noreferrer" className="inline-flex min-h-11 items-center underline underline-offset-4" dir="auto">{lead.offer?.title ?? lead.title}</a>
                {lead.offer ? <>
                  <p className="font-semibold">{new Intl.NumberFormat(ar ? 'ar-EG' : 'en-EG', { style: 'currency', currency: 'EGP' }).format(lead.offer.priceEgp)}</p>
                  <p className={styles.specFoot}>{ar ? 'السعر والتوفّر العام عند التحقق؛ المقاس غير مؤكد.' : 'Price and general stock checked; size not verified.'}</p>
                </> : <p className={styles.specFoot}>{ar ? 'نتيجة بحث غير مؤكدة' : 'Unverified search lead'}</p>}
              </div>
            ))}
          </article>
        ))}
      </div>
      {buy && !validBudget ? <p>{ar ? 'حدّد ميزانية أكبر من صفر ثم حدّث قرارك للبحث.' : 'Set a positive budget and refresh your decision to search.'}</p> :
        <div className="mt-4 space-y-3">
          {!buy && <label className="block">{ar ? "الميزانية بالجنيه" : "Budget (EGP)"}<input type="number" min="1" max="100000" step="1" value={exploreBudget} onChange={event => setExploreBudget(event.target.value)} disabled={status === "loading" || status === "ok"} className="ms-2 min-h-11 rounded-lg border bg-transparent px-2" /></label>}
          <label className="block">
            {ar ? 'مجموعة الملابس' : 'Shopping collection'}
            <select className="ms-2 min-h-11 rounded-lg border bg-transparent px-2" value={collection}
              disabled={status === 'loading' || status === 'ok'} onChange={event => {
                const value = event.target.value
                setCollection(value === 'masculine' || value === 'feminine' ? value : '')
              }}>
              <option value="">{ar ? 'اختر المجموعة' : 'Choose collection'}</option>
              <option value="masculine">{ar ? 'رجالي' : 'Men’s'}</option>
              <option value="feminine">{ar ? 'نسائي' : 'Women’s'}</option>
            </select>
          </label>
          <button type="button" className={styles.primary} disabled={!collection || !validBudget || status === 'loading' || status === 'ok'} onClick={() => void search()}>
            {status === 'loading' ? (ar ? 'جارٍ البحث…' : 'Searching both brands…') :
              status === 'error' ? (ar ? 'حاول مجددًا' : 'Retry search') : (ar ? 'ابحث في المتجرين' : 'Search both brands')}
          </button>
        </div>}
      <p role="status">{status === 'error' ? (ar ? 'البحث غير متاح الآن. يمكنك تحديث القرار أو المحاولة لاحقًا.' : 'Search is unavailable. Refresh the decision or try again later.') :
        status === 'ok' ? (ar ? 'اكتمل البحث.' : 'Search completed.') : ''}</p>
      <p className={styles.specFoot}>{ar ? 'تحقّق من السعر والمقاس والتوفّر لدى المتجر. أمثلة التنسيق تخص المواصفات المقترحة وليست المنتج بعينه.' : 'Confirm current price, size and availability before buying. Outfit examples apply to the proposed specification, not the individual product.'}</p>
    </section>
  )
}
