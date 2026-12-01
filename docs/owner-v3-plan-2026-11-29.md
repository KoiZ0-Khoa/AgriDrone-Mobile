# Kế hoạch: chuyển phía Tenant Owner trên Mobile sang V3

Lập ngày 29/11/2026. Đã đối chiếu với BE `c42b564` và FE `b89a2b9`.

Mục tiêu: Owner đi được trọn luồng đơn V3 trên app, gồm gửi yêu cầu khảo sát, xác nhận hoặc xin đổi lịch bay, trả cọc, xem hóa đơn, trả phần còn lại và hủy đơn trước khi bay. Làm theo cách web đang làm (`AgriDrone-FE/src/features/surveys/ownerOrderApi.ts`, `OwnerPaymentsPage.tsx`, `OwnerBalanceCheckout.tsx`). Chỉ dùng V3, không chạy song song luồng cũ (theo quyết định ngày 26/11 của nhóm: dữ liệu cũ sẽ bị xóa).

Trạng thái: `[ ]` chưa làm · `[~]` đang làm · `[x]` xong (đã tự test).

## Contract BE

Gốc route: `api/v3/tenant-owner/survey-orders`.

| Việc | Route | Body / ghi chú |
| --- | --- | --- |
| Danh sách đơn | `GET ?pageNumber&pageSize&status` | `status` là tên enum PascalCase (`AwaitingDeposit`). Item: `{ surveyOrderId, orderNumber, farmId, farmName, serviceCode, serviceName, status, orderVersion, createdAt, updatedAt, currentAppointment }` |
| Chi tiết đơn | `GET /{orderId}` | Cùng dạng item |
| Xác nhận lịch | `POST /{orderId}/capture-appointments/{appointmentId}/confirm` | `{ expectedOrderVersion, expectedAppointmentVersion }` |
| Xin đổi lịch | `POST .../request-reschedule` | thêm `reason` (1–1000) |
| Trả cọc | `POST /{orderId}/deposit-checkouts` | `{ expectedOrderVersion }` → phiên thanh toán (`redirectUrl`, `amount`, `expiresAt`) |
| Lịch sử thanh toán | `GET /api/tenant-owner/survey-orders/{orderId}/payments` | Route cũ, web vẫn dùng. Mục đích `ORDER_DEPOSIT`, `FINAL_BALANCE` |
| Hóa đơn | `GET /{orderId}/invoice` | `{ orderId, invoiceRevisionNumber, verifiedBillablePoleCount, pricePerPole, currency, totalAmount, dueAmount, orderStatus, checkoutToken }`. 404 `Invoice.NotFound` nghĩa là chưa có hóa đơn |
| Trả phần còn lại | `POST /{orderId}/balance-checkouts` | `{ checkoutToken, idempotencyKey }`. `checkoutToken` lấy từ GET hóa đơn mới nhất |
| Hủy trước khi bay | `POST /{orderId}/cancellation` | `{ expectedOrderVersion, reasonCode: 'CUSTOMER_BEFORE_CAPTURE', reasonDescription (1–500), operationId, payloadFingerprint }` |
| Gửi yêu cầu khảo sát | `POST /api/v3/tenant-owner/survey-requests` | `Idempotency-Key`. Farm mới và khảo sát lại Farm có sẵn dùng chung route (`farmId` tùy chọn). Khách chưa có tài khoản dùng `/api/v3/public/survey-requests` |

Điều kiện (lấy theo `ownerOrderWorkflow.ts` của web):
- **Xác nhận lịch:** đơn `AWAITING_APPOINTMENT`, lịch `CAPTURE` đang `PROPOSED` và chưa hết giờ.
- **Xin đổi lịch:** lịch `PROPOSED` hoặc `CONFIRMED`, đơn đang `AWAITING_APPOINTMENT`, `AWAITING_DEPOSIT` hoặc `READY_FOR_CAPTURE`.
- **Trả cọc:** đơn `AWAITING_DEPOSIT`, lịch `CONFIRMED` và chưa hết giờ, và lịch sử thanh toán khớp đơn, không có khoản cọc nào đang chờ hoặc đã trả.

## Các task

- [x] **O0 – Nền tảng V3 cho Owner** (29/11: typecheck ✓, `npm test` 80/80 ✓, tự test trên Expo web 390 px với API giả lập; chưa chạy với BE thật)
  - Đổi `ownerOrderTypes.ts` sang dạng đơn V3 (`serviceCode`, `serviceName`; bỏ `depositAmount`, `totalAmount`, `remainingAmount` vì V3 không trả).
  - API: danh sách và chi tiết V3, xác nhận và xin đổi lịch V3, trả cọc, hóa đơn, trả phần còn lại, hủy đơn.
  - `ownerOrderWorkflow.ts`: điều kiện ở mục trên; nhãn mục đích thanh toán `ORDER_DEPOSIT`.
  - Gỡ các hàm của luồng cũ: `paymentPurposeForOrder`, `payableAmount`, `initiatePayment` kiểu cũ, điều kiện `BASELINE_*` và `PAID_SERVICE`.
  - Test: route, body, điều kiện, gỡ hàm cũ.
- [x] **O1 – Danh sách và chi tiết đơn của Owner** (`OrdersList`, `OwnerOrder.tsx`). Làm cùng O0 vì đổi kiểu dữ liệu đơn kéo theo màn hình
  - Trạng thái V3, lịch bay, tên dịch vụ.
  - Xác nhận lịch, xin đổi lịch (nhập lý do).
- [x] **O2 – Trả cọc** (làm cùng O0)
  - Hiện số tiền BE trả trước khi mở trang thanh toán ngoài app.
  - Chặn tạo thêm phiên khi đã có khoản cọc đang chờ hoặc đã trả.
  - Trạng thái đã trả chỉ lấy từ BE.
- [x] **O3 – Hóa đơn và trả phần còn lại** (29/11: typecheck ✓, `npm test` 81/81 ✓, tự test trên Expo web 390 px với API giả lập; chưa chạy với BE thật)
  - Xem hóa đơn: số trụ đã xác minh, đơn giá, tổng, còn phải trả.
  - Tạo phiên thanh toán bằng `checkoutToken` mới nhất; giữ `idempotencyKey` khi gửi lại.
- [ ] **O4 – Hủy đơn trước khi bay**: nhập lý do, có bước xác nhận, khóa chống gửi trùng V3.
  - **Chỉ cho hủy trước khi bay** (quyết định 01/12/2026, không sửa BE): nút hủy chỉ hiện khi đơn `AWAITING_APPOINTMENT`, `AWAITING_DEPOSIT` hoặc `READY_FOR_CAPTURE` và lịch không phải `DISEASE_CAPTURE` (`canCancelBeforeCapture`, giống web). Không làm chức năng gửi yêu cầu hủy sau khi bay.
  - BE vẫn trả 202 (ghi nhận yêu cầu hủy chờ Admin) nếu đơn vừa chuyển sang bay lúc Owner đang mở màn. App coi đây là trường hợp hiếm: báo "Đơn vừa chuyển sang bước bay nên không hủy trực tiếp được; hệ thống đã ghi nhận yêu cầu hủy để System Admin xem xét" (`ownerCancellationOutcome`). Web đã sửa cùng thông báo này (`OwnerPaymentsPage.tsx`).
  - Bản dịch lỗi `Cancellation.PolicyDoesNotPermitRefund` (chính sách hủy của đơn không cho hoàn tiền mà Owner đã trả cọc thì BE từ chối hủy), `PINNED_POLICY_NOT_FOUND`.
  - Đã có sẵn (01/12): `canCancelBeforeCapture`, `ownerCancellationPayload`, `ownerCancellationOutcome`, `cancelOwnerOrder`, có test. Còn màn hình.
- [ ] **O5 – Gửi yêu cầu khảo sát qua route V3**: Owner (Farm mới và Farm có sẵn) và khách chưa có tài khoản.
- [ ] **O6 – Kiểm thử tổng**
  - Typecheck, test, export.
  - Dùng mock chạy chuỗi: gửi yêu cầu → xác nhận lịch → trả cọc → (Manager bay) → hóa đơn → trả phần còn lại; và chuỗi hủy đơn.
  - Thử sai role, 409, mất mạng; kiểm tra ở chiều rộng 390 px.

## Ghi chú tự test O0–O2 (29/11)

- Bản web thử nghiệm (`.claude/launch.json`, cấu hình `mobile-web`) đặt `EXPO_PUBLIC_API_URL=http://127.0.0.1:9`, nên không có request nào ra BE đã deploy; mọi API là mock.
- Trang chủ Owner gọi `GET api/v3/tenant-owner/survey-orders`.
- Đơn `AWAITING_APPOINTMENT` + lịch `PROPOSED`: bấm Xác nhận lịch, gửi 1 request tới `capture-appointments/{id}/confirm` với phiên bản 5/2. Màn chuyển "Chờ thanh toán cọc" và hiện nút trả cọc.
- Trả cọc: gửi `deposit-checkouts` với phiên bản 6. Màn hiện số tiền 1.500.000 ₫, hạn phiên, nút "Mở trang thanh toán". Lịch sử ghi "Cọc khảo sát · Chờ thanh toán". Nút trả cọc ẩn vì đã có khoản cọc đang chờ.
- Đã bỏ thẻ "Chi phí" (tiền cọc, tổng, còn lại) vì đơn V3 không trả các số này. Số tiền cọc chỉ biết sau khi tạo phiên. Tổng và còn phải trả sẽ hiện ở hóa đơn (O3).
- Chưa thử trên trình duyệt: xin đổi lịch (có test logic và route).

## Ghi chú tự test O3 (29/11)

`src/surveys/OwnerInvoice.tsx`, gắn vào màn đơn trước phần Thanh toán. Logic trong `ownerOrderWorkflow.ts`, có test: `canViewOwnerInvoice`, `freshInvoiceForCheckout`, `balanceOperationFor`, `assertBalanceCheckoutMatches`, `balanceCheckoutSession`.
- Chỉ đọc hóa đơn khi đơn `AWAITING_SETTLEMENT` hoặc `COMPLETED`, giống web. Hiện số trụ đã xác minh, đơn giá, tổng tiền, còn phải trả và số lần hóa đơn. Theo BE, còn phải trả = max(0, tổng − tiền cọc hợp lệ đã phân bổ) (`SurveyInvoiceTransaction.cs`).
- Thanh toán phần còn lại cần bấm hai bước. Bước 1 hiện số tiền để xác nhận. Bước 2 đọc lại hóa đơn: số lần, số tiền hoặc tiền tệ khác thì từ chối và không gửi gì. Sau đó gửi `balance-checkouts` với `checkoutToken` mới nhất và `idempotencyKey` UUID; khóa giữ nguyên khi phiên bản đơn và hóa đơn không đổi.
- Kiểm phiên trả về khớp hóa đơn rồi mới hiện nút "Mở trang thanh toán", kèm hạn phiên. Liên kết đi qua `paymentCheckoutUrl`, chỉ nhận http/https.
- Lỗi `Payment.ProviderUnavailable` thì tạo khóa mới ở lần sau. Có bản dịch cho các mã `BalanceCheckout.*`, `Payment.ActivePaymentExists`, `Payment.OrderNotReady`, `Checkout.UncertainProviderOutcome`.
- Còn phải trả bằng 0: hiện "Đã thanh toán đủ" (đơn `COMPLETED`) hoặc "Đã đủ tiền, đang chờ phát hành kết quả".

Đã tự test 3 kịch bản:
- Trả phần còn lại: 1 lần đọc lại hóa đơn, 1 POST với `checkoutToken` và khóa UUID. Màn hiện số tiền, hạn phiên, nút mở trang thanh toán.
- Hóa đơn đổi từ lần 2 (1.060.000 ₫) sang lần 3 (900.000 ₫) sau khi Owner đã xác nhận: không gửi POST, báo "Hóa đơn hoặc số tiền còn lại đã thay đổi", màn hiện số mới.
- Đơn `COMPLETED`, còn phải trả 0 ₫: hiện "Đã thanh toán đủ", không có nút thanh toán.

## Để sau (ngoài kế hoạch này)

- Xem kết quả đã phát hành: `GET published-result`, ảnh, `farms/{farmId}/survey-results` và `compare`.
- Yêu cầu hoàn tiền do chất lượng: web vẫn dùng route cũ `api/tenant-owner/.../quality-refunds`.
