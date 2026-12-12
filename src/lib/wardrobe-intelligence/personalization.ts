import { STYLE_DIMENSIONS } from '@/src/lib/quiz/scoring'
import { purchaseSubtypes } from '@/src/lib/stylist/purchase-criteria'
import { gaps } from '@/src/lib/stylist/intent'
import { decideDailyFind, type DailyFindInput } from './decision'
import type { DailyFindDecision } from './contracts'
import type { WardrobeEvidence } from './evidence'

export type PersonalizationReason = 'STYLE_ALIGNMENT' | 'VERSATILITY' | 'OCCASION_FIT' | 'USE_WHAT_YOU_OWN'
export const personalizationReasons = ['STYLE_ALIGNMENT', 'VERSATILITY', 'OCCASION_FIT', 'USE_WHAT_YOU_OWN'] as const

// Gemini may select a supported option, never generate ownership, counts or purchase evidence.
export function personalizationOptions(evidence: WardrobeEvidence, input: DailyFindInput, base = decideDailyFind(evidence, input)) {
  if (input.desiredRole || base.decision === 'NEED_MORE_DATA' || base.decision === 'NO_BUY') return [base]
  const options: DailyFindDecision[] = [base]
  for (const role of gaps) {
    const candidate = decideDailyFind(evidence, { ...input, desiredRole: role })
    if (candidate.decision !== 'BUY') continue
    if (options.some(option => option.decision === 'BUY' &&
      JSON.stringify(option.specification) === JSON.stringify(candidate.specification))) continue
    options.push(candidate)
  }
  return options
}

export type PersonalizationChoice = { option: number; reason: PersonalizationReason }
export function validatePersonalization(raw: unknown, options: readonly DailyFindDecision[]): PersonalizationChoice | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null
  const value = raw as Record<string, unknown>
  if (Object.keys(value).some(key => key !== 'option' && key !== 'reason') ||
      typeof value.option !== 'number' || !Number.isInteger(value.option) ||
      value.option < 0 || value.option >= options.length ||
      !personalizationReasons.includes(value.reason as PersonalizationReason)) return null
  const selected = options[value.option]
  if ((value.reason === 'USE_WHAT_YOU_OWN') !== (selected.decision === 'RESTYLE')) return null
  return { option: value.option, reason: value.reason as PersonalizationReason }
}

export function personalizationPrompt(evidence: WardrobeEvidence, options: readonly DailyFindDecision[]) {
  const byId = new Map(evidence.garments.map(garment => [garment.id, garment]))
  const safeStyle = (style: Record<string, number>) => Object.fromEntries(
    STYLE_DIMENSIONS.flatMap(key => typeof style[key] === 'number' ? [[key, style[key]]] : []))
  const vocabulary: readonly string[] = Object.values(purchaseSubtypes).flat()
  const wardrobeSummary = Object.fromEntries([...gaps, 'accessory'].map(role => {
    const garments = evidence.garments.filter(item => item.role.value === role)
    const colors = garments.map(item => item.color.value).filter((color): color is string => color !== null)
    return [role, { count: garments.length, colors: [...new Set(colors)].sort() }]
  }))
  const attributes = (id: string) => {
    const item = byId.get(id)
    return item ? { role: item.role.value, subtype: item.subtype.value && vocabulary.includes(item.subtype.value) ? item.subtype.value : null, color: item.color.value,
      material: item.material.value, fit: item.fit.value, formality: item.formality.value, style: safeStyle(item.style) } : null
  }
  return JSON.stringify({
    fashionDNA: safeStyle(evidence.dna), quizPreferences: evidence.signals, coverage: evidence.coverage, wardrobeSummary,
    options: options.map((option, index) => ({
      option: index, verdict: option.decision, occasion: option.occasion, budget: option.budget,
      specification: option.decision === 'BUY' ? option.specification : null,
      examples: (option.decision === 'BUY' ? option.unlockEvidence : option.ownedEvidence).examples
        .map(example => example.ownedItemIds.map(attributes)),
    })),
  })
}
