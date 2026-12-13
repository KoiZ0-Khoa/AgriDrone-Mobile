import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { afterEach, test } from 'node:test'
import ts from 'typescript'

const compile = path => ts.transpileModule(readFileSync(new URL(path, import.meta.url), 'utf8'), { compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2023 } }).outputText
const dataUrl = value => `data:text/javascript;base64,${Buffer.from(value).toString('base64')}`

const clientUrl = dataUrl(compile('../src/api/client.ts')
  .replace("import Constants from 'expo-constants';", 'const Constants = {}; const __DEV__ = true;')
  .replace("import { Platform } from 'react-native';", "const Platform = { OS: 'android' };")
  .replace('process.env.EXPO_PUBLIC_API_URL', "'http://test.local'"))

const shaUrl = dataUrl(compile('../src/surveys/sha256.ts'))
const sha = await import(shaUrl)

const scheduleUrl = dataUrl(compile('../src/surveys/schedule.ts'))
const baseMapUrl = dataUrl(compile('../src/surveys/baseMapWorkflow.ts'))
const orderFlowUrl = dataUrl(compile('../src/surveys/orderWorkflow.ts')
  .replace("'./schedule'", JSON.stringify(scheduleUrl))
  .replace("'./baseMapWorkflow'", JSON.stringify(baseMapUrl)))
const orderFlow = await import(orderFlowUrl)

const v3FlowUrl = dataUrl(compile('../src/surveys/v3Workflow.ts')
  .replace("'./sha256'", JSON.stringify(shaUrl))
  .replace("'./orderWorkflow'", JSON.stringify(orderFlowUrl)))
const v3Api = await import(dataUrl(compile('../src/surveys/v3Api.ts')
  .replace("'../api/client'", JSON.stringify(clientUrl))
  .replace("'./v3Workflow'", JSON.stringify(v3FlowUrl))))

const checkinFlow = await import(dataUrl(compile('../src/surveys/fieldCheckinWorkflow.ts')))
const checkinApi = await import(dataUrl(compile('../src/surveys/fieldCheckinApi.ts')
  .replace("'../api/client'", JSON.stringify(clientUrl))))

const deadlineFlow = await import(dataUrl(compile('../src/surveys/managerDeadlineWorkflow.ts')))
const deadlineApi = await import(dataUrl(compile('../src/surveys/managerDeadlineApi.ts')
  .replace("'../api/client'", JSON.stringify(clientUrl))))

const mgmtApiUrl = dataUrl(compile('../src/management/api.ts').replace("'../api/client'", JSON.stringify(clientUrl)))
const mgmtActions = await import(dataUrl(compile('../src/management/actions.ts').replace("'./api'", JSON.stringify(mgmtApiUrl))))

const ownerFlowUrl = dataUrl(compile('../src/surveys/ownerOrderWorkflow.ts'))
const surveysApi = await import(dataUrl(compile('../src/surveys/api.ts')
  .replace("'../api/client'", JSON.stringify(clientUrl))
  .replace("'./ownerOrderWorkflow'", JSON.stringify(ownerFlowUrl))))

const originalFetch = globalThis.fetch
afterEach(() => { globalThis.fetch = originalFetch })

const orderId = '10000000-0000-0000-0000-000000000001'
const attemptId = '30000000-0000-0000-0000-000000000001'
const evidenceId = '90000000-0000-0000-0000-000000000001'

test('sha256Bytes and base64ToBytes match node:crypto for binary payloads', () => {
  const bytes = new Uint8Array(1025)
  for (let i = 0; i < bytes.length; i++) bytes[i] = (i * 37 + 13) & 255
  const expected = createHash('sha256').update(bytes).digest('hex')
  assert.equal(sha.sha256Bytes(bytes), expected)
  const decoded = sha.base64ToBytes(Buffer.from(bytes).toString('base64'))
  assert.deepEqual(decoded, bytes)
  assert.equal(sha.sha256Bytes(decoded), expected)
})

test('validateLocalCheckinSubmission enforces quota, expiry, file size, SHA-256, mock GPS, and accuracy', () => {
  const now = Date.parse('2026-12-13T07:00:00Z')
  const challenge = {
    challengeId: 'c1', policyVersionId: 'p1', policyVersionNumber: 1, nonce: 'n1',
    issuedAt: '2026-12-13T06:59:00Z', expiresAt: '2026-12-13T07:04:00Z',
    enforceCapturedAfterChallenge: true, maxCaptureAgeSeconds: 300, maxFutureSkewSeconds: 60,
    allowedRadiusMeters: 300, distanceReferenceSource: 'FARM_POLYGON', maxGpsAccuracyMeters: 150,
    maxFileSizeBytes: 5 * 1024 * 1024, maxEvidencesPerStagePerAttempt: 3, existingEvidenceCount: 0, reused: false,
  }
  const photo = {
    uri: 'file:///tmp/photo.jpg', name: 'photo.jpg', contentType: 'image/jpeg',
    fileSizeBytes: 512_000, sha256: 'a'.repeat(64), deviceCapturedAt: '2026-12-13T07:00:00Z',
  }
  const location = {
    latitude: 10.123456, longitude: 105.654321, horizontalAccuracyMeters: 18,
    isMockLocationDetected: false, capturedAt: '2026-12-13T07:00:00Z',
  }

  assert.equal(checkinFlow.validateLocalCheckinSubmission(challenge, photo, location, now), null)
  assert.match(checkinFlow.validateLocalCheckinSubmission({ ...challenge, existingEvidenceCount: 3 }, photo, location, now), /tối đa/)
  assert.match(checkinFlow.validateLocalCheckinSubmission(challenge, photo, location, Date.parse('2026-12-13T07:05:00Z')), /hết hạn/)
  assert.match(checkinFlow.validateLocalCheckinSubmission(challenge, { ...photo, fileSizeBytes: 6 * 1024 * 1024 }, location, now), /dung lượng/)
  assert.match(checkinFlow.validateLocalCheckinSubmission(challenge, { ...photo, sha256: 'bad' }, location, now), /SHA-256/)
  assert.match(checkinFlow.validateLocalCheckinSubmission(challenge, photo, { ...location, isMockLocationDetected: true }, now), /Mock GPS/)
  assert.match(checkinFlow.validateLocalCheckinSubmission(challenge, photo, { ...location, horizontalAccuracyMeters: 200 }, now), /Sai số GPS/)
  assert.equal(checkinFlow.shouldRenewChallengeOnError('FIELD_CHECKIN_CHALLENGE_INVALID'), true)
  assert.equal(checkinFlow.shouldRenewChallengeOnError('FIELD_CHECKIN_CAPTURED_BEFORE_CHALLENGE'), true)
  assert.equal(checkinFlow.shouldRenewChallengeOnError('FIELD_CHECKIN_OUT_OF_RANGE'), false)
})

test('Field Check-in API calls exact V3 routes and omits application/json Content-Type on FormData uploads', async () => {
  const calls = []
  globalThis.fetch = async (url, options) => {
    const parsed = new URL(url)
    calls.push({ method: options.method, path: parsed.pathname, headers: options.headers, isFormData: options.body instanceof FormData, body: options.body })
    if (parsed.pathname.endsWith('/field-evidences')) return Response.json([])
    if (parsed.pathname.endsWith('/url')) return Response.json({ url: 'https://minio.test/presigned' })
    return Response.json({ challengeId: 'c1', evidenceId })
  }

  await checkinApi.requestFieldCheckinChallenge('tok', orderId, attemptId)
  const form = checkinFlow.buildFieldCheckinFormData({
    photo: { uri: 'file:///p.jpg', name: 'p.jpg', contentType: 'image/jpeg', fileSizeBytes: 100, sha256: 'b'.repeat(64), deviceCapturedAt: '2026-12-13T07:00:00Z' },
    location: { latitude: 10.5, longitude: 106.5, horizontalAccuracyMeters: 12, isMockLocationDetected: false, capturedAt: '2026-12-13T07:00:00Z' },
    nonce: 'nonce-1', operationId: 'op-1', clientPlatform: 'ANDROID', deviceModel: 'Pixel 9', note: 'Tại vườn',
  })
  await checkinApi.submitFieldCheckin('tok', orderId, attemptId, form)
  await checkinApi.getAttemptFieldEvidences('tok', orderId, attemptId)
  const presigned = await checkinApi.getAttemptFieldEvidenceUrl('tok', orderId, attemptId, evidenceId)

  const base = `/api/v3/system-manager/survey-orders/${orderId}/capture-attempts/${attemptId}`
  assert.deepEqual(calls.map(c => `${c.method} ${c.path}`), [
    `POST ${base}/field-checkin/challenge`,
    `POST ${base}/field-checkin`,
    `GET ${base}/field-evidences`,
    `GET ${base}/field-evidences/${evidenceId}/url`,
  ])
  assert.equal(calls[1].isFormData, true)
  assert.equal(calls[1].headers['Content-Type'], undefined)
  assert.equal(calls[1].headers.Authorization, 'Bearer tok')
  assert.equal(presigned.url, 'https://minio.test/presigned')
})

test('Field Check-in error codes translate to Vietnamese and preserve distance detail on OUT_OF_RANGE', async () => {
  globalThis.fetch = async () => Response.json({ title: 'FIELD_CHECKIN_REQUIRED', status: 409 }, { status: 409 })
  const reqErr = await v3Api.startCaptureFlight('t', orderId, attemptId, {}).catch(e => e)
  assert.match(v3Api.v3Error(reqErr), /check-in ảnh hiện trường/i)

  globalThis.fetch = async () => Response.json({ title: 'FIELD_CHECKIN_OUT_OF_RANGE', detail: 'Khoảng cách 820m vượt ngưỡng 300m', status: 422 }, { status: 422 })
  const rangeErr = await checkinApi.submitFieldCheckin('t', orderId, attemptId, new FormData()).catch(e => e)
  assert.match(v3Api.v3Error(rangeErr), /820m vượt ngưỡng 300m/)
})

test('Wave 1 & 2: preset invitations require password only; public intake omits tenantCode', async () => {
  let body = null
  globalThis.fetch = async (_url, options) => {
    body = JSON.parse(options.body)
    return Response.json({ ok: true })
  }
  const presetAction = mgmtActions.acceptAction('tok-1', {
    maskedEmail: 'c***@gmail.com', tenantName: 'Hoàng Long Farm', role: 0, expiresAt: '2099-01-01T00:00:00Z',
    requiresAccountCreation: true, requiresFullName: false, requiresPhone: false,
    presetFullName: 'Long Trương', presetPhone: '0921312312',
  })
  assert.deepEqual(presetAction.fields.map(f => f.key), ['password', 'confirm'])
  await presetAction.run({ password: 'password123', confirm: 'password123' })
  assert.deepEqual(body, { token: 'tok-1', fullName: null, phone: null, password: 'password123' })

  await surveysApi.submitPublicRequest({
    surveyServiceId: 'svc', tenantName: 'Vườn Mới', applicantName: 'A', applicantEmail: 'a@b.com', applicantPhone: '0901234567',
    estimatedPoleCount: null, preferredStartAt: null, preferredEndAt: null, notes: null,
  }, 'idem-1')
  assert.equal('tenantCode' in body, false)
})

test('Wave 3: ASSIGNED orders block proposing appointment and manager assignment/overrun APIs match BE routes', async () => {
  const baseOrder = {
    surveyOrderId: orderId, orderVersion: 10, status: 'AWAITING_APPOINTMENT',
    currentAppointmentId: null, currentAppointmentVersion: null, currentAppointmentStatus: null, currentAppointmentPurpose: null,
  }
  assert.equal(orderFlow.canProposeCaptureAppointment({ ...baseOrder, assignmentStatus: 'ASSIGNED' }), false)
  assert.equal(orderFlow.canProposeCaptureAppointment({ ...baseOrder, assignmentStatus: 'ACCEPTED' }), true)

  const calls = []
  globalThis.fetch = async (url, options) => {
    calls.push({ method: options.method, path: new URL(url).pathname, isFormData: options.body instanceof FormData })
    return Response.json({ ok: true })
  }
  await deadlineApi.acceptAssignedOrder('t', orderId, { expectedOrderVersion: 10, operationId: 'op-a', note: null })
  await deadlineApi.declineAssignedOrder('t', orderId, { expectedOrderVersion: 10, operationId: 'op-d', reason: 'Bận đột xuất' })
  await deadlineApi.checkoutAssignedOrder('t', orderId, { expectedOrderVersion: 12, operationId: 'op-c', note: null })
  await deadlineApi.uploadManagerOverrunEvidence('t', orderId, { uri: 'file:///e.jpg', name: 'e.jpg', type: 'image/jpeg' })
  await deadlineApi.submitManagerDeadlineOverrun('t', orderId, {
    kind: 'EXTENSION_REQUEST', reasonCode: 'WEATHER_ADVERSE', reasonDescription: 'Mưa lớn kéo dài không thể bay an toàn.',
    evidenceReference: 'ev-1', evidenceSummary: 'Ảnh hiện trường mưa lớn', requestedExtensionDays: 3, operationId: 'op-o',
  })
  const base = `/api/v3/system-manager/survey-orders/${orderId}`
  assert.deepEqual(calls.map(c => `${c.method} ${c.path}`), [
    `POST ${base}/accept`,
    `POST ${base}/decline`,
    `POST ${base}/checkout`,
    `POST ${base}/deadline-overrun-evidence`,
    `POST ${base}/deadline-overruns`,
  ])
  assert.equal(calls[3].isFormData, true)
  assert.equal(deadlineFlow.validateSubmitOverrunBody({
    kind: 'EXTENSION_REQUEST', reasonCode: 'WEATHER_ADVERSE', reasonDescription: 'Mưa lớn kéo dài không thể bay an toàn.',
    evidenceReference: 'ev-1', evidenceSummary: 'Ảnh trời mưa to', requestedExtensionDays: 3, operationId: 'op-o',
  }), null)
  assert.equal(deadlineFlow.formatOverdueDuration(1500), 'Quá hạn 1 ngày 1 giờ')
})
