import { request } from '../api/client'

const id = encodeURIComponent
const managerOrders = '/api/v3/system-manager/survey-orders'

export type ManagerOrderAssignmentActionView = {
  assignmentId: string
  surveyOrderId: string
  orderVersion: number
  orderStatus: string
  systemManagerProfileId: string
  assignmentStatus: string
  managerAvailability: string
  acceptedAt: string | null
  rejectedAt: string | null
  checkedOutAt: string | null
  updatedAt: string
  isReplay: boolean
}

export type ManagerDeadlineOverrunKind = 'EXTENSION_REQUEST' | 'OVERRUN_EXPLANATION'
export type ManagerDeadlineOverrunReviewStatus = 'PENDING_ADMIN_REVIEW' | 'APPROVED' | 'REJECTED'
export type ManagerDeadlineOverrunReasonCode =
  | 'WEATHER_ADVERSE'
  | 'CUSTOMER_RESCHEDULE'
  | 'EQUIPMENT_INCIDENT'
  | 'AIRSPACE_RESTRICTION'
  | 'SITE_ACCESS_BLOCKED'
  | 'OTHER_VERIFIED'

export type DeadlineEvidenceUploadResult = {
  evidenceReference: string
  contentType: string
  sizeBytes: number
}

export type SubmitManagerDeadlineOverrunBody = {
  kind: ManagerDeadlineOverrunKind
  reasonCode: ManagerDeadlineOverrunReasonCode
  reasonDescription: string
  evidenceReference: string
  evidenceSummary: string
  requestedExtensionDays: number | null
  operationId: string
}

export type ManagerDeadlineOverrunView = {
  id: string
  assignmentId: string
  surveyOrderId: string
  systemManagerProfileId: string
  kind: ManagerDeadlineOverrunKind
  reasonCode: string
  reasonDescription: string
  evidenceReference: string
  evidenceSummary: string
  overdueDurationMinutes: number
  deadlineAtSubmissionUtc: string
  requestedExtensionDays: number | null
  operationId: string
  submittedBy: string
  submittedAt: string
  reviewStatus: ManagerDeadlineOverrunReviewStatus
  reviewedBy: string | null
  reviewedAt: string | null
  reviewNote: string | null
  approvedExtensionDays: number | null
  newFlightDeadlineAt: string | null
  isReplay?: boolean
}

export const acceptAssignedOrder = (
  token: string,
  orderId: string,
  body: { expectedOrderVersion: number; operationId: string; note?: string | null },
) => request<ManagerOrderAssignmentActionView>(`${managerOrders}/${id(orderId)}/accept`, { method: 'POST', token, body })

export const declineAssignedOrder = (
  token: string,
  orderId: string,
  body: { expectedOrderVersion: number; operationId: string; reason: string },
) => request<ManagerOrderAssignmentActionView>(`${managerOrders}/${id(orderId)}/decline`, { method: 'POST', token, body })

export const checkoutAssignedOrder = (
  token: string,
  orderId: string,
  body: { expectedOrderVersion: number; operationId: string; note?: string | null },
) => request<ManagerOrderAssignmentActionView>(`${managerOrders}/${id(orderId)}/checkout`, { method: 'POST', token, body })

export const getManagerOrderDeadlineOverruns = (token: string, orderId: string, signal?: AbortSignal) =>
  request<ManagerDeadlineOverrunView[]>(`${managerOrders}/${id(orderId)}/deadline-overruns`, { token, signal })

export function uploadManagerOverrunEvidence(
  token: string,
  orderId: string,
  file: { uri: string; name: string; type: string },
) {
  const form = new FormData()
  form.append('file', file as unknown as Blob)
  return request<DeadlineEvidenceUploadResult>(`${managerOrders}/${id(orderId)}/deadline-overrun-evidence`, {
    method: 'POST',
    token,
    body: form,
    timeoutMs: 60_000,
  })
}

export const submitManagerDeadlineOverrun = (
  token: string,
  orderId: string,
  body: SubmitManagerDeadlineOverrunBody,
) => request<ManagerDeadlineOverrunView>(`${managerOrders}/${id(orderId)}/deadline-overruns`, { method: 'POST', token, body })
