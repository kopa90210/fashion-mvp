'use client'

import { useEffect, useRef, useState } from 'react'
import { ArrowUpRight, Search, LoaderCircle } from 'lucide-react'
import type { EditorialBrief } from './daily-find-client'
import type { EditorialLanguage } from './daily-find-copy'
import styles from './editorial.module.css'

type Offer = { title: string; priceEgp: number; checkedAt: string }
type Lead = { title: string; url: string; retailer: string; offer: Offer | null }
type Status = 'idle' | 'loading' | 'ok' | 'error' | 'disabled' | 'refresh' | 'rate-limited'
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
    if (pending.current || !collection || !validBudget || !budget) return
    const controller = new AbortController()
    pending.current = controller
    setStatus('loading')
    setLeads([])
    try {
      const res = await fetch('/api/wardrobe/intelligence/retailers', {
        method: 'POST', credentials: 'same-origin', cache: 'no-store',
        signal: AbortSignal.any([controller.signal, AbortSignal.timeout(25000)]),
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ occasion: brief.occasion, maximumBudgetEgp: budget, collection,
          ...(buy ? { decisionId: brief.retailerDecisionId } : { mode: 'explore' }),
        }),
      })
      if (controller.signal.aborted) return
      if (!res.ok) {
        setStatus(res.status === 404 ? 'disabled' : res.status === 409 ? 'refresh' : res.status === 429 ? 'rate-limited' : 'error')
        return
      }
      const data = await res.json()
      if (controller.signal.aborted) return
      if (data?.status !== 'ok') { setStatus(data?.status === 'disabled' ? 'disabled' : 'error'); return }
      setLeads(readLeads(data.leads, budget))
      setStatus('ok')
    } catch { if (!controller.signal.aborted) setStatus('error') }
    finally { if (pending.current === controller) pending.current = null }
  }
  if (brief.verdict === 'NEED_MORE_DATA' || brief.limit === 0) return null
  return (
    <section className={styles.evidence} aria-labelledby="daily-retailer-heading">
      <h2 id="daily-retailer-heading">{buy ? (ar ? 'اكتشف قطعًا جديدة' : 'Discover new pieces') : (ar ? 'اكتشف قطعًا تناسبك' : 'Discover your style')}</h2>
      <p>{buy ? (ar ? 'اكتشف القطعة المقترحة.' : 'Explore the suggested piece.') : (ar ? 'قطع تكمل أسلوبك، والشراء اختياري.' : 'Explore pieces that complement your wardrobe.')}</p>
      {buy && !validBudget ? <p>{ar ? 'حدّد ميزانية أكبر من صفر ثم حدّث قرارك للبحث.' : 'Set a positive budget and refresh your decision to search.'}</p> :
        <div className={styles.discoveryControls}>
          {!buy && <label className={styles.controlLabel}>{ar ? "الميزانية بالجنيه" : "Budget (EGP)"}<input type="number" min="1" max="100000" step="1" value={exploreBudget} onChange={event => { setExploreBudget(event.target.value); setLeads([]); setStatus('idle') }} disabled={status === "loading"} className={styles.controlInput} /></label>}
          <label className={styles.controlLabel}>
            {ar ? 'مجموعة الملابس' : 'Shopping collection'}
            <select className={styles.controlInput} value={collection}
              disabled={status === 'loading'} onChange={event => {
                const value = event.target.value
                setCollection(value === 'masculine' || value === 'feminine' ? value : ''); setLeads([]); setStatus('idle')
              }}>
              <option value="">{ar ? 'اختر المجموعة' : 'Choose collection'}</option>
              <option value="masculine">{ar ? 'رجالي' : 'Men’s'}</option>
              <option value="feminine">{ar ? 'نسائي' : 'Women’s'}</option>
            </select>
          </label>
          <button type="button" className={styles.discoverButton} disabled={!collection || !validBudget || status === 'loading' || status === 'disabled' || status === 'refresh'} onClick={() => void search()}>
            {status === 'loading' ? <LoaderCircle size={17} className={styles.spinner} aria-hidden="true" /> : <Search size={17} aria-hidden="true" />}
            {status === 'loading' ? (ar ? 'جارٍ البحث…' : 'Finding pieces…') :
              status === 'error' ? (ar ? 'حاول مجددًا' : 'Retry search') : (ar ? 'اكتشف القطع' : 'Discover pieces')}
          </button>
        </div>}
      {leads.length > 0 && <div className={styles.productGrid}>
        {leads.map(lead => (
          <article key={lead.url} className={styles.productCard}>
              <div>
                <h3 dir="auto" title={lead.offer?.title ?? lead.title}>{(lead.offer?.title ?? lead.title).replace(/\s*[-|]\s*(?:LC Waikiki|DeFacto)(?: Egypt)?\s*$/i, "").replace(/\s*-?\s*[A-Z0-9]{6,}-[A-Z0-9]{2,}\s*$/i, "")}</h3>
                {lead.offer ? <>
                  <p className="font-semibold">{new Intl.NumberFormat(ar ? 'ar-EG' : 'en-EG', { style: 'currency', currency: 'EGP' }).format(lead.offer.priceEgp)}</p>
                  <p className={styles.productMeta}>{ar ? 'المقاس غير مؤكد' : 'Size not verified'}</p>
                </> : <p className={styles.productMeta}>{ar ? 'السعر والتوفّر غير مؤكدين' : 'Price & availability unverified'}</p>}
              </div>
              <a className={styles.productLink} href={lead.url} target="_blank" rel="noopener noreferrer">{ar ? "عرض القطعة" : "View piece"} <ArrowUpRight size={16} aria-hidden="true" /></a>
          </article>
        ))}
      </div>}
      <p role="status">{status === 'disabled' ? (ar ? 'البحث في المتاجر غير مفعّل في هذه النسخة.' : 'Retailer search is disabled in this preview.') :
        status === 'refresh' ? (ar ? 'حدّث قرار دولابك قبل البحث مرة أخرى.' : 'Refresh your wardrobe decision before searching again.') :
        status === 'rate-limited' ? (ar ? 'وصلت إلى حدّ البحث. حاول لاحقًا.' : 'Search limit reached. Try again later.') :
        status === 'error' ? (ar ? 'البحث في المتاجر غير متاح الآن. حاول لاحقًا.' : 'Retailer search is temporarily unavailable. Try again later.') :
        status === 'ok' && !leads.length ? (ar ? 'لم نجد قطعًا مطابقة. جرّب البحث مرة أخرى أو غيّر الميزانية.' : 'No matching pieces found. Try again or change your budget.') : ''}</p>
      {leads.length > 0 && <p className={styles.specFoot}>{ar ? 'تحقّق من التفاصيل لدى المتجر. التنسيقات تخص القطعة المقترحة، لا المنتج بعينه.' : 'Check details at the store. Looks illustrate the proposed piece, not the exact product.'}</p>}
    </section>
  )
}
