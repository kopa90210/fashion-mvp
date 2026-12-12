import Link from 'next/link'
import { ArrowUpRight } from 'lucide-react'
import GarmentImage from '@/src/components/wardrobe/GarmentImage'
import OutfitCanvas from '@/src/components/outfit/OutfitCanvas'
import { isValidOutfitStructure, type WardrobeItem } from '@/src/lib/outfit/engine'
import { editorialCopy, garmentLabel, type EditorialCopy, type EditorialLanguage } from './daily-find-copy'
import type { EditorialBrief, LookSample } from './daily-find-client'
import styles from './editorial.module.css'

type Purchase = NonNullable<EditorialBrief['purchase']>

export function WardrobeMultiplier({ sample, purchase, copy, number }: {
  sample: LookSample; purchase?: Purchase; copy: EditorialCopy; number: Intl.NumberFormat
}) {
  return (
    <dl className={styles.multiplier}>
      <div><dt>{purchase?.layered ? copy.variants : copy.validated}</dt><dd>{purchase && !purchase.layered ? '+' : ''}{number.format(sample.looks.length)}</dd></div>
      <div><dt>{copy.evaluated}</dt><dd>{number.format(sample.reviewed)}</dd></div>
    </dl>
  )
}

export function GarmentSpecificationCard({ purchase, language }: { purchase: Purchase; language: EditorialLanguage }) {
  const copy = editorialCopy[language]
  return (
    <aside className={styles.spec}>
      <p className={styles.eyebrow}>{copy.hypothetical}</p>
      <h3 dir="auto">{[purchase.shade, purchase.cut].filter((value): value is string => Boolean(value)).map(value => garmentLabel(value, language)).join(' ')}</h3>
      <dl>
        <div><dt>{copy.shade}</dt><dd dir="auto">{purchase.shade ? garmentLabel(purchase.shade, language) : copy.flexible}</dd></div>
        <div><dt>{copy.material}</dt><dd dir="auto">{purchase.fabric ? garmentLabel(purchase.fabric, language) : copy.flexible}</dd></div>
      </dl>
      <p className={styles.specFoot}>{copy.price}</p>
    </aside>
  )
}

export function PurchaseImpact({ brief, copy, number }: { brief: EditorialBrief; copy: EditorialCopy; number: Intl.NumberFormat }) {
  return (
    <div className={styles.impact}>
      <WardrobeMultiplier sample={brief.sample} purchase={brief.purchase} copy={copy} number={number} />
      <p>{brief.sample.bounded ? copy.sample : copy.scope}</p>
      {brief.purchase?.checkBudget && <p>{copy.budgetCheck}</p>}
    </div>
  )
}

export function OutfitEvidenceCanvas({ brief, garments, language, number }: {
  brief: EditorialBrief; garments: WardrobeItem[]; language: EditorialLanguage; number: Intl.NumberFormat
}) {
  const copy = editorialCopy[language]
  const byId = new Map(garments.map(item => [item.id, item]))
  if (!brief.sample.looks.length) return null
  return (
    <section className={styles.evidence} aria-labelledby="daily-find-evidence">
      <h2 id="daily-find-evidence">{brief.purchase ? (language === 'ar' ? 'قطعة واحدة، تنسيقات جديدة' : 'One addition. New ways to wear.') : copy.outfitExamples}</h2>
      <div className={styles.lookGrid}>
        {brief.sample.looks.map((ids, index) => {
          const items = ids.flatMap(id => byId.get(id) ?? [])
          const complete = items.length === ids.length
          return (
            <article key={JSON.stringify([...ids].sort())} className={styles.look}>
              <h3>{copy.look} {number.format(index + 1)}</h3>
              <p className={styles.eyebrow}>{copy.owned}</p>
              {!brief.purchase && complete && isValidOutfitStructure(items) ? (
                <OutfitCanvas items={items} variant="editorial" />
              ) : (
                <ul className={styles.pieceGrid}>
                  {items.map(item => (
                    <li key={item.id}>
                      <div className={styles.pieceImage}>
                        <GarmentImage src={item.image_url} alt={item.display_name || copy.owned}
                          label={item.display_name || copy.owned} role={item.layer_role}
                          sizes="(min-width: 768px) 190px, 42vw"
                          className="object-contain p-3" />
                      </div>
                      {item.display_name && <span dir="auto">{item.display_name}</span>}
                    </li>
                  ))}
                </ul>
              )}
              {!complete && <p className={styles.missing}>{copy.missing}</p>}
              {brief.purchase && (
                <p className={styles.addition}>
                  <span>{copy.hypothetical}</span>
                  <strong dir="auto">{garmentLabel(brief.purchase.cut, language)}</strong>
                </p>
              )}
            </article>
          )
        })}
      </div>
    </section>
  )
}

/** WI-5 owns saved feedback. These actions only navigate and request a fresh decision. */
export function DecisionFeedbackActions({ copy, onRefresh, adding = false }: {
  copy: EditorialCopy; onRefresh: () => void; adding?: boolean
}) {
  return (
    <div className={styles.actions}>
      <Link href={adding ? '/wardrobe/add' : '/wardrobe'}>{adding ? copy.add : copy.wardrobe}<ArrowUpRight size={16} aria-hidden="true" /></Link>
      <button type="button" onClick={onRefresh}>{copy.again}</button>
    </div>
  )
}

export function EditorialDecisionCard({ brief, garments, language, onRefresh }: {
  brief: EditorialBrief; garments: WardrobeItem[]; language: EditorialLanguage; onRefresh: () => void
}) {
  const copy = editorialCopy[language]
  const number = new Intl.NumberFormat(language === 'ar' ? 'ar-EG' : 'en-EG')
  const headline = { BUY: copy.buy, RESTYLE: copy.restyle, NO_BUY: copy.noBuy, NEED_MORE_DATA: copy.more }[brief.verdict]
  const detail = {
    BUY: copy.buyBody,
    RESTYLE: copy.restyleBody,
    NO_BUY: brief.reason === 'OWNED_SUBSTITUTE' ? copy.redundant
      : brief.reason === 'BUDGET_EXCLUDES_PURCHASE' ? copy.zeroBudget : copy.noBuyBody,
    NEED_MORE_DATA: brief.reason === 'EMPTY_WARDROBE' ? copy.emptyWardrobe
      : brief.reason === 'INCOMPLETE_SCAN' ? copy.incomplete
        : brief.nextInput === 'COMPLETE_GARMENT_DETAILS' ? copy.metadata
          : brief.nextInput === 'TRY_ANOTHER_OCCASION' ? copy.differentOccasion : copy.moreGarments,
  }[brief.verdict]
  return (
    <>
      <section data-verdict={brief.verdict} aria-labelledby="daily-find-decision" className={styles.decision}>
        <div className={styles.decisionCopy}>
          <p className={styles.eyebrow}>{copy[brief.occasion]}</p>
          <h2 id="daily-find-decision">{headline}</h2>
          <p>{detail}</p>
          {brief.personalization && <div className="mt-4 rounded-lg border border-current/20 p-3 text-sm">
            <p className={styles.eyebrow}>{language === 'ar' ? 'اختيار مخصص بواسطة Gemini' : 'GEMINI PERSONALIZED EDIT'}</p>
            <p className="mt-2">{(language === 'ar' ? {
              STYLE_ALIGNMENT: 'تم اختيار هذه التوصية بناءً على تفضيلات أسلوبك.',
              VERSATILITY: 'تم اختيار هذه التوصية لإمكانية تنسيقها مع قطعك.',
              OCCASION_FIT: 'تم اختيار هذه التوصية لتناسب المناسبة المحددة.',
              USE_WHAT_YOU_OWN: 'تم اختيار التنسيق من قطعك بدلاً من الشراء.',
            } : {
              STYLE_ALIGNMENT: 'Selected with your Fashion DNA in mind.',
              VERSATILITY: 'Selected for versatility with your wardrobe.',
              OCCASION_FIT: 'Selected for your chosen occasion.',
              USE_WHAT_YOU_OWN: 'Selected to make better use of what you own.',
            })[brief.personalization.reason]}</p>
          </div>}
          {brief.sample.looks.length > 0 && <PurchaseImpact brief={brief} copy={copy} number={number} />}
          <DecisionFeedbackActions copy={copy} onRefresh={onRefresh} adding={brief.nextInput === 'CONFIRM_GARMENTS'} />
        </div>
        {brief.purchase && <GarmentSpecificationCard purchase={brief.purchase} language={language} />}
      </section>
      <OutfitEvidenceCanvas brief={brief} garments={garments} language={language} number={number} />
    </>
  )
}
