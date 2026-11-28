# Kế hoạch: Manager "Ngày bay" trên Mobile (V3)

Lập ngày 26/11/2026. Viết lại ngày 28/11/2026 sau khi rà soát BE `cf78afa` và FE `2f7d08a`.

Mục tiêu: System Manager đứng ngoài nông trại dùng điện thoại để chuẩn bị lần bay, làm checklist trước bay, bắt đầu bay, kết thúc bay hoặc báo bay lỗi, và báo khách vắng mặt. Phần upload ảnh, telemetry, chốt hoặc duyệt dữ liệu đầu vào, xử lý ảnh, YOLO, GPS cây và duyệt kết quả vẫn làm trên web.

Trạng thái: `[ ]` chưa làm · `[~]` đang làm · `[x]` xong (đã tự test).

## Thay đổi so với bản 26/11

- Từ 26/11 cả nhóm chuyển sang **V3**: chỉ dùng route V3, không chạy song song luồng cũ, dữ liệu cũ sẽ bị xóa (xem `AgriDrone-FE/docs/v3-migration-plan-2026-11-26.md`). Các route bay cũ (`missions/prepare`, `missions/{id}/start`, `complete-flight`, `fail-flight`, `cancel`, `reschedule`) không dùng cho đơn V3 nữa. Bản kế hoạch cũ dựa vào chúng nên đã bỏ.
- Web đã nối V3 cho bước chuẩn bị (`PrepareCaptureAttemptModal`), bay (`V3CaptureFlightActions`), vắng mặt (`NoShowModal`) và lịch sử lần bay (`CaptureAttemptHistory`). Mobile làm theo các màn này để hai bên dùng cùng contract.

## Contract BE dùng trên Mobile

Gốc route: `api/v3/system-manager/survey-orders/{orderId}`.

| Bước | Route | Body / ghi chú |
| --- | --- | --- |
| Lịch sử lần bay | `GET .../capture-attempts` | `[{ captureAttemptId, attemptIndex, status, version, missionId, parentAttemptId, startedAt, endedAt, history[], orderVersion? }]` |
| Drone khả dụng | `GET /api/system-manager/farms/{farmId}/drones/available?startAt&endAt&purpose=BaselineMapping` | Giống web. Mobile tự lọc theo khả năng dịch vụ: MAP cần `BASELINE_MAPPING`, COMBO cần thêm `PLANT_HEALTH`. Khung giờ lấy từ `currentAppointmentStartAt/EndAt` của đơn |
| Chuẩn bị lần bay | `POST .../capture-attempts` | `{ droneId, expectedOrderVersion, operationId, payloadFingerprint }` → `{ success, attemptId, attemptIndex, missionId, status, version }` |
| Checklist | `GET/POST /api/system-manager/farms/{farmId}/missions/{missionId}/preflight[/checklist]` | Vẫn dùng route của Mission, V3 cũng dùng (`Idempotency-Key`) |
| Trạng thái Mission | `GET /api/system-manager/farms/{farmId}/missions?pageNumber&pageSize` | Không có API lấy một Mission nên lật trang và tìm theo `id` |
| Bắt đầu bay | `POST .../capture-attempts/{attemptId}/start` | `{ missionId, expectedOrderVersion, expectedAttemptVersion, operationId, payloadFingerprint }` |
| Kết thúc bay | `POST .../capture-attempts/{attemptId}/complete-flight` | thêm `endedAt` (UTC), `flightCompletedReceipt` (1–500) |
| Báo lỗi | `POST .../capture-attempts/{attemptId}/fail-flight` | thêm `failedAt` (UTC), `failureReason`, `failureIncidentEvidence` (1–500) |
| Vắng mặt | `POST .../capture-appointments/no-show` | `{ appointmentId, expectedOrderVersion, expectedAppointmentVersion, occurredAt (UTC), reason, evidenceReference, operationId, payloadFingerprint }` |

- **Khóa chống trùng** của coordinator: gửi lại cùng nội dung thì giữ `operationId` và `payloadFingerprint`, đổi nội dung thì tạo khóa mới. Fingerprint là SHA-256 hex của JSON gửi đi (giống `v3OperationFor` của web).
- **Mã lỗi**: coordinator trả 409 với mã chữ hoa đặt ở `title` (ví dụ `CAPTURE_VERSION_CONFLICT`), không có `errorCode`. Client Mobile cần đọc thêm trường này.
- **Điều kiện chuẩn bị**: đơn `READY_FOR_CAPTURE`, dịch vụ MAP hoặc COMBO, lịch `CAPTURE` đang `CONFIRMED` và chưa hết giờ, chưa có lần bay nào.
- **Điều kiện bắt đầu bay**: đơn `READY_FOR_CAPTURE`, lần bay `PLANNED` hoặc `PREFLIGHT_READY`, Mission `SCHEDULED` và checklist có kết quả phù hợp.
- **Điều kiện kết thúc hoặc báo lỗi**: đơn `CAPTURING`, lần bay `IN_FLIGHT`.
- **Điều kiện báo vắng mặt**: đơn `READY_FOR_CAPTURE`, lịch `CONFIRMED`, lịch không phải `DISEASE_CAPTURE`, chưa có lần bay bệnh.

## Ngoài phạm vi

- Upload, telemetry, chốt/mở lại/duyệt dữ liệu đầu vào, xử lý ảnh, YOLO, GPS cây: làm trên web.
- Lịch bay bệnh riêng của COMBO (`disease-capture-attempts`): cần bản đồ đã duyệt nội bộ trên web trước.
- Bay lại (`quality-reflights`): có thể thêm sau M5.

## Các task

- [x] **M0 – Nền tảng V3** (28/11: typecheck ✓, `npm test` 73/73 ✓, gồm 9 test mới ở `tests/v3-flight.test.mjs`; chưa có màn hình nên chưa chạy với BE thật)
  `src/surveys/v3Types.ts`, `v3Workflow.ts`, `v3Api.ts`, `src/surveys/sha256.ts`:
  - nhãn trạng thái đơn và lần bay V3
  - `v3ServiceKind`, `droneSupportsService`, `activeCaptureAttempt`
  - `capturePreparationWindow`, `canRecordCaptureNoShow`
  - `v3OperationFor`, dùng SHA-256 viết thuần TS vì Hermes không có `crypto.subtle`
  - bản dịch mã lỗi V3 và preflight

  Client đọc mã lỗi từ `title`. `AssignedOrder` có thêm `surveyServiceCode`, `currentAppointmentPurpose`, `currentAppointmentStartAt/EndAt`.

  Test: SHA-256 so với `node:crypto`, giữ khóa chống trùng, các hàm điều kiện, route, body và mã lỗi.
- [ ] **M1 – Màn đơn V3 của Manager** (`ManagerOrder.tsx`)
  Hiện nhãn và hướng dẫn theo trạng thái V3, kèm danh sách lần bay (trạng thái, giờ, "Đang hoạt động"). Nút **Chuẩn bị lần bay** mở màn chọn drone, sau khi thành công thì chuyển sang màn lần bay. Với đơn V3, ẩn các nút của luồng cũ (đề xuất lịch kiểu cũ, xác nhận số trụ, bốn góc).
- [ ] **M2 – Màn lần bay** `app/manager/orders/[orderId]/attempts/[attemptId].tsx`
  Hiện lần bay, Mission (mã, drone, giờ), thanh tiến trình Checklist → Bay → Kết thúc, và lịch sử thao tác. Kéo xuống để tải lại.
- [ ] **M3 – Checklist trước bay**
  Mỗi điều kiện là một ô tick, thêm ghi chú và "Phù hợp để bay", gửi `deviceCompletedAt`. Chặn bấm liên tiếp. Checklist cũ thì tải lại.
- [ ] **M4 – Bắt đầu, kết thúc bay và báo lỗi**
  Hộp xác nhận, biên nhận hoặc lý do và bằng chứng, thời điểm ghi nhận được giữ cố định khi gửi lại. Lỗi 409 thì tải lại. Sau khi kết thúc bay, báo "Tải dữ liệu trên web".
- [ ] **M5 – Báo vắng mặt** trên màn đơn: giờ xảy ra (UTC+7, đổi sang UTC khi gửi), lý do, bằng chứng, hiện kết quả `FreeReschedule` hoặc `AdminReviewRequired`.
- [ ] **M6 – Kiểm thử tổng**: typecheck, test, export. Dùng mock để chạy hai chuỗi: chuẩn bị → checklist → bắt đầu → kết thúc, và chuẩn bị → bắt đầu → báo lỗi. Thử thêm sai role, 409 và mất mạng, kiểm tra ở chiều rộng 390 px.

## Rủi ro đã thấy

- **Luồng đơn còn lại trên Mobile vẫn là luồng cũ.** Manager đề xuất lịch qua `/appointments` và xác nhận số trụ. Owner xác nhận lịch qua `/appointments`, trả tiền qua `/payments`. Đơn V3 không đi được qua các màn này, nên với đơn V3 Mobile phải dựa vào web để lên lịch và trả cọc tới khi có một đợt chuyển Mobile sang V3 riêng. Kế hoạch này không gồm việc đó.
- Kiểm tay với BE thật cần đơn V3 mới tạo ở `READY_FOR_CAPTURE` (lịch đã xác nhận, đã trả cọc) và checklist trước bay đã được System Admin tạo.
