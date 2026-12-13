import { useRef, useState } from 'react'
import { router } from 'expo-router'
import { useMutation, useQuery } from '@tanstack/react-query'
import { Modal, Pressable, StyleSheet, Text, View } from 'react-native'
import { SafeAreaView } from 'react-native-safe-area-context'
import { ApiError } from '../api/client'
import { Button, Empty, Heading, Icon, Loading, Notice, Screen } from '../ui/components'
import { colors, fonts, ui } from '../ui/theme'
import { dateTime, RecordCard } from './components'
import type { AssignedOrder } from './orderTypes'
import { flightDates } from './schedule'
import { getCaptureAttempts, getCaptureDrones, prepareCaptureAttempt, v3Error } from './v3Api'
import type { V3CaptureAttempt } from './v3Types'
import { activeCaptureAttempt, captureAttemptKindLabel, captureAttemptStatusLabels, capturePreparationWindow, isActiveCaptureAttempt, v3OperationFor, v3OrderStageNotices, type V3Operation } from './v3Workflow'
import { validGuid } from './baseMapWorkflow'

export const captureAttemptsKey = (orderId: string) => ['capture-attempts', orderId]
export const attemptHref = (orderId: string, attemptId: string) => ({ pathname: '/manager/orders/[orderId]/attempts/[attemptId]' as const, params: { orderId, attemptId } })

// Phần "Lần bay" trên màn đơn V3 của Manager: hướng dẫn theo trạng thái, lịch sử lần bay và nút chuẩn bị lần bay.
export function CaptureFlightSection({ token, order, refreshOrder }: { token: string; order: AssignedOrder; refreshOrder: () => Promise<void> }) {
  const [preparing, setPreparing] = useState(false)
  const attempts = useQuery({ queryKey: captureAttemptsKey(order.surveyOrderId), queryFn: ({ signal }) => getCaptureAttempts(token, order.surveyOrderId, signal) })
  const window = attempts.isSuccess ? capturePreparationWindow(order, attempts.data) : null
  const active = attempts.isSuccess ? activeCaptureAttempt(attempts.data) : null
  // Lần bay đã có sẵn (chuẩn bị trên app, hoặc chuyến bay bệnh được lên lịch trên web): không cần chọn drone nữa.
  const stage = order.status === 'READY_FOR_CAPTURE' && active
    ? { title: `${captureAttemptKindLabel(active)} đã được chuẩn bị`, description: 'Mở lần bay để làm checklist trước bay, rồi bắt đầu bay trong khung giờ hẹn.' }
    : v3OrderStageNotices[order.status as keyof typeof v3OrderStageNotices]
  const expired = order.status === 'READY_FOR_CAPTURE' && attempts.isSuccess && attempts.data.length === 0 && order.currentAppointmentStatus === 'CONFIRMED' && !window
  return <View style={ui.stack}>
    {stage ? <Notice title={stage.title} description={stage.description} /> : null}
    {order.currentAppointmentStartAt && order.currentAppointmentStatus === 'CONFIRMED' ? <View style={[ui.card, ui.smallStack]}>
      <Text style={ui.muted}>{order.currentAppointmentPurpose === 'DISEASE_CAPTURE' ? 'Lịch bay bệnh đã xác nhận' : 'Lịch bay đã xác nhận'}</Text>
      <Text style={flightStyles.strong}>{flightDates(order.currentAppointmentStartAt, order.currentAppointmentEndAt).join(' – ')}</Text>
    </View> : null}
    {window ? <Button title="Chuẩn bị lần bay" icon="airplane-outline" disabled={attempts.isFetching} onPress={() => setPreparing(true)} /> : null}
    {expired ? <Notice error title="Chưa thể chuẩn bị lần bay" description={order.currentAppointmentEndAt && Date.parse(order.currentAppointmentEndAt) <= Date.now() ? 'Lịch bay đã hết giờ. Cần chốt lại lịch với Owner.' : 'Thiếu khung giờ của lịch đã xác nhận. Kéo xuống để tải lại.'} /> : null}
    {active?.missionId ? <Button title={`Tiếp tục ${captureAttemptKindLabel(active).toLowerCase()}`} icon="navigate-outline" onPress={() => router.push(attemptHref(order.surveyOrderId, active.captureAttemptId))} /> : null}
    <Text style={ui.heading}>Lần bay</Text>
    {attempts.isPending ? <Loading /> : attempts.isError ? <View style={ui.stack}>
      <Notice error title="Không tải được lần bay" description={v3Error(attempts.error)} />
      <Button secondary title="Thử lại" onPress={() => { void attempts.refetch() }} />
    </View> : attempts.data.length ? [...attempts.data].reverse().map(attempt => <AttemptCard key={attempt.captureAttemptId} orderId={order.surveyOrderId} attempt={attempt} />)
      : <Text style={ui.muted}>Đơn chưa có lần bay nào.</Text>}
    {preparing && window ? <PrepareCaptureModal token={token} order={order} close={reload => {
      setPreparing(false)
      // refreshOrder của màn đơn làm mới cả đơn lẫn danh sách lần bay (captureAttemptsKey).
      if (reload) void refreshOrder()
    }} done={async result => {
      setPreparing(false)
      await refreshOrder()
      router.push(attemptHref(order.surveyOrderId, result.attemptId))
    }} /> : null}
  </View>
}

function AttemptCard({ orderId, attempt }: { orderId: string; attempt: V3CaptureAttempt }) {
  const checkinNote = attempt.hasValidFieldCheckin === true
    ? (attempt.latestFieldCheckinStatus === 'FLAGGED_OUT_OF_RANGE' ? 'Check-in: cảnh báo ngoài phạm vi' : 'Đã check-in hiện trường')
    : attempt.hasValidFieldCheckin === false && (attempt.status === 'PLANNED' || attempt.status === 'PREFLIGHT_READY')
      ? 'Chưa check-in hiện trường'
      : null
  const baseNote = attempt.startedAt ? `Bay ngày ${flightDates(attempt.startedAt, attempt.endedAt).join(' – ')}` : isActiveCaptureAttempt(attempt) ? 'Đang hoạt động · chưa bắt đầu bay' : null
  const note = [baseNote, checkinNote].filter(Boolean).join(' · ') || undefined
  return <RecordCard title={`Lần bay ${attempt.attemptIndex} · ${captureAttemptKindLabel(attempt)}`}
    description={attempt.parentAttemptId ? 'Bay lại từ lần trước' : undefined}
    status={captureAttemptStatusLabels[attempt.status] ?? attempt.status}
    note={note}
    onPress={() => router.push(attemptHref(orderId, attempt.captureAttemptId))} />
}

type Prepared = { attemptId: string; missionId: string }
function PrepareCaptureModal({ token, order, close, done }: { token: string; order: AssignedOrder; close: (reload: boolean) => void; done: (result: Prepared) => Promise<void> }) {
  const [snapshot] = useState(() => ({ orderVersion: order.orderVersion, appointmentId: order.currentAppointmentId }))
  const [droneId, setDroneId] = useState<string | null>(null)
  const operation = useRef<V3Operation | null>(null)
  const sending = useRef(false)
  const stale = snapshot.orderVersion !== order.orderVersion || snapshot.appointmentId !== order.currentAppointmentId
  const drones = useQuery({ queryKey: ['capture-drones', order.surveyOrderId, snapshot.orderVersion], queryFn: ({ signal }) => getCaptureDrones(token, order.surveyOrderId, signal), retry: false, gcTime: 0 })
  const selected = drones.data?.drones.find(drone => drone.id === droneId)
  const mutation = useMutation({
    retry: false,
    mutationFn: async () => {
      if (stale || !selected || !validGuid(selected.id)) throw new Error('Chọn drone khả dụng trong khung giờ đã xác nhận.')
      const body = { droneId: selected.id, expectedOrderVersion: snapshot.orderVersion }
      operation.current = v3OperationFor(operation.current, body)
      const result = await prepareCaptureAttempt(token, order.surveyOrderId, { ...body, operationId: operation.current.operationId, payloadFingerprint: operation.current.payloadFingerprint })
      if (!result.success || !validGuid(result.attemptId) || !validGuid(result.missionId)) throw new Error('Chưa xác nhận được lần bay mới. Tải lại đơn để kiểm tra.')
      return result
    },
    onSuccess: done,
    onError: error => {
      if (error instanceof ApiError && ['DRONE_NOT_READY', 'DRONE_CAPABILITY_MISMATCH'].includes(error.code ?? '')) { setDroneId(null); void drones.refetch() }
    },
    onSettled: () => { sending.current = false },
  })
  const reload = stale || (mutation.error instanceof ApiError && mutation.error.status === 409 && !['DRONE_NOT_READY', 'DRONE_CAPABILITY_MISMATCH'].includes(mutation.error.code ?? ''))
  const dismiss = () => { if (!mutation.isPending) close(reload) }
  return <Modal visible animationType="slide" presentationStyle="pageSheet" onRequestClose={dismiss}><SafeAreaView style={ui.fill}><Screen>
    <Heading title="Chuẩn bị lần bay" description="Chọn drone sẽ bay. Máy chủ kiểm tra lại lịch, khoản cọc và khả năng của drone khi tạo lần bay." />
    {drones.data ? <View style={[ui.card, ui.smallStack]}>
      <Text style={ui.muted}>Khung giờ đã xác nhận</Text>
      <Text style={flightStyles.strong}>{dateTime(drones.data.startAt)} – {dateTime(drones.data.endAt)}</Text>
    </View> : null}
    {stale ? <Notice error title="Đơn hoặc lịch bay đã thay đổi" description="Đóng và tải lại đơn trước khi chuẩn bị lần bay." /> : null}
    {drones.isPending ? <Loading /> : drones.isError ? <View style={ui.stack}>
      <Notice error title="Không tải được danh sách drone" description={drones.error instanceof ApiError && drones.error.status === 404 ? 'Đơn chưa đủ điều kiện chuẩn bị lần bay (lịch chưa xác nhận hoặc cọc chưa đủ). Tải lại đơn để kiểm tra.' : v3Error(drones.error)} />
      <Button secondary title="Tải lại danh sách" onPress={() => { void drones.refetch() }} />
    </View> : drones.data.drones.length ? <View style={ui.stack} accessibilityRole="radiogroup">
      {drones.data.drones.map(drone => <DroneOption key={drone.id} name={drone.name} detail={[drone.code, drone.model].filter(Boolean).join(' · ')} selected={drone.id === droneId}
        disabled={mutation.isPending || drones.isFetching} onPress={() => { setDroneId(drone.id); mutation.reset() }} />)}
    </View> : <Empty icon="airplane-outline" title="Không có drone phù hợp" description="Không còn drone trống có đủ khả năng cho dịch vụ trong khung giờ này." />}
    {mutation.error ? <Notice error title={v3Error(mutation.error)} /> : null}
    <Button title="Chuẩn bị lần bay" loading={mutation.isPending} disabled={reload || !selected || drones.isFetching} onPress={() => { if (sending.current) return; sending.current = true; mutation.mutate() }} />
    <Button secondary title={reload ? 'Đóng và tải lại' : 'Hủy'} disabled={mutation.isPending} onPress={dismiss} />
  </Screen></SafeAreaView></Modal>
}

function DroneOption({ name, detail, selected, disabled, onPress }: { name: string; detail: string; selected: boolean; disabled: boolean; onPress: () => void }) {
  return <Pressable accessibilityRole="radio" aria-checked={selected} aria-disabled={disabled} accessibilityLabel={`${name}, ${detail}`} disabled={disabled} onPress={onPress}
    style={({ pressed }) => [ui.card, flightStyles.option, selected && flightStyles.optionSelected, pressed && ui.pressed]}>
    <Icon name={selected ? 'radio-button-on' : 'radio-button-off'} color={selected ? colors.mint : colors.muted} />
    <View style={[ui.grow, ui.smallStack]}><Text style={flightStyles.strong}>{name}</Text>{detail ? <Text style={ui.muted}>{detail}</Text> : null}</View>
  </Pressable>
}

export const flightStyles = StyleSheet.create({
  strong: { fontFamily: fonts.semibold, color: colors.ink, fontSize: 15, lineHeight: 23 },
  option: { flexDirection: 'row', alignItems: 'center', padding: 16, gap: 12 },
  optionSelected: { borderColor: colors.mint, backgroundColor: colors.mintSoft },
})
