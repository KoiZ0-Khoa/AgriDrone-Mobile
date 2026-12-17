import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { File } from 'expo-file-system'
import * as ImagePicker from 'expo-image-picker'
import { router } from 'expo-router'
import { useRef, useState } from 'react'
import { Modal, Platform, Pressable, StyleSheet, Text, View } from 'react-native'
import { SafeAreaView } from 'react-native-safe-area-context'
import { uploadMultipartNative } from '../api/nativeUpload'
import { Button, Detail, Field, Heading, Icon, Notice, Screen } from '../ui/components'
import { colors, fonts, ui } from '../ui/theme'
import { dateTime, OrderStatus } from './components'
import {
  acceptAssignedOrder,
  checkoutAssignedOrder,
  declineAssignedOrder,
  getManagerOrderDeadlineOverruns,
  submitManagerDeadlineOverrun,
  uploadManagerOverrunEvidence,
  type DeadlineEvidenceUploadResult,
  type ManagerDeadlineOverrunKind,
  type ManagerDeadlineOverrunReasonCode,
} from './managerDeadlineApi'
import {
  assignmentStatusLabel,
  formatOverdueDuration,
  MAX_OVERRUN_EVIDENCE_BYTES,
  overrunKindLabels,
  overrunReasonCodeLabels,
  overrunReasonCodes,
  overrunReviewStatusLabels,
  validateSubmitOverrunBody,
} from './managerDeadlineWorkflow'
import type { AssignedOrder } from './orderTypes'
import { randomUuid } from './sha256'
import { v3Error } from './v3Api'

type Props = {
  token: string
  order: AssignedOrder
  busy: boolean
  refresh: () => Promise<void>
}

export function ManagerAssignmentSection({ token, order, busy, refresh }: Props) {
  const client = useQueryClient()
  const [modal, setModal] = useState<'accept' | 'decline' | 'checkout' | null>(null)
  const [overrunKind, setOverrunKind] = useState<ManagerDeadlineOverrunKind | null>(null)

  const status = order.assignmentStatus ?? null
  const isAssigned = status === 'ASSIGNED'
  const isAccepted = status === 'ACCEPTED'
  const isCheckedOut = status === 'CHECKED_OUT'
  const isOverdue = Boolean(order.isDeadlineOverdue)
  const canDecline = isAssigned && !order.currentAppointmentId

  const overruns = useQuery({
    queryKey: ['manager-order-deadline-overruns', order.surveyOrderId],
    queryFn: ({ signal }) => getManagerOrderDeadlineOverruns(token, order.surveyOrderId, signal),
    enabled: Boolean(status),
    retry: false,
  })

  if (!status) return null

  const refreshAll = async () => {
    await Promise.all([
      refresh(),
      client.invalidateQueries({ queryKey: ['manager-order-deadline-overruns', order.surveyOrderId] }),
    ])
  }

  return <View style={[ui.card, ui.smallStack]}>
    <View style={styles.headerRow}>
      <Text style={ui.heading}>Phân công & Hạn bay</Text>
      <OrderStatus label={assignmentStatusLabel(status)} />
    </View>

    <Detail label="Trạng thái phân công" value={assignmentStatusLabel(status)} />
    <Detail
      label="Hạn hoàn thành lịch bay"
      value={order.currentFlightDeadlineAt ? `${dateTime(order.currentFlightDeadlineAt)}${order.flightDeadlineDays ? ` (${order.flightDeadlineDays} ngày)` : ''}` : 'Chưa áp dụng'}
    />
    {order.acceptedAt ? <Detail label="Thời điểm nhận đơn" value={dateTime(order.acceptedAt)} /> : null}
    {order.checkedOutAt ? <Detail label="Thời điểm giải phóng lịch" value={dateTime(order.checkedOutAt)} /> : null}

    {isAssigned ? <Notice
      title="Cần xác nhận nhận đơn trước khi đề xuất lịch bay"
      description="Bấm Nhận đơn để bắt đầu đề xuất lịch bay, hoặc Từ chối kèm lý do để trả đơn về cho quản trị viên."
    /> : null}

    {isAccepted && isOverdue ? <Notice
      error
      title="Đơn đã quá hạn hoàn thành lịch bay"
      description="Gửi Yêu cầu gia hạn (chờ quản trị viên duyệt) nếu cần đặt/đổi lịch bay mới, hoặc gửi Giải trình quá hạn kèm ảnh minh chứng để mở khóa nút Giải phóng lịch bay."
    /> : null}

    {isCheckedOut ? <Notice
      title="Đã giải phóng lịch bay"
      description="Bạn đã trở về trạng thái Sẵn sàng nhận đơn mới và vẫn giữ quyền kiểm duyệt kết quả cho đơn này."
    /> : null}

    {isAssigned ? <Button title="Nhận đơn" icon="checkmark-circle-outline" disabled={busy} onPress={() => setModal('accept')} /> : null}
    {canDecline ? <Button secondary title="Từ chối nhận đơn" icon="close-circle-outline" disabled={busy} onPress={() => setModal('decline')} /> : null}
    {isAccepted ? <Button
      title="Giải phóng lịch bay"
      icon="log-out-outline"
      secondary={!order.canCheckout}
      disabled={busy || !order.canCheckout}
      onPress={() => setModal('checkout')}
    /> : null}
    {isAccepted ? <Button secondary title="Xin gia hạn hạn bay" icon="time-outline" disabled={busy} onPress={() => setOverrunKind('EXTENSION_REQUEST')} /> : null}
    {isAccepted && isOverdue ? <Button secondary title="Gửi giải trình quá hạn" icon="document-attach-outline" disabled={busy} onPress={() => setOverrunKind('OVERRUN_EXPLANATION')} /> : null}

    {isAccepted && !order.canCheckout ? <Text style={ui.muted}>
      {isOverdue
        ? 'Nút Giải phóng lịch bay mở sau khi đơn hoàn tất bay/chốt dữ liệu và đã gửi Giải trình quá hạn kèm minh chứng.'
        : 'Nút Giải phóng lịch bay chỉ mở sau khi hoàn tất bay và chốt bộ dữ liệu đầu vào.'}
    </Text> : null}

    {overruns.data && overruns.data.length > 0 ? <View style={ui.smallStack}>
      <Text style={styles.subTitle}>Hồ sơ gia hạn & giải trình ({overruns.data.length})</Text>
      {overruns.data.map(item => <View key={item.id} style={styles.overrunCard}>
        <View style={styles.headerRow}>
          <Text style={styles.strong}>{overrunKindLabels[item.kind] ?? item.kind}</Text>
          <OrderStatus label={overrunReviewStatusLabels[item.reviewStatus] ?? item.reviewStatus} />
        </View>
        <Text style={ui.muted}>{overrunReasonCodeLabels[item.reasonCode as ManagerDeadlineOverrunReasonCode] ?? item.reasonCode}</Text>
        <Text style={ui.text}>{item.reasonDescription}</Text>
        <Text style={ui.muted}>Minh chứng: {item.evidenceSummary}</Text>
        {item.requestedExtensionDays ? <Text style={ui.muted}>Xin thêm: {item.requestedExtensionDays} ngày</Text> : null}
        {item.approvedExtensionDays ? <Text style={ui.muted}>Duyệt thêm: {item.approvedExtensionDays} ngày</Text> : null}
        {item.newFlightDeadlineAt ? <Text style={ui.muted}>Hạn mới: {dateTime(item.newFlightDeadlineAt)}</Text> : null}
        {item.overdueDurationMinutes > 0 ? <Text style={ui.muted}>{formatOverdueDuration(item.overdueDurationMinutes)}</Text> : null}
        {item.reviewNote ? <Text style={ui.text}>Ghi chú quản trị viên: {item.reviewNote}</Text> : null}
      </View>)}
    </View> : null}

    {modal === 'accept' ? <AssignmentSheet
      title="Xác nhận nhận đơn khảo sát"
      description="Sau khi nhận đơn, bạn có thể đề xuất lịch bay cho chủ vườn và triển khai khảo sát."
      okText="Xác nhận nhận đơn"
      fieldLabel="Ghi chú nhận đơn (không bắt buộc)"
      required={false}
      onSubmit={(value, operationId) => acceptAssignedOrder(token, order.surveyOrderId, { expectedOrderVersion: order.orderVersion, operationId, note: value || null })}
      onDone={async () => { setModal(null); await refreshAll() }}
      onClose={() => setModal(null)}
    /> : null}

    {modal === 'decline' ? <AssignmentSheet
      title="Từ chối nhận đơn khảo sát"
      description="Đơn sẽ được trả về cho quản trị viên phân công lại và trạng thái của bạn sẽ trở về Sẵn sàng."
      okText="Xác nhận từ chối"
      fieldLabel="Lý do từ chối"
      required
      onSubmit={(value, operationId) => declineAssignedOrder(token, order.surveyOrderId, { expectedOrderVersion: order.orderVersion, operationId, reason: value })}
      onDone={async () => {
        setModal(null)
        await client.invalidateQueries({ queryKey: ['manager-orders'] })
        router.replace('/work')
      }}
      onClose={() => setModal(null)}
    /> : null}

    {modal === 'checkout' ? <AssignmentSheet
      title="Giải phóng lịch bay"
      description="Trạng thái của bạn sẽ chuyển về Sẵn sàng nhận lịch bay mới. Bạn vẫn giữ quyền kiểm duyệt kết quả cho đơn này."
      okText="Xác nhận giải phóng lịch"
      fieldLabel="Ghi chú bàn giao bay (không bắt buộc)"
      required={false}
      onSubmit={(value, operationId) => checkoutAssignedOrder(token, order.surveyOrderId, { expectedOrderVersion: order.orderVersion, operationId, note: value || null })}
      onDone={async () => { setModal(null); await refreshAll() }}
      onClose={() => setModal(null)}
    /> : null}

    {overrunKind ? <OverrunSheet
      token={token}
      orderId={order.surveyOrderId}
      kind={overrunKind}
      onDone={async () => { setOverrunKind(null); await refreshAll() }}
      onClose={() => setOverrunKind(null)}
    /> : null}
  </View>
}

function AssignmentSheet({
  title, description, okText, fieldLabel, required, onSubmit, onDone, onClose,
}: {
  title: string
  description: string
  okText: string
  fieldLabel: string
  required: boolean
  onSubmit: (value: string, operationId: string) => Promise<unknown>
  onDone: () => Promise<void>
  onClose: () => void
}) {
  const [textValue, setTextValue] = useState('')
  const opRef = useRef<{ value: string; id: string } | null>(null)
  const mutation = useMutation({
    retry: false,
    mutationFn: async () => {
      const cleaned = textValue.trim()
      if (required && !cleaned) throw new Error(`Vui lòng nhập ${fieldLabel.toLowerCase()}.`)
      if (opRef.current?.value !== cleaned) opRef.current = { value: cleaned, id: randomUuid() }
      return onSubmit(cleaned, opRef.current.id)
    },
    onSuccess: onDone,
  })
  const dismiss = () => { if (!mutation.isPending) onClose() }
  return <Modal visible animationType="slide" presentationStyle="pageSheet" onRequestClose={dismiss}>
    <SafeAreaView style={ui.fill}>
      <Screen>
        <Heading title={title} description={description} />
        <Field label={fieldLabel} value={textValue} onChangeText={setTextValue} multiline maxLength={500} editable={!mutation.isPending} />
        {mutation.error ? <Notice error title={v3Error(mutation.error)} /> : null}
        <Button title={okText} loading={mutation.isPending} disabled={required && !textValue.trim()} onPress={() => mutation.mutate()} />
        <Button secondary title="Hủy" disabled={mutation.isPending} onPress={dismiss} />
      </Screen>
    </SafeAreaView>
  </Modal>
}

function OverrunSheet({
  token, orderId, kind, onDone, onClose,
}: {
  token: string
  orderId: string
  kind: ManagerDeadlineOverrunKind
  onDone: () => Promise<void>
  onClose: () => void
}) {
  const [reasonCode, setReasonCode] = useState<ManagerDeadlineOverrunReasonCode>('WEATHER_ADVERSE')
  const [days, setDays] = useState('3')
  const [description, setDescription] = useState('')
  const [summary, setSummary] = useState('')
  const [evidence, setEvidence] = useState<DeadlineEvidenceUploadResult | null>(null)
  const [fileError, setFileError] = useState<string | null>(null)
  const opIdRef = useRef<string | null>(null)

  const upload = useMutation({
    retry: false,
    mutationFn: (file: { uri: string; name: string; type: string }) => {
      if (Platform.OS !== 'web') {
        return uploadMultipartNative<DeadlineEvidenceUploadResult>(
          `/api/v3/system-manager/survey-orders/${encodeURIComponent(orderId)}/deadline-overrun-evidence`,
          { token, fileUri: file.uri, mimeType: file.type, fieldName: 'file', timeoutMs: 60_000 },
        )
      }
      return uploadManagerOverrunEvidence(token, orderId, file)
    },
    onSuccess: result => { setEvidence(result); setFileError(null) },
  })

  async function pickEvidence(source: 'camera' | 'library') {
    setFileError(null)
    try {
      const perm = source === 'camera'
        ? await ImagePicker.requestCameraPermissionsAsync()
        : await ImagePicker.requestMediaLibraryPermissionsAsync()
      if (!perm.granted) throw new Error(source === 'camera' ? 'Cần cấp quyền máy ảnh để chụp minh chứng.' : 'Cần cấp quyền thư viện ảnh để chọn minh chứng.')
      const picked = source === 'camera'
        ? await ImagePicker.launchCameraAsync({ mediaTypes: ['images'], quality: 0.8 })
        : await ImagePicker.launchImageLibraryAsync({ mediaTypes: ['images'], quality: 0.8 })
      if (picked.canceled || !picked.assets?.[0]?.uri) return
      const asset = picked.assets[0]
      const size = new File(asset.uri).size
      if (size <= 0) throw new Error('Tệp minh chứng trống.')
      if (size > MAX_OVERRUN_EVIDENCE_BYTES) throw new Error('Tệp minh chứng vượt quá giới hạn 5 MB.')
      const type = asset.mimeType === 'image/png' ? 'image/png' : 'image/jpeg'
      const ext = type === 'image/png' ? 'png' : 'jpg'
      upload.mutate({ uri: asset.uri, name: `overrun-evidence-${Date.now()}.${ext}`, type })
    } catch (error) {
      setFileError(error instanceof Error ? error.message : 'Không chọn được ảnh minh chứng.')
    }
  }

  const submit = useMutation({
    retry: false,
    mutationFn: async () => {
      if (!evidence) throw new Error('Vui lòng tải ảnh minh chứng lên trước khi gửi.')
      const requestedExtensionDays = kind === 'EXTENSION_REQUEST' ? Number(days.trim()) : null
      opIdRef.current ??= randomUuid()
      const body = {
        kind,
        reasonCode,
        reasonDescription: description.trim(),
        evidenceReference: evidence.evidenceReference,
        evidenceSummary: summary.trim(),
        requestedExtensionDays,
        operationId: opIdRef.current,
      }
      const err = validateSubmitOverrunBody(body)
      if (err) throw new Error(err)
      return submitManagerDeadlineOverrun(token, orderId, body)
    },
    onSuccess: onDone,
  })

  const busy = upload.isPending || submit.isPending
  const dismiss = () => { if (!busy) onClose() }

  return <Modal visible animationType="slide" presentationStyle="pageSheet" onRequestClose={dismiss}>
    <SafeAreaView style={ui.fill}>
      <Screen>
        <Heading
          title={kind === 'EXTENSION_REQUEST' ? 'Xin gia hạn hạn bay' : 'Gửi giải trình quá hạn bay'}
          description={kind === 'EXTENSION_REQUEST'
            ? 'Yêu cầu gia hạn cần quản trị viên duyệt trước khi đặt/đổi lịch vượt mốc hạn hiện tại.'
            : 'Sau khi gửi giải trình quá hạn kèm minh chứng, nút Giải phóng lịch bay sẽ được mở khóa.'}
        />

        {kind === 'EXTENSION_REQUEST' ? <Field
          label="Số ngày xin gia hạn thêm (1–90)"
          value={days}
          onChangeText={setDays}
          keyboardType="number-pad"
          maxLength={2}
          editable={!busy}
        /> : null}

        <View style={ui.smallStack}>
          <Text style={styles.subTitle}>Mã lý do</Text>
          {overrunReasonCodes.map(code => {
            const selected = reasonCode === code
            return <Pressable
              key={code}
              accessibilityRole="radio"
              aria-checked={selected}
              disabled={busy}
              onPress={() => setReasonCode(code)}
              style={[ui.card, styles.optionRow, selected && styles.optionSelected]}
            >
              <Icon name={selected ? 'radio-button-on' : 'radio-button-off'} color={selected ? colors.mint : colors.muted} size={20} />
              <Text style={[ui.grow, ui.text]}>{overrunReasonCodeLabels[code]}</Text>
            </Pressable>
          })}
        </View>

        <Field
          label="Mô tả chi tiết lý do (10–1000 ký tự)"
          value={description}
          onChangeText={setDescription}
          multiline
          maxLength={1000}
          editable={!busy}
        />

        <View style={[ui.card, ui.smallStack]}>
          <Text style={styles.subTitle}>Ảnh minh chứng (JPEG/PNG ≤ 5 MB)</Text>
          <Button secondary title="Chụp ảnh minh chứng" icon="camera-outline" loading={upload.isPending} disabled={busy} onPress={() => { void pickEvidence('camera') }} />
          <Button secondary title="Chọn ảnh từ thư viện" icon="images-outline" disabled={busy} onPress={() => { void pickEvidence('library') }} />
          {evidence ? <Notice title={`Đã tải minh chứng (${Math.round(evidence.sizeBytes / 1024)} KB)`} /> : null}
          {fileError ? <Notice error title={fileError} /> : null}
          {upload.error ? <Notice error title={v3Error(upload.error)} /> : null}
        </View>

        <Field
          label="Tóm tắt minh chứng (5–300 ký tự)"
          placeholder="Ví dụ: Ảnh trời mưa lớn tại hiện trường"
          value={summary}
          onChangeText={setSummary}
          maxLength={300}
          editable={!busy}
        />

        {submit.error ? <Notice error title={v3Error(submit.error)} /> : null}
        <Button title="Gửi hồ sơ" loading={submit.isPending} disabled={busy || !evidence} onPress={() => submit.mutate()} />
        <Button secondary title="Hủy" disabled={busy} onPress={dismiss} />
      </Screen>
    </SafeAreaView>
  </Modal>
}

const styles = StyleSheet.create({
  headerRow: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', gap: 8, flexWrap: 'wrap' },
  subTitle: { fontFamily: fonts.semibold, fontSize: 14, color: colors.ink },
  strong: { fontFamily: fonts.semibold, fontSize: 14, color: colors.ink },
  overrunCard: { borderWidth: 1, borderColor: colors.border, borderRadius: 12, padding: 12, gap: 4, backgroundColor: colors.white },
  optionRow: { flexDirection: 'row', alignItems: 'center', gap: 10, padding: 12 },
  optionSelected: { borderColor: colors.mint, backgroundColor: colors.mintSoft },
})
