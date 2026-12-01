import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { afterEach, test } from 'node:test'
import ts from 'typescript'

const compile = path => ts.transpileModule(readFileSync(new URL(path, import.meta.url), 'utf8'), { compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2023 } }).outputText
const dataUrl = value => `data:text/javascript;base64,${Buffer.from(value).toString('base64')}`
const clientUrl = dataUrl(compile('../src/api/client.ts').replace("import Constants from 'expo-constants';", 'const Constants = {}; const __DEV__ = true;').replace("import { Platform } from 'react-native';", "const Platform = { OS: 'android' };").replace('process.env.EXPO_PUBLIC_API_URL', "'http://test.local'"))
const ownerUrl = dataUrl(compile('../src/surveys/ownerOrderWorkflow.ts'))
const api = await import(dataUrl(compile('../src/surveys/api.ts').replace("'../api/client'", JSON.stringify(clientUrl)).replace("'./ownerOrderWorkflow'", JSON.stringify(ownerUrl))))
const auth = await import(dataUrl(compile('../src/auth/session.ts')))
const scheduleUrl = dataUrl(compile('../src/surveys/schedule.ts'))
const schedule = await import(scheduleUrl)
const baseMapUrl = dataUrl(compile('../src/surveys/baseMapWorkflow.ts'))
const flow = await import(dataUrl(compile('../src/surveys/orderWorkflow.ts').replace("'./schedule'", JSON.stringify(scheduleUrl)).replace("'./baseMapWorkflow'", JSON.stringify(baseMapUrl))))
const paymentsUrl = dataUrl(compile('../src/surveys/paymentWorkflow.ts'))
const payments = await import(paymentsUrl)
const owner = await import(ownerUrl)
const originalFetch = globalThis.fetch
afterEach(() => { globalThis.fetch = originalFetch })
const orderId = '10000000-0000-0000-0000-000000000001', appointmentId = '20000000-0000-0000-0000-000000000001'

test('System Manager signs in and restores a system session without inventing a tenant; Admin remains web only', () => {
  const token = role => `header.${Buffer.from(JSON.stringify({ system_role: role })).toString('base64url')}.signature`
  const response = role => ({ email: 'manager@example.test', fullName: 'Nam', phone: null, tenantSelection: null, session: { accessToken: token(role), expiresAt: '2099-01-01T00:00:00Z', tenant: null } })
  for (const role of ['SYSTEM_MANAGER', ['SYSTEM_MANAGER']]) {
    const result = auth.toSession(response(role))
    assert.equal(result.role, 'SYSTEM_MANAGER'); assert.equal(result.tenant, null); assert.equal(auth.isValidSession(result), true); assert.equal(auth.canManageFarms(result), false)
    assert.equal(auth.isValidSession({ ...result, tenant: { id: 'made-up' } }), false)
    assert.equal(auth.isValidSession({ ...result, expiresAt: 'invalid' }), false)
    assert.equal(auth.isValidSession({ ...result, accessToken: token('MEMBER') }), false)
  }
  for (const role of ['SYSTEM_ADMIN', ['SYSTEM_MANAGER', 'SYSTEM_ADMIN'], 'UNKNOWN']) assert.throws(() => auth.toSession(response(role)))
})

test('assigned orders paginate, preserve versions and normalize reschedule requests; detail scans every page', async () => {
  const calls = []
  globalThis.fetch = async (url, options) => {
    const parsed = new URL(url), page = parsed.searchParams.get('pageNumber')
    calls.push(page)
    assert.equal(parsed.pathname, '/api/system-manager/survey-orders'); assert.equal(options.headers.Authorization, 'Bearer manager')
    return Response.json({ items: page === '1' ? [] : [{ surveyOrderId: orderId, orderVersion: 19, currentAppointmentStatus: 'RESCHEDULEREQUESTED' }], pageNumber: Number(page), hasNextPage: page === '1' })
  }
  const result = await api.getAssignedOrder('manager', orderId)
  assert.deepEqual(calls, ['1', '2']); assert.equal(result.orderVersion, 19); assert.equal(result.currentAppointmentStatus, 'RESCHEDULE_REQUESTED')
  assert.equal(await api.getAssignedOrder('manager', 'unknown'), null)
})

test('Vietnam schedule input rejects normalized invalid dates and sends latest order and reschedule versions', () => {
  assert.equal(schedule.vietnamDateTime('2026-11-10', '08:30'), '2026-11-10T01:30:00.000Z')
  for (const [date, time] of [['2026-02-30', '08:30'], ['2026-11-10', '24:00'], ['10/11/2026', '08:30'], ['', '']]) assert.throws(() => schedule.vietnamDateTime(date, time))
  const scope = { surveyOrderId: orderId, tenantId: 'tenant', farmId: 'farm', orderVersion: 10, orderStatus: 'AWAITING_BASELINE_APPOINTMENT', requiresBaselineMapping: true }
  const order = { ...scope, status: scope.orderStatus, currentAppointmentId: appointmentId, currentAppointmentVersion: 7, currentAppointmentStatus: 'RESCHEDULE_REQUESTED' }
  const body = flow.appointmentBody(order, scope, '2099-01-01T01:00:00Z', '2099-01-01T02:00:00Z')
  assert.equal(body.expectedCurrentAppointmentVersion, 7); assert.equal(body.expectedOrderVersion, 10); assert.equal(body.expectedCurrentAppointmentId, appointmentId)
  assert.throws(() => flow.appointmentBody(order, { ...scope, orderVersion: 11 }, '2099-01-01T01:00:00Z', '2099-01-01T02:00:00Z'))
})

const v3AssignedOrder = {
  surveyOrderId: orderId, orderVersion: 10, status: 'AWAITING_APPOINTMENT',
  currentAppointmentId: null, currentAppointmentVersion: null, currentAppointmentStatus: null, currentAppointmentPurpose: null,
}

test('V3 capture appointments use the assigned order, Vietnam date and current appointment version', async () => {
  const today = Date.parse('2026-12-01T02:00:00Z')
  const original = flow.captureAppointmentBody(v3AssignedOrder, '2026-12-01', today)
  assert.deepEqual(original, { scheduledDate: '2026-12-01', expectedOrderVersion: 10, expectedCurrentAppointmentId: null, expectedCurrentAppointmentVersion: null })
  const revision = { ...v3AssignedOrder, orderVersion: 11, currentAppointmentId: appointmentId, currentAppointmentVersion: 7, currentAppointmentStatus: 'RESCHEDULE_REQUESTED', currentAppointmentPurpose: 'CAPTURE' }
  assert.deepEqual(flow.captureAppointmentBody(revision, '2026-12-02', today), { scheduledDate: '2026-12-02', expectedOrderVersion: 11, expectedCurrentAppointmentId: appointmentId, expectedCurrentAppointmentVersion: 7 })

  globalThis.fetch = async (url, options) => {
    assert.equal(new URL(url).pathname, '/api/system-manager/survey-orders')
    assert.equal(options.headers.Authorization, 'Bearer manager')
    return Response.json({ items: [v3AssignedOrder], hasNextPage: false })
  }
  const assigned = await api.getAssignedOrder('manager', orderId)
  assert.equal(flow.isCaptureOrder(assigned), true)
  assert.equal(flow.canProposeCaptureAppointment(assigned), true)

  let posts = 0
  globalThis.fetch = async (url, options) => {
    posts++
    assert.equal(new URL(url).pathname, `/api/v3/system-manager/survey-orders/${orderId}/capture-appointments`)
    assert.equal(options.method, 'POST')
    assert.equal(options.headers.Authorization, 'Bearer manager')
    assert.deepEqual(JSON.parse(options.body), original)
    return Response.json({ surveyOrderId: orderId, appointmentId, purpose: 'CAPTURE', appointmentStatus: 'PROPOSED', scheduledDate: original.scheduledDate }, { status: 201 })
  }
  assert.equal((await api.proposeCaptureAppointment('manager', orderId, original)).appointmentStatus, 'PROPOSED')
  assert.equal(posts, 1)
})

test('V3 capture proposal is unavailable when an appointment is active or the server reports deposit or readiness', () => {
  const legacy = { ...v3AssignedOrder, status: 'AWAITING_BASELINE_APPOINTMENT' }
  assert.equal(flow.isCaptureOrder(legacy), false)
  for (const order of [legacy, { ...v3AssignedOrder, orderVersion: 0 },
    { ...v3AssignedOrder, currentAppointmentVersion: 1 },
    { ...v3AssignedOrder, currentAppointmentId: appointmentId, currentAppointmentVersion: 2, currentAppointmentStatus: 'PROPOSED', currentAppointmentPurpose: 'CAPTURE' },
    { ...v3AssignedOrder, currentAppointmentId: appointmentId, currentAppointmentVersion: 2, currentAppointmentStatus: 'RESCHEDULE_REQUESTED', currentAppointmentPurpose: 'BASELINE_MAPPING' },
    { ...v3AssignedOrder, status: 'AWAITING_DEPOSIT' }, { ...v3AssignedOrder, status: 'READY_FOR_CAPTURE' }]) {
    assert.equal(flow.canProposeCaptureAppointment(order), false)
  }
  for (const date of ['2026-11-30', '2027-02-29', '2026-12-01', '01/12/2026']) {
    assert.throws(() => flow.captureAppointmentBody(v3AssignedOrder, date, Date.parse('2026-12-01T16:56:00Z')))
  }
  assert.equal(flow.orderStatusLabel('AWAITING_DEPOSIT'), 'Chờ thanh toán cọc')
  assert.equal(flow.orderStatusLabel('READY_FOR_CAPTURE'), 'Sẵn sàng khảo sát')
})

test('Owner V3: appointment confirmation and reschedule use V3 capture-appointment routes and preserve both versions', async () => {
  for (const [run, suffix, extra] of [[api.confirmOwnerAppointment, 'confirm', {}], [api.requestOwnerReschedule, 'request-reschedule', { reason: 'Đổi lịch' }]]) {
    globalThis.fetch = async (url, options) => {
      assert.equal(url, `http://test.local/api/v3/tenant-owner/survey-orders/${orderId}/capture-appointments/${appointmentId}/${suffix}`)
      assert.equal(options.method, 'POST'); assert.deepEqual(JSON.parse(options.body), { expectedOrderVersion: 31, expectedAppointmentVersion: 8, ...extra })
      return Response.json({ orderVersion: 32 })
    }
    await run('owner', orderId, appointmentId, { expectedOrderVersion: 31, expectedAppointmentVersion: 8, ...extra })
  }
})

test('Owner V3: order list filters by enum name; detail, deposit, invoice, balance and cancellation use V3 routes', async () => {
  const calls = []
  globalThis.fetch = async (url, options) => {
    const u = new URL(url); calls.push({ method: options.method ?? 'GET', path: u.pathname, search: u.search, body: options.body ? JSON.parse(options.body) : undefined })
    if (u.pathname.endsWith('/invoice')) return Response.json({ orderId: orderId.toUpperCase(), dueAmount: 5, checkoutToken: 'tok' })
    if (u.pathname.endsWith('/deposit-checkouts')) return Response.json({ surveyOrderId: orderId, appointmentId: '00000000-0000-0000-0000-000000000000', paidServiceAppointmentId: appointmentId, amount: 1 }, { status: 201 })
    if (u.pathname.endsWith(orderId)) return Response.json({ surveyOrderId: orderId })
    return Response.json({ items: [], hasNextPage: false })
  }
  const base = '/api/v3/tenant-owner/survey-orders'
  await api.getOwnerOrders('owner', 2, 'AWAITING_DEPOSIT')
  assert.throws(() => api.getOwnerOrders('owner', 1, 'AWAITING_BASELINE_DEPOSIT'), /không hợp lệ/)
  await api.getOwnerOrder('owner', orderId)
  assert.equal((await api.initiateDepositCheckout('owner', orderId, { expectedOrderVersion: 4 })).appointmentId, appointmentId)
  assert.equal((await api.getOwnerInvoice('owner', orderId)).checkoutToken, 'tok')
  await api.createOwnerBalanceCheckout('owner', orderId, 'tok', 'key-1')
  await api.cancelOwnerOrder('owner', orderId, { expectedOrderVersion: 4, reasonCode: 'CUSTOMER_BEFORE_CAPTURE', reasonDescription: 'Đổi kế hoạch', operationId: 'op', payloadFingerprint: 'fp' })
  assert.deepEqual(calls.map(c => `${c.method} ${c.path}${c.search}`), [
    `GET ${base}?pageNumber=2&pageSize=20&status=AwaitingDeposit`, `GET ${base}/${orderId}`, `POST ${base}/${orderId}/deposit-checkouts`,
    `GET ${base}/${orderId}/invoice`, `POST ${base}/${orderId}/balance-checkouts`, `POST ${base}/${orderId}/cancellation`,
  ])
  assert.deepEqual(calls[2].body, { expectedOrderVersion: 4 })
  assert.deepEqual(calls[4].body, { checkoutToken: 'tok', idempotencyKey: 'key-1' })
  globalThis.fetch = async () => Response.json({ title: 'Not Found', errorCode: 'Invoice.NotFound' }, { status: 404 })
  assert.equal(await api.getOwnerInvoice('owner', orderId), null)
  globalThis.fetch = async () => Response.json({ title: 'Not Found', errorCode: 'Order.NotFound' }, { status: 404 })
  await assert.rejects(api.getOwnerInvoice('owner', orderId))
})

test('Owner V3 balance: invoice only after settlement starts; re-reads the invoice, keeps the key and checks the session', () => {
  assert.equal(owner.canViewOwnerInvoice('AWAITING_SETTLEMENT'), true)
  assert.equal(owner.canViewOwnerInvoice('COMPLETED'), true)
  assert.equal(owner.canViewOwnerInvoice('PROCESSING'), false)
  const order = { surveyOrderId: orderId, orderVersion: 20, status: 'AWAITING_SETTLEMENT' }
  const invoice = { orderId, invoiceRevisionNumber: 2, verifiedBillablePoleCount: 412, pricePerPole: 5000, currency: 'VND', totalAmount: 2060000, dueAmount: 1060000, orderStatus: 'AWAITING_SETTLEMENT', checkoutToken: 'tok-1' }
  const snapshot = owner.invoiceSnapshot(invoice)
  assert.deepEqual(snapshot, { invoiceRevisionNumber: 2, dueAmount: 1060000, currency: 'VND' })
  assert.equal(owner.freshInvoiceForCheckout({ ...invoice, checkoutToken: 'tok-2' }, snapshot).checkoutToken, 'tok-2')
  for (const changed of [null, { ...invoice, checkoutToken: null }, { ...invoice, dueAmount: 0 }, { ...invoice, dueAmount: 1 }, { ...invoice, invoiceRevisionNumber: 3 }, { ...invoice, currency: 'USD' }])
    assert.throws(() => owner.freshInvoiceForCheckout(changed, snapshot), /đã thay đổi/)
  let n = 0
  const uuid = () => `key-${++n}`
  const first = owner.balanceOperationFor(null, order, invoice, uuid)
  assert.equal(first.key, 'key-1')
  assert.equal(owner.balanceOperationFor(first, order, { ...invoice, checkoutToken: 'other' }, uuid), first)
  assert.equal(owner.balanceOperationFor(first, { ...order, orderVersion: 21 }, invoice, uuid).key, 'key-2')
  assert.equal(owner.balanceOperationFor(first, order, { ...invoice, dueAmount: 5 }, uuid).key, 'key-3')
  const result = { orderId: orderId.toUpperCase(), paymentId: 'p', invoiceRevisionId: 'r', invoiceRevisionNumber: 2, amount: 1060000, currency: 'VND', paymentStatus: 'PENDING', redirectUrl: 'https://checkout.example.test/b', expiresAt: '2099-01-01T00:00:00Z' }
  assert.equal(owner.assertBalanceCheckoutMatches(result, order, snapshot), result)
  for (const wrong of [{ ...result, amount: 1 }, { ...result, invoiceRevisionNumber: 1 }, { ...result, orderId: 'other' }, { ...result, currency: 'USD' }])
    assert.throws(() => owner.assertBalanceCheckoutMatches(wrong, order, snapshot), /không khớp/)
  assert.equal(payments.paymentCheckoutUrl(owner.balanceCheckoutSession(result), orderId.toUpperCase()), 'https://checkout.example.test/b')
  assert.throws(() => payments.paymentCheckoutUrl(owner.balanceCheckoutSession({ ...result, expiresAt: null }), orderId.toUpperCase()), /hết hạn/)
})

test('intake requests include idempotency headers and use public or authenticated Owner routes', async () => {
  const body = { surveyServiceId: 'service', farmName: 'Tam Vu', approximateAreaHa: 2.5123, longitude: 108.123456, latitude: 10.123456, estimatedPoleCount: null, notes: null, preferredStartAt: null, preferredEndAt: null }
  for (const [run, path, cookie] of [[() => api.submitPublicRequest(body, 'same-operation'), '/api/public/survey-requests', true], [() => api.submitSurveyRequest('owner', undefined, body, 'same-operation'), '/api/tenant-owner/survey-requests/new-farm', false], [() => api.submitSurveyRequest('owner', 'farm/id', body, 'same-operation'), '/api/tenant-owner/farms/farm%2Fid/survey-requests', false]]) {
    globalThis.fetch = async (url, options) => { assert.equal(new URL(url).pathname, path); assert.equal(options.headers['Idempotency-Key'], 'same-operation'); assert.deepEqual(JSON.parse(options.body), body); if (cookie) assert.equal(options.credentials, 'include'); else assert.equal(options.headers.Authorization, 'Bearer owner'); return Response.json({ id: orderId }) }
    await run()
  }
})

test('Owner V3 rules: confirm, reschedule, deposit, balance and cancellation gates; checkout links are validated', async () => {
  const appointment = { appointmentId, appointmentVersion: 6, purpose: 'CAPTURE', status: 'CONFIRMED', startAt: '2099-01-01T00:00:00Z', endAt: '2099-01-02T00:00:00Z' }
  const order = { surveyOrderId: orderId, orderVersion: 13, status: 'AWAITING_DEPOSIT', serviceCode: 'MAP', serviceName: 'Bản đồ', currentAppointment: appointment }
  const history = { surveyOrderId: orderId, payments: [] }
  assert.deepEqual(owner.ownerDepositBody(order, history), { expectedOrderVersion: 13 })
  for (const status of ['PROCESSING', 'PENDING', 'PAID', 'CONFIRMED']) assert.equal(owner.canInitiateOwnerDeposit(order, { ...history, payments: [{ purpose: 'ORDER_DEPOSIT', status }] }), false)
  assert.equal(owner.canInitiateOwnerDeposit(order, { ...history, payments: [{ purpose: 'ORDER_DEPOSIT', status: 'FAILED' }] }), true)
  assert.equal(owner.canInitiateOwnerDeposit(order, { ...history, surveyOrderId: 'wrong' }), false)
  assert.equal(owner.canInitiateOwnerDeposit(order, undefined), false)
  assert.equal(owner.canInitiateOwnerDeposit({ ...order, currentAppointment: { ...appointment, status: 'PROPOSED' } }, history), false)
  assert.equal(owner.canInitiateOwnerDeposit({ ...order, currentAppointment: { ...appointment, purpose: 'BASELINE_MAPPING' } }, history), false)
  assert.equal(owner.canInitiateOwnerDeposit(order, history, Date.parse('2099-01-03T00:00:00Z')), false)

  const proposed = { ...order, status: 'AWAITING_APPOINTMENT', currentAppointment: { ...appointment, status: 'PROPOSED' } }
  assert.equal(owner.canConfirmOwnerAppointment(proposed), true)
  assert.equal(owner.canConfirmOwnerAppointment(order), false)
  assert.equal(owner.canConfirmOwnerAppointment(proposed, Date.parse('2099-01-03T00:00:00Z')), false)
  assert.deepEqual(owner.ownerAppointmentBody(proposed), { expectedOrderVersion: 13, expectedAppointmentVersion: 6 })
  for (const status of ['AWAITING_APPOINTMENT', 'AWAITING_DEPOSIT', 'READY_FOR_CAPTURE']) assert.equal(owner.canRescheduleOwnerAppointment({ ...order, status }), true)
  for (const status of ['CAPTURING', 'AWAITING_SETTLEMENT']) assert.equal(owner.canRescheduleOwnerAppointment({ ...order, status }), false)
  assert.equal(owner.rescheduleReason('  Bận việc  '), 'Bận việc')
  assert.throws(() => owner.rescheduleReason(' '), /Nhập lý do/)
  assert.throws(() => owner.rescheduleReason('x'.repeat(1001)), /1000/)

  const settling = { ...order, status: 'AWAITING_SETTLEMENT' }
  const invoice = { orderId: orderId.toUpperCase(), dueAmount: 500000, checkoutToken: 'tok' }
  assert.equal(owner.canPayOwnerBalance(settling, invoice), true)
  assert.equal(owner.canPayOwnerBalance(settling, { ...invoice, dueAmount: 0 }), false)
  assert.equal(owner.canPayOwnerBalance(settling, { ...invoice, checkoutToken: null }), false)
  assert.equal(owner.canPayOwnerBalance(settling, { ...invoice, orderId: 'other' }), false)
  assert.equal(owner.canPayOwnerBalance(order, invoice), false)
  assert.equal(owner.canPayOwnerBalance(settling, null), false)

  assert.equal(owner.canCancelBeforeCapture(order), true)
  assert.equal(owner.canCancelBeforeCapture({ ...order, status: 'CAPTURING' }), false)
  assert.equal(owner.canCancelBeforeCapture({ ...order, currentAppointment: { ...appointment, purpose: 'DISEASE_CAPTURE' } }), false)
  assert.deepEqual(owner.ownerCancellationPayload(order, '  Đổi kế hoạch  '), { expectedOrderVersion: 13, reasonCode: 'CUSTOMER_BEFORE_CAPTURE', reasonDescription: 'Đổi kế hoạch' })
  assert.throws(() => owner.ownerCancellationPayload(order, ''), /lý do/)
  assert.throws(() => owner.ownerCancellationPayload(order, 'x'.repeat(501)), /500/)
  for (const status of ['CAPTURING', 'AWAITING_CAPTURE_UPLOAD', 'AWAITING_INPUT_REVIEW', 'AWAITING_PROCESSING', 'PROCESSING', 'AWAITING_REFLIGHT_DECISION', 'AWAITING_SETTLEMENT', 'COMPLETED', 'CANCELLED'])
    assert.equal(owner.canCancelBeforeCapture({ ...order, status }), false, `no cancel after flight: ${status}`)
  assert.equal(owner.ownerCancellationOutcome({ success: true, orderId: orderId.toUpperCase() }, orderId), 'cancelled')
  assert.equal(owner.ownerCancellationOutcome({ orderId, requestId: 'r' }, orderId), 'requested')
  assert.throws(() => owner.ownerCancellationOutcome({ orderId }, orderId), /Chưa xác nhận/)
  assert.throws(() => owner.ownerCancellationOutcome({ success: true, orderId: 'other' }, orderId), /Chưa xác nhận/)
  assert.equal(owner.ownerOrderStatusQuery.AWAITING_REFLIGHT_DECISION, 'AwaitingReflightDecision')
  assert.equal(payments.paymentPurposeLabels.ORDER_DEPOSIT, 'Cọc khảo sát')

  const session = { surveyOrderId: orderId, amount: 10000, paymentStatus: 'PROCESSING', expiresAt: '2099-01-01T00:00:00Z', redirectUrl: 'https://checkout.example.test/payment' }
  assert.equal(payments.paymentCheckoutUrl(session, orderId), session.redirectUrl)
  assert.throws(() => payments.paymentCheckoutUrl({ ...session, redirectUrl: 'javascript:alert(1)' }, orderId))
  assert.throws(() => payments.paymentCheckoutUrl({ ...session, surveyOrderId: 'wrong' }, orderId))
  assert.equal(payments.paymentCheckoutUrl({ ...session, paymentStatus: 'PAID' }, orderId), null)
  globalThis.fetch = async () => Response.json({ surveyOrderId: 'wrong', payments: [] })
  await assert.rejects(api.getPaymentHistory('owner', orderId), /không khớp/)
})
