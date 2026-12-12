import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { PILOT_BRANCH, STAGING_URL } from '@/src/lib/config/environment'
import { buildWardrobeEvidence } from '@/src/lib/wardrobe-intelligence/evidence'
import { decideDailyFind } from '@/src/lib/wardrobe-intelligence/decision'
import { tops, shoes } from '@/src/lib/wardrobe-intelligence/test-wardrobe'
import { POST } from './route'

const mocks = vi.hoisted(() => ({ client: vi.fn(), quota: vi.fn(), wardrobe: vi.fn(), verify: vi.fn() }))
vi.mock('server-only', () => ({}))
vi.mock('@/src/lib/supabase/server', () => ({ createClient: mocks.client }))
vi.mock('@/src/lib/stylist/quota', () => ({ reserveStylistQuota: mocks.quota }))
vi.mock('@/src/lib/stylist/wardrobe', () => ({ loadDailyFindWardrobe: mocks.wardrobe }))

vi.mock('@/src/lib/stylist/retailer-verification', () => ({ verifyRetailerOffers: mocks.verify }))

const evidence = buildWardrobeEvidence('eval-owner', [...tops, ...shoes], null)
const decision = decideDailyFind(evidence, { occasion: 'work', maximumBudgetEgp: 1500 })
const input = { occasion: 'work', maximumBudgetEgp: 1500, collection: 'masculine', decisionId: decision.decisionId }
const request = (body: unknown = input, headers: Record<string, string> = {}) =>
  new Request('https://demo.example/api/wardrobe/intelligence/retailers', {
    method: 'POST', headers: { 'Content-Type': 'application/json', ...headers }, body: JSON.stringify(body),
  })

beforeEach(() => {
  vi.stubEnv('VERCEL_ENV', 'preview')
  vi.stubEnv('VERCEL_GIT_COMMIT_REF', PILOT_BRANCH)
  vi.stubEnv('NEXT_PUBLIC_SUPABASE_URL', STAGING_URL)
  vi.stubEnv('STYLEGRAPH_QA_MODE', 'false')
  vi.stubEnv('ENABLE_DAILY_FIND', 'true')
  vi.stubEnv('TAVILY_API_KEY', 'test-only')
  mocks.client.mockResolvedValue({ auth: { getUser: async () => ({ data: { user: { id: 'eval-owner' } } }) } })
  mocks.quota.mockResolvedValue(true)
  mocks.wardrobe.mockResolvedValue(evidence)
  mocks.verify.mockImplementation(async leads => ({ leads, products: [] }))
})
afterEach(() => { vi.unstubAllEnvs(); vi.restoreAllMocks(); vi.resetAllMocks() })

describe('Daily Finds retailer search', () => {
  it('searches both allowed domains with one bounded request, without leaking wardrobe identity', async () => {
    expect(decision.decision).toBe('BUY')
    if (decision.decision !== 'BUY') throw new Error('Expected BUY fixture')
    const title = ['Men', decision.specification.color, decision.specification.subtype].filter(Boolean).join(' ')
    const network = vi.spyOn(globalThis, 'fetch').mockResolvedValue(new Response(JSON.stringify({ results: [
      { title, url: 'https://www.defacto.com.eg/en-eg/men-chinos-123456', priceEgp: 99 },
      { title, url: 'https://www.lcwaikiki.eg/en-eg/men-trousers-123457', stock: 'in_stock' },
      { title, url: 'https://foreign.example/men-trousers-123458' },
      { title: 'Men green jeans', url: 'https://www.defacto.com.eg/en-eg/men-jeans-123459' },
    ] })))
    const res = await POST(request())
    expect(res.status).toBe(200)
    const result = await res.json()
    expect(result.status).toBe('ok')
    expect(result.leads).toHaveLength(2)
    expect(result.leads.every((lead: { offer: unknown }) => lead.offer === null)).toBe(true)
    expect(mocks.verify).toHaveBeenCalledTimes(1)
    expect(JSON.stringify(result)).not.toMatch(/priceEgp|in_stock|foreign.example/)
    expect(network).toHaveBeenCalledTimes(1)
    const [url, options] = network.mock.calls[0]
    expect(url).toBe('https://api.tavily.com/search')
    expect(JSON.parse(String(options?.body))).toMatchObject({
      include_domains: ['www.defacto.com.eg', 'www.lcwaikiki.eg'], search_depth: 'basic',
    })
    expect(String(options?.body)).not.toContain('eval-owner')
    expect(String(options?.body)).not.toContain(decision.decisionId)
    expect(mocks.quota).toHaveBeenCalledWith('eval-owner', 'gemini_daily')
  })
  it('denies production before auth', async () => {
    vi.stubEnv('VERCEL_ENV', 'production')
    expect((await POST(request())).status).toBe(404)
    expect(mocks.client).not.toHaveBeenCalled()
  })
  it('denies foreign origins before auth', async () => {
    expect((await POST(request(input, { Origin: 'https://foreign.example' }))).status).toBe(403)
    expect(mocks.client).not.toHaveBeenCalled()
  })
  it('rejects arbitrary query and zero budgets', async () => {
    expect((await POST(request({ ...input, query: 'untrusted' }))).status).toBe(400)
    expect((await POST(request({ ...input, maximumBudgetEgp: 0 }))).status).toBe(400)
    expect(mocks.client).not.toHaveBeenCalled()
  })
  it('denies unauthenticated users', async () => {
    mocks.client.mockResolvedValue({ auth: { getUser: async () => ({ data: { user: null } }) } })
    expect((await POST(request())).status).toBe(401)
    expect(mocks.quota).not.toHaveBeenCalled()
  })
  it('does not spend discovery quota on stale or non-BUY decisions', async () => {
    const network = vi.spyOn(globalThis, 'fetch')
    expect((await POST(request({ ...input, decisionId: '0'.repeat(64) }))).status).toBe(409)
    mocks.wardrobe.mockResolvedValue(buildWardrobeEvidence('eval-owner', [], null))
    expect((await POST(request())).status).toBe(409)
    expect(mocks.quota).not.toHaveBeenCalledWith('eval-owner', 'gemini_daily')
    expect(network).not.toHaveBeenCalled()
  })
  it('fails closed when discovery quota is exhausted', async () => {
    mocks.quota.mockResolvedValueOnce(true).mockResolvedValueOnce(false)
    const network = vi.spyOn(globalThis, 'fetch')
    expect((await POST(request())).status).toBe(429)
    expect(network).not.toHaveBeenCalled()
  })
})
