'use client'

import { useEffect, useRef, useState, type FormEvent } from 'react'
import Link from 'next/link'
import Image from 'next/image'
import { Shirt } from 'lucide-react'
import { createRequestGuard } from '@/src/lib/stylist/request-guard'
import type { ShoppingPreferences } from '@/src/lib/stylist/shopping-preferences'
import type { Collection } from '@/src/lib/stylist/intent'
import type { Look, Result } from '@/src/lib/stylist/recommend'

type View = 'ask' | 'daily'
const prompts = [
  { text: 'ألبس إيه للشغل من دولابي؟', language: 'ar', direction: 'rtl' },
  { text: 'Find work trousers under 1,500 EGP', language: 'en', direction: 'ltr' },
] as const
const focus = 'focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#625142]'

function LookCard({ look, arabic }: { look: Look; arabic: boolean }) {
  return (
    <ul className="grid grid-cols-2 gap-2 sm:grid-cols-3">
      {look.pieces.map((piece, i) => (
        <li key={piece.itemId ?? i} className="overflow-hidden rounded-2xl border border-[#d8cec2] bg-[#f7f4ef] dark:bg-[#292621]">
          <div className="relative flex aspect-square items-center justify-center bg-[#ebe3d8] text-[#6d6257]">
            {piece.imageUrl
              ? <Image src={piece.imageUrl} alt="" fill unoptimized sizes="160px" className="object-contain p-2" referrerPolicy="no-referrer" />
              : <Shirt className="size-7" aria-hidden="true" />}
          </div>
          <div className="p-2">
            <p className="text-sm font-medium break-words" dir="auto">{piece.name}</p>
            <p className="text-xs text-[#6d6257] dark:text-[#cbbfaf]">{piece.owned
              ? arabic ? 'من دولابك' : 'From your wardrobe'
              : arabic ? 'قطعة جديدة' : 'New piece'}</p>
          </div>
        </li>
      ))}
    </ul>
  )
}

export default function StylistSearch({initialPreferences=null,persistenceEnabled=false}:{initialPreferences?:ShoppingPreferences|null;persistenceEnabled?:boolean}={}) {
  const [view, setView] = useState<View>('ask')
  const [question, setQuestion] = useState('')
  const [shoppingOptionsOpen, setShoppingOptionsOpen] = useState(false)
  const [budget, setBudget] = useState(initialPreferences?String(initialPreferences.budget):'')
  const [sizes,setSizes]=useState(initialPreferences?.sizes??{top:'',bottom:'',shoe:''})
  const [collection, setCollection] = useState<Collection>(initialPreferences?.collection??'masculine')
  const [result, setResult] = useState<Result | null>(null)
  const [pending, setPending] = useState(false)
  const [error, setError] = useState('')
  const [preferenceNotice,setPreferenceNotice]=useState(initialPreferences?'Saved shopping preferences loaded.':'')
  const retry = useRef<{ body: string; key: string } | null>(null)
  const submitting = useRef(false)
  const guard = useRef(createRequestGuard())
  useEffect(() => { const current = guard.current; return () => current.invalidate() }, [])
  function invalidateInputs() {
    guard.current.invalidate()
    submitting.current = false
    setPending(false)
    setResult(null)
    setError('')
    setPreferenceNotice('')
  }
  const changeView = (next: View) => {
    if (view !== next) { invalidateInputs(); setView(next) }
  }
  function updateQuestion(value: string) {
    invalidateInputs()
    setQuestion(value)
  }
  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault()
    if (submitting.current) return
    submitting.current = true
    const ticket = guard.current.begin()
    setPending(true)
    setResult(null)
    setError('')
    try {
      const body = JSON.stringify({ view, ...(view === 'ask' ? { question } : {}), collection, budget: budget ? Number(budget) : null, ...(view==='daily'?{sizes}:{}) })
      if (retry.current?.body !== body) retry.current = { body, key: crypto.randomUUID() }
      const r = await fetch('/api/stylist', {
        method: 'POST', headers: { 'Content-Type': 'application/json', 'Idempotency-Key': retry.current.key }, body, signal: ticket.signal,
      })
      const data = await r.json()
      if (!ticket.isCurrent()) return
      if (!r.ok) { setError(typeof data.error === 'string' ? data.error : 'Could not load the stylist.'); return }
      if (view === 'ask' && data.clarification === 'budget') setShoppingOptionsOpen(true)
      retry.current = null
      if(view==='daily'&&persistenceEnabled)setPreferenceNotice(data.preferencesSaved?'Shopping preferences saved.':'Research completed, but preferences could not be saved.')
      setResult(data)
    } catch { if (ticket.isCurrent()) setError('Could not load the stylist. Try again.') }
    finally { if (ticket.isCurrent()) { submitting.current = false; setPending(false) } }
  }
  const arabic = view === 'ask' && /[\u0600-\u06ff]/.test(question)
  const panel = 'rounded-3xl border border-[#d8cec2] bg-[#fffdfa] p-5 sm:p-6 dark:border-[#51483e] dark:bg-[#25221e] dark:text-[#fffdfa]'
  const shoppingFields = (
    <div className="flex flex-wrap gap-3">
      <label className="text-sm">Shop collection
        <select className={'mt-1 block min-h-11 rounded-xl border border-[#d8cec2] px-3 ' + focus} value={collection} disabled={pending}
          onChange={(e) => { invalidateInputs(); setCollection(e.target.value as Collection) }}>
          <option value="masculine">Men’s</option><option value="feminine">Women’s</option>
        </select>
      </label>
      <label className="text-sm">{view==='daily'?'Maximum budget (EGP)':'Budget in EGP (optional)'}
        <input className={'mt-1 block min-h-11 w-full max-w-44 rounded-xl border border-[#d8cec2] px-3 ' + focus} type="number"
          min={1} max={100000} step={1} required={view==='daily'} value={budget} disabled={pending}
          onChange={(e) => { invalidateInputs(); setBudget(e.target.value) }} />
      </label>
    </div>
  )
  const sizeFields=<fieldset className="space-y-2"><legend className="text-sm font-medium">Your usual sizes</legend><div className="grid grid-cols-3 gap-2">{(['top','bottom','shoe'] as const).map(key=><label key={key} className="text-xs">{{top:'Tops / jackets',bottom:'Bottoms',shoe:'Shoes (EU)'}[key]}<input className={'mt-1 block min-h-11 w-full rounded-xl border border-[#d8cec2] px-2 '+focus} value={sizes[key]} maxLength={12} placeholder={{top:'M',bottom:'32',shoe:'42'}[key]} disabled={pending} onChange={e=>{invalidateInputs();setSizes(old=>({...old,[key]:e.target.value}))}}/></label>)}</div><p className="text-xs text-[#6d6257]">Optional preferences. Retailer size availability must be confirmed separately.</p></fieldset>
  return (
    <div className="mt-6">
      <div className="inline-flex gap-1 rounded-full bg-[#ebe3d8] p-1" aria-label="Stylist views" role="group">
        {([['ask', 'Ask Stylist'], ['daily', 'Daily Finds']] as const).map(([value, label]) => (
          <button key={value} type="button" disabled={pending} aria-pressed={view === value}
            className={`min-h-11 rounded-full px-4 text-sm ${focus} ${view === value ? 'bg-[#1d1b18] text-[#fffdfa]' : 'text-[#6d6257]'}`}
            onClick={() => changeView(value)}>{label}</button>
        ))}
      </div>
      <form className={`mt-4 space-y-4 ${panel}`} onSubmit={submit}>
        <div>
          <h2 className="font-serif text-3xl">{view === 'ask' ? 'What are you dressing for?' : 'Your daily shopping research'}</h2>
          <p className="mt-2 text-sm text-[#6d6257]">{view === 'ask' ? 'Ask about an outfit or a piece you want to buy.' : 'Set your budget and usual sizes. We research useful additions based on your wardrobe and style.'}</p>
        </div>
        {view === 'ask' && <>
          <label className="block text-sm">Your question
            <textarea className={'mt-1 block w-full rounded-xl border border-[#d8cec2] p-3 ' + focus} dir="auto" value={question}
              maxLength={280} rows={2} required disabled={pending} onChange={(e) => updateQuestion(e.target.value)} />
          </label>
          <div className="flex flex-wrap gap-2">
            {prompts.map(({ text, language, direction }) => <button key={text} type="button" dir={direction} lang={language} disabled={pending}
              className={'min-h-11 rounded-full border border-[#d8cec2] px-3 text-sm ' + focus}
              onClick={() => updateQuestion(text)}>{text}</button>)}
          </div>
        </>}
        {view === 'daily' ? <>{shoppingFields}{sizeFields}{persistenceEnabled&&<p className="text-xs text-[#6d6257]">Your budget and sizes are saved to your account when you request research.</p>}{preferenceNotice&&<p role="status" className="text-xs text-[#6d6257]">{preferenceNotice}</p>}</> : (
          <details open={shoppingOptionsOpen} onToggle={(event) => setShoppingOptionsOpen(event.currentTarget.open)}>
            <summary className={'flex min-h-11 w-fit cursor-pointer items-center gap-2 rounded-lg px-1 text-sm underline underline-offset-4 ' + focus}>Shopping options</summary>
            {shoppingFields}
          </details>
        )}
        <button type="submit" aria-disabled={pending} className={'min-h-11 rounded-full bg-[#1d1b18] px-5 text-sm text-[#fffdfa] aria-disabled:cursor-wait ' + focus}>
          {error ? 'Try again' : view === 'ask' ? 'Ask Stylist' : 'Research for me'}
        </button>
        <p role="status" className={pending ? 'text-sm text-[#6d6257]' : 'sr-only'}>{pending ? view==='daily'?'Researching useful wardrobe additions…':'Putting looks together…' : ''}</p>
      </form>
      <div className="mt-4 space-y-4" dir={arabic ? 'rtl' : 'ltr'} lang={arabic ? 'ar' : 'en'} aria-live="polite" aria-busy={pending}>
        {error && <p role="alert" className={panel}>{error}</p>}
        {result?.status === 'empty' && <div className={panel}><p>Your wardrobe is empty. Add a few pieces to get started.</p><Link href="/wardrobe/add" className={'mt-2 inline-flex min-h-11 items-center rounded-lg underline ' + focus}>Add pieces</Link></div>}
        {result?.status === 'clarify' && <p className={panel}>{{
          intent: 'Ask for a look from your wardrobe, or tell us which piece you want to buy.',
          category: 'Which piece are you looking for? Try a shirt, trousers, shoes, a dress, or a jacket.',
          budget: 'What is your maximum budget in EGP?',
        }[result.clarification ?? 'intent']}</p>}
        {result?.status === 'no-match' && !result.discovery?.leads.length && <p className={panel}>{result.looks.length
          ? 'No checked product matched your request and formed two looks with your pieces.'
          : 'No complete look matched. Add more pieces to your wardrobe and try again.'}</p>}
        {!!result?.explanation?.length && <section className={panel}><h3 className="font-medium">Your stylist’s advice</h3><ul className="mt-2 space-y-1 text-sm">{result.explanation.map((reason,i)=><li key={i} dir="auto">{reason}</li>)}</ul>{result.stylingTip && <p className="mt-3 text-sm" dir="auto">{result.stylingTip}</p>}</section>}
        {result?.discovery && <section className={panel}>
          <h3 className="font-serif text-2xl">{arabic ? 'صفحات المتاجر' : 'Retailer search results'}</h3>
          <p className="mt-2 text-sm text-[#6d6257]">{arabic ? 'راجع صفحات المتاجر للسعر الحالي والتوفر بمقاسك.' : 'Check retailer pages for current prices and availability in your size.'}</p>
          {result.discovery.status==='unavailable' && <p className="mt-3 text-sm">Retailer search is temporarily unavailable. You can still explore looks from your wardrobe.</p>}
          {result.discovery.status==='ok' && !result.discovery.leads.length && <p className="mt-3 text-sm">No eligible retailer links were found.</p>}
          <ul className="mt-3 space-y-3">{result.discovery.leads.map(lead => {
            const state = lead.verification?.state ?? 'discovered'
            const labels = arabic
              ? { discovered: 'صفحة منتج', verified_available: 'كان متاح وقت التحقق', unavailable: 'غير متاح', unknown_availability: 'التوفر غير مؤكد', stale_verification: 'التوفر يحتاج تحقق جديد' }
              : { discovered: 'Product page found', verified_available: 'Available when checked', unavailable: 'Unavailable', unknown_availability: 'Availability unknown', stale_verification: 'Availability needs a fresh check' }
            return <li key={lead.url} className="rounded-xl border border-[#d8cec2] p-3">
              <p className="font-medium" dir="auto">{lead.title}</p>
              <p className="text-xs text-[#6d6257] dark:text-[#cbbfaf]">{labels[state]}</p>
              <a href={lead.url} target="_blank" rel="noopener noreferrer" className={'mt-2 inline-flex min-h-11 items-center underline '+focus}>{arabic ? 'صفحة المتجر' : 'View retailer page'} ?</a>
            </li>
          })}</ul>
        </section>}
        {!!result?.looks.length && <section className={panel}>
          <h3 className="mb-3 font-serif text-2xl">{arabic ? 'أفكار من دولابك' : 'Restyle what you own'}</h3>
          {result.looks.map((look, i) => <div key={i} className="mt-3">
            <p className="mb-1 text-xs font-medium">{i === 0 ? (arabic ? 'اللوك المقترح' : 'Recommended look') : (arabic ? `لوك بديل ${i}` : `Alternative ${i}`)}</p>
            <LookCard look={look} arabic={arabic} />
          </div>)}
        </section>}
        {result?.suggestion && <section className={panel}><h3 className="font-serif text-2xl">{arabic ? 'قطعة ممكن تضيفها لدولابك' : 'One piece worth adding'}</h3>
          {result.suggestion.product.imageUrl && <div className="mt-3 overflow-hidden rounded-2xl bg-[#f7f4ef]"><img src={result.suggestion.product.imageUrl} alt={result.suggestion.product.title} referrerPolicy="no-referrer" loading="lazy" className="mx-auto h-64 max-w-full object-contain" /></div>}
          <h4 dir="auto" className="mt-2 font-medium">{result.suggestion.product.title}</h4>
          <p className="mt-2 text-sm">{result.suggestion.product.brand} · {Intl.NumberFormat(arabic ? 'ar-EG' : 'en-EG', { style: 'currency', currency: 'EGP' }).format(result.suggestion.product.priceEgp)}</p>
          {result.suggestion.product.material && <p className="mt-1 text-sm" dir="auto">{arabic ? 'الخامة حسب المتجر' : 'Material listed by retailer'} ? {result.suggestion.product.material}</p>}
          {result.suggestion.unlockBasis && <p className="mt-3 text-sm">{result.suggestion.unlockCount} ways to wear this piece from the looks we checked.</p>}
          <p className="my-3 text-sm text-[#6d6257]">{arabic ? 'أفكار لتنسيقها مع قطع من دولابك.' : 'Ways to wear it with pieces you own.'}</p>
          <div className="grid gap-2 sm:grid-cols-2">{result.suggestion.looks.map((look, i) => <LookCard key={i} look={look} arabic={arabic} />)}</div>
          <a className={'mt-4 inline-flex min-h-11 items-center rounded-full border border-[#d8cec2] px-4 text-sm ' + focus} href={result.suggestion.product.url} target="_blank" rel="noopener noreferrer">{arabic ? 'شوفها عند' : 'View at'} {result.suggestion.product.brand} ↗</a>
          <p className="mt-2 text-xs text-[#6d6257]">{result.suggestion.product.liveVerified?'Retailer offer checked':'Catalog recorded'} {result.suggestion.product.checkedAt.slice(0, 10)}. {result.suggestion.product.liveVerified?'Availability is not guaranteed for your size.':'Not live-verified.'} Confirm price, size and availability at the retailer.</p>
        </section>}
      </div>
    </div>
  )
}
