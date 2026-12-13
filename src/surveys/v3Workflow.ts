import { randomUuid, sha256Hex } from './sha256'
import { validVersion } from './orderWorkflow'
import type { AssignedOrder } from './orderTypes'
import type { ActiveMissionChecklist, CaptureAttemptStatus, V3CaptureAttempt, V3OrderStatus, V3ServiceKind } from './v3Types'

// Luồng bay V3 cho Manager trên Mobile. Quy tắc lấy theo web (AgriDrone-FE/src/features/surveys/v3Workflow.ts, orderWorkflow.ts).
// Nhãn trạng thái đơn, isCaptureOrder và validVersion dùng chung từ orderWorkflow.ts.

export const v3OrderStageNotices: Partial<Record<V3OrderStatus, { title: string; description: string; web?: boolean }>> = {
  AWAITING_APPOINTMENT: { title: 'Chờ chốt lịch bay', description: 'Đề xuất ngày bay trên web. Owner xác nhận lịch trước khi trả cọc.', web: true },
  AWAITING_DEPOSIT: { title: 'Chờ Owner thanh toán cọc', description: 'Sau khi cọc được xác nhận, đơn chuyển sang bước chuẩn bị lần bay.' },
  READY_FOR_CAPTURE: { title: 'Sẵn sàng chuẩn bị lần bay', description: 'Chọn drone để chuẩn bị lần bay, làm checklist trước bay rồi bắt đầu bay trong khung giờ hẹn.' },
  CAPTURING: { title: 'Đang bay', description: 'Kết thúc chuyến bay khi đã hạ cánh an toàn, hoặc báo lỗi nếu có sự cố.' },
  AWAITING_CAPTURE_UPLOAD: { title: 'Chờ tải dữ liệu bay', description: 'Tải ảnh và log bay lên, rồi chốt bộ dữ liệu trên web.', web: true },
  AWAITING_INPUT_REVIEW: { title: 'Chờ duyệt dữ liệu đầu vào', description: 'Kiểm tra bộ dữ liệu đã chốt trên web trước khi xử lý.', web: true },
  AWAITING_PROCESSING: { title: 'Chờ xử lý dữ liệu', description: 'Chạy xử lý ảnh trên web để tạo bản đồ và số trụ.', web: true },
  PROCESSING: { title: 'Đang xử lý và duyệt kết quả', description: 'Hoàn tất xử lý và duyệt kết quả trên web.', web: true },
  AWAITING_REFLIGHT_DECISION: { title: 'Chuyến bay lỗi, chờ quyết định bay lại', description: 'Tạo lần bay lại trên web, hoặc chuyển sang hủy đơn.', web: true },
  AWAITING_SETTLEMENT: { title: 'Chờ Owner thanh toán phần còn lại', description: 'Hóa đơn đã chốt. Kết quả được phát hành cho Owner sau khi đủ tiền.' },
}

export const captureAttemptStatusLabels: Record<CaptureAttemptStatus, string> = {
  PLANNED: 'Đã chuẩn bị', PREFLIGHT_READY: 'Đã kiểm tra trước bay', IN_FLIGHT: 'Đang bay', AWAITING_UPLOAD: 'Chờ tải dữ liệu',
  UPLOADED: 'Đã tải dữ liệu', PROCESSING: 'Đang xử lý', ACCEPTED: 'Đã chấp nhận', REFLIGHT_REQUIRED: 'Cần bay lại',
  FLIGHT_FAILED: 'Bay lỗi', CANCELLED: 'Đã hủy',
}
export const captureAttemptActionLabels: Record<string, string> = {
  CreateInitial: 'Chuẩn bị lần bay', CreateSuccessor: 'Tạo lần bay lại', MarkPreflightReady: 'Hoàn tất kiểm tra trước bay',
  InvalidatePreflight: 'Kiểm tra trước bay hết hiệu lực', StartFlight: 'Bắt đầu bay', RecordFlightCompleted: 'Kết thúc chuyến bay',
  RecordFlightFailed: 'Báo lỗi chuyến bay', MarkUploaded: 'Chốt bộ dữ liệu', ReopenUpload: 'Mở lại bộ dữ liệu đầu vào',
  ReopenApprovedUpload: 'Mở lại upload để thay bộ dữ liệu đã duyệt', StartProcessing: 'Bắt đầu xử lý', AcceptProcessing: 'Chấp nhận kết quả',
  RequireReflight: 'Yêu cầu bay lại', Cancel: 'Hủy lần bay',
}
// BE MissionStatus, JSON SNAKE_CASE_UPPER.
export const missionStatusLabels: Record<string, string> = {
  DRAFT: 'Nháp', SCHEDULED: 'Đã lên lịch', IN_FLIGHT: 'Đang bay', FLIGHT_COMPLETED: 'Đã kết thúc bay', UPLOADING: 'Đang tải dữ liệu',
  UPLOAD_FAILED: 'Tải dữ liệu lỗi', READY_FOR_PROCESSING: 'Sẵn sàng xử lý', PROCESSING: 'Đang xử lý', PROCESSING_FAILED: 'Xử lý lỗi',
  AWAITING_REVIEW: 'Chờ duyệt', COMPLETED: 'Hoàn tất', FLIGHT_FAILED: 'Bay lỗi', CANCELLED: 'Đã hủy',
}

// Tiến trình trên màn lần bay: Checklist → Bay → Kết thúc. Lấy theo trạng thái lần bay (nguồn chính) và Mission (checklist).
export type FlightStepState = 'done' | 'active' | 'todo' | 'failed'
export type FlightStep = { key: 'checklist' | 'flight' | 'end'; title: string; state: FlightStepState; detail?: string }
type MissionPreflight = { status?: string; preflightConfirmedAt?: string | null; preflightSuitableForFlight?: boolean | null } | null | undefined
const afterFlight: readonly CaptureAttemptStatus[] = ['AWAITING_UPLOAD', 'UPLOADED', 'PROCESSING', 'ACCEPTED', 'REFLIGHT_REQUIRED']
export const preflightCompleted = (mission: MissionPreflight) => !!mission?.preflightConfirmedAt
export function flightSteps(attempt: Pick<V3CaptureAttempt, 'status' | 'startedAt' | 'endedAt'>, mission: MissionPreflight): FlightStep[] {
  const { status } = attempt
  const started = !!attempt.startedAt || status === 'IN_FLIGHT' || status === 'FLIGHT_FAILED' || afterFlight.includes(status)
  const ended = afterFlight.includes(status)
  const checklistDone = started || preflightCompleted(mission)
  const unsuitable = !started && preflightCompleted(mission) && mission?.preflightSuitableForFlight === false
  const cancelled = status === 'CANCELLED'
  return [
    { key: 'checklist', title: 'Checklist trước bay', state: unsuitable ? 'failed' : checklistDone ? 'done' : cancelled ? 'todo' : 'active',
      detail: unsuitable ? 'Không phù hợp để bay' : checklistDone && !started ? 'Phù hợp để bay' : undefined },
    { key: 'flight', title: 'Bắt đầu bay', state: started ? 'done' : checklistDone && !unsuitable && !cancelled ? 'active' : 'todo' },
    { key: 'end', title: 'Kết thúc chuyến bay', state: status === 'FLIGHT_FAILED' ? 'failed' : ended ? 'done' : status === 'IN_FLIGHT' ? 'active' : 'todo',
      detail: status === 'FLIGHT_FAILED' ? 'Đã báo bay lỗi' : undefined },
  ]
}
// Thông báo cho bước kế tiếp, khi việc còn lại phải làm trên web hoặc lần bay đã kết thúc.
export function attemptFollowUp(status: CaptureAttemptStatus): { title: string; description: string; error?: boolean } | null {
  if (status === 'AWAITING_UPLOAD') return { title: 'Tải dữ liệu bay trên web', description: 'Chuyến bay đã kết thúc. Tải ảnh và log bay lên, rồi chốt bộ dữ liệu trên web.' }
  if (status === 'UPLOADED' || status === 'PROCESSING') return { title: 'Dữ liệu đang được xử lý', description: 'Theo dõi việc duyệt và xử lý dữ liệu trên web.' }
  if (status === 'ACCEPTED') return { title: 'Lần bay đã được chấp nhận', description: 'Kết quả của lần bay này đã được chấp nhận.' }
  if (status === 'FLIGHT_FAILED' || status === 'REFLIGHT_REQUIRED') return { error: true, title: status === 'FLIGHT_FAILED' ? 'Chuyến bay lỗi' : 'Cần bay lại', description: 'Tạo lần bay lại hoặc xử lý đơn trên web.' }
  if (status === 'CANCELLED') return { error: true, title: 'Lần bay đã hủy', description: 'Lần bay này không còn hiệu lực.' }
  return null
}

const activeStatuses: readonly CaptureAttemptStatus[] = ['PLANNED', 'PREFLIGHT_READY', 'IN_FLIGHT', 'AWAITING_UPLOAD', 'UPLOADED', 'PROCESSING']
export const isActiveCaptureAttempt = (attempt: Pick<V3CaptureAttempt, 'status'>) => activeStatuses.includes(attempt.status)
// BE bảo đảm mỗi đơn có tối đa một lần bay đang hoạt động; vẫn lấy lần mới nhất cho chắc.
export const activeCaptureAttempt = (attempts: readonly V3CaptureAttempt[]) =>
  attempts.filter(isActiveCaptureAttempt).sort((a, b) => b.attemptIndex - a.attemptIndex)[0] ?? null

export function v3ServiceKind(serviceCode: string | null | undefined): V3ServiceKind | null {
  const code = serviceCode?.trim().toUpperCase()
  return code === 'MAP' || code === 'COMBO' ? code : null
}
export const v3ServiceLabels: Record<V3ServiceKind, string> = { MAP: 'Bản đồ và đếm trụ', COMBO: 'Bản đồ và sàng lọc bệnh' }

// COMBO lần đầu bay hai chuyến: chuyến bản đồ trước, chuyến bệnh sau. Chuyến bệnh được lên lịch trên web
// (disease-capture-attempts) và có mappingSourceAttemptId trỏ về chuyến bản đồ. Mobile vẫn làm checklist và bay chuyến bệnh.
export const isDiseaseCaptureAttempt = (attempt: Pick<V3CaptureAttempt, 'mappingSourceAttemptId'>) => !!attempt.mappingSourceAttemptId
export const captureAttemptKindLabel = (attempt: Pick<V3CaptureAttempt, 'mappingSourceAttemptId'>) => isDiseaseCaptureAttempt(attempt) ? 'Chuyến bay bệnh' : 'Chuyến bay bản đồ'

// Khung giờ Capture đã xác nhận để chuẩn bị lần bay đầu tiên. Trả null khi chưa đủ điều kiện.
// Danh sách drone lấy từ GET v3 .../drones/available: BE tự lấy khung giờ này, kiểm tra cọc và lọc drone theo dịch vụ.
export function capturePreparationWindow(order: AssignedOrder, attempts: readonly V3CaptureAttempt[], now = Date.now()) {
  if (order.status !== 'READY_FOR_CAPTURE' || !v3ServiceKind(order.surveyServiceCode) || attempts.length !== 0 ||
      order.currentAppointmentPurpose !== 'CAPTURE' || order.currentAppointmentStatus !== 'CONFIRMED' ||
      !order.currentAppointmentId || !validVersion(order.orderVersion) || !validVersion(order.currentAppointmentVersion)) return null
  const { currentAppointmentStartAt: startAt, currentAppointmentEndAt: endAt } = order
  if (!startAt || !endAt) return null
  const start = Date.parse(startAt), end = Date.parse(endAt)
  return Number.isFinite(start) && end > start && end > now ? { startAt, endAt } : null
}

// Bắt đầu bay: đơn READY_FOR_CAPTURE, lần bay PLANNED/PREFLIGHT_READY, Mission đã lên lịch và checklist phù hợp.
export const canStartCaptureFlight = (orderStatus: string, attempt: V3CaptureAttempt | null, missionStatus: string | undefined, preflightSuitable: boolean | null | undefined) =>
  orderStatus === 'READY_FOR_CAPTURE' && !!attempt?.missionId && (attempt.status === 'PLANNED' || attempt.status === 'PREFLIGHT_READY') &&
  missionStatus === 'SCHEDULED' && preflightSuitable === true
export const canEndCaptureFlight = (orderStatus: string, attempt: V3CaptureAttempt | null) =>
  orderStatus === 'CAPTURING' && attempt?.status === 'IN_FLIGHT'

// Bắt đầu, kết thúc, báo lỗi bay qua coordinator V3. BE so phiên bản đơn và lần bay; bắt đầu bay phải nằm trong khung giờ hẹn.
export type CaptureWindowState = 'before' | 'open' | 'closed' | 'unknown'
export function captureWindowState(order: Pick<AssignedOrder, 'currentAppointmentStartAt' | 'currentAppointmentEndAt'>, now = Date.now()): CaptureWindowState {
  const start = Date.parse(order.currentAppointmentStartAt ?? ''), end = Date.parse(order.currentAppointmentEndAt ?? '')
  if (!Number.isFinite(start) || !Number.isFinite(end) || end <= start) return 'unknown'
  return now < start ? 'before' : now >= end ? 'closed' : 'open'
}
function flightExpectation(order: Pick<AssignedOrder, 'orderVersion'>, attempt: Pick<V3CaptureAttempt, 'version' | 'orderVersion'>) {
  if (!validVersion(order.orderVersion) || !validVersion(attempt.version)) throw new Error('Thiếu phiên bản đơn hoặc lần bay. Kéo xuống để tải lại.')
  // GET capture-attempts cũng trả phiên bản đơn: khác với danh sách đơn nghĩa là một trong hai đã cũ.
  if (attempt.orderVersion != null && attempt.orderVersion !== order.orderVersion) throw new Error('Dữ liệu đơn và lần bay chưa khớp. Kéo xuống để tải lại.')
  return { expectedOrderVersion: order.orderVersion, expectedAttemptVersion: attempt.version }
}
export function startFlightBody(order: Pick<AssignedOrder, 'orderVersion'>, attempt: Pick<V3CaptureAttempt, 'version' | 'orderVersion' | 'missionId'>) {
  if (!attempt.missionId) throw new Error('Lần bay chưa có nhiệm vụ. Kéo xuống để tải lại.')
  return { ...flightExpectation(order, attempt), missionId: attempt.missionId }
}
export function completeFlightBody(order: Pick<AssignedOrder, 'orderVersion'>, attempt: Pick<V3CaptureAttempt, 'version' | 'orderVersion'>, receipt: string, endedAt: string) {
  return { ...flightExpectation(order, attempt), endedAt, flightCompletedReceipt: requiredText(receipt, 'biên nhận hoàn tất bay') }
}
export function failFlightBody(order: Pick<AssignedOrder, 'orderVersion'>, attempt: Pick<V3CaptureAttempt, 'version' | 'orderVersion'>, reason: string, evidence: string, failedAt: string) {
  return { ...flightExpectation(order, attempt), failedAt, failureReason: requiredText(reason, 'lý do sự cố'), failureIncidentEvidence: requiredText(evidence, 'bằng chứng sự cố') }
}

// Checklist trước bay (route của Mission). BE: mọi điều kiện bắt buộc phải có câu trả lời, không gửi key lạ,
// chỉ được "phù hợp để bay" khi mọi câu trả lời là true, ghi chú ≤ 2000 ký tự, deviceCompletedAt theo UTC.
// Đã nộp rồi thì không nộp lại được với cùng phiên bản checklist, kể cả khi kết quả là không phù hợp.
export const canCompletePreflight = (attempt: Pick<V3CaptureAttempt, 'status' | 'missionId'> | null | undefined, mission: { status: string; preflightConfirmedAt?: string | null } | null | undefined) =>
  !!attempt?.missionId && (attempt.status === 'PLANNED' || attempt.status === 'PREFLIGHT_READY') && mission?.status === 'SCHEDULED' && !mission.preflightConfirmedAt
export const allChecklistPassed = (checklist: ActiveMissionChecklist, answers: Record<string, boolean>) =>
  checklist.items.length > 0 && checklist.items.every(item => answers[item.key] === true)
export function preflightPayload(checklist: ActiveMissionChecklist, mission: { version: number }, answers: Record<string, boolean>, suitableForFlight: boolean, notes: string) {
  if (!validVersion(mission.version)) throw new Error('Thiếu phiên bản nhiệm vụ. Kéo xuống để tải lại.')
  if (!checklist.definitionId || !Number.isInteger(checklist.versionNumber) || checklist.versionNumber < 1 || !checklist.items.length) throw new Error('Checklist chưa hợp lệ. Tải lại checklist.')
  const missing = checklist.items.find(item => typeof answers[item.key] !== 'boolean')
  if (missing) throw new Error(`Chọn Đạt hoặc Không đạt cho "${missing.prompt}".`)
  if (suitableForFlight && !allChecklistPassed(checklist, answers)) throw new Error('Chỉ chọn "Phù hợp để bay" khi mọi điều kiện đều đạt.')
  const note = notes.trim()
  if (note.length > 2000) throw new Error('Ghi chú tối đa 2000 ký tự.')
  return {
    expectedMissionVersion: mission.version, checklistDefinitionId: checklist.definitionId, checklistVersion: checklist.versionNumber,
    answers: Object.fromEntries(checklist.items.map(item => [item.key, answers[item.key]])), suitableForFlight, notes: note || null,
  }
}

// Khóa chống gửi trùng cho coordinator V3: cùng nội dung thì giữ operationId và payloadFingerprint (BE trả kết quả cũ),
// đổi nội dung thì tạo khóa mới. Fingerprint = SHA-256 hex của JSON gửi đi.
export type V3Operation = { payload: string; operationId: string; payloadFingerprint: string }
export function v3OperationFor(previous: V3Operation | null, body: unknown, uuid: () => string = randomUuid): V3Operation {
  const payload = JSON.stringify(body)
  if (previous?.payload === payload) return previous
  return { payload, operationId: uuid(), payloadFingerprint: sha256Hex(payload) }
}

export function requiredText(value: string | undefined, label: string, max = 500) {
  const text = value?.trim() ?? ''
  if (!text) throw new Error(`Nhập ${label}.`)
  if (text.length > max) throw new Error(`${label[0].toUpperCase()}${label.slice(1)} tối đa ${max} ký tự.`)
  return text
}

// Mã lỗi coordinator V3 (chữ hoa, đọc từ `title`) và lỗi checklist của Mission.
export const v3ErrorMessages: Record<string, string> = {
  COMMERCIAL_NOT_READY: 'Đơn chưa có lịch bay đã xác nhận hoặc chưa đủ tiền cọc. Kiểm tra lịch hẹn và thanh toán cọc.',
  COMMERCIAL_SNAPSHOT_MISSING: 'Đơn thiếu thông tin giá và chính sách đã chốt lúc duyệt. Liên hệ quản trị hệ thống.',
  ACTIVE_ATTEMPT_EXISTS: 'Đơn đang có một lần bay chưa kết thúc. Tải lại để tiếp tục lần bay đó.',
  ORDER_NOT_READY: 'Đơn chưa ở bước cho phép thao tác này. Tải lại để kiểm tra trạng thái.',
  DRONE_REQUIRED: 'Chọn drone cho lần bay.',
  DRONE_NOT_READY: 'Drone đã chọn không hoạt động được trong khung giờ hẹn (đang bảo trì, hết hạn đăng ký hoặc trùng lịch). Chọn drone khác.',
  DRONE_CAPABILITY_MISMATCH: 'Drone đã chọn không đủ khả năng cho dịch vụ của đơn. Chọn drone khác.',
  FOLLOW_UP_BASELINE_NOT_PINNED: 'Đơn khảo sát tiếp nối chưa gắn với bản đồ nền đã phát hành. Liên hệ quản trị hệ thống.',
  CAPTURE_PREPARE_CONFLICT: 'Không thể chuẩn bị lần bay do dữ liệu vừa thay đổi. Tải lại và thử lại.',
  CAPTURE_GATE_CLOSED: 'Ngoài khung giờ hẹn hoặc khoản cọc không còn hợp lệ. Kiểm tra lịch hẹn và thanh toán.',
  PREFLIGHT_OR_DRONE_NOT_READY: 'Cần hoàn tất checklist trước bay với kết quả phù hợp, và drone phải còn hoạt động.',
  CAPTURE_START_CONFLICT: 'Không thể bắt đầu bay do dữ liệu vừa thay đổi. Tải lại và thử lại.',
  CAPTURE_END_CONFLICT: 'Không thể kết thúc chuyến bay do dữ liệu vừa thay đổi. Tải lại và thử lại.',
  CAPTURE_FAILURE_CONFLICT: 'Không thể ghi nhận chuyến bay lỗi do dữ liệu vừa thay đổi. Tải lại và thử lại.',
  FUTURE_FLIGHT_EVIDENCE: 'Thời điểm kết thúc hoặc gặp lỗi không được ở tương lai. Kiểm tra giờ trên điện thoại.',
  CAPTURE_GRAPH_NOT_FOUND: 'Không tìm thấy lần bay hoặc nhiệm vụ gắn với đơn này. Tải lại để kiểm tra.',
  CAPTURE_VERSION_CONFLICT: 'Lần bay hoặc đơn vừa được cập nhật. Tải lại và thử lại.',
  CAPTURE_MISSION_STATE_CONFLICT: 'Trạng thái nhiệm vụ không cho phép thao tác này. Tải lại để kiểm tra.',
  APPOINTMENT_VERSION_CONFLICT: 'Lịch hẹn vừa được cập nhật. Tải lại và thử lại.',
  MANAGER_FORBIDDEN: 'Bạn không còn là Manager được phân công cho đơn này.',
  OPERATION_CONFLICT: 'Mã gửi này đã được dùng với nội dung khác. Tải lại và thử lại.',
  ORDER_NOT_FOUND: 'Không tìm thấy đơn khảo sát.',
  'CaptureAttempts.ManagerForbidden': 'Bạn không còn là Manager được phân công cho nông trại của đơn này.',
  'CaptureAttempts.Unauthorized': 'Phiên đăng nhập không hợp lệ. Hãy đăng nhập lại.',
  'CaptureAttempts.ConcurrencyConflict': 'Dữ liệu lần bay đang được cập nhật. Thử lại sau ít giây.',
  'Order.NotFound': 'Không tìm thấy đơn khảo sát V3 trong phạm vi được phân công.',
  'MissionPreflight.FarmAccessDenied': 'Bạn không được phân công hoặc chưa đủ điều kiện bay cho nông trại này.',
  'MissionPreflight.MissionNotFound': 'Nhiệm vụ bay không còn tồn tại trong phạm vi được phân công.',
  'MissionPreflight.InvalidMissionState': 'Chỉ nạp được checklist khi nhiệm vụ đang ở trạng thái Đã lên lịch.',
  'MissionPreflight.DefinitionNotConfigured': 'Chưa có checklist trước bay. Liên hệ System Admin tạo checklist.',
  'MissionPreflight.StaleChecklistDefinition': 'Checklist vừa được thay đổi. Tải lại checklist mới nhất và làm lại.',
  'MissionPreflight.MissionNotOrderBound': 'Chỉ làm checklist cho nhiệm vụ gắn với đơn khảo sát.',
  'MissionPreflight.InvalidStatus': 'Nhiệm vụ không ở trạng thái Đã lên lịch nên chưa làm checklist được.',
  'MissionPreflight.OperationPayloadConflict': 'Mã gửi này đã được dùng với nội dung khác. Tải lại và thử lại.',
  'MissionPreflight.AlreadyCompleted': 'Checklist của nhiệm vụ này đã hoàn tất và không sửa được.',
  'MissionPreflight.SuitableAnswersRequired': 'Không thể chọn "Phù hợp để bay" khi còn điều kiện chưa đạt.',
  'MissionPreflight.ConcurrentCompletion': 'Đã có một lượt hoàn tất checklist khác. Tải lại để kiểm tra.',
  'MissionPreflight.InvalidAnswers': 'Câu trả lời checklist không khớp checklist hiện hành. Tải lại checklist.',
  'Mission.VersionConflict': 'Nhiệm vụ vừa được cập nhật. Kéo xuống để tải lại rồi thử lại.',
  'Mission.ConcurrentUpdate': 'Nhiệm vụ vừa được cập nhật. Kéo xuống để tải lại rồi thử lại.',
  // Field Check-in Evidence & Policy
  FIELD_CHECKIN_POLICY_NOT_CONFIGURED: 'Hệ thống chưa cấu hình chính sách xác minh hiện trường. Liên hệ System Admin ban hành chính sách v1.',
  FIELD_CHECKIN_REQUIRED: 'Cần check-in ảnh hiện trường trên Mobile trước khi bắt đầu bay.',
  FIELD_CHECKIN_CHALLENGE_INVALID: 'Phiên chụp ảnh đã hết hạn hoặc đã sử dụng. Đang lấy mã mới — hãy chụp lại.',
  FIELD_CHECKIN_LIMIT_REACHED: 'Đã đạt số ảnh check-in tối đa cho lần bay này.',
  FARM_LOCATION_NOT_CONFIGURED: 'Nông trại chưa có ranh giới duyệt hoặc tọa độ tâm. Liên hệ System Admin cập nhật vị trí nông trại.',
  FIELD_CHECKIN_STAGE_UNSUPPORTED: 'Giai đoạn check-in chưa được hỗ trợ.',
  FIELD_CHECKIN_IMAGE_INVALID: 'Ảnh rỗng, sai định dạng JPEG/PNG hoặc vượt dung lượng cho phép.',
  FIELD_CHECKIN_HASH_MISMATCH: 'Dữ liệu ảnh bị lỗi trong quá trình tải lên (sai SHA-256). Hãy thử gửi lại.',
  FIELD_CHECKIN_TIME_SKEW: 'Thời gian thiết bị lệch quá mức cho phép so với máy chủ. Hãy bật Tự động cập nhật ngày giờ trên điện thoại.',
  FIELD_CHECKIN_CAPTURED_BEFORE_CHALLENGE: 'Ảnh được chụp trước khi mở phiên check-in. Hãy mở phiên mới và chụp lại trực tiếp từ máy ảnh.',
  FIELD_CHECKIN_MOCK_LOCATION_REJECTED: 'Phát hiện thiết bị đang bật vị trí giả lập (Mock GPS). Vui lòng tắt ứng dụng giả lập GPS rồi thử lại.',
  FIELD_CHECKIN_GPS_ACCURACY_TOO_LOW: 'Tín hiệu GPS quá yếu. Di chuyển ra khu vực thoáng và bấm Lấy lại GPS.',
  FIELD_CHECKIN_OUT_OF_RANGE: 'Vị trí chụp nằm ngoài bán kính cho phép so với nông trại.',
  // Wave 3 — Manager assignment, flight deadline, overruns & checkout
  MANAGER_ACCEPTANCE_REQUIRED: 'Bạn cần bấm Nhận đơn trước khi đề xuất lịch bay hoặc thao tác tiếp.',
  MANAGER_ASSIGNMENT_NOT_FOUND: 'Không tìm thấy bản ghi phân công Manager hiện hành cho đơn này.',
  MANAGER_ASSIGNMENT_ALREADY_ACCEPTED: 'Đơn này đã được bạn xác nhận nhận trước đó.',
  MANAGER_ASSIGNMENT_ALREADY_CHECKED_OUT: 'Đơn này đã được checkout giải phóng lịch trước đó.',
  MANAGER_DECLINE_BLOCKED_BY_APPOINTMENT: 'Không thể từ chối đơn khi đã có lịch hẹn khảo sát.',
  MANAGER_FLIGHT_DEADLINE_EXCEEDED: 'Đơn đã quá hạn hoàn thành lịch bay. Hãy gửi yêu cầu gia hạn để System Admin phê duyệt trước khi đặt lịch mới.',
  MANAGER_DEADLINE_OVERRUN_EVIDENCE_REQUIRED: 'Đơn đã quá hạn bay — cần gửi giải trình quá hạn kèm minh chứng trước khi checkout.',
  MANAGER_CHECKOUT_NOT_ALLOWED: 'Chưa thể checkout giải phóng lịch. Cần hoàn tất bay và chốt bộ dữ liệu đầu vào trước.',
  MANAGER_DEADLINE_POLICY_NOT_CONFIGURED: 'Hệ thống chưa cấu hình chính sách hạn bay Manager. Liên hệ System Admin.',
  MANAGER_OVERRUN_INVALID_EVIDENCE: 'Tệp minh chứng không hợp lệ (chỉ nhận PNG, JPEG hoặc PDF tối đa 5 MB).',
  MANAGER_OVERRUN_NOT_OVERDUE: 'Chỉ gửi giải trình quá hạn khi đơn đã vượt quá mốc hạn hoàn thành lịch bay.',
}
