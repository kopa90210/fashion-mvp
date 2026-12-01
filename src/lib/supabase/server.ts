import { createServerClient } from '@supabase/ssr'
import { cookies } from 'next/headers'
import { assertHostedPublicConfig, assertPublicConfig } from '@/src/lib/config/environment'

export async function createClient() {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL
  const key = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY
  // Next.js inlines public values at build time. Validate the values passed to the SDK.
  assertHostedPublicConfig(process.env, { url, key })
  assertPublicConfig(url, key)
  const cookieStore = await cookies()

  return createServerClient(
    url!,
    key!,
    {
      cookies: {
        getAll() {
          return cookieStore.getAll()
        },
        setAll(cookiesToSet) {
          try {
            cookiesToSet.forEach(({ name, value, options }) =>
              cookieStore.set(name, value, options)
            )
          } catch {
            // The `setAll` method was called from a Server Component.
            // This can be ignored if you have middleware refreshing
            // user sessions.
          }
        },
      },
    }
  )
}
