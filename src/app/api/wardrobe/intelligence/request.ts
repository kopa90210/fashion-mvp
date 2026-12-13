export const respondIntelligence = (data: unknown, status = 200, headers?: Record<string, string>) =>
  Response.json(data, { status, headers: { 'Cache-Control': 'private, no-store', ...headers } })

export function isSameOrigin(request: Request) {
  const url = new URL(request.url)
  const origin = request.headers.get('origin')
  const host = request.headers.get('host') ?? url.host
  return request.headers.get('sec-fetch-site') !== 'cross-site' && (!origin || origin === url.protocol + '//' + host)
}

export async function readIntelligenceInput(request: Request): Promise<
  { input: Record<string, unknown> } | { error: string }
> {
  if (request.headers.get('content-type')?.split(';')[0] !== 'application/json' || !request.body) {
    return { error: 'Invalid request' }
  }
  const reader = request.body.getReader()
  const decoder = new TextDecoder()
  let size = 0
  let text = ''
  try {
    for (;;) {
      const { done, value } = await reader.read()
      if (done) break
      size += value.byteLength
      if (size > 1024) {
        await reader.cancel()
        return { error: 'Request too large' }
      }
      text += decoder.decode(value, { stream: true })
    }
    text += decoder.decode()
  } finally {
    reader.releaseLock()
  }
  try {
    const raw: unknown = JSON.parse(text)
    if (raw && typeof raw === 'object' && !Array.isArray(raw)) return { input: raw as Record<string, unknown> }
  } catch {
    return { error: 'Invalid request' }
  }
  return { error: 'Invalid request' }
}
