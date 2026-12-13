import { headers } from 'next/headers'
import { pilotFeatureEnabled } from '@/src/lib/config/pilot'
import { loadShoppingPreferences } from '@/src/lib/stylist/shopping-preferences-server'
import EditorialDailyFinds from './EditorialDailyFinds'
import { readEvidenceGarments } from './daily-find-garments'

export default async function SearchPage() {
  const enabled = pilotFeatureEnabled('ENABLE_DAILY_FIND')
  const [requestHeaders, preferences] = await Promise.all([
    headers(),
    enabled ? loadShoppingPreferences().catch(() => null) : null,
  ])
  const language = /^ar(?:-|,|;|$)/i.test(requestHeaders.get('accept-language') ?? '') ? 'ar' : 'en'
  return <EditorialDailyFinds
    enabled={enabled} initialBudget={preferences?.budget} initialLanguage={language} loadGarments={readEvidenceGarments}
  />
}
