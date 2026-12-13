import { describe, expect, it } from 'vitest'
import { DEFAULT_EVALUATION_POLICY, evaluateWardrobe } from './compatibility'
import { bottoms, evidence, garment, shoes, tops } from './test-wardrobe'

describe('wardrobe compatibility samples', () => {
  it('matches a hand-enumerated separable and one-piece opportunity set for footwear', () => {
    const rows = [...tops, ...bottoms, garment('dress', 'one_piece')]
    const result = evaluateWardrobe(evidence(rows), { occasion: 'everyday', desiredRole: 'footwear' }, DEFAULT_EVALUATION_POLICY)
    expect(result.owned.validatedCount).toBe(0)
    for (const gap of result.gaps) {
      expect(gap.unlock).toMatchObject({ structuralOpportunities: 3, evaluatedCount: 3, validatedCount: 3, sampleBoundReached: false })
      expect(gap.unlock.examples.map(example => [...example.ownedItemIds].sort())).toEqual(expect.arrayContaining([
        ['bottom', 'top-a'], ['bottom', 'top-b'], ['dress'],
      ]))
    }
  })

  it('keeps theoretical counts separate after conflicts and incomplete metadata', () => {
    const rows = [
      garment('yellow-top', 'top', 'yellow'), garment('green-top', 'top', 'green'),
      garment('missing-color', 'top', 'unknown'), garment('pink-shoe', 'footwear', 'pink'),
      garment('green-shoe', 'footwear', 'green'),
    ]
    const result = evaluateWardrobe(evidence(rows), { occasion: 'everyday', desiredRole: 'bottom' }, DEFAULT_EVALUATION_POLICY)
    expect(result.gaps[0].unlock).toMatchObject({ structuralOpportunities: 6, evaluatedCount: 6, validatedCount: 1 })
    expect(result.gaps[0].unknown).toBe(2)
  })

  it('deduplicates core looks and excludes accessory or existing layering variation', () => {
    const rows = [
      ...tops, ...bottoms, ...shoes, tops[0],
      garment('bag', 'accessory'), garment('hat', 'accessory'),
      garment('old-blazer', 'outerwear', 'navy', { formality_score: 0.65 }),
    ]
    const result = evaluateWardrobe(evidence(rows), { occasion: 'work', desiredRole: 'outerwear' }, DEFAULT_EVALUATION_POLICY)
    expect(result.owned.validatedCount).toBe(2)
    expect(result.owned.examples.flatMap(example => example.ownedItemIds)).not.toContain('bag')
    const blazer = result.gaps.find(gap => gap.candidate.spec.subtype === 'blazer')
    expect(blazer?.unlock).toMatchObject({ kind: 'layered_variants', structuralOpportunities: 2, validatedCount: 0 })
    expect(blazer?.redundant).toBe(2)
  })

  it('uses the same bound for owned and candidate evaluation and flags unobserved cores', () => {
    const rows = Array.from({ length: 7 }, (_, i) => [
      garment(`top-${i}`, 'top'), garment(`bottom-${i}`, 'bottom'), garment(`foot-${i}`, 'footwear'),
    ]).flat()
    const result = evaluateWardrobe(evidence(rows), { occasion: 'work', desiredRole: 'outerwear' }, { ...DEFAULT_EVALUATION_POLICY, sampleSize: 4 })
    expect(result.owned).toMatchObject({ evaluatedCount: 4, validatedCount: 4, sampleBoundReached: true })
    for (const gap of result.gaps) {
      expect(gap.unlock).toMatchObject({ evaluatedCount: 4, structuralOpportunities: 343, sampleBoundReached: true })
      expect(gap.unlock.examples).toHaveLength(gap.unlock.validatedCount)
    }
  })

  it('counts uncertain substitutes as unresolved even when the hypothetical piece is compatible', () => {
    const rows = [...tops, ...shoes, garment('possible-equivalent', 'bottom', '?')]
    const { gaps } = evaluateWardrobe(evidence(rows), { occasion: 'work', desiredRole: 'bottom' }, DEFAULT_EVALUATION_POLICY)
    for (const gap of gaps) {
      expect(gap.unlock.validatedCount).toBe(0)
      expect(gap.unknown).toBe(2)
    }
  })

  it('rejects incompatible existing looks even when the engine ranks the clothing highly', () => {
    const rows = [garment('Lounge top', 'top'), ...bottoms, garment('Oxford shoes', 'footwear')]
    const { owned } = evaluateWardrobe(evidence(rows, { classic: 1 }), { occasion: 'work' }, DEFAULT_EVALUATION_POLICY)
    expect(owned).toMatchObject({ evaluatedCount: 1, validatedCount: 0 })
  })
})
