/** Pure policy. No server-only import, secrets, network, or module-time env reads. */
export type Environment = Readonly<Record<string, string | undefined>>
export const STAGING_URL = 'https://xaxwzncbvmxicbnvjfad.supabase.co'
export const PRODUCTION_URL = 'https://wwmumdmpruqwralxniwk.supabase.co'
export const PILOT_BRANCH = 'fix/phase6-p0-reliability-cloud'

export function isHosted(env: Environment, url = env.NEXT_PUBLIC_SUPABASE_URL): boolean {
  return env.VERCEL === '1' || env.VERCEL_ENV !== undefined || env.VERCEL_TARGET_ENV !== undefined ||
    env.VERCEL_GIT_COMMIT_REF !== undefined || env.VERCEL_URL !== undefined ||
    // A production-mode beta build must fail closed if Vercel omits system metadata.
    (env.NODE_ENV === 'production' && (
      url === STAGING_URL || url === PRODUCTION_URL ||
      (Boolean(env.APP_ORIGIN) && !isLoopback(env.APP_ORIGIN))
    ))
}

/** Exact comparison intentionally rejects trailing paths, ports and lookalike hosts. */
export function assertDatabaseIsolation(env: Environment, { url } = { url: env.NEXT_PUBLIC_SUPABASE_URL }): void {
  if (!isHosted(env, url)) return // preserve existing local and credential-free CI workflows
  if (env.VERCEL_ENV === 'production' && url === PRODUCTION_URL) return
  if (env.VERCEL_ENV === 'preview' && url === STAGING_URL) return
  if (env.VERCEL_ENV === 'development' && (url === STAGING_URL || isLoopback(url))) return
  throw new Error('Hosted database configuration rejected')
}

function isLoopback(value: string | undefined): boolean {
  try {
    const u = new URL(value ?? '')
    return (u.protocol === 'http:' || u.protocol === 'https:') &&
      ['localhost', '127.0.0.1', '[::1]'].includes(u.hostname) &&
      !u.username && !u.password && u.pathname === '/' && !u.search && !u.hash
  } catch { return false }
}

function jwtClaims(key: string): { role?: unknown; ref?: unknown } | null {
  try {
    const parts = key.split('.')
    if (parts.length !== 3) return null
    const value = JSON.parse(atob(parts[1].replace(/-/g, '+').replace(/_/g, '/')))
    return value && typeof value === 'object' && !Array.isArray(value) ? value : null
  } catch { return null }
}

/** JWT claims are a configuration sanity check, NOT signature verification. */
function assertKeyProject(url: string, claims: { ref?: unknown }): void {
  const expected = url === STAGING_URL ? 'xaxwzncbvmxicbnvjfad' :
    url === PRODUCTION_URL ? 'wwmumdmpruqwralxniwk' : null
  if (expected && claims.ref !== expected) throw new Error('Database credential project mismatch')
}

export function assertPublicConfig(url: string | undefined, key: string | undefined): void {
  if (!url || !key || key.startsWith('sb_secret_')) throw new Error('Public database configuration rejected')
  try {
    const u = new URL(url)
    if ((u.protocol !== 'https:' && !isLoopback(url)) || u.username || u.password || u.pathname !== '/' || u.search || u.hash) {
      throw new Error('Invalid URL')
    }
  } catch { throw new Error('Public database URL rejected') }
  if (key.startsWith('eyJ')) {
    const claims = jwtClaims(key)
    if (!claims || claims.role !== 'anon') throw new Error('Public database credential rejected')
    assertKeyProject(url, claims)
  }
}

export function assertHostedPublicConfig(
  env: Environment,
  { url, key } = { url: env.NEXT_PUBLIC_SUPABASE_URL, key: env.NEXT_PUBLIC_SUPABASE_ANON_KEY },
): void {
  assertDatabaseIsolation(env, { url })
  if (!isHosted(env, url)) return
  assertPublicConfig(url, key)
  if (!isLoopback(url) && !key!.startsWith('sb_publishable_') && !key!.startsWith('eyJ')) {
    throw new Error('Hosted public credential format rejected')
  }
}

export function assertPrivilegedConfig(
  env: Environment,
  key: string | undefined,
  { url } = { url: env.NEXT_PUBLIC_SUPABASE_URL },
): void {
  assertDatabaseIsolation(env, { url })
  if (!url || !key || key.startsWith('sb_publishable_')) {
    throw new Error('Privileged database configuration rejected')
  }
  if (key.startsWith('eyJ')) {
    const claims = jwtClaims(key)
    if (!claims || claims.role !== 'service_role') throw new Error('Privileged database credential rejected')
    assertKeyProject(url, claims)
  } else if (isHosted(env, url) && !isLoopback(url) && !key.startsWith('sb_secret_')) {
    throw new Error('Hosted privileged credential format rejected')
  }
}

export const PILOT_FEATURES = [
  'ENABLE_METERED_STYLIST_AI', 'ENABLE_METERED_SHOPPER_AI', 'ENABLE_METERED_DAILY_AI',
  'ENABLE_WARDROBE_INTELLIGENCE', 'ENABLE_STYLE_TRANSFORMATION', 'ENABLE_DAILY_FIND', 'ENABLE_DAILY_FIND_FEEDBACK', 'ENABLE_DAILY_FIND_GEMINI',
] as const
export type PilotFeature = typeof PILOT_FEATURES[number]
export function isAuthorizedPilot(env: Environment): boolean {
  return env.VERCEL_ENV === 'preview' && env.VERCEL_GIT_COMMIT_REF === PILOT_BRANCH &&
    env.NEXT_PUBLIC_SUPABASE_URL === STAGING_URL
}
export const QA_PROJECT_ID = 'prj_AtSkskIHzE7isnziVxwT9Bsqrs5v'
export const REQUIRE_QA_HEADER = 'x-stylegraph-require-qa'

export function isQaMode(env: Environment, url = env.NEXT_PUBLIC_SUPABASE_URL): boolean {
  return env.STYLEGRAPH_QA_MODE === 'true' && env.VERCEL_PROJECT_ID === QA_PROJECT_ID &&
    (env.VERCEL_TARGET_ENV === undefined || env.VERCEL_TARGET_ENV === 'preview') &&
    url === STAGING_URL && isAuthorizedPilot(env)
}

export function pilotFeatureEnabled(flag: PilotFeature, env: Environment): boolean {
  return !isQaMode(env) && isAuthorizedPilot(env) && env[flag] === 'true'
}
