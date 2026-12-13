import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { PILOT_BRANCH, QA_PROJECT_ID, STAGING_URL } from './environment'
import { outfitAdapter } from '@/src/lib/ai/outfit-adapters'
import { generateDailyOutfit } from '@/src/lib/outfit/ai-service'
import { GroqVisionTransport } from '@/src/lib/pipeline/ai/adapters/groq-transport'
import { HttpJsonTransport } from '@/src/lib/pipeline/ai/adapters/transport'
import { classifyWithGemini } from '@/src/lib/stylist/gemini'
import { enabledMerchants, searchAuthorizedMerchants } from '@/src/lib/stylist/merchant-search'
import { discoverRetailerLeads } from '@/src/lib/stylist/product-discovery'
import { verifyRetailerProducts } from '@/src/lib/stylist/retailer-verification'
import { fetchMerchantProducts } from '@/src/lib/stylist/shopify-merchant'

vi.mock('server-only', () => ({}))

const fetcher = vi.fn<typeof fetch>()
const intent = { mode: 'shop', occasion: 'work', role: 'bottom', budget: 1500 } as const

beforeEach(() => {
  fetcher.mockReset()
  vi.stubGlobal('fetch', fetcher)
  for (const [key, value] of Object.entries({
    STYLEGRAPH_QA_MODE: 'true',
    VERCEL_ENV: 'preview',
    VERCEL_GIT_COMMIT_REF: PILOT_BRANCH,
    VERCEL_PROJECT_ID: QA_PROJECT_ID,
    NEXT_PUBLIC_SUPABASE_URL: STAGING_URL,
    GROQ_DAILY_API_KEY: 'groq-fixture',
    GROQ_DAILY_MODEL: 'model',
    GEMINI_DAILY_API_KEY: 'gemini-fixture',
    GEMINI_DAILY_MODEL: 'model',
    TAVILY_API_KEY: 'tavily-fixture',
    STYLIST_AUTHORIZED_MERCHANTS: 'ravin',
    STYLIST_SHOPIFY_RAVIN_TOKEN: 'merchant-fixture',
    AI_OUTFIT_SERVICE_URL: 'https://worker.example',
  })) vi.stubEnv(key, value)
})

afterEach(() => {
  vi.unstubAllEnvs()
  vi.unstubAllGlobals()
})

it('disables both metered providers and direct Gemini classification while retaining credentials', async () => {
  expect(outfitAdapter('groq', 'fixture')).toBeNull()
  expect(outfitAdapter('gemini', 'fixture')).toBeNull()
  expect(await classifyWithGemini('fixture', { key: 'configured-fixture', model: 'model', fetcher })).toBeNull()
  expect(fetcher).not.toHaveBeenCalled()
  expect(process.env.GEMINI_DAILY_API_KEY).toBe('gemini-fixture')
  expect(process.env.GROQ_DAILY_API_KEY).toBe('groq-fixture')
})

it('keeps the normal provider path outside QA and checks retained adapters before fetch', async () => {
  vi.stubEnv('VERCEL_ENV', 'production')
  const adapter = outfitAdapter('groq', 'fixture')
  expect(adapter).not.toBeNull()

  vi.stubEnv('VERCEL_ENV', 'preview')
  await expect(adapter?.generate(new AbortController().signal, vi.fn()))
    .rejects.toThrow('External AI is disabled for staging QA')
  expect(fetcher).not.toHaveBeenCalled()
})

it('blocks Tavily discovery, merchant fetches, and retailer evidence fetches', async () => {
  const lead = { retailer: 'www.defacto.com.eg', title: 'Men chinos', url: 'https://www.defacto.com.eg/chino-123456' }
  expect(await discoverRetailerLeads(intent, 'masculine', fetcher)).toEqual({ status: 'disabled', leads: [] })
  expect(enabledMerchants()).toEqual([])
  expect(await searchAuthorizedMerchants(intent, 'masculine')).toEqual([])
  expect(await fetchMerchantProducts('ravin', intent, 'masculine', fetcher)).toEqual([])
  expect(await verifyRetailerProducts([lead], intent, 'masculine', fetcher)).toEqual([])
  expect(fetcher).not.toHaveBeenCalled()
  expect(process.env.TAVILY_API_KEY).toBe('tavily-fixture')
  expect(process.env.STYLIST_SHOPIFY_RAVIN_TOKEN).toBe('merchant-fixture')
})

it('blocks the legacy hosted outfit service and both optional TypeScript AI transports', async () => {
  expect(await generateDailyOutfit('fixture', {}, [
    { id: 'top', display_name: 'Top', layer_role: 'base_layer', style_tags: {}, image_url: null },
  ])).toBeNull()
  const request = { stage: 'detection', imageUrl: 'https://images.example/item.png', prompt: 'fixture' } as const
  const groq = new GroqVisionTransport({ apiKey: 'fixture', model: 'model' })
  const transport = new HttpJsonTransport({
    providerName: 'Fixture', apiKey: 'fixture', model: 'model', baseUrl: 'https://provider.example',
  })
  await expect(groq.generate(request)).rejects.toThrow('External AI is disabled for staging QA')
  await expect(transport.generate(request)).rejects.toThrow('External AI is disabled for staging QA')
  expect(fetcher).not.toHaveBeenCalled()
})
