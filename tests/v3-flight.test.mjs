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
const orderFlowUrl = dataUrl(compile('../src/surveys/orderWorkflow.ts').replace("'./schedule'", JSON.stringify(dataUrl(compile('../src/surveys/schedule.ts')))).replace("'./baseMapWorkflow'", JSON.stringify(dataUrl(compile('../src/surveys/baseMapWorkflow.ts')))))
const workflowUrl = dataUrl(compile('../src/surveys/v3Workflow.ts').replace("'./sha256'", JSON.stringify(shaUrl)).replace("'./orderWorkflow'", JSON.stringify(orderFlowUrl)))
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

test('no-show needs a confirmed CAPTURE appointment and no disease attempt; a planned map attempt still allows it', () => {
  assert.equal(flow.canRecordCaptureNoShow(order(), []), true)
  assert.equal(flow.canRecordCaptureNoShow(order(), [attempt()]), true)
  assert.equal(flow.canRecordCaptureNoShow(order(), [attempt({ status: 'PROCESSING' }), attempt({ captureAttemptId: 'd', attemptIndex: 2, mappingSourceAttemptId: attemptId })]), false)
  assert.equal(flow.canRecordCaptureNoShow(order({ currentAppointmentPurpose: 'DISEASE_CAPTURE' }), []), false)
  assert.equal(flow.canRecordCaptureNoShow(order({ currentAppointmentPurpose: null }), []), false)
  assert.equal(flow.canRecordCaptureNoShow(order({ currentAppointmentStatus: 'RESCHEDULE_REQUESTED' }), []), false)
  assert.equal(flow.canRecordCaptureNoShow(order({ status: 'CAPTURING' }), []), false)
})

test('helpers: active attempt, disease attempt label, shared uint version check, required text', () => {
  assert.equal(flow.activeCaptureAttempt([attempt({ status: 'FLIGHT_FAILED' }), attempt({ captureAttemptId: 'b', attemptIndex: 2, status: 'IN_FLIGHT' })]).captureAttemptId, 'b')
  assert.equal(flow.activeCaptureAttempt([attempt({ status: 'ACCEPTED' })]), null)
  assert.equal(flow.isDiseaseCaptureAttempt(attempt()), false)
  assert.equal(flow.isDiseaseCaptureAttempt(attempt({ mappingSourceAttemptId: attemptId })), true)
  assert.equal(flow.captureAttemptKindLabel(attempt({ mappingSourceAttemptId: attemptId })), 'Chuyến bay bệnh')
  assert.equal(flow.captureAttemptKindLabel(attempt({ mappingSourceAttemptId: null })), 'Chuyến bay bản đồ')
  // Lần bay bệnh PLANNED trên đơn READY_FOR_CAPTURE vẫn bắt đầu được như lần bay bản đồ.
  assert.equal(flow.canStartCaptureFlight('READY_FOR_CAPTURE', attempt({ mappingSourceAttemptId: attemptId }), 'SCHEDULED', true), true)
  // Phiên bản dùng chung từ orderWorkflow: số nguyên dương trong phạm vi uint của BE.
  assert.equal(flow.capturePreparationWindow(order({ orderVersion: 4_294_967_296 }), [], now), null)
  assert.ok(flow.capturePreparationWindow(order({ orderVersion: 4_294_967_295 }), [], now))
  assert.equal(flow.requiredText('  biên nhận  ', 'biên nhận'), 'biên nhận')
  assert.throws(() => flow.requiredText('   ', 'lý do'), /Nhập lý do/)
  assert.throws(() => flow.requiredText('x'.repeat(501), 'lý do'), /tối đa 500/)
})

test('flight steps follow the attempt status, with the checklist taken from the mission', () => {
  const states = (a, m) => flow.flightSteps(attempt(a), m).map(step => step.state).join(',')
  assert.equal(states({}, { preflightConfirmedAt: null }), 'active,todo,todo')
  assert.equal(states({}, null), 'active,todo,todo')
  assert.equal(states({}, { preflightConfirmedAt: 'x', preflightSuitableForFlight: true }), 'done,active,todo')
  assert.equal(states({ status: 'PREFLIGHT_READY' }, { preflightConfirmedAt: 'x', preflightSuitableForFlight: true }), 'done,active,todo')
  assert.equal(states({}, { preflightConfirmedAt: 'x', preflightSuitableForFlight: false }), 'failed,todo,todo')
  assert.equal(flow.flightSteps(attempt(), { preflightConfirmedAt: 'x', preflightSuitableForFlight: false })[0].detail, 'Không phù hợp để bay')
  assert.equal(states({ status: 'IN_FLIGHT', startedAt: 's' }, null), 'done,done,active')
  assert.equal(states({ status: 'AWAITING_UPLOAD', startedAt: 's', endedAt: 'e' }, null), 'done,done,done')
  assert.equal(states({ status: 'PROCESSING', startedAt: 's', endedAt: 'e' }, null), 'done,done,done')
  assert.equal(states({ status: 'FLIGHT_FAILED', startedAt: 's' }, null), 'done,done,failed')
  assert.equal(states({ status: 'CANCELLED' }, null), 'todo,todo,todo')
  assert.equal(flow.attemptFollowUp('AWAITING_UPLOAD').title, 'Tải dữ liệu bay trên web')
  assert.equal(flow.attemptFollowUp('FLIGHT_FAILED').error, true)
  assert.equal(flow.attemptFollowUp('PLANNED'), null)
  assert.equal(flow.attemptFollowUp('IN_FLIGHT'), null)
  assert.equal(flow.missionStatusLabels.IN_FLIGHT, 'Đang bay')
  assert.equal(flow.missionStatusLabels.FLIGHT_FAILED, 'Bay lỗi')
})

test('preflight: only for a scheduled mission without a checklist; payload follows BE rules', () => {
  const mission = { status: 'SCHEDULED', preflightConfirmedAt: null, version: 4 }
  assert.equal(flow.canCompletePreflight(attempt(), mission), true)
  assert.equal(flow.canCompletePreflight(attempt({ status: 'PREFLIGHT_READY' }), mission), true)
  assert.equal(flow.canCompletePreflight(attempt(), { ...mission, preflightConfirmedAt: 'x' }), false)
  assert.equal(flow.canCompletePreflight(attempt(), { ...mission, status: 'IN_FLIGHT' }), false)
  assert.equal(flow.canCompletePreflight(attempt({ status: 'IN_FLIGHT' }), mission), false)
  assert.equal(flow.canCompletePreflight(attempt({ missionId: null }), mission), false)
  assert.equal(flow.canCompletePreflight(attempt(), null), false)

  const checklist = { definitionId: 'def', code: 'DRONE_PRE_FLIGHT', versionNumber: 3, items: [{ key: 'battery', prompt: 'Pin đầy', required: true }, { key: 'weather', prompt: 'Thời tiết ổn', required: false }] }
  assert.equal(flow.allChecklistPassed(checklist, { battery: true, weather: true }), true)
  assert.equal(flow.allChecklistPassed(checklist, { battery: true, weather: false }), false)
  assert.deepEqual(flow.preflightPayload(checklist, mission, { battery: true, weather: true, stray: true }, true, '  ok  '),
    { expectedMissionVersion: 4, checklistDefinitionId: 'def', checklistVersion: 3, answers: { battery: true, weather: true }, suitableForFlight: true, notes: 'ok' })
  assert.deepEqual(flow.preflightPayload(checklist, mission, { battery: true, weather: false }, false, '   ').answers, { battery: true, weather: false })
  assert.equal(flow.preflightPayload(checklist, mission, { battery: true, weather: true }, false, '').notes, null)
  assert.throws(() => flow.preflightPayload(checklist, mission, { battery: true }, false, ''), /Thời tiết ổn/)
  assert.throws(() => flow.preflightPayload(checklist, mission, { battery: true, weather: false }, true, ''), /mọi điều kiện đều đạt/)
  assert.throws(() => flow.preflightPayload(checklist, mission, { battery: true, weather: true }, true, 'x'.repeat(2001)), /2000/)
  assert.throws(() => flow.preflightPayload(checklist, { version: 0 }, { battery: true, weather: true }, true, ''), /phiên bản nhiệm vụ/)
  assert.throws(() => flow.preflightPayload({ ...checklist, items: [] }, mission, {}, false, ''), /Checklist chưa hợp lệ/)
})

test('flight bodies carry the shown versions and reject stale or incomplete input', () => {
  const o = order({ orderVersion: 9 })
  assert.deepEqual(flow.startFlightBody(o, attempt({ version: 3, orderVersion: 9 })), { expectedOrderVersion: 9, expectedAttemptVersion: 3, missionId })
  assert.deepEqual(flow.startFlightBody(o, attempt({ version: 3 })), { expectedOrderVersion: 9, expectedAttemptVersion: 3, missionId })
  assert.throws(() => flow.startFlightBody(o, attempt({ version: 3, orderVersion: 8 })), /chưa khớp/)
  assert.throws(() => flow.startFlightBody(o, attempt({ missionId: null })), /chưa có nhiệm vụ/)
  assert.throws(() => flow.startFlightBody(order({ orderVersion: 0 }), attempt()), /Thiếu phiên bản/)
  assert.deepEqual(flow.completeFlightBody(o, attempt({ version: 4 }), '  Hạ cánh an toàn, 412 ảnh  ', '2026-11-29T01:00:00.000Z'),
    { expectedOrderVersion: 9, expectedAttemptVersion: 4, endedAt: '2026-11-29T01:00:00.000Z', flightCompletedReceipt: 'Hạ cánh an toàn, 412 ảnh' })
  assert.throws(() => flow.completeFlightBody(o, attempt(), '  ', 'x'), /biên nhận/)
  assert.deepEqual(flow.failFlightBody(o, attempt({ version: 4 }), 'Gió mạnh', 'Ảnh tay điều khiển báo lỗi', 't'),
    { expectedOrderVersion: 9, expectedAttemptVersion: 4, failedAt: 't', failureReason: 'Gió mạnh', failureIncidentEvidence: 'Ảnh tay điều khiển báo lỗi' })
  assert.throws(() => flow.failFlightBody(o, attempt(), 'Gió mạnh', '', 't'), /bằng chứng/)
  assert.throws(() => flow.failFlightBody(o, attempt(), 'x'.repeat(501), 'ev', 't'), /tối đa 500/)
  const w = { currentAppointmentStartAt: '2026-11-29T01:00:00Z', currentAppointmentEndAt: '2026-11-29T10:00:00Z' }
  assert.equal(flow.captureWindowState(w, Date.parse('2026-11-29T00:59:59Z')), 'before')
  assert.equal(flow.captureWindowState(w, Date.parse('2026-11-29T01:00:00Z')), 'open')
  assert.equal(flow.captureWindowState(w, Date.parse('2026-11-29T10:00:00Z')), 'closed')
  assert.equal(flow.captureWindowState({ currentAppointmentStartAt: null, currentAppointmentEndAt: null }), 'unknown')
})

test('V3 API uses the coordinator routes, bodies and Idempotency-Key for preflight', async () => {
  const calls = []
  globalThis.fetch = async (url, options) => {
    const parsed = new URL(url)
    calls.push({ path: parsed.pathname, search: parsed.search, method: options.method, body: options.body ? JSON.parse(options.body) : undefined, headers: options.headers })
    if (parsed.pathname.endsWith('/capture-attempts') && options.method === 'GET') return Response.json([attempt({ attemptIndex: 2, captureAttemptId: 'b' }), attempt()])
    if (parsed.pathname.endsWith('/drones/available')) return Response.json({ surveyOrderId: orderId.toUpperCase(), farmId, purpose: 'Capture', startAt: 's', endAt: 'e', drones: [{ id: droneId }] })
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
  assert.equal((await api.getCaptureDrones('t', orderId)).drones[0].id, droneId)
  assert.equal((await api.findMission('t', farmId, missionId)).version, 4)
  await api.getPreflightChecklist('t', farmId, missionId)
  await api.completePreflight('t', farmId, missionId, { expectedMissionVersion: 4, checklistDefinitionId: 'd', checklistVersion: 1, answers: { a: true }, suitableForFlight: true, notes: null, deviceCompletedAt: 'x' }, 'key-1')
  const base = `/api/v3/system-manager/survey-orders/${orderId}`
  assert.deepEqual(calls.map(call => `${call.method} ${call.path}`), [
    `GET ${base}/capture-attempts`, `POST ${base}/capture-attempts`,
    `POST ${base}/capture-attempts/${attemptId}/start`, `POST ${base}/capture-attempts/${attemptId}/complete-flight`, `POST ${base}/capture-attempts/${attemptId}/fail-flight`,
    `POST ${base}/capture-appointments/no-show`, `GET ${base}/drones/available`,
    `GET /api/system-manager/farms/${farmId}/missions`, `GET /api/system-manager/farms/${farmId}/missions`,
    `GET /api/system-manager/farms/${farmId}/missions/${missionId}/preflight/checklist`, `POST /api/system-manager/farms/${farmId}/missions/${missionId}/preflight`,
  ])
  assert.deepEqual(calls[1].body, { droneId, expectedOrderVersion: 7, operationId: 'op', payloadFingerprint: 'fp' })
  assert.equal(calls[2].body.missionId, missionId)
  assert.equal(calls[6].search, '', 'BE takes the confirmed appointment window when no startAt/endAt is sent')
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
  globalThis.fetch = async () => Response.json({ surveyOrderId: '99999999-0000-0000-0000-000000000000', drones: [] })
  await assert.rejects(api.getCaptureDrones('t', orderId), /không khớp đơn/)
})
