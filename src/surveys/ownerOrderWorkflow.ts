import type { OwnerAppointmentBody, OwnerBalanceCheckout, OwnerCancellationResult, OwnerSurveyInvoice, OwnerSurveyOrder } from './ownerOrderTypes'
import type { PaymentHistory } from './paymentWorkflow'

// Luồng V3 phía Owner. Quy tắc lấy theo web (AgriDrone-FE/src/features/surveys/ownerOrderWorkflow.ts, OwnerPaymentsPage.tsx).

// Bộ lọc của BE nhận tên enum (PascalCase), còn JSON trả về SCREAMING_SNAKE_CASE.
const v3Statuses = ['AWAITING_APPOINTMENT', 'AWAITING_DEPOSIT', 'READY_FOR_CAPTURE', 'CAPTURING', 'AWAITING_CAPTURE_UPLOAD', 'AWAITING_INPUT_REVIEW',
  'AWAITING_PROCESSING', 'PROCESSING', 'AWAITING_REFLIGHT_DECISION', 'AWAITING_SETTLEMENT', 'COMPLETED', 'CANCELLED']
export const ownerOrderStatusQuery: Record<string, string> = Object.fromEntries(v3Statuses.map(status =>
  [status, status.toLowerCase().split('_').map(part => part.charAt(0).toUpperCase() + part.slice(1)).join('')]))
export const ownerGuid = (value: string | null | undefined) => !!value && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value) && value !== '00000000-0000-0000-0000-000000000000'
export const validOwnerVersion = (value: number) => Number.isInteger(value) && value > 0 && value <= 4_294_967_295
export const ownerOrderFingerprint = (order: OwnerSurveyOrder) => JSON.stringify(order)
export function historyMatchesOrder(order: OwnerSurveyOrder, history: PaymentHistory | undefined) { return !!history && history.surveyOrderId.toLowerCase() === order.surveyOrderId.toLowerCase() }
export const activePaymentStatus = (status: string) => ['PENDING', 'PROCESSING', 'PAID', 'CONFIRMED', 'ADJUSTMENT_REQUIRED'].includes(status)

// Lịch hiện hành phải là lịch CAPTURE hợp lệ (lịch bay bệnh do Manager và hệ thống xử lý, Owner không thao tác).
function validAppointmentContext(order: OwnerSurveyOrder) {
  const appointment = order.currentAppointment
  return validOwnerVersion(order.orderVersion) && ownerGuid(order.surveyOrderId) && appointment?.purpose === 'CAPTURE' && ownerGuid(appointment.appointmentId) &&
    validOwnerVersion(appointment.appointmentVersion) && Number.isFinite(Date.parse(appointment.startAt)) && Date.parse(appointment.endAt) > Date.parse(appointment.startAt)
}
// Xác nhận lịch Manager đề xuất khi đơn đang chờ chốt lịch và lịch chưa hết giờ.
export function canConfirmOwnerAppointment(order: OwnerSurveyOrder, now = Date.now()) {
  return validAppointmentContext(order) && order.currentAppointment!.status === 'PROPOSED' && Date.parse(order.currentAppointment!.endAt) > now && order.status === 'AWAITING_APPOINTMENT'
}
// Xin đổi lịch khi lịch còn chờ xác nhận hoặc đã xác nhận mà chưa bay. BE còn chặn khi Manager đã chuẩn bị lần bay.
const reschedulableStatuses = ['AWAITING_APPOINTMENT', 'AWAITING_DEPOSIT', 'READY_FOR_CAPTURE']
export function canRescheduleOwnerAppointment(order: OwnerSurveyOrder) {
  return validAppointmentContext(order) && ['PROPOSED', 'CONFIRMED'].includes(order.currentAppointment!.status) && reschedulableStatuses.includes(order.status)
}
export function ownerAppointmentBody(order: OwnerSurveyOrder): OwnerAppointmentBody {
  if (!validAppointmentContext(order)) throw new Error('Thông tin đơn hoặc lịch hẹn chưa đầy đủ. Tải lại trước khi tiếp tục.')
  return { expectedOrderVersion: order.orderVersion, expectedAppointmentVersion: order.currentAppointment!.appointmentVersion }
}
export function rescheduleReason(value: string | undefined) {
  const reason = value?.trim() ?? ''
  if (!reason) throw new Error('Nhập lý do và thời gian bạn mong muốn.')
  if (reason.length > 1000) throw new Error('Lý do tối đa 1000 ký tự.')
  return reason
}

// Trả cọc: đơn chờ cọc, lịch đã xác nhận và chưa hết giờ, lịch sử thanh toán khớp đơn và chưa có khoản cọc đang chờ hoặc đã trả.
export function canInitiateOwnerDeposit(order: OwnerSurveyOrder, history: PaymentHistory | undefined, now = Date.now()) {
  return order.status === 'AWAITING_DEPOSIT' && validAppointmentContext(order) && order.currentAppointment!.status === 'CONFIRMED' &&
    Date.parse(order.currentAppointment!.endAt) > now && historyMatchesOrder(order, history) &&
    !history!.payments.some(item => item.purpose === 'ORDER_DEPOSIT' && activePaymentStatus(item.status))
}
export function ownerDepositBody(order: OwnerSurveyOrder, history: PaymentHistory | undefined, now = Date.now()) {
  if (!canInitiateOwnerDeposit(order, history, now)) throw new Error('Đơn chưa sẵn sàng trả cọc hoặc đã có giao dịch cần kiểm tra. Tải lại đơn và lịch sử thanh toán.')
  return { expectedOrderVersion: order.orderVersion }
}

// Trả phần còn lại: hóa đơn đã chốt, còn tiền phải trả và có checkoutToken. Chống trùng bằng idempotencyKey (giống web).
export function canPayOwnerBalance(order: OwnerSurveyOrder, invoice: OwnerSurveyInvoice | null | undefined) {
  return order.status === 'AWAITING_SETTLEMENT' && !!invoice && invoice.orderId.toLowerCase() === order.surveyOrderId.toLowerCase() &&
    invoice.dueAmount > 0 && !!invoice.checkoutToken
}

export const canViewOwnerInvoice = (status: string | undefined) => status === 'AWAITING_SETTLEMENT' || status === 'COMPLETED'
// Số tiền Owner đã xem và xác nhận. Trước khi tạo phiên, đọc lại hóa đơn và từ chối nếu khác số này.
export type InvoiceSnapshot = Pick<OwnerSurveyInvoice, 'invoiceRevisionNumber' | 'dueAmount' | 'currency'>
export const invoiceSnapshot = (invoice: OwnerSurveyInvoice): InvoiceSnapshot =>
  ({ invoiceRevisionNumber: invoice.invoiceRevisionNumber, dueAmount: invoice.dueAmount, currency: invoice.currency })
export function freshInvoiceForCheckout(fresh: OwnerSurveyInvoice | null, snapshot: InvoiceSnapshot) {
  if (!fresh?.checkoutToken || fresh.dueAmount <= 0 || fresh.invoiceRevisionNumber !== snapshot.invoiceRevisionNumber ||
      fresh.dueAmount !== snapshot.dueAmount || fresh.currency !== snapshot.currency) {
    throw new Error('Hóa đơn hoặc số tiền còn lại đã thay đổi. Kiểm tra lại trước khi thanh toán.')
  }
  return { ...fresh, checkoutToken: fresh.checkoutToken }
}
// Khóa chống trùng cho balance-checkouts: giữ nguyên khi phiên bản đơn và hóa đơn không đổi, để gửi lại nhận lại cùng phiên.
export type BalanceOperation = { fingerprint: string; key: string }
export function balanceOperationFor(previous: BalanceOperation | null, order: OwnerSurveyOrder, invoice: OwnerSurveyInvoice, uuid: () => string): BalanceOperation {
  const fingerprint = JSON.stringify([order.orderVersion, invoice.invoiceRevisionNumber, invoice.dueAmount, invoice.currency])
  return previous?.fingerprint === fingerprint ? previous : { fingerprint, key: uuid() }
}
export function assertBalanceCheckoutMatches(result: OwnerBalanceCheckout, order: OwnerSurveyOrder, invoice: InvoiceSnapshot) {
  if (result.orderId.toLowerCase() !== order.surveyOrderId.toLowerCase() || result.invoiceRevisionNumber !== invoice.invoiceRevisionNumber ||
      result.amount !== invoice.dueAmount || result.currency !== invoice.currency) {
    throw new Error('Phiên thanh toán không khớp hóa đơn. Kiểm tra lại trạng thái giao dịch.')
  }
  return result
}
// Chuyển phiên balance-checkout sang dạng paymentCheckoutUrl nhận (BE không trả surveyOrderId và có thể thiếu expiresAt).
export const balanceCheckoutSession = (result: OwnerBalanceCheckout) =>
  ({ surveyOrderId: result.orderId, amount: result.amount, paymentStatus: result.paymentStatus, expiresAt: result.expiresAt ?? '', redirectUrl: result.redirectUrl })

// Hủy trước khi bay: BE (CustomerBeforeCapture) từ chối khi đang bay hoặc đơn đã kết thúc; chuyến bay bệnh không hủy kiểu này.
export function canCancelBeforeCapture(order: OwnerSurveyOrder) {
  return validOwnerVersion(order.orderVersion) && order.currentAppointment?.purpose !== 'DISEASE_CAPTURE' && reschedulableStatuses.includes(order.status)
}
export function ownerCancellationPayload(order: OwnerSurveyOrder, description: string | undefined) {
  if (!canCancelBeforeCapture(order)) throw new Error('Đơn không còn hủy được ở bước này. Tải lại để kiểm tra.')
  const reasonDescription = description?.trim() ?? ''
  if (!reasonDescription) throw new Error('Nhập lý do hủy đơn.')
  if (reasonDescription.length > 500) throw new Error('Lý do hủy tối đa 500 ký tự.')
  return { expectedOrderVersion: order.orderVersion, reasonCode: 'CUSTOMER_BEFORE_CAPTURE' as const, reasonDescription }
}

// App chỉ cho hủy trước khi bay. 202 (đã ghi nhận yêu cầu hủy chờ Admin) chỉ xảy ra khi đơn vừa chuyển sang bay lúc Owner đang mở màn.
export function ownerCancellationOutcome(result: OwnerCancellationResult, orderId: string): 'cancelled' | 'requested' {
  if (result.orderId?.toLowerCase() !== orderId.toLowerCase()) throw new Error('Chưa xác nhận được kết quả hủy. Tải lại đơn khảo sát.')
  if (result.success) return 'cancelled'
  if (result.requestId) return 'requested'
  throw new Error('Chưa xác nhận được kết quả hủy. Tải lại đơn khảo sát.')
}

export const ownerErrorMessages: Record<string, string> = {
  OWNER_FORBIDDEN: 'Chỉ chủ đơn vị đang hoạt động mới được hủy đơn trước khi bay.',
  ADMIN_DECISION_REQUIRED: 'Đơn đã bay nên cần System Admin quyết định hủy.',
  CANCELLATION_VERSION_CONFLICT: 'Đơn đã kết thúc hoặc vừa được cập nhật. Tải lại và kiểm tra.',
  CANCELLATION_CONFLICT: 'Không thể hủy đơn do dữ liệu vừa thay đổi. Tải lại và thử lại.',
  CAPTURE_IN_FLIGHT: 'Lần bay đang diễn ra. Chờ chuyến bay kết thúc an toàn rồi mới hủy.',
  REFUND_RECONCILIATION_HOLD: 'Tiền của đơn đang chờ đối soát nên chưa thể hủy.',
  OPERATION_CONFLICT: 'Mã gửi này đã được dùng với nội dung khác. Tải lại và thử lại.',
  ORDER_NOT_FOUND: 'Không tìm thấy đơn khảo sát.',
  'Cancellation.PolicyDoesNotPermitRefund': 'Chính sách hủy của đơn không cho hoàn tiền khi hủy trước khi bay, nên chưa hủy được. Liên hệ quản trị hệ thống.',
  PINNED_POLICY_NOT_FOUND: 'Đơn thiếu chính sách hủy đã chốt. Liên hệ quản trị hệ thống.',
  'Invoice.NotFound': 'Đơn chưa có hóa đơn.',
  'Payment.ProviderUnavailable': 'Cổng thanh toán đang tạm gián đoạn. Thử lại sau ít phút.',
  'Payment.ActivePaymentExists': 'Đơn đang có một giao dịch chờ xử lý. Kiểm tra trạng thái trước khi tạo phiên mới.',
  'Payment.OrderNotReady': 'Đơn chưa ở bước thanh toán phần còn lại. Tải lại để kiểm tra.',
  'Checkout.UncertainProviderOutcome': 'Chưa xác định được kết quả từ cổng thanh toán. Chờ ít phút rồi kiểm tra trạng thái giao dịch.',
  'Payment.ProviderOutcomeUncertain': 'Chưa xác định được kết quả từ cổng thanh toán. Chờ ít phút rồi kiểm tra trạng thái giao dịch.',
  'BalanceCheckout.CheckoutTokenExpired': 'Phiên hóa đơn đã hết hạn. Tải lại hóa đơn rồi thử lại.',
  'BalanceCheckout.CheckoutTokenInvalid': 'Hóa đơn đã thay đổi. Tải lại hóa đơn rồi thử lại.',
  'BalanceCheckout.CheckoutTokenOrderMismatch': 'Hóa đơn không khớp đơn này. Tải lại để kiểm tra.',
  'BalanceCheckout.CheckoutTokenActorMismatch': 'Phiên hóa đơn thuộc tài khoản khác. Đăng nhập lại bằng tài khoản chủ đơn vị.',
  'BalanceCheckout.Conflict': 'Phiên thanh toán vừa thay đổi. Tải lại rồi thử lại.',
}
