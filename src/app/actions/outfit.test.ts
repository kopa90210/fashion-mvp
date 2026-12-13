/**
 * Tests for src/app/actions/outfit.ts
 *
 * Run with:  npx vitest run src/app/actions/outfit.test.ts
 *
 * All Supabase calls are mocked — no real database is hit.
 * The mock uses a chainable builder that mirrors the Supabase
 * PostgREST API so each `.from('table').select(...).eq(...)` chain
 * resolves to whatever fixture data the test configures.
 */

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { PILOT_BRANCH, QA_PROJECT_ID, STAGING_URL } from '@/src/lib/config/environment'
import { generateMeteredDaily } from '@/src/lib/outfit/metered-daily'

vi.mock('server-only', () => ({}))

const mediaMocks = vi.hoisted(() => ({
  signedOwnedPrivateUrl: vi.fn(async (_client: unknown, id: string) => `https://signed.test/${id}`),
}))
vi.mock('@/src/lib/media/private-media', () => mediaMocks)
vi.mock('@/src/lib/outfit/metered-daily', () => ({ generateMeteredDaily: vi.fn() }))

// ---------------------------------------------------------------------------
// Supabase mock setup
// ---------------------------------------------------------------------------

/**
 * tableResponses lets each test say "when someone queries table X,
 * return this data/error". The mock builder reads from here.
 */
let tableResponses: Record<
  string,
  { data: unknown; error: unknown }
> = {}

let tableResponseSequences: Record<
  string,
  { data: unknown; error: unknown }[]
> = {}

/** Track which tables had .insert() called and with what payload. */
let insertCalls: Record<string, unknown[]> = {}

/** Track which tables had .update() called and with what payload. */
let updateCalls: Record<string, unknown[]> = {}

let rpcCalls: Array<{ name: string; payload: unknown }> = []
let rpcResponse: { data: unknown; error: unknown } = { data: 'saved', error: null }
let rpcResponseSequence: Array<{ data: unknown; error: unknown }> = []

let queryBuilders: Array<{ table: string; builder: Record<string, unknown> }> = []

/**
 * Build a chainable mock that mimics the Supabase query builder.
 *
 * Every chaining method (select, eq, in, single, insert, update)
 * returns `this` so the chain keeps working.  The terminal methods
 * (single, execute, or awaiting the builder itself) resolve the
 * configured fixture from `tableResponses[tableName]`.
 */
function createQueryBuilder(tableName: string) {
  const response = () => {
    const sequence = tableResponseSequences[tableName]
    if (sequence?.length) {
      return sequence.shift() ?? { data: null, error: null }
    }
    return tableResponses[tableName] ?? { data: null, error: null }
  }

  const builder: Record<string, unknown> = {
    select: vi.fn().mockReturnThis(),
    eq: vi.fn().mockReturnThis(),
    in: vi.fn().mockReturnThis(),
    gte: vi.fn().mockReturnThis(),
    lte: vi.fn().mockReturnThis(),
    gt: vi.fn().mockReturnThis(),
    lt: vi.fn().mockReturnThis(),
    order: vi.fn().mockReturnThis(),
    limit: vi.fn().mockReturnThis(),
    single: vi.fn().mockImplementation(() => response()),
    maybeSingle: vi.fn().mockImplementation(() => response()),
    insert: vi.fn().mockImplementation((payload: unknown) => {
      if (!insertCalls[tableName]) insertCalls[tableName] = []
      insertCalls[tableName].push(payload)
      // Return a builder that supports chaining .select().single()
      const insertBuilder: Record<string, unknown> = {
        select: vi.fn().mockReturnThis(),
        single: vi.fn().mockImplementation(() => response()),
        eq: vi.fn().mockReturnThis(),
      }
      // Make the insert builder thenable so `await supabase.from().insert()` works
      insertBuilder.then = (resolve: (v: unknown) => unknown) =>
        resolve(response())
      return insertBuilder
    }),
    update: vi.fn().mockImplementation((payload: unknown) => {
      if (!updateCalls[tableName]) updateCalls[tableName] = []
      updateCalls[tableName].push(payload)
      const updateBuilder: Record<string, unknown> = {
        eq: vi.fn().mockReturnThis(),
        single: vi.fn().mockImplementation(() => response()),
      }
      updateBuilder.then = (resolve: (v: unknown) => unknown) =>
        resolve(response())
      return updateBuilder
    }),
    upsert: vi.fn().mockReturnThis(),
  }

  // Make the builder itself thenable so plain `await` resolves it
  builder.then = (resolve: (v: unknown) => unknown) => resolve(response())
  queryBuilders.push({ table: tableName, builder })
  return builder
}

const mockSupabase = {
  auth: {
    getUser: vi.fn(),
  },
  from: vi.fn().mockImplementation((table: string) => createQueryBuilder(table)),
  rpc: vi.fn().mockImplementation((name: string, payload: unknown) => {
    rpcCalls.push({ name, payload })
    const response = rpcResponseSequence.shift() ?? rpcResponse
    return Promise.resolve(response)
  }),
}

vi.mock('@/src/lib/supabase/server', () => ({
  createClient: vi.fn().mockResolvedValue(mockSupabase),
}))

vi.mock('@/src/lib/outfit/engine', async (importActual) => {
  const actual = await importActual<typeof import('@/src/lib/outfit/engine')>()
  return {
    ...actual,
    recommendOutfits: vi.fn(actual.recommendOutfits),
  }
})

// ---------------------------------------------------------------------------
// Import functions under test (after the mock is set up)
// ---------------------------------------------------------------------------

const {
  getCalibrationOutfits,
  getCalibrationState,
  getDailyOutfit,
  shouldShowOutfitCalibration,
  submitCalibrationFeedback,
  submitOutfitFeedback,
  skipOutfitCalibration,
} = await import('@/src/app/actions/outfit')
const outfitEngine = await import('@/src/lib/outfit/engine')

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

const TEST_USER_ID = 'user-abc-123'
const DNA = { minimal: 0.8, streetwear: 0.2, formal: 0.1 }

/** Convenience to set a Supabase table's mock response. */
function mockTable(table: string, data: unknown, error: unknown = null) {
  if ((table === 'user_wardrobe_items' || table === 'user_style_seed_items') && Array.isArray(data)) {
    data = data.map((row) => {
      if (!row || typeof row !== 'object') return row
      const record = row as Record<string, unknown>
      const item = record.wardrobe_items
      if (!item || typeof item !== 'object' || Array.isArray(item)) return row
      return { ...record, retired_at: record.retired_at ?? null,
        wardrobe_items: { status: 'confirmed', media_asset_id: null, ...item } }
    })
  }
  tableResponses[table] = { data, error }
}

function mockTableSequence(table: string, responses: Array<{ data: unknown; error?: unknown }>) {
  tableResponseSequences[table] = responses.map((response) => ({
    data: response.data,
    error: response.error ?? null,
  }))
}

function mockAuthenticatedUser() {
  mockSupabase.auth.getUser.mockResolvedValue({
    data: { user: { id: TEST_USER_ID } },
    error: null,
  })
}

// ---------------------------------------------------------------------------
// Reset state between tests
// ---------------------------------------------------------------------------

beforeEach(() => {
  vi.clearAllMocks()
  tableResponses = {}
  tableResponseSequences = {}
  insertCalls = {}
  updateCalls = {}
  rpcCalls = []
  rpcResponse = { data: 'saved', error: null }
  rpcResponseSequence = []
  queryBuilders = []
  delete process.env.ENABLE_METERED_DAILY_AI
  delete process.env.ENABLE_AI_DAILY_OUTFITS
  vi.stubEnv('AI_OUTFIT_SERVICE_URL', '')
})

// ---------------------------------------------------------------------------
// getDailyOutfit
// ---------------------------------------------------------------------------

describe('getDailyOutfit', () => {
  it('builds daily outfits only from confirmed items in the ownership relation', async () => {
    mockAuthenticatedUser()
    mockTable('fashion_dna', { vector: DNA })
    mockTable('users', { timezone: 'UTC' })
    mockTable('outfits', [])
    mockTable('user_wardrobe_items', [
      { wardrobe_items: { id: 'selected-dress', source: 'curated', display_name: 'Midi dress', category: 'one_piece', image_url: null,
        layer_role: 'one_piece', style_tags: { minimal: 0.9 } } },
      { wardrobe_items: { id: 'selected-shoes', source: 'curated', display_name: 'Shoes', category: 'footwear', image_url: null,
        layer_role: 'footwear', style_tags: { minimal: 0.8 } } },
    ])

    const result = await getDailyOutfit()
    expect(result?.items.map((piece) => piece.id)).toEqual(['selected-dress', 'selected-shoes'])
    expect(mockSupabase.from.mock.calls.map(([table]) => table)).not.toContain('wardrobe_items')
    expect(rpcCalls.some((call) => call.name === 'create_outfit_with_items')).toBe(true)
  })

  it.each(['busy', 'failed'] as const)('uses the owned engine outfit when metered daily is %s', async (state) => {
    vi.stubEnv('VERCEL_ENV', 'preview')
    vi.stubEnv('VERCEL_GIT_COMMIT_REF', PILOT_BRANCH)
    vi.stubEnv('NEXT_PUBLIC_SUPABASE_URL', STAGING_URL)
    vi.stubEnv('ENABLE_METERED_DAILY_AI', 'true')
    vi.stubEnv('ENABLE_AI_DAILY_OUTFITS', 'true')
    mockAuthenticatedUser()
    mockTable('fashion_dna', { vector: DNA })
    mockTable('users', { timezone: 'UTC' })
    mockTable('user_wardrobe_items', [
      { wardrobe_items: { id: 'dress', display_name: 'Dress', image_url: null, layer_role: 'one_piece', style_tags: {} } },
      { wardrobe_items: { id: 'shoes', display_name: 'Shoes', image_url: null, layer_role: 'footwear', style_tags: {} } },
    ])
    const generate = vi.mocked(generateMeteredDaily)
    if (state === 'busy') generate.mockResolvedValueOnce(null)
    else generate.mockRejectedValueOnce(new Error('ledger unavailable'))

    const result = await getDailyOutfit()

    expect(generate).toHaveBeenCalledTimes(1)
    expect(result?.id).toBe('saved')
    expect(result?.items.map(item => item.id)).toEqual(['dress', 'shoes'])
    expect(rpcCalls.map(call => call.name)).toEqual(['create_outfit_with_items'])
    expect(rpcCalls[0]?.payload).toMatchObject({
      p_source: 'engine',
      p_context_snapshot: { fallback_reason: 'metered_daily_unavailable' },
    })
  })

  it('uses the engine without reading cached AI outfits or enqueueing daily AI in staging QA', async () => {
    vi.stubEnv('VERCEL_ENV', 'preview')
    vi.stubEnv('VERCEL_GIT_COMMIT_REF', PILOT_BRANCH)
    vi.stubEnv('VERCEL_PROJECT_ID', QA_PROJECT_ID)
    vi.stubEnv('NEXT_PUBLIC_SUPABASE_URL', STAGING_URL)
    vi.stubEnv('STYLEGRAPH_QA_MODE', 'true')
    vi.stubEnv('ENABLE_METERED_DAILY_AI', 'true')
    vi.stubEnv('ENABLE_AI_DAILY_OUTFITS', 'true')
    mockAuthenticatedUser()
    mockTable('fashion_dna', { vector: DNA })
    mockTable('users', { timezone: 'UTC' })
    mockTable('outfits', [])
    mockTable('user_wardrobe_items', [
      { wardrobe_items: { id: 'dress', display_name: 'Dress', image_url: null, layer_role: 'one_piece', style_tags: {} } },
      { wardrobe_items: { id: 'shoes', display_name: 'Shoes', image_url: null, layer_role: 'footwear', style_tags: {} } },
    ])

    expect(await getDailyOutfit()).toMatchObject({ id: 'saved', items: [{ id: 'dress' }, { id: 'shoes' }] })
    expect(generateMeteredDaily).not.toHaveBeenCalled()
    expect(mockSupabase.from).not.toHaveBeenCalledWith('onboarding_owned_selections')
    expect(rpcCalls.map(call => call.name)).toEqual(['create_outfit_with_items'])
  })

  it('returns null when the user has fewer than 3 valid wardrobe items', async () => {
    mockAuthenticatedUser()

    // DNA exists
    mockTable('fashion_dna', { vector: DNA })

    // Only 2 items — missing footwear, so the engine can't build a
    // valid outfit (requires base_layer + bottom + footwear).
    mockTable('user_wardrobe_items', [
      {
        wardrobe_items: {
          id: 'tee-1',
          display_name: 'White Tee',
          image_url: null,
          layer_role: 'base_layer',
          style_tags: { minimal: 0.9 },
        },
      },
      {
        wardrobe_items: {
          id: 'chino-1',
          display_name: 'Tan Chinos',
          image_url: null,
          layer_role: 'bottom',
          style_tags: { minimal: 0.7 },
        },
      },
    ])

    const result = await getDailyOutfit()
    expect(result).toBeNull()
  })

  it('does not recommend an extracted garment before the user confirms it', async () => {
    mockAuthenticatedUser()
    mockTable('fashion_dna', { vector: DNA })
    mockTable('user_wardrobe_items', [
      { wardrobe_items: { id: 'tee', display_name: 'Tee', image_url: null,
        layer_role: 'base_layer', style_tags: { minimal: 0.8 } } },
      { wardrobe_items: { id: 'pants', display_name: 'Pants', image_url: null,
        layer_role: 'bottom', style_tags: { minimal: 0.8 } } },
      { wardrobe_items: { id: 'shoe-draft', display_name: 'Detected shoes', image_url: null,
        status: 'draft', layer_role: 'footwear', style_tags: { minimal: 0.8 } } },
    ])
    expect(await getDailyOutfit()).toBeNull()
  })

  it('returns a pre-generated AI outfit with stored reasons when the feature flag is on', async () => {
    process.env.ENABLE_AI_DAILY_OUTFITS = 'true'
    mockAuthenticatedUser()
    mockTable('fashion_dna', { vector: DNA })
    mockTable('user_wardrobe_items', [
      {
        wardrobe_items: {
          id: 'tee-1', display_name: 'Tee', image_url: 'private://private-wardrobe-media/old.png', media_asset_id: 'asset-tee',
          layer_role: 'base_layer', style_tags: { minimal: 0.9 },
        },
      },
      {
        wardrobe_items: {
          id: 'chino-1', display_name: 'Chinos', image_url: null,
          layer_role: 'bottom', style_tags: { minimal: 0.7 },
        },
      },
      {
        wardrobe_items: {
          id: 'sneaker-1', display_name: 'Sneakers', image_url: null,
          layer_role: 'footwear', style_tags: { minimal: 0.8 },
        },
      },
    ])
    mockTable('outfits', {
      id: 'ai-outfit-1',
      item_ids: ['tee-1', 'chino-1', 'sneaker-1'],
      reasoning: ['stored reason one', 'stored reason two'],
    })

    const result = await getDailyOutfit()

    expect(result?.id).toBe('ai-outfit-1')
    expect(result?.items.map((item) => item.id)).toEqual(['tee-1', 'chino-1', 'sneaker-1'])
    expect(result?.items[0].image_url).toBe('https://signed.test/asset-tee')
    expect(result?.reasons).toEqual(['stored reason one', 'stored reason two'])
    expect(outfitEngine.recommendOutfits).not.toHaveBeenCalled()
  })

  it('does not reuse a prior same-day AI job after ownership is committed', async () => {
    process.env.ENABLE_AI_DAILY_OUTFITS = 'true'
    mockAuthenticatedUser()
    mockTable('fashion_dna', { vector: DNA })
    mockTable('users', { timezone: 'UTC' })
    mockTable('onboarding_owned_selections', { committed_at: '2026-10-23T10:00:00Z', version: 2 })
    mockTable('ai_jobs', { idempotency_key: 'daily:2026-10-23:v1' })
    mockTable('user_wardrobe_items', [
      { wardrobe_items: { id: 'tee', display_name: 'Tee', layer_role: 'base_layer', style_tags: { minimal: 0.8 } } },
      { wardrobe_items: { id: 'pants', display_name: 'Pants', layer_role: 'bottom', style_tags: { minimal: 0.8 } } },
      { wardrobe_items: { id: 'shoes', display_name: 'Shoes', layer_role: 'footwear', style_tags: { minimal: 0.8 } } },
    ])
    mockTableSequence('outfits', [
      { data: { id: 'old-ai', ai_job_id: 'old-job', item_ids: ['tee', 'pants', 'shoes'], reasoning: [] } },
      { data: [] },
    ])

    expect((await getDailyOutfit())?.id).toBe('saved')
    expect(outfitEngine.recommendOutfits).toHaveBeenCalled()
    expect(rpcCalls.map((call) => call.name)).toContain('enqueue_daily_outfit_job')
  })

  it('falls through to the live engine when a stored AI outfit references a missing item', async () => {
    process.env.ENABLE_AI_DAILY_OUTFITS = 'true'
    mockAuthenticatedUser()
    mockTable('fashion_dna', { vector: DNA })
    mockTable('user_wardrobe_items', [
      {
        wardrobe_items: {
          id: 'tee-1', display_name: 'Tee', image_url: null,
          layer_role: 'base_layer', style_tags: { minimal: 0.9 },
        },
      },
      {
        wardrobe_items: {
          id: 'chino-1', display_name: 'Chinos', image_url: null,
          layer_role: 'bottom', style_tags: { minimal: 0.7 },
        },
      },
      {
        wardrobe_items: {
          id: 'sneaker-1', display_name: 'Sneakers', image_url: null,
          layer_role: 'footwear', style_tags: { minimal: 0.8 },
        },
      },
    ])
    mockTableSequence('outfits', [
      {
        data: {
          id: 'stale-ai-outfit',
          item_ids: ['tee-1', 'chino-1', 'deleted-item'],
          reasoning: ['stale stored reason'],
        },
      },
      { data: [] },
      { data: { id: 'engine-outfit-1' } },
    ])

    const result = await getDailyOutfit()

    expect(result?.id).toBe('saved')
    expect(result?.items.map((item) => item.id)).toEqual(['tee-1', 'chino-1', 'sneaker-1'])
    expect(outfitEngine.recommendOutfits).toHaveBeenCalled()
  })

  it('falls through to the live engine when no stored daily AI row exists', async () => {
    process.env.ENABLE_AI_DAILY_OUTFITS = 'true'
    mockAuthenticatedUser()
    mockTable('fashion_dna', { vector: DNA })
    mockTable('user_wardrobe_items', [
      {
        wardrobe_items: {
          id: 'tee-1', display_name: 'Tee', image_url: null,
          layer_role: 'base_layer', style_tags: { minimal: 0.9 },
        },
      },
      {
        wardrobe_items: {
          id: 'chino-1', display_name: 'Chinos', image_url: null,
          layer_role: 'bottom', style_tags: { minimal: 0.7 },
        },
      },
      {
        wardrobe_items: {
          id: 'sneaker-1', display_name: 'Sneakers', image_url: null,
          layer_role: 'footwear', style_tags: { minimal: 0.8 },
        },
      },
    ])
    mockTableSequence('outfits', [
      { data: null },
      { data: [] },
      { data: { id: 'engine-outfit-1' } },
    ])

    const result = await getDailyOutfit()

    expect(result?.id).toBe('saved')
    expect(outfitEngine.recommendOutfits).toHaveBeenCalled()
  })

  it('does not query the AI daily read path when the feature flag is off', async () => {
    mockAuthenticatedUser()
    mockTable('fashion_dna', { vector: DNA })
    mockTable('user_wardrobe_items', [
      {
        wardrobe_items: {
          id: 'tee-1', display_name: 'Tee', image_url: null,
          layer_role: 'base_layer', style_tags: { minimal: 0.9 },
        },
      },
      {
        wardrobe_items: {
          id: 'chino-1', display_name: 'Chinos', image_url: null,
          layer_role: 'bottom', style_tags: { minimal: 0.7 },
        },
      },
      {
        wardrobe_items: {
          id: 'sneaker-1', display_name: 'Sneakers', image_url: null,
          layer_role: 'footwear', style_tags: { minimal: 0.8 },
        },
      },
    ])
    mockTableSequence('outfits', [
      { data: [] },
      { data: { id: 'engine-outfit-1' } },
    ])

    const result = await getDailyOutfit()
    const outfitsSelects = queryBuilders
      .filter((query) => query.table === 'outfits')
      .map((query) => query.builder.select as ReturnType<typeof vi.fn>)

    expect(result?.id).toBe('saved')
    expect(outfitsSelects.some((select) => select.mock.calls.some((call) => call[0] === 'id, item_ids, reasoning'))).toBe(false)
  })
})


describe('style-seed isolation from daily outfits', () => {
  it('does not use style seeds when the owned wardrobe is empty', async () => {
    mockAuthenticatedUser()
    mockTable('fashion_dna', { vector: DNA })
    mockTable('user_wardrobe_items', [])
    mockTable('user_style_seed_items', [
      { wardrobe_items: { id: 'seed-top', display_name: 'Seed Top', layer_role: 'base_layer', style_tags: { minimal: 0.9 } } },
      { wardrobe_items: { id: 'seed-bottom', display_name: 'Seed Bottom', layer_role: 'bottom', style_tags: { minimal: 0.8 } } },
      { wardrobe_items: { id: 'seed-shoe', display_name: 'Seed Shoe', layer_role: 'footwear', style_tags: { minimal: 0.7 } } },
    ])
    mockTable('users', { timezone: 'UTC' })
    mockTable('outfits', [])

    await expect(getDailyOutfit()).resolves.toBeNull()
  })
})

// ---------------------------------------------------------------------------
// shouldShowOutfitCalibration
// ---------------------------------------------------------------------------

describe('shouldShowOutfitCalibration', () => {
  it('returns false when has_completed_calibration is true, regardless of item count', async () => {
    mockAuthenticatedUser()

    mockTable('fashion_dna', { vector: DNA })
    mockTable('user_style_seed_items', [
      {
        wardrobe_items: {
          id: 'tee-1', display_name: 'Tee', image_url: null,
          layer_role: 'base_layer', style_tags: { minimal: 0.9 },
        },
      },
      {
        wardrobe_items: {
          id: 'chino-1', display_name: 'Chinos', image_url: null,
          layer_role: 'bottom', style_tags: { minimal: 0.7 },
        },
      },
      {
        wardrobe_items: {
          id: 'sneaker-1', display_name: 'Sneakers', image_url: null,
          layer_role: 'footwear', style_tags: { minimal: 0.8 },
        },
      },
      {
        wardrobe_items: {
          id: 'shirt-1', display_name: 'Shirt', image_url: null,
          layer_role: 'base_layer', style_tags: { formal: 0.8 },
        },
      },
      {
        wardrobe_items: {
          id: 'trousers-1', display_name: 'Trousers', image_url: null,
          layer_role: 'bottom', style_tags: { formal: 0.8 },
        },
      },
      {
        wardrobe_items: {
          id: 'derby-1', display_name: 'Derbies', image_url: null,
          layer_role: 'footwear', style_tags: { formal: 0.9 },
        },
      },
    ])
    mockTable('users', { has_completed_calibration: true })

    const result = await shouldShowOutfitCalibration()
    expect(result).toBe(false)
  })

  it('returns true when at least one valid outfit can be generated', async () => {
    mockAuthenticatedUser()
    mockTable('fashion_dna', { vector: DNA })
    mockTable('user_style_seed_items', [
      {
        wardrobe_items: {
          id: 'tee-1', display_name: 'Tee', image_url: null,
          layer_role: 'base_layer', style_tags: { minimal: 0.9 },
        },
      },
      {
        wardrobe_items: {
          id: 'chino-1', display_name: 'Chinos', image_url: null,
          layer_role: 'bottom', style_tags: { minimal: 0.7 },
        },
      },
      {
        wardrobe_items: {
          id: 'sneaker-1', display_name: 'Sneakers', image_url: null,
          layer_role: 'footwear', style_tags: { minimal: 0.8 },
        },
      },
    ])
    mockTable('users', { has_completed_calibration: false })

    const result = await shouldShowOutfitCalibration()
    expect(result).toBe(true)
  })

  it('returns true for two dresses and two footwear options', async () => {
    mockAuthenticatedUser()
    mockTable('fashion_dna', { vector: DNA })
    mockTable('user_style_seed_items', [
      { wardrobe_items: { id: 'dress-1', display_name: 'Dress 1', category: 'one_piece', layer_role: 'one_piece', style_tags: { minimal: 0.9 } } },
      { wardrobe_items: { id: 'dress-2', display_name: 'Dress 2', category: 'one_piece', layer_role: 'one_piece', style_tags: { formal: 0.8 } } },
      { wardrobe_items: { id: 'shoe-1', display_name: 'Shoes 1', category: 'footwear', layer_role: 'footwear', style_tags: { minimal: 0.8 } } },
      { wardrobe_items: { id: 'shoe-2', display_name: 'Shoes 2', category: 'footwear', layer_role: 'footwear', style_tags: { formal: 0.8 } } },
    ])
    mockTable('users', { has_completed_calibration: false, timezone: 'UTC' })
    expect(await shouldShowOutfitCalibration()).toBe(true)
  })
})

// ---------------------------------------------------------------------------
// C6 calibration state machine
// ---------------------------------------------------------------------------

describe('getCalibrationState', () => {
  const styleSeeds = [
    { wardrobe_items: { id: 'dress-1', display_name: 'Dress 1', category: 'one_piece', layer_role: 'one_piece', style_tags: { minimal: 0.9 } } },
    { wardrobe_items: { id: 'dress-2', display_name: 'Dress 2', category: 'one_piece', layer_role: 'one_piece', style_tags: { formal: 0.8 } } },
    { wardrobe_items: { id: 'shoe-1', display_name: 'Shoes 1', category: 'footwear', layer_role: 'footwear', style_tags: { minimal: 0.8 } } },
    { wardrobe_items: { id: 'shoe-2', display_name: 'Shoes 2', category: 'footwear', layer_role: 'footwear', style_tags: { formal: 0.8 } } },
  ]

  it('persists only the current first calibration step', async () => {
    mockAuthenticatedUser()
    mockTable('users', { has_completed_calibration: false })
    mockTable('preference_events', [])
    mockTable('fashion_dna', { vector: DNA })
    mockTable('user_style_seed_items', styleSeeds)
    mockTable('outfits', null)

    const state = await getCalibrationState()

    expect(state.answeredCount).toBe(0)
    expect(state.target).toBe(3)
    expect(state.completed).toBe(false)
    expect(state.outfit?.items.some((piece) => piece.layer_role === 'one_piece')).toBe(true)
    expect(rpcCalls).toEqual([
      expect.objectContaining({
        name: 'create_calibration_outfit_with_items',
        payload: expect.objectContaining({
          p_context_snapshot: {
            relationship: 'style_seed',
            calibration_step: 1,
          },
        }),
      }),
    ])
  })

  it('reuses the persisted current step on refresh without creating another outfit', async () => {
    mockAuthenticatedUser()
    mockTable('users', { has_completed_calibration: false })
    mockTable('preference_events', [])
    mockTable('fashion_dna', { vector: DNA })
    mockTable('user_style_seed_items', styleSeeds)
    mockTable('outfits', {
      id: 'existing-step-1',
      item_ids: ['dress-1', 'shoe-1'],
      reasoning: ['stored calibration reason'],
      outfit_items: [
        { wardrobe_item_id: 'dress-1', position: 0 },
        { wardrobe_item_id: 'shoe-1', position: 1 },
      ],
    })

    const state = await getCalibrationState()

    expect(state.outfit?.id).toBe('existing-step-1')
    expect(state.outfit?.items.map((item) => item.id)).toEqual(['dress-1', 'shoe-1'])
    expect(rpcCalls).toHaveLength(0)
  })

  it('derives the next calibration step from answered preference events', async () => {
    mockAuthenticatedUser()
    mockTable('users', { has_completed_calibration: false })
    mockTable('preference_events', [{ id: 'event-1' }])
    mockTable('fashion_dna', { vector: DNA })
    mockTable('user_style_seed_items', styleSeeds)
    mockTable('outfits', null)

    const state = await getCalibrationState()

    expect(state.answeredCount).toBe(1)
    expect(state.outfit).not.toBeNull()
    expect(rpcCalls).toEqual([
      expect.objectContaining({
        name: 'create_calibration_outfit_with_items',
        payload: expect.objectContaining({
          p_context_snapshot: {
            relationship: 'style_seed',
            calibration_step: 2,
          },
        }),
      }),
    ])
  })

  it('reports completion from the server ledger without generating another outfit', async () => {
    mockAuthenticatedUser()
    mockTable('users', { has_completed_calibration: false })
    mockTable('preference_events', [{ id: 'event-1' }, { id: 'event-2' }, { id: 'event-3' }])

    const state = await getCalibrationState()

    expect(state).toEqual({
      outfit: null,
      answeredCount: 3,
      target: 3,
      completed: false,
    })
    expect(rpcCalls).toHaveLength(0)
  })
})

describe('getCalibrationOutfits compatibility wrapper', () => {
  it('returns at most the single current outfit', async () => {
    mockAuthenticatedUser()
    mockTable('users', { has_completed_calibration: false })
    mockTable('preference_events', [])
    mockTable('fashion_dna', { vector: DNA })
    mockTable('user_style_seed_items', [
      { wardrobe_items: { id: 'dress-seed', display_name: 'Seed Dress', category: 'one_piece', layer_role: 'one_piece', style_tags: { minimal: 0.9 } } },
      { wardrobe_items: { id: 'shoe-seed', display_name: 'Seed Shoes', category: 'footwear', layer_role: 'footwear', style_tags: { minimal: 0.8 } } },
    ])
    mockTable('outfits', null)

    const result = await getCalibrationOutfits()

    expect(result).toHaveLength(1)
    expect(rpcCalls).toEqual([
      expect.objectContaining({
        name: 'create_calibration_outfit_with_items',
        payload: expect.objectContaining({
          p_item_ids: ['dress-seed', 'shoe-seed'],
          p_context_snapshot: {
            relationship: 'style_seed',
            calibration_step: 1,
          },
        }),
      }),
    ])
  })
})

describe('submitCalibrationFeedback', () => {
  const styleSeeds = [
    { wardrobe_items: { id: 'dress-1', display_name: 'Dress 1', category: 'one_piece', layer_role: 'one_piece', style_tags: { minimal: 0.9 } } },
    { wardrobe_items: { id: 'dress-2', display_name: 'Dress 2', category: 'one_piece', layer_role: 'one_piece', style_tags: { formal: 0.9 } } },
    { wardrobe_items: { id: 'shoe-1', display_name: 'Shoe 1', category: 'footwear', layer_role: 'footwear', style_tags: { minimal: 0.8 } } },
    { wardrobe_items: { id: 'shoe-2', display_name: 'Shoe 2', category: 'footwear', layer_role: 'footwear', style_tags: { formal: 0.8 } } },
  ]

  it('uses the calibration RPC and generates exactly the next server-derived step', async () => {
    mockAuthenticatedUser()
    mockTable('user_style_seed_items', styleSeeds)
    mockTableSequence('outfits', [
      {
        data: {
          id: 'current-step-1',
          item_ids: ['dress-1', 'shoe-1'],
          outfit_items: [
            { wardrobe_item_id: 'dress-1' },
            { wardrobe_item_id: 'shoe-1' },
          ],
        },
      },
      { data: null },
      { data: [{ item_ids: ['dress-1', 'shoe-1'] }] },
      { data: null },
    ])
    rpcResponseSequence = [
      {
        data: [{
          vector: { minimal: 0.75, formal: 0.2 },
          changed_tags: ['minimal'],
          version: 2,
          event_id: 'event-1',
          answered_count: 1,
          completed: false,
        }],
        error: null,
      },
      { data: 'step-2-id', error: null },
    ]

    const result = await submitCalibrationFeedback(
      'current-step-1',
      false,
      'calibration-feedback:current-step-1',
    )

    expect(result.answeredCount).toBe(1)
    expect(result.completed).toBe(false)
    expect(result.nextOutfit?.id).toBe('step-2-id')
    expect(rpcCalls).toEqual([
      {
        name: 'submit_calibration_feedback',
        payload: {
          p_outfit_id: 'current-step-1',
          p_liked: false,
          p_idempotency_key: 'calibration-feedback:current-step-1',
        },
      },
      expect.objectContaining({
        name: 'create_calibration_outfit_with_items',
        payload: expect.objectContaining({
          p_context_snapshot: {
            relationship: 'style_seed',
            calibration_step: 2,
          },
        }),
      }),
    ])
    expect(updateCalls.users).toBeUndefined()
  })

  it('trusts server completion after the third distinct calibration answer', async () => {
    mockAuthenticatedUser()
    rpcResponseSequence = [{
      data: [{
        vector: { minimal: 0.85 },
        changed_tags: ['minimal'],
        version: 4,
        event_id: 'event-3',
        answered_count: 3,
        completed: true,
      }],
      error: null,
    }]

    const result = await submitCalibrationFeedback(
      'step-3',
      true,
      'calibration-feedback:step-3',
    )

    expect(result).toEqual({
      vector: { minimal: 0.85 },
      changedTags: ['minimal'],
      answeredCount: 3,
      completed: true,
    })
    expect(rpcCalls.map((call) => call.name)).toEqual(['submit_calibration_feedback'])
    expect(updateCalls.users).toBeUndefined()
  })
})

// ---------------------------------------------------------------------------
// skipOutfitCalibration
// ---------------------------------------------------------------------------

describe('skipOutfitCalibration', () => {
  it('leaves calibration and ownership pending', async () => {
    mockAuthenticatedUser()
    mockTable('users', { id: TEST_USER_ID, has_completed_calibration: true })

    const result = await skipOutfitCalibration()
    expect(result).toEqual({ success: true })

    expect(mockSupabase.from).not.toHaveBeenCalledWith('users')
  })
})

// ---------------------------------------------------------------------------
// submitOutfitFeedback — server-side re-fetch
// ---------------------------------------------------------------------------

describe('submitOutfitFeedback', () => {
  it('passes the interaction key to the authenticated RPC and uses its server-computed vector', async () => {
    mockAuthenticatedUser()
    rpcResponse = { data: [{ vector: { minimal: 0.55 }, changed_tags: ['minimal'], version: 1 }], error: null }
    const result = await submitOutfitFeedback('outfit-xyz', true, 'interaction-1')
    expect(result).toEqual({ vector: { minimal: 0.55 }, changedTags: ['minimal'] })
    expect(rpcCalls).toEqual([{ name: 'submit_outfit_feedback', payload: {
      p_outfit_id: 'outfit-xyz', p_liked: true, p_feedback_source: 'daily', p_idempotency_key: 'interaction-1',
    } }])
    expect(insertCalls.feedback).toBeUndefined()
    expect(updateCalls.fashion_dna).toBeUndefined()
  })

  it('rejects a missing key before writing', async () => {
    mockAuthenticatedUser()
    await expect(submitOutfitFeedback('outfit-xyz', true, '')).rejects.toThrow('Invalid idempotency key')
    expect(rpcCalls).toHaveLength(0)
  })

  it('surfaces transactional RPC errors without direct writes', async () => {
    mockAuthenticatedUser()
    rpcResponse = { data: null, error: { message: 'Outfit not found' } }
    await expect(submitOutfitFeedback('foreign-outfit', true, 'interaction-2')).rejects.toThrow('Outfit not found')
    expect(insertCalls.feedback).toBeUndefined()
    expect(updateCalls.fashion_dna).toBeUndefined()
  })
})

afterEach(() => {
  vi.unstubAllGlobals()
  vi.unstubAllEnvs()
})

describe('queued daily AI integration', () => {
  const wardrobe = [
    { id: 'tee', display_name: 'Tee', image_url: null, layer_role: 'base_layer', style_tags: { minimal: 0.9 } },
    { id: 'pants', display_name: 'Pants', image_url: null, layer_role: 'bottom', style_tags: { minimal: 0.8 } },
    { id: 'shoes', display_name: 'Shoes', image_url: null, layer_role: 'footwear', style_tags: { minimal: 0.7 } },
  ]

  beforeEach(() => {
    vi.stubEnv('ENABLE_AI_DAILY_OUTFITS', 'true')
    mockAuthenticatedUser()
    mockTable('fashion_dna', { vector: DNA })
    mockTable('user_wardrobe_items', wardrobe.map((wardrobe_items) => ({ wardrobe_items })))
    mockTableSequence('outfits', [{ data: null }, { data: [] }])
    vi.stubGlobal('fetch', vi.fn())
  })

  it('queues once and returns a deterministic outfit without a synchronous provider call', async () => {
    const result = await getDailyOutfit()
    expect(result?.id).toBe('saved')
    expect(outfitEngine.recommendOutfits).toHaveBeenCalled()
    expect(fetch).not.toHaveBeenCalled()
    expect(rpcCalls).toEqual([
      { name: 'enqueue_daily_outfit_job', payload: undefined },
      expect.objectContaining({ name: 'create_outfit_with_items', payload: expect.objectContaining({
        p_source: 'engine', p_item_ids: ['tee', 'pants', 'shoes'],
        p_context_snapshot: { ai_job_id: 'saved', fallback_reason: 'ai_queued' },
      }) }),
    ])
  })

  it('uses a stored AI outfit without enqueueing', async () => {
    mockTableSequence('outfits', [{ data: { id: 'cached', item_ids: ['tee', 'pants', 'shoes'], reasoning: ['Good fit'], source: 'daily_ai' } }])
    expect((await getDailyOutfit())?.id).toBe('cached')
    expect(fetch).not.toHaveBeenCalled()
    expect(rpcCalls).toHaveLength(0)
  })

  it('uses the engine when enqueue fails', async () => {
    mockSupabase.rpc.mockResolvedValueOnce({ data: null, error: { message: 'queue unavailable' } })
    await expect(getDailyOutfit()).resolves.toMatchObject({ id: 'saved' })
    expect(fetch).not.toHaveBeenCalled()
    expect(mockSupabase.rpc).toHaveBeenNthCalledWith(1, 'enqueue_daily_outfit_job')
    expect(rpcCalls[0]).toMatchObject({ name: 'create_outfit_with_items', payload: expect.objectContaining({ p_source: 'engine' }) })
  })

  it('does not queue when disabled', async () => {
    vi.stubEnv('ENABLE_AI_DAILY_OUTFITS', 'false')
    mockTableSequence('outfits', [{ data: [] }])
    await getDailyOutfit()
    expect(rpcCalls.map((call) => call.name)).toEqual(['create_outfit_with_items'])
    expect(fetch).not.toHaveBeenCalled()
  })
})
