import { randomUuid, sha256Hex } from './sha256'
import type { AssignedOrder } from './orderTypes'
import type { CaptureAttemptStatus, V3CaptureAttempt, V3OrderStatus, V3ServiceKind } from './v3Types'

// Luồng bay V3 cho Manager trên Mobile. Quy tắc lấy theo web (AgriDrone-FE/src/features/surveys/v3Workflow.ts, orderWorkflow.ts).

export const v3OrderStatusLabels: Record<V3OrderStatus, string> = {
  AWAITING_APPOINTMENT: 'Chờ chốt lịch bay', AWAITING_DEPOSIT: 'Chờ thanh toán cọc', READY_FOR_CAPTURE: 'Sẵn sàng bay', CAPTURING: 'Đang bay',
  AWAITING_CAPTURE_UPLOAD: 'Chờ tải dữ liệu bay', AWAITING_INPUT_REVIEW: 'Chờ duyệt dữ liệu đầu vào', AWAITING_PROCESSING: 'Chờ xử lý dữ liệu',
  PROCESSING: 'Đang xử lý và duyệt kết quả', AWAITING_REFLIGHT_DECISION: 'Chờ quyết định bay lại', AWAITING_SETTLEMENT: 'Chờ thanh toán phần còn lại',
  COMPLETED: 'Hoàn tất', CANCELLED: 'Đã hủy',
}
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
export const isV3OrderStatus = (status: string): status is V3OrderStatus => Object.hasOwn(v3OrderStatusLabels, status)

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
export const missionStatusLabels: Record<string, string> = {
  DRAFT: 'Nháp', SCHEDULED: 'Đã lên lịch', IN_PROGRESS: 'Đang bay', FLIGHT_COMPLETED: 'Đã kết thúc bay', UPLOADING: 'Đang tải dữ liệu',
  UPLOAD_FAILED: 'Tải dữ liệu lỗi', READY_FOR_PROCESSING: 'Sẵn sàng xử lý', PROCESSING: 'Đang xử lý', PROCESSING_FAILED: 'Xử lý lỗi',
  AWAITING_REVIEW: 'Chờ duyệt', COMPLETED: 'Hoàn tất', FAILED: 'Bay lỗi', CANCELLED: 'Đã hủy',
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
export const isV3Order = (order: Pick<AssignedOrder, 'status' | 'surveyServiceCode'>) => isV3OrderStatus(order.status) && v3ServiceKind(order.surveyServiceCode) !== null

// MAP cần BASELINE_MAPPING; COMBO cần thêm PLANT_HEALTH (coordinator kiểm lại khi tạo lần bay).
export function droneSupportsService(capabilities: readonly string[] | null | undefined, kind: V3ServiceKind | null) {
  if (!kind) return false
  const values = new Set((capabilities ?? []).map(value => value.toUpperCase()))
  return values.has('BASELINE_MAPPING') && (kind === 'MAP' || values.has('PLANT_HEALTH'))
}

export const validVersion = (value: unknown): value is number => typeof value === 'number' && Number.isSafeInteger(value) && value > 0

// Khung giờ Capture đã xác nhận để chuẩn bị lần bay đầu tiên. Trả null khi chưa đủ điều kiện.
export function capturePreparationWindow(order: AssignedOrder, attempts: readonly V3CaptureAttempt[], now = Date.now()) {
  if (order.status !== 'READY_FOR_CAPTURE' || !v3ServiceKind(order.surveyServiceCode) || attempts.length !== 0 ||
      order.currentAppointmentPurpose !== 'CAPTURE' || order.currentAppointmentStatus !== 'CONFIRMED' ||
      !order.currentAppointmentId || !validVersion(order.orderVersion) || !validVersion(order.currentAppointmentVersion)) return null
  const { currentAppointmentStartAt: startAt, currentAppointmentEndAt: endAt } = order
  if (!startAt || !endAt) return null
  const start = Date.parse(startAt), end = Date.parse(endAt)
  return Number.isFinite(start) && end > start && end > now ? { startAt, endAt } : null
}

export function canRecordCaptureNoShow(order: AssignedOrder, attempts: readonly V3CaptureAttempt[]) {
  return order.status === 'READY_FOR_CAPTURE' && !!v3ServiceKind(order.surveyServiceCode) && attempts.length === 0 &&
    order.currentAppointmentPurpose !== 'DISEASE_CAPTURE' && order.currentAppointmentStatus === 'CONFIRMED' &&
    !!order.currentAppointmentId && validVersion(order.orderVersion) && validVersion(order.currentAppointmentVersion)
}

// Bắt đầu bay: đơn READY_FOR_CAPTURE, lần bay PLANNED/PREFLIGHT_READY, Mission đã lên lịch và checklist phù hợp.
export const canStartCaptureFlight = (orderStatus: string, attempt: V3CaptureAttempt | null, missionStatus: string | undefined, preflightSuitable: boolean | null | undefined) =>
  orderStatus === 'READY_FOR_CAPTURE' && !!attempt?.missionId && (attempt.status === 'PLANNED' || attempt.status === 'PREFLIGHT_READY') &&
  missionStatus === 'SCHEDULED' && preflightSuitable === true
export const canEndCaptureFlight = (orderStatus: string, attempt: V3CaptureAttempt | null) =>
  orderStatus === 'CAPTURING' && attempt?.status === 'IN_FLIGHT'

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
  NO_SHOW_TIME_INVALID: 'Thời điểm báo vắng mặt phải từ giờ bắt đầu lịch hẹn tới hiện tại.',
  NO_SHOW_CONFLICT: 'Không thể ghi nhận vắng mặt do dữ liệu vừa thay đổi. Tải lại và thử lại.',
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
}
