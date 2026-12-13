import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { PILOT_BRANCH, STAGING_URL } from '@/src/lib/config/environment'
import { readEvidenceGarments } from './daily-find-garments'

const mock = vi.hoisted(() => ({ client: vi.fn(), preview: vi.fn() }))
vi.mock('server-only', () => ({}))
vi.mock('@/src/lib/supabase/server', () => ({ createClient: mock.client }))
vi.mock('@/src/lib/media/private-media', () => ({ signedOwnedPrivatePreviewUrl: mock.preview }))

const ownedId = '11111111-1111-4111-8111-111111111111'
const legacyId = '22222222-2222-4222-8222-222222222222'
const otherId = '33333333-3333-4333-8333-333333333333'

beforeEach(() => {
  vi.stubEnv('VERCEL_ENV', 'preview')
  vi.stubEnv('VERCEL_GIT_COMMIT_REF', PILOT_BRANCH)
  vi.stubEnv('NEXT_PUBLIC_SUPABASE_URL', STAGING_URL)
  vi.stubEnv('ENABLE_DAILY_FIND', 'true')
  vi.stubEnv('STYLEGRAPH_QA_MODE', 'false')
})
afterEach(() => { vi.unstubAllEnvs(); vi.resetAllMocks() })

it('requires the authorized preview and validates IDs before opening a session', async () => {
  await expect(readEvidenceGarments(['catalog:item'])).resolves.toEqual([])
  vi.stubEnv('VERCEL_ENV', 'production')
  await expect(readEvidenceGarments([ownedId])).resolves.toEqual([])
  expect(mock.client).not.toHaveBeenCalled()
})

it('resolves only requested active memberships and withholds off-platform image URLs', async () => {
  const row = (id: string, attributes: Record<string, string> = {}) => ({
    item_id: id, wardrobe_items: { id, display_name: 'Garment', category: 'top', ...attributes },
  })
  const query = {
    select: vi.fn().mockReturnThis(), eq: vi.fn().mockReturnThis(), is: vi.fn().mockReturnThis(),
    in: vi.fn().mockResolvedValue({ data: [
      row(ownedId, { media_asset_id: 'owned-asset' }),
      row(legacyId, { image_url: 'https://catalog.invalid/piece.png' }),
      row(otherId, { media_asset_id: 'outside-request' }),
    ] }),
  }
  const client = { from: vi.fn().mockReturnValue(query), auth: { getUser: async () => ({ data: { user: { id: 'account' } } }) } }
  mock.client.mockResolvedValue(client)
  mock.preview.mockResolvedValue('https://preview.invalid/signed')
  const result = await readEvidenceGarments([ownedId, legacyId])
  expect(query.eq.mock.calls).toEqual([['user_id', 'account'], ['wardrobe_items.status', 'confirmed']])
  expect(query.is).toHaveBeenCalledWith('retired_at', null)
  expect(query.in).toHaveBeenCalledWith('item_id', [ownedId, legacyId])
  expect(result.map(({ id, image_url }) => [id, image_url])).toEqual([
    [ownedId, 'https://preview.invalid/signed'], [legacyId, null],
  ])
  expect(mock.preview).toHaveBeenCalledExactlyOnceWith(client, 'owned-asset')
})
