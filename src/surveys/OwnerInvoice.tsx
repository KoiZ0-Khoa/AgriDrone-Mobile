import { useRef, useState } from 'react'
import { useMutation, useQuery } from '@tanstack/react-query'
import { Text, View } from 'react-native'
import * as Linking from 'expo-linking'
import { ApiError, errorMessage } from '../api/client'
import { Button, Detail, Loading, Notice } from '../ui/components'
import { ui } from '../ui/theme'
import { createOwnerBalanceCheckout, getOwnerInvoice } from './api'
import { dateTime } from './components'
import type { OwnerBalanceCheckout, OwnerSurveyOrder } from './ownerOrderTypes'
import { assertBalanceCheckoutMatches, balanceCheckoutSession, balanceOperationFor, canPayOwnerBalance, canViewOwnerInvoice, freshInvoiceForCheckout, invoiceSnapshot, ownerErrorMessages, type BalanceOperation, type InvoiceSnapshot } from './ownerOrderWorkflow'
import { money, paymentCheckoutUrl } from './paymentWorkflow'
import { randomUuid } from './sha256'

export const ownerInvoiceKey = (orderId: string) => ['owner-invoice', orderId]
export const ownerError = (error: unknown) => error instanceof ApiError && error.code && ownerErrorMessages[error.code] ? ownerErrorMessages[error.code] : errorMessage(error)

// Hóa đơn V3 và thanh toán phần còn lại. Chỉ đọc hóa đơn khi đơn đang chờ thanh toán phần còn lại hoặc đã hoàn tất (giống web).
export function OwnerInvoice({ token, order, busy, refresh }: { token: string; order: OwnerSurveyOrder; busy: boolean; refresh: () => Promise<void> }) {
  const enabled = canViewOwnerInvoice(order.status)
  const invoice = useQuery({ queryKey: ownerInvoiceKey(order.surveyOrderId), queryFn: ({ signal }) => getOwnerInvoice(token, order.surveyOrderId, signal), enabled, retry: false })
  if (!enabled) return null
  return <View style={[ui.card, ui.smallStack]}>
    <Text style={ui.heading}>Hóa đơn</Text>
    {invoice.isPending ? <Loading /> : invoice.isError ? <View style={ui.stack}>
      <Notice error title="Không tải được hóa đơn" description={ownerError(invoice.error)} />
      <Button secondary title="Tải lại hóa đơn" onPress={() => { void invoice.refetch() }} />
    </View> : !invoice.data ? <Text style={ui.muted}>Đơn chưa có hóa đơn.</Text> : <>
      <View>
        <Detail label="Số trụ đã xác minh" value={new Intl.NumberFormat('vi-VN').format(invoice.data.verifiedBillablePoleCount)} />
        <Detail label="Đơn giá mỗi trụ" value={money(invoice.data.pricePerPole, invoice.data.currency)} />
        <Detail label="Tổng tiền" value={money(invoice.data.totalAmount, invoice.data.currency)} />
        <Detail label="Còn phải trả" value={money(invoice.data.dueAmount, invoice.data.currency)} />
      </View>
      <Text style={ui.muted}>Hóa đơn lần {invoice.data.invoiceRevisionNumber}. Tiền cọc đã trả được trừ vào số còn phải trả.</Text>
      {invoice.data.dueAmount <= 0 ? <Notice title={order.status === 'COMPLETED' ? 'Đã thanh toán đủ' : 'Đã đủ tiền, đang chờ phát hành kết quả'} />
        : canPayOwnerBalance(order, invoice.data) ? <BalanceCheckout token={token} order={order} snapshot={invoiceSnapshot(invoice.data)} disabled={busy || invoice.isFetching}
          refresh={refresh} /> : null}
    </>}
  </View>
}

function BalanceCheckout({ token, order, snapshot, disabled, refresh }: { token: string; order: OwnerSurveyOrder; snapshot: InvoiceSnapshot; disabled: boolean; refresh: () => Promise<void> }) {
  const [confirming, setConfirming] = useState<InvoiceSnapshot | null>(null)
  const [linkError, setLinkError] = useState<unknown>(null)
  const operation = useRef<BalanceOperation | null>(null)
  const sending = useRef(false)
  const mutation = useMutation({
    retry: false,
    mutationFn: async (confirmed: InvoiceSnapshot): Promise<OwnerBalanceCheckout> => {
      // Đọc lại hóa đơn để lấy checkoutToken mới nhất và chắc chắn số tiền không đổi so với số Owner đã xác nhận.
      const fresh = freshInvoiceForCheckout(await getOwnerInvoice(token, order.surveyOrderId), confirmed)
      operation.current = balanceOperationFor(operation.current, order, fresh, randomUuid)
      const result = await createOwnerBalanceCheckout(token, order.surveyOrderId, fresh.checkoutToken, operation.current.key)
      return assertBalanceCheckoutMatches(result, order, confirmed)
    },
    onError: error => { if (error instanceof ApiError && error.code === 'Payment.ProviderUnavailable') operation.current = null },
    onSettled: async () => { setConfirming(null); sending.current = false; await refresh() },
  })
  const checkout = mutation.data
  const current = checkout && checkout.invoiceRevisionNumber === snapshot.invoiceRevisionNumber && checkout.amount === snapshot.dueAmount && checkout.currency === snapshot.currency
  const changed = confirming && (confirming.invoiceRevisionNumber !== snapshot.invoiceRevisionNumber || confirming.dueAmount !== snapshot.dueAmount || confirming.currency !== snapshot.currency)
  async function open() {
    try {
      setLinkError(null)
      if (!checkout) return
      const url = paymentCheckoutUrl({ ...balanceCheckoutSession(checkout), surveyOrderId: order.surveyOrderId }, order.surveyOrderId)
      if (url) await Linking.openURL(url)
    } catch (error) { setLinkError(error) }
  }
  return <View style={ui.stack}>
    {mutation.error ? <Notice error title={ownerError(mutation.error)} /> : null}
    {linkError ? <Notice error title={errorMessage(linkError)} /> : null}
    {current && checkout ? <>
      <Detail label="Số tiền thanh toán" value={money(checkout.amount, checkout.currency)} />
      {checkout.expiresAt ? <Text style={ui.muted}>Hết hạn {dateTime(checkout.expiresAt)}</Text> : null}
      <Button title="Mở trang thanh toán" icon="open-outline" onPress={() => { void open() }} />
      <Text style={ui.muted}>Sau khi thanh toán, quay lại app và kéo xuống để kiểm tra trạng thái.</Text>
    </> : confirming ? <>
      <Notice title="Xác nhận số tiền thanh toán" description={changed ? 'Hóa đơn vừa thay đổi. Quay lại để xem số mới.' : `Còn phải trả ${money(confirming.dueAmount, confirming.currency)}. Sau khi tạo phiên, mở trang thanh toán để trả.`} />
      <Button title="Tạo phiên thanh toán" loading={mutation.isPending} disabled={disabled || !!changed}
        onPress={() => { if (sending.current) return; sending.current = true; mutation.mutate(confirming) }} />
      <Button secondary title="Quay lại" disabled={mutation.isPending} onPress={() => setConfirming(null)} />
    </> : <Button title="Thanh toán phần còn lại" icon="card-outline" disabled={disabled || mutation.isPending} onPress={() => { mutation.reset(); setConfirming(snapshot) }} />}
  </View>
}
