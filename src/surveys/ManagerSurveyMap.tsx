import { useState } from 'react'
import { useLocalSearchParams } from 'expo-router'
import { useQuery } from '@tanstack/react-query'
import { useAuth } from '../auth/AuthProvider'
import { DataError, Empty, Loading, Screen } from '../ui/components'
import { validGuid } from './baseMapWorkflow'
import { SurveyAccess } from './components'
import { getManagerMap, getSurveyOrthophoto, managerMapPoles, orthophotoUri } from './publishedSurveyApi'
import { SurveyMap } from './SurveyMap'

export function ManagerSurveyMap() {
  const { farmId = '', orderId } = useLocalSearchParams<{ farmId: string; orderId?: string }>()
  return <SurveyAccess manager>{validGuid(farmId) && (!orderId || validGuid(orderId)) ? <ReadOnlyMap key={farmId + ':' + (orderId ?? '')} farmId={farmId} orderId={orderId} />
    : <Screen><Empty title="Liên kết nông trại không hợp lệ" /></Screen>}</SurveyAccess>
}

function ReadOnlyMap({ farmId, orderId }: { farmId: string; orderId?: string }) {
  const token = useAuth().session!.accessToken
  const [selected, select] = useState<string | null>(null)
  const map = useQuery({ queryKey: ['manager-survey-map', farmId, orderId], staleTime: 0,
    queryFn: ({ signal }) => getManagerMap(token, farmId, orderId, signal) })
  const data = map.isError ? null : map.data
  const missionId = data?.sourceMissionId
  const image = useQuery({ queryKey: ['manager-survey-photo', farmId, missionId],
    enabled: !!missionId && (!data?.previewUrl || !data.bounds),
    queryFn: ({ signal }) => getSurveyOrthophoto(token, farmId, missionId!, signal) })
  if (map.isPending) return <Screen><Loading /></Screen>
  if (map.isError) return <Screen><DataError error={map.error} retry={() => { void map.refetch() }} /></Screen>
  if (!data) return <Screen><Empty title={orderId ? 'Đơn chưa có bản đồ riêng' : 'Chưa có bản đồ khảo sát'}
    description={orderId ? 'Nếu đơn dùng bản đồ có sẵn, bạn có thể xem trong chi tiết nông trại.' : undefined} icon="map-outline" /></Screen>
  const photo = image.data?.status === 'COMPLETED' && image.data.previewUrl ? image.data : data
  const status = data.status.replaceAll('_', '').toUpperCase()
  const labels: Record<string, string> = { DRAFT: 'Bản nháp', INTERNALAPPROVED: 'Đã duyệt nội bộ', PUBLISHED: 'Đã phát hành', SUPERSEDED: 'Phiên bản cũ' }
  const subtitle = (labels[status] ?? 'Bản đồ khảo sát') + ' · Bản ' + data.versionNumber
  return <SurveyMap key={data.versionId} selectedId={selected} onSelect={select} subtitle={subtitle}
    data={{ poles: managerMapPoles(data), boundary: data.boundaryGeoJson, bounds: photo.bounds ?? data.bounds,
      previewUrl: orthophotoUri(photo.previewUrl) }}
    previewLoading={map.isFetching || image.isFetching} reloadImage={() => { void map.refetch(); if (missionId) void image.refetch() }} />
}
