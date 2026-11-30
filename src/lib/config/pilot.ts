import 'server-only'
import { pilotFeatureEnabled as enabled, type PilotFeature, type Environment } from './environment'
export function pilotFeatureEnabled(flag: PilotFeature, env: Environment = process.env): boolean {
  return enabled(flag, env)
}
