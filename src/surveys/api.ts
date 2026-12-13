import { ApiError, request } from '../api/client'
import type { AssignedFarm, Intake, Page, PublicService } from './types'
import type { Appointment, AppointmentBody, AssignedOrder, CaptureAppointmentBody, OrderScope, OrthophotoBody, PaymentSession } from './orderTypes'
import type { OwnerAppointmentBody, OwnerBalanceCheckout, OwnerCancellationBody, OwnerCancellationResult, OwnerSurveyInvoice, OwnerSurveyOrder } from './ownerOrderTypes'
import { ownerOrderStatusQuery } from './ownerOrderWorkflow'
import type { PaymentHistory } from './paymentWorkflow'

const manager = '/api/system-manager/survey-orders', owner = '/api/tenant-owner/survey-orders', ownerV3 = '/api/v3/tenant-owner/survey-orders', id = encodeURIComponent
export const getAssignedFarms = (token: string, signal?: AbortSignal) => request<AssignedFarm[]>('/api/system-manager/farms', { token, signal })
export async function getAssignedOrders(token: string, page = 1, signal?: AbortSignal) {
  const result = await request<Page<AssignedOrder>>(`${manager}?pageNumber=${page}&pageSize=20`, { token, signal })
  return { ...result, items: result.items.map(item => ({ ...item, currentAppointmentStatus: item.currentAppointmentStatus === 'RESCHEDULEREQUESTED' ? 'RESCHEDULE_REQUESTED' : item.currentAppointmentStatus })) }
}
export async function getAssignedOrder(token: string, orderId: string, signal?: AbortSignal) {
  let pageNumber = 1
  while (true) {
    const page = await getAssignedOrders(token, pageNumber, signal)
    const found = page.items.find(item => item.surveyOrderId.toLowerCase() === orderId.toLowerCase())
    if (found) return found
    if (!page.hasNextPage) return null
    pageNumber++
  }
}
export const getOrderScope = (token: string, orderId: string, signal?: AbortSignal) => request<OrderScope>(`${manager}/${id(orderId)}/boundary-scope`, { token, signal })
export const proposeAppointment = (token: string, orderId: string, body: AppointmentBody) => request<Appointment>(`${manager}/${id(orderId)}/appointments`, { token, method: 'POST', body })
export const proposeCaptureAppointment = (token: string, orderId: string, body: CaptureAppointmentBody) => request<Appointment>(`/api/v3/system-manager/survey-orders/${id(orderId)}/capture-appointments`, { token, method: 'POST', body })
export const markOrthophotoCorners = (token: string, orderId: string, body: OrthophotoBody) => request(`${manager}/${id(orderId)}/farm-boundary/mark-orthophoto-corners`, { token, method: 'POST', body })
export const confirmPoleCount = (token: string, orderId: string, body: { expectedOrderVersion: number; expectedFarmBaseMapVersionId: string; evidenceReference: string | null }) => request(`${manager}/${id(orderId)}/pole-count/confirm`, { token, method: 'POST', body })
// Owner V3: api/v3/tenant-owner/survey-orders. Lịch sử thanh toán vẫn dùng route cũ (web cũng vậy), trả cả ORDER_DEPOSIT và FINAL_BALANCE.
export function getOwnerOrders(token: string, page = 1, status = '', signal?: AbortSignal) {
  const params = new URLSearchParams({ pageNumber: String(page), pageSize: '20' })
  if (status) {
    if (!ownerOrderStatusQuery[status]) throw new Error('Trạng thái lọc đơn không hợp lệ.')
    params.set('status', ownerOrderStatusQuery[status])
  }
  return request<Page<OwnerSurveyOrder>>(`${ownerV3}?${params}`, { token, signal })
}
export async function getOwnerOrder(token: string, orderId: string, signal?: AbortSignal) {
  const result = await request<OwnerSurveyOrder>(`${ownerV3}/${id(orderId)}`, { token, signal })
  if (result.surveyOrderId.toLowerCase() !== orderId.toLowerCase()) throw new Error('Thông tin đơn không khớp yêu cầu. Tải lại để kiểm tra.')
  return result
}
const ownerAppointment = (orderId: string, appointmentId: string) => `${ownerV3}/${id(orderId)}/capture-appointments/${id(appointmentId)}`
export const confirmOwnerAppointment = (token: string, orderId: string, appointmentId: string, body: OwnerAppointmentBody) => request<Appointment>(`${ownerAppointment(orderId, appointmentId)}/confirm`, { token, method: 'POST', body })
export const requestOwnerReschedule = (token: string, orderId: string, appointmentId: string, body: OwnerAppointmentBody & { reason: string }) => request<Appointment>(`${ownerAppointment(orderId, appointmentId)}/request-reschedule`, { token, method: 'POST', body })
export async function getPaymentHistory(token: string, orderId: string, signal?: AbortSignal) {
  const result = await request<PaymentHistory>(`${owner}/${id(orderId)}/payments`, { token, signal })
  if (result.surveyOrderId.toLowerCase() !== orderId.toLowerCase()) throw new Error('Lịch sử thanh toán không khớp đơn.')
  return result
}
export async function initiateDepositCheckout(token: string, orderId: string, body: { expectedOrderVersion: number }) {
  const payment = await request<PaymentSession>(`${ownerV3}/${id(orderId)}/deposit-checkouts`, { token, method: 'POST', body })
  // BE có thể trả appointmentId rỗng (GUID 0) và đặt lịch ở paidServiceAppointmentId; lấy giá trị hợp lệ đầu tiên.
  return { ...payment, appointmentId: [payment.appointmentId, payment.paidServiceAppointmentId].find(value => value && value !== '00000000-0000-0000-0000-000000000000') ?? null }
}
// 404 Invoice.NotFound nghĩa là đơn chưa có hóa đơn.
export async function getOwnerInvoice(token: string, orderId: string, signal?: AbortSignal) {
  try {
    const invoice = await request<OwnerSurveyInvoice>(`${ownerV3}/${id(orderId)}/invoice`, { token, signal })
    if (invoice.orderId.toLowerCase() !== orderId.toLowerCase()) throw new Error('Hóa đơn không khớp với đơn khảo sát.')
    return invoice
  } catch (error) {
    if (error instanceof ApiError && error.status === 404 && error.code === 'Invoice.NotFound') return null
    throw error
  }
}
export const createOwnerBalanceCheckout = (token: string, orderId: string, checkoutToken: string, idempotencyKey: string) =>
  request<OwnerBalanceCheckout>(`${ownerV3}/${id(orderId)}/balance-checkouts`, { token, method: 'POST', body: { checkoutToken, idempotencyKey } })
export const cancelOwnerOrder = (token: string, orderId: string, body: OwnerCancellationBody) =>
  request<OwnerCancellationResult>(`${ownerV3}/${id(orderId)}/cancellation`, { token, method: 'POST', body })
export const getPublicServices = (signal?: AbortSignal) => request<PublicService[]>('/api/public/survey-services', { signal })
export const submitSurveyRequest = (token: string, farmId: string | undefined, body: Intake, key: string) => request<{ id: string }>(farmId ? `/api/tenant-owner/farms/${id(farmId)}/survey-requests` : '/api/tenant-owner/survey-requests/new-farm', { token, method: 'POST', headers: { 'Idempotency-Key': key }, body })
export const submitPublicRequest = (body: Intake & { tenantCode?: string | null; tenantName: string; applicantName: string; applicantEmail: string; applicantPhone: string }, key: string) => request<{ id: string }>('/api/public/survey-requests', { method: 'POST', credentials: 'include', headers: { 'Idempotency-Key': key }, body })
