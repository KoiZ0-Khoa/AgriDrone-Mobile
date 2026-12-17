import { useRef, useState } from 'react'
import { useMutation } from '@tanstack/react-query'
import { Modal, Text, View } from 'react-native'
import { SafeAreaView } from 'react-native-safe-area-context'
import { ApiError } from '../api/client'
import { Button, Field, Heading, Notice, Screen } from '../ui/components'
import { ui } from '../ui/theme'
import { dateTime } from './components'
import type { AssignedOrder } from './orderTypes'
import { flightDate } from './schedule'
import { completeCaptureFlight, failCaptureFlight, startCaptureFlight, v3Error } from './v3Api'
import type { MissionListItem, V3CaptureAttempt } from './v3Types'
import { canEndCaptureFlight, canStartCaptureFlight, captureWindowState, completeFlightBody, failFlightBody, startFlightBody, v3OperationFor, type V3Operation } from './v3Workflow'

type FlightAction = 'start' | 'complete' | 'fail'
const titles: Record<FlightAction, string> = { start: 'Bắt đầu bay', complete: 'Kết thúc chuyến bay', fail: 'Báo lỗi chuyến bay' }
type Props = { token: string; order: AssignedOrder; attempt: V3CaptureAttempt; mission: MissionListItem; refresh: () => Promise<void> }

// Nút bay trên màn lần bay: bắt đầu (sau checklist phù hợp, trong khung giờ hẹn), kết thúc hoặc báo lỗi (khi đang bay).
export function FlightActions(props: Props) {
  const { order, attempt, mission } = props
  const [action, setAction] = useState<FlightAction | null>(null)
  const canStart = canStartCaptureFlight(order.status, attempt, mission.status, mission.preflightSuitableForFlight)
  const canEnd = canEndCaptureFlight(order.status, attempt)
  if (!canStart && !canEnd) return null
  const window = captureWindowState(order)
  const startedDate = flightDate(attempt.startedAt)
  return <View style={[ui.card, ui.smallStack]}>
    <Text style={ui.heading}>{canStart ? 'Bắt đầu bay' : 'Đang bay'}</Text>
    {canStart ? <>
      {window === 'before' ? <Notice title="Chưa tới giờ bay" description={`Bắt đầu bay được từ ${dateTime(order.currentAppointmentStartAt)}.`} />
        : window === 'closed' ? <Notice error title="Đã hết khung giờ hẹn" description="Không bắt đầu bay được nữa. Cần chốt lại lịch với Owner trên web." />
        : attempt.hasValidFieldCheckin === false ? <Notice error title="Chưa xác minh hiện trường" description="Hãy thực hiện Xác minh hiện trường phía trên trước khi cất cánh. Máy chủ sẽ chặn nếu chính sách bắt buộc xác minh." />
        : <Text style={ui.muted}>Máy chủ kiểm tra lại khung giờ hẹn, khoản cọc, drone, kiểm tra trước bay và ảnh xác minh hiện trường khi ghi nhận.</Text>}
      <Button title={titles.start} icon="airplane-outline" disabled={window === 'before' || window === 'closed'} onPress={() => setAction('start')} />
    </> : <>
      {startedDate ? <Text style={ui.muted}>Bắt đầu ngày {startedDate}</Text> : null}
      <Text style={ui.muted}>Kết thúc khi drone đã hạ cánh an toàn, hoặc báo lỗi nếu có sự cố.</Text>
      <Button title={titles.complete} icon="checkmark-circle-outline" onPress={() => setAction('complete')} />
      <Button secondary title={titles.fail} icon="warning-outline" onPress={() => setAction('fail')} />
    </>}
    {action ? <FlightSheet {...props} action={action} close={async reload => { setAction(null); if (reload) await props.refresh() }} /> : null}
  </View>
}

function FlightSheet({ token, order, attempt, action, refresh, close }: Props & { action: FlightAction; close: (reload: boolean) => Promise<void> }) {
  const [snapshot] = useState(() => ({ orderVersion: order.orderVersion, attemptVersion: attempt.version }))
  const [receipt, setReceipt] = useState('')
  const [evidence, setEvidence] = useState('')
  const operation = useRef<V3Operation | null>(null)
  const recordedAt = useRef<string | null>(null)
  const sending = useRef(false)
  const stale = snapshot.orderVersion !== order.orderVersion || snapshot.attemptVersion !== attempt.version
  const mutation = useMutation({
    retry: false,
    mutationFn: async () => {
      if (stale) throw new Error('Đơn hoặc lần bay đã thay đổi. Đóng và tải lại.')
      const identify = <T extends object>(body: T) => {
        operation.current = v3OperationFor(operation.current, body)
        return { ...body, operationId: operation.current.operationId, payloadFingerprint: operation.current.payloadFingerprint }
      }
      if (action === 'start') return startCaptureFlight(token, order.surveyOrderId, attempt.captureAttemptId, identify(startFlightBody(order, attempt)))
      // Giữ nguyên thời điểm khi gửi lại cùng nội dung, để BE nhận ra là cùng một thao tác.
      recordedAt.current ??= new Date().toISOString()
      if (action === 'complete') return completeCaptureFlight(token, order.surveyOrderId, attempt.captureAttemptId, identify(completeFlightBody(order, attempt, receipt, recordedAt.current)))
      return failCaptureFlight(token, order.surveyOrderId, attempt.captureAttemptId, identify(failFlightBody(order, attempt, receipt, evidence, recordedAt.current)))
    },
    onSuccess: async () => { await refresh(); await close(false) },
    onError: error => {
      // Đồng hồ điện thoại chạy nhanh hơn máy chủ: lấy lại thời điểm ở lần gửi sau (nội dung đổi nên có khóa mới).
      if (error instanceof ApiError && error.code === 'FUTURE_FLIGHT_EVIDENCE') recordedAt.current = null
    },
    onSettled: () => { sending.current = false },
  })
  const reload = stale || (mutation.error instanceof ApiError && mutation.error.status === 409 && !['FUTURE_FLIGHT_EVIDENCE', 'OPERATION_CONFLICT'].includes(mutation.error.code ?? ''))
  const locked = mutation.isPending || reload
  const edit = (set: (value: string) => void) => (value: string) => {
    if (locked) return
    set(value)
    recordedAt.current = null
    mutation.reset()
  }
  const valid = action === 'start' || (receipt.trim() && (action !== 'fail' || evidence.trim()))
  const dismiss = () => { if (!mutation.isPending) void close(reload) }
  return <Modal visible animationType="slide" presentationStyle="pageSheet" onRequestClose={dismiss}><SafeAreaView style={ui.fill}><Screen>
    <Heading title={titles[action]} description={action === 'start' ? 'Xác nhận drone đã sẵn sàng cất cánh tại nông trại.'
      : action === 'complete' ? 'Xác nhận drone đã hạ cánh an toàn. Sau đó tải ảnh và log bay trên web.'
      : 'Ghi nhận chuyến bay gặp sự cố. Đơn sẽ chuyển sang chờ quyết định bay lại.'} />
    {action === 'complete' ? <Field label="Biên nhận hoàn tất bay" placeholder="Ví dụ: hạ cánh an toàn, đã chụp đủ khu vực" value={receipt} onChangeText={edit(setReceipt)} multiline maxLength={500} editable={!locked} /> : null}
    {action === 'fail' ? <>
      <Field label="Lý do sự cố" placeholder="Ví dụ: gió mạnh, mất tín hiệu GPS" value={receipt} onChangeText={edit(setReceipt)} multiline maxLength={500} editable={!locked} />
      <Field label="Bằng chứng sự cố" placeholder="Ví dụ: mã log, mô tả ảnh chụp màn hình tay điều khiển" value={evidence} onChangeText={edit(setEvidence)} multiline maxLength={500} editable={!locked} />
    </> : null}
    {recordedAt.current && action !== 'start' ? <Text style={ui.muted}>Thời điểm ghi nhận {dateTime(recordedAt.current)}</Text> : null}
    {stale ? <Notice error title="Đơn hoặc lần bay đã thay đổi" description="Đóng và tải lại trước khi thao tác." /> : null}
    {mutation.error ? <Notice error title={v3Error(mutation.error)} /> : null}
    <Button title={action === 'fail' ? 'Xác nhận báo lỗi' : 'Xác nhận'} loading={mutation.isPending} disabled={locked || !valid}
      onPress={() => { if (sending.current) return; sending.current = true; mutation.mutate() }} />
    <Button secondary title={reload ? 'Đóng và tải lại' : 'Hủy'} disabled={mutation.isPending} onPress={dismiss} />
  </Screen></SafeAreaView></Modal>
}
