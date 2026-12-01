// Đơn V3 phía Owner: GET api/v3/tenant-owner/survey-orders (V3TenantOwnerSurveyOrderItem). Lịch hiện hành có mục đích CAPTURE.
export type OwnerAppointment = {
  appointmentId: string; purpose: string; startAt: string; endAt: string; status: string; appointmentVersion: number
}
export type OwnerSurveyOrder = {
  surveyOrderId: string; orderNumber: string; farmId: string; farmName: string
  serviceCode: string; serviceName: string; status: string; orderVersion: number
  createdAt: string; updatedAt: string; currentAppointment: OwnerAppointment | null
}
export type OwnerAppointmentBody = { expectedOrderVersion: number; expectedAppointmentVersion: number }

// GET .../invoice. checkoutToken chỉ có khi còn phải trả; luôn lấy token từ lần đọc hóa đơn mới nhất.
export type OwnerSurveyInvoice = {
  orderId: string; invoiceRevisionNumber: number; verifiedBillablePoleCount: number
  pricePerPole: number; currency: string; totalAmount: number; dueAmount: number
  orderStatus: string; checkoutToken: string | null
}
// POST .../balance-checkouts
export type OwnerBalanceCheckout = {
  orderId: string; paymentId: string; invoiceRevisionId: string; invoiceRevisionNumber: number | null
  amount: number; currency: string; paymentStatus: string; redirectUrl: string | null; expiresAt: string | null
}
// Kết quả POST .../cancellation. 200: đơn đã hủy. 202: đơn đã bay nên BE chỉ ghi nhận yêu cầu hủy chờ System Admin.
export type OwnerCancellationResult = { success?: boolean; orderId: string; requestId?: string }
// POST .../cancellation (CancelV3OwnerOrderRequest)
export type OwnerCancellationBody = {
  expectedOrderVersion: number; reasonCode: 'CUSTOMER_BEFORE_CAPTURE'; reasonDescription: string; operationId: string; payloadFingerprint: string
}
