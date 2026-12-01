'use server'

import { createClient } from '@/src/lib/supabase/server'
import { pilotFeatureEnabled, qaModeEnabled } from '@/src/lib/config/pilot'
import {
  recommendOutfits,
  outfitKey,
  scoreOutfit,
  type Outfit,
  type WardrobeItem,
  type LayerRole,
} from '@/src/lib/outfit/engine'
import { readQuizSignals, type QuizSignals, type StyleVector } from '@/src/lib/quiz/scoring'
import type { SupabaseClient } from '@supabase/supabase-js'
import { normalizeWardrobeItem } from '@/src/lib/wardrobe/normalize'
import { generateMeteredDaily } from '@/src/lib/outfit/metered-daily'
import type { Provenance } from '@/src/lib/ai/orchestrator'
import type { GeneratedDailyOutfit } from '@/src/lib/outfit/ai-service'
import { signedOwnedPrivateUrl } from '@/src/lib/media/private-media'

export type DailyOutfit = Outfit & {
  provenance?: Provenance
  id: string
  vector: StyleVector
  reasons: string[]
}

export type CalibrationOutfit = Outfit & {
  id: string
  vector: StyleVector
  reasons: string[]
}

export type CalibrationState = {
  outfit: CalibrationOutfit | null
  answeredCount: number
  target: number
  completed: boolean
}

export type CalibrationFeedbackResult = {
  vector: StyleVector
  changedTags: string[]
  answeredCount: number
  completed: boolean
  nextOutfit?: CalibrationOutfit
}

const CALIBRATION_TARGET = 3

const STYLE_LABELS: Record<string, string> = {
  minimal: 'clean, simple pieces',
  streetwear: 'relaxed streetwear',
  formal: 'polished shapes',
  bohemian: 'easy bohemian details',
  edgy: 'sharper pieces',
  earth_tones: 'earth tones',
}

type WardrobeJoinItem = {
  id: string
  display_name: string
  image_url: string | null
  media_asset_id: string | null
  status: 'confirmed' | 'draft' | 'rejected'
  category: string | null
  subcategory: string | null
  layer_role: string | null
  style_tags: Partial<StyleVector> | null
  fit?: WardrobeItem['fit']
  formality_score?: number | null
}

type UserWardrobeJoinRow = {
  retired_at: string | null
  wardrobe_items: WardrobeJoinItem | WardrobeJoinItem[] | null
}

type StoredDailyOutfitRow = {
  id: string
  ai_job_id?: string | null
  item_ids: string[] | null
  reasoning: string[] | null
  outfit_items?: Array<{ wardrobe_item_id: string; position: number }> | null
}

function localCalendarDate(timezone: string, instant = new Date()): string {
  const parts = new Intl.DateTimeFormat('en-CA', { timeZone: timezone, year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts(instant)
  const value = Object.fromEntries(parts.filter((part) => part.type !== 'literal').map((part) => [part.type, part.value]))
  return `${value.year}-${value.month}-${value.day}`
}

function buildReasons(outfit: Outfit, dna: StyleVector) {
  const outfitTags = new Set(
    outfit.items.flatMap((item) =>
      Object.entries(item.style_tags)
        .filter(([, weight]) => typeof weight === 'number' && weight > 0)
        .map(([tag]) => tag),
    ),
  )

  return Object.entries(dna)
    .filter(([tag, weight]) => outfitTags.has(tag) && weight >= 0.45)
    .sort((a, b) => b[1] - a[1])
    .slice(0, 3)
    .map(([tag]) => `because you liked ${STYLE_LABELS[tag] ?? tag.replaceAll('_', ' ')}`)
}

function resolveStoredDailyOutfit(
  stored: StoredDailyOutfitRow,
  items: WardrobeItem[],
  dna: StyleVector,
): DailyOutfit | null {
  const relationalIds = Array.isArray(stored.outfit_items)
    ? [...stored.outfit_items].sort((a, b) => a.position - b.position).map((item) => item.wardrobe_item_id)
    : null
  const itemIds = relationalIds?.length ? relationalIds : stored.item_ids
  if (!Array.isArray(itemIds)) return null

  const itemsById = new Map(items.map((item) => [item.id, item]))
  const resolvedItems = itemIds.map((id) => itemsById.get(id))

  if (resolvedItems.some((item) => !item)) {
    return null
  }

  const outfitItems = resolvedItems as WardrobeItem[]
  return {
    id: stored.id,
    items: outfitItems,
    score: scoreOutfit(outfitItems, dna),
    vector: dna,
    reasons: Array.isArray(stored.reasoning) ? stored.reasoning : [],
  }
}

async function getStoredDailyOutfit(
  supabase: SupabaseClient,
  userId: string,
  items: WardrobeItem[],
  dna: StyleVector,
  scheduledFor: string,
  refreshedAfter: string | null,
  selectionVersion: number | null,
) {
  let query = supabase
    .from('outfits')
    .select('id, ai_job_id, item_ids, reasoning, outfit_items(wardrobe_item_id, position)')
    .eq('user_id', userId)
    .in('source', ['daily_ai', 'daily_fallback'])
    .eq('scheduled_for', scheduledFor)
    .eq('status', 'generated')
    .order('created_at', { ascending: false })
    .limit(1)
  if (refreshedAfter) query = query.gte('created_at', refreshedAfter)
  const { data } = await query.single()

  if (!data) {
    return null
  }

  if (selectionVersion !== null) {
    if (!data.ai_job_id) return null
    const { data: job } = await supabase.from('ai_jobs')
      .select('idempotency_key').eq('id', data.ai_job_id).single()
    if (!job?.idempotency_key?.endsWith(`:onboarding:${selectionVersion}`)) return null
  }

  return resolveStoredDailyOutfit(data as StoredDailyOutfitRow, items, dna)
}

async function persistOutfit(supabase: SupabaseClient, outfit: Outfit, source: 'engine' | 'daily_ai' | 'daily_fallback', reasons: string[], generated: GeneratedDailyOutfit | null, contextSnapshot: Record<string, unknown> = {}) {
  const { data, error } = await supabase.rpc('create_outfit_with_items', {
    p_item_ids: outfit.items.map((item) => item.id), p_source: source, p_reasoning: reasons,
    p_styling_tip: generated?.styling_tip ?? null, p_confidence: generated?.confidence ?? null,
    p_generator_version: generated ? 'fastapi-daily-v1' : 'deterministic-engine-v1', p_context_snapshot: contextSnapshot,
  })
  if (error || !data) throw new Error(`Failed to save outfit: ${error?.message ?? 'unknown error'}`)
  return data as string
}

async function persistCalibrationOutfit(
  supabase: SupabaseClient,
  outfit: Outfit,
  reasons: string[],
  step: number,
) {
  const { data, error } = await supabase.rpc('create_calibration_outfit_with_items', {
    p_item_ids: outfit.items.map((item) => item.id),
    p_reasoning: reasons,
    p_context_snapshot: { relationship: 'style_seed', calibration_step: step },
  })
  if (error || !data) throw new Error(`Failed to save calibration outfit: ${error?.message ?? 'unknown error'}`)
  return data as string
}

function resolveStoredCalibrationOutfit(
  stored: StoredDailyOutfitRow,
  items: WardrobeItem[],
  dna: StyleVector,
): CalibrationOutfit | null {
  return resolveStoredDailyOutfit(stored, items, dna)
}

async function getStoredCalibrationStep(
  supabase: SupabaseClient,
  userId: string,
  step: number,
  items: WardrobeItem[],
  dna: StyleVector,
): Promise<CalibrationOutfit | null> {
  const { data } = await supabase
    .from('outfits')
    .select('id, item_ids, reasoning, outfit_items(wardrobe_item_id, position)')
    .eq('user_id', userId)
    .eq('source', 'calibration')
    .eq('context_snapshot->>calibration_step', String(step))
    .order('created_at', { ascending: false })
    .limit(1)
    .single()

  if (!data) return null
  return resolveStoredCalibrationOutfit(data as StoredDailyOutfitRow, items, dna)
}

async function getStoredCalibrationOutfitById(
  supabase: SupabaseClient,
  userId: string,
  outfitId: string,
  items: WardrobeItem[],
  dna: StyleVector,
): Promise<CalibrationOutfit | null> {
  const { data } = await supabase
    .from('outfits')
    .select('id, item_ids, reasoning, outfit_items(wardrobe_item_id, position)')
    .eq('id', outfitId)
    .eq('user_id', userId)
    .eq('source', 'calibration')
    .single()

  if (!data) return null
  return resolveStoredCalibrationOutfit(data as StoredDailyOutfitRow, items, dna)
}

function pickDiverseCalibrationCandidate(
  candidates: Outfit[],
  excludeKeys: Set<string>,
  currentItemIds: string[] = [],
) {
  const currentIds = new Set(currentItemIds)

  return (
    candidates.find((candidate) => {
      const key = outfitKey(candidate.items)
      if (excludeKeys.has(key)) return false
      return !candidate.items.some((item) => currentIds.has(item.id))
    }) ??
    candidates.find((candidate) => !excludeKeys.has(outfitKey(candidate.items))) ??
    candidates[0]
  )
}

async function getAuthedUserId() {
  const supabase = await createClient()
  const { data: userData, error: authError } = await supabase.auth.getUser()

  if (authError || !userData?.user) {
    throw new Error('Not authenticated')
  }

  return { supabase, userId: userData.user.id }
}

/**
 * Item-id sets of every outfit already shown to this user, optionally scoped
 * to a "since" time. Used to avoid repeating daily and calibration looks.
 */
async function getShownOutfitKeys(
  supabase: SupabaseClient,
  userId: string,
  since?: Date,
): Promise<Set<string>> {
  let query = supabase.from('outfits').select('item_ids').eq('user_id', userId)
  if (since) {
    query = query.gte('created_at', since.toISOString())
  }

  const { data } = await query
  const rows = (data ?? []) as { item_ids: string[] }[]

  return new Set(
    rows.map((row) => outfitKey(row.item_ids.map((id) => ({ id })))),
  )
}

/**
 * Single source of truth for fetching this user's wardrobe in the shape the
 * recommendation engine expects.
 */
async function getCalibrationAnsweredCount(
  supabase: SupabaseClient,
  userId: string,
): Promise<number> {
  const { data, error } = await supabase
    .from('preference_events')
    .select('id')
    .eq('user_id', userId)
    .eq('event_type', 'outfit_feedback')
    .eq('payload->>source', 'calibration')

  if (error) {
    throw new Error(`Could not read calibration progress: ${error.message}`)
  }

  return Array.isArray(data) ? data.length : 0
}

async function ensureCalibrationOutfitForStep(
  supabase: SupabaseClient,
  userId: string,
  dna: StyleVector,
  items: WardrobeItem[],
  step: number,
  currentItemIds: string[] = [],
  signals: QuizSignals | null = null,
): Promise<CalibrationOutfit | null> {
  const existing = await getStoredCalibrationStep(supabase, userId, step, items, dna)
  if (existing) return existing

  const excludeKeys = await getShownOutfitKeys(supabase, userId)
  const candidates = recommendOutfits(items, dna, { topN: 8, signals })
  const picked = pickDiverseCalibrationCandidate(candidates, excludeKeys, currentItemIds)
  if (!picked) return null

  const reasons = buildReasons(picked, dna)
  const savedOutfitId = await persistCalibrationOutfit(supabase, picked, reasons, step)

  // The RPC is concurrency-safe and may return an outfit created by another
  // request for the same step. Re-read by id so the client receives the
  // persisted outfit, not a losing request's candidate.
  return (
    await getStoredCalibrationOutfitById(supabase, userId, savedOutfitId, items, dna)
  ) ?? {
    ...picked,
    id: savedOutfitId,
    vector: dna,
    reasons,
  }
}

async function fetchRelationshipItems(
  supabase: SupabaseClient,
  userId: string,
  relationshipTable: 'user_wardrobe_items' | 'user_style_seed_items',
): Promise<WardrobeItem[]> {
  const { data: rows, error: itemsError } = await supabase
    .from(relationshipTable)
    .select(
      `
      retired_at,
      wardrobe_items (
        id,
        display_name,
        image_url,
        media_asset_id,
        status,
        category,
        subcategory,
        layer_role,
        style_tags,
        fit,
        formality_score
      )
      `,
    )
    .eq('user_id', userId)

  if (itemsError || !rows) {
    console.error(`outfit action - ${relationshipTable} fetch error:`, itemsError)
    throw new Error('Could not fetch outfit items')
  }

  const normalizedRows = (rows as UserWardrobeJoinRow[])
    .filter((row) => !row.retired_at)
    .map((row) => Array.isArray(row.wardrobe_items) ? row.wardrobe_items[0] : row.wardrobe_items)
    .filter((item): item is WardrobeJoinItem => item != null && item.status === 'confirmed')

  let excludedCount = 0
  const items = await Promise.all(normalizedRows.map(async (item) => {
    const normalized = normalizeWardrobeItem(item)
    if (!normalized.layer_role) excludedCount += 1
    return {
      id: item.id,
      display_name: item.display_name,
      image_url: item.media_asset_id
        ? await signedOwnedPrivateUrl(supabase, item.media_asset_id)
        : item.image_url ?? null,
      layer_role: normalized.layer_role as LayerRole,
      style_tags: (item.style_tags as Partial<StyleVector>) ?? {},
      fit: item.fit ?? null,
      formality_score: item.formality_score ?? null,
    }
  }))
  if (excludedCount > 0) {
    console.warn(`outfit action - excluded ${relationshipTable} items with unmapped layer_role:`, excludedCount)
  }
  return items
}

async function fetchOwnedWardrobeItems(
  supabase: SupabaseClient,
  userId: string,
): Promise<WardrobeItem[]> {
  return fetchRelationshipItems(supabase, userId, 'user_wardrobe_items')
}

async function fetchStyleSeedItems(
  supabase: SupabaseClient,
  userId: string,
): Promise<WardrobeItem[]> {
  return fetchRelationshipItems(supabase, userId, 'user_style_seed_items')
}

async function getUserDnaAndWardrobeInternal(
  supabase: SupabaseClient,
  userId: string,
) {
  const [dnaResult, items, userResult] = await Promise.all([
    supabase
      .from('fashion_dna')
      .select('vector, quiz_signals')
      .eq('user_id', userId)
      .single(),
    fetchOwnedWardrobeItems(supabase, userId),
    supabase.from('users').select('timezone').eq('id', userId).single(),
  ])

  if (dnaResult.error || !dnaResult.data) {
    console.error('outfit action - DNA fetch error:', dnaResult.error)
    throw new Error('Fashion DNA not found')
  }

  return {
    supabase,
    userId,
    dna: dnaResult.data.vector as StyleVector,
    signals: readQuizSignals(dnaResult.data.quiz_signals),
    items,
    timezone: typeof userResult.data?.timezone === 'string' ? userResult.data.timezone : 'UTC',
  }
}

async function getUserDnaAndWardrobe() {
  const { supabase, userId } = await getAuthedUserId()
  return getUserDnaAndWardrobeInternal(supabase, userId)
}

async function getUserDnaAndStyleSeedsInternal(
  supabase: SupabaseClient,
  userId: string,
) {
  const [dnaResult, initialItems] = await Promise.all([
    supabase
      .from('fashion_dna')
      .select('vector, quiz_signals')
      .eq('user_id', userId)
      .single(),
    fetchStyleSeedItems(supabase, userId),
  ])

  if (dnaResult.error || !dnaResult.data) {
    console.error('outfit action - DNA fetch error:', dnaResult.error)
    throw new Error('Fashion DNA not found')
  }

  let items = initialItems
  const dna = dnaResult.data.vector as StyleVector
  const signals = readQuizSignals(dnaResult.data.quiz_signals)
  if (recommendOutfits(items, dna, { topN: 1, signals }).length === 0) {
    // Examples support the style check when owned examples are sparse. They
    // are never copied to onboarding_owned_selections or ownership.
    const roles = ['base_layer', 'bottom', 'one_piece', 'footwear']
    const results = await Promise.all(roles.map((role) => supabase.from('wardrobe_items')
      .select('id').eq('source', 'curated').eq('status', 'confirmed')
      .eq('layer_role', role).limit(3)))
    if (results.some((result) => result.error)) {
      throw new Error('Could not load calibration examples')
    }
    const present = new Set(items.map((item) => item.id))
    const supplementalIds = results.flatMap((result) => result.data ?? [])
      .map((row) => row.id).filter((id) => !present.has(id))
    if (supplementalIds.length) {
      const { error } = await supabase.from('user_style_seed_items').upsert(
        supplementalIds.map((itemId) => ({
          user_id: userId, item_id: itemId, retired_at: null, calibration_only: true,
        })),
        { onConflict: 'user_id,item_id' },
      )
      if (error) throw new Error('Could not prepare calibration examples')
      items = await fetchStyleSeedItems(supabase, userId)
    }
  }

  return {
    supabase,
    userId,
    dna,
    signals,
    items,
  }
}

/**
 * Fetch the calling user's wardrobe items + fashion DNA, run the
 * recommendation engine, and return the top N outfits.
 *
 * Scoped exclusively to user_wardrobe_items; never queries the full catalog.
 */
export async function getRecommendedOutfits(topN = 5): Promise<Outfit[]> {
  const { dna, items, signals } = await getUserDnaAndWardrobe()
  return recommendOutfits(items, dna, { topN, signals })
}

export async function shouldShowOutfitCalibration(): Promise<boolean> {
  const { supabase, userId } = await getAuthedUserId()

  const { data: userRow, error: userError } = await supabase
    .from('users')
    .select('has_completed_calibration')
    .eq('id', userId)
    .single()

  if (userError || userRow?.has_completed_calibration) {
    return false
  }

  const answeredCount = await getCalibrationAnsweredCount(supabase, userId)
  if (answeredCount >= CALIBRATION_TARGET) return true

  return true
}

export async function getCalibrationState(): Promise<CalibrationState> {
  const { supabase, userId } = await getAuthedUserId()

  const { data: userRow, error: userError } = await supabase
    .from('users')
    .select('has_completed_calibration')
    .eq('id', userId)
    .single()

  if (userError) {
    throw new Error('Could not read calibration status')
  }

  const answeredCount = await getCalibrationAnsweredCount(supabase, userId)
  const completed = Boolean(userRow?.has_completed_calibration)

  if (completed) {
    return {
      outfit: null,
      answeredCount: Math.min(answeredCount, CALIBRATION_TARGET),
      target: CALIBRATION_TARGET,
      completed: true,
    }
  }

  if (answeredCount >= CALIBRATION_TARGET) {
    return { outfit: null, answeredCount, target: CALIBRATION_TARGET, completed: false }
  }

  const { dna, items, signals } = await getUserDnaAndStyleSeedsInternal(supabase, userId)
  const step = answeredCount + 1
  const outfit = await ensureCalibrationOutfitForStep(
    supabase,
    userId,
    dna,
    items,
    step,
    [],
    signals,
  )

  return {
    outfit,
    answeredCount,
    target: CALIBRATION_TARGET,
    completed: false,
  }
}

/**
 * Backward-compatible wrapper for callers that still expect an array.
 * C6 persists/returns at most the single current calibration step.
 */
export async function getCalibrationOutfits(): Promise<CalibrationOutfit[]> {
  const state = await getCalibrationState()
  return state.outfit ? [state.outfit] : []
}

export async function getDailyOutfit(): Promise<DailyOutfit | null> {
  const t0 = performance.now()
  const { supabase, userId, dna, items, timezone, signals } = await getUserDnaAndWardrobe()
  const tData = performance.now() - t0

  const scheduledFor = localCalendarDate(timezone)
  const legacyDailyEnabled = !qaModeEnabled() && process.env.ENABLE_AI_DAILY_OUTFITS === 'true'

  if (pilotFeatureEnabled('ENABLE_METERED_DAILY_AI')) {
    const candidates = recommendOutfits(items, dna, { topN: 10, signals })
    const fallback = candidates[0]
    if (!fallback) return null
    const reasons = buildReasons(fallback, dna)
    const decision = await generateMeteredDaily(userId, scheduledFor, dna, signals, items, {
      item_ids: fallback.items.map(i => i.id), reasoning: reasons, styling_tip: null,
    }).catch(() => {
      console.warn('[outfit] metered daily unavailable; using engine')
      return null
    })
    if (!decision?.value) {
      const id = await persistOutfit(supabase, fallback, 'engine', reasons, null, {
        fallback_reason: 'metered_daily_unavailable',
      })
      return { ...fallback, id, vector: dna, reasons }
    }
    const pool = new Map(items.map(i => [i.id,i]))
    const selected = decision.value.item_ids.map(id => pool.get(id)!)
    const outfit = { items: selected, score: scoreOutfit(selected,dna,signals) }
    return { ...outfit,id:decision.outfitId,vector:dna,reasons:decision.value.reasoning,provenance:decision.provenance }
  }

  if (legacyDailyEnabled) {
    const { data: selection } = await supabase.from('onboarding_owned_selections')
      .select('committed_at, version').eq('user_id', userId).maybeSingle()
    const storedOutfit = await getStoredDailyOutfit(
      supabase, userId, items, dna, scheduledFor,
      selection?.committed_at ?? null,
      selection?.committed_at ? selection.version : null,
    )
    if (storedOutfit) {
      if (process.env.NODE_ENV !== 'production' || process.env.DEBUG_PERF === 'true') {
        console.log(`[outfit] total=${Math.round(performance.now() - t0)}ms data=${Math.round(tData)}ms hit=stored_daily`)
      }
      return storedOutfit
    }
  }

  const excludeKeys = await getShownOutfitKeys(supabase, userId)

  const tEngine0 = performance.now()
  const candidates = recommendOutfits(items, dna, { topN: 10, signals })
  const tEngine = performance.now() - tEngine0

  const outfit =
    candidates.find((candidate) => !excludeKeys.has(outfitKey(candidate.items))) ??
    candidates[0]
  if (!outfit) {
    return null
  }

  let queuedJobId: string | null = null
  if (legacyDailyEnabled) {
    const { data: jobId, error: queueError } = await supabase.rpc('enqueue_daily_outfit_job')
    if (!queueError && typeof jobId === 'string') queuedJobId = jobId
    else console.warn('[outfit] daily AI enqueue failed; using engine')
  }

  const tInsert0 = performance.now()
  const reasons = buildReasons(outfit, dna)
  const savedOutfitId = await persistOutfit(supabase, outfit, 'engine', reasons, null,
    queuedJobId ? { ai_job_id: queuedJobId, fallback_reason: 'ai_queued' } : {})
  const tInsert = performance.now() - tInsert0

  if (process.env.NODE_ENV !== 'production' || process.env.DEBUG_PERF === 'true') {
    console.log(
      `[outfit] total=${Math.round(performance.now() - t0)}ms data=${Math.round(tData)}ms engine=${tEngine.toFixed(2)}ms persistence=${Math.round(tInsert)}ms candidates=${candidates.length}`,
    )
  }

  return {
    ...outfit,
    id: savedOutfitId,
    vector: dna,
    reasons,
  }
}

export async function submitOutfitFeedback(
  outfitId: string,
  liked: boolean,
  idempotencyKey: string,
): Promise<{ vector: StyleVector; changedTags: string[] }> {
  return applyDailyOutfitFeedback(outfitId, liked, idempotencyKey)
}

export async function submitCalibrationFeedback(
  outfitId: string,
  liked: boolean,
  idempotencyKey: string,
): Promise<CalibrationFeedbackResult> {
  const { supabase, userId } = await getAuthedUserId()
  if (!idempotencyKey || idempotencyKey.length > 200) throw new Error('Invalid idempotency key')

  const { data, error } = await supabase.rpc('submit_calibration_feedback', {
    p_outfit_id: outfitId,
    p_liked: liked,
    p_idempotency_key: idempotencyKey,
  })
  const result = Array.isArray(data) ? data[0] : data

  if (
    error ||
    !result ||
    !Array.isArray(result.changed_tags) ||
    !result.vector ||
    typeof result.answered_count !== 'number' ||
    typeof result.completed !== 'boolean'
  ) {
    throw new Error(`Failed to save calibration feedback: ${error?.message ?? 'Invalid result'}`)
  }

  const nextVector = result.vector as StyleVector
  const changedTags = result.changed_tags as string[]
  const answeredCount = result.answered_count as number
  const completed = result.completed as boolean

  if (answeredCount < 1 || answeredCount > CALIBRATION_TARGET) {
    throw new Error('Failed to save calibration feedback: Invalid progress')
  }

  if (completed) {
    return { vector: nextVector, changedTags, answeredCount, completed: true }
  }

  const { data: outfitRow, error: outfitError } = await supabase
    .from('outfits')
    .select('item_ids, outfit_items(wardrobe_item_id)')
    .eq('id', outfitId)
    .eq('user_id', userId)
    .eq('source', 'calibration')
    .single()

  const relationalItemIds = Array.isArray(outfitRow?.outfit_items)
    ? outfitRow.outfit_items.map((item: { wardrobe_item_id: string }) => item.wardrobe_item_id)
    : null
  const itemIds = relationalItemIds?.length
    ? relationalItemIds
    : outfitRow?.item_ids as string[] | null

  if (outfitError || !outfitRow || !Array.isArray(itemIds)) {
    throw new Error('Outfit not found')
  }

  const wardrobeItems = await fetchStyleSeedItems(supabase, userId)
  const { data: quizRow } = await supabase.from('fashion_dna').select('quiz_signals').eq('user_id', userId).single()
  const nextStep = answeredCount + 1
  const nextOutfit = await ensureCalibrationOutfitForStep(
    supabase,
    userId,
    nextVector,
    wardrobeItems,
    nextStep,
    itemIds,
    readQuizSignals(quizRow?.quiz_signals),
  )

  return {
    vector: nextVector,
    changedTags,
    answeredCount,
    completed: false,
    ...(nextOutfit ? { nextOutfit } : {}),
  }
}

export async function skipOutfitCalibration(): Promise<{ success: boolean }> {
  await getAuthedUserId()
  // Exiting leaves ownership pending and calibration incomplete.
  return { success: true }
}

async function applyDailyOutfitFeedback(
  outfitId: string,
  liked: boolean,
  idempotencyKey: string,
): Promise<{ vector: StyleVector; changedTags: string[] }> {
  const { supabase } = await getAuthedUserId()
  if (!idempotencyKey || idempotencyKey.length > 200) throw new Error('Invalid idempotency key')

  const { data, error } = await supabase.rpc('submit_outfit_feedback', {
    p_outfit_id: outfitId,
    p_liked: liked,
    p_feedback_source: 'daily',
    p_idempotency_key: idempotencyKey,
  })
  const result = Array.isArray(data) ? data[0] : data

  if (error || !result || !Array.isArray(result.changed_tags) || !result.vector) {
    throw new Error(`Failed to save feedback: ${error?.message ?? 'Invalid result'}`)
  }

  return {
    vector: result.vector as StyleVector,
    changedTags: result.changed_tags as string[],
  }
}
