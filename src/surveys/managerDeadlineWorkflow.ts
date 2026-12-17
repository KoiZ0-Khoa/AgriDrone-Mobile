import type {
  ManagerDeadlineOverrunKind,
  ManagerDeadlineOverrunReasonCode,
  SubmitManagerDeadlineOverrunBody,
} from './managerDeadlineApi'

export function normalizeEnumCode(value: string | null | undefined): string {
  if (!value) return ''
  const trimmed = value.trim()
  if (!trimmed) return ''
  if (trimmed.includes('_') || trimmed === trimmed.toUpperCase()) return trimmed.toUpperCase()
  return trimmed.replace(/([a-z0-9])([A-Z])/g, '$1_$2').toUpperCase()
}

export const assignmentStatusLabels: Record<string, string> = {
  ASSIGNED: 'Chờ nhận đơn',
  ACCEPTED: 'Đã nhận đơn',
  REJECTED: 'Đã từ chối',
  CHECKED_OUT: 'Đã giải phóng lịch',
  REASSIGNED: 'Đã chuyển người phụ trách',
  CANCELLED: 'Đã hủy',
}

export const assignmentStatusLabel = (status: string | null | undefined) => {
  const key = normalizeEnumCode(status)
  return assignmentStatusLabels[key] ?? (status || 'Chưa áp dụng')
}

export const overrunKindLabels: Record<ManagerDeadlineOverrunKind, string> = {
  EXTENSION_REQUEST: 'Xin gia hạn hạn bay',
  OVERRUN_EXPLANATION: 'Giải trình quá hạn bay',
}

export const overrunReviewStatusLabels: Record<string, string> = {
  PENDING_ADMIN_REVIEW: 'Chờ quản trị viên xem xét',
  APPROVED: 'Đã chấp thuận',
  REJECTED: 'Đã từ chối / Ghi nhận vi phạm hạn',
}

export const overrunReasonCodeLabels: Record<ManagerDeadlineOverrunReasonCode, string> = {
  WEATHER_ADVERSE: 'Thời tiết bất lợi (mưa lớn, gió mạnh)',
  CUSTOMER_RESCHEDULE: 'Khách hàng yêu cầu đổi lịch',
  EQUIPMENT_INCIDENT: 'Sự cố thiết bị / drone',
  AIRSPACE_RESTRICTION: 'Hạn chế vùng bay / cấp phép bay',
  SITE_ACCESS_BLOCKED: 'Không thể tiếp cận khu vực vườn',
  OTHER_VERIFIED: 'Lý do chính đáng khác (có minh chứng)',
}

export const overrunReasonCodes = Object.keys(overrunReasonCodeLabels) as ManagerDeadlineOverrunReasonCode[]

export const MAX_OVERRUN_EVIDENCE_BYTES = 5 * 1024 * 1024

export function validateSubmitOverrunBody(body: SubmitManagerDeadlineOverrunBody): string | null {
  if (body.kind !== 'EXTENSION_REQUEST' && body.kind !== 'OVERRUN_EXPLANATION') {
    return 'Chọn loại hồ sơ (Xin gia hạn hoặc Giải trình quá hạn).'
  }
  if (!overrunReasonCodes.includes(body.reasonCode)) {
    return 'Chọn mã lý do hợp lệ.'
  }
  const desc = body.reasonDescription.trim()
  if (desc.length < 10 || desc.length > 1000) {
    return 'Mô tả lý do cần từ 10 đến 1000 ký tự.'
  }
  const summary = body.evidenceSummary.trim()
  if (summary.length < 5 || summary.length > 300) {
    return 'Tóm tắt minh chứng cần từ 5 đến 300 ký tự.'
  }
  if (!body.evidenceReference.trim()) {
    return 'Cần tải ảnh minh chứng lên trước khi gửi.'
  }
  if (body.kind === 'EXTENSION_REQUEST') {
    if (body.requestedExtensionDays == null || !Number.isInteger(body.requestedExtensionDays) || body.requestedExtensionDays < 1 || body.requestedExtensionDays > 90) {
      return 'Số ngày xin gia hạn phải là số nguyên từ 1 đến 90.'
    }
  }
  return null
}

export function formatOverdueDuration(minutes: number): string {
  if (!Number.isFinite(minutes) || minutes <= 0) return 'Trong hạn'
  const days = Math.floor(minutes / (24 * 60))
  const hours = Math.floor((minutes % (24 * 60)) / 60)
  const mins = Math.floor(minutes % 60)
  if (days > 0) return `Quá hạn ${days} ngày ${hours} giờ`
  if (hours > 0) return `Quá hạn ${hours} giờ ${mins} phút`
  return `Quá hạn ${mins} phút`
}
