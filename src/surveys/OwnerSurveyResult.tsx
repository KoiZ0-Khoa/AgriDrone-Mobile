import { useEffect, useMemo, useState } from 'react'
import { router, Stack, useIsFocused, useLocalSearchParams } from 'expo-router'
import { useQuery } from '@tanstack/react-query'
import { Image } from 'expo-image'
import { BackHandler, RefreshControl, StyleSheet, Text, View } from 'react-native'
import { SafeAreaView } from 'react-native-safe-area-context'
import { useAuth } from '../auth/AuthProvider'
import { Button, DataError, Empty, Heading, Loading, Notice, Screen } from '../ui/components'
import { colors, ui } from '../ui/theme'
import { validGuid } from './baseMapWorkflow'
import { RecordCard, SurveyAccess, dateTime } from './components'
import { ownerSurveyPoles, poleLabel, surveyResultLabel, type MapPole, type PublishedSurvey } from './publishedSurvey'
import { getLatestSurvey, getPublishedSurvey, getSurveyMap, getSurveyOrthophoto, orthophotoUri, surveyImageSource } from './publishedSurveyApi'
import { SurveyMap } from './SurveyMap'

const resultKey = (orderId: string) => ['owner-published-survey', orderId] as const

export function LatestOwnerSurvey({ farmId }: { farmId: string }) {
  const token = useAuth().session!.accessToken
  const focused = useIsFocused()
  const latest = useQuery({ queryKey: ['owner-latest-survey', farmId], enabled: focused, staleTime: 0,
    queryFn: ({ signal }) => getLatestSurvey(token, farmId, signal) })
  const orderId = latest.data?.orderId
  const result = useQuery({ queryKey: resultKey(orderId ?? ''), enabled: focused && !!orderId, staleTime: 0,
    queryFn: ({ signal }) => getPublishedSurvey(token, orderId!, signal) })
  const data = result.isError ? null : result.data
  if (latest.isPending || (orderId && result.isPending)) return <View style={ui.card}><Loading /></View>
  if (latest.isError || result.isError) return <View style={ui.card}><Text style={ui.heading}>Kết quả khảo sát</Text>
    <DataError error={latest.error ?? result.error} retry={() => { void (latest.isError ? latest.refetch() : result.refetch()) }} /></View>
  if (!data || data.summary.farmId.toLowerCase() !== farmId.toLowerCase()) return <View style={ui.card}>
    <Text style={ui.heading}>Kết quả khảo sát</Text><Text style={ui.muted}>Nông trại chưa có kết quả đã phát hành.</Text>
  </View>
  const flagged = ownerSurveyPoles(data).filter(pole => pole.findings.length > 0).length
  const open = (view: 'list' | 'map') => router.push({ pathname: '/surveys/results/[orderId]',
    params: { orderId: data.summary.orderId, view } })
  return <View style={ui.card}>
    <Text style={ui.heading}>Kết quả khảo sát mới nhất</Text>
    <Text style={ui.muted}>Phát hành {dateTime(data.summary.publishedAt)} · {data.verifiedPoleCount} trụ</Text>
    <Text style={flagged ? styles.flaggedText : ui.text}>{surveyResultLabel(data, flagged)}</Text>
    {flagged ? <Button title={'Xem ' + flagged + ' trụ cần kiểm tra'} icon="list-outline" onPress={() => open('list')} /> : null}
    <Button title="Xem bản đồ" icon="map-outline" secondary={flagged > 0} onPress={() => open('map')} />
  </View>
}

export function OwnerSurveyResult() {
  const { orderId = '', view } = useLocalSearchParams<{ orderId: string; view?: string }>()
  return <SurveyAccess>{validGuid(orderId) ? <Result key={orderId} orderId={orderId} initialView={view} />
    : <Screen><Empty title="Liên kết kết quả không hợp lệ" /></Screen>}</SurveyAccess>
}

function Result({ orderId, initialView }: { orderId: string; initialView?: string }) {
  const token = useAuth().session!.accessToken
  const [mode, setMode] = useState(initialView === 'map' ? 'map' : 'list')
  const [selected, select] = useState<string | null>(null)
  const [focusId, setFocus] = useState<string | null>(null)
  const [evidenceId, setEvidence] = useState<string | null>(null)
  const [limit, setLimit] = useState(20)
  const isFocused = useIsFocused()
  const query = useQuery({ queryKey: resultKey(orderId), queryFn: ({ signal }) => getPublishedSurvey(token, orderId, signal),
    staleTime: 0 })
  const data = query.isError ? null : query.data
  const poles = useMemo(() => data ? ownerSurveyPoles(data) : [], [data])
  const flagged = poles.filter(pole => pole.findings.length > 0)
  const map = useQuery({ queryKey: ['owner-survey-map', data?.summary.farmId, data?.summary.mapVersionId],
    enabled: !!data && mode === 'map', staleTime: 60_000,
    queryFn: ({ signal }) => getSurveyMap(token, data!.summary.farmId, data!.summary.mapVersionId, signal) })
  const missionId = map.data?.sourceMissionId
  const photo = useQuery({ queryKey: ['owner-survey-photo', data?.summary.farmId, missionId],
    enabled: mode === 'map' && !!missionId && !!data && (!map.data?.previewUrl || !map.data.bounds),
    queryFn: ({ signal }) => getSurveyOrthophoto(token, data!.summary.farmId, missionId!, signal) })
  useEffect(() => {
    if (!isFocused || (!evidenceId && mode !== 'map')) return
    const listener = BackHandler.addEventListener('hardwareBackPress', () => {
      if (evidenceId) { setEvidence(null); return true }
      if (initialView !== 'map') { setMode('list'); return true }
      return false
    })
    return () => listener.remove()
  }, [evidenceId, initialView, isFocused, mode])

  if (query.isPending) return <Screen><Loading /></Screen>
  if (query.isError) return <Screen><DataError error={query.error} retry={() => { void query.refetch() }} /></Screen>
  if (!data) return <Screen><Empty title="Kết quả chưa có hoặc không còn khả dụng" description="Kết quả sẽ hiện sau khi được phát hành." /></Screen>
  const orthophoto = photo.data?.status === 'COMPLETED' && photo.data.previewUrl ? photo.data : map.data
  const evidence = poles.find(pole => pole.id === evidenceId)
  function useMap(pole?: MapPole) {
    setEvidence(null)
    setFocus(pole?.id ?? null)
    if (pole) select(pole.id)
    setMode('map')
  }

  return <View style={ui.fill}>
    <Stack.Screen options={{
      ...(mode === 'list' ? { orientation: 'portrait' as const } : {}),
      ...(evidence ? { headerBackVisible: false, gestureEnabled: false } : {}),
    }} />
    {mode === 'map' ? <SurveyMap data={{ poles, boundary: data.boundaryGeoJson ?? map.data?.boundaryGeoJson ?? null,
      bounds: orthophoto?.bounds ?? map.data?.bounds ?? null, previewUrl: orthophotoUri(orthophoto?.previewUrl) }}
      selectedId={selected} onSelect={select} focusId={focusId} onEvidence={pole => setEvidence(pole.id)}
      onList={() => setMode('list')} previewLoading={map.isFetching || photo.isFetching}
      reloadImage={() => { void map.refetch(); if (missionId) void photo.refetch() }} /> : <>
      <Screen refreshControl={<RefreshControl refreshing={query.isRefetching} onRefresh={() => { void query.refetch() }} />}>
        <ResultHeading result={data} flagged={flagged.length} />
        <Button title="Xem bản đồ" icon="map-outline" secondary onPress={() => useMap()} />
        {flagged.slice(0, limit).map(pole => <RecordCard key={pole.id} title={poleLabel(pole)} description={pole.findings.join(' · ')}
          note={pole.images.length ? 'Xem ảnh minh chứng' : undefined} onPress={() => { select(pole.id); setEvidence(pole.id) }} />)}
        {flagged.length > limit ? <Button title="Xem thêm trụ" secondary onPress={() => setLimit(value => value + 20)} /> : null}
      </Screen>
    </>}
    {evidence ? <EvidencePanel key={evidence.id} pole={evidence} token={token} orderId={orderId}
      onClose={() => setEvidence(null)} onMap={mode === 'list' ? () => useMap(evidence) : undefined} /> : null}
  </View>
}

function ResultHeading({ result, flagged }: { result: PublishedSurvey; flagged: number }) {
  return <View style={ui.smallStack}>
    <Heading title={flagged ? 'Trụ cần kiểm tra' : 'Kết quả khảo sát'} description={'Phát hành ' + dateTime(result.summary.publishedAt)} />
    <Text style={flagged ? styles.flaggedText : ui.text}>{surveyResultLabel(result, flagged)}</Text>
    {result.limitationNotice && result.healthAssessmentStatus !== 'NotAssessed' ? <Text style={ui.muted}>{result.limitationNotice}</Text> : null}
  </View>
}

function EvidencePanel({ pole, token, orderId, onClose, onMap }: {
  pole: MapPole; token: string; orderId: string; onClose: () => void; onMap?: () => void
}) {
  const [index, setIndex] = useState(0)
  const [retry, setRetry] = useState(0)
  const [failed, setFailed] = useState(false)
  const id = pole.images[index]
  function selectImage(next: number) { setFailed(false); setIndex(next) }
  return <SafeAreaView edges={['left', 'right', 'bottom']} style={styles.evidence} accessibilityViewIsModal>
    <Screen>
      <Button title="Đóng" secondary icon="close" onPress={onClose} />
      <Heading title={poleLabel(pole)} description={pole.findings.join(' · ')} />
      {id ? <View style={ui.smallStack}>
        <Text style={ui.muted}>Ảnh minh chứng {index + 1}/{pole.images.length}</Text>
        {failed ? <><Notice error title="Chưa tải được ảnh này" /><Button title="Tải lại ảnh" secondary onPress={() => { setFailed(false); setRetry(value => value + 1) }} /></>
          : <Image key={id + ':' + retry} source={surveyImageSource(token, orderId, id)} cachePolicy="none" style={styles.image}
            contentFit="contain" accessibilityLabel="Ảnh minh chứng của trụ" onError={() => setFailed(true)} />}
        {pole.images.length > 1 ? <View style={ui.row}>
          <View style={ui.grow}><Button title="Ảnh trước" secondary disabled={index === 0} onPress={() => selectImage(index - 1)} /></View>
          <View style={ui.grow}><Button title="Ảnh sau" secondary disabled={index >= pole.images.length - 1} onPress={() => selectImage(index + 1)} /></View>
        </View> : null}
      </View> : <Notice title="Trụ này chưa có ảnh minh chứng được phát hành" />}
      {onMap ? <Button title="Tìm trên bản đồ" icon="location-outline" onPress={onMap} /> : null}
    </Screen>
  </SafeAreaView>
}

const styles = StyleSheet.create({
  flaggedText: { ...ui.heading, color: colors.danger },
  evidence: { ...StyleSheet.absoluteFill, zIndex: 10, backgroundColor: colors.white },
  image: { width: '100%', aspectRatio: 4 / 3, maxHeight: 420, borderRadius: 12, backgroundColor: colors.mist },
})
