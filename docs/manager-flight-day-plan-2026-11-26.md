# Kế hoạch: Manager "Ngày bay" trên Mobile (V3)

Lập ngày 26/11/2026. Viết lại ngày 28/11/2026 sau khi rà soát BE `cf78afa` và FE `2f7d08a`. Đối chiếu lại ngày 29/11/2026 với Mobile `main` (`f0edf9e`, đề xuất lịch V3 của Khoa), và ngày 01/12/2026 với BE `5d1f205`, FE `cb20f04`.

Mục tiêu: System Manager đứng ngoài nông trại dùng điện thoại để chuẩn bị lần bay, làm checklist trước bay, bắt đầu bay, kết thúc bay hoặc báo bay lỗi. Việc này áp dụng cho cả chuyến bay bản đồ và chuyến bay bệnh của COMBO. Phần upload ảnh, telemetry, chốt hoặc duyệt dữ liệu đầu vào, xử lý ảnh, YOLO, GPS cây và duyệt kết quả vẫn làm trên web.

Trạng thái: `[ ]` chưa làm · `[~]` đang làm · `[x]` xong (đã tự test).

## Thay đổi so với các bản trước

- **26/11 → 28/11:** cả nhóm chuyển sang V3. Chỉ dùng route V3, không chạy song song luồng cũ, dữ liệu cũ sẽ bị xóa (xem `AgriDrone-FE/docs/v3-migration-plan-2026-11-26.md`). Các route bay cũ (`missions/prepare`, `missions/{id}/start`, `complete-flight`, `fail-flight`, `cancel`, `reschedule`) không dùng cho đơn V3 nữa.
- **29/11:**
  - Danh sách drone đổi sang API V3 theo đơn. BE tự lấy khung giờ lịch đã xác nhận, kiểm tra cọc và lọc drone theo dịch vụ, nên Mobile không tự lọc nữa. Từ 30/11 web cũng dùng API này (FE `a7ca040`).
  - Thêm chuyến bay bệnh của COMBO vào phạm vi bay.
  - Nhãn trạng thái đơn, `isCaptureOrder` và `validVersion` dùng bản có sẵn trên `main` (`orderWorkflow.ts`), bỏ bản trùng trong `v3Workflow.ts`.
  - Main đã ẩn các nút luồng cũ cho đơn V3 và đã có nút đề xuất lịch V3, nên M1 không làm lại hai phần này.
- **01/12:**
  - Bỏ M5 (báo khách vắng mặt) khỏi app.
  - BE có `GET api/system-manager/farms/{farmId}/missions/{missionId}` (lấy một Mission). Thêm task M7 để đổi `findMission` sang API này.
  - BE cho cả đơn COMBO tiếp nối có chuyến bay bệnh, không chỉ COMBO lần đầu (BE `7b1d325`, FE `533a7e4`). Chuyến bay bệnh vẫn luôn có `mappingSourceAttemptId` (`CaptureAttempt.CreateDiseaseCapture`), nên code Mobile không cần đổi.

## Contract BE dùng trên Mobile

Gốc route: `api/v3/system-manager/survey-orders/{orderId}`. Đã đối chiếu với `V3CaptureAppointmentRequests.cs` ở BE `cf78afa`.

| Bước | Route | Body / ghi chú |
| --- | --- | --- |
| Lịch sử lần bay | `GET .../capture-attempts` | `[{ captureAttemptId, attemptIndex, status, version, missionId, parentAttemptId, mappingSourceAttemptId?, startedAt, endedAt, history[], orderVersion? }]` |
| Drone khả dụng | `GET .../drones/available` (không truyền tham số) | Khi đơn `READY_FOR_CAPTURE`, BE tự lấy khung giờ của lịch `CAPTURE` hoặc `DISEASE_CAPTURE` đã xác nhận, kiểm tra cọc đã đủ và chỉ trả drone đủ khả năng của dịch vụ. Trả `{ surveyOrderId, farmId, purpose: 'Capture', startAt, endAt, drones[] }`; 404 khi đơn chưa đủ điều kiện |
| Chuẩn bị lần bay | `POST .../capture-attempts` | `{ droneId, expectedOrderVersion, operationId, payloadFingerprint, reason? (≤500) }` → `{ success, attemptId, attemptIndex, missionId, status, version }` |
| Checklist | `GET/POST /api/system-manager/farms/{farmId}/missions/{missionId}/preflight[/checklist]` | Route của Mission, V3 cũng dùng (`Idempotency-Key`) |
| Trạng thái Mission | `GET /api/system-manager/farms/{farmId}/missions/{missionId}` | Có từ 01/12 (BE `SystemManagerMissionsController.GetMissionDetails`). Mobile hiện vẫn lật trang `GET .../missions?pageNumber&pageSize` và tìm theo `id` (`findMission`); đổi sang API mới ở M7. Có `preflightSuitableForFlight` |
| Bắt đầu bay | `POST .../capture-attempts/{attemptId}/start` | `{ missionId, expectedOrderVersion, expectedAttemptVersion, operationId, payloadFingerprint }` |
| Kết thúc bay | `POST .../capture-attempts/{attemptId}/complete-flight` | thêm `endedAt` (UTC), `flightCompletedReceipt` (1–500) |
| Báo lỗi | `POST .../capture-attempts/{attemptId}/fail-flight` | thêm `failedAt` (UTC), `failureReason`, `failureIncidentEvidence` (1–500) |

- **Khóa chống trùng** của coordinator: gửi lại cùng nội dung thì giữ `operationId` và `payloadFingerprint`, đổi nội dung thì tạo khóa mới. Fingerprint là SHA-256 hex của JSON gửi đi (giống `v3OperationFor` của web).
- **Mã lỗi**: coordinator trả 409 với mã chữ hoa đặt ở `title` (ví dụ `CAPTURE_VERSION_CONFLICT`), không có `errorCode`. Client Mobile đọc thêm trường này.
- **Điều kiện chuẩn bị lần bay bản đồ**: đơn `READY_FOR_CAPTURE`, dịch vụ MAP hoặc COMBO, lịch `CAPTURE` đang `CONFIRMED` và chưa hết giờ, chưa có lần bay nào.
- **Chuyến bay bệnh của COMBO** (cả đơn lần đầu và đơn tiếp nối): chuyến bản đồ phải được xử lý và duyệt nội bộ bản đồ trên web. Sau đó web lên lịch chuyến bệnh (`disease-capture-attempts`). BE tạo sẵn lần bay `PLANNED` có `mappingSourceAttemptId` và Mission, rồi đưa đơn về `READY_FOR_CAPTURE` với lịch `DISEASE_CAPTURE`. Mobile không chuẩn bị chuyến này mà mở lần bay có sẵn để làm checklist và bay như chuyến bản đồ.
- **Điều kiện bắt đầu bay**: đơn `READY_FOR_CAPTURE`, lần bay `PLANNED` hoặc `PREFLIGHT_READY`, Mission `SCHEDULED` và checklist có kết quả phù hợp.
- **Điều kiện kết thúc hoặc báo lỗi**: đơn `CAPTURING`, lần bay `IN_FLIGHT`.

## Ngoài phạm vi

- Upload, telemetry, chốt/mở lại/duyệt dữ liệu đầu vào, xử lý ảnh, YOLO, GPS cây: làm trên web.
- Lên lịch và dời lịch chuyến bay bệnh (`disease-capture-attempts`): làm trên web vì cần bản đồ đã duyệt nội bộ trước.
- Bay lại (`quality-reflights`): có thể thêm sau.
- Báo khách vắng mặt (`capture-appointments/no-show`): bỏ khỏi app theo yêu cầu ngày 01/12/2026. Đã gỡ API, điều kiện, bản dịch lỗi và test liên quan khỏi Mobile.

## Các task

- [x] **M0 – Nền tảng V3** (28/11; sửa 29/11 theo lần đối chiếu: typecheck ✓, `npm test` 76/76 ✓; chưa có màn hình nên chưa chạy với BE thật)
  `src/surveys/v3Types.ts`, `v3Workflow.ts`, `v3Api.ts`, `src/surveys/sha256.ts`:
  - nhãn trạng thái lần bay, thao tác và Mission; hướng dẫn theo trạng thái đơn V3
  - `v3ServiceKind`, `activeCaptureAttempt`, `isDiseaseCaptureAttempt`, `captureAttemptKindLabel`
  - `capturePreparationWindow`, `canStartCaptureFlight`, `canEndCaptureFlight`
  - `v3OperationFor`, dùng SHA-256 viết thuần TS vì Hermes không có `crypto.subtle`
  - `getCaptureDrones` (API V3), bản dịch mã lỗi V3 và preflight

  Client đọc mã lỗi từ `title`. `AssignedOrder` có thêm `currentAppointmentStartAt/EndAt`. `validVersion` (giới hạn uint của BE) được export từ `orderWorkflow.ts` và dùng chung.

  Test (`tests/v3-flight.test.mjs`): SHA-256 so với `node:crypto`, giữ khóa chống trùng, các hàm điều kiện (gồm chuyến bay bệnh), route, body và mã lỗi.
- [x] **M1 – Phần lần bay trên màn đơn V3** (29/11: typecheck ✓, `npm test` 76/76 ✓, tự test trên Expo web 390 px với API giả lập; chưa chạy với BE thật)
  `src/surveys/CaptureFlights.tsx` (mới), `ManagerOrder.tsx` (nhánh `isCaptureOrder`), route `app/manager/orders/[orderId]/attempts/[attemptId].tsx`.
  - Hướng dẫn theo trạng thái V3. Khi đơn `READY_FOR_CAPTURE` đã có lần bay đang hoạt động thì đổi thành "… đã được chuẩn bị, mở lần bay để làm checklist".
  - Khung giờ lịch đã xác nhận, ghi rõ là lịch bay hay lịch bay bệnh.
  - Danh sách lần bay (mới nhất trên cùng): loại chuyến, trạng thái, giờ bay hoặc "Đang hoạt động", "Bay lại từ lần trước". Chạm vào để mở màn lần bay.
  - Nút **Tiếp tục chuyến bay bản đồ/bệnh** cho lần bay đang hoạt động, dùng được cả cho chuyến bay bệnh đã lên lịch trên web.
  - Nút **Chuẩn bị lần bay** khi `capturePreparationWindow` khác null:
    - Sheet chọn drone lấy từ `getCaptureDrones` (hiện khung giờ BE trả, chọn một drone, nút gửi bị khóa tới khi chọn). Khóa chống trùng V3.
    - Lỗi drone không còn phù hợp thì bỏ chọn và tải lại danh sách. Lỗi 409 khác thì khóa gửi, nút "Đóng và tải lại" tải lại đơn và lần bay. 404 drone được giải thích là đơn chưa đủ điều kiện.
    - Thành công thì chuyển sang màn lần bay.
  - Báo khi lịch đã hết giờ hoặc thiếu khung giờ.
  - Màn lần bay hiện tạm: số lần bay, loại chuyến, trạng thái, giờ bay, lịch sử thao tác. M2 bổ sung Mission, tiến trình và các thao tác bay.

  Đã tự test (mock `fetch` trên Expo web):
  - Chuẩn bị lần bay MAP: gửi đúng 1 POST (`droneId`, `expectedOrderVersion` 7, `operationId`, fingerprint 64 ký tự) và chuyển sang màn lần bay. Quay lại thì mất nút chuẩn bị, có "Tiếp tục chuyến bay bản đồ".
  - COMBO có chuyến bản đồ `PROCESSING` và chuyến bệnh `PLANNED`: hiện đúng hai thẻ, lịch bay bệnh và "Tiếp tục chuyến bay bệnh".
  - 409 `CAPTURE_VERSION_CONFLICT`: hiện thông báo tiếng Việt, khóa nút gửi. "Đóng và tải lại" đóng sheet và gọi lại API đơn và lần bay.

  Còn lại: pull-to-refresh trên máy thật, chưa thử (web không kéo được). App giữ cache 30 giây (`staleTime` mặc định), nên muốn thấy dữ liệu mới ngay thì kéo xuống để tải lại.
- [x] **M2 – Màn lần bay** `app/manager/orders/[orderId]/attempts/[attemptId].tsx` (29/11: typecheck ✓, `npm test` 77/77 ✓, tự test trên Expo web 390 px với API giả lập; chưa chạy với BE thật)
  `src/surveys/CaptureAttemptScreen.tsx`. Logic tiến trình `flightSteps` và `attemptFollowUp` nằm trong `v3Workflow.ts`, có test.
  - Đầu màn có tên nông trại, "Lần bay N", loại chuyến và trạng thái lần bay.
  - Thông báo bước kế tiếp: "Tải dữ liệu bay trên web", "Dữ liệu đang được xử lý", "Chuyến bay lỗi / Cần bay lại", "Lần bay đã hủy", "Checklist ghi nhận không phù hợp để bay".
  - Tiến trình Checklist → Bắt đầu bay → Kết thúc chuyến bay: đã xong, bước hiện tại, chưa tới, hoặc có vấn đề (checklist không phù hợp, đã báo bay lỗi). Trạng thái lấy từ lần bay; checklist lấy từ `preflightConfirmedAt` và `preflightSuitableForFlight` của Mission.
  - Nhiệm vụ bay: drone (tên · mã, qua `GET /api/system-manager/farms/{farmId}/drones/{droneId}`), lịch bay, trạng thái Mission, thời gian bay thực tế.
  - Lịch sử thao tác (mới nhất trên cùng). Kéo xuống để tải lại đơn, lần bay và Mission.
  - Lỗi: lần bay không thuộc đơn, đơn không còn được giao, không tìm thấy Mission trong danh sách của farm, lần bay chưa có Mission.
  - Sửa nhãn trạng thái Mission ở M0 cho khớp enum BE (`IN_FLIGHT`, `FLIGHT_FAILED`; trước đó ghi sai `IN_PROGRESS`, `FAILED`).

  Đã tự test 6 trạng thái: `PLANNED` chưa checklist, `PREFLIGHT_READY` phù hợp, `IN_FLIGHT`, `FLIGHT_FAILED`, `AWAITING_UPLOAD`, checklist không phù hợp. Mission nằm ở trang 2 vẫn tìm được. Đã thử thêm hai trường hợp lỗi: lần bay sai và Mission không có. Không có lỗi console, không tràn ngang ở 390 px.

  **Câu hỏi mở:** BE không cho nộp lại checklist cùng phiên bản (`MissionPreflight.AlreadyCompleted`), kể cả khi kết quả là "không phù hợp". Nếu Manager đánh "không phù hợp" (ví dụ vì thời tiết), lần bay bị kẹt. Không có API nào để làm lại checklist. Hiện màn hình chỉ báo "Liên hệ quản trị hệ thống". Cần hỏi nhóm BE cách xử lý. M3 sẽ cảnh báo rõ trước khi gửi "không phù hợp".
- [x] **M3 – Checklist trước bay** (29/11: typecheck ✓, `npm test` 78/78 ✓, tự test trên Expo web 390 px với API giả lập; chưa chạy với BE thật)
  `src/surveys/PreflightChecklist.tsx`, gắn vào màn lần bay khi `canCompletePreflight`: lần bay `PLANNED`/`PREFLIGHT_READY`, Mission `SCHEDULED` và chưa có checklist. Body tạo bằng `preflightPayload` (`v3Workflow.ts`, có test).
  - Mỗi điều kiện chọn **Đạt** hoặc **Không đạt**, điều kiện không bắt buộc có ghi chú. Phải trả lời đủ mới gửi được. Chỉ gửi các key có trong checklist.
  - "Phù hợp để bay" chỉ chọn được khi mọi điều kiện đều đạt (giống BE `SuitableAnswersRequired`). Chọn "Không đạt" thì tự bỏ chọn.
  - Ghi chú tối đa 2000 ký tự.
  - Gửi "không phù hợp" cần bấm hai lần. Lần đầu hiện cảnh báo rằng không làm lại được checklist cho lần bay này; nút đổi thành "Xác nhận không phù hợp để bay" và có nút "Quay lại kiểm tra".
  - `Idempotency-Key` là UUID, giữ nguyên cùng `deviceCompletedAt` (UTC) khi gửi lại cùng nội dung; đổi nội dung thì tạo khóa và thời điểm mới. Khóa form khi đang gửi và sau khi thành công.
  - Thành công thì tải lại đơn, lần bay và Mission: form ẩn đi, tiến trình chuyển sang "Bắt đầu bay".
  - `MissionPreflight.StaleChecklistDefinition`: tải lại checklist, xóa câu trả lời cũ và báo "Checklist vừa được thay đổi". Thêm bản dịch `MissionPreflight.InvalidAnswers`, `Mission.VersionConflict`, `Mission.ConcurrentUpdate`.
  - Sửa trạng thái chọn cho trình đọc màn hình. `accessibilityState` không được React Native Web chuyển thành `aria-checked`, nên đổi sang `aria-checked`/`aria-disabled`. Sửa cả danh sách drone của M1.

  Đã tự test 3 kịch bản:
  - Phù hợp: gửi 1 request, key UUID, body đúng (`expectedMissionVersion` 4, `checklistVersion` 3, đủ 3 câu trả lời, ghi chú, `deviceCompletedAt` UTC). Màn hình chuyển sang "Bắt đầu bay · Bước hiện tại".
  - Không phù hợp: lần bấm đầu không gửi gì. Lần xác nhận gửi 1 request `suitableForFlight: false`, sau đó hiện cảnh báo khóa.
  - Checklist đổi phiên bản: hiện thông báo, form chuyển sang phiên bản 4 và mọi câu trả lời bị xóa.
- [x] **M4 – Bắt đầu, kết thúc bay và báo lỗi** (29/11: typecheck ✓, `npm test` 79/79 ✓, tự test trên Expo web 390 px với API giả lập; chưa chạy với BE thật)
  `src/surveys/FlightActions.tsx` trên màn lần bay. Body tạo bằng `startFlightBody`, `completeFlightBody`, `failFlightBody`; khung giờ kiểm bằng `captureWindowState` (`v3Workflow.ts`, có test).
  - **Bắt đầu bay**: chỉ hiện khi đơn `READY_FOR_CAPTURE`, lần bay `PLANNED`/`PREFLIGHT_READY`, Mission `SCHEDULED` và checklist phù hợp. Ngoài khung giờ hẹn thì khóa nút: trước giờ báo "Chưa tới giờ bay, bắt đầu được từ …", hết giờ báo "Đã hết khung giờ hẹn".
  - **Kết thúc chuyến bay** (cần biên nhận) và **Báo lỗi chuyến bay** (cần lý do và bằng chứng, mỗi trường 1–500 ký tự): chỉ hiện khi đơn `CAPTURING` và lần bay `IN_FLIGHT`.
  - Mỗi thao tác mở sheet xác nhận. Body dùng phiên bản đơn và lần bay đang hiển thị. Nếu `orderVersion` trong lần bay khác với danh sách đơn thì từ chối và yêu cầu tải lại.
  - Khóa chống trùng V3. `endedAt`/`failedAt` (UTC) giữ nguyên khi gửi lại cùng nội dung. Khi BE báo `FUTURE_FLIGHT_EVIDENCE` (đồng hồ điện thoại nhanh hơn máy chủ), lần gửi sau lấy thời điểm mới và khóa mới. Lỗi 409 khác thì khóa gửi, nút "Đóng và tải lại".
  - Thành công thì tải lại đơn, lần bay và Mission. Tiến trình và thông báo bước kế tiếp tự cập nhật ("Tải dữ liệu bay trên web", "Chuyến bay lỗi").

  Đã tự test 4 kịch bản:
  - Bắt đầu → kết thúc: 2 request, phiên bản 10/3 rồi 11/4, có biên nhận. Màn chuyển "Chờ tải dữ liệu" và hiện "Tải dữ liệu bay trên web".
  - Bắt đầu → báo lỗi: thiếu bằng chứng thì không gửi. Đủ thì gửi 1 request, màn chuyển "Bay lỗi".
  - Chưa tới giờ: hiện thông báo, bấm nút không mở sheet và không gửi gì.
  - `FUTURE_FLIGHT_EVIDENCE`: hiện lỗi tiếng Việt. Gửi lại thì có thời điểm và `operationId` mới, rồi thành công.

  Chưa thử trên trình duyệt: 409 `CAPTURE_VERSION_CONFLICT` trong sheet bay. Logic giống sheet chuẩn bị lần bay ở M1, đã thử ở đó.
- ~~M5 – Báo vắng mặt~~: đã bỏ khỏi phạm vi (01/12/2026).
- [ ] **M6 – Kiểm thử tổng**: typecheck, test, export. Dùng mock để chạy ba chuỗi:
  - chuẩn bị → checklist → bắt đầu → kết thúc
  - chuẩn bị → bắt đầu → báo lỗi
  - chuyến bay bệnh có sẵn → checklist → bắt đầu → kết thúc

  Thử thêm sai role, 409, 404 drone và mất mạng, kiểm tra ở chiều rộng 390 px.

- [ ] **M7 – Lấy một Mission bằng API mới**: đổi `findMission` (`src/surveys/v3Api.ts`) từ lật trang danh sách sang `GET api/system-manager/farms/{farmId}/missions/{missionId}`. Kiểm tra lại dạng response (`MissionResponse`) có đủ `status`, `version`, `droneId`, `scheduledAt/EndAt`, `preflightConfirmedAt`, `preflightSuitableForFlight` trước khi đổi; cập nhật test route.

## Rủi ro đã thấy

- ~~Phía Owner trên Mobile vẫn là luồng cũ.~~ Đã xử lý: Owner đã chuyển sang V3 cho xác nhận và xin đổi lịch, trả cọc, hóa đơn và trả phần còn lại (O0–O3 trong `docs/owner-v3-plan-2026-11-29.md`). Hủy đơn và gửi yêu cầu khảo sát V3 còn ở O4, O5.
- Kiểm tay với BE thật cần đơn V3 mới tạo ở `READY_FOR_CAPTURE` (lịch đã xác nhận, đã trả cọc) và checklist trước bay đã được System Admin tạo. Chuyến bay bệnh còn cần đơn COMBO (lần đầu hoặc tiếp nối) đã qua bước duyệt nội bộ bản đồ trên web.
