import { afterEach, describe, expect, it, vi } from 'vitest'
import { isValidOutfitStructure } from '@/src/lib/outfit/engine'
import { DEFAULT_EVALUATION_POLICY } from './compatibility'
import { decideDailyFind } from './decision'
import { outfitItems } from './evidence'
import { evaluationCases, snapshot } from './evaluation-cases'
import { bottoms, evidence, shoes, tops } from './test-wardrobe'

afterEach(() => vi.unstubAllEnvs())

describe('catalog-free Daily Find deterministic evaluation', () => {
  it.each(evaluationCases)('$name → $expected with valid evidence', testCase => {
    vi.stubEnv('STYLIST_CATALOG_JSON', '')
    vi.stubEnv('GROQ_DAILY_API_KEY', '')
    vi.stubEnv('GEMINI_DAILY_API_KEY', '')
    const wardrobe = snapshot(testCase)
    const result = decideDailyFind(wardrobe, testCase.input)
    expect(result.decision).toBe(testCase.expected)
    expect(result.wardrobeRevision).toBe(wardrobe.revision)
    expect(result).toEqual(decideDailyFind(wardrobe, testCase.input))
    const reordered = decideDailyFind(snapshot({ ...testCase, rows: [...testCase.rows].reverse() }), testCase.input)
    if (wardrobe.coverage.completeScan) expect(result).toEqual(reordered)
    else expect(reordered).toMatchObject({ decision: 'NEED_MORE_DATA', reason: 'INCOMPLETE_SCAN' })

    const owned = new Map(outfitItems(wardrobe).map(item => [item.id, item]))
    const examples = (samples: readonly { ownedItemIds: readonly string[] }[], candidateRole?: Parameters<typeof isValidOutfitStructure>[0][number]['layer_role']) => {
      const signatures = new Set<string>()
      for (const example of samples) {
        expect(new Set(example.ownedItemIds).size).toBe(example.ownedItemIds.length)
        const items = example.ownedItemIds.map(id => {
          expect(owned.has(id)).toBe(true)
          return owned.get(id)!
        })
        if (candidateRole) expect(isValidOutfitStructure([...items, { layer_role: candidateRole }])).toBe(true)
        else expect(isValidOutfitStructure(items)).toBe(true)
        signatures.add(JSON.stringify([...example.ownedItemIds].sort()))
      }
      expect(signatures.size).toBe(samples.length)
    }
    expect(result.ownedEvidence.validatedCount).toBe(result.ownedEvidence.examples.length)
    expect(result.ownedEvidence.validatedCount).toBeLessThanOrEqual(result.ownedEvidence.evaluatedCount)
    examples(result.ownedEvidence.examples)
    if (result.decision === 'BUY') {
      expect(result.coverage.completeScan).toBe(true)
      expect(result.specification).toMatchObject({ kind: 'hypothetical_garment', price: null })
      expect(result).not.toHaveProperty('product')
      expect(result.limitations).toContain('PRICE_UNKNOWN')
      if (testCase.input?.maximumBudgetEgp) {
        expect(result.budget?.maximum).toBe(testCase.input.maximumBudgetEgp)
        expect(result.limitations).toContain('BUDGET_REQUIRES_PRICE_CHECK')
      }
      if (testCase.subtype) expect(result.specification.subtype).toBe(testCase.subtype)
      const unlock = result.unlockEvidence
      expect(unlock.validatedCount).toBe(unlock.examples.length)
      expect(unlock.validatedCount).toBeGreaterThanOrEqual(2)
      expect(unlock.validatedCount).toBeLessThanOrEqual(unlock.evaluatedCount)
      expect(unlock.evaluatedCount).toBeLessThanOrEqual(unlock.structuralOpportunities)
      examples(unlock.examples, result.specification.role)
    }
    if (result.decision === 'NO_BUY' && result.reason !== 'BUDGET_EXCLUDES_PURCHASE') {
      expect(result.gapEvidence?.evaluatedCount).toBeGreaterThan(0)
      expect(result.gapEvidence?.incrementalCount).toBeLessThan(2)
      if (result.reason === 'OWNED_SUBSTITUTE') {
        expect(result.gapEvidence?.ownedSubstitutionCount).toBe(result.gapEvidence?.evaluatedCount)
      }
    }
    if (result.decision === 'RESTYLE') expect(result.ownedEvidence.examples.length).toBeGreaterThan(0)
  })

  it('changes decision identity for edits, removals, preferences, budget, occasion and policy changes', () => {
    const rows = [...tops, ...bottoms, ...shoes]
    const original = evidence(rows)
    const baseline = decideDailyFind(original)
    for (const next of [
      decideDailyFind(evidence(rows.slice(1))),
      decideDailyFind(evidence(rows, { classic: 1 })),
      decideDailyFind(original, { maximumBudgetEgp: 400 }),
      decideDailyFind(original, { occasion: 'work' }),
      decideDailyFind(original, {}, { ...DEFAULT_EVALUATION_POLICY, version: 'test-v2' }),
      decideDailyFind(original, {}, { ...DEFAULT_EVALUATION_POLICY, minNewExamples: 4 }),
    ]) expect(next.decisionId).not.toBe(baseline.decisionId)
  })

  it.each([-1, 1.5, Number.NaN, Infinity, 100_001])('rejects an invalid budget %s', maximumBudgetEgp => {
    expect(() => decideDailyFind(evidence([]), { maximumBudgetEgp })).toThrow(RangeError)
  })
})
