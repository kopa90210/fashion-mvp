import { createClient } from '@/src/lib/supabase/server'
import { pilotFeatureEnabled } from '@/src/lib/config/pilot'
import { REQUIRE_QA_HEADER } from '@/src/lib/config/environment'
import { occasions, type Occasion, type Gap } from '@/src/lib/stylist/intent'
import { reserveStylistQuota } from '@/src/lib/stylist/quota'
import { loadDailyFindWardrobe, loadStylistWardrobe } from '@/src/lib/stylist/wardrobe'
import { discoveryGap } from '@/src/lib/stylist/discovery-gap'
import { discoverRetailerLeads, discoveryEnabled } from '@/src/lib/stylist/product-discovery'
import { verifyRetailerOffers } from '@/src/lib/stylist/retailer-verification'
import { personalizationOptions } from '@/src/lib/wardrobe-intelligence/personalization'
import { decideDailyFind } from '@/src/lib/wardrobe-intelligence/decision'
import { isSameOrigin, readIntelligenceInput, respondIntelligence as respond } from '../request'

function matchesSpecification(title: string, spec: { subtype: string; color: string | null; material: string | null }) {
  const tokens = title.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim().split(/\s+/)
  const normalize = (word: string) => word.replace(/s$/, '').replace(/^gray$/, 'grey')
  const text = tokens.map(normalize).join(' ')
  return [spec.subtype, spec.color, spec.material].every(value => {
    if (!value) return true
    const phrase = value.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim().split(/\s+/).map(normalize).join(' ')
    return Boolean(phrase) && (' ' + text + ' ').includes(' ' + phrase + ' ')
  })
}

export async function POST(request: Request) {
  try {
    if (!pilotFeatureEnabled('ENABLE_DAILY_FIND') || !discoveryEnabled() ||
        request.headers.get(REQUIRE_QA_HEADER) === 'true') return respond({ error: 'Not enabled' }, 404)
    if (!isSameOrigin(request)) return respond({ error: 'Origin denied' }, 403)
    const body = await readIntelligenceInput(request)
    if ('error' in body) return respond({ error: body.error }, 400)
    const { input } = body
    if (Object.keys(input).some(key => !['occasion', 'maximumBudgetEgp', 'collection', 'decisionId', 'mode'].includes(key)))
      return respond({ error: 'Invalid request' }, 400)
    const { occasion, maximumBudgetEgp, collection, decisionId, mode } = input
    const exploring = mode === 'explore'
    if (!occasions.includes(occasion as Occasion) ||
        (collection !== 'masculine' && collection !== 'feminine') ||
        typeof maximumBudgetEgp !== 'number' || !Number.isInteger(maximumBudgetEgp) ||
        maximumBudgetEgp < 1 || maximumBudgetEgp > 100000 ||
        (exploring ? decisionId !== undefined : mode !== undefined ||
          typeof decisionId !== 'string' || !/^[a-f0-9]{64}$/.test(decisionId)))
      return respond({ error: 'Invalid search preferences' }, 400)
    if (exploring && !pilotFeatureEnabled('ENABLE_METERED_SHOPPER_AI'))
      return respond({ error: 'Not enabled' }, 404)
    const db = await createClient()
    const { data: { user } } = await db.auth.getUser()
    if (!user) return respond({ error: 'Sign in first' }, 401)
    if (!await reserveStylistQuota(user.id, 'api_hourly')) return respond({ error: 'Hourly limit reached' }, 429)
    const preferences = { occasion: occasion as Occasion, maximumBudgetEgp }
    let spec: { subtype: string; color: string | null; material: string | null } | undefined
    let role: Gap | null
    if (exploring) {
      const wardrobe = await loadStylistWardrobe(db, user.id)
      role = discoveryGap(wardrobe, { mode: 'shop', occasion: preferences.occasion, role: null, budget: maximumBudgetEgp }, collection)
      if (!role) return respond({ status: 'ok', leads: [] })
    } else {
      const evidence = await loadDailyFindWardrobe(db, user.id)
      const base = decideDailyFind(evidence, preferences)
      const options = pilotFeatureEnabled('ENABLE_DAILY_FIND_GEMINI') ? personalizationOptions(evidence, preferences, base) : [base]
      const decision = options.find(option => option.decisionId === decisionId)
      if (!decision || decision.decision !== 'BUY')
        return respond({ error: 'Refresh your wardrobe decision first' }, 409)
      spec = decision.specification
      role = decision.specification.role
    }
    // Reuse the existing paid-discovery allowance; no Gemini call is made here.
    if (!await reserveStylistQuota(user.id, 'gemini_daily')) return respond({ error: 'Daily discovery limit reached' }, 429)
    const intent = { mode: 'shop' as const, occasion: preferences.occasion, role, budget: maximumBudgetEgp }
    const result = await discoverRetailerLeads(intent, collection, fetch, spec)
    if (result.status !== 'ok') return respond({ status: result.status, leads: [] })
    // Exact specification evidence must be present in the product title; unknowns are not matches.
    const matching = spec ? result.leads.filter(lead => matchesSpecification(lead.title, spec)) : result.leads
    const checked = await verifyRetailerOffers(matching, intent, collection)
    const products = new Map(checked.products.filter(product => !spec || matchesSpecification(product.title, spec))
      .map(product => [product.url, product]))
    return respond({ status: 'ok', leads: checked.leads.map(({ title, url, retailer }) => {
      const product = products.get(url)
      return { title, url, retailer, offer: product ? {
        title: product.title, priceEgp: product.priceEgp, checkedAt: product.checkedAt,
      } : null }
    }) })
  } catch {
    return respond({ error: 'Retailer discovery unavailable' }, 503)
  }
}
