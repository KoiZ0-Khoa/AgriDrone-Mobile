import { useRef, useState } from 'react'
import { useMutation, useQuery } from '@tanstack/react-query'
import { Pressable, StyleSheet, Text, View } from 'react-native'
import { ApiError } from '../api/client'
import { Button, Field, Icon, Loading, Notice } from '../ui/components'
import { colors, fonts, ui } from '../ui/theme'
import { flightStyles } from './CaptureFlights'
import { completePreflight, getPreflightChecklist, v3Error } from './v3Api'
import type { ActiveMissionChecklist, MissionListItem } from './v3Types'
import { allChecklistPassed, preflightPayload, v3OperationFor, type V3Operation } from './v3Workflow'

type Props = { token: string; farmId: string; mission: MissionListItem; done: () => Promise<void> }

// Checklist trước bay của lần bay V3. Gửi qua route của Mission với Idempotency-Key (UUID) giữ nguyên khi gửi lại cùng nội dung.
export function PreflightChecklist({ token, farmId, mission, done }: Props) {
  const checklist = useQuery({ queryKey: ['preflight-checklist', farmId, mission.id], queryFn: ({ signal }) => getPreflightChecklist(token, farmId, mission.id, signal), staleTime: 0 })
  const [changed, setChanged] = useState(false)
  if (checklist.isPending) return <Loading />
  if (checklist.isError) return <View style={ui.stack}>
    <Notice error title="Không tải được checklist" description={v3Error(checklist.error)} />
    <Button secondary title="Tải lại checklist" onPress={() => { void checklist.refetch() }} />
  </View>
  // key theo phiên bản checklist: đổi checklist thì form được làm mới, không giữ câu trả lời cũ.
  // Form được dựng lại nên thông báo lỗi trong form mất theo; giữ thông báo ở đây để người dùng biết vì sao câu trả lời bị xóa.
  return <View style={ui.stack}>
    {changed ? <Notice error title="Checklist vừa được thay đổi" description="Câu trả lời cũ đã được xóa. Kiểm tra lại theo checklist mới rồi gửi." /> : null}
    <ChecklistForm key={`${checklist.data.definitionId}:${checklist.data.versionNumber}`} token={token} farmId={farmId} mission={mission} checklist={checklist.data}
      reloadChecklist={async () => { setChanged(true); await checklist.refetch() }} done={done} />
  </View>
}

function ChecklistForm({ token, farmId, mission, checklist, reloadChecklist, done }: Props & { checklist: ActiveMissionChecklist; reloadChecklist: () => Promise<void> }) {
  const [answers, setAnswers] = useState<Record<string, boolean>>({})
  const [suitable, setSuitable] = useState(false)
  const [notes, setNotes] = useState('')
  const [confirmUnsuitable, setConfirmUnsuitable] = useState(false)
  const operation = useRef<(V3Operation & { completedAt: string }) | null>(null)
  const sending = useRef(false)
  const passed = allChecklistPassed(checklist, answers)
  const answered = checklist.items.every(item => typeof answers[item.key] === 'boolean')
  const mutation = useMutation({
    retry: false,
    mutationFn: async () => {
      const payload = preflightPayload(checklist, mission, answers, suitable, notes)
      // Cùng nội dung thì giữ khóa và thời điểm hoàn tất; đổi nội dung thì tạo khóa và thời điểm mới.
      const next = v3OperationFor(operation.current, payload)
      operation.current = next === operation.current ? operation.current : { ...next, completedAt: new Date().toISOString() }
      return completePreflight(token, farmId, mission.id, { ...payload, deviceCompletedAt: operation.current.completedAt }, operation.current.operationId)
    },
    onSuccess: done,
    onError: async error => {
      if (error instanceof ApiError && error.code === 'MissionPreflight.StaleChecklistDefinition') await reloadChecklist()
    },
    onSettled: () => { sending.current = false },
  })
  const locked = mutation.isPending || mutation.isSuccess
  const change = (update: () => void) => { if (locked) return; update(); setConfirmUnsuitable(false); mutation.reset() }
  const submit = () => {
    if (sending.current || locked) return
    if (!suitable && !confirmUnsuitable) { setConfirmUnsuitable(true); return }
    sending.current = true
    mutation.mutate()
  }
  return <View style={ui.stack}>
    <Text style={ui.muted}>Kiểm tra từng điều kiện tại hiện trường. Checklist phiên bản {checklist.versionNumber}.</Text>
    {checklist.items.map(item => <View key={item.key} style={[ui.smallStack, styles.item]}>
      <Text style={flightStyles.strong}>{item.prompt}{item.required ? '' : ' (không bắt buộc)'}</Text>
      <View style={ui.row} accessibilityRole="radiogroup" accessibilityLabel={item.prompt}>
        <Choice label="Đạt" selected={answers[item.key] === true} disabled={locked} onPress={() => change(() => setAnswers(value => ({ ...value, [item.key]: true })))} />
        <Choice label="Không đạt" danger selected={answers[item.key] === false} disabled={locked}
          onPress={() => change(() => { setAnswers(value => ({ ...value, [item.key]: false })); setSuitable(false) })} />
      </View>
    </View>)}
    <Pressable accessibilityRole="checkbox" accessibilityLabel="Phù hợp để bay" aria-checked={suitable} aria-disabled={locked || !passed} disabled={locked || !passed}
      onPress={() => change(() => setSuitable(value => !value))} style={({ pressed }) => [styles.suitable, suitable && styles.suitableOn, !passed && styles.dim, pressed && ui.pressed]}>
      <Icon name={suitable ? 'checkbox' : 'square-outline'} color={suitable ? colors.mint : colors.muted} />
      <View style={[ui.grow, ui.smallStack]}>
        <Text style={flightStyles.strong}>Phù hợp để bay</Text>
        <Text style={ui.muted}>{passed ? 'Chỉ chọn khi đã sẵn sàng bay.' : 'Chọn được khi mọi điều kiện đều đạt.'}</Text>
      </View>
    </Pressable>
    <Field label="Ghi chú (không bắt buộc)" value={notes} onChangeText={value => change(() => setNotes(value))} multiline maxLength={2000} editable={!locked} />
    {confirmUnsuitable && !mutation.isSuccess ? <Notice error title="Ghi nhận không phù hợp để bay?"
      description="Sau khi gửi, không làm lại được checklist cho lần bay này và lần bay sẽ chưa bắt đầu được. Chỉ gửi khi chắc chắn không bay hôm nay." /> : null}
    {mutation.error ? <Notice error title={v3Error(mutation.error)} /> : null}
    {mutation.isSuccess ? <Notice title={mutation.data.reusedOperation ? 'Checklist đã được ghi nhận từ trước.' : 'Đã hoàn tất checklist.'} /> : null}
    <Button title={!suitable ? (confirmUnsuitable ? 'Xác nhận không phù hợp để bay' : 'Gửi checklist') : 'Hoàn tất checklist'} icon="checkmark-done-outline"
      loading={mutation.isPending} disabled={!answered || mutation.isSuccess} onPress={submit} />
    {confirmUnsuitable && !locked ? <Button secondary title="Quay lại kiểm tra" onPress={() => setConfirmUnsuitable(false)} /> : null}
  </View>
}

function Choice({ label, selected, disabled, danger, onPress }: { label: string; selected: boolean; disabled: boolean; danger?: boolean; onPress: () => void }) {
  return <Pressable accessibilityRole="radio" aria-checked={selected} aria-disabled={disabled} accessibilityLabel={label} disabled={disabled} onPress={onPress}
    style={({ pressed }) => [styles.choice, selected && (danger ? styles.choiceNo : styles.choiceYes), pressed && ui.pressed]}>
    <Text style={[styles.choiceText, selected && (danger ? styles.choiceNoText : styles.choiceYesText)]}>{label}</Text>
  </Pressable>
}

const styles = StyleSheet.create({
  item: { borderTopWidth: 1, borderTopColor: colors.border, paddingTop: 12 },
  choice: { flex: 1, minHeight: 44, borderRadius: 10, borderWidth: 1, borderColor: colors.border, alignItems: 'center', justifyContent: 'center', backgroundColor: colors.white },
  choiceYes: { borderColor: colors.mint, backgroundColor: colors.mintSoft },
  choiceNo: { borderColor: colors.danger, backgroundColor: colors.dangerSoft },
  choiceText: { fontFamily: fonts.medium, color: colors.ink, fontSize: 15 },
  choiceYesText: { color: colors.mint, fontFamily: fonts.semibold },
  choiceNoText: { color: colors.danger, fontFamily: fonts.semibold },
  suitable: { flexDirection: 'row', alignItems: 'center', gap: 12, padding: 14, borderRadius: 12, borderWidth: 1, borderColor: colors.border, backgroundColor: colors.white },
  suitableOn: { borderColor: colors.mint, backgroundColor: colors.mintSoft },
  dim: { opacity: 0.6 },
})
