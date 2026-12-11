import { createHash } from 'node:crypto'
import { readQuizSignals, type QuizSignals, type StyleVector } from '@/src/lib/quiz/scoring'
import type { LayerRole, WardrobeItem } from '@/src/lib/outfit/engine'
import { isWardrobeCategory } from '@/src/lib/wardrobe/normalize'
import type { EvidenceCoverage, EvidenceField } from './contracts'

export const WARDROBE_EVIDENCE_LIMIT = 250

type Attribute<T> = { value: T; provenance: 'stored' | 'normalized' } | { value: null; provenance: 'unknown' }
type RecordValue = Record<string, unknown>
type Garment = { id: string; name: string; category: Attribute<string>; role: Attribute<LayerRole>; subtype: Attribute<string> } & {
  color: Attribute<string>
  material: Attribute<string>
  pattern: Attribute<string>
  fit: Attribute<Record<string, number>>
  formality: Attribute<number>
  season: Attribute<Record<string, number>>
  style: StyleVector
}

export type WardrobeEvidence = {
  garments: readonly Garment[]
  coverage: EvidenceCoverage
  revision: string
  dna: StyleVector
  signals: QuizSignals | null
}

const categoryRole = {
  top: 'base_layer', bottom: 'bottom', one_piece: 'one_piece',
  footwear: 'footwear', outerwear: 'outerwear', accessory: 'accessory',
} as const
const roleCategories: Record<string, keyof typeof categoryRole> = {
  base_layer: 'top', base: 'top', top: 'top', bottom: 'bottom',
  one_piece: 'one_piece', dress: 'one_piece', jumpsuit: 'one_piece', romper: 'one_piece',
  footwear: 'footwear', shoe: 'footwear', outerwear: 'outerwear', outer_layer: 'outerwear', accessory: 'accessory',
}
const colorAliases: Record<string, string> = { gray: 'grey', offwhite: 'cream', 'off-white': 'cream', 'navy blue': 'navy' }
const knownColors = new Set(['black', 'white', 'cream', 'beige', 'brown', 'navy', 'grey', 'olive', 'blue', 'green', 'red', 'orange', 'yellow', 'pink', 'purple', 'burgundy', 'tan', 'khaki', 'silver', 'gold', 'multicolor'])
const knownMaterials = new Set(['cotton', 'linen', 'wool', 'denim', 'leather', 'suede', 'polyester', 'silk', 'nylon', 'viscose', 'elastane', 'acrylic', 'cashmere', 'fleece', 'knit', 'canvas'])
const knownPatterns = new Set(['plain', 'solid', 'striped', 'stripe', 'checked', 'check', 'plaid', 'floral', 'geometric', 'printed', 'polka dot', 'houndstooth', 'animal print', 'camouflage'])
const subtypeAliases: Record<string, string> = { 'button-up': 'shirt', 'button down': 'shirt', sneaker: 'sneakers', trainer: 'sneakers', loafer: 'loafers', boot: 'boots', chino: 'chinos', trouser: 'trousers', 'tee shirt': 't-shirt', tee: 't-shirt' }
const fields: readonly EvidenceField[] = ['classification', 'color', 'material', 'fit', 'formality', 'season']

const object = (raw: unknown): RecordValue =>
  raw && typeof raw === 'object' && !Array.isArray(raw) ? raw as RecordValue : {}

const token = (value: unknown) => typeof value === 'string' ? value.trim().toLowerCase().slice(0, 80) : ''
const isWeight = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value) && value >= 0 && value <= 1

function attribute<T>(value: T | null, normalized = false): Attribute<T> {
  return value === null ? { value: null, provenance: 'unknown' } : { value, provenance: normalized ? 'normalized' : 'stored' }
}

function weights(raw: unknown, keys?: readonly string[]) {
  const valid = Object.entries(object(raw)).filter(([key, value]) => (!keys || keys.includes(key)) && isWeight(value))
  return Object.fromEntries(valid.sort(([a], [b]) => a.localeCompare(b))) as Record<string, number>
}

function weighted(raw: unknown, keys?: readonly string[]) {
  const valid = weights(raw, keys)
  return attribute(Object.values(valid).some(value => value > 0) ? valid : null)
}

function structured(raw: unknown, known: Set<string>, aliases: Record<string, string> = {}) {
  const original = token(object(raw).primary)
  const value = Object.hasOwn(aliases, original) ? aliases[original] : original
  return attribute(known.has(value) ? value : null, value !== original)
}

function normalizeGarment(item: RecordValue, id: string): Garment {
  const rawCategory = token(item.category)
  const rawRole = token(item.layer_role)
  const categoryFromRole = Object.hasOwn(roleCategories, rawRole) ? roleCategories[rawRole] : null
  const declaredCategory = isWardrobeCategory(rawCategory) ? rawCategory : null
  const category = declaredCategory ?? categoryFromRole
  const role = category && (!categoryFromRole || category === categoryFromRole) ? categoryRole[category] : null
  const rawSubtype = token(item.subcategory)
  const pattern = token(item.pattern)
  const subtype = Object.hasOwn(subtypeAliases, rawSubtype) ? subtypeAliases[rawSubtype] : rawSubtype
  return {
    id, name: typeof item.display_name === 'string' ? item.display_name.trim().slice(0, 120) : '',
    category: attribute(category, !declaredCategory),
    role: attribute(role, role !== rawRole),
    subtype: attribute(subtype || null, subtype !== rawSubtype),
    color: structured(item.color, knownColors, colorAliases),
    material: structured(item.material, knownMaterials),
    pattern: attribute(knownPatterns.has(pattern) ? pattern : null),
    fit: weighted(object(item.fit).weights, ['slim', 'regular', 'relaxed', 'oversized']),
    formality: attribute(isWeight(item.formality_score) ? item.formality_score : null),
    season: weighted(item.season_weights, ['spring', 'summer', 'fall', 'winter']),
    style: weights(item.style_tags),
  }
}

export function evidenceDigest(value: unknown): string {
  return createHash('sha256').update(JSON.stringify(value)).digest('hex')
}

export function buildWardrobeEvidence(userId: string, rows: readonly unknown[], profile: unknown): WardrobeEvidence {
  const eligible = new Map<string, Garment>()
  const completeScan = rows.length <= WARDROBE_EVIDENCE_LIMIT
  for (const raw of rows.slice(0, WARDROBE_EVIDENCE_LIMIT)) {
    const membership = object(raw)
    const item = object(membership.wardrobe_items)
    const id = membership.item_id
    if (membership.user_id !== userId || membership.retired_at !== null || item.status !== 'confirmed'
      || typeof id !== 'string' || !id || id.startsWith('catalog:') || id !== item.id) continue
    const garment = normalizeGarment(item, id)
    const previous = eligible.get(id)
    if (!previous || JSON.stringify(garment) < JSON.stringify(previous)) eligible.set(id, garment)
  }
  const garments = [...eligible.values()].sort((a, b) => a.id.localeCompare(b.id))
  const known = Object.fromEntries(fields.map(field => [
    field, garments.filter(garment => (field === 'classification' ? garment.role : garment[field]).value !== null).length,
  ])) as EvidenceCoverage['known']
  const coverage = { eligibleItems: garments.length, unclassifiedItems: garments.length - known.classification, completeScan, known }
  const dna = weights(object(profile).vector)
  const storedSignals = readQuizSignals(object(profile).quiz_signals)
  const signals = storedSignals && {
    primaryOccasion: storedSignals.primaryOccasion,
    style: storedSignals.style,
    fit: storedSignals.fit,
    formality: storedSignals.formality,
    exploration: storedSignals.exploration,
  }
  // Opaque identity is user-scoped and covers the normalized owned snapshot.
  const revision = evidenceDigest(['wardrobe-evidence-v1', userId, coverage, garments])
  return { garments, coverage, revision, dna, signals }
}

export function outfitItems(evidence: WardrobeEvidence): WardrobeItem[] {
  return evidence.garments.flatMap(garment => garment.role.value ? [{
    id: garment.id,
    display_name: garment.name,
    image_url: null,
    layer_role: garment.role.value,
    category: garment.category.value,
    subcategory: garment.subtype.value,
    style_tags: garment.style,
    fit: garment.fit.value ? { weights: garment.fit.value } : null,
    formality_score: garment.formality.value,
  }] : [])
}
