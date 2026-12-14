import type {
  CaptureFieldEvidenceStage,
  CaptureFieldEvidenceVerificationStatus,
  CapturedFieldLocation,
  CapturedFieldPhoto,
  DistanceReferenceSource,
  FieldCheckinChallengeView,
  SubmitFieldCheckinInput,
} from './fieldCheckinTypes'

// Module thuần TS (không import RN/Expo) để unit test nạp trực tiếp.

export const fieldCheckinStatusLabels: Record<CaptureFieldEvidenceVerificationStatus, string> = {
  VERIFIED: 'Đã xác minh',
  FLAGGED_OUT_OF_RANGE: 'Cảnh báo ngoài phạm vi',
  REJECTED: 'Bị từ chối',
}

export const fieldCheckinStageLabels: Record<CaptureFieldEvidenceStage, string> = {
  PRE_FLIGHT_CHECKIN: 'Check-in trước bay',
  POST_FLIGHT: 'Sau chuyến bay',
  INCIDENT: 'Báo cáo sự cố',
}

export const distanceReferenceSourceLabels: Record<DistanceReferenceSource, string> = {
  APPROVED_BOUNDARY: 'Ranh giới đã duyệt',
  FARM_POLYGON: 'Vùng ranh giới nông trại',
  FARM_CENTER_AREA: 'Tâm & diện tích ước tính',
}

export const canAttemptFieldCheckin = (status: string) =>
  status === 'PLANNED' || status === 'PREFLIGHT_READY'

export const shouldRenewChallengeOnError = (code: string | undefined) =>
  code === 'FIELD_CHECKIN_CHALLENGE_INVALID' || code === 'FIELD_CHECKIN_CAPTURED_BEFORE_CHALLENGE'

export function formatMeters(meters: number | null | undefined): string {
  if (typeof meters !== 'number' || !Number.isFinite(meters)) return '—'
  if (meters >= 1000) return `${(meters / 1000).toFixed(2)} km`
  return `${Math.round(meters)} m`
}

export function formatFileSize(bytes: number | null | undefined): string {
  if (typeof bytes !== 'number' || !Number.isFinite(bytes) || bytes < 0) return '—'
  if (bytes >= 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(2)} MB`
  if (bytes >= 1024) return `${Math.round(bytes / 1024)} KB`
  return `${bytes} B`
}

export function shortSha256(hash: string | null | undefined): string {
  if (!hash) return '—'
  return hash.length > 16 ? `${hash.slice(0, 8)}…${hash.slice(-8)}` : hash
}

export function challengeRemainingSeconds(expiresAt: string, now = Date.now()): number {
  const expiry = Date.parse(expiresAt)
  if (!Number.isFinite(expiry)) return 0
  return Math.max(0, Math.floor((expiry - now) / 1000))
}

export function formatCountdown(seconds: number): string {
  const safe = Math.max(0, Math.floor(seconds))
  const mins = Math.floor(safe / 60)
  const secs = safe % 60
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`
}

export function validateLocalCheckinSubmission(
  challenge: FieldCheckinChallengeView,
  photo: CapturedFieldPhoto,
  location: CapturedFieldLocation,
  now = Date.now(),
): string | null {
  if (challenge.existingEvidenceCount >= challenge.maxEvidencesPerStagePerAttempt) {
    return 'Đã đạt số ảnh check-in tối đa cho lần bay này.'
  }
  if (challengeRemainingSeconds(challenge.expiresAt, now) <= 0) {
    return 'Phiên chụp ảnh đã hết hạn. Hãy lấy mã mới và chụp lại.'
  }
  if (!photo.uri || photo.fileSizeBytes <= 0) {
    return 'Ảnh chụp không hợp lệ hoặc bị rỗng. Hãy chụp lại.'
  }
  if (photo.fileSizeBytes > challenge.maxFileSizeBytes) {
    return `Ảnh vượt quá dung lượng cho phép (${formatFileSize(challenge.maxFileSizeBytes)}). Hãy chụp lại.`
  }
  if (!/^[0-9a-f]{64}$/.test(photo.sha256)) {
    return 'Không tính được mã SHA-256 hợp lệ cho ảnh. Hãy chụp lại.'
  }
  if (location.isMockLocationDetected) {
    return 'Phát hiện thiết bị đang bật vị trí giả lập (Mock GPS). Vui lòng tắt ứng dụng giả lập GPS rồi lấy lại vị trí.'
  }
  if (!Number.isFinite(location.latitude) || !Number.isFinite(location.longitude)) {
    return 'Chưa có tọa độ GPS hợp lệ. Hãy bấm "Lấy lại GPS".'
  }
  if (location.horizontalAccuracyMeters > challenge.maxGpsAccuracyMeters) {
    return `Sai số GPS hiện tại (${Math.round(location.horizontalAccuracyMeters)} m) lớn hơn ngưỡng cho phép (${Math.round(challenge.maxGpsAccuracyMeters)} m). Di chuyển ra khu vực thoáng và bấm "Lấy lại GPS".`
  }
  return null
}

export function buildFieldCheckinParameters(input: SubmitFieldCheckinInput): Record<string, string> {
  const params: Record<string, string> = {
    nonce: input.nonce,
    operationId: input.operationId,
    sha256: input.photo.sha256,
    latitude: String(input.location.latitude),
    longitude: String(input.location.longitude),
    horizontalAccuracyMeters: String(input.location.horizontalAccuracyMeters),
    isMockLocationDetected: String(input.location.isMockLocationDetected),
    deviceCapturedAt: input.photo.deviceCapturedAt,
    clientPlatform: input.clientPlatform,
    stage: input.stage ?? 'PRE_FLIGHT_CHECKIN',
  }
  if (input.deviceModel?.trim()) params.deviceModel = input.deviceModel.trim()
  if (input.note?.trim()) params.note = input.note.trim()
  return params
}

export function buildFieldCheckinFormData(input: SubmitFieldCheckinInput): FormData {
  const form = new FormData()
  form.append('file', {
    uri: input.photo.uri,
    name: input.photo.name,
    type: input.photo.contentType,
  } as unknown as Blob)
  for (const [key, value] of Object.entries(buildFieldCheckinParameters(input))) {
    form.append(key, value)
  }
  return form
}
