import { isValidOutfitStructure, recommendOutfits, type Outfit, type WardrobeItem } from '@/src/lib/outfit/engine'
import { suitableOutfit } from '@/src/lib/stylist/fashion-quality'
import type { Gap, Occasion } from '@/src/lib/stylist/intent'
import { incrementalUnlockCount } from '@/src/lib/stylist/recommend'
import { outfitItems, type WardrobeEvidence } from './evidence'
import type { GarmentSpecification, OutfitEvidence, UnlockEvidence } from './contracts'

export type EvaluationPolicy = {
  version: string
  sampleSize: number
  minNewExamples: number
  redundancyWeight: number
  styleWeight: number
}

export const DEFAULT_EVALUATION_POLICY: Readonly<EvaluationPolicy> = {
  version: 'beta-v2',
  sampleSize: 8,
  minNewExamples: 2,
  redundancyWeight: 1,
  styleWeight: 0.5,
}

type Context = { occasion: Occasion; desiredRole?: Gap }
type Appearance = { color: string | null; pattern: string | null }
type Candidate = {
  key: string
  spec: GarmentSpecification
  formality: number
  style: 'minimal' | 'classic' | 'relaxed' | 'streetwear'
}

const coreRoles: ReadonlySet<WardrobeItem['layer_role']> = new Set(['base_layer', 'bottom', 'one_piece', 'footwear'])
const neutralColors = new Set(['black', 'white', 'cream', 'beige', 'brown', 'navy', 'grey', 'tan'])
const occasionRanges = { everyday: [0, 0.8], work: [0.3, 1], 'going-out': [0.25, 1] } as const
const signalOccasions = { everyday: 'everyday-errands', work: 'work-university', 'going-out': 'going-out' } as const
const anchorId = 'hypothetical:daily-find'

function archetype(role: Gap, subtype: string, color: string, formality: number, style: Candidate['style']): Candidate {
  return {
    key: [role, subtype, color].join(':'),
    spec: { kind: 'hypothetical_garment', role, subtype, color, material: null, price: null },
    formality, style,
  }
}

const archetypes = [
  archetype('base_layer', 'shirt', 'white', 0.55, 'classic'),
  archetype('base_layer', 't-shirt', 'white', 0.28, 'minimal'),
  archetype('bottom', 'trousers', 'navy', 0.6, 'classic'),
  archetype('bottom', 'chinos', 'beige', 0.4, 'relaxed'),
  archetype('one_piece', 'dress', 'black', 0.65, 'classic'),
  archetype('one_piece', 'jumpsuit', 'navy', 0.5, 'minimal'),
  archetype('footwear', 'loafers', 'brown', 0.62, 'classic'),
  archetype('footwear', 'sneakers', 'white', 0.32, 'streetwear'),
  archetype('outerwear', 'blazer', 'navy', 0.68, 'classic'),
  archetype('outerwear', 'overshirt', 'olive', 0.38, 'relaxed'),
]

function occasionAllows(formality: number | null | undefined, occasion: Occasion) {
  const [min, max] = occasionRanges[occasion]
  return formality == null || (formality >= min && formality <= max)
}

function distinctSamplePool(items: WardrobeItem[], evidence: WardrobeEvidence) {
  const metadata = new Map(evidence.garments.map(garment => [garment.id, garment]))
  const seen = new Set<string>()
  return items.filter(item => {
    const stored = metadata.get(item.id)
    const title = item.display_name.normalize('NFKC').toLowerCase().replace(/[^\p{Letter}\p{Number}]/gu, '')
    if (!stored || !title || !stored.subtype.value || !stored.color.value || !stored.material.value
      || !stored.pattern.value || stored.formality.value === null) return true
    const signature = JSON.stringify([item.layer_role, title, stored.subtype.value, stored.color.value,
      stored.material.value, stored.pattern.value, stored.formality.value, stored.fit.value, stored.style])
    if (seen.has(signature)) return false
    seen.add(signature)
    return true
  })
}

function structuralCount(items: WardrobeItem[]) {
  const onePieces = items.filter(item => item.layer_role === 'one_piece').length
  const bottoms = items.filter(item => item.layer_role === 'bottom').length
  const tops = items.filter(item => item.layer_role === 'base_layer').length
  const shoes = items.filter(item => item.layer_role === 'footwear').length
  return (tops * bottoms + onePieces) * shoes
}

function outfitCompatibility(items: WardrobeItem[], appearance: ReadonlyMap<string, Appearance>, occasion: Occasion) {
  if (!isValidOutfitStructure(items) || !suitableOutfit(items)
      || items.some(item => !occasionAllows(item.formality_score, occasion))) return 'conflict'
  const formalities = items.flatMap(item => item.formality_score == null ? [] : [item.formality_score])
  if (Math.max(...formalities) - Math.min(...formalities) > 0.55) return 'conflict'
  const observed = items.map(item => appearance.get(item.id))
  const accents = new Set(observed.map(item => item?.color).filter(color => color && !neutralColors.has(color)))
  const patterns = observed.filter(item => item?.pattern && !['solid', 'plain'].includes(item.pattern))
  if (accents.size > 1 || patterns.length > 1) return 'conflict'
  if (formalities.length < items.length || observed.some(item => !item?.color)) return 'unknown'
  return 'compatible'
}

function sample(
  pool: WardrobeItem[], evidence: WardrobeEvidence, context: Context,
  sampleSize: number, anchor?: WardrobeItem,
) {
  const signals = evidence.signals && { ...evidence.signals, primaryOccasion: signalOccasions[context.occasion] }
  return recommendOutfits(anchor ? [...pool, anchor] : pool, evidence.dna, {
    topN: sampleSize, signals, anchorItemId: anchor?.id,
  })
}

function outfitEvidence(examples: Outfit[], evaluatedCount: number, opportunities: number): OutfitEvidence {
  return {
    evaluatedCount,
    validatedCount: examples.length,
    sampleBoundReached: evaluatedCount < opportunities,
    examples: examples.map(outfit => ({
      ownedItemIds: outfit.items.filter(item => item.id !== anchorId).map(item => item.id),
    })),
  }
}

// A same-purpose replacement must fill the same role at a similar formality.
function substitution(
  outfit: Outfit, substitutes: WardrobeItem[], formality: number,
  appearance: ReadonlyMap<string, Appearance>, occasion: Occasion,
) {
  let unresolved = false
  for (const item of substitutes) {
    const difference = item.formality_score == null ? null : Math.abs(item.formality_score - formality)
    if (difference !== null && difference > 0.25) continue
    const status = outfitCompatibility(outfit.items.map(piece => piece.id === anchorId ? item : piece), appearance, occasion)
    if (status === 'compatible') return 'owned'
    if (status === 'unknown') unresolved = true
  }
  return unresolved ? 'unknown' : 'incremental'
}

export function evaluateWardrobe(evidence: WardrobeEvidence, context: Context, policy: Readonly<EvaluationPolicy>) {
  const sampleSize = Math.max(2, Math.min(12, Math.floor(policy.sampleSize) || 2))
  const appearance = new Map(evidence.garments.map(item => [item.id, { color: item.color.value, pattern: item.pattern.value }]))
  const eligible = outfitItems(evidence).filter(item => occasionAllows(item.formality_score, context.occasion))
  // Keep a common core search space. Only the evaluated outerwear can add a layer.
  const pool = eligible.filter(item => coreRoles.has(item.layer_role))
  const representatives = distinctSamplePool(pool, evidence)
  const ownedSample = sample(representatives, evidence, context, sampleSize)
  const assessedOwned = ownedSample.map(outfit => ({
    outfit, compatibility: outfitCompatibility(outfit.items, appearance, context.occasion),
  }))
  const ownedExamples = assessedOwned.filter(entry => entry.compatibility === 'compatible').map(entry => entry.outfit)
  const ownedUnknown = assessedOwned.some(entry => entry.compatibility === 'unknown')
  const owned = outfitEvidence(ownedExamples, ownedSample.length, structuralCount(pool))
  const candidates = archetypes.filter(({ spec, formality }) => {
    if (!occasionAllows(formality, context.occasion)) return false
    if (context.desiredRole) return spec.role === context.desiredRole
    if (spec.role === 'outerwear' || pool.some(item => item.layer_role === spec.role)) return false
    // A different outfit structure alone does not establish a default gap.
    return spec.role !== 'one_piece' || ownedExamples.length === 0
  })

  const gaps = candidates.map(candidate => {
    const { role, subtype, color } = candidate.spec
    const opportunities = incrementalUnlockCount(pool, role)
    const anchor: WardrobeItem = {
      id: anchorId, display_name: subtype, image_url: null, layer_role: role, subcategory: subtype,
      style_tags: { [candidate.style]: 1 }, formality_score: candidate.formality,
    }
    appearance.set(anchorId, { color, pattern: 'solid' })
    const outfits = sample(representatives, evidence, context, sampleSize, anchor)
    const substitutes = eligible.filter(item => item.layer_role === role)
    const examples: Outfit[] = []
    let redundant = 0
    let unknown = 0
    for (const outfit of outfits) {
      const compatible = outfitCompatibility(outfit.items, appearance, context.occasion)
      if (compatible === 'conflict') continue
      const replacement = substitution(outfit, substitutes, candidate.formality, appearance, context.occasion)
      if (replacement === 'owned') redundant++
      else if (replacement === 'unknown' || compatible === 'unknown') unknown++
      else examples.push(outfit)
    }
    const unlock: UnlockEvidence = {
      ...outfitEvidence(examples, outfits.length, opportunities),
      kind: role === 'outerwear' ? 'layered_variants' : 'new_core_combinations',
      structuralOpportunities: opportunities,
    }
    const alignment = Math.max(evidence.dna[candidate.style] ?? 0, Number(evidence.signals?.style === candidate.style))
    const score = examples.length - redundant * policy.redundancyWeight + alignment * policy.styleWeight
    return { candidate, unlock, redundant, unknown, score }
  })
  gaps.sort((a, b) => b.score - a.score || b.unlock.validatedCount - a.unlock.validatedCount || a.candidate.key.localeCompare(b.candidate.key))
  return { owned, ownedUnknown, gaps }
}
