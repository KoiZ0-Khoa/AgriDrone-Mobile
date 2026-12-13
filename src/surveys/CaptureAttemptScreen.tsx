import { router, useLocalSearchParams } from 'expo-router'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { useState } from 'react'
import { RefreshControl, StyleSheet, Text, View } from 'react-native'
import { useAuth } from '../auth/AuthProvider'
import { Button, DataError, Detail, Empty, Heading, Icon, Loading, Notice, Screen } from '../ui/components'
import { colors, fonts, ui } from '../ui/theme'
import { getAssignedOrder } from './api'
import { validGuid } from './baseMapWorkflow'
import { captureAttemptsKey, flightStyles } from './CaptureFlights'
import { dateTime, OrderStatus, SurveyAccess } from './components'
import { flightDates } from './schedule'
import { findMission, getCaptureAttempts, getFarmDrone, v3Error } from './v3Api'
import type { V3CaptureAttempt } from './v3Types'
import { PreflightChecklist } from './PreflightChecklist'
import { FlightActions } from './FlightActions'
import { attemptFieldEvidencesKey, FieldCheckinSection } from './FieldCheckinSection'
import { attemptFollowUp, canCompletePreflight, captureAttemptActionLabels, captureAttemptKindLabel, captureAttemptStatusLabels, flightSteps, missionStatusLabels, type FlightStep } from './v3Workflow'

export function CaptureAttemptScreen() {
  const { orderId = '', attemptId = '' } = useLocalSearchParams<{ orderId: string; attemptId: string }>()
  return <SurveyAccess manager>{validGuid(orderId) && validGuid(attemptId) ? <Attempt orderId={orderId} attemptId={attemptId} />
    : <Screen><Empty title="Liên kết không hợp lệ" description="Mở lần bay từ màn đơn khảo sát." /></Screen>}</SurveyAccess>
}

const missionKey = (farmId: string | undefined, missionId: string | null | undefined) => ['capture-mission', farmId, missionId]

function Attempt({ orderId, attemptId }: { orderId: string; attemptId: string }) {
  const token = useAuth().session!.accessToken, client = useQueryClient()
  const [refreshing, setRefreshing] = useState(false)
  const order = useQuery({ queryKey: ['manager-order', orderId], queryFn: ({ signal }) => getAssignedOrder(token, orderId, signal) })
  const attempts = useQuery({ queryKey: captureAttemptsKey(orderId), queryFn: ({ signal }) => getCaptureAttempts(token, orderId, signal) })
  const attempt = attempts.data?.find(item => item.captureAttemptId.toLowerCase() === attemptId.toLowerCase())
  const farmId = order.data?.farmId, missionId = attempt?.missionId
  const mission = useQuery({ queryKey: missionKey(farmId, missionId), queryFn: ({ signal }) => findMission(token, farmId!, missionId!, signal), enabled: !!farmId && !!missionId })
  const droneId = mission.data?.droneId
  const drone = useQuery({ queryKey: ['farm-drone', farmId, droneId], queryFn: ({ signal }) => getFarmDrone(token, farmId!, droneId!, signal), enabled: !!farmId && !!droneId, staleTime: 5 * 60_000 })
  const refresh = async () => {
    setRefreshing(true)
    try {
      await Promise.all([
        client.invalidateQueries({ queryKey: ['manager-order', orderId] }),
        client.invalidateQueries({ queryKey: captureAttemptsKey(orderId) }),
        client.invalidateQueries({ queryKey: ['capture-mission', farmId] }),
        client.invalidateQueries({ queryKey: attemptFieldEvidencesKey(orderId, attemptId) }),
      ])
    } finally { setRefreshing(false) }
  }
  const screen = (children: React.ReactNode) => <Screen refreshControl={<RefreshControl refreshing={refreshing} onRefresh={() => { void refresh() }} />}>{children}</Screen>

  if (order.isPending || attempts.isPending) return screen(<Loading />)
  if (order.isError || attempts.isError) return screen(<DataError error={new Error(v3Error(order.error ?? attempts.error))} retry={() => { void refresh() }} />)
  if (!order.data) return screen(<Empty icon="lock-closed-outline" title="Không tìm thấy đơn được giao" description="Đơn không còn thuộc phân công hiện tại của bạn." />)
  if (!attempt) return screen(<Empty title="Không tìm thấy lần bay" description="Lần bay không thuộc đơn này. Mở lại từ màn đơn." />)

  const steps = flightSteps(attempt, mission.data)
  // BE không cho nộp lại checklist cùng phiên bản (MissionPreflight.AlreadyCompleted), kể cả khi kết quả là không phù hợp.
  const followUp = attemptFollowUp(attempt.status) ?? (steps[0].state === 'failed'
    ? { error: true, title: 'Checklist ghi nhận không phù hợp để bay', description: 'Không làm lại được checklist cho lần bay này nên chưa bắt đầu bay được. Liên hệ quản trị hệ thống để xử lý đơn.' }
    : null)
  const droneLabel = drone.data ? [drone.data.name, drone.data.code].filter(Boolean).join(' · ') : mission.data ? (drone.isError ? 'Không tải được thông tin drone' : 'Đang tải…') : 'Chưa có'
  return screen(<>
    <View style={ui.smallStack}>
      <Heading eyebrow={order.data.farmName} title={`Lần bay ${attempt.attemptIndex}`} description={captureAttemptKindLabel(attempt)} />
      <OrderStatus label={captureAttemptStatusLabels[attempt.status] ?? attempt.status} />
    </View>
    {followUp ? <Notice error={followUp.error} title={followUp.title} description={followUp.description} /> : null}

    <View style={[ui.card, ui.smallStack]}>
      <Text style={ui.heading}>Tiến trình</Text>
      {steps.map((step, index) => <StepRow key={step.key} step={step} index={index} last={index === steps.length - 1} />)}
      {mission.isError ? <Notice error title="Không tải được trạng thái checklist" description={v3Error(mission.error)} /> : null}
      {!attempt.missionId ? <Notice error title="Lần bay chưa có nhiệm vụ" description="Tải lại sau ít giây. Nếu vẫn thiếu, kiểm tra lần bay trên web." /> : null}
    </View>

    {mission.data && canCompletePreflight(attempt, mission.data) ? <View style={[ui.card, ui.smallStack]}>
      <Text style={ui.heading}>Checklist trước bay</Text>
      <PreflightChecklist token={token} farmId={order.data.farmId} mission={mission.data} done={refresh} />
    </View> : null}

    <FieldCheckinSection token={token} orderId={orderId} attempt={attempt} refreshAttempt={refresh} />

    {mission.data ? <FlightActions token={token} order={order.data} attempt={attempt} mission={mission.data} refresh={refresh} /> : null}

    <View style={[ui.card, ui.smallStack]}>
      <Text style={ui.heading}>Nhiệm vụ bay</Text>
      {mission.isPending && attempt.missionId ? <Loading /> : mission.data === null ? <Text style={ui.muted}>Không tìm thấy nhiệm vụ trong danh sách của nông trại. Kéo xuống để tải lại.</Text> : <>
        <Detail label="Drone" value={droneLabel} />
        <FlightDateDetail label="Lịch bay" startAt={mission.data?.scheduledAt} endAt={mission.data?.scheduledEndAt} />
        <Detail label="Trạng thái nhiệm vụ" value={mission.data ? missionStatusLabels[mission.data.status] ?? mission.data.status : 'Chưa có'} />
        {attempt.startedAt ? <FlightDateDetail label="Ngày bay" startAt={attempt.startedAt} endAt={attempt.endedAt} /> : null}
      </>}
    </View>

    <AttemptHistory attempt={attempt} />
    <Button secondary title="Về đơn khảo sát" onPress={() => router.canGoBack() ? router.back() : router.replace(`/manager/orders/${orderId}`)} />
  </>)
}

function FlightDateDetail({ label, startAt, endAt }: { label: string; startAt: string | null | undefined; endAt: string | null | undefined }) {
  const [start, end] = flightDates(startAt, endAt)
  return <>
    <Detail label={label} value={start} />
    {end ? <Detail label="Đến ngày" value={end} /> : null}
  </>
}

const stepIcons = { done: 'checkmark-circle', active: 'ellipse', todo: 'ellipse-outline', failed: 'close-circle' } as const
const stepColors = { done: colors.mint, active: colors.ink, todo: colors.muted, failed: colors.danger }
function StepRow({ step, index, last }: { step: FlightStep; index: number; last: boolean }) {
  const label = { done: 'Đã xong', active: 'Bước hiện tại', todo: 'Chưa tới', failed: 'Có vấn đề' }[step.state]
  return <View style={styles.step} accessible accessibilityLabel={`Bước ${index + 1}: ${step.title}, ${label}${step.detail ? `, ${step.detail}` : ''}`}>
    <View style={styles.rail}>
      <Icon name={stepIcons[step.state]} color={stepColors[step.state]} size={22} />
      {!last ? <View style={[styles.line, step.state === 'done' && styles.lineDone]} /> : null}
    </View>
    <View style={[ui.grow, styles.stepBody]}>
      <Text style={[flightStyles.strong, step.state === 'todo' && styles.todo]}>{step.title}</Text>
      <Text style={[ui.muted, step.state === 'failed' && styles.failed]}>{step.detail ?? label}</Text>
    </View>
  </View>
}

function AttemptHistory({ attempt }: { attempt: V3CaptureAttempt }) {
  return <View style={ui.stack}>
    <Text style={ui.heading}>Lịch sử thao tác</Text>
    {attempt.history.length ? [...attempt.history].reverse().map(item => <View key={item.transitionSequence} style={[ui.card, ui.smallStack]}>
      <Text style={flightStyles.strong}>{captureAttemptActionLabels[item.action] ?? item.action}</Text>
      <Text style={ui.muted}>{dateTime(item.createdAt)} · {item.fromStatus ? `${captureAttemptStatusLabels[item.fromStatus] ?? item.fromStatus} → ` : ''}{captureAttemptStatusLabels[item.toStatus] ?? item.toStatus}</Text>
      {item.reason ? <Text style={ui.text}>{item.reason}</Text> : null}
    </View>) : <Text style={ui.muted}>Chưa có thao tác nào.</Text>}
  </View>
}

const styles = StyleSheet.create({
  step: { flexDirection: 'row', gap: 12 },
  rail: { alignItems: 'center', width: 22 },
  line: { flex: 1, width: 2, minHeight: 18, backgroundColor: colors.border, marginVertical: 2 },
  lineDone: { backgroundColor: colors.mint },
  stepBody: { paddingBottom: 12, gap: 2 },
  todo: { color: colors.muted },
  failed: { color: colors.danger, fontFamily: fonts.medium },
})
