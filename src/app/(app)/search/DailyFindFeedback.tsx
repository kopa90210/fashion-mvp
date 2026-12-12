'use client'

import { useEffect, useRef, useState } from 'react'
import type { DailyFindDecision } from '@/src/lib/wardrobe-intelligence/contracts'
import type { DailyFindFeedbackEvent } from '@/src/lib/wardrobe-intelligence/feedback-contract'
import { submitDailyFindFeedback, type FeedbackReference } from './daily-find-client'
import type { EditorialLanguage } from './daily-find-copy'
import styles from './editorial.module.css'

type Event = Exclude<DailyFindFeedbackEvent, 'decision_viewed' | 'outfit_accepted'>
const labels = {
  en: { heading: 'Was this useful?', helpful: 'Helpful', not_helpful: 'Not helpful', already_owned: 'I own something similar',
    purchase_intent: 'I’d look for this', saved: 'Feedback recorded.', error: 'Couldn’t record feedback. Try again.' },
  ar: { heading: 'هل كان هذا مفيدًا؟', helpful: 'مفيد', not_helpful: 'غير مفيد', already_owned: 'لدي قطعة مشابهة',
    purchase_intent: 'سأبحث عن هذه القطعة', saved: 'تم تسجيل ملاحظتك.', error: 'تعذّر تسجيل ملاحظتك. حاول مجددًا.' },
}

export default function DailyFindFeedback({ reference, verdict, language }: {
  reference: FeedbackReference; verdict: DailyFindDecision['decision']; language: EditorialLanguage
}) {
  const copy = labels[language]
  const [saved, setSaved] = useState<Event[]>([])
  const [status, setStatus] = useState<'idle' | 'saving' | 'saved' | 'error'>('idle')
  const busy = useRef(false)
  const viewed = useRef(false)
  useEffect(() => {
    if (viewed.current) return
    viewed.current = true
    void submitDailyFindFeedback({ ...reference, event: 'decision_viewed' }).catch(() => {})
  }, [reference])

  async function send(event: Event) {
    if (busy.current) return
    busy.current = true
    setStatus('saving')
    try {
      if (!await submitDailyFindFeedback({ ...reference, event })) {
        setStatus('error')
        return
      }
      setSaved(previous => [...previous, event])
      setStatus('saved')
    } catch {
      setStatus('error')
    } finally {
      busy.current = false
    }
  }

  const events: Event[] = verdict === 'BUY'
    ? ['helpful', 'not_helpful', 'already_owned', 'purchase_intent'] : ['helpful', 'not_helpful']
  const voted = saved.includes('helpful') || saved.includes('not_helpful')
  return (
    <section className={styles.evidence} aria-label={copy.heading} aria-busy={status === 'saving'}>
      <p>{copy.heading}</p>
      <div className={styles.actions}>
        {events.map(event => <button key={event} type="button"
          disabled={status === 'saving' || saved.includes(event) || (voted && (event === 'helpful' || event === 'not_helpful'))}
          onClick={() => void send(event)}>{copy[event]}</button>)}
      </div>
      <p role="status">{status === 'saved' ? copy.saved : status === 'error' ? copy.error : ''}</p>
    </section>
  )
}
