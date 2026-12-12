import { headers } from 'next/headers'
import { isAuthorizedPilot, isQaMode } from '@/src/lib/config/environment'
import { loadShoppingPreferences } from '@/src/lib/stylist/shopping-preferences-server'
import EditorialDailyFinds from './EditorialDailyFinds'
import { readEvidenceGarments } from './daily-find-garments'

export default async function SearchPage() {
  // Mirrors the backend's existing pilot boundary until the backend flag registration is merged.
  const enabled = process.env.ENABLE_DAILY_FIND === 'true' && isAuthorizedPilot(process.env) && !isQaMode(process.env)
  const [requestHeaders, preferences] = await Promise.all([
    headers(),
    enabled ? loadShoppingPreferences().catch(() => null) : null,
  ])
  const language = /^ar(?:-|,|;|$)/i.test(requestHeaders.get('accept-language') ?? '') ? 'ar' : 'en'
  return <EditorialDailyFinds
    enabled={enabled} initialBudget={preferences?.budget} initialLanguage={language} loadGarments={readEvidenceGarments}
  />
}
