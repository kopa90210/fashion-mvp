'use client'

import { useEffect, useRef, useState, type FormEvent } from 'react'
import Link from 'next/link'
import { ArrowUpRight, ChevronDown, LoaderCircle } from 'lucide-react'
import type { WardrobeItem } from '@/src/lib/outfit/engine'
import type { Occasion } from '@/src/lib/stylist/intent'
import DailyFindFeedback from './DailyFindFeedback'
import DailyFindRetailers from './DailyFindRetailers'
import { EditorialDecisionCard } from './DailyFindDecisionView'
import { requestDailyFind, type DailyFindProblem, type EditorialBrief } from './daily-find-client'
import { editorialCopy, type EditorialLanguage } from './daily-find-copy'
import styles from './editorial.module.css'

type Status =
  | { state: 'idle' | 'loading' }
  | { state: 'result'; brief: EditorialBrief; garments: WardrobeItem[] }
  | { state: 'problem'; problem: DailyFindProblem }

export default function EditorialDailyFinds({ enabled, initialBudget, initialLanguage, loadGarments }: {
  enabled: boolean
  initialBudget?: number
  initialLanguage: EditorialLanguage
  loadGarments: (ids: readonly string[]) => Promise<WardrobeItem[]>
}) {
  const [language, setLanguage] = useState(initialLanguage)
  const [occasion, setOccasion] = useState<Occasion | ''>('')
  const [budget, setBudget] = useState(initialBudget?.toString() ?? '')
  const [status, setStatus] = useState<Status>(enabled ? { state: 'idle' } : { state: 'problem', problem: 'disabled' })
  const request = useRef<AbortController | null>(null)
  const form = useRef<HTMLFormElement>(null)
  const copy = editorialCopy[language]
  const loading = status.state === 'loading'
  const canRun = enabled && !(status.state === 'problem' && status.problem === 'disabled')
  const amount = budget === '' ? undefined : Number(budget)
  const currency = new Intl.NumberFormat(language === 'ar' ? 'ar-EG' : 'en-EG', {
    style: 'currency', currency: 'EGP', maximumFractionDigits: 0, minimumFractionDigits: 0,
  })

  useEffect(() => () => request.current?.abort(), [])

  async function run(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!canRun || request.current) return
    const controller = new AbortController()
    request.current = controller
    setStatus({ state: 'loading' })
    try {
      const result = await requestDailyFind({
        occasion: occasion || undefined, maximumBudgetEgp: amount,
      }, crypto.randomUUID(), controller.signal)
      if (controller.signal.aborted) return
      if ('problem' in result) {
        setStatus({ state: 'problem', problem: result.problem })
        return
      }
      const ids = [...new Set(result.brief.sample.looks.flat())]
      const garments = ids.length ? await new Promise<WardrobeItem[]>(resolve => {
        const deadline = window.setTimeout(() => resolve([]), 5_000)
        void loadGarments(ids).then(resolve, () => resolve([])).finally(() => window.clearTimeout(deadline))
      }) : []
      if (!controller.signal.aborted) setStatus({ state: 'result', brief: result.brief, garments })
    } catch {
      if (!controller.signal.aborted) setStatus({ state: 'problem', problem: 'unavailable' })
    } finally {
      if (request.current === controller) request.current = null
    }
  }

  return (
    <div className={styles.surface} lang={language} dir={language === 'ar' ? 'rtl' : 'ltr'}>
      <main className={styles.page}>
        <header className={styles.masthead}>
          <div><p className={styles.eyebrow}>{language === 'ar' ? 'اختيارات من أجلك' : 'YOUR PERSONAL EDIT'}</p><h1>{copy.title}</h1><p>{copy.subtitle}</p></div>
          <div className={styles.languages} role="group" aria-label={copy.language}>
            <button type="button" lang="en" aria-pressed={language === 'en'} onClick={() => setLanguage('en')}>EN</button>
            <button type="button" lang="ar" aria-pressed={language === 'ar'} onClick={() => setLanguage('ar')}>العربية</button>
          </div>
        </header>
        <form ref={form} onSubmit={run}>
          <details className={styles.preferences} open={status.state === 'idle'}>
            <summary>
              <span>{copy.preferences}</span>
              <span className={styles.summaryValue}>{amount === undefined ? copy.noLimit : currency.format(amount)}</span>
              <ChevronDown size={16} aria-hidden="true" />
            </summary>
            <fieldset disabled={!canRun || loading}>
              <label>{copy.occasion}
                <select value={occasion} onChange={event => setOccasion(event.target.value as Occasion | '')}>
                  <option value="">{copy.usual}</option>
                  <option value="everyday">{copy.everyday}</option><option value="work">{copy.work}</option>
                  <option value="going-out">{copy['going-out']}</option>
                </select>
              </label>
              <label>{copy.cap}
                <input type="number" min="0" max="100000" step="1" inputMode="numeric" value={budget}
                  onChange={event => setBudget(event.target.value)} placeholder={copy.noLimit} />
              </label>
            </fieldset>
          </details>
          {canRun && status.state !== 'result' && (
            <button className={styles.primary} type="button" onClick={() => form.current?.requestSubmit()} disabled={loading}>
              {loading ? <><LoaderCircle className={styles.spinner} size={16} aria-hidden="true" />{copy.loading}</>
                : <>{status.state === 'problem' ? copy.retry : copy.run}<ArrowUpRight size={16} aria-hidden="true" /></>}
            </button>
          )}
        </form>
        <div aria-busy={loading}>
          {status.state === 'idle' && <section className={styles.empty}><p className={styles.eyebrow}>{language === 'ar' ? 'دولابك أولاً' : 'WARDROBE FIRST'}</p><h2>{language === 'ar' ? 'قطعة واحدة، إمكانيات أكثر' : 'One piece. More possibilities.'}</h2><p>{copy.start}</p><p>{language === 'ar' ? 'اكتشف تنسيقات من قطعك قبل البحث عن قطعة جديدة.' : 'See what you can wear now, and discover a useful addition only when your wardrobe supports it.'}</p></section>}
          {status.state === 'loading' && <div className={styles.skeleton} aria-hidden="true" />}
          {status.state === 'problem' && (
            <section className={styles.empty}>
              <h2>{copy[status.problem]}</h2>
              {status.problem === 'sign-in' && <Link href="/login">{copy.login}</Link>}
            </section>
          )}
          {status.state === 'result' && <>
          <EditorialDecisionCard
            brief={status.brief} garments={status.garments} language={language} onRefresh={() => form.current?.requestSubmit()}
          />
          <DailyFindRetailers key={status.brief.retailerDecisionId ?? JSON.stringify([status.brief.verdict, status.brief.occasion, status.brief.limit])} brief={status.brief} language={language} />
          {status.brief.feedback && <DailyFindFeedback key={status.brief.feedback.decisionId}
            reference={status.brief.feedback} verdict={status.brief.verdict} language={language} />}
        </>}
        </div>
        <span className="sr-only" role="status">
          {loading ? copy.loading : status.state === 'problem' ? copy[status.problem]
            : status.state === 'result' ? { BUY: copy.buy, RESTYLE: copy.restyle, NO_BUY: copy.noBuy, NEED_MORE_DATA: copy.more }[status.brief.verdict] : ''}
        </span>
      </main>
    </div>
  )
}
