'use server'

import { createClient } from '@/src/lib/supabase/server'
import { signedOwnedPrivatePreviewUrl } from '@/src/lib/media/private-media'
import { isAuthorizedPilot, isQaMode } from '@/src/lib/config/environment'
import { normalizeWardrobeItem } from '@/src/lib/wardrobe/normalize'
import type { WardrobeItem } from '@/src/lib/outfit/engine'

function localOrWardrobeImage(value: unknown): string | null {
  if (typeof value !== 'string') return null
  if (value.startsWith('/pilot-normalized/')) return value
  try {
    const url = new URL(value)
    if (url.origin === new URL(process.env.NEXT_PUBLIC_SUPABASE_URL ?? '').origin
      && url.pathname.startsWith('/storage/v1/object/public/wardrobe-images/')) return value
  } catch {
    return null
  }
  return null
}

/** Resolve only requested, currently confirmed garments using the session's ownership rules. */
export async function readEvidenceGarments(itemIds: readonly string[]): Promise<WardrobeItem[]> {
  if (process.env.ENABLE_DAILY_FIND !== 'true' || !isAuthorizedPilot(process.env) || isQaMode(process.env)) return []
  if (!Array.isArray(itemIds) || itemIds.length > 60
    || !itemIds.every(id => typeof id === 'string' && /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(id))) return []
  if (!itemIds.length) return []
  const client = await createClient()
  const { data: { user } } = await client.auth.getUser()
  if (!user) return []

  const { data, error } = await client.from('user_wardrobe_items')
    .select('item_id, wardrobe_items!inner (id, display_name, category, subcategory, layer_role, image_url, media_asset_id)')
    .eq('user_id', user.id).is('retired_at', null).eq('wardrobe_items.status', 'confirmed')
    .in('item_id', [...new Set(itemIds)])
  if (error) throw new Error('Wardrobe previews unavailable')

  return Promise.all((data ?? []).flatMap(row => {
    const item = Array.isArray(row.wardrobe_items) ? row.wardrobe_items[0] : row.wardrobe_items
    if (!item || row.item_id !== item.id || !itemIds.includes(item.id)) return []
    return [(async () => ({
      id: item.id,
      display_name: item.display_name?.trim() || '',
      image_url: item.media_asset_id
        ? await signedOwnedPrivatePreviewUrl(client, item.media_asset_id).catch(() => null)
        : localOrWardrobeImage(item.image_url),
      layer_role: normalizeWardrobeItem(item).layer_role,
      style_tags: {},
    }))()]
  }))
}
