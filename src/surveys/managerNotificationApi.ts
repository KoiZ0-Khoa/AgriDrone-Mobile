import { request } from '../api/client'

export type ManagerNotification = {
  id: string; title: string; message: string; farmName: string | null; createdAt: string; isRead: boolean
  target: { type: string; orderId?: string | null } | null
}
type NotificationPage = { items: ManagerNotification[]; nextCursor: string | null }
const root = '/api/notifications'

export function getManagerNotifications(token: string, cursor: string | null, signal?: AbortSignal) {
  const params = new URLSearchParams({ pageSize: '20', unreadOnly: 'false' })
  if (cursor) params.set('cursor', cursor)
  return request<NotificationPage>(root + '?' + params.toString(), { token, signal })
}
export const getUnreadCount = (token: string, signal?: AbortSignal) => request<{ unreadCount: number }>(root + '/unread-count', { token, signal })
export const markNotificationRead = (token: string, id: string) =>
  request<void>(root + '/' + encodeURIComponent(id) + '/read', { method: 'PATCH', token })
export const markAllNotificationsRead = (token: string) => request<void>(root + '/read-all', { method: 'POST', token })

export function managerNotificationOrderId(target: ManagerNotification['target']) {
  return target && ['SURVEY_ORDER', 'QUALITY_REFUND'].includes(target.type)
    && target.orderId && /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(target.orderId) ? target.orderId.toLowerCase() : null
}
