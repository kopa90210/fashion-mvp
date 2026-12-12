import { createClient } from '@/src/lib/supabase/server'
import { pilotFeatureEnabled } from '@/src/lib/config/pilot'
import { REQUIRE_QA_HEADER } from '@/src/lib/config/environment'
import { occasions, type Occasion, type Collection } from '@/src/lib/stylist/intent'
import { reserveStylistQuota } from '@/src/lib/stylist/quota'
import { loadDailyFindWardrobe } from '@/src/lib/stylist/wardrobe'
import { discoverRetailerLeads, discoveryEnabled } from '@/src/lib/stylist/product-discovery'
import { decideDailyFind } from '@/src/lib/wardrobe-intelligence/decision'
import { isSameOrigin, readIntelligenceInput, respondIntelligence as respond } from '../request'

export async function POST(request: Request) {
  try {
    if (!pilotFeatureEnabled('ENABLE_DAILY_FIND') || !discoveryEnabled() ||
        request.headers.get(REQUIRE_QA_HEADER) === 'true') return respond({ error: 'Not enabled' }, 404)
    if (!isSameOrigin(request)) return respond({ error: 'Origin denied' }, 403)
    const body = await readIntelligenceInput(request)
    if ('error' in body) return respond({ error: body.error }, 400)
    const { input } = body
    if (Object.keys(input).some(key => !['occasion', 'maximumBudgetEgp', 'collection', 'decisionId'].includes(key)))
      return respond({ error: 'Invalid request' }, 400)
    const { occasion, maximumBudgetEgp, collection, decisionId } = input
    if (!occasions.includes(occasion as Occasion) ||
        (collection !== 'masculine' && collection !== 'feminine') ||
        typeof maximumBudgetEgp !== 'number' || !Number.isInteger(maximumBudgetEgp) ||
        maximumBudgetEgp < 1 || maximumBudgetEgp > 100000 ||
        typeof decisionId !== 'string' || !/^[a-f0-9]{64}$/.test(decisionId))
      return respond({ error: 'Invalid search preferences' }, 400)
    const db = await createClient()
    const { data: { user } } = await db.auth.getUser()
    if (!user) return respond({ error: 'Sign in first' }, 401)
    if (!await reserveStylistQuota(user.id, 'api_hourly')) return respond({ error: 'Hourly limit reached' }, 429)
    const evidence = await loadDailyFindWardrobe(db, user.id)
    const decision = decideDailyFind(evidence, { occasion: occasion as Occasion, maximumBudgetEgp })
    if (decision.decision !== 'BUY' || decision.decisionId !== decisionId)
      return respond({ error: 'Refresh your wardrobe decision first' }, 409)
    // Reuse the existing paid-discovery allowance; no Gemini call is made here.
    if (!await reserveStylistQuota(user.id, 'gemini_daily')) return respond({ error: 'Daily discovery limit reached' }, 429)
    const spec = decision.specification
    const result = await discoverRetailerLeads({
      mode: 'shop', occasion: decision.occasion, role: spec.role, budget: maximumBudgetEgp,
    }, collection as Collection, fetch, { subtype: spec.subtype, color: spec.color, material: spec.material })
    // Search leads are not verified offers. Never return invented prices, images or stock.
    return respond({ status: result.status, leads: result.leads.map(({ title, url, retailer }) => ({ title, url, retailer })) })
  } catch {
    return respond({ error: 'Retailer discovery unavailable' }, 503)
  }
}
