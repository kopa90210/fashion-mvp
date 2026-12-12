import { describe, expect, it } from 'vitest'
import { decideDailyFind } from './decision'
import { personalizationOptions, personalizationPrompt, validatePersonalization } from './personalization'
import { evidence, tops, shoes } from './test-wardrobe'

describe('Gemini wardrobe personalization boundary', () => {
  const closet = evidence([...tops, ...shoes], { classic: 0.8, private_key: 1 })
  const input = { occasion: 'work', maximumBudgetEgp: 1500 } as const
  it('presents only existing decisions with validated outfit examples', () => {
    const options = personalizationOptions(closet, input)
    expect(options[0]).toEqual(decideDailyFind(closet, input))
    expect(options.some(option => option.decision === 'BUY')).toBe(true)
    for (const option of options) {
      if (option.decision === 'BUY') expect(option.unlockEvidence.validatedCount).toBeGreaterThanOrEqual(2)
    }
    expect(new Set(options.map(option => option.decisionId)).size).toBe(options.length)
  })
  it('rejects invented options, claims, or reasons', () => {
    const options = personalizationOptions(closet, input)
    expect(validatePersonalization({ option: options.length, reason: 'STYLE_ALIGNMENT' }, options)).toBeNull()
    expect(validatePersonalization({ option: 0, reason: 'VERSATILITY', price: 99 }, options)).toBeNull()
    const buy = options.findIndex(option => option.decision === 'BUY')
    expect(validatePersonalization({ option: buy, reason: 'STYLE_ALIGNMENT' }, options)).toEqual({ option: buy, reason: 'STYLE_ALIGNMENT' })
    expect(validatePersonalization({ option: buy, reason: 'USE_WHAT_YOU_OWN' }, options)).toBeNull()
  })
  it('does not expose raw identifiers, names or arbitrary style keys', () => {
    const prompt = personalizationPrompt(closet, personalizationOptions(closet, input))
    expect(prompt).not.toMatch(/top-a|top-b|eval-owner|private_key/)
    expect(JSON.parse(prompt)).toMatchObject({ fashionDNA: { classic: 0.8 } })
  })
  it('cannot bypass missing evidence or a zero budget', () => {
    expect(personalizationOptions(evidence([]), input)).toEqual([decideDailyFind(evidence([]), input)])
    const zero = { ...input, maximumBudgetEgp: 0 }
    expect(personalizationOptions(closet, zero)).toEqual([decideDailyFind(closet, zero)])
  })
})
