import { createClient } from '@/src/lib/supabase/server'
import { pilotFeatureEnabled } from '@/src/lib/config/pilot'
import { REQUIRE_QA_HEADER } from '@/src/lib/config/environment'
import { reserveStylistQuota } from '@/src/lib/stylist/quota'
import { DAILY_FIND_FEEDBACK_VERSION, parseDailyFindFeedback } from '@/src/lib/wardrobe-intelligence/feedback-contract'
import { recordDailyFindFeedback } from '@/src/lib/wardrobe-intelligence/feedback-store'
import { isSameOrigin, readIntelligenceInput, respondIntelligence as respond } from '../request'

export async function POST(request: Request) {
  try {
    if (!pilotFeatureEnabled('ENABLE_DAILY_FIND') || !pilotFeatureEnabled('ENABLE_DAILY_FIND_FEEDBACK')
      || request.headers.get(REQUIRE_QA_HEADER) === 'true') return respond({ error: 'Not enabled' }, 404)
    if (!isSameOrigin(request)) return respond({ error: 'Origin denied' }, 403)
    const body = await readIntelligenceInput(request)
    if ('error' in body) return respond({ error: body.error }, 400)
    const input = parseDailyFindFeedback(body.input)
    if (!input) return respond({ error: 'Invalid feedback event' }, 400)

    const supabase = await createClient()
    const { data: { user }, error } = await supabase.auth.getUser()
    if (error || !user) return respond({ error: 'Sign in first' }, 401)
    if (!await reserveStylistQuota(user.id, 'api_hourly')) return respond({ error: 'Hourly limit reached' }, 429)

    const result = await recordDailyFindFeedback(user.id, input)
    switch (result.status) {
      case 'recorded': return respond({ version: DAILY_FIND_FEEDBACK_VERSION, eventId: result.eventId })
      case 'not_found': return respond({ error: 'Decision unavailable' }, 404)
      case 'invalid_event': return respond({ error: 'Event unavailable for this decision' }, 400)
      case 'revision_mismatch':
      case 'conflict': return respond({ error: 'Feedback conflicts with this decision' }, 409)
    }
  } catch {
    return respond({ error: 'Feedback unavailable. Try again.' }, 503)
  }
}
