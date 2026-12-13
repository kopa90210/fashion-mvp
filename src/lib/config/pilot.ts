import 'server-only'
import { isQaMode, pilotFeatureEnabled as enabled, type PilotFeature, type Environment } from './environment'
export function qaModeEnabled(): boolean {
  return isQaMode(process.env, process.env.NEXT_PUBLIC_SUPABASE_URL)
}

export function pilotFeatureEnabled(flag: PilotFeature, env: Environment = process.env): boolean {
  return enabled(flag, env)
}
