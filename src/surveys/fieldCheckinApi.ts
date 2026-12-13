import { request } from '../api/client'
import type { CaptureFieldEvidenceView, FieldCheckinChallengeView } from './fieldCheckinTypes'

const id = encodeURIComponent
const attemptBase = (orderId: string, attemptId: string) =>
  `/api/v3/system-manager/survey-orders/${id(orderId)}/capture-attempts/${id(attemptId)}`

export const requestFieldCheckinChallenge = (token: string, orderId: string, attemptId: string) =>
  request<FieldCheckinChallengeView>(`${attemptBase(orderId, attemptId)}/field-checkin/challenge`, {
    token,
    method: 'POST',
    body: {},
  })

export const submitFieldCheckin = (token: string, orderId: string, attemptId: string, formData: FormData) =>
  request<CaptureFieldEvidenceView>(`${attemptBase(orderId, attemptId)}/field-checkin`, {
    token,
    method: 'POST',
    body: formData,
    timeoutMs: 60_000,
  })

export async function getAttemptFieldEvidences(
  token: string,
  orderId: string,
  attemptId: string,
  signal?: AbortSignal,
) {
  const items = await request<CaptureFieldEvidenceView[]>(`${attemptBase(orderId, attemptId)}/field-evidences`, {
    token,
    signal,
  })
  if (!Array.isArray(items)) throw new Error('Danh sách bằng chứng check-in từ máy chủ không hợp lệ.')
  return items
}

export const getAttemptFieldEvidenceUrl = (
  token: string,
  orderId: string,
  attemptId: string,
  evidenceId: string,
  signal?: AbortSignal,
) =>
  request<{ url: string }>(`${attemptBase(orderId, attemptId)}/field-evidences/${id(evidenceId)}/url`, {
    token,
    signal,
  })
