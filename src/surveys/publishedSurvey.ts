export type SurveySummary = {
  orderId: string; farmId: string; mapVersionId: string; publishedAt: string
}
export type SurveyPole = {
  plantProfileId: string; plantCode: string; longitude: number; latitude: number; row: number | null; column: number | null
}
type SurveyFinding = { plantProfileId: string; suspectedClassCode: string; evidenceMediaIds?: string[] }
export type PublishedSurvey = {
  summary: SurveySummary; verifiedPoleCount: number; boundaryGeoJson: string | null
  healthAssessmentStatus: string; limitationNotice: string | null
  poles: SurveyPole[]; findings: SurveyFinding[]
}
export type MapPole = {
  id: string; code: string; longitude: number; latitude: number; row: number | null; column: number | null
  findings: string[]; images: string[]
}
export type SurveyBounds = { minLat: number; maxLat: number; minLon: number; maxLon: number }
export type SurveyMapData = { poles: MapPole[]; boundary: string | null; bounds: SurveyBounds | null; previewUrl: string | null }
export const poleLabel = (pole: MapPole) => pole.row != null && pole.column != null && pole.row > 0 && pole.column > 0
  ? "Hàng " + pole.row + " · Trụ " + pole.column
  : (pole.code && !/^[0-9a-f-]{32,}$/i.test(pole.code) ? pole.code : 'Trụ khảo sát')

const diseaseNames: Record<string, string> = {
  SOFT_ROT: 'thối mềm', SUN_BURN: 'cháy nắng', SUNBURN: 'cháy nắng',
  BROWN_SPOT: 'đốm nâu', ANTHRACNOSE: 'thán thư', STEM_CANKER: 'loét thân', BLACK_SPOT: 'đốm đen',
}
function findingLabel(code: string) {
  const normalized = code.trim().toUpperCase().replace(/^DISEASE_/, '')
  if (normalized === 'HEALTHY_FRUIT_GREEN' || normalized === 'HEALTHY_FRUIT_RED') return null
  if (normalized === 'UNHEALTHY_FRUIT') return 'Trái có dấu hiệu bất thường'
  const name = diseaseNames[normalized]
  return name ? "Nghi " + name : 'Có dấu hiệu cần kiểm tra'
}

export function ownerSurveyPoles(result: PublishedSurvey): MapPole[] {
  const byId = new Map<string, MapPole>()
  for (const pole of result.poles) {
    const id = pole.plantProfileId.toLowerCase()
    byId.set(id, { id, code: pole.plantCode, longitude: pole.longitude, latitude: pole.latitude,
      row: pole.row, column: pole.column, findings: [], images: [] })
  }
  for (const finding of result.findings) {
    const pole = byId.get(finding.plantProfileId.toLowerCase())
    const label = findingLabel(finding.suspectedClassCode)
    if (!pole || !label) continue
    if (!pole.findings.includes(label)) pole.findings.push(label)
    // The BE already filters finding evidence for this publication. Derived crops can be absent from the general album.
    for (const id of finding.evidenceMediaIds ?? []) {
      const mediaId = id.toLowerCase()
      if (!pole.images.includes(mediaId)) pole.images.push(mediaId)
    }
  }
  return Array.from(byId.values()).sort((a, b) => (a.row ?? Infinity) - (b.row ?? Infinity) ||
    (a.column ?? Infinity) - (b.column ?? Infinity) || a.code.localeCompare(b.code, 'vi', { numeric: true }))
}

export function surveyResultLabel(result: PublishedSurvey, flagged: number) {
  if (flagged > 0) return flagged.toLocaleString('vi-VN') + ' trụ cần kiểm tra'
  if (result.healthAssessmentStatus === 'NoObservationsDetected') return 'Chưa ghi nhận dấu hiệu nghi bệnh trong lần khảo sát này'
  return result.verifiedPoleCount.toLocaleString('vi-VN') + ' trụ đã ghi nhận'
}

type XY = { x: number; y: number }
export type SurveyCamera = XY & { zoom: number }
export type MapTouch = XY & { distance: number }
export const clampMapZoom = (zoom: number) => Math.min(48, Math.max(0.7, zoom))
export function moveSurveyCamera(camera: SurveyCamera, start: MapTouch, end: MapTouch, viewportCenter: XY, baseScale: number): SurveyCamera {
  const zoom = clampMapZoom(camera.zoom * (start.distance ? end.distance / start.distance : 1))
  const before = baseScale * camera.zoom, after = baseScale * zoom
  return {
    x: camera.x + (start.x - viewportCenter.x) / before - (end.x - viewportCenter.x) / after,
    y: camera.y + (start.y - viewportCenter.y) / before - (end.y - viewportCenter.y) / after,
    zoom,
  }
}
export type MapFrame = { left: number; top: number; right: number; bottom: number }
export const project = (lon: number, lat: number): XY | null => {
  if (!Number.isFinite(lon) || !Number.isFinite(lat) || Math.abs(lon) > 180 || Math.abs(lat) > 85.05113) return null
  const radians = Math.PI / 180
  return { x: lon, y: -Math.log(Math.tan(Math.PI / 4 + lat * radians / 2)) / radians }
}
export function parseBoundary(value: string | null): XY[][] {
  if (!value) return []
  try {
    const geometry = JSON.parse(value)
    if (geometry?.type !== 'Polygon' || !Array.isArray(geometry.coordinates)) return []
    const rings: XY[][] = []
    for (const ring of geometry.coordinates) {
      if (!Array.isArray(ring) || ring.length < 4) return []
      const points = ring.map((pair: unknown) => Array.isArray(pair) ? project(pair[0], pair[1]) : null)
      if (points.some(point => !point)) return []
      rings.push(points as XY[])
    }
    return rings
  } catch { return [] }
}
export function imageFrame(bounds: SurveyBounds | null): MapFrame | null {
  if (!bounds || bounds.minLat >= bounds.maxLat || bounds.minLon >= bounds.maxLon) return null
  const nw = project(bounds.minLon, bounds.maxLat), se = project(bounds.maxLon, bounds.minLat)
  return nw && se ? { left: nw.x, top: nw.y, right: se.x, bottom: se.y } : null
}
export function mapFrame(points: XY[], image: MapFrame | null): MapFrame | null {
  if (!points.length) return image
  const first = points[0]
  const frame = { left: first.x, top: first.y, right: first.x, bottom: first.y }
  for (const { x, y } of points) {
    frame.left = Math.min(frame.left, x); frame.top = Math.min(frame.top, y)
    frame.right = Math.max(frame.right, x); frame.bottom = Math.max(frame.bottom, y)
  }
  return frame
}
export const frameCenter = (frame: MapFrame): XY => ({
  x: (frame.left + frame.right) / 2, y: (frame.top + frame.bottom) / 2,
})
export const fitScale = (frame: MapFrame, width: number, height: number) =>
  Math.min(Math.max(width - 62, 1) / Math.max(frame.right - frame.left, 0.00004),
    Math.max(height - 62, 1) / Math.max(frame.bottom - frame.top, 0.00004))

