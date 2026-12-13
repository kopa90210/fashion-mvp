import 'server-only'
import type { createClient } from '@/src/lib/supabase/server'
import { readQuizSignals, type StyleVector } from '@/src/lib/quiz/scoring'
import { normalizeWardrobeItem } from '@/src/lib/wardrobe/normalize'
import type { WardrobeItem } from '@/src/lib/outfit/engine'
import { signedOwnedPrivatePreviewUrl } from '@/src/lib/media/private-media'
import { buildWardrobeEvidence, WARDROBE_EVIDENCE_LIMIT } from '@/src/lib/wardrobe-intelligence/evidence'
import type { Look, Result, StylistContext } from './recommend'

type Client = Awaited<ReturnType<typeof createClient>>

function ownedWardrobeQuery<Select extends string>(supabase: Client, userId: string, columns: Select, limit: number) {
  return supabase.from('user_wardrobe_items').select(columns)
    .eq('user_id', userId).eq('wardrobe_items.status', 'confirmed').is('retired_at', null)
    .order('item_id').limit(limit)
}

function wardrobeDnaQuery(supabase: Client, userId: string) {
  return supabase.from('fashion_dna').select('vector, quiz_signals').eq('user_id', userId).maybeSingle()
}

export async function loadDailyFindWardrobe(supabase: Client, userId: string) {
  const [closet, dna] = await Promise.all([
    ownedWardrobeQuery(supabase, userId,
      'user_id, item_id, retired_at, wardrobe_items!inner (id, status, display_name, category, subcategory, layer_role, style_tags, color, material, pattern, fit, formality_score, season_weights)',
      WARDROBE_EVIDENCE_LIMIT + 1),
    wardrobeDnaQuery(supabase, userId),
  ])
  if (closet.error || dna.error) throw new Error('Wardrobe evidence unavailable')
  return buildWardrobeEvidence(userId, closet.data ?? [], dna.data)
}

export async function loadStylistWardrobe(
  supabase: Client,
  userId: string,
): Promise<StylistContext & { withWardrobeImages(result: Result): Promise<Result> }> {
  const [closet, dna] = await Promise.all([
    ownedWardrobeQuery(supabase, userId,
      'item_id, wardrobe_items!inner (id, display_name, category, subcategory, layer_role, style_tags, fit, formality_score, media_asset_id, image_url)', 250),
    wardrobeDnaQuery(supabase, userId),
  ])
  if (closet.error || dna.error) throw new Error('Stylist context unavailable')
  const media = new Map<string, { asset: string | null; url: string | null }>()
  const items: WardrobeItem[] = (closet.data ?? []).flatMap(({ wardrobe_items }) => {
    const item = Array.isArray(wardrobe_items) ? wardrobe_items[0] : wardrobe_items
    if (!item || typeof item.display_name !== 'string') return []
    const role = normalizeWardrobeItem(item).layer_role
    if (!role) return []
    const { media_asset_id, image_url, ...attributes } = item
    media.set(item.id, { asset: media_asset_id, url: image_url })
    return [{ ...attributes, layer_role: role, image_url: null, style_tags: item.style_tags ?? {} }]
  })
  async function withWardrobeImages(result: Result): Promise<Result> {
    const urls = new Map<string, Promise<string | null>>()
    const decorate = (look: Look): Promise<Look> => Promise.all(look.pieces.map(async piece => {
      const safePiece = { name: piece.name, owned: piece.owned, itemId: piece.itemId }
      const id = piece.itemId
      const image = id && piece.owned ? media.get(id) : undefined
      if (!id || !image) return safePiece
      if (!urls.has(id)) {
        urls.set(id, image.asset
          ? signedOwnedPrivatePreviewUrl(supabase, image.asset).catch(() => null)
          : Promise.resolve(image.url))
      }
      const imageUrl = await urls.get(id)
      return imageUrl ? { ...safePiece, imageUrl } : safePiece
    })).then(pieces => ({ ...look, pieces }))
    const current = (look: Look) => look.pieces.every(piece => !piece.owned || (typeof piece.itemId === 'string' && media.has(piece.itemId)))
    const [looks, suggestedLooks] = await Promise.all([
      Promise.all(result.looks.filter(current).map(decorate)),
      result.suggestion ? Promise.all(result.suggestion.looks.filter(current).map(decorate)) : undefined,
    ])
    if (!result.suggestion || !suggestedLooks) return { ...result, looks }
    if (suggestedLooks.length >= 2) return { ...result, looks, suggestion: { ...result.suggestion, looks: suggestedLooks } }
    const publicResult = { ...result, looks, status: 'no-match' as const }
    delete publicResult.suggestion
    return publicResult
  }
  return { items, dna: (dna.data?.vector ?? {}) as StyleVector, signals: readQuizSignals(dna.data?.quiz_signals), withWardrobeImages }
}
