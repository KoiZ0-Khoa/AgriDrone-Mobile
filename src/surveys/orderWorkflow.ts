import type { AppointmentBody, AssignedOrder, CaptureAppointmentBody, OrderScope } from './orderTypes'
import type { Polygon as GeoJsonPolygon } from '../api/types'
import type { OrthophotoBody } from './orderTypes'
import { validGuid } from './baseMapWorkflow'
import { vietnamDateTime } from './schedule'

export const orderStatusLabels: Record<string, string> = {
  AWAITING_BASELINE_DEPOSIT: 'Chờ thanh toán cọc bản đồ nền',
  PENDING_BOUNDARY_VERIFICATION: 'Chờ xác minh ranh giới', AWAITING_BASELINE_APPOINTMENT: 'Chờ lịch khảo sát bản đồ',
  AWAITING_BOUNDARY_CAPTURE: 'Chờ thu thập ranh giới', BASELINE_READY: 'Sẵn sàng bay bản đồ', BASELINE_IN_PROGRESS: 'Đang bay bản đồ', AWAITING_BASELINE_REVIEW: 'Chờ duyệt bản đồ',
  AWAITING_PRICING: 'Chờ xác nhận số trụ và giá', AWAITING_PAID_APPOINTMENT: 'Chờ lịch dịch vụ', AWAITING_PAYMENT: 'Chờ thanh toán', READY_FOR_PAID_SERVICE: 'Sẵn sàng dịch vụ', IN_PROGRESS: 'Đang thực hiện', PENDING_REVIEW: 'Chờ duyệt kết quả', COMPLETED: 'Hoàn tất', CANCELLED: 'Đã hủy',
  AWAITING_APPOINTMENT: 'Chờ lịch khảo sát', AWAITING_DEPOSIT: 'Chờ thanh toán cọc', READY_FOR_CAPTURE: 'Sẵn sàng khảo sát', CAPTURING: 'Đang chụp ảnh', AWAITING_CAPTURE_UPLOAD: 'Chờ tải ảnh', AWAITING_INPUT_REVIEW: 'Chờ duyệt ảnh', AWAITING_PROCESSING: 'Chờ xử lý ảnh', PROCESSING: 'Đang xử lý ảnh', AWAITING_REFLIGHT_DECISION: 'Chờ quyết định bay lại', AWAITING_SETTLEMENT: 'Chờ thanh toán phần còn lại',
}
export const orderStatusLabel = (status: string) => orderStatusLabels[status] ?? 'Đang cập nhật trạng thái'
export const appointmentStatusLabels: Record<string, string> = { PROPOSED: 'Chờ xác nhận', CONFIRMED: 'Đã xác nhận', RESCHEDULE_REQUESTED: 'Chờ lịch mới', SUPERSEDED: 'Đã có lịch thay thế', CANCELLED: 'Đã hủy' }
export const surveyServiceLabels: Record<string, string> = { PLANT_HEALTH: 'Sức khỏe cây', HARVEST_READINESS: 'Độ sẵn sàng thu hoạch' }
const captureOrderStatuses = new Set([
  'AWAITING_APPOINTMENT', 'AWAITING_DEPOSIT', 'READY_FOR_CAPTURE', 'CAPTURING', 'AWAITING_CAPTURE_UPLOAD',
  'AWAITING_INPUT_REVIEW', 'AWAITING_PROCESSING', 'PROCESSING', 'AWAITING_REFLIGHT_DECISION', 'AWAITING_SETTLEMENT',
])

export function isCaptureOrder(order: AssignedOrder) {
  return order.currentAppointmentPurpose === 'CAPTURE' || captureOrderStatuses.has(order.status)
}

export function validVersion(value: number | null | undefined): value is number {
  return typeof value === 'number' && Number.isInteger(value) && value > 0 && value <= 4_294_967_295
}

export function canProposeCaptureAppointment(order: AssignedOrder) {
  if (order.assignmentStatus === 'ASSIGNED') return false
  if (order.status !== 'AWAITING_APPOINTMENT' || !validGuid(order.surveyOrderId) || !validVersion(order.orderVersion)) return false
  if (order.currentAppointmentId === null) return order.currentAppointmentVersion === null && order.currentAppointmentStatus === null && order.currentAppointmentPurpose == null
  return validGuid(order.currentAppointmentId) && validVersion(order.currentAppointmentVersion) &&
    order.currentAppointmentPurpose === 'CAPTURE' && order.currentAppointmentStatus === 'RESCHEDULE_REQUESTED'
}

export function captureAppointmentBody(order: AssignedOrder, date: string, now = Date.now()): CaptureAppointmentBody {
  if (!canProposeCaptureAppointment(order)) throw new Error('Đơn hoặc lịch đã thay đổi. Tải lại trước khi đề xuất lịch.')
  const scheduledDate = date.trim()
  if (!/^\d{4}-\d{2}-\d{2}$/.test(scheduledDate) || scheduledDate.startsWith('0000-') || scheduledDate === '9999-12-31') throw new Error('Nhập ngày khảo sát theo định dạng YYYY-MM-DD.')
  const dayEnd = Date.parse(vietnamDateTime(scheduledDate, '00:00')) + 24 * 60 * 60_000
  if (dayEnd <= now + 5 * 60_000) throw new Error('Ngày khảo sát đã hết thời gian. Chọn ngày khác.')
  return { scheduledDate, expectedOrderVersion: order.orderVersion, expectedCurrentAppointmentId: order.currentAppointmentId, expectedCurrentAppointmentVersion: order.currentAppointmentVersion }
}
export const baselineStageNotices: Record<string, { type: 'info' | 'warning'; title: string; description: string }> = {
  AWAITING_BASELINE_DEPOSIT: { type: 'info', title: 'Chờ Owner thanh toán cọc bản đồ nền', description: 'Sau khi khoản cọc được xác nhận, đơn chuyển sang bước chuẩn bị bay khảo sát bản đồ nền.' },
  BASELINE_READY: { type: 'info', title: 'Đơn đã chuyển sang bước chuẩn bị bay bản đồ nền', description: 'Kiểm tra lịch hẹn, điều kiện vận hành và phạm vi khảo sát dự kiến trước khi thực hiện chuyến bay. Ranh giới chính thức sẽ được xác lập từ ảnh trực giao sau chuyến bay.' },
  BASELINE_IN_PROGRESS: { type: 'info', title: 'Đang khảo sát và xử lý ảnh bản đồ nền', description: 'Khi ảnh trực giao đã sẵn sàng để xét duyệt, Manager sẽ xác minh ranh giới của nông trại.' },
  AWAITING_BASELINE_REVIEW: { type: 'info', title: 'Chờ xác minh ranh giới từ ảnh trực giao', description: 'Đối chiếu ảnh đã xử lý, xác nhận bốn góc ranh giới, rồi kiểm tra các trụ và ngoại lệ trước khi công bố bản đồ nền.' },
  AWAITING_BOUNDARY_CAPTURE: { type: 'warning', title: 'Đơn thuộc quy trình thu thập ranh giới cũ', description: 'Các điểm GNSS đã lưu được giữ trong lịch sử. Liên hệ quản trị hệ thống để tiếp tục đơn theo quy trình xác lập ranh giới từ ảnh trực giao.' },
}
export function matchingOrderSnapshot(order: AssignedOrder, scope: OrderScope) {
  return order.surveyOrderId === scope.surveyOrderId && order.farmId === scope.farmId && order.tenantId === scope.tenantId && order.orderVersion === scope.orderVersion && order.status === scope.orderStatus && order.requiresBaselineMapping === scope.requiresBaselineMapping && Number.isSafeInteger(scope.orderVersion) && scope.orderVersion > 0
}

export function appointmentBody(order: AssignedOrder, scope: OrderScope, start: string, end: string, now = Date.now()): AppointmentBody {
  if (!matchingOrderSnapshot(order, scope)) throw new Error('Dữ liệu đơn không đồng nhất hoặc thiếu version. Tải lại trước khi đề xuất lịch.')
  const purpose = scope.orderStatus === 'AWAITING_BASELINE_APPOINTMENT' && scope.requiresBaselineMapping ? 'BASELINE_MAPPING' : scope.orderStatus === 'AWAITING_PAID_APPOINTMENT' ? 'PAID_SERVICE' : null
  if (!purpose) throw new Error('Trạng thái đơn chưa cho phép đề xuất lịch.')
  if (order.currentAppointmentId && (order.currentAppointmentStatus !== 'RESCHEDULE_REQUESTED' || !Number.isSafeInteger(order.currentAppointmentVersion) || order.currentAppointmentVersion! < 1)) throw new Error('Đơn đã có lịch đang hoạt động hoặc thiếu version lịch. Tải lại để kiểm tra.')
  if (!order.currentAppointmentId && order.currentAppointmentVersion !== null) throw new Error('Dữ liệu lịch không đồng nhất. Tải lại trước khi tiếp tục.')
  const startMs = Date.parse(start), endMs = Date.parse(end)
  if (!Number.isFinite(startMs) || !Number.isFinite(endMs) || startMs <= now || endMs <= startMs) throw new Error('Chọn thời gian bắt đầu trong tương lai và kết thúc sau bắt đầu.')
  return { purpose, proposedStartAt: new Date(startMs).toISOString(), proposedEndAt: new Date(endMs).toISOString(), expectedOrderVersion: scope.orderVersion, expectedCurrentAppointmentId: order.currentAppointmentId, expectedCurrentAppointmentVersion: order.currentAppointmentVersion }
}

export function polygonFromPoints(points: { longitude: number; latitude: number }[], interiorRings: number[][][] = []): GeoJsonPolygon {
  if (points.length < 3 || points.some(point => !Number.isFinite(point.longitude) || !Number.isFinite(point.latitude) || point.longitude < -180 || point.longitude > 180 || point.latitude < -90 || point.latitude > 90)) throw new Error('Nhập ít nhất ba điểm ranh giới với kinh độ, vĩ độ hợp lệ.')
  const coordinates = points.map(point => [point.longitude, point.latitude])
  if (new Set(coordinates.map(point => point.join(','))).size < 3) throw new Error('Ranh giới cần ít nhất ba điểm khác nhau.')
  const first = coordinates[0], last = coordinates.at(-1)!
  if (first[0] !== last[0] || first[1] !== last[1]) coordinates.push([...first])
  return { type: 'Polygon', coordinates: [coordinates, ...interiorRings] }
}

export function orthophotoBody(scope: OrderScope, points: { longitude: number; latitude: number }[], reason?: string, evidenceReference?: string): OrthophotoBody {
  if (!Number.isSafeInteger(scope.orderVersion) || scope.orderVersion < 1 || !['AWAITING_BASELINE_REVIEW', 'PENDING_BOUNDARY_VERIFICATION'].includes(scope.orderStatus)) throw new Error('Trạng thái đơn hoặc phiên bản chưa cho phép đánh dấu ranh giới trên ảnh trực giao.')
  polygonFromPoints(points)
  if (points.length !== 4 || new Set(points.map(p => `${p.longitude},${p.latitude}`)).size !== 4) throw new Error('Cần đúng bốn góc khác nhau, theo thứ tự quanh nông trại.')
  return { expectedOrderVersion: scope.orderVersion, corners: points.map((point, index) => ({ sequence: index + 1, ...point })), reason: reason?.trim() || null, evidenceReference: evidenceReference?.trim() || null }
}
