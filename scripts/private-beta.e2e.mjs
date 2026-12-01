import { randomUUID } from 'node:crypto'
import { test } from 'node:test'
import { createServerClient } from '@supabase/ssr'

const preview = 'https://autofashion-mvp-git-fix-phase6-p0-re-1a0a4f-kopa90210s-projects.vercel.app'
const staging = 'https://xaxwzncbvmxicbnvjfad.supabase.co'

function check(condition, message) {
  if (!condition) throw new Error(message)
}

function config(env) {
  check(env.BETA_E2E_AUTHORIZED === '1', 'This suite requires an authorized two-account run in staging.')
  check(env.BETA_E2E_APP_URL === preview && env.BETA_E2E_SUPABASE_URL === staging,
    'Use the official private-beta Preview and staging database origins.')
  const key = env.BETA_E2E_SUPABASE_PUBLIC_KEY
  let claims
  if (key?.startsWith('eyJ')) {
    try { claims = JSON.parse(Buffer.from(key.split('.')[1], 'base64url').toString('utf8')) } catch { /* invalid JWT */ }
  }
  check(/^sb_publishable_[A-Za-z0-9_-]+$/.test(key ?? '') ||
    (claims?.role === 'anon' && claims.ref === 'xaxwzncbvmxicbnvjfad'), 'A staging public key is required.')
  check(env.BETA_E2E_VERCEL_BYPASS, 'An approved automation bypass for this protected Preview is required.')

  const accounts = ['A', 'B'].map(label => {
    const settings = Object.fromEntries(['EMAIL', 'PASSWORD', 'ITEM_ID', 'PHOTO_ID', 'MARKER'].map(name =>
      [name, env['BETA_E2E_' + label + '_' + name]],
    ))
    check(settings.EMAIL && settings.PASSWORD, 'Credentials for both pre-created QA accounts are required.')
    for (const name of ['ITEM_ID', 'PHOTO_ID']) {
      check(/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(settings[name] ?? ''), 'Fixture IDs must be UUIDs.')
    }
    check(/^[a-z0-9][a-z0-9 -]{7,54}$/i.test(settings.MARKER ?? ''), 'Fixture markers must be plain ASCII garment names.')
    return { label, ...settings }
  })
  for (const field of ['EMAIL', 'MARKER', 'ITEM_ID', 'PHOTO_ID']) {
    const [a, b] = accounts.map(account => account[field].toLowerCase())
    check(a !== b && (field !== 'MARKER' || (!a.includes(b) && !b.includes(a))), 'The two account fixtures must be distinct.')
  }
  return { key, bypass: env.BETA_E2E_VERCEL_BYPASS, accounts }
}

const settings = config(process.env)

async function login(account) {
  const jar = new Map()
  const db = createServerClient(staging, settings.key, {
    cookies: {
      getAll: () => [...jar].map(([name, value]) => ({ name, value })),
      setAll: updates => {
        for (const { name, value, options } of updates) {
          if (options.maxAge === 0) jar.delete(name)
          else jar.set(name, value)
        }
      },
    },
    global: {
      fetch: (input, init) => fetch(input, { ...init, redirect: 'error', signal: AbortSignal.timeout(15000) }),
    },
  })
  const { data, error } = await db.auth.signInWithPassword({ email: account.EMAIL, password: account.PASSWORD })
  check(!error && data.user?.id && jar.size, 'Could not establish account ' + account.label + ' session.')
  return { account, db, userId: data.user.id, cookie: [...jar].map(([name, value]) => name + '=' + value).join('; ') }
}

function request(path, { cookie, method = 'GET', body } = {}) {
  const headers = new Headers({ 'x-vercel-protection-bypass': settings.bypass })
  headers.set('x-stylegraph-require-qa', 'true')
  if (cookie) headers.set('cookie', cookie)
  if (body) {
    headers.set('content-type', 'application/json')
    headers.set('idempotency-key', randomUUID())
    headers.set('origin', preview)
  }
  return fetch(preview + path, {
    method, headers, body: body && JSON.stringify(body), redirect: 'manual', signal: AbortSignal.timeout(30000),
  })
}

async function ownPage(path, current, other, heading) {
  const response = await request(path, current)
  check(response.ok && response.headers.get('content-type')?.includes('text/html'), path + ' did not return an authenticated page.')
  const html = await response.text()
  check(html.includes(heading) && html.includes(current.account.MARKER) && !html.includes(other.account.MARKER),
    path + ' did not render the expected private fixture boundary for account ' + current.account.label + '.')
}

async function hiddenPage(path, current, other) {
  const response = await request(path, current)
  const html = await response.text()
  const streamedNotFound = response.ok && html.includes('This page could not be found')
  check((response.status === 404 || streamedNotFound) && !html.includes(other.account.MARKER),
    'Foreign wardrobe or extraction pages must resolve to not found.')
}

function shopperBody(view, collection) {
  return { view, collection, budget: 1000, question: 'What can I wear from my wardrobe?' }
}

test('private beta through two isolated accounts', async t => {
  const profile = await request('/api/stylist', { method: 'HEAD' })
  check(profile.status === 204 && profile.headers.get('x-stylegraph-qa-mode') === 'true',
    'The deployed Preview has not confirmed the staging QA profile. No account was used.')
  const [a, b] = await Promise.all(settings.accounts.map(login))
  check(a.userId !== b.userId, 'The credentials resolved to the same account.')
  const accounts = [[a, b, 'masculine'], [b, a, 'feminine']]

  await t.test('Digital Wardrobe and extraction review enforce account ownership', async () => {
    for (const [current, other] of accounts) {
      await ownPage('/wardrobe', current, other, 'Your wardrobe')
      const photoPath = '/wardrobe/add/review/' + current.account.PHOTO_ID
      const response = await request(photoPath, current)
      check(response.ok && (await response.text()).includes('aria-label="Pieces reviewed"'),
        'Owner extraction review did not render a reviewable draft.')
      const { data: ownPhoto, error: ownError } = await current.db.from('source_photos')
        .select('id,status,media_asset_id').eq('id', current.account.PHOTO_ID).single()
      check(!ownError && ownPhoto?.status === 'done' && ownPhoto.media_asset_id, 'Expected a completed private extraction fixture.')
      const { data: asset, error: assetError } = await current.db.from('media_assets')
        .select('bucket_id,object_path').eq('id', ownPhoto.media_asset_id).single()
      check(!assetError && asset?.bucket_id === 'private-wardrobe-media' && asset.object_path.startsWith(current.userId + '/'),
        'Expected the source image in the owner?s private storage path.')
      const ownerSignature = await current.db.storage.from(asset.bucket_id).createSignedUrl(asset.object_path, 60)
      const foreignSignature = await other.db.storage.from(asset.bucket_id).createSignedUrl(asset.object_path, 60)
      check(!ownerSignature.error && ownerSignature.data?.signedUrl && foreignSignature.error && !foreignSignature.data,
        'Private media signing did not enforce the expected account boundary.')
      const { data: foreignPhoto, error: foreignError } = await current.db.from('source_photos')
        .select('id').eq('id', other.account.PHOTO_ID).maybeSingle()
      check(!foreignError && foreignPhoto === null, 'A foreign source photo was visible.')
      await ownPage('/wardrobe/' + current.account.ITEM_ID, current, other, current.account.MARKER)
      await hiddenPage('/wardrobe/' + other.account.ITEM_ID, current, other)
      await hiddenPage('/wardrobe/add/review/' + other.account.PHOTO_ID, current, other)
    }
  })

  await t.test('Daily Outfit renders an owned look for each account', async () => {
    for (const [current, other] of accounts) {
      await ownPage('/outfits', current, other, 'Today')
    }
  })

  await t.test('Personal Shopper rejects anonymous calls and returns isolated deterministic looks', async () => {
    const anonymous = await request('/api/stylist', { method: 'POST', body: shopperBody('ask', 'masculine') })
    check(anonymous.status === 401, 'Anonymous shopper request was not denied by the app.')

    for (const [current, other, collection] of accounts) {
      const search = await request('/search', current)
      check(search.ok && (await search.text()).includes('The Style Edit.'), 'The enabled shopper page did not load.')
      for (const view of ['ask', 'daily']) {
        const response = await request('/api/stylist', { ...current, method: 'POST', body: shopperBody(view, collection) })
        check(response.ok && response.headers.get('cache-control')?.includes('no-store'), 'Shopper response failed or was cacheable.')
        const result = await response.json()
        check(!('provenance' in result) && !('source' in result) && result.status === 'restyle' && !result.suggestion && !result.discovery &&
          Array.isArray(result.looks), 'Expected a provider-disabled owned look.')
        const pieces = result.looks.flatMap(look => look.pieces)
        check(pieces.some(piece => piece.name === current.account.MARKER) &&
          pieces.every(piece => piece.owned === true && piece.name !== other.account.MARKER), 'Shopper returned incorrect wardrobe fixtures.')
      }
      const shopping = await request('/api/stylist', {
        ...current, method: 'POST',
        body: { ...shopperBody('ask', collection), question: 'Buy trousers under 1000 EGP' },
      })
      check(shopping.ok, 'The explicit shopping request failed in staging QA.')
      const result = await shopping.json()
      check(!('provenance' in result) && !('source' in result) && result.status === 'no-match' && !result.suggestion && !result.discovery,
        'Explicit shopping must not return a catalog product or live discovery in staging QA.')
    }
  })
})
