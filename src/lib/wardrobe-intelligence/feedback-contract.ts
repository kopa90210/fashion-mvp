export const DAILY_FIND_FEEDBACK_VERSION = 1
export const DAILY_FIND_FEEDBACK_HEADER = 'Daily-Find-Feedback-Version'

export const dailyFindFeedbackEvents = [
  'decision_viewed', 'helpful', 'not_helpful', 'already_owned', 'outfit_accepted', 'purchase_intent',
] as const
export type DailyFindFeedbackEvent = (typeof dailyFindFeedbackEvents)[number]

type DecisionReference = {
  version: typeof DAILY_FIND_FEEDBACK_VERSION
  decisionId: string
  wardrobeRevision: string
}
export type DailyFindFeedbackRequest = DecisionReference & (
  | { event: 'outfit_accepted'; outfitIndex: number }
  | { event: Exclude<DailyFindFeedbackEvent, 'outfit_accepted'> }
)
export type DailyFindFeedbackResponse = { version: typeof DAILY_FIND_FEEDBACK_VERSION; eventId: string }

const fingerprint = /^[0-9a-f]{64}$/

export function parseDailyFindFeedback(input: Record<string, unknown>): DailyFindFeedbackRequest | null {
  const { version, decisionId, wardrobeRevision, event, outfitIndex } = input
  if (version !== DAILY_FIND_FEEDBACK_VERSION || typeof decisionId !== 'string' || !fingerprint.test(decisionId)
    || typeof wardrobeRevision !== 'string' || !fingerprint.test(wardrobeRevision)
    || !dailyFindFeedbackEvents.includes(event as DailyFindFeedbackEvent)) return null
  const keys = ['version', 'decisionId', 'wardrobeRevision', 'event']
  if (event === 'outfit_accepted') keys.push('outfitIndex')
  if (Object.keys(input).some(key => !keys.includes(key))) return null
  const reference: DecisionReference = { version, decisionId, wardrobeRevision }
  if (event === 'outfit_accepted') {
    if (typeof outfitIndex !== 'number' || !Number.isInteger(outfitIndex) || outfitIndex < 0 || outfitIndex >= 12) return null
    return { ...reference, event, outfitIndex }
  }
  return { ...reference, event: event as Exclude<DailyFindFeedbackEvent, 'outfit_accepted'> }
}
