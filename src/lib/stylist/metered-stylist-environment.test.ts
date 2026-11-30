import { afterEach, describe, expect, it, vi } from 'vitest'
import { PILOT_BRANCH, STAGING_URL, PRODUCTION_URL } from '@/src/lib/config/environment'
vi.mock('server-only',()=>({}))
const calls=vi.hoisted(()=>({decide:vi.fn(),shopper:vi.fn()}))
vi.mock('@/src/lib/ai/persisted',()=>({decidePersisted:calls.decide}))
vi.mock('@/src/lib/ai/outfit-adapters',()=>({outfitAdapter:vi.fn(()=>null)}))
vi.mock('./metered-shopper',()=>({meteredShopper:calls.shopper}))
import { meteredStylist } from './metered-stylist'
afterEach(()=>{vi.unstubAllEnvs();vi.resetAllMocks()})
describe('nested shopper authorization',()=>{
  it.each([['production',PILOT_BRANCH,PRODUCTION_URL],['preview','other',STAGING_URL],['preview',PILOT_BRANCH,STAGING_URL]])('honors pilot and independent shopper flag: %s %s',async(kind,branch,url)=>{
    vi.stubEnv('VERCEL_ENV',kind);vi.stubEnv('VERCEL_GIT_COMMIT_REF',branch);vi.stubEnv('NEXT_PUBLIC_SUPABASE_URL',url)
    const allowed=kind==='preview'&&branch===PILOT_BRANCH
    vi.stubEnv('ENABLE_METERED_SHOPPER_AI','true')
    calls.decide.mockResolvedValue({value:{mode:'shop',role:'bottom',occasion:'work',budget:1000},provenance:{source:'PRIMARY_AI',provider:'gemini',model:'fixture',attempts:[]}})
    calls.shopper.mockResolvedValue({status:'restyle',looks:[]})
    await meteredStylist({userId:'fixture',requestId:'fixture',question:'Buy work trousers under 1000 EGP',collection:'masculine',budget:1000,context:{items:[],dna:{},signals:null},catalog:[]})
    expect(calls.shopper).toHaveBeenCalledTimes(allowed?1:0)
  })
})
