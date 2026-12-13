import { afterEach, describe, expect, it, vi } from 'vitest'
import { STAGING_URL, PRODUCTION_URL, PILOT_BRANCH } from './environment'
const mocks = vi.hoisted(() => ({browser:vi.fn(),server:vi.fn(),cookies:vi.fn(),privileged:vi.fn()}))
vi.mock('server-only',()=>({}))
vi.mock('@supabase/ssr',()=>({createBrowserClient:mocks.browser,createServerClient:mocks.server}))
vi.mock('next/headers',()=>({cookies:mocks.cookies}))
vi.mock('@supabase/supabase-js',()=>({createClient:mocks.privileged}))
import {createClient as browserClient} from '@/src/lib/supabase/client'
import {createClient as serverClient} from '@/src/lib/supabase/server'
import {reserveStylistQuota} from '@/src/lib/stylist/quota'
import {beginDecision} from '@/src/lib/ai/ledger'
function preview(url=STAGING_URL){
  vi.stubEnv('VERCEL','1');vi.stubEnv('VERCEL_ENV','preview');vi.stubEnv('VERCEL_GIT_COMMIT_REF',PILOT_BRANCH)
  vi.stubEnv('NEXT_PUBLIC_SUPABASE_URL',url);vi.stubEnv('NEXT_PUBLIC_SUPABASE_ANON_KEY','sb_publishable_fixture');vi.stubEnv('SUPABASE_SECRET_KEY','sb_secret_fixture')
}
afterEach(()=>{vi.unstubAllEnvs();vi.resetAllMocks()})
describe('environment enforcement before client construction',()=>{
  it('rejects preview to production before reading cookies or creating the server client',async()=>{
    preview(PRODUCTION_URL);await expect(serverClient()).rejects.toThrow('Hosted database configuration rejected');expect(mocks.cookies).not.toHaveBeenCalled();expect(mocks.server).not.toHaveBeenCalled()
  })
  it('allows a correctly configured hosted authenticated client',async()=>{
    preview();mocks.cookies.mockResolvedValue({getAll:()=>[]});mocks.server.mockReturnValue({fixture:true});await expect(serverClient()).resolves.toEqual({fixture:true});expect(mocks.server).toHaveBeenCalledOnce()
  })
  it('refuses a browser service secret before construction',()=>{
    preview();vi.stubEnv('NEXT_PUBLIC_SUPABASE_ANON_KEY','sb_secret_fixture');expect(()=>browserClient()).toThrow();expect(mocks.browser).not.toHaveBeenCalled()
  })
  it('refuses a privileged preview client pointed to production',async()=>{
    preview(PRODUCTION_URL);await expect(reserveStylistQuota('user','api_hourly')).rejects.toThrow('Hosted database configuration rejected');await expect(beginDecision({userId:'user',requestId:'req',component:'daily_outfit'},'fingerprint')).rejects.toThrow('Hosted database configuration rejected');expect(mocks.privileged).not.toHaveBeenCalled()
  })
  it('refuses a public key in a privileged client',async()=>{
    preview();vi.stubEnv('SUPABASE_SECRET_KEY','sb_publishable_fixture');await expect(reserveStylistQuota('user','api_hourly')).rejects.toThrow();expect(mocks.privileged).not.toHaveBeenCalled()
  })
})
