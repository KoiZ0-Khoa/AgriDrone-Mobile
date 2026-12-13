import type { Polygon as GeoJsonPolygon } from '../api/types'

export type AssignedOrder = {
  surveyOrderId: string; orderNumber: string; tenantId: string; farmId: string; farmCode: string; farmName: string
  surveyServiceId: string; surveyServiceCode: string; surveyServiceName: string
  status: string; orderVersion: number; requiresBaselineMapping: boolean; farmBoundaryVersionId: string | null
  boundaryCaptureSessionId: string | null; baselineRoutePlanId: string | null
  currentAppointmentId: string | null; currentAppointmentVersion: number | null; currentAppointmentStatus: string | null
  // V3: mục đích (CAPTURE / DISEASE_CAPTURE) và khung giờ của lịch hiện hành. Bản BE cũ có thể không trả.
  currentAppointmentPurpose?: string | null; currentAppointmentStartAt?: string | null; currentAppointmentEndAt?: string | null
  // Wave 3: lịch mong muốn của khách + trạng thái phân công Manager, hạn hoàn thành lịch bay & checkout.
  preferredStartAt?: string | null; preferredEndAt?: string | null
  assignmentStatus?: 'ASSIGNED' | 'ACCEPTED' | 'REJECTED' | 'CHECKED_OUT' | 'REASSIGNED' | 'CANCELLED' | null
  acceptedAt?: string | null; checkedOutAt?: string | null
  flightDeadlineDays?: number | null; currentFlightDeadlineAt?: string | null
  isDeadlineOverdue?: boolean; canCheckout?: boolean
  createdAt: string; updatedAt: string
}
export type OrderScope = {
  surveyOrderId: string; orderNumber: string; tenantId: string; farmId: string; orderStatus: string; orderVersion: number; requiresBaselineMapping: boolean
  currentApprovedBoundary: { farmBoundaryId: string; versionNumber: number; version: number; geometry: GeoJsonPolygon; source: string; evidenceReference: string | null; reviewedBy: string | null; reviewedAt: string | null } | null
  zones: { zoneId: string; code: string; name: string; boundary: GeoJsonPolygon | null; status: string; version: number }[]
}
export type AppointmentBody = { purpose: 'BASELINE_MAPPING' | 'PAID_SERVICE'; proposedStartAt: string; proposedEndAt: string; expectedOrderVersion: number; expectedCurrentAppointmentId: string | null; expectedCurrentAppointmentVersion: number | null }
export type CaptureAppointmentBody = Pick<AppointmentBody, 'expectedOrderVersion' | 'expectedCurrentAppointmentId' | 'expectedCurrentAppointmentVersion'> & { scheduledDate: string }
export type Appointment = { surveyOrderId: string; appointmentId: string; purpose: string; revisionNumber: number; proposedStartAt: string; proposedEndAt: string; appointmentStatus: string; appointmentVersion: number; orderStatus: string; orderVersion: number }
export type OrthophotoBody = { expectedOrderVersion: number; corners: { sequence: number; longitude: number; latitude: number }[]; reason: string | null; evidenceReference: string | null }
export type PaymentPurpose = 'ORDER_DEPOSIT' | 'FINAL_BALANCE'
export type PaymentSession = { surveyPaymentId: string; surveyOrderId: string; paidServiceAppointmentId: string; appointmentId: string | null; amount: number; currency: string; paymentStatus: string; redirectUrl: string | null; expiresAt: string; paymentVersion: number; orderVersion: number }
