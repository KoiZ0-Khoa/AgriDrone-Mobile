import { API_URL, ApiError, request } from '../api/client'
import type { MapPole, PublishedSurvey, SurveyBounds, SurveySummary } from './publishedSurvey'

const owner = '/api/v3/tenant-owner'
const resultPath = (orderId: string) => owner + '/survey-orders/' + encodeURIComponent(orderId) + '/published-result'
const mapPath = (farmId: string) => '/api/farms/' + encodeURIComponent(farmId) + '/base-maps'
const matches = (a: string, b: string) => a.toLowerCase() === b.toLowerCase()

export async function getLatestSurvey(token: string, farmId: string, signal?: AbortSignal) {
  const history = await request<SurveySummary[]>(owner + '/farms/' + encodeURIComponent(farmId) + '/survey-results', { token, signal })
  if (history.some(item => !matches(item.farmId, farmId))) throw new Error('Kết quả không khớp nông trại đã chọn.')
  return [...history].sort((a, b) => Date.parse(b.publishedAt) - Date.parse(a.publishedAt))[0] ?? null
}
export async function getPublishedSurvey(token: string, orderId: string, signal?: AbortSignal) {
  try {
    const result = await request<PublishedSurvey>(resultPath(orderId), { token, signal })
    if (!matches(result.summary.orderId, orderId)) throw new Error('Kết quả không khớp đơn khảo sát đã chọn.')
    return result
  } catch (error) {
    if (error instanceof ApiError && error.status === 404) return null
    throw error
  }
}
export const surveyImageSource = (token: string, orderId: string, mediaId: string) => ({
  uri: API_URL + resultPath(orderId) + '/images/' + encodeURIComponent(mediaId),
  headers: { Authorization: 'Bearer ' + token },
})

type MapVersion = { versionId: string; farmId: string; versionNumber: number; status: string; sourceSurveyOrderId: string | null }
type MapDetail = MapVersion & {
  sourceMissionId: string | null; previewUrl: string | null; bounds: SurveyBounds | null; boundaryGeoJson: string | null
  plants: { plantId: string; plantCode: string; row: number; col: number; lat: number; lon: number }[]
}
export async function getSurveyMap(token: string, farmId: string, versionId: string, signal?: AbortSignal) {
  const detail = await request<MapDetail>(mapPath(farmId) + '/' + encodeURIComponent(versionId), { token, signal })
  if (!matches(detail.farmId, farmId) || !matches(detail.versionId, versionId)) throw new Error('Bản đồ không khớp nông trại hoặc phiên bản đã chọn.')
  return detail
}
export async function getManagerMap(token: string, farmId: string, orderId?: string, signal?: AbortSignal) {
  // The BE filters drafts owned by another Manager before returning the list.
  const versions = await request<MapVersion[]>(mapPath(farmId) + '?includeDraft=true', { token, signal })
  if (versions.some(item => !matches(item.farmId, farmId))) throw new Error('Bản đồ không khớp nông trại đã chọn.')
  const eligible = orderId ? versions.filter(item => item.sourceSurveyOrderId && matches(item.sourceSurveyOrderId, orderId)) : versions
  const latest = [...eligible].sort((a, b) => b.versionNumber - a.versionNumber)[0]
  return latest ? getSurveyMap(token, farmId, latest.versionId, signal) : null
}
export const managerMapPoles = (map: MapDetail): MapPole[] => map.plants.map(plant => ({
  id: plant.plantId, code: plant.plantCode, latitude: plant.lat, longitude: plant.lon,
  row: plant.row, column: plant.col, findings: [], images: [],
}))
export function getSurveyOrthophoto(token: string, farmId: string, missionId: string, signal?: AbortSignal) {
  return request<{ status: string; previewUrl: string | null; bounds: SurveyBounds | null }>(
    '/api/missions/' + encodeURIComponent(missionId) + '/farms/' + encodeURIComponent(farmId) + '/orthophoto-status', { token, signal })
}
export function orthophotoUri(value: string | null | undefined) {
  if (!value) return null
  try {
    const url = new URL(value, API_URL)
    return ['https:', 'http:'].includes(url.protocol) && !url.username && !url.password ? url.href : null
  } catch { return null }
}
