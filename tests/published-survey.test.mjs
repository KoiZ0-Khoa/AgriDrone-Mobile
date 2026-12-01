import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { afterEach, test } from 'node:test'
import ts from 'typescript'

const compile = path => ts.transpileModule(readFileSync(new URL('../src/' + path, import.meta.url), 'utf8'),
  { compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2023 } }).outputText
const moduleUrl = code => 'data:text/javascript;base64,' + Buffer.from(code).toString('base64')
const client = moduleUrl(compile('api/client.ts')
  .replace("import Constants from 'expo-constants';", 'const Constants = {}; const __DEV__ = true;')
  .replace("import { Platform } from 'react-native';", "const Platform = { OS: 'android' };")
  .replace('process.env.EXPO_PUBLIC_API_URL', "'https://api.test'"))
const loadApi = path => import(moduleUrl(compile(path).replace("'../api/client'", JSON.stringify(client))))
const surveys = await loadApi('surveys/publishedSurveyApi.ts')
const notifications = await loadApi('surveys/managerNotificationApi.ts')
const view = await import(moduleUrl(compile('surveys/publishedSurvey.ts')))
const originalFetch = globalThis.fetch
afterEach(() => { globalThis.fetch = originalFetch })
const orderId = 'a1000000-0000-0000-0000-000000000001'

test('published disease findings are grouped by pole, including its derived evidence outside the album', () => {
  const result = {
    verifiedPoleCount: 2, healthAssessmentStatus: 'SuspectedObservationsApproved', imageIds: ['other'],
    poles: [{ plantProfileId: 'P1', plantCode: 'TREE_R14_C3', row: 14, column: 3 },
      { plantProfileId: 'P2', plantCode: 'TREE_R2_C1', row: 2, column: 1 }],
    findings: [
      { plantProfileId: 'p1', suspectedClassCode: 'Disease_Soft_Rot', evidenceMediaIds: ['crop', 'boxed'] },
      { plantProfileId: 'P1', suspectedClassCode: 'Disease_Soft_Rot', evidenceMediaIds: ['CROP'] },
      { plantProfileId: 'P2', suspectedClassCode: 'HEALTHY_FRUIT_GREEN', evidenceMediaIds: ['other'] },
      { plantProfileId: 'unlinked', suspectedClassCode: 'Disease_Sun_Burn', evidenceMediaIds: ['other'] },
    ],
  }
  const poles = view.ownerSurveyPoles(result)
  assert.deepEqual(poles.map(pole => pole.id), ['p2', 'p1'])
  assert.deepEqual(poles[0].images, [])
  assert.deepEqual(poles[1].findings, ['Nghi thối mềm'])
  assert.deepEqual(poles[1].images, ['crop', 'boxed'])
  assert.equal(view.poleLabel(poles[1]), 'Hàng 14 · Trụ 3')
  assert.equal(view.surveyResultLabel(result, 1), '1 trụ cần kiểm tra')
  assert.match(view.surveyResultLabel({ ...result, healthAssessmentStatus: 'NoObservationsDetected' }, 0), /Chưa ghi nhận/)
  assert.equal(view.surveyResultLabel({ ...result, healthAssessmentStatus: 'NotAssessed' }, 0), '2 trụ đã ghi nhận')
})

test('map fit and pinch hold the geographic anchor and work with a single pole or missing imagery', () => {
  const bounds = { minLat: 10.4, maxLat: 10.41, minLon: 106.1, maxLon: 106.11 }
  const frame = view.imageFrame(bounds)
  const center = view.frameCenter(frame)
  assert.ok(frame.top < frame.bottom)
  assert.ok(frame.left < center.x && center.x < frame.right)
  assert.equal(view.mapFrame([], frame), frame)
  const pole = view.project(106.1, 10.4)
  assert.ok(Number.isFinite(view.fitScale(view.mapFrame([pole], null), 390, 380)))
  assert.deepEqual(view.parseBoundary('malformed'), [])
  assert.equal(view.imageFrame({ ...bounds, maxLat: bounds.minLat }), null)
  const camera = { x: 106, y: -10, zoom: 1 }
  const start = { x: 200, y: 300, distance: 50 }
  const midpoint = { x: 100, y: 150 }
  const scale = 1000
  const zoomed = view.moveSurveyCamera(camera, start, { ...start, distance: 100 }, midpoint, scale)
  assert.equal(zoomed.zoom, 2)
  assert.ok(Math.abs(camera.x + (start.x - midpoint.x) / scale - (zoomed.x + (start.x - midpoint.x) / (scale * 2))) < 1e-10)
  const dragged = view.moveSurveyCamera(camera, { ...start, distance: 0 }, { x: 225, y: 325, distance: 0 }, midpoint, scale)
  assert.equal(dragged.zoom, 1)
  assert.ok(dragged.x < camera.x && dragged.y < camera.y)
})

test('owner result uses published V3 endpoints and a scoped authenticated image URL', async () => {
  const calls = []
  globalThis.fetch = async (url, options) => {
    calls.push([url, options.headers.Authorization])
    if (url.endsWith('/survey-results')) return Response.json([
      { farmId: 'farm', orderId: 'old', publishedAt: '2026-10-01T01:00:00Z' },
      { farmId: 'farm', orderId, publishedAt: '2026-12-01T01:00:00Z' },
    ])
    return calls.length === 2 ? Response.json({ summary: { orderId } }) : new Response(null, { status: 404 })
  }
  assert.equal((await surveys.getLatestSurvey('owner', 'farm')).orderId, orderId)
  assert.equal((await surveys.getPublishedSurvey('owner', orderId)).summary.orderId, orderId)
  assert.equal(await surveys.getPublishedSurvey('owner', 'unreleased'), null)
  assert.deepEqual(surveys.surveyImageSource('owner', orderId, 'evidence/image'), {
    uri: 'https://api.test/api/v3/tenant-owner/survey-orders/' + orderId + '/published-result/images/evidence%2Fimage',
    headers: { Authorization: 'Bearer owner' },
  })
  assert.deepEqual(calls.map(([, authorization]) => authorization), ['Bearer owner', 'Bearer owner', 'Bearer owner'])
})

test('manager order map selects only a version belonging to the order', async () => {
  const calls = []
  globalThis.fetch = async url => {
    calls.push(url)
    if (url.endsWith('?includeDraft=true')) return Response.json([
      { farmId: 'farm', versionId: 'other', versionNumber: 3, sourceSurveyOrderId: 'other-order' },
      { farmId: 'farm', versionId: 'own-draft', versionNumber: 2, sourceSurveyOrderId: orderId },
    ])
    return Response.json({ farmId: 'farm', versionId: 'own-draft' })
  }
  assert.equal((await surveys.getManagerMap('manager', 'farm', orderId)).versionId, 'own-draft')
  assert.equal(await surveys.getManagerMap('manager', 'farm', 'unknown'), null)
  assert.deepEqual(calls.map(url => url.replace('https://api.test', '')), [
    '/api/farms/farm/base-maps?includeDraft=true', '/api/farms/farm/base-maps/own-draft', '/api/farms/farm/base-maps?includeDraft=true',
  ])
})

test('manager inbox consumes the BE notification routes and only opens supported order targets', async () => {
  const calls = []
  globalThis.fetch = async (url, options) => {
    calls.push([url.replace('https://api.test', ''), options.method])
    return options.method === 'GET' ? Response.json({ unreadCount: 3, items: [], nextCursor: null }) : new Response(null, { status: 204 })
  }
  assert.equal((await notifications.getUnreadCount('manager')).unreadCount, 3)
  await notifications.getManagerNotifications('manager', 'page+2')
  await notifications.markNotificationRead('manager', 'notice')
  await notifications.markAllNotificationsRead('manager')
  assert.deepEqual(calls, [
    ['/api/notifications/unread-count', 'GET'], ['/api/notifications?pageSize=20&unreadOnly=false&cursor=page%2B2', 'GET'],
    ['/api/notifications/notice/read', 'PATCH'], ['/api/notifications/read-all', 'POST'],
  ])
  assert.equal(notifications.managerNotificationOrderId({ type: 'SURVEY_ORDER', orderId: orderId.toUpperCase() }), orderId)
  assert.equal(notifications.managerNotificationOrderId({ type: 'QUALITY_REFUND', orderId }), orderId)
  assert.equal(notifications.managerNotificationOrderId({ type: 'SURVEY_REQUEST', orderId }), null)
  assert.equal(notifications.managerNotificationOrderId({ type: 'SURVEY_ORDER', orderId: 'invalid' }), null)
})
