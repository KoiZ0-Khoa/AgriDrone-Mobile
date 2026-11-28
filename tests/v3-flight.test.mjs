import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { afterEach, test } from 'node:test'
import ts from 'typescript'

const compile = path => ts.transpileModule(readFileSync(new URL(path, import.meta.url), 'utf8'), { compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2023 } }).outputText
const dataUrl = value => `data:text/javascript;base64,${Buffer.from(value).toString('base64')}`
const clientUrl = dataUrl(compile('../src/api/client.ts').replace("import Constants from 'expo-constants';", 'const Constants = {}; const __DEV__ = true;').replace("import { Platform } from 'react-native';", "const Platform = { OS: 'android' };").replace('process.env.EXPO_PUBLIC_API_URL', "'http://test.local'"))
const shaUrl = dataUrl(compile('../src/surveys/sha256.ts'))
const sha = await import(shaUrl)
const workflowUrl = dataUrl(compile('../src/surveys/v3Workflow.ts').replace("'./sha256'", JSON.stringify(shaUrl)))
const flow = await import(workflowUrl)
const api = await import(dataUrl(compile('../src/surveys/v3Api.ts').replace("'../api/client'", JSON.stringify(clientUrl)).replace("'./v3Workflow'", JSON.stringify(workflowUrl))))
const originalFetch = globalThis.fetch
afterEach(() => { globalThis.fetch = originalFetch })

const orderId = '10000000-0000-0000-0000-000000000001', farmId = '20000000-0000-0000-0000-000000000001'
const attemptId = '30000000-0000-0000-0000-000000000001', missionId = '40000000-0000-0000-0000-000000000001'
const appointmentId = '50000000-0000-0000-0000-000000000001', droneId = '60000000-0000-0000-0000-000000000001'
const now = Date.parse('2026-11-28T03:00:00Z')
const order = (overrides = {}) => ({
  surveyOrderId: orderId, farmId, status: 'READY_FOR_CAPTURE', orderVersion: 7, surveyServiceCode: 'MAP',
  currentAppointmentId: appointmentId, currentAppointmentVersion: 2, currentAppointmentStatus: 'CONFIRMED', currentAppointmentPurpose: 'CAPTURE',
  currentAppointmentStartAt: '2026-11-28T01:00:00Z', currentAppointmentEndAt: '2026-11-28T10:00:00Z', ...overrides,
})
const attempt = (overrides = {}) => ({ captureAttemptId: attemptId, attemptIndex: 1, status: 'PLANNED', version: 3, missionId, parentAttemptId: null, parentMissionId: null, startedAt: null, endedAt: null, history: [], ...overrides })

test('sha256Hex matches node:crypto for ASCII, Vietnamese text, emoji and multi-block input', () => {
  for (const text of ['', 'abc', '{"droneId":"x","expectedOrderVersion":7}', 'Lý do sự cố: cánh quạt gãy 🚁', 'a'.repeat(55), 'a'.repeat(56), 'ồ'.repeat(200)])
    assert.equal(sha.sha256Hex(text), createHash('sha256').update(text, 'utf8').digest('hex'))
})

test('randomUuid produces RFC 4122 v4 ids, with and without crypto.getRandomValues', () => {
  const pattern = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/
  assert.match(sha.randomUuid(), pattern)
  const original = Object.getOwnPropertyDescriptor(globalThis, 'crypto')
  Object.defineProperty(globalThis, 'crypto', { value: undefined, configurable: true })
  try { assert.match(sha.randomUuid(), pattern) } finally { Object.defineProperty(globalThis, 'crypto', original) }
  assert.notEqual(sha.randomUuid(), sha.randomUuid())
})

test('v3OperationFor keeps the key for identical payloads and renews it when the payload changes', () => {
  let n = 0
  const uuid = () => `uuid-${++n}`
  const first = flow.v3OperationFor(null, { droneId, expectedOrderVersion: 7 }, uuid)
  assert.equal(first.operationId, 'uuid-1')
  assert.equal(first.payloadFingerprint, createHash('sha256').update(JSON.stringify({ droneId, expectedOrderVersion: 7 })).digest('hex'))
  assert.equal(flow.v3OperationFor(first, { droneId, expectedOrderVersion: 7 }, uuid), first)
  const changed = flow.v3OperationFor(first, { droneId, expectedOrderVersion: 8 }, uuid)
  assert.equal(changed.operationId, 'uuid-2'); assert.notEqual(changed.payloadFingerprint, first.payloadFingerprint)
})

test('capture preparation needs a confirmed, unexpired CAPTURE appointment on a READY_FOR_CAPTURE MAP/COMBO order with no attempts', () => {
  assert.deepEqual(flow.capturePreparationWindow(order(), [], now), { startAt: '2026-11-28T01:00:00Z', endAt: '2026-11-28T10:00:00Z' })
  assert.ok(flow.capturePreparationWindow(order({ surveyServiceCode: 'combo' }), [], now))
  for (const blocked of [
    order({ status: 'AWAITING_DEPOSIT' }), order({ surveyServiceCode: 'BASELINE' }), order({ currentAppointmentStatus: 'PROPOSED' }),
    order({ currentAppointmentPurpose: 'DISEASE_CAPTURE' }), order({ currentAppointmentVersion: null }), order({ orderVersion: 0 }),
    order({ currentAppointmentStartAt: null }), order({ currentAppointmentEndAt: '2026-11-28T02:00:00Z' }), order({ currentAppointmentEndAt: '2026-11-27T23:00:00Z', currentAppointmentStartAt: '2026-11-27T20:00:00Z' }),
  ]) assert.equal(flow.capturePreparationWindow(blocked, [], now), null)
  assert.equal(flow.capturePreparationWindow(order(), [attempt()], now), null)
})

test('flight gates: start needs a scheduled mission with a suitable checklist; end needs CAPTURING + IN_FLIGHT', () => {
  assert.equal(flow.canStartCaptureFlight('READY_FOR_CAPTURE', attempt(), 'SCHEDULED', true), true)
  assert.equal(flow.canStartCaptureFlight('READY_FOR_CAPTURE', attempt({ status: 'PREFLIGHT_READY' }), 'SCHEDULED', true), true)
  assert.equal(flow.canStartCaptureFlight('READY_FOR_CAPTURE', attempt(), 'SCHEDULED', false), false)
  assert.equal(flow.canStartCaptureFlight('READY_FOR_CAPTURE', attempt(), 'SCHEDULED', null), false)
  assert.equal(flow.canStartCaptureFlight('READY_FOR_CAPTURE', attempt({ missionId: null }), 'SCHEDULED', true), false)
  assert.equal(flow.canStartCaptureFlight('CAPTURING', attempt({ status: 'IN_FLIGHT' }), 'IN_PROGRESS', true), false)
  assert.equal(flow.canEndCaptureFlight('CAPTURING', attempt({ status: 'IN_FLIGHT' })), true)
  assert.equal(flow.canEndCaptureFlight('READY_FOR_CAPTURE', attempt({ status: 'IN_FLIGHT' })), false)
  assert.equal(flow.canEndCaptureFlight('CAPTURING', null), false)
})

test('no-show is limited to a confirmed non-disease appointment before any attempt exists', () => {
  assert.equal(flow.canRecordCaptureNoShow(order(), []), true)
  assert.equal(flow.canRecordCaptureNoShow(order(), [attempt()]), false)
  assert.equal(flow.canRecordCaptureNoShow(order({ currentAppointmentPurpose: 'DISEASE_CAPTURE' }), []), false)
  assert.equal(flow.canRecordCaptureNoShow(order({ currentAppointmentStatus: 'RESCHEDULE_REQUESTED' }), []), false)
  assert.equal(flow.canRecordCaptureNoShow(order({ status: 'CAPTURING' }), []), false)
})

test('helpers: active attempt, drone capability by service, V3 order detection, required text', () => {
  assert.equal(flow.activeCaptureAttempt([attempt({ status: 'FLIGHT_FAILED' }), attempt({ captureAttemptId: 'b', attemptIndex: 2, status: 'IN_FLIGHT' })]).captureAttemptId, 'b')
  assert.equal(flow.activeCaptureAttempt([attempt({ status: 'ACCEPTED' })]), null)
  assert.equal(flow.droneSupportsService(['baseline_mapping'], 'MAP'), true)
  assert.equal(flow.droneSupportsService(['BASELINE_MAPPING'], 'COMBO'), false)
  assert.equal(flow.droneSupportsService(['BASELINE_MAPPING', 'PLANT_HEALTH'], 'COMBO'), true)
  assert.equal(flow.droneSupportsService(['PLANT_HEALTH'], 'MAP'), false)
  assert.equal(flow.droneSupportsService(null, 'MAP'), false)
  assert.equal(flow.isV3Order(order()), true)
  assert.equal(flow.isV3Order(order({ status: 'BASELINE_READY' })), false)
  assert.equal(flow.isV3Order(order({ surveyServiceCode: 'LEGACY' })), false)
  assert.equal(flow.requiredText('  biên nhận  ', 'biên nhận'), 'biên nhận')
  assert.throws(() => flow.requiredText('   ', 'lý do'), /Nhập lý do/)
  assert.throws(() => flow.requiredText('x'.repeat(501), 'lý do'), /tối đa 500/)
})

test('V3 API uses the coordinator routes, bodies and Idempotency-Key for preflight', async () => {
  const calls = []
  globalThis.fetch = async (url, options) => {
    const parsed = new URL(url)
    calls.push({ path: parsed.pathname, search: parsed.search, method: options.method, body: options.body ? JSON.parse(options.body) : undefined, headers: options.headers })
    if (parsed.pathname.endsWith('/capture-attempts') && options.method === 'GET') return Response.json([attempt({ attemptIndex: 2, captureAttemptId: 'b' }), attempt()])
    if (parsed.pathname.endsWith('/missions')) return Response.json({ items: parsed.searchParams.get('pageNumber') === '1' ? [] : [{ id: missionId.toUpperCase(), status: 'SCHEDULED', version: 4 }], hasNextPage: parsed.searchParams.get('pageNumber') === '1' })
    return Response.json({ success: true })
  }
  const identity = { operationId: 'op', payloadFingerprint: 'fp' }
  const sorted = await api.getCaptureAttempts('t', orderId)
  assert.deepEqual(sorted.map(item => item.attemptIndex), [1, 2])
  await api.prepareCaptureAttempt('t', orderId, { droneId, expectedOrderVersion: 7, ...identity })
  await api.startCaptureFlight('t', orderId, attemptId, { missionId, expectedOrderVersion: 7, expectedAttemptVersion: 3, ...identity })
  await api.completeCaptureFlight('t', orderId, attemptId, { expectedOrderVersion: 8, expectedAttemptVersion: 4, endedAt: 'e', flightCompletedReceipt: 'ok', ...identity })
  await api.failCaptureFlight('t', orderId, attemptId, { expectedOrderVersion: 8, expectedAttemptVersion: 4, failedAt: 'f', failureReason: 'r', failureIncidentEvidence: 'ev', ...identity })
  await api.recordCaptureNoShow('t', orderId, { appointmentId, expectedOrderVersion: 7, expectedAppointmentVersion: 2, occurredAt: 'o', reason: 'r', evidenceReference: 'e', ...identity })
  await api.getAvailableDrones('t', farmId, { startAt: '2026-11-28T01:00:00Z', endAt: '2026-11-28T10:00:00Z' })
  assert.equal((await api.findMission('t', farmId, missionId)).version, 4)
  await api.getPreflightChecklist('t', farmId, missionId)
  await api.completePreflight('t', farmId, missionId, { expectedMissionVersion: 4, checklistDefinitionId: 'd', checklistVersion: 1, answers: { a: true }, suitableForFlight: true, notes: null, deviceCompletedAt: 'x' }, 'key-1')
  const base = `/api/v3/system-manager/survey-orders/${orderId}`
  assert.deepEqual(calls.map(call => `${call.method} ${call.path}`), [
    `GET ${base}/capture-attempts`, `POST ${base}/capture-attempts`,
    `POST ${base}/capture-attempts/${attemptId}/start`, `POST ${base}/capture-attempts/${attemptId}/complete-flight`, `POST ${base}/capture-attempts/${attemptId}/fail-flight`,
    `POST ${base}/capture-appointments/no-show`, `GET /api/system-manager/farms/${farmId}/drones/available`,
    `GET /api/system-manager/farms/${farmId}/missions`, `GET /api/system-manager/farms/${farmId}/missions`,
    `GET /api/system-manager/farms/${farmId}/missions/${missionId}/preflight/checklist`, `POST /api/system-manager/farms/${farmId}/missions/${missionId}/preflight`,
  ])
  assert.deepEqual(calls[1].body, { droneId, expectedOrderVersion: 7, operationId: 'op', payloadFingerprint: 'fp' })
  assert.equal(calls[2].body.missionId, missionId)
  assert.equal(new URLSearchParams(calls[6].search).get('purpose'), 'BaselineMapping')
  assert.equal(calls.at(-1).headers['Idempotency-Key'], 'key-1')
  assert.equal(calls.at(-1).headers.Authorization, 'Bearer t')
})

test('coordinator codes come from the Problem title and are translated; ordinary titles are not treated as codes', async () => {
  globalThis.fetch = async () => Response.json({ title: 'CAPTURE_VERSION_CONFLICT', status: 409 }, { status: 409 })
  const coordinator = await api.startCaptureFlight('t', orderId, attemptId, {}).catch(error => error)
  assert.equal(coordinator.code, 'CAPTURE_VERSION_CONFLICT')
  assert.equal(api.v3Error(coordinator), 'Lần bay hoặc đơn vừa được cập nhật. Tải lại và thử lại.')
  globalThis.fetch = async () => Response.json({ title: 'Conflict', status: 409 }, { status: 409 })
  const plain = await api.startCaptureFlight('t', orderId, attemptId, {}).catch(error => error)
  assert.equal(plain.code, undefined)
  assert.match(api.v3Error(plain), /tải lại/i)
  globalThis.fetch = async () => Response.json({ title: 'Bad', errorCode: 'MissionPreflight.StaleChecklistDefinition' }, { status: 409 })
  assert.match(api.v3Error(await api.getPreflightChecklist('t', farmId, missionId).catch(error => error)), /Checklist vừa được thay đổi/)
  globalThis.fetch = async () => Response.json('not a list')
  await assert.rejects(api.getCaptureAttempts('t', orderId), /không hợp lệ/)
})
