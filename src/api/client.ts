import { Platform } from 'react-native'
import Constants from 'expo-constants'

export function resolveApiUrl(configured: string | undefined, hostUri: string | undefined, platform: string, development: boolean) {
  if (configured?.trim()) return configured.trim().replace(/\/+$/, '')
  // Expo and BE run on the same computer. Only infer a local development host,
  // never treat an Expo tunnel or an update server as the backend.
  if (development && hostUri) {
    try {
      const host = new URL(hostUri.includes('://') ? hostUri : `http://${hostUri}`).hostname
      if (/^(10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)/.test(host) && /^\d+\.\d+\.\d+\.\d+$/.test(host)) return `http://${host}:5080`
      if (host === 'localhost' || host === '127.0.0.1') return platform === 'android' ? 'http://10.0.2.2:5080' : 'http://localhost:5080'
    } catch { /* No usable LAN host; use the local simulator default below. */ }
  }
  return platform === 'android' ? 'http://10.0.2.2:5080' : 'http://localhost:5080'
}
export const API_URL = resolveApiUrl(process.env.EXPO_PUBLIC_API_URL, Constants.expoConfig?.hostUri, Platform.OS, __DEV__)
let unauthorizedHandler: ((token: string) => void) | undefined
export function onUnauthorized(handler?: (token: string) => void) { unauthorizedHandler = handler }

export async function checkHealth(signal?: AbortSignal) {
  const controller = new AbortController()
  const abort = () => controller.abort()
  if (signal?.aborted) abort()
  signal?.addEventListener('abort', abort)
  const timeout = setTimeout(abort, 10_000)
  try {
    const response = await fetch(`${API_URL}/health/live`, { signal: controller.signal })
    if (!response.ok) throw new Error('Không kết nối được máy chủ.')
    return true
  } finally { clearTimeout(timeout); signal?.removeEventListener('abort', abort) }
}

export class ApiError extends Error {
  constructor(public status: number, message: string, public code?: string, public traceId?: string) { super(message); this.name = 'ApiError' }
}

export async function request<T>(path: string, options: { method?: string; body?: unknown; token?: string; signal?: AbortSignal; headers?: Record<string, string>; credentials?: RequestCredentials; timeoutMs?: number } = {}): Promise<T> {
  const controller = new AbortController()
  const abort = () => controller.abort()
  if (options.signal?.aborted) abort()
  options.signal?.addEventListener('abort', abort)
  const timeout = setTimeout(abort, options.timeoutMs ?? 20_000)
  const isFormData = typeof FormData !== 'undefined' && options.body instanceof FormData
  try {
    const response = await fetch(`${API_URL}${path}`, {
      method: options.method ?? 'GET', signal: controller.signal, credentials: options.credentials,
      headers: {
        Accept: 'application/json',
        ...(options.body === undefined || isFormData ? {} : { 'Content-Type': 'application/json' }),
        ...(options.token ? { Authorization: `Bearer ${options.token}` } : {}),
        ...options.headers,
      },
      body: options.body === undefined ? undefined : isFormData ? options.body as FormData : JSON.stringify(options.body),
    })
    if (!response.ok) {
      const problem = await response.json().catch(() => ({})) as { detail?: string; title?: string; errorCode?: string; traceId?: string; errors?: Record<string, string[]> }
      if (response.status === 401 && options.token) unauthorizedHandler?.(options.token)
      const validation = problem.errors ? Object.values(problem.errors).flat()[0] : undefined
      throw new ApiError(response.status, validation ?? problem.detail ?? problem.title ?? 'Không thể xử lý yêu cầu.', problem.errorCode ?? coordinatorErrorCode(problem.title), problem.traceId)
    }
    if (response.status === 204) return undefined as T
    return await response.json() as T
  } catch (error) {
    if (error instanceof ApiError || options.signal?.aborted) throw error
    throw new Error('Không kết nối được máy chủ. Kiểm tra kết nối mạng và thử lại.')
  } finally {
    clearTimeout(timeout)
    options.signal?.removeEventListener('abort', abort)
  }
}

export function parseApiResponseText<T>(status: number, bodyText: string, token?: string): T {
  let parsed: unknown = undefined
  if (bodyText) {
    try { parsed = JSON.parse(bodyText) } catch { parsed = undefined }
  }
  if (status < 200 || status >= 300) {
    const problem = (parsed && typeof parsed === 'object' ? parsed : {}) as { detail?: string; title?: string; errorCode?: string; traceId?: string; errors?: Record<string, string[]> }
    if (status === 401 && token) unauthorizedHandler?.(token)
    const validation = problem.errors ? Object.values(problem.errors).flat()[0] : undefined
    throw new ApiError(status, validation ?? problem.detail ?? problem.title ?? `Máy chủ trả lỗi HTTP ${status}.`, problem.errorCode ?? coordinatorErrorCode(problem.title), problem.traceId)
  }
  if (status === 204 || !bodyText) return undefined as T
  return parsed as T
}

// Coordinator V3 trả Problem có mã lỗi chữ hoa ở `title` (vd. "CAPTURE_VERSION_CONFLICT") và không có errorCode.
// Title thông thường như "Conflict" hay "Bad Request" không khớp mẫu này.
const coordinatorErrorCode = (title: string | undefined) => title && /^[A-Z][A-Z0-9]*(_[A-Z0-9]+)+$/.test(title) ? title : undefined

export function errorMessage(error: unknown) {
  if (error instanceof ApiError) {
    if (error.status === 401) return 'Phiên đăng nhập đã hết hạn hoặc thông tin đăng nhập chưa đúng.'
    if (error.status === 403) return 'Bạn chưa có quyền thực hiện thao tác này trong phạm vi được chọn.'
    if (error.status === 404) return 'Không tìm thấy dữ liệu trong phạm vi hiện tại.'
    if (error.code === 'FarmMembership.TargetTenantMembershipInactive') return 'Quản trị viên này đã ngừng hoạt động. Vui lòng chọn người khác.'
    if (error.code === 'FarmMembership.TargetMustBeTenantAdmin') return 'Người được chọn phải là quản trị viên đơn vị đang hoạt động.'
    if (error.status === 409) return 'Dữ liệu bị trùng hoặc đã thay đổi. Vui lòng tải lại trước khi thử tiếp.'
    const containsId = /\b(?:[\da-f]{32}|[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12})\b/i.test(error.message)
    if (containsId || (error.traceId && error.message.includes(error.traceId))) return 'Không thể xử lý yêu cầu. Vui lòng thử lại.'
  }
  return error instanceof Error ? error.message : 'Có lỗi xảy ra. Vui lòng thử lại.'
}
