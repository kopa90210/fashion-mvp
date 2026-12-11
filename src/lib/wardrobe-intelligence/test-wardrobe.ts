import type { WardrobeCategory } from '@/src/lib/wardrobe/normalize'
import { buildWardrobeEvidence } from './evidence'

export function garment(id: string, category: WardrobeCategory, color = 'navy', attributes: Record<string, unknown> = {}) {
  return {
    user_id: 'eval-owner', item_id: id, retired_at: null,
    wardrobe_items: {
      id, status: 'confirmed', category, display_name: id,
      color: { primary: color }, formality_score: 0.5, ...attributes,
    },
  }
}

export const tops = [garment('top-a', 'top', 'white'), garment('top-b', 'top', 'grey')]
export const shoes = [garment('shoe', 'footwear', 'black')]
export const bottoms = [garment('bottom', 'bottom')]

export function evidence(rows: readonly unknown[], vector?: Record<string, number>, quizSignals?: unknown) {
  return buildWardrobeEvidence('eval-owner', rows, { vector, quiz_signals: quizSignals })
}
