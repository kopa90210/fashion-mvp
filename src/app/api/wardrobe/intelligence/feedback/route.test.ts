import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { PILOT_BRANCH, PRODUCTION_URL, QA_PROJECT_ID, REQUIRE_QA_HEADER, STAGING_URL } from '@/src/lib/config/environment'
import { dailyFindFixtures } from '@/src/lib/wardrobe-intelligence/fixtures'
import { DAILY_FIND_FEEDBACK_HEADER } from '@/src/lib/wardrobe-intelligence/feedback-contract'
import { POST as feedback } from './route'
import { POST as decide } from '../route'

const mocks = vi.hoisted(() => ({
  client: vi.fn(), quota: vi.fn(), load: vi.fn(), decide: vi.fn(), issue: vi.fn(), record: vi.fn(),
}))
vi.mock('server-only', () => ({}))
vi.mock('@/src/lib/supabase/server', () => ({ createClient: mocks.client }))
vi.mock('@/src/lib/stylist/quota', () => ({ reserveStylistQuota: mocks.quota }))
vi.mock('@/src/lib/stylist/wardrobe', () => ({ loadDailyFindWardrobe: mocks.load }))
vi.mock('@/src/lib/wardrobe-intelligence/decision', () => ({ decideDailyFind: mocks.decide }))
vi.mock('@/src/lib/wardrobe-intelligence/feedback-store', () => ({
  registerDailyFindReceipt: mocks.issue, recordDailyFindFeedback: mocks.record,
}))
vi.mock('@/src/lib/stylist/metered-wardrobe', () => ({ meteredWardrobe: vi.fn() }))

const decisionId = 'a'.repeat(64)
const wardrobeRevision = 'b'.repeat(64)
const input = { version: 1, decisionId, wardrobeRevision, event: 'decision_viewed' }
const issued = { ...dailyFindFixtures.buy, decisionId, wardrobeRevision }
const eventId = '11111111-1111-4111-8111-111111111111'

function request(body: unknown = input, headers: Record<string, string> = {}, path = '/feedback') {
  return new Request('https://style.example/api/wardrobe/intelligence' + path, {
    method: 'POST', body: JSON.stringify(body),
    headers: { 'Content-Type': 'application/json', 'Idempotency-Key': eventId, ...headers },
  })
}

beforeEach(() => {
  vi.stubEnv('VERCEL_ENV', 'preview')
  vi.stubEnv('VERCEL_TARGET_ENV', 'preview')
  vi.stubEnv('VERCEL_GIT_COMMIT_REF', PILOT_BRANCH)
  vi.stubEnv('NEXT_PUBLIC_SUPABASE_URL', STAGING_URL)
  vi.stubEnv('ENABLE_DAILY_FIND', 'true')
  vi.stubEnv('ENABLE_DAILY_FIND_FEEDBACK', 'true')
  vi.stubEnv('STYLEGRAPH_QA_MODE', 'false')
  mocks.client.mockResolvedValue({ auth: { getUser: async () => ({ data: { user: { id: 'session-owner' } } }) } })
  mocks.quota.mockResolvedValue(true)
  mocks.decide.mockReturnValue(issued)
  mocks.issue.mockResolvedValue(undefined)
  mocks.record.mockResolvedValue({ status: 'recorded', eventId })
})
afterEach(() => { vi.unstubAllEnvs(); vi.resetAllMocks() })

describe('WI-5 feedback HTTP boundary', () => {
  it.each([
    ['ENABLE_DAILY_FIND', 'false'],
    ['ENABLE_DAILY_FIND_FEEDBACK', 'false'],
    ['VERCEL_ENV', 'production'],
    ['VERCEL_GIT_COMMIT_REF', 'unapproved'],
    ['NEXT_PUBLIC_SUPABASE_URL', PRODUCTION_URL],
  ])('fails closed with %s=%s', async (key, value) => {
    vi.stubEnv(key, value)
    expect((await feedback(request())).status).toBe(404)
    expect(mocks.client).not.toHaveBeenCalled()
    expect(mocks.record).not.toHaveBeenCalled()
  })

  it('does not write QA traffic to the pilot ledger', async () => {
    expect((await feedback(request(input, { [REQUIRE_QA_HEADER]: 'true' }))).status).toBe(404)
    expect((await decide(request({ action: 'daily_find' }, { [REQUIRE_QA_HEADER]: 'true' }, ''))).status).toBe(404)
    vi.stubEnv('VERCEL_PROJECT_ID', QA_PROJECT_ID)
    vi.stubEnv('STYLEGRAPH_QA_MODE', 'true')
    expect((await feedback(request())).status).toBe(404)
    expect(mocks.issue).not.toHaveBeenCalled()
    expect(mocks.record).not.toHaveBeenCalled()
  })

  it('requires same origin, authentication, and the existing API quota', async () => {
    expect((await feedback(request(input, { Origin: 'https://elsewhere.example' }))).status).toBe(403)
    mocks.client.mockResolvedValueOnce({ auth: { getUser: async () => ({ data: { user: null } }) } })
    expect((await feedback(request())).status).toBe(401)
    expect(mocks.quota).not.toHaveBeenCalled()
    mocks.quota.mockResolvedValue(false)
    expect((await feedback(request())).status).toBe(429)
    expect(mocks.record).not.toHaveBeenCalled()
  })

  it.each([
    { ...input, version: 2 },
    { ...input, decisionId: 'made-up' },
    { ...input, event: 'completed_sale' },
    { ...input, userId: 'another-account' },
    { ...input, cohort: 'qa' },
    { ...input, freeText: 'private content' },
    { ...input, outfitIndex: 0 },
    { ...input, event: 'outfit_accepted' },
    { ...input, event: 'outfit_accepted', outfitIndex: 12 },
    { ...input, event: 'outfit_accepted', outfitIndex: -1 },
    { ...input, unsupported: 'a'.repeat(1024) },
  ])('rejects invalid payload %# without calling the ledger', async body => {
    expect((await feedback(request(body))).status).toBe(400)
    expect(mocks.client).not.toHaveBeenCalled()
    expect(mocks.record).not.toHaveBeenCalled()
  })

  it('ignores the request UUID when replaying a semantic event', async () => {
    const body = { ...input, event: 'outfit_accepted', outfitIndex: 1 }
    const first = await feedback(request(body))
    const second = await feedback(request(body, { 'Idempotency-Key': 'another-key' }))
    expect(first.status).toBe(200)
    expect(first.headers.get('Cache-Control')).toBe('private, no-store')
    expect(await first.json()).toEqual({ version: 1, eventId })
    expect(await second.json()).toEqual({ version: 1, eventId })
    expect(mocks.record.mock.calls).toEqual([
      ['session-owner', body], ['session-owner', body],
    ])
  })

  it.each([
    ['not_found', 404],
    ['revision_mismatch', 409],
    ['conflict', 409],
    ['invalid_event', 400],
  ])('maps the ledger’s %s outcome to HTTP %i', async (status, expected) => {
    mocks.record.mockResolvedValue({ status })
    expect((await feedback(request())).status).toBe(expected)
  })

  it('returns a generic temporary error when the ledger is unavailable', async () => {
    mocks.record.mockRejectedValue(new Error('private database detail'))
    const response = await feedback(request())
    expect(response.status).toBe(503)
    expect(await response.json()).toEqual({ error: 'Feedback unavailable. Try again.' })
  })
})

describe('WI-3 receipt integration', () => {
  const briefRequest = () => request({ action: 'daily_find' }, {}, '')

  it('keeps the decision envelope and advertises feedback after issuing a receipt', async () => {
    const response = await decide(briefRequest())
    expect(response.status).toBe(200)
    expect(response.headers.get(DAILY_FIND_FEEDBACK_HEADER)).toBe('1')
    expect(await response.json()).toEqual(issued)
    expect(mocks.issue).toHaveBeenCalledExactlyOnceWith('session-owner', issued)
  })

  it('does not advertise feedback when receipt storage is unavailable or disabled', async () => {
    mocks.issue.mockRejectedValueOnce(new Error('Local database not migrated'))
    const response = await decide(briefRequest())
    expect(response.headers.has(DAILY_FIND_FEEDBACK_HEADER)).toBe(false)
    expect(await response.json()).toEqual(issued)
    vi.stubEnv('ENABLE_DAILY_FIND_FEEDBACK', 'false')
    const disabled = await decide(briefRequest())
    expect(disabled.headers.has(DAILY_FIND_FEEDBACK_HEADER)).toBe(false)
    expect(mocks.issue).toHaveBeenCalledTimes(1)
  })
})
