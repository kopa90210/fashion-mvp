import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { PILOT_BRANCH, PRODUCTION_URL, STAGING_URL } from '@/src/lib/config/environment'
import { bottoms, shoes, tops } from '@/src/lib/wardrobe-intelligence/test-wardrobe'
import { POST } from './route'

const mocks = vi.hoisted(() => ({ client: vi.fn(), quota: vi.fn(), metered: vi.fn() }))
vi.mock('server-only', () => ({}))
vi.mock('@/src/lib/supabase/server', () => ({ createClient: mocks.client }))
vi.mock('@/src/lib/stylist/quota', () => ({ reserveStylistQuota: mocks.quota }))
vi.mock('@/src/lib/stylist/metered-wardrobe', () => ({ meteredWardrobe: mocks.metered }))

const makeRequest = (body: unknown = { action: 'daily_find' }, headers: Record<string, string> = {}) =>
  new Request('https://style.example/api/wardrobe/intelligence', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'Idempotency-Key': '11111111-1111-4111-8111-111111111111', ...headers },
    body: typeof body === 'string' ? body : JSON.stringify(body),
  })

function mockWardrobe(rows: unknown[], userId: string | null = 'eval-owner', error?: Error) {
  const query = {
    select: vi.fn().mockReturnThis(), eq: vi.fn().mockReturnThis(), is: vi.fn().mockReturnThis(),
    order: vi.fn().mockReturnThis(), limit: vi.fn().mockResolvedValue({ data: rows, error }),
    maybeSingle: vi.fn().mockResolvedValue({ data: null }),
  }
  mocks.client.mockResolvedValue({
    auth: { getUser: async () => ({ data: { user: userId ? { id: userId } : null } }) },
    from: vi.fn().mockReturnValue(query),
  })
  return query
}

beforeEach(() => {
  vi.stubEnv('VERCEL_ENV', 'preview')
  vi.stubEnv('VERCEL_GIT_COMMIT_REF', PILOT_BRANCH)
  vi.stubEnv('NEXT_PUBLIC_SUPABASE_URL', STAGING_URL)
  vi.stubEnv('STYLEGRAPH_QA_MODE', 'false')
  vi.stubEnv('ENABLE_DAILY_FIND', 'true')
  vi.stubEnv('ENABLE_WARDROBE_INTELLIGENCE', 'false')
  vi.stubEnv('ENABLE_STYLE_TRANSFORMATION', 'false')
  mocks.quota.mockResolvedValue(true)
})

afterEach(() => {
  vi.unstubAllEnvs()
  vi.restoreAllMocks()
  vi.resetAllMocks()
})

describe('Daily Find wardrobe intelligence adapter', () => {
  it.each([
    ['production', PILOT_BRANCH, STAGING_URL],
    ['preview', 'untrusted-branch', STAGING_URL],
    ['preview', PILOT_BRANCH, PRODUCTION_URL],
  ])('denies the feature outside the authorized staging preview (%s, %s, %s)', async (environment, branch, url) => {
    vi.stubEnv('VERCEL_ENV', environment)
    vi.stubEnv('VERCEL_GIT_COMMIT_REF', branch)
    vi.stubEnv('NEXT_PUBLIC_SUPABASE_URL', url)
    expect((await POST(makeRequest())).status).toBe(404)
    expect(mocks.client).not.toHaveBeenCalled()
  })

  it('is independently disabled when legacy wardrobe analysis is on', async () => {
    vi.stubEnv('ENABLE_DAILY_FIND', 'false')
    vi.stubEnv('ENABLE_WARDROBE_INTELLIGENCE', 'true')
    expect((await POST(makeRequest())).status).toBe(404)
    expect(mocks.quota).not.toHaveBeenCalled()
  })

  it('rejects cross-origin requests before auth and quota', async () => {
    expect((await POST(makeRequest(undefined, { Origin: 'https://foreign.example' }))).status).toBe(403)
    expect(mocks.client).not.toHaveBeenCalled()
    expect(mocks.quota).not.toHaveBeenCalled()
  })

  it.each([
    '{invalid', 'x'.repeat(1025), 'null',
    { action: 'daily_find', occasion: 'formal' },
    { action: 'daily_find', desiredRole: 'accessory' },
    { action: 'daily_find', maximumBudgetEgp: -1 },
    { action: 'daily_find', maximumBudgetEgp: 10.5 },
    { action: 'daily_find', maximumBudgetEgp: null },
    { action: 'daily_find', userId: 'another-user', outfitIds: ['item'] },
  ])('rejects malformed, oversized or unexpected input (%j)', async body => {
    expect((await POST(makeRequest(body))).status).toBe(400)
    expect(mocks.client).not.toHaveBeenCalled()
  })

  it('requires an idempotency UUID and a signed-in user', async () => {
    expect((await POST(makeRequest(undefined, { 'Idempotency-Key': '' }))).status).toBe(400)
    const query = mockWardrobe([], null)
    expect((await POST(makeRequest())).status).toBe(401)
    expect(mocks.quota).not.toHaveBeenCalled()
    expect(query.select).not.toHaveBeenCalled()
  })

  it('uses the existing hourly quota before reading evidence', async () => {
    mocks.quota.mockResolvedValue(false)
    const query = mockWardrobe([])
    expect((await POST(makeRequest())).status).toBe(429)
    expect(mocks.quota).toHaveBeenCalledWith('eval-owner', 'api_hourly')
    expect(query.select).not.toHaveBeenCalled()
  })

  it('returns a scoped decision and repeats safely without catalog, AI or outbound network activity', async () => {
    const fetch = vi.spyOn(globalThis, 'fetch').mockRejectedValue(new Error('Outbound fetch was attempted'))
    const foreign = { ...bottoms[0], user_id: 'other' }
    const query = mockWardrobe([...tops, ...shoes, foreign])
    const invocation = () => POST(makeRequest({ action: 'daily_find', occasion: 'work', desiredRole: 'bottom', maximumBudgetEgp: 350 }))
    const [first, second] = await Promise.all([invocation(), invocation()])
    const data = await first.json()
    expect(first.status).toBe(200)
    expect(first.headers.get('Cache-Control')).toBe('private, no-store')
    expect(data).toMatchObject({
      decision: 'BUY', occasion: 'work', budget: { maximum: 350, currency: 'EGP' },
      specification: { role: 'bottom', price: null }, unlockEvidence: { validatedCount: 2 },
    })
    const ids = data.unlockEvidence.examples.flatMap((example: { ownedItemIds: string[] }) => example.ownedItemIds)
    expect(ids).toEqual(expect.arrayContaining(['top-a', 'top-b', 'shoe']))
    expect(ids).not.toContain(foreign.item_id)
    expect(await second.json()).toEqual(data)
    vi.stubEnv('STYLIST_CATALOG_JSON', 'catalog configuration must not enter this path')
    expect(await (await invocation()).json()).toEqual(data)
    expect(query.eq).toHaveBeenCalledWith('user_id', 'eval-owner')
    expect(mocks.metered).not.toHaveBeenCalled()
    expect(fetch).not.toHaveBeenCalled()
  })

  it('scopes concurrent authenticated accounts, and reflects an edit or removal on the next request', async () => {
    const other = [...tops, ...shoes].map(row => ({
      ...row, user_id: 'other', item_id: `other-${row.item_id}`,
      wardrobe_items: { ...row.wardrobe_items, id: `other-${row.item_id}` },
    }))
    mockWardrobe([...tops, ...shoes, ...other])
    const firstClient = await mocks.client()
    mockWardrobe([...tops, ...shoes, ...other], 'other')
    const otherClient = await mocks.client()
    mocks.client.mockResolvedValueOnce(firstClient).mockResolvedValueOnce(otherClient)

    const [first, second] = await Promise.all([POST(makeRequest()), POST(makeRequest())])
    const initial = await first.json()
    const secondUser = await second.json()
    expect(initial.decision).toBe('BUY')
    expect(secondUser.decision).toBe('BUY')
    expect(JSON.stringify(initial)).not.toContain('other-')
    expect(secondUser.unlockEvidence.examples.every((example: { ownedItemIds: string[] }) =>
      example.ownedItemIds.every(id => id.startsWith('other-')))).toBe(true)
    expect(secondUser.wardrobeRevision).not.toBe(initial.wardrobeRevision)

    mockWardrobe([...tops, ...shoes, ...bottoms])
    const edited = await (await POST(makeRequest())).json()
    expect(edited.decision).toBe('RESTYLE')
    expect(edited.decisionId).not.toBe(initial.decisionId)
  })

  it('distinguishes a successful empty read from an unavailable wardrobe', async () => {
    mockWardrobe([])
    const empty = await POST(makeRequest())
    expect(empty.status).toBe(200)
    expect(await empty.json()).toMatchObject({ decision: 'NEED_MORE_DATA', reason: 'EMPTY_WARDROBE' })
    mockWardrobe([], 'eval-owner', new Error('private database detail'))
    const failed = await POST(makeRequest())
    expect(failed.status).toBe(503)
    expect(await failed.json()).toEqual({ error: 'Wardrobe analysis unavailable. Try again.' })
  })

  it.each([
    [null, 'ENABLE_WARDROBE_INTELLIGENCE'],
    ['old_money', 'ENABLE_STYLE_TRANSFORMATION'],
  ])('preserves the legacy response for target %s', async (target, flag) => {
    vi.stubEnv(flag, 'true')
    mockWardrobe([])
    const oldResponse = { facts: { total: 0 }, advice: { summary: 'legacy', priorities: [], item_ids: [] }, target }
    mocks.metered.mockResolvedValue(oldResponse)
    const response = await POST(makeRequest({ target }))
    expect(response.status).toBe(200)
    expect(await response.json()).toEqual(oldResponse)
    expect(mocks.metered).toHaveBeenCalledExactlyOnceWith('eval-owner', expect.any(String), expect.any(Object), target)
  })
})
