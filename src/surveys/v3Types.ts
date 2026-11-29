// Types của luồng V3, khớp contract BE (enum dạng JSON SCREAMING_SNAKE_CASE). Lấy theo AgriDrone-FE/src/features/surveys/v3Types.ts.

export type V3OrderStatus =
  | 'AWAITING_APPOINTMENT' | 'AWAITING_DEPOSIT' | 'READY_FOR_CAPTURE' | 'CAPTURING' | 'AWAITING_CAPTURE_UPLOAD'
  | 'AWAITING_INPUT_REVIEW' | 'AWAITING_PROCESSING' | 'PROCESSING' | 'AWAITING_REFLIGHT_DECISION' | 'AWAITING_SETTLEMENT'
  | 'COMPLETED' | 'CANCELLED'

export type V3ServiceKind = 'MAP' | 'COMBO'

export type CaptureAttemptStatus =
  | 'PLANNED' | 'PREFLIGHT_READY' | 'IN_FLIGHT' | 'AWAITING_UPLOAD' | 'UPLOADED' | 'PROCESSING'
  | 'ACCEPTED' | 'REFLIGHT_REQUIRED' | 'FLIGHT_FAILED' | 'CANCELLED'

export type V3CaptureAttemptHistory = {
  transitionSequence: number; action: string; fromStatus: CaptureAttemptStatus | null; toStatus: CaptureAttemptStatus; reason: string; createdAt: string
}
// GET api/v3/system-manager/survey-orders/{orderId}/capture-attempts
export type V3CaptureAttempt = {
  captureAttemptId: string; attemptIndex: number; status: CaptureAttemptStatus; version: number
  missionId: string | null; parentAttemptId: string | null; parentMissionId: string | null
  // Có giá trị khi đây là chuyến bay bệnh của COMBO lần đầu (trỏ về chuyến bay bản đồ).
  mappingSourceAttemptId?: string | null
  startedAt: string | null; endedAt: string | null; history: V3CaptureAttemptHistory[]
  orderVersion?: number | null
}

export type V3Identity = { operationId: string; payloadFingerprint: string }
export type PrepareCaptureAttemptBody = { droneId: string; expectedOrderVersion: number } & V3Identity
export type PrepareCaptureAttemptResult = { success: boolean; attemptId: string; attemptIndex: number; missionId: string; status: string; version: number }

type AttemptExpectation = { expectedOrderVersion: number; expectedAttemptVersion: number }
export type V3StartFlightBody = AttemptExpectation & { missionId: string } & V3Identity
export type V3CompleteFlightBody = AttemptExpectation & { endedAt: string; flightCompletedReceipt: string } & V3Identity
export type V3FailFlightBody = AttemptExpectation & { failedAt: string; failureReason: string; failureIncidentEvidence: string } & V3Identity
export type V3FlightResult = { success: boolean; attemptId: string; status: string; version: number }

// occurredAt phải là UTC, nằm từ giờ bắt đầu lịch hẹn tới hiện tại.
export type CaptureNoShowBody = {
  appointmentId: string; expectedOrderVersion: number; expectedAppointmentVersion: number
  occurredAt: string; reason: string; evidenceReference: string
} & V3Identity
export type CaptureNoShowResult = {
  success: boolean; orderId: string; appointmentId: string; noShowId: string; occurrenceIndex: number
  disposition: 'FreeReschedule' | 'AdminReviewRequired' | string; orderStatus: string; appointmentStatus: string
}

// Drone và Mission (route của System Manager theo farm, dùng chung với V3).
export type AvailableDrone = {
  id: string; code: string; name: string; model: string | null; status: string
  specifications: { capabilities: string[] } | null
}
// GET api/system-manager/farms/{farmId}/drones/{droneId}
export type DroneDetails = { id: string; code: string; name: string; model: string | null; status: string }
// GET api/v3/system-manager/survey-orders/{orderId}/drones/available
export type AvailableDronesForOrder = { surveyOrderId: string; farmId: string; purpose: string; startAt: string; endAt: string; drones: AvailableDrone[] }
export type MissionListItem = {
  id: string; farmId: string; droneId: string; missionCode: string; status: string
  scheduledAt: string | null; scheduledEndAt: string | null; startedAt: string | null; endedAt: string | null; version: number
  preflightConfirmedAt?: string | null; preflightSuitableForFlight?: boolean | null
}
export type PreflightChecklistItem = { key: string; prompt: string; required: boolean }
export type ActiveMissionChecklist = { definitionId: string; code: string; versionNumber: number; items: PreflightChecklistItem[] }
export type CompletePreflightBody = {
  expectedMissionVersion: number; checklistDefinitionId: string; checklistVersion: number
  answers: Record<string, boolean>; suitableForFlight: boolean; notes: string | null; deviceCompletedAt: string
}
export type CompletePreflightResult = {
  mission: { id: string; status: string; version: number; preflightConfirmedAt: string | null; preflightSuitableForFlight: boolean | null }
  reusedOperation: boolean
}
