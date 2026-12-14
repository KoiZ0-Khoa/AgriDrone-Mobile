import { File, UploadType } from 'expo-file-system'
import { API_URL, ApiError, parseApiResponseText } from './client'

export type NativeMultipartOptions = {
  token: string
  fileUri: string
  mimeType: string
  fieldName?: string
  parameters?: Record<string, string>
  timeoutMs?: number
}

/**
 * Upload multipart/form-data bằng native FileSystemUploadTask của Expo SDK 58
 * để tránh lỗi "Network request failed" của fetch + FormData trên Android.
 */
export async function uploadMultipartNative<T>(path: string, options: NativeMultipartOptions): Promise<T> {
  const controller = new AbortController()
  const timeout = setTimeout(() => controller.abort(), options.timeoutMs ?? 60_000)
  try {
    const file = new File(options.fileUri)
    const result = await file.upload(`${API_URL}${path}`, {
      httpMethod: 'POST',
      uploadType: UploadType.MULTIPART,
      fieldName: options.fieldName ?? 'file',
      mimeType: options.mimeType,
      headers: {
        Accept: 'application/json',
        Authorization: `Bearer ${options.token}`,
      },
      parameters: options.parameters,
      sessionType: 'foreground',
      signal: controller.signal,
    })
    return parseApiResponseText<T>(result.status, result.body, options.token)
  } catch (error) {
    if (error instanceof ApiError) throw error
    if (controller.signal.aborted) {
      throw new Error('Tải ảnh lên máy chủ quá thời gian chờ. Kiểm tra mạng và bấm Gửi ảnh check-in lại.')
    }
    const detail = error instanceof Error && error.message ? ` (${error.message})` : ''
    throw new Error(`Không tải được ảnh lên máy chủ${detail}. Kiểm tra kết nối mạng và thử lại.`)
  } finally {
    clearTimeout(timeout)
  }
}
