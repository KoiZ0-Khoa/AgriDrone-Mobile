export type FieldCheckinOutOfRangeMode = 'STRICT_REJECT' | 'FLAG_FOR_REVIEW'
export type CaptureFieldEvidenceStage = 'PRE_FLIGHT_CHECKIN' | 'POST_FLIGHT' | 'INCIDENT'
export type CaptureFieldEvidenceVerificationStatus = 'VERIFIED' | 'FLAGGED_OUT_OF_RANGE' | 'REJECTED'
export type DistanceReferenceSource = 'APPROVED_BOUNDARY' | 'FARM_POLYGON' | 'FARM_CENTER_AREA'
export type FieldCheckinClientPlatform = 'ANDROID' | 'IOS'

export type FieldCheckinChallengeView = {
  challengeId: string
  policyVersionId: string
  policyVersionNumber: number
  nonce: string
  issuedAt: string
  expiresAt: string
  enforceCapturedAfterChallenge: boolean
  maxCaptureAgeSeconds: number
  maxFutureSkewSeconds: number
  allowedRadiusMeters: number
  distanceReferenceSource: DistanceReferenceSource
  maxGpsAccuracyMeters: number
  maxFileSizeBytes: number
  maxEvidencesPerStagePerAttempt: number
  existingEvidenceCount: number
  reused: boolean
}

export type CaptureFieldEvidenceView = {
  evidenceId: string
  policyVersionId: string
  surveyOrderId: string
  captureAttemptId: string
  stage: CaptureFieldEvidenceStage
  verificationStatus: CaptureFieldEvidenceVerificationStatus
  verificationNote: string | null
  latitude: number
  longitude: number
  horizontalAccuracyMeters: number
  distanceToFarmMeters: number
  allowedRadiusMeters: number
  distanceReferenceSource: DistanceReferenceSource
  isMockLocationDetected: boolean
  deviceCapturedAt: string
  serverReceivedAt: string
  clientPlatform: FieldCheckinClientPlatform
  deviceModel: string | null
  sha256: string
  contentType: 'image/jpeg' | 'image/png'
  fileSizeBytes: number
  note: string | null
  isReplay: boolean
}

export type CapturedFieldPhoto = {
  uri: string
  name: string
  contentType: 'image/jpeg' | 'image/png'
  fileSizeBytes: number
  sha256: string
  deviceCapturedAt: string
}

export type CapturedFieldLocation = {
  latitude: number
  longitude: number
  horizontalAccuracyMeters: number
  isMockLocationDetected: boolean
  capturedAt: string
}

export type SubmitFieldCheckinInput = {
  photo: CapturedFieldPhoto
  location: CapturedFieldLocation
  nonce: string
  operationId: string
  clientPlatform: FieldCheckinClientPlatform
  deviceModel: string | null
  stage?: CaptureFieldEvidenceStage
  note?: string | null
}
