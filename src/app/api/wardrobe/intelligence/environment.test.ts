import { afterEach, describe, expect, it, vi } from 'vitest'
import { STAGING_URL, PRODUCTION_URL, PILOT_BRANCH } from '@/src/lib/config/environment'
const calls=vi.hoisted(()=>({client:vi.fn(),quota:vi.fn(),wardrobe:vi.fn(),metered:vi.fn()}))
vi.mock('server-only',()=>({}))
vi.mock('@/src/lib/supabase/server',()=>({createClient:calls.client}))
vi.mock('@/src/lib/stylist/quota',()=>({reserveStylistQuota:calls.quota}))
vi.mock('@/src/lib/stylist/wardrobe',()=>({loadStylistWardrobe:calls.wardrobe}))
vi.mock('@/src/lib/stylist/metered-wardrobe',()=>({meteredWardrobe:calls.metered}))
import { POST } from './route'
function env(kind:string,branch:string,url:string,analysis:string,transformation:string){
  vi.stubEnv('VERCEL_ENV',kind);vi.stubEnv('VERCEL_GIT_COMMIT_REF',branch);vi.stubEnv('NEXT_PUBLIC_SUPABASE_URL',url);vi.stubEnv('ENABLE_WARDROBE_INTELLIGENCE',analysis);vi.stubEnv('ENABLE_STYLE_TRANSFORMATION',transformation)
}
const request=(target:string|null)=>new Request('https://style.example/api/wardrobe/intelligence',{method:'POST',headers:{'Content-Type':'application/json','Idempotency-Key':'11111111-1111-4111-8111-111111111111'},body:JSON.stringify({target})})
afterEach(()=>{vi.unstubAllEnvs();vi.resetAllMocks()})
describe('wardrobe intelligence hosted isolation',()=>{
  it.each([['production',PILOT_BRANCH,PRODUCTION_URL],['preview','other',STAGING_URL],['preview',PILOT_BRANCH,PRODUCTION_URL]])('denies accidental enabled flags: %s / %s',async(kind,branch,url)=>{
    env(kind,branch,url,'true','true');expect((await POST(request(null))).status).toBe(404);expect(calls.client).not.toHaveBeenCalled();expect(calls.quota).not.toHaveBeenCalled();expect(calls.metered).not.toHaveBeenCalled()
  })
  it('denies transformation when only analysis is authorized',async()=>{
    env('preview',PILOT_BRANCH,STAGING_URL,'true','false');expect((await POST(request('old_money'))).status).toBe(404);expect(calls.client).not.toHaveBeenCalled()
  })
  it('denies analysis when only transformation is authorized',async()=>{
    env('preview',PILOT_BRANCH,STAGING_URL,'false','true');expect((await POST(request(null))).status).toBe(404);expect(calls.client).not.toHaveBeenCalled()
  })
})
