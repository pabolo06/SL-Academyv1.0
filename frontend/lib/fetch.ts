export class ApiError extends Error {
  public details?: unknown

  constructor(
    public status: number,
    message: string,
    public body?: unknown,
    public code: string | null = null
  ) {
    super(message)
    this.name = 'ApiError'
    this.details = body
  }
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
      try { body = await response.json() } catch { body = await response.text() }
      throw new ApiError(response.status, `HTTP ${response.status}`, body)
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
