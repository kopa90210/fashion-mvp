import { describe, expect, it, vi } from 'vitest'
import { loadStylistWardrobe } from './wardrobe'
import { signedOwnedPrivatePreviewUrl } from '@/src/lib/media/private-media'

vi.mock('server-only', () => ({}))
vi.mock('@/src/lib/media/private-media', () => ({ signedOwnedPrivatePreviewUrl: vi.fn() }))

describe('wardrobe previews in stylist results', () => {
  it('resolves only authenticated owned IDs and strips cached image URLs', async () => {
    const query = {
      select: vi.fn().mockReturnThis(), eq: vi.fn().mockReturnThis(),
      is: vi.fn().mockReturnThis(), order: vi.fn().mockReturnThis(),
      limit: vi.fn().mockResolvedValue({ data: [{ wardrobe_items: {
        id: 'mine', display_name: 'Polo', category: 'top', style_tags: {},
        media_asset_id: 'private-asset', image_url: null,
      } }] }),
      maybeSingle: vi.fn().mockResolvedValue({ data: null }),
    }
    const client = { from: vi.fn().mockReturnValue(query) }
    vi.mocked(signedOwnedPrivatePreviewUrl).mockResolvedValue('https://signed.test/owned')
    const context = await loadStylistWardrobe(client as never, 'current-user')
    const ownPiece = { name: 'Polo', owned: true, itemId: 'mine' }
    const payload = await context.withWardrobeImages({ status: 'restyle', looks: [
      { pieces: [ownPiece, { name: 'Foreign', owned: true, itemId: 'other', imageUrl: 'https://stale.test' }] },
      { pieces: [ownPiece, { name: 'Retailer', owned: false, itemId: 'mine', imageUrl: 'https://stale.test' }] },
    ] })
    expect(query.eq).toHaveBeenCalledWith('user_id', 'current-user')
    expect(context.items[0].image_url).toBeNull()
    expect(payload.looks[0].pieces[0].imageUrl).toBe('https://signed.test/owned')
    expect(payload.looks[0].pieces[1]).not.toHaveProperty('imageUrl')
    expect(payload.looks).toHaveLength(1)
    expect(payload.looks[0].pieces[1].name).toBe('Retailer')
    expect(signedOwnedPrivatePreviewUrl).toHaveBeenCalledExactlyOnceWith(client, 'private-asset')
  })
})
