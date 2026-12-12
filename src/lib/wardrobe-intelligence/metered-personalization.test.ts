import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { personalizeDailyFind } from './metered-personalization'
import { decideDailyFind } from './decision'
import { evidence, tops, shoes } from './test-wardrobe'

const mocks = vi.hoisted(() => ({ adapter: vi.fn(), persisted: vi.fn() }))
vi.mock('server-only', () => ({}))
vi.mock('@/src/lib/ai/outfit-adapters', () => ({ outfitAdapter: mocks.adapter }))
vi.mock('@/src/lib/ai/persisted', () => ({ decidePersisted: mocks.persisted }))

const closet = evidence([...tops, ...shoes], { classic: 0.8 })
const input = { occasion: 'work', maximumBudgetEgp: 1500 } as const
const base = decideDailyFind(closet, input)

beforeEach(() => {
  vi.useFakeTimers()
  vi.setSystemTime(new Date('2026-12-12T22:00:00Z'))
  mocks.adapter.mockReturnValue({ provider: 'gemini', model: 'test-gemini', generate: vi.fn() })
})
afterEach(() => { vi.useRealTimers(); vi.resetAllMocks() })

describe('metered Gemini Daily Finds', () => {
  it('requests one Gemini provider slot and reuses the daily ledger key', async () => {
    mocks.persisted.mockResolvedValue({ value: { option: 0, reason: 'STYLE_ALIGNMENT' },
      provenance: { provider: 'gemini', source: 'PRIMARY_AI' } })
    const first = await personalizeDailyFind('eval-owner', closet, input, base)
    const second = await personalizeDailyFind('eval-owner', closet, input, base)
    expect(first).toEqual({ decision: base, personalization: { source: 'gemini', reason: 'STYLE_ALIGNMENT' } })
    expect(second).toEqual(first)
    const [a, b] = mocks.persisted.mock.calls.map(call => call[0])
    expect(a.key).toEqual(b.key)
    expect(a.fingerprint).toEqual(b.fingerprint)
    expect(a.primary.provider).toBe('gemini')
    expect(a.secondary).toBeNull()
    expect(a.validate({ option: 999, reason: 'STYLE_ALIGNMENT' })).toBeNull()
  })
  it('never labels rule fallback as Gemini or calls Gemini for empty wardrobes', async () => {
    mocks.persisted.mockRejectedValue(new Error('ledger unavailable'))
    expect(await personalizeDailyFind('eval-owner', closet, input, base)).toEqual({
      decision: base, personalization: { source: 'rules' },
    })
    mocks.persisted.mockClear()
    const empty = evidence([])
    const emptyDecision = decideDailyFind(empty, input)
    expect(await personalizeDailyFind('eval-owner', empty, input, emptyDecision)).toEqual({
      decision: emptyDecision, personalization: { source: 'rules' },
    })
    expect(mocks.persisted).not.toHaveBeenCalled()
  })
})
