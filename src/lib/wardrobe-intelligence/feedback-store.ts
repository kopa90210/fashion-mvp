import 'server-only'
import { createClient } from '@supabase/supabase-js'
import { assertPrivilegedConfig } from '@/src/lib/config/environment'
import type { DailyFindDecision } from './contracts'
import type { DailyFindFeedbackRequest } from './feedback-contract'

function feedbackClient() {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL
  const key = process.env.SUPABASE_SECRET_KEY || process.env.SUPABASE_SERVICE_KEY || process.env.SUPABASE_SERVICE_ROLE_KEY
  if (!url || !key) throw new Error('Daily Find feedback configuration unavailable')
  assertPrivilegedConfig(process.env, key, { url })
  return createClient(url, key, {
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
  })
}

export async function registerDailyFindReceipt(userId: string, brief: DailyFindDecision): Promise<void> {
  const examples = brief.decision === 'BUY' ? brief.unlockEvidence.examples : brief.ownedEvidence.examples
  const { error } = await feedbackClient().from('daily_find_receipts').upsert({
    user_id: userId,
    cohort: 'pilot',
    decision_id: brief.decisionId,
    wardrobe_revision: brief.wardrobeRevision,
    verdict: brief.decision,
    policy_version: brief.policyVersion,
    example_count: examples.length,
  }, { onConflict: 'user_id,cohort,decision_id', ignoreDuplicates: true }).abortSignal(AbortSignal.timeout(3000))
  if (error) throw new Error('Daily Find feedback receipt unavailable')
}

export async function recordDailyFindFeedback(userId: string, feedback: DailyFindFeedbackRequest) {
  const { data, error } = await feedbackClient().rpc('record_daily_find_feedback', {
    p_user_id: userId,
    p_cohort: 'pilot',
    p_decision_id: feedback.decisionId,
    p_wardrobe_revision: feedback.wardrobeRevision,
    p_event_type: feedback.event,
    p_outfit_index: feedback.event === 'outfit_accepted' ? feedback.outfitIndex : null,
  }).abortSignal(AbortSignal.timeout(3000))
  if (error) throw new Error('Daily Find feedback unavailable')
  if (data?.status === 'recorded' && typeof data.eventId === 'string') return { status: 'recorded' as const, eventId: data.eventId }
  if (data?.status === 'not_found' || data?.status === 'revision_mismatch' || data?.status === 'conflict' || data?.status === 'invalid_event') {
    return { status: data.status as 'not_found' | 'revision_mismatch' | 'conflict' | 'invalid_event' }
  }
  throw new Error('Invalid Daily Find feedback response')
}
