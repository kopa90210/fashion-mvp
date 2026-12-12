import { afterEach, describe, expect, it, vi } from 'vitest'
import { requestDailyFind, toEditorialBrief } from './daily-find-client'

afterEach(() => vi.unstubAllGlobals())

const empty = { evaluatedCount: 0, validatedCount: 0, sampleBoundReached: false, examples: [] }
const base = { version: 1, reason: 'EMPTY_WARDROBE', occasion: 'work', ownedEvidence: empty }
const unknown = { ...base, decision: 'NEED_MORE_DATA', nextInput: 'CONFIRM_GARMENTS' }

describe('Daily Finds client boundary', () => {
  it('uses the authenticated same-origin endpoint and forwards only the supported input', async () => {
    const fetch = vi.fn().mockResolvedValue(Response.json(unknown))
    vi.stubGlobal('fetch', fetch)
    const config = { occasion: 'work', desiredRole: 'bottom', maximumBudgetEgp: 0 } as const
    const key = '00000000-0000-4000-8000-000000000001'
    const controller = new AbortController()
    const response = await requestDailyFind(config, key, controller.signal)
    expect(fetch).toHaveBeenCalledExactlyOnceWith('/api/wardrobe/intelligence', {
      method: 'POST', cache: 'no-store', credentials: 'same-origin', signal: expect.any(AbortSignal),
      headers: { 'Content-Type': 'application/json', 'Idempotency-Key': key },
      body: JSON.stringify({ action: 'daily_find', ...config }),
    })
    expect(response).toMatchObject({ brief: { verdict: 'NEED_MORE_DATA', nextInput: 'CONFIRM_GARMENTS' } })
  })

  it.each([[400, 'request'], [401, 'sign-in'], [403, 'request'], [404, 'disabled'], [429, 'rate-limit'], [503, 'unavailable']])(
    'maps HTTP %i to %s', async (status, problem) => {
      vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response(null, { status: Number(status) })))
      await expect(requestDailyFind({}, 'key')).resolves.toEqual({ problem })
    },
  )

  it('does not show duplicate/reordered evidence or inflate the displayed count', () => {
    expect(toEditorialBrief({
      ...base, decision: 'RESTYLE',
      ownedEvidence: {
        ...empty, evaluatedCount: 2, validatedCount: 2, examples: [
          { ownedItemIds: ['a', 'b'] }, { ownedItemIds: ['b', 'a'] },
        ],
      },
    })).toBeNull()
    expect(toEditorialBrief({
      ...base, decision: 'RESTYLE', ownedEvidence: { ...empty, evaluatedCount: 2, validatedCount: 2 },
    })).toBeNull()
  })

  it('rejects legacy results and unknown contract versions', () => {
    expect(toEditorialBrief({ status: 'shop', looks: [] })).toBeNull()
    expect(toEditorialBrief({ ...unknown, version: 2 })).toBeNull()
  })
})
