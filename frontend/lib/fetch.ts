export class ApiError extends Error {
  public details?: unknown
  public retryAfterSeconds?: number

  constructor(
    public status: number,
    message: string,
    public body?: unknown,
    public code: string | null = null,
    retryAfterSeconds?: number,
  ) {
    super(message)
    this.name = 'ApiError'
    this.details = body
    this.retryAfterSeconds = retryAfterSeconds
  }
}

export function parseRetryAfterSeconds(headers: Headers, status: number): number | undefined {
  if (status !== 429 && status !== 503) return undefined

  const value = headers.get('Retry-After')?.trim()
  if (!value || !/^\d+$/.test(value)) return undefined

  const seconds = Number(value)
  return Number.isSafeInteger(seconds) && seconds > 0 ? seconds : undefined
}

function getApiErrorCode(body: unknown): string | null {
  if (!body || typeof body !== 'object') return null

  const payload = body as {
    detail?: unknown
    error?: { code?: unknown }
  }
  if (payload.detail && typeof payload.detail === 'object') {
    const code = (payload.detail as { code?: unknown }).code
    if (typeof code === 'string') return code
  }
  if (typeof payload.error?.code === 'string') return payload.error.code
  return null
}

function getApiErrorMessage(body: unknown, status: number): string {
  if (!body || typeof body !== 'object') return `HTTP ${status}`

  const payload = body as {
    detail?: unknown
    error?: { message?: unknown }
    message?: unknown
  }
  if (typeof payload.detail === 'string') return payload.detail
  if (payload.detail && typeof payload.detail === 'object') {
    const message = (payload.detail as { message?: unknown }).message
    if (typeof message === 'string') return message
  }
  if (typeof payload.error?.message === 'string') return payload.error.message
  if (typeof payload.message === 'string') return payload.message
  return `HTTP ${status}`
}

export async function apiFetch<T>(
  url: string,
  options: RequestInit & { timeoutMs?: number } = {}
): Promise<T> {
  const { timeoutMs = 15000, ...fetchOptions } = options
  const controller = new AbortController()
  const timeoutId = setTimeout(() => controller.abort(), timeoutMs)

  try {
    const response = await fetch(url, {
      ...fetchOptions,
      signal: controller.signal,
      credentials: fetchOptions.credentials ?? 'include',
    })
    clearTimeout(timeoutId)

    if (!response.ok) {
      let body: unknown
      try { body = await response.json() } catch { body = undefined }
      throw new ApiError(
        response.status,
        getApiErrorMessage(body, response.status),
        body,
        getApiErrorCode(body),
        parseRetryAfterSeconds(response.headers, response.status),
      )
    }

    return response.json() as Promise<T>
  } catch (error) {
    clearTimeout(timeoutId)
    if (error instanceof ApiError) throw error
    if ((error as Error).name === 'AbortError') {
      throw new ApiError(408, 'Request timeout')
    }
    throw error
  }
}
