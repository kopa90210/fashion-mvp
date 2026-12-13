import { gaps, occasions, type Gap, type Occasion } from '@/src/lib/stylist/intent'

import { DAILY_FIND_VERSION, type DailyFindDecision } from '@/src/lib/wardrobe-intelligence/contracts'
import { DAILY_FIND_FEEDBACK_HEADER, DAILY_FIND_FEEDBACK_VERSION, parseDailyFindFeedback,
  type DailyFindFeedbackRequest, type DailyFindFeedbackResponse } from '@/src/lib/wardrobe-intelligence/feedback-contract'

export type FeedbackReference = Pick<DailyFindFeedbackRequest, 'version' | 'decisionId' | 'wardrobeRevision'>

type PayloadObject = Record<string, unknown>

export type LookSample = {
  looks: string[][]
  reviewed: number
  bounded: boolean
}

type PurchaseBrief = {
  role: Gap
  cut: string
  shade: string | null
  fabric: string | null
  layered: boolean
  checkBudget: boolean
}

// Presentation model only. The wire shape remains owned by wardrobe-intelligence/contracts.ts.
export type EditorialBrief = {
  verdict: DailyFindDecision['decision']
  feedback?: FeedbackReference
  retailerDecisionId?: string
  personalization?: { source: 'gemini'; reason: 'STYLE_ALIGNMENT' | 'VERSATILITY' | 'OCCASION_FIT' | 'USE_WHAT_YOU_OWN' }
  reason: string
  nextInput?: string
  occasion: Occasion
  sample: LookSample
  purchase?: PurchaseBrief
  substituteCount?: number
  limit?: number
}

export type DailyFindProblem = 'disabled' | 'sign-in' | 'rate-limit' | 'request' | 'unavailable'

const object = (value: unknown): PayloadObject | undefined =>
  value && typeof value === 'object' && !Array.isArray(value) ? value as PayloadObject : undefined

const count = (value: unknown): value is number =>
  typeof value === 'number' && Number.isSafeInteger(value) && value >= 0

function readSample(value: unknown): LookSample | null {
  const sample = object(value)
  if (!sample || !Array.isArray(sample.examples) || sample.examples.length > 12
    || !count(sample.evaluatedCount) || sample.validatedCount !== sample.examples.length
    || sample.evaluatedCount < sample.examples.length || typeof sample.sampleBoundReached !== 'boolean') return null
  const looks: string[][] = []
  const keys = new Set<string>()
  for (const example of sample.examples) {
    const ids: unknown = object(example)?.ownedItemIds
    if (!Array.isArray(ids) || !ids.length || ids.length > 5 || new Set(ids).size !== ids.length
      || !ids.every(id => typeof id === 'string' && id.length > 0 && id.length <= 128)) return null
    const key = JSON.stringify([...ids].sort())
    if (keys.has(key)) return null
    keys.add(key)
    looks.push(ids)
  }
  return { looks, reviewed: sample.evaluatedCount, bounded: sample.sampleBoundReached }
}

export function toEditorialBrief(value: unknown): EditorialBrief | null {
  const data = object(value)
  if (!data || data.version !== DAILY_FIND_VERSION || typeof data.reason !== 'string'
    || !occasions.includes(data.occasion as Occasion)) return null
  const owned = readSample(data.ownedEvidence)
  const limit = object(data.budget)?.maximum
  if (!owned) return null
  const common = { reason: data.reason, occasion: data.occasion as Occasion, limit: count(limit) ? limit : undefined }
  switch (data.decision) {
    case 'BUY': {
      const spec = object(data.specification)
      const unlock = object(data.unlockEvidence)
      const sample = readSample(unlock)
      if (!spec || spec.kind !== 'hypothetical_garment' || spec.price !== null || !gaps.includes(spec.role as Gap)
        || typeof spec.subtype !== 'string' || (spec.color !== null && typeof spec.color !== 'string')
        || (spec.material !== null && typeof spec.material !== 'string')
        || !sample || sample.looks.length < 2 || !unlock || !count(unlock.structuralOpportunities)
        || sample.reviewed > unlock.structuralOpportunities
        || (unlock.kind !== 'new_core_combinations' && unlock.kind !== 'layered_variants')) return null
      return {
        ...common, verdict: 'BUY', sample,
        purchase: {
          role: spec.role as Gap, cut: spec.subtype, shade: spec.color, fabric: spec.material,
          layered: unlock.kind === 'layered_variants',
          checkBudget: Array.isArray(data.limitations) && data.limitations.includes('BUDGET_REQUIRES_PRICE_CHECK'),
        },
      }
    }
    case 'RESTYLE':
      return owned.looks.length ? { ...common, verdict: 'RESTYLE', sample: owned } : null
    case 'NO_BUY': {
      const substitutes = object(data.gapEvidence)?.ownedSubstitutionCount
      return { ...common, verdict: 'NO_BUY', sample: owned, substituteCount: count(substitutes) ? substitutes : undefined }
    }
    case 'NEED_MORE_DATA':
      return typeof data.nextInput === 'string'
        ? { ...common, verdict: 'NEED_MORE_DATA', sample: owned, nextInput: data.nextInput } : null
    default:
      return null
  }
}

export type DailyFindRequest = { occasion?: Occasion; desiredRole?: Gap; maximumBudgetEgp?: number }
export type DailyFindResult = { brief: EditorialBrief } | { problem: DailyFindProblem }

export async function requestDailyFind(
  input: DailyFindRequest, key: string, signal?: AbortSignal,
): Promise<DailyFindResult> {
  const { occasion, desiredRole, maximumBudgetEgp } = input
  const deadline = AbortSignal.timeout(12_000)
  const response = await fetch('/api/wardrobe/intelligence', {
    method: 'POST', credentials: 'same-origin', cache: 'no-store',
    signal: signal ? AbortSignal.any([signal, deadline]) : deadline,
    headers: { 'Content-Type': 'application/json', 'Idempotency-Key': key },
    body: JSON.stringify({ action: 'daily_find', occasion, desiredRole, maximumBudgetEgp }),
  })
  switch (response.status) {
    case 404: return { problem: 'disabled' }
    case 401: return { problem: 'sign-in' }
    case 429: return { problem: 'rate-limit' }
    case 400:
    case 403: return { problem: 'request' }
  }
  if (!response.ok) return { problem: 'unavailable' }
  const wire: unknown = await response.json().catch(() => null)
  const brief = toEditorialBrief(wire)
  if (!brief) return { problem: 'unavailable' }
  const identity = object(wire)
  const personalization = object(identity?.personalization)
  const reason = personalization?.reason
  if (personalization?.source === 'gemini' && (reason === 'STYLE_ALIGNMENT' || reason === 'VERSATILITY' ||
      reason === 'OCCASION_FIT' || reason === 'USE_WHAT_YOU_OWN') &&
      (brief.verdict === 'BUY' || brief.verdict === 'RESTYLE') &&
      (reason === 'USE_WHAT_YOU_OWN') === (brief.verdict === 'RESTYLE')) {
    brief.personalization = { source: 'gemini', reason }
  }
  if (brief.verdict === 'BUY' && typeof identity?.decisionId === 'string' && /^[a-f0-9]{64}$/.test(identity.decisionId)) {
    brief.retailerDecisionId = identity.decisionId
  }
  if (identity && response.headers.get(DAILY_FIND_FEEDBACK_HEADER) === String(DAILY_FIND_FEEDBACK_VERSION)) {
    const parsed = parseDailyFindFeedback({
      version: DAILY_FIND_FEEDBACK_VERSION, decisionId: identity.decisionId,
      wardrobeRevision: identity.wardrobeRevision, event: 'decision_viewed',
    })
    if (parsed) brief.feedback = { version: parsed.version, decisionId: parsed.decisionId, wardrobeRevision: parsed.wardrobeRevision }
  }
  return { brief }
}

export async function submitDailyFindFeedback(input: DailyFindFeedbackRequest): Promise<boolean> {
  const response = await fetch('/api/wardrobe/intelligence/feedback', {
    method: 'POST', credentials: 'same-origin', cache: 'no-store',
    headers: { 'Content-Type': 'application/json' }, signal: AbortSignal.timeout(10_000),
    body: JSON.stringify(input),
  })
  if (!response.ok) return false
  const result = object(await response.json().catch(() => null)) as Partial<DailyFindFeedbackResponse> | undefined
  return result?.version === DAILY_FIND_FEEDBACK_VERSION && typeof result.eventId === 'string'
    && /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(result.eventId)
}
