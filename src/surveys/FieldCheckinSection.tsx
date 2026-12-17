import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Image } from 'expo-image'
import { useEffect, useRef, useState } from 'react'
import { Linking, Modal, Platform, StyleSheet, Text, View } from 'react-native'
import { SafeAreaView } from 'react-native-safe-area-context'
import { ApiError } from '../api/client'
import { uploadMultipartNative } from '../api/nativeUpload'
import { Button, Detail, Field, Heading, Loading, Notice, Screen } from '../ui/components'
import { colors, fonts, ui } from '../ui/theme'
import { dateTime, OrderStatus } from './components'
import { getAttemptFieldEvidences, getAttemptFieldEvidenceUrl, requestFieldCheckinChallenge, submitFieldCheckin } from './fieldCheckinApi'
import { captureFieldLocation, captureFieldPhoto, getFieldCheckinDeviceInfo } from './fieldCheckinCapture'
import type { CaptureFieldEvidenceView, CapturedFieldLocation, CapturedFieldPhoto, FieldCheckinChallengeView } from './fieldCheckinTypes'
import {
  buildFieldCheckinFormData,
  buildFieldCheckinParameters,
  canAttemptFieldCheckin,
  challengeRemainingSeconds,
  distanceReferenceSourceLabels,
  fieldCheckinStatusLabels,
  formatCountdown,
  formatFileSize,
  formatMeters,
  shortSha256,
  shouldRenewChallengeOnError,
  validateLocalCheckinSubmission,
} from './fieldCheckinWorkflow'
import { randomUuid } from './sha256'
import { v3Error } from './v3Api'
import type { V3CaptureAttempt } from './v3Types'

export const attemptFieldEvidencesKey = (orderId: string, attemptId: string) => ['attempt-field-evidences', orderId, attemptId]

type SectionProps = {
  token: string
  orderId: string
  attempt: V3CaptureAttempt
  refreshAttempt: () => Promise<void>
}

export function FieldCheckinSection({ token, orderId, attempt, refreshAttempt }: SectionProps) {
  const client = useQueryClient()
  const [modalOpen, setModalOpen] = useState(false)
  const [previewEvidence, setPreviewEvidence] = useState<CaptureFieldEvidenceView | null>(null)
  const canCheckin = canAttemptFieldCheckin(attempt.status)

  const evidences = useQuery({
    queryKey: attemptFieldEvidencesKey(orderId, attempt.captureAttemptId),
    queryFn: ({ signal }) => getAttemptFieldEvidences(token, orderId, attempt.captureAttemptId, signal),
    retry: false,
  })

  const statusLabel = attempt.latestFieldCheckinStatus
    ? fieldCheckinStatusLabels[attempt.latestFieldCheckinStatus] ?? attempt.latestFieldCheckinStatus
    : attempt.hasValidFieldCheckin
      ? 'Đã xác minh'
      : 'Chưa xác minh'

  const handleSuccess = async () => {
    setModalOpen(false)
    await Promise.all([
      client.invalidateQueries({ queryKey: attemptFieldEvidencesKey(orderId, attempt.captureAttemptId) }),
      refreshAttempt(),
    ])
  }

  return <View style={[ui.card, ui.smallStack]}>
    <View style={styles.headerRow}>
      <Text style={ui.heading}>Xác minh hiện trường</Text>
      <OrderStatus label={statusLabel} />
    </View>

    {attempt.hasValidFieldCheckin ? <Notice
      title={attempt.latestFieldCheckinStatus === 'FLAGGED_OUT_OF_RANGE' ? 'Đã xác minh (có cảnh báo ngoài phạm vi)' : 'Đã xác minh hiện trường hợp lệ'}
      description={attempt.latestFieldCheckinAt ? `Ghi nhận lúc ${dateTime(attempt.latestFieldCheckinAt)}. Bạn có thể tiếp tục bấm Bắt đầu bay.` : 'Bạn có thể tiếp tục bấm Bắt đầu bay.'}
    /> : canCheckin ? <Notice
      error
      title="Chưa xác minh ảnh hiện trường"
      description="Chụp ảnh trực tiếp tại vườn kèm GPS từ điện thoại để xác minh hiện trường trước khi cất cánh."
    /> : <Text style={ui.muted}>Lần bay không còn ở bước xác minh trước bay.</Text>}

    {canCheckin ? <Button
      title={attempt.hasValidFieldCheckin ? 'Chụp thêm ảnh xác minh' : 'Xác minh hiện trường'}
      icon="camera-outline"
      secondary={Boolean(attempt.hasValidFieldCheckin)}
      onPress={() => setModalOpen(true)}
    /> : null}

    {evidences.isPending ? <Loading /> : evidences.isError ? <Notice
      error
      title="Không tải được ảnh check-in đã nộp"
      description={v3Error(evidences.error)}
    /> : evidences.data.length > 0 ? <View style={ui.smallStack}>
      <Text style={styles.subTitle}>Bằng chứng đã nộp ({evidences.data.length})</Text>
      {evidences.data.map(item => <View key={item.evidenceId} style={styles.evidenceCard}>
        <View style={styles.headerRow}>
          <Text style={styles.strong}>{fieldCheckinStatusLabels[item.verificationStatus] ?? item.verificationStatus}</Text>
          <Text style={ui.muted}>{dateTime(item.serverReceivedAt)}</Text>
        </View>
        <Text style={ui.muted}>
          Khoảng cách: {formatMeters(item.distanceToFarmMeters)} / {formatMeters(item.allowedRadiusMeters)} ({distanceReferenceSourceLabels[item.distanceReferenceSource] ?? item.distanceReferenceSource})
        </Text>
        <Text style={ui.muted}>
          GPS: {item.latitude.toFixed(6)}, {item.longitude.toFixed(6)} (±{Math.round(item.horizontalAccuracyMeters)} m)
        </Text>
        <Text style={ui.muted}>SHA-256: {shortSha256(item.sha256)} · {formatFileSize(item.fileSizeBytes)}</Text>
        {item.verificationNote ? <Text style={styles.warnText}>{item.verificationNote}</Text> : null}
        {item.note ? <Text style={ui.text}>Ghi chú: {item.note}</Text> : null}
        <Button secondary title="Xem ảnh bằng chứng" icon="image-outline" onPress={() => setPreviewEvidence(item)} />
      </View>)}
    </View> : null}

    {modalOpen ? <FieldCheckinModal
      token={token}
      orderId={orderId}
      attemptId={attempt.captureAttemptId}
      onDone={handleSuccess}
      onClose={() => setModalOpen(false)}
    /> : null}

    {previewEvidence ? <EvidencePreviewModal
      token={token}
      orderId={orderId}
      attemptId={attempt.captureAttemptId}
      evidence={previewEvidence}
      onClose={() => setPreviewEvidence(null)}
    /> : null}
  </View>
}

function FieldCheckinModal({
  token, orderId, attemptId, onDone, onClose,
}: {
  token: string
  orderId: string
  attemptId: string
  onDone: () => Promise<void>
  onClose: () => void
}) {
  const [challenge, setChallenge] = useState<FieldCheckinChallengeView | null>(null)
  const [photo, setPhoto] = useState<CapturedFieldPhoto | null>(null)
  const [location, setLocation] = useState<CapturedFieldLocation | null>(null)
  const [note, setNote] = useState('')
  const [localError, setLocalError] = useState<string | null>(null)
  const [capturing, setCapturing] = useState(false)
  const [locating, setLocating] = useState(false)
  const [now, setNow] = useState(() => Date.now())
  const operationIdRef = useRef<string | null>(null)
  const uploadingRef = useRef(false)

  const challengeMutation = useMutation({
    retry: false,
    mutationFn: () => requestFieldCheckinChallenge(token, orderId, attemptId),
    onSuccess: data => {
      setChallenge(data)
      setNow(Date.now())
      setLocalError(null)
    },
  })

  useEffect(() => {
    challengeMutation.mutate()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [orderId, attemptId])

  useEffect(() => {
    if (!challenge) return
    const timer = setInterval(() => setNow(Date.now()), 1000)
    return () => clearInterval(timer)
  }, [challenge])

  const remaining = challenge ? challengeRemainingSeconds(challenge.expiresAt, now) : 0
  const quotaReached = challenge ? challenge.existingEvidenceCount >= challenge.maxEvidencesPerStagePerAttempt : false
  const expired = Boolean(challenge) && remaining <= 0

  async function refreshLocationOnly() {
    setLocating(true)
    setLocalError(null)
    try {
      const next = await captureFieldLocation()
      setLocation(next)
    } catch (error) {
      setLocalError(error instanceof Error ? error.message : 'Không lấy được vị trí GPS.')
    } finally {
      setLocating(false)
    }
  }

  async function takePhotoAndLocation() {
    if (!challenge) return
    setCapturing(true)
    setLocalError(null)
    uploadMutation.reset()
    try {
      const captured = await captureFieldPhoto(challenge.maxFileSizeBytes)
      if (!captured) return
      // Ảnh mới → sinh operationId mới và giữ nguyên operationId đó nếu upload cần retry.
      operationIdRef.current = randomUuid()
      setPhoto(captured)
      setLocating(true)
      try {
        const nextLocation = await captureFieldLocation()
        setLocation(nextLocation)
      } finally {
        setLocating(false)
      }
    } catch (error) {
      setLocalError(error instanceof Error ? error.message : 'Không chụp được ảnh từ máy ảnh.')
    } finally {
      setCapturing(false)
    }
  }

  const uploadMutation = useMutation({
    retry: false,
    mutationFn: async () => {
      if (!challenge || !photo || !location) throw new Error('Cần chụp ảnh và lấy vị trí GPS trước khi gửi.')
      const validation = validateLocalCheckinSubmission(challenge, photo, location, Date.now())
      if (validation) throw new Error(validation)
      const operationId = operationIdRef.current ?? randomUuid()
      operationIdRef.current = operationId
      const { clientPlatform, deviceModel } = getFieldCheckinDeviceInfo()
      const payload = {
        photo,
        location,
        nonce: challenge.nonce,
        operationId,
        clientPlatform,
        deviceModel,
        stage: 'PRE_FLIGHT_CHECKIN' as const,
        note,
      }
      if (Platform.OS !== 'web') {
        return uploadMultipartNative<CaptureFieldEvidenceView>(
          `/api/v3/system-manager/survey-orders/${encodeURIComponent(orderId)}/capture-attempts/${encodeURIComponent(attemptId)}/field-checkin`,
          {
            token,
            fileUri: photo.uri,
            mimeType: photo.contentType,
            fieldName: 'file',
            parameters: buildFieldCheckinParameters(payload),
            timeoutMs: 60_000,
          },
        )
      }
      return submitFieldCheckin(token, orderId, attemptId, buildFieldCheckinFormData(payload))
    },
    onSuccess: async () => {
      await onDone()
    },
    onError: error => {
      if (error instanceof ApiError && shouldRenewChallengeOnError(error.code)) {
        setPhoto(null)
        operationIdRef.current = null
        challengeMutation.mutate()
      }
    },
    onSettled: () => { uploadingRef.current = false },
  })

  const validationError = challenge && photo && location ? validateLocalCheckinSubmission(challenge, photo, location, now) : null
  const busy = challengeMutation.isPending || capturing || locating || uploadMutation.isPending
  const dismiss = () => { if (!uploadMutation.isPending) onClose() }

  return <Modal visible animationType="slide" presentationStyle="pageSheet" onRequestClose={dismiss}>
    <SafeAreaView style={ui.fill}>
      <Screen>
        <Heading
          title="Xác minh hiện trường"
          description="Chụp ảnh trực tiếp tại nông trại kèm vị trí GPS để xác minh hiện trường trước khi bay."
        />

        {challengeMutation.isPending && !challenge ? <Loading /> : null}
        {challengeMutation.isError ? <View style={ui.smallStack}>
          <Notice error title="Không mở được phiên xác minh" description={v3Error(challengeMutation.error)} />
          <Button secondary title="Thử lại" onPress={() => challengeMutation.mutate()} />
        </View> : null}

        {challenge ? <View style={[ui.card, ui.smallStack]}>
          <Detail label="Thời hạn phiên chụp" value={expired ? 'Đã hết hạn' : formatCountdown(remaining)} />
          <Detail label="Số ảnh đã nộp" value={`${challenge.existingEvidenceCount} / ${challenge.maxEvidencesPerStagePerAttempt}`} />
          <Detail label="Bán kính cho phép" value={`${formatMeters(challenge.allowedRadiusMeters)} (${distanceReferenceSourceLabels[challenge.distanceReferenceSource] ?? challenge.distanceReferenceSource})`} />
          <Detail label="Sai số GPS tối đa" value={`≤ ${formatMeters(challenge.maxGpsAccuracyMeters)}`} />
          <Detail label="Dung lượng ảnh tối đa" value={formatFileSize(challenge.maxFileSizeBytes)} />
          {expired ? <Button secondary title="Lấy mã phiên mới" loading={challengeMutation.isPending} onPress={() => { setPhoto(null); operationIdRef.current = null; challengeMutation.mutate() }} /> : null}
        </View> : null}

        {quotaReached ? <Notice error title="Đã đạt số ảnh xác minh tối đa" description="Lần bay này đã nộp đủ số lượng ảnh cho phép." /> : null}

        {challenge && !quotaReached && !expired ? <Button
          title={photo ? 'Chụp lại bằng máy ảnh' : 'Mở máy ảnh chụp hiện trường'}
          icon="camera-outline"
          secondary={Boolean(photo)}
          loading={capturing}
          disabled={busy}
          onPress={() => { void takePhotoAndLocation() }}
        /> : null}

        {photo ? <View style={[ui.card, ui.smallStack]}>
          <Text style={ui.heading}>Ảnh vừa chụp</Text>
          <Image source={{ uri: photo.uri }} style={styles.previewImage} contentFit="cover" />
          <Detail label="Dung lượng" value={formatFileSize(photo.fileSizeBytes)} />
          <Detail label="Thời điểm chụp" value={dateTime(photo.deviceCapturedAt)} />
          <Detail label="SHA-256" value={shortSha256(photo.sha256)} />
        </View> : null}

        {location ? <View style={[ui.card, ui.smallStack]}>
          <Text style={ui.heading}>Vị trí GPS</Text>
          <Detail label="Tọa độ" value={`${location.latitude.toFixed(6)}, ${location.longitude.toFixed(6)}`} />
          <Detail label="Sai số GPS" value={`±${Math.round(location.horizontalAccuracyMeters)} m`} />
          <Detail label="Định vị giả lập" value={location.isMockLocationDetected ? 'Phát hiện giả lập!' : 'Hợp lệ'} />
          <Button secondary title="Lấy lại GPS" icon="locate-outline" loading={locating} disabled={busy} onPress={() => { void refreshLocationOnly() }} />
        </View> : photo ? <Button secondary title="Lấy vị trí GPS" icon="locate-outline" loading={locating} disabled={busy} onPress={() => { void refreshLocationOnly() }} /> : null}

        {photo ? <Field
          label="Ghi chú hiện trường (không bắt buộc)"
          placeholder="Ví dụ: Đã tập kết drone tại đầu vườn, thời tiết quang đãng"
          value={note}
          onChangeText={setNote}
          multiline
          maxLength={500}
          editable={!uploadMutation.isPending}
        /> : null}

        {localError ? <Notice error title={localError} /> : null}
        {!localError && validationError ? <Notice error title={validationError} /> : null}
        {uploadMutation.error ? <Notice error title={v3Error(uploadMutation.error)} /> : null}

        {photo && location && !quotaReached && !expired ? <Button
          title="Gửi ảnh xác minh"
          icon="cloud-upload-outline"
          loading={uploadMutation.isPending}
          disabled={busy || Boolean(validationError)}
          onPress={() => {
            if (uploadingRef.current) return
            uploadingRef.current = true
            uploadMutation.mutate()
          }}
        /> : null}

        <Button secondary title="Đóng" disabled={uploadMutation.isPending} onPress={dismiss} />
      </Screen>
    </SafeAreaView>
  </Modal>
}

function EvidencePreviewModal({
  token, orderId, attemptId, evidence, onClose,
}: {
  token: string
  orderId: string
  attemptId: string
  evidence: CaptureFieldEvidenceView
  onClose: () => void
}) {
  // Pre-signed URL chỉ có hiệu lực 10 phút và trả Cache-Control: no-store → luôn lấy mới khi mở, không cache dài hạn.
  const urlQuery = useQuery({
    queryKey: ['field-evidence-url', orderId, attemptId, evidence.evidenceId],
    queryFn: ({ signal }) => getAttemptFieldEvidenceUrl(token, orderId, attemptId, evidence.evidenceId, signal),
    staleTime: 0,
    gcTime: 0,
    retry: false,
  })
  const mapsUrl = `https://www.google.com/maps/search/?api=1&query=${evidence.latitude},${evidence.longitude}`

  return <Modal visible animationType="slide" presentationStyle="pageSheet" onRequestClose={onClose}>
    <SafeAreaView style={ui.fill}>
      <Screen>
        <Heading
          title="Chi tiết ảnh xác minh"
          description={fieldCheckinStatusLabels[evidence.verificationStatus] ?? evidence.verificationStatus}
        />
        {urlQuery.isPending ? <Loading /> : urlQuery.isError ? <View style={ui.smallStack}>
          <Notice error title="Không tải được đường dẫn ảnh" description={v3Error(urlQuery.error)} />
          <Button secondary title="Tải lại đường dẫn ảnh" onPress={() => { void urlQuery.refetch() }} />
        </View> : <View style={[ui.card, ui.smallStack]}>
          <Image source={{ uri: urlQuery.data.url }} style={styles.fullPreviewImage} contentFit="contain" cachePolicy="none" />
          <Button secondary title="Tải lại ảnh (làm mới liên kết)" onPress={() => { void urlQuery.refetch() }} />
        </View>}

        <View style={[ui.card, ui.smallStack]}>
          <Detail label="Trạng thái" value={fieldCheckinStatusLabels[evidence.verificationStatus] ?? evidence.verificationStatus} />
          <Detail label="Khoảng cách tới vườn" value={`${formatMeters(evidence.distanceToFarmMeters)} / ${formatMeters(evidence.allowedRadiusMeters)}`} />
          <Detail label="Nguồn đối chiếu" value={distanceReferenceSourceLabels[evidence.distanceReferenceSource] ?? evidence.distanceReferenceSource} />
          <Detail label="Tọa độ GPS" value={`${evidence.latitude.toFixed(6)}, ${evidence.longitude.toFixed(6)} (±${Math.round(evidence.horizontalAccuracyMeters)} m)`} />
          <Detail label="Chụp lúc (thiết bị)" value={dateTime(evidence.deviceCapturedAt)} />
          <Detail label="Máy chủ nhận lúc" value={dateTime(evidence.serverReceivedAt)} />
          <Detail label="Thiết bị" value={[evidence.clientPlatform, evidence.deviceModel].filter(Boolean).join(' · ')} />
          <Detail label="SHA-256" value={shortSha256(evidence.sha256)} />
          <Detail label="Dung lượng" value={formatFileSize(evidence.fileSizeBytes)} />
          {evidence.verificationNote ? <Notice error title="Ghi chú xác minh" description={evidence.verificationNote} /> : null}
          {evidence.note ? <Detail label="Ghi chú người vận hành" value={evidence.note} /> : null}
        </View>

        <Button secondary title="Mở tọa độ trên Google Maps" icon="map-outline" onPress={() => { void Linking.openURL(mapsUrl) }} />
        <Button title="Đóng" onPress={onClose} />
      </Screen>
    </SafeAreaView>
  </Modal>
}

const styles = StyleSheet.create({
  headerRow: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', gap: 8, flexWrap: 'wrap' },
  subTitle: { fontFamily: fonts.semibold, fontSize: 14, color: colors.ink, marginTop: 4 },
  strong: { fontFamily: fonts.semibold, fontSize: 14, color: colors.ink },
  warnText: { fontFamily: fonts.medium, fontSize: 13, color: colors.danger },
  evidenceCard: { borderWidth: 1, borderColor: colors.border, borderRadius: 12, padding: 12, gap: 6, backgroundColor: colors.white },
  previewImage: { width: '100%', height: 220, borderRadius: 10, backgroundColor: colors.mist },
  fullPreviewImage: { width: '100%', height: 320, borderRadius: 10, backgroundColor: colors.mist },
})
