import { createClient } from '@/src/lib/supabase/server'
import { REQUIRE_QA_HEADER } from '@/src/lib/config/environment'
import { pilotFeatureEnabled } from '@/src/lib/config/pilot'
import { loadDailyFindWardrobe, loadStylistWardrobe } from '@/src/lib/stylist/wardrobe'
import { reserveStylistQuota } from '@/src/lib/stylist/quota'
import { targets,type Target } from '@/src/lib/stylist/wardrobe-intelligence'
import { meteredWardrobe } from '@/src/lib/stylist/metered-wardrobe'
import { gaps, occasions, type Gap, type Occasion } from '@/src/lib/stylist/intent'
import { personalizeDailyFind } from '@/src/lib/wardrobe-intelligence/metered-personalization'
import { decideDailyFind, type DailyFindInput } from '@/src/lib/wardrobe-intelligence/decision'

import { DAILY_FIND_FEEDBACK_HEADER, DAILY_FIND_FEEDBACK_VERSION } from '@/src/lib/wardrobe-intelligence/feedback-contract'
import { registerDailyFindReceipt } from '@/src/lib/wardrobe-intelligence/feedback-store'
import { isSameOrigin, readIntelligenceInput, respondIntelligence as respond } from './request'

const dailyFindKeys = new Set(['action', 'occasion', 'desiredRole', 'maximumBudgetEgp'])

function readDailyFind(input: Record<string, unknown>): DailyFindInput | null {
  if (Object.keys(input).some(key => !dailyFindKeys.has(key))) return null
  const { occasion, desiredRole, maximumBudgetEgp } = input
  if (occasion !== undefined && !occasions.includes(occasion as Occasion)) return null
  if (desiredRole !== undefined && !gaps.includes(desiredRole as Gap)) return null
  if (maximumBudgetEgp !== undefined && (typeof maximumBudgetEgp !== 'number'
      || !Number.isInteger(maximumBudgetEgp) || maximumBudgetEgp < 0 || maximumBudgetEgp > 100_000)) return null
  return { occasion: occasion as Occasion | undefined, desiredRole: desiredRole as Gap | undefined, maximumBudgetEgp }
}

export async function POST(request:Request){
 try{
  const dailyFindEnabled = pilotFeatureEnabled('ENABLE_DAILY_FIND')
  if(!dailyFindEnabled&&!pilotFeatureEnabled('ENABLE_WARDROBE_INTELLIGENCE')&&!pilotFeatureEnabled('ENABLE_STYLE_TRANSFORMATION'))return respond({error:'Not enabled'},404)
  if (!isSameOrigin(request)) return respond({ error: 'Origin denied' }, 403)
  const body = await readIntelligenceInput(request)
  if ('error' in body) return respond({ error: body.error }, 400)
  const { input } = body
  const target = input.target
  let dailyFind: DailyFindInput | null = null
  if (input.action === 'daily_find') {
    if (!dailyFindEnabled || request.headers.get(REQUIRE_QA_HEADER) === 'true') return respond({ error: 'Not enabled' }, 404)
    dailyFind = readDailyFind(input)
    if (!dailyFind) return respond({ error: 'Invalid Daily Find request' }, 400)
  } else {
    if(target!==null&&!targets.includes(target as Target))return respond({error:'Invalid target'},400)
    if(!pilotFeatureEnabled(target===null?'ENABLE_WARDROBE_INTELLIGENCE':'ENABLE_STYLE_TRANSFORMATION'))return respond({error:'Not enabled'},404)
  }
  const requestId=request.headers.get('Idempotency-Key')
  if(!requestId||!(/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i.test(requestId)))return respond({error:'Invalid request ID'},400)
  const supabase=await createClient()
  const {data:{user}}=await supabase.auth.getUser()
  if(!user)return respond({error:'Sign in first'},401)
  if(!await reserveStylistQuota(user.id,'api_hourly'))return respond({error:'Hourly limit reached'},429)
  if (dailyFind) {
    const evidence = await loadDailyFindWardrobe(supabase, user.id)
    const base = decideDailyFind(evidence, dailyFind)
    const selected = pilotFeatureEnabled('ENABLE_DAILY_FIND_GEMINI')
      ? await personalizeDailyFind(user.id, evidence, dailyFind, base)
      : { decision: base, personalization: { source: 'rules' as const } }
    const decision = selected.decision
    const payload = selected.personalization.source === 'gemini'
      ? { ...decision, personalization: selected.personalization }
      : decision
    if (!pilotFeatureEnabled('ENABLE_DAILY_FIND_FEEDBACK')) return respond(payload)
    try {
      await registerDailyFindReceipt(user.id, decision)
      return respond(payload, 200, { [DAILY_FIND_FEEDBACK_HEADER]: String(DAILY_FIND_FEEDBACK_VERSION) })
    } catch {
      return respond(payload)
    }
  }
  const context=await loadStylistWardrobe(supabase,user.id)
  const result=await meteredWardrobe(user.id,requestId,context,target as Target|null)
  return result?respond(result):respond({error:'Decision unavailable or still processing. Try again.'},409)
 }catch{return respond({error:'Wardrobe analysis unavailable. Try again.'},503)}
}
