import { ApiError, errorMessage, request } from '../api/client'
import type { Page } from './types'
import type { ActiveMissionChecklist, AvailableDronesForOrder, CaptureNoShowBody, DroneDetails, CaptureNoShowResult, CompletePreflightBody, CompletePreflightResult, MissionListItem, PrepareCaptureAttemptBody, PrepareCaptureAttemptResult, V3CaptureAttempt, V3CompleteFlightBody, V3FailFlightBody, V3FlightResult, V3StartFlightBody } from './v3Types'
import { v3ErrorMessages } from './v3Workflow'

const id = encodeURIComponent
const orderPath = (orderId: string) => `/api/v3/system-manager/survey-orders/${id(orderId)}`
const attemptPath = (orderId: string, attemptId: string) => `${orderPath(orderId)}/capture-attempts/${id(attemptId)}`
const farmPath = (farmId: string) => `/api/system-manager/farms/${id(farmId)}`
const missionPath = (farmId: string, missionId: string) => `${farmPath(farmId)}/missions/${id(missionId)}`

export async function getCaptureAttempts(token: string, orderId: string, signal?: AbortSignal) {
  const attempts = await request<V3CaptureAttempt[]>(`${orderPath(orderId)}/capture-attempts`, { token, signal })
  if (!Array.isArray(attempts)) throw new Error('Dữ liệu lần bay từ máy chủ không hợp lệ. Tải lại.')
  return [...attempts].sort((a, b) => a.attemptIndex - b.attemptIndex)
}
export const prepareCaptureAttempt = (token: string, orderId: string, body: PrepareCaptureAttemptBody) =>
  request<PrepareCaptureAttemptResult>(`${orderPath(orderId)}/capture-attempts`, { token, method: 'POST', body })
export const startCaptureFlight = (token: string, orderId: string, attemptId: string, body: V3StartFlightBody) =>
  request<V3FlightResult>(`${attemptPath(orderId, attemptId)}/start`, { token, method: 'POST', body })
export const completeCaptureFlight = (token: string, orderId: string, attemptId: string, body: V3CompleteFlightBody) =>
  request<V3FlightResult>(`${attemptPath(orderId, attemptId)}/complete-flight`, { token, method: 'POST', body })
export const failCaptureFlight = (token: string, orderId: string, attemptId: string, body: V3FailFlightBody) =>
  request<V3FlightResult>(`${attemptPath(orderId, attemptId)}/fail-flight`, { token, method: 'POST', body })
export const recordCaptureNoShow = (token: string, orderId: string, body: CaptureNoShowBody) =>
  request<CaptureNoShowResult>(`${orderPath(orderId)}/capture-appointments/no-show`, { token, method: 'POST', body })

// Khi đơn READY_FOR_CAPTURE và không truyền startAt/endAt, BE tự lấy khung giờ lịch đã xác nhận, kiểm tra cọc đã đủ
// và chỉ trả drone có đủ khả năng cho dịch vụ đã chốt. 404 khi đơn chưa đủ điều kiện chuẩn bị lần bay.
export async function getCaptureDrones(token: string, orderId: string, signal?: AbortSignal) {
  const result = await request<AvailableDronesForOrder>(`${orderPath(orderId)}/drones/available`, { token, signal })
  if (result?.surveyOrderId?.toLowerCase() !== orderId.toLowerCase() || !Array.isArray(result.drones)) throw new Error('Danh sách drone không khớp đơn. Tải lại.')
  return result
}

// Manager không có API lấy một Mission: lật trang danh sách Mission của farm (có giới hạn) và tìm theo id.
export async function findMission(token: string, farmId: string, missionId: string, signal?: AbortSignal) {
  for (let page = 1; page <= 25; page++) {
    const result = await request<Page<MissionListItem>>(`${farmPath(farmId)}/missions?pageNumber=${page}&pageSize=50`, { token, signal })
    const found = result.items.find(item => item.id.toLowerCase() === missionId.toLowerCase())
    if (found) return found
    if (!result.hasNextPage) return null
  }
  return null
}
export const getFarmDrone = (token: string, farmId: string, droneId: string, signal?: AbortSignal) =>
  request<DroneDetails>(`${farmPath(farmId)}/drones/${id(droneId)}`, { token, signal })
export const getPreflightChecklist = (token: string, farmId: string, missionId: string, signal?: AbortSignal) =>
  request<ActiveMissionChecklist>(`${missionPath(farmId, missionId)}/preflight/checklist`, { token, signal })
export const completePreflight = (token: string, farmId: string, missionId: string, body: CompletePreflightBody, key: string) =>
  request<CompletePreflightResult>(`${missionPath(farmId, missionId)}/preflight`, { token, method: 'POST', headers: { 'Idempotency-Key': key }, body })

export function v3Error(error: unknown) {
  if (error instanceof ApiError && error.code && v3ErrorMessages[error.code]) return v3ErrorMessages[error.code]
  return errorMessage(error)
}
