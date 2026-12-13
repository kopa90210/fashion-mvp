import { describe, expect, it } from 'vitest'
import { assertDatabaseIsolation, assertHostedPublicConfig, assertPublicConfig, assertPrivilegedConfig, isQaMode, QA_PROJECT_ID, pilotFeatureEnabled, PILOT_FEATURES, PILOT_BRANCH, PRODUCTION_URL, STAGING_URL } from './environment'
const preview = { VERCEL: '1', VERCEL_ENV: 'preview', VERCEL_GIT_COMMIT_REF: PILOT_BRANCH, NEXT_PUBLIC_SUPABASE_URL: STAGING_URL }
const production = { VERCEL: '1', VERCEL_ENV: 'production', NEXT_PUBLIC_SUPABASE_URL: PRODUCTION_URL }
const jwt = (role: string, ref: string) => `eyJhbGciOiJub25lIn0.${btoa(JSON.stringify({role, ref})).replace(/=/g, '')}.fixture`
describe('R0-01C database isolation', () => {
  it.each([preview, production, {VERCEL_ENV:'development',NEXT_PUBLIC_SUPABASE_URL:'http://localhost:54321'}, {CI:'true',NEXT_PUBLIC_SUPABASE_URL:'https://ci-placeholder.supabase.co'}, {}])('allows intended target %j', env => expect(() => assertDatabaseIsolation(env)).not.toThrow())
  it.each([{...preview,NEXT_PUBLIC_SUPABASE_URL:PRODUCTION_URL},{...production,NEXT_PUBLIC_SUPABASE_URL:STAGING_URL},{...preview,NEXT_PUBLIC_SUPABASE_URL:undefined},{...preview,NEXT_PUBLIC_SUPABASE_URL:STAGING_URL+'.evil.test'},{...preview,NEXT_PUBLIC_SUPABASE_URL:STAGING_URL+'/rest/v1'},{VERCEL:'1'},{VERCEL_URL:'example.vercel.app'},{...preview,VERCEL_ENV:'unknown'},{VERCEL_ENV:'development',NEXT_PUBLIC_SUPABASE_URL:PRODUCTION_URL}])('rejects mismatched hosted target %j', env => expect(() => assertDatabaseIsolation(env)).toThrow())
  it('preserves CI placeholder without weakening hosted enforcement', () => {expect(() => assertHostedPublicConfig({CI:'true'})).not.toThrow();expect(() => assertHostedPublicConfig({...preview,CI:'true'})).toThrow()})
  it('rejects a bound public URL that differs from the permitted runtime target', () => {
    const env = {...preview, NEXT_PUBLIC_SUPABASE_ANON_KEY:'sb_publishable_fixture'}
    expect(() => assertHostedPublicConfig(env, {url:PRODUCTION_URL, key:env.NEXT_PUBLIC_SUPABASE_ANON_KEY}))
      .toThrow('Hosted database configuration rejected')
  })
  it('rejects a bound public secret even when the runtime key is public', () => {
    const env = {...preview, NEXT_PUBLIC_SUPABASE_ANON_KEY:'sb_publishable_fixture'}
    expect(() => assertHostedPublicConfig(env, {url:STAGING_URL, key:'sb_secret_fixture'}))
      .toThrow('Public database configuration rejected')
  })
  it('rejects a bound privileged URL that differs from the permitted runtime target', () => {
    expect(() => assertPrivilegedConfig(preview, 'sb_secret_fixture', { url: PRODUCTION_URL }))
      .toThrow('Hosted database configuration rejected')
  })
  it.each([STAGING_URL, PRODUCTION_URL])('requires hosted metadata for a known database in a production-mode build', url => {
    expect(() => assertHostedPublicConfig({
      NODE_ENV: 'production', NEXT_PUBLIC_SUPABASE_URL: url, NEXT_PUBLIC_SUPABASE_ANON_KEY: 'sb_publishable_fixture',
    })).toThrow('Hosted database configuration rejected')
  })
  it('rejects a hosted signup origin even if the database and metadata are missing', () => {
    expect(() => assertHostedPublicConfig({ NODE_ENV: 'production', APP_ORIGIN: 'https://preview.example' }))
      .toThrow('Hosted database configuration rejected')
  })
  it('rejects a hosted target marker without the deployment environment', () => {
    expect(() => assertHostedPublicConfig({ VERCEL_TARGET_ENV: 'preview', NEXT_PUBLIC_SUPABASE_URL: STAGING_URL }))
      .toThrow('Hosted database configuration rejected')
  })
  it('checks the bound database when runtime metadata and the runtime URL are missing', () => {
    expect(() => assertPrivilegedConfig({ NODE_ENV: 'production' }, 'sb_secret_fixture', { url: STAGING_URL }))
      .toThrow('Hosted database configuration rejected')
  })
  it('preserves local development and the credential-free production-mode CI build', () => {
    expect(() => assertHostedPublicConfig({ NODE_ENV: 'development', NEXT_PUBLIC_SUPABASE_URL: STAGING_URL })).not.toThrow()
    expect(() => assertHostedPublicConfig({
      NODE_ENV: 'production', APP_ORIGIN: 'http://localhost:3000', NEXT_PUBLIC_SUPABASE_URL: 'https://ci-placeholder.supabase.co',
    })).not.toThrow()
  })
  it('checks public key role and project', () => {expect(() => assertPublicConfig(STAGING_URL,jwt('anon','xaxwzncbvmxicbnvjfad'))).not.toThrow();expect(() => assertPublicConfig(STAGING_URL,jwt('anon','wwmumdmpruqwralxniwk'))).toThrow();expect(() => assertPublicConfig(STAGING_URL,jwt('service_role','xaxwzncbvmxicbnvjfad'))).toThrow();expect(() => assertPublicConfig(STAGING_URL,'sb_secret_fixture')).toThrow()})
  it('checks hosted privileged key type', () => {expect(() => assertPrivilegedConfig(preview,'sb_secret_fixture')).not.toThrow();expect(() => assertPrivilegedConfig(preview,'sb_publishable_fixture')).toThrow();expect(() => assertPrivilegedConfig(preview,jwt('anon','xaxwzncbvmxicbnvjfad'))).toThrow();expect(() => assertPrivilegedConfig(preview,jwt('service_role','wwmumdmpruqwralxniwk'))).toThrow()})
})
describe('R0-01C feature authorization', () => {
  it.each(PILOT_FEATURES)('authorizes only exact pilot: %s', flag => {
    const on = {...preview,[flag]:'true'}
    expect(pilotFeatureEnabled(flag,on)).toBe(true)
    expect(pilotFeatureEnabled(flag,{...on,VERCEL_GIT_COMMIT_REF:'other'})).toBe(false)
    expect(pilotFeatureEnabled(flag,{...on,NEXT_PUBLIC_SUPABASE_URL:PRODUCTION_URL})).toBe(false)
    expect(pilotFeatureEnabled(flag,{...production,[flag]:'true'})).toBe(false)
    expect(pilotFeatureEnabled(flag,{...on,[flag]:'false'})).toBe(false)
    expect(pilotFeatureEnabled(flag,preview)).toBe(false)
  })
  it('keeps analysis and transformation independent', () => {
    expect(pilotFeatureEnabled('ENABLE_WARDROBE_INTELLIGENCE',{...preview,ENABLE_WARDROBE_INTELLIGENCE:'true'})).toBe(true)
    expect(pilotFeatureEnabled('ENABLE_STYLE_TRANSFORMATION',{...preview,ENABLE_WARDROBE_INTELLIGENCE:'true'})).toBe(false)
  })
})

describe('staging-only QA mode', () => {
  const qa = { ...preview, STYLEGRAPH_QA_MODE: 'true', VERCEL_PROJECT_ID: QA_PROJECT_ID, VERCEL_TARGET_ENV: 'preview' }

  it('disables all metered pilot features on the official staging preview', () => {
    expect(isQaMode(qa)).toBe(true)
    for (const flag of PILOT_FEATURES) {
      expect(pilotFeatureEnabled(flag, { ...qa, [flag]: 'true' })).toBe(false)
      expect(pilotFeatureEnabled(flag, { ...qa, STYLEGRAPH_QA_MODE: 'false', [flag]: 'true' })).toBe(true)
    }
  })

  it.each([
    { VERCEL_ENV: 'production' },
    { VERCEL_ENV: 'development' },
    { VERCEL_TARGET_ENV: 'production' },
    { VERCEL_GIT_COMMIT_REF: 'other' },
    { NEXT_PUBLIC_SUPABASE_URL: PRODUCTION_URL },
    { VERCEL_PROJECT_ID: 'other-project' },
    { VERCEL_PROJECT_ID: undefined },
    { STYLEGRAPH_QA_MODE: 'TRUE' },
  ])('does not activate in an unauthorized environment: %j', overrides => {
    expect(isQaMode({ ...qa, ...overrides })).toBe(false)
  })

  it('requires the bound database to match staging too', () => {
    expect(isQaMode(qa, PRODUCTION_URL)).toBe(false)
  })
})
