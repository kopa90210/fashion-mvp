import { describe, expect, it } from 'vitest'
import { buildWardrobeEvidence, outfitItems, WARDROBE_EVIDENCE_LIMIT } from './evidence'

const owner = 'u'
const row = (id: string, attributes: Record<string, unknown> = {}, membership: Record<string, unknown> = {}) => ({
  user_id: owner, item_id: id, retired_at: null,
  wardrobe_items: { id, status: 'confirmed', category: 'top', layer_role: 'base_layer', display_name: 'Top', ...attributes },
  ...membership,
})
const build = (rows: unknown[]) => buildWardrobeEvidence(owner, rows, null)

describe('confirmed wardrobe evidence', () => {
  it('accepts a confirmed curated membership and rejects inactive, foreign, draft, mismatched and catalog-only evidence', () => {
    const result = build([
      row('curated', { source: 'curated' }),
      row('inactive', {}, { retired_at: '2026-12-10' }),
      row('foreign', {}, { user_id: 'other' }),
      row('draft', { status: 'draft' }),
      row('mismatch', { id: 'someone-elses-item' }),
      row('catalog:one'),
      { item_id: 'style-only' },
    ])
    expect(result.garments.map(item => item.id)).toEqual(['curated'])
  })

  it('keeps missing and contradictory metadata unknown in a partial wardrobe', () => {
    const evidence = build([row('unknown', { category: null, layer_role: null }), row('conflict', { layer_role: 'bottom' }), row('a')])
    expect(evidence.coverage).toMatchObject({ eligibleItems: 3, unclassifiedItems: 2, known: { color: 0, fit: 0, classification: 1 } })
    expect(evidence.garments[2].role).toEqual({ value: null, provenance: 'unknown' })
    expect(outfitItems(evidence).map(item => item.id)).toEqual(['a'])
  })

  it('normalizes stored aliases and validates structured attribute values', () => {
    const result = build([row('a', {
      category: null, layer_role: 'shoe', color: { primary: 'Gray' }, material: { primary: 'leather' }, pattern: 'unknown',
      fit: { weights: { regular: 0.8, slim: 4 } }, formality_score: 0, season_weights: { fall: 1, summer: -2 },
    })])
    expect(result.garments[0]).toMatchObject({
      category: { value: 'footwear', provenance: 'normalized' }, role: { value: 'footwear', provenance: 'normalized' },
      color: { value: 'grey', provenance: 'normalized' }, material: { value: 'leather', provenance: 'stored' },
      pattern: { value: null, provenance: 'unknown' }, fit: { value: { regular: 0.8 } }, formality: { value: 0 }, season: { value: { fall: 1 } },
    })
  })

  it('deduplicates IDs and produces a stable revision across row and weight ordering', () => {
    const a = row('a', { style_tags: { minimal: 0.5, classic: 1 } })
    const b = row('b')
    const result = build([a, b, a])
    expect(result.coverage.eligibleItems).toBe(2)
    expect(result.revision).toBe(build([b, row('a', { style_tags: { classic: 1, minimal: 0.5 } })]).revision)
    expect(result.revision).not.toBe(build([a]).revision)
    expect(result.revision).not.toBe(build([a, row('b', { color: { primary: 'navy' } })]).revision)
    expect(build([]).revision).not.toBe(buildWardrobeEvidence('other', [], null).revision)
  })

  it('reports a scan cutoff independently of the metadata completeness counts', () => {
    const rows = Array.from({ length: WARDROBE_EVIDENCE_LIMIT + 1 }, (_, index) => row(String(index)))
    expect(build(rows.slice(0, -1)).coverage.completeScan).toBe(true)
    expect(build(rows).coverage).toMatchObject({ eligibleItems: WARDROBE_EVIDENCE_LIMIT, completeScan: false })
  })
})
