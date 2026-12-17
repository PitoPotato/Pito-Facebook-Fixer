# Kết quả kiểm thử 0.7.1 — giữ con trỏ nhập, lưu tin khi bộ nhớ đầy

Ngày: 17/12/2026. Dữ liệu giả lập, profile Chrome riêng, HTTP bị chặn. **Chưa thử trên Facebook thật** (cần tài khoản khác nhắn tới để bật popup thật).

- `npm test`: **119/119 đạt** (mới: `quota.test.js` 4 ca giả lập ổ đầy bằng lỗi `QuotaExceededError` của Chrome — tin thu hồi không bị xoá, thu hồi trong cùng lô vẫn khôi phục, ảnh bị bỏ trước chữ, lô không vừa thì không ghi dở, cảnh báo tự tắt sau 15 phút; `media.test.js` thêm ca video/ảnh lớn không đẩy tin cũ ra). `npm run build`: đạt.
- `test:focus` (mới) **5/5**: trang giả lập popup chat cướp con trỏ bằng focus ô nhắn, focus khung cửa sổ, focus nút tiêu đề, đặt vùng chọn, `blur()`; trình soạn thảo dựng lại chữ mỗi phím. Con trỏ giữ đúng vị trí giữa câu. Giữ khi mới bấm chưa gõ và qua 5 phút nghỉ; ô bình luận, ô tìm kiếm (textarea) giữ cả vị trí con trỏ; bấm sang chat khác thì chat đó được giữ; Tab, bấm nút khác, tắt công tắc thì thả. Với bản 0.7.0 bài này thất bại ngay ca “focus khung cửa sổ”.
- Đạt: `browser` 18, `labels` 9, `settings-browser` 4, `storage-browser`, `recall-browser`, `media-browser` 4, `bridge-browser`, `features-browser` 6.
- Không đổi bộ theo dõi DOM của tính năng lưu tin; `perf-browser` không chạy hết trong giới hạn thời gian của môi trường này.

# Kết quả kiểm thử 0.7.0 — chat chưa tải, sao lưu nhãn, hiệu năng

Ngày: 17/12/2026. Dữ liệu giả lập, profile Chrome riêng, HTTP bị chặn. **Chưa thử trên Facebook thật.**

- `npm test`: **114/114 đạt** (thêm: gộp nhãn từ bản sao lưu, nhớ tên chat, nhãn trong khung cuối của `.pffbak` và bản sao lưu không có nhãn). `npm run build`: đạt.
- `test:labels` **9/9**, gồm ca mới: thư mục đếm và liệt kê chat chưa tải theo tên, bấm để mở; bộ lọc nhãn liệt kê chat chưa tải; hàng danh sách chat không bị đọc như tin nhắn (bộ đếm `missingMessageId` trên fixture: 9 ở 0.6.0, 1 ở 0.7.0 — đúng một hàng tin thật không có mã).
- Đạt: `browser` 18, `adapter-browser` 4, `bridge-browser`, `recall-browser`, `media-browser` 4, `viewer-browser` 4, `features-browser` 6, `storage-browser`, `settings-browser` 4, `i18n-browser`.
- `popup-action` không chạy được trong môi trường này (cần màn hình thật); bản 0.6.0 cũng vậy.

**Hiệu năng** (`npm run test:labels-perf`, 3 giây trang thay đổi liên tục, trung vị): trang tin nhắn có 80 chat, 3 nhãn, 1 thư mục đang mở, bảng tin cùng thay đổi. Thời gian script extension thêm vào (so với không cài): 0.6.0 là 114–147 ms, 0.7.0 là 62–78 ms (hai lượt đo). Profile CPU: các hàm của phần nhãn giảm từ khoảng 20 ms xuống khoảng 7 ms mỗi 3 giây; phần còn lại chủ yếu là bộ theo dõi DOM của tính năng lưu tin (`handle`, khoảng 25 ms). Trên bảng tin không mở chat: không khác biệt đáng kể. Tổng thời gian luồng chính dao động quá lớn giữa các lượt để kết luận.

# Kết quả kiểm thử 0.4.2 — có bản gốc nhưng không hiện nội dung thu hồi

Ngày: 15/11/2026. Source build: `0.4.2-archive-v1`.

**Khoanh vùng.** Ảnh người dùng có câu “Bạn đã xóa một tin nhắn” và tooltip thời gian. Chỉ từ ảnh không thể kết luận extension đã bắt được nội dung gốc; tooltip có thể thuộc Facebook. Rà mã tìm thấy lỗi xác định ở `describeRow` trong `src/adapter.js`: chữ lấy từ nhãn `aria-label` được coi là nội dung có nguồn xác định, nên câu thông báo thu hồi trong nhãn ngăn nhánh `removed` chạy.

**Tái hiện trước sửa.** Chạy `tests/recall-browser.mjs` với build 0.4.1, extension và IndexedDB thật, HTTP thay bằng fixture, profile riêng; tắt bridge để khoanh riêng nguồn DOM. Với mỗi ca, bài thử đợi đọc được đúng nội dung gốc từ kho rồi mới chuyển DOM thành thông báo thu hồi. Cả 6 ca thất bại: 3 câu EN/VI × giữ nguyên mã/đổi mã qua thay node trực tiếp. Không ca nào có `removedAt` hoặc nội dung khôi phục; `tombstonesObserved=0`. Khi giữ mã, bản hiện tại trong kho bị đổi thành câu báo xóa; khi đổi mã, bản gốc còn nguyên nhưng không được ghép với ô thu hồi. Báo cáo: `test-results/recall-browser/before-fix.json`.

**Sửa.** Chỉ model tin nhắn hoặc trường nội dung xác định được ưu tiên hơn mẫu câu thu hồi; nhãn mô tả giao diện vẫn dùng chọn phần nội dung và xác định danh tính, nhưng không còn là bằng chứng đây là tin thường. Không sửa nguồn bridge, cơ chế ghi/đọc kho hoặc renderer. Cách theo dõi DOM giữ nguyên; đã đối chiếu phạm vi `childList`, `characterData`, `subtree` với [MDN — MutationObserver.observe](https://developer.mozilla.org/en-US/docs/Web/API/MutationObserver/observe). Đã tìm trong `modern-web-guidance` về quan sát thay đổi DOM/chữ; không có guide chuyên biệt áp dụng cho lỗi phân loại này.

**Kết quả sau sửa:**

- `npm test`: **99/99 đạt**. `npm run build`: đạt.
- `node tests/recall-browser.mjs`: **6/6 ca đạt**, trên cả hai executable Chromium có sẵn (bộ `browser` và `browser-current`). Bản gốc được giữ nguyên, có `removedAt` và hiện đúng trong bong bóng. Hai ca tin thường thực sự mang câu báo xóa vẫn được lưu như tin thường. Ca không từng bắt được nội dung giữ thông báo gốc và được đếm `visible.unmatched=1`; sáu ca có bản lưu là `visible.restored=6`, `visible.waitingForDom=0`.
- `node tests/bridge-browser.mjs`: đạt, gồm nhãn chứa câu thu hồi cho chat mã hóa (bản lưu tới trước/sau DOM) và chat nhóm. Nguồn dữ liệu vẫn ghi được tin chưa hiển thị, cứu lịch sử, ghép nhiều thu hồi và giữ nguyên hợp đồng gọi của Messenger.
- `node tests/browser.mjs`: đạt toàn bộ, gồm ghi/lưu/hiện lại, reload, alias E2EE, chống gắn nhầm hàng tái sử dụng, tin có HTML, bật/tắt và tín hiệu đã đọc.
- `node tests/adapter-browser.mjs`: đạt; thay đổi chữ/ảnh, cuộn, popup mở muộn, React tái sử dụng node, vượt giới hạn vùng theo dõi và sửa lại bong bóng bị Facebook ghi đè.
- `node tests/bulk.mjs`: đạt; 384 tin ban đầu, 192 thu hồi đồng thời, thu hồi nhiều đợt, DOM tới muộn, alias qua reload, không đoán trường hợp mơ hồ.
- `node tests/media-browser.mjs` và `node tests/viewer-browser.mjs`: đạt; ảnh/voice giữ đúng byte qua thu hồi/reload, ảnh hiện tại chỗ dù worker bận hoặc DOM bị vẽ lại, trình xem/phóng to/chuyển ảnh và dọn tài nguyên hoạt động.
- `git diff --check`: đạt. Không chạy lại toàn bộ `npm run verify`; ca mới đã được thêm vào lệnh đó cho các lượt kiểm toàn bộ sau.

Báo cáo sau sửa và ảnh: `test-results/recall-browser/report.json`, `restored.png`. Tất cả lượt thử dùng dữ liệu giả lập, profile riêng, không mở Chrome cá nhân hoặc gửi tin nhắn thật.

**Giới hạn.** Đây là lỗi có bằng chứng trước/sau trong pipeline của extension, chưa phải xác nhận nguyên nhân duy nhất trên cuộc trò chuyện thật trong ảnh. Bản 0.4.2 cần Reload extension và tải lại tab Facebook/Messenger. Không thay dữ liệu lịch sử đã bị 0.4.1 nhận nhầm: nội dung gốc có thể còn trong lịch sử sửa, nhưng bản sửa không tự chọn lại bản cũ hoặc đoán ghép mã tin đã mất liên kết. Tin chưa từng được lưu vẫn không thể khôi phục chỉ từ thông báo thu hồi.

---

# Kết quả kiểm thử 0.4.1 — điều tra dấu chưa đọc

Ngày: 14/11/2026. Source build: `0.4.1-archive-v1`.

**Phát hiện.** `installReloadGuard` chặn mọi listener `visibilitychange`/`webkitvisibilitychange` của document/window và `focus`/`blur` của window khi `antiReload=true` trên trang bảng tin; đồng thời giả lập document luôn hiển thị. Chat nổi và danh sách Messenger nằm trong chính trang đó. Bộ lọc request đã đọc đã bị bỏ từ trước: fetch/XHR và WebSocket vẫn thông qua; không có cơ chế sửa thiết lập read-receipt cấp tài khoản.

**Tái hiện trước sửa.** Dùng extension thật, profile Chromium mới, HTTP bị thay bằng dữ liệu giả lập. Callback focus của mô hình chat nổi đánh dấu tin đã đọc khi trang hiển thị. Với mã 0.4.0, assertion mới trong `tests/browser.mjs` thất bại: `visibility: 0`, `reads: 0`, `unread: true`; kỳ vọng `visibility: 1`, `reads: 1`, `unread: false`. Đây là bằng chứng chặn callback của extension, không phải bản sao logic nội bộ Facebook.

**Sửa.** Giữ nguyên API hiển thị và listener của trang, chỉ quan sát sự kiện và hủy điều hướng tự động phù hợp. Đối chiếu [HTML Living Standard — Page visibility](https://html.spec.whatwg.org/multipage/interaction.html#page-visibility): trạng thái và sự kiện hiển thị thuộc vòng đời chung của trang, không phải tín hiệu dành riêng cho reload. Không áp dụng guide rendering từ `modern-web-guidance` vì không liên quan đến lỗi listener.

**Kết quả tự động sau sửa:**

- `npm run check`: đạt 99/99 unit test, build và toàn bộ `tests/browser.mjs` với Chromium mặc định của bộ test.
- `tests/browser.mjs` với executable `test-results/browser-current/chrome-win64/chrome.exe`: đạt. Cả hai bản Chromium đều nhận callback đọc/visibility, giữ hành vi object listener, `once`, remove/abort; request đã đọc và WebSocket vẫn thông qua. Reload tự động vẫn bị chặn và click điều hướng vẫn hoạt động.
- `npm run test:bridge`: đạt; nguồn tin mã hóa/chat nhóm, thu hồi, tham số/`this`/giá trị trả về cho Messenger vẫn đúng hợp đồng kiểm thử.
- Các lượt chạy dùng profile riêng và dữ liệu giả lập; không mở Chrome cá nhân hoặc đọc cuộc trò chuyện thật.

**Giới hạn kết luận.** Xác nhận extension có lỗi chặn sự kiện và đã sửa được trong mô phỏng. Chưa đối chiếu bật/tắt trên Facebook thật cho sự cố người dùng báo; chưa khẳng định đây là nguyên nhân duy nhất hay loại trừ lỗi Facebook/extension khác. Cần tải lại extension và tất cả tab Facebook/Messenger, sau đó kiểm lại tin nhận thật. Thử đối chứng bằng tắt riêng **Hạn chế tự làm mới**, hoặc tắt toàn extension, và tải lại tab giữa các lượt.

---

# Kết quả kiểm thử 0.4.0 — đọc tin từ dữ liệu của Messenger

Ngày: 11–12/11/2026. Source build: `0.4.0-archive-v1`.

**Tự động.** `npm run verify` đạt toàn bộ: 99/99 unit test và 17/17 mục build/trình duyệt (thêm `tests/bridge-browser.mjs`, dữ liệu tổng hợp, HTTP bị chặn). Bài mới kiểm: lưu trước khi vẽ, người gửi và giờ gửi, thu hồi → ô "đã thu hồi", hai tin thu hồi trong một lô, cứu tin trước khi bị xóa, sửa tin, "xóa ở phía tôi" không bị coi là thu hồi, chat nhóm qua thủ tục kho, thủ tục không đọc được bị bỏ qua, một lô đi qua hai lớp bọc chỉ tính một lần, công tắc tắt, và Messenger nhận đúng tham số/`this`/giá trị trả về.

**Facebook thật.** Profile QA riêng (tài khoản thử nghiệm "Pito Mon") chạy bản build của nhánh; tin gửi từ hai tài khoản thử nghiệm khác. Chỉ gửi tin `PFF-QA-…`.

| Ca | Kết quả |
|---|---|
| Chữ nhận khi đang ở trang chủ, chưa mở chat, rồi bị thu hồi | Đạt: nội dung, người gửi, giờ gửi, giờ thu hồi |
| Ba tin gửi liền, thu hồi sau 9–14 s, chưa mở chat | Đạt cả ba |
| Tin nhắn chờ từ người lạ, chưa mở chat | Đạt |
| 8 tin gửi dồn dập, chưa mở chat | Đạt cả 8 |
| Tin bị sửa khi chưa mở chat | Đạt, giữ bản trước khi sửa |
| Chữ và ảnh nhận khi đang mở chat, rồi bị thu hồi | Đạt, hiện lại tại chỗ |
| Self chat: thu hồi nhanh (~12 s), thu hồi thường, sửa rồi thu hồi, tải lại rồi thu hồi, trả lời rồi thu hồi | Đạt |
| Self chat: một ảnh và album hai ảnh bị thu hồi | Đạt, có người gửi và giờ gửi |
| Bản cuối kết nối cả hai đường dữ liệu trên Facebook thật | Đạt, 0 thủ tục không đọc được |
| **Chat nhóm** (không mã hóa, bản 0.4.0, 12/11): 5 tin nhận, 3 tin bị thu hồi với mọi người | Đạt: cả 5 có người gửi và giờ gửi từ nguồn dữ liệu; 3 tin thu hồi hiện lại đúng ô, 2 tin đối chứng không đổi |
| Lỗi của nguồn mới qua mọi lượt | 0 |

Hiệu năng (đo riêng bằng Node, không phải trên Facebook): dưới 1 µs cho mỗi lô sự kiện thường, khoảng 4 µs cho mỗi tin.

**Chưa đạt hoặc chưa thử**

- Chat nhóm khi **không có cửa sổ chat nào mở**: chưa tách riêng được. Ở trang chủ, Facebook tự bật cửa sổ chat nhỏ khi có tin nhóm tới, nên cách đọc giao diện cũng thấy tin. Bằng chứng nguồn dữ liệu tự bắt được là số đếm của nó tăng đúng theo từng tin và từng lần thu hồi, và bản lưu có người gửi, giờ gửi (cách đọc giao diện không có).
- Tin nhóm bị sửa: chưa bắt từ nguồn dữ liệu (`LSEditMessage` chưa được đọc).
- Ảnh trong chat chưa mở: không lưu được. Ảnh nhận không được trang tạo qua `URL.createObjectURL` trong lúc thử.
- "Xóa ở phía tôi" từ tài khoản khác: mới có test tự động.
- Offline rồi online lại, chuyển tài khoản, kho đầy, tin tự xóa lúc hết hạn (thời hạn thử là 24 giờ): chưa thử.
- RAM/CPU so với 0.2.0 trên Facebook thật: chưa đo.

**Thí nghiệm không đạt (không có mã trong bản này):** lưu khóa giải mã media thay cho tệp (khóa chỉ nằm trong kho Facebook đã mã hóa); bắt tin qua thông báo của trang (trang không phát thông báo nào, chỉ đổi tiêu đề tab).

**Lệch quy trình, ghi lại cho minh bạch.** Theo yêu cầu trực tiếp của người dùng, một tài khoản thử nghiệm ("Potatoo Pito") được điều khiển trong Chrome cá nhân của họ để gửi tin, trái với quy định "không dùng Chrome cá nhân" trong [QA.md](QA.md). Chỉ mở một tab Messenger tới đoạn chat với tài khoản thử nghiệm, không tạo mã PIN, đã đóng tab sau khi thử. Người dùng cũng đã gửi một ảnh thật trong một lượt thử; ảnh nằm trong profile QA cục bộ (`test-results`, không đưa lên git).

Sửa kèm: `tests/vault.test.js` rớt ngẫu nhiên khoảng 1/12 lần vì tìm ba chữ "PNG" trong 600 KB dữ liệu mã hóa; nay kiểm cả chữ ký PNG 8 byte.

---

# Kết quả kiểm thử 0.3.1 — ảnh thu hồi tại chỗ, phóng to và chuyển ảnh

Ngày: 11/11/2026. Source build: `0.3.1-archive-v1`. Chỉ dùng dữ liệu tổng hợp, profile mới, HTTP bị chặn. **Chưa thử trên Facebook thật.**

**Tái hiện lỗi trên mã 0.3.0.** Album 3 ảnh PNG, mỗi ảnh khoảng 1,9 MB, tin nhận từ “Pito” rồi bị thu hồi:

| Trường hợp | 0.3.0 | Bản sửa |
|---|---|---|
| Không có lỗi | Ảnh tải được | 3/3 ảnh tải được |
| Worker trả `errBusy` một lần | Chỉ hiện chữ *“Recalled photo — saved on this device”*, không thử lại | 3/3 |
| Bong bóng bị vẽ lại 150 ms/lần | Chỉ hiện chữ thay thế, không bao giờ tải xong | 3/3 |

**Tự động.** Chạy `npm run verify` trên bản sửa: **99/99 unit test** (thêm 1 test) và **16/16 mục build/trình duyệt** (thêm `tests/viewer-browser.mjs`). Sau 5 chỉnh nhỏ do tự rà soát, đã build lại và chạy lại trên mã cuối: unit test, `viewer-browser`, `media-browser`, `storage-browser`, `features-browser`, tất cả đạt.

| Kiểm tra | Kết quả |
|---|---|
| Album 7 ảnh JPEG 1600×1200 (360–420 KB) và 1 ảnh dọc. Worker trả `errBusy` 2 lần; bong bóng bị vẽ lại 10 lần trong lúc tải | 6 ô và “+1” đều tải xong; ảnh dọc đúng tỉ lệ; 18 lần đọc kho (gồm 2 lần lỗi) cho 6 ảnh hiện trên lưới và ảnh dọc, không đọc lại từ đầu |
| Nhấn ảnh | Mở trình xem; click không lan xuống hàng tin |
| Chuyển ảnh: nút, ← →, Home/End, dải ảnh nhỏ, vuốt ngang, 60 lần nhấn phím nhanh | Đúng SHA-256 từng ảnh. Phím vẫn dùng được khi nút ở hai đầu bị vô hiệu |
| Phóng to: nút, con lăn tại con trỏ, nhấn ảnh, `+` `-` `0`; kéo khi đã phóng to | Đạt; kéo khi đã phóng to không chuyển ảnh; chuyển ảnh trở về vừa màn hình |
| Tải ảnh về | Tên `pitofacebookfixer-photo-6.jpg`, đúng từng byte |
| Đổi EN → VI khi trình xem đang mở | Nhãn nút, gợi ý, nhãn ô đổi theo |
| Esc / nhấn vùng tối / ảnh đơn | Đóng; focus trở lại ô ảnh; ảnh đơn không có nút chuyển |
| Trang *Bản lưu* của extension | Cùng lưới 6+1 ô; trình xem mở và đóng được |
| Tắt lưu trữ khi trình xem đang mở | Trình xem đóng; mọi URL ảnh bị thu hồi; bật lại thì ảnh hiện lại |
| Worker: 26 lần đọc phần ảnh khi 3 lượt lưu đang giữ hàng đợi chờ CDN | Trả về trong 2 s, đủ byte. Thất bại trên `background.js` 0.3.0 |
| Không có lỗi JavaScript chưa xử lý | Đạt |

Báo cáo: `test-results/viewer-browser/report.json`. Ảnh chụp cùng thư mục: `bubble.png`, `viewer.png`, `viewer-zoomed.png`, `archive-viewer.png`. Toàn bộ lượt verify: `test-results/verification.json`, `test-results/verify-viewer.log`.

**Chưa kiểm:** Facebook thật; tin nhận từ tài khoản khác; ảnh thật chụp bằng điện thoại; chat dạng cửa sổ nhỏ (popup) trên trang Facebook.

# Kết quả kiểm thử 0.3.0 — kho an toàn hơn, sao lưu, khóa mật khẩu và hiệu năng

Ngày: 10/11/2026, giờ Việt Nam. Source build: `0.3.0-archive-v1`. Mã nguồn chưa được commit.

## Facebook thật — tài khoản thử nghiệm, profile Chromium riêng

- Môi trường: profile Chromium riêng của dự án `test-results/facebook-live-qa/abf6c51d…/profile`, Chrome for Testing 156. Tài khoản thử nghiệm "Pito Mon"; người dùng xác nhận trong phiên này đây là tài khoản tạo để thử. Bộ điều khiển `scripts/live-qa.mjs` chỉ mở profile riêng này, chỉ ở đoạn chat với chính tài khoản, chỉ gửi tin tạm có mã `PFF-QA-…`. Không gửi cho người khác.
- **Lệch quy trình cần ghi nhận:** sau khi người dùng nói trong chat rằng trình duyệt của họ có tài khoản thử nghiệm và cho phép thử ở đó, tác giả đã mở một tab trong Chrome cá nhân (qua Claude in Chrome) để xem tài khoản đang đăng nhập và extension có được nạp không (không có), rồi đóng tab. `AGENTS.md` không cho phép kiểm tra phiên trình duyệt cá nhân; việc này dựa trên lời cho phép trong chat chứ không theo quy định của dự án. Không thao tác chat, không đọc cookie, không nhập PIN khôi phục chat. Mọi kiểm thử bên dưới chạy trong profile Chromium riêng.

| Kiểm tra | Kết quả | Bằng chứng |
|---|---|---|
| Gửi → ghi IndexedDB → thu hồi qua giao diện Facebook → nội dung trong bong bóng gốc → tooltip nguồn | **8/8 chu kỳ đạt** qua 3 phiên | `cycles` trong `report-session1.json` (5), `report-session2.json` (1), `report-session3.json` (2) |
| Sửa tin bằng chức năng Edit của Messenger | Đạt: bản trước nằm trong lịch sử (`historyEntries: 1`); sau thu hồi hiện bản đã sửa | `steps` `edit`, `details`, `verify` trong `report-session3.json` |
| Khóa mật khẩu | Đạt: bật; khóa; bong bóng đã khôi phục trở về thông báo gốc (`locked: 1`); tin gửi rồi thu hồi khi khóa vẫn được lưu (`locked: 2`); mở khóa → 2/2 hiện lại; tắt khóa | `steps` `vault`, `bubble`, `verify` trong `report-session3.json`. Phiên 1 có chu kỳ tương tự với 5 bong bóng nhưng chỉ ghi kết quả chu kỳ, không ghi từng bước |
| Tải lại trang | Đạt: bản lưu vẫn hiện; `verify` kiểm tra mã hàng gốc khớp mã hoặc alias trong kho | `steps` `reload`, `verify`, `bubble` trong `report-session3.json` |
| Tên người gửi | Có, từ tiêu đề hàng (`senderNamePresent: true`) | `steps` `details` trong `report-session3.json` |
| Mã người gửi, giờ gửi | **Không lấy được**: dò tên và kiểu prop React quanh hàng tin QA (không đọc giá trị) không thấy model tin nhắn. Cần adapter dữ liệu ở TODO mục 2.1 | `senderIdPresent: false`, `sentAt: null` trong `report-session3.json`; kết quả dò ở phiên 2 chỉ có trong nhật ký phiên làm việc |

Chưa thử trên Facebook thật: sticker, GIF, tệp, video; sao lưu và nhập; tìm kiếm; nâng cấp kho cũ trên profile thật (mỗi lần QA dùng một bản build mới nên kho mới); hiệu năng trên trang thật; hai tài khoản gửi–nhận; mẫu câu thu hồi ngoài EN/VI.

Báo cáo: `test-results/live-qa-0.3.0/report-session1.json`, `report-session2.json`, `report-session3.json` (có từng bước), `restored-message-proof.png`, `storage-proof.png`. Ảnh chụp có danh sách chat của tài khoản thử nghiệm, gồm một cuộc trò chuyện cũ (6 ngày trước, không thuộc phiên này) với tên trùng tên người dùng; cần người dùng xác nhận đó không phải QA gửi tới tài khoản chính.

## Hiệu năng — dữ liệu tổng hợp

`tests/perf-browser.mjs`, Chrome for Testing 156, chat 600 tin, mỗi kịch bản 4 giây, trung vị 3 lần mỗi lượt. Bộ nhớ tính cả phần ArrayBuffer (`usedSize + backingStorageSize`). **Máy có các tiến trình khác của người dùng chạy ~97% CPU**, nên số tuyệt đối dao động; bảng ghi khoảng giá trị của các lượt đo của tác giả và một lượt đo độc lập của subagent kiểm tra.

| Chỉ số | Không extension | 0.2.0 | 0.3.0 |
|---|---|---|---|
| CPU script khi cuộn chat 600 tin | 43–65 ms | 682–943 ms | **83–262 ms** |
| CPU script khi danh sách thêm/bớt hàng trong lúc cuộn | 152–163 ms | 647–775 ms | **305–341 ms** |
| CPU script khi bảng tin thay đổi liên tục | 100–148 ms | 262–397 ms | 203–277 ms |
| Lần tải lại ảnh sau 2 lần reload (24 ảnh) | — | 48 | **0** |
| Đỉnh bộ nhớ worker khi lưu 4 ảnh 7,5 MiB (trên mức đầu) | — | 222–224 MiB | **26–27 MiB** |
| Đỉnh bộ nhớ tab khi lưu 4 ảnh (trên mức đầu, gồm 30 MiB do trang giả lập tạo) | — | 152–203 MiB | 126 MiB |
| Dọn kho ~21.000 tin, không bản ghi nào đổi | — | 12,0–15,4 s | **0,9–1,2 s** |
| Đổi hạn lưu ~21.000 tin: tin mới phải chờ | — | 11,1–11,7 s | **0,13–0,18 s** |
| Đổi hạn lưu ~21.000 tin: tổng thời gian | — | 11,2 s | 13,1 s |

Không có long task trong các kịch bản này. Danh sách 600 hàng tĩnh là trường hợp tốt nhất cho tối ưu cuộn; kịch bản "thêm/bớt hàng" gần với Messenger thật hơn. Đây không phải số đo trên Facebook thật.

Số liệu: `test-results/perf/comparison-0.3.0.json` (đủ các chỉ số, đo trước hai sửa cuối của phần nhận diện), `scroll-recheck.json` (sau các sửa đó).

## Tự động — dữ liệu tổng hợp, profile riêng, HTTP bị chặn

`npm run verify` trên mã cuối: **98/98 unit/regression test và 15/15 mục build/trình duyệt đạt**: build; 5 vòng tích hợp xen kẽ Chromium 141 và Chrome for Testing 156; ghi liên tục và dọn kho; thu hồi hàng loạt; emoji/ảnh/voice; chính sách kho; cài đặt; song ngữ; sao lưu, khóa, người gửi, media mới và thử lại; nhận diện dưới giới hạn cuộn/observer; popup thật. Báo cáo: `test-results/verification.json`, các `report.json` trong `test-results/features-browser/`, `adapter-browser/`.

Bài mới: `tests/vault.test.js`, `backup.test.js`, `adapter.test.js`, `review.test.js`, `review2.test.js`, `review3.test.js`, `features-browser.mjs`, `adapter-browser.mjs`, `perf-browser.mjs`.

## Kiểm tra độc lập

Một subagent chỉ làm việc kiểm tra, chạy trên bản sao đóng băng của mã ở mỗi vòng, tự viết bằng chứng (fake-indexeddb, Chrome thật với HTTP bị chặn) thay vì tin lời tác giả.

| Vòng | Kết quả | Đã sửa |
|---|---|---|
| 1 (phần 1) | Không đạt: 2 nghiêm trọng, 2 cao, 8 trung bình, 7 nhỏ | Sửa tin hoặc thêm ảnh trong lúc đang niêm phong để lại bản rõ hoặc làm hỏng ảnh; niêm phong dở không tiếp tục; thử lại ghi sau tin thu hồi; khóa khi quên mật khẩu không có lối ra; lịch sử sửa giả; mất tên tệp/người gửi; trường lạ trong sao lưu; tài liệu cũ |
| 2 (sửa vòng 1 + phần 3) | Không đạt: 1 cao, 1 trung bình, 5 nhỏ | Nhập sao lưu song song với bật/tắt khóa để lại bản ghi niêm phong không có khóa; thử lại đè bản sửa mới; số đo bộ nhớ bỏ sót ArrayBuffer; node React bị tái sử dụng |
| 3 | Không đạt (hẹp): 1 trung bình, 7 nhỏ | Bản sửa vòng 2 bỏ mất bản ghi cũ đầy đủ hơn khi thử lại; hai lượt tắt khóa song song có thể gỡ khóa khi còn bản ghi hỏng; bản ghi không niêm phong được bị bỏ qua lặng lẽ; tài liệu |
| 4 | Code đạt; vòng chưa đạt vì tài liệu/bằng chứng: 2 lỗi nhỏ trong code | Lưu bằng chứng từng bước cho QA thật (phiên 3); ghi rõ việc mở tab Chrome cá nhân; xuất sao lưu bỏ riêng tệp không đọc được của tin đã niêm phong; tin chờ thử lại tính vào giới hạn 64 MiB; sửa các chỗ tài liệu lệch nhau |
| 5 (thay đổi cuối và bằng chứng) | **Đạt** | Còn 2 việc cần người dùng (mở tab Chrome cá nhân; cuộc trò chuyện cũ trong ảnh chụp) và 3 ghi chú nhỏ: tệp của tin xếp hàng thử lại vượt 64 MiB được đánh dấu không tải được; hàng thiếu mã hội thoại không được đọc lại sau khi chuyển trang nếu DOM không đổi; đường dẫn số đo trong bản sao kiểm tra |

Mỗi lỗi đã sửa có test hồi quy riêng. Bài `popup-action` từng lỗi ngắt quãng vì Chrome khởi động lại service worker; bài nay luôn dùng worker đang chạy, đạt 3/3 lần chạy liền và trong lượt `npm run verify` cuối.

Giới hạn đã biết, ghi trong README: script của chính trang Facebook có thể giả một quan sát; khi khóa, bản sửa của tin cũ bị bỏ qua; ID, thời gian, loại và cỡ tệp vẫn đọc được khi khóa.

---

# Kết quả kiểm thử 0.2.0 — English / Tiếng Việt và logo Pito

Ngày: 03/11/2026, giờ Việt Nam. Source build: `0.2.0-i18n-brand-v1`.

## Phạm vi và kết quả

English mặc định cho cả cài đặt mới và record nâng cấp chưa chọn ngôn ngữ. EN/VI nằm ngay bên cạnh theme trong options và popup, lưu qua storage.local và đồng bộ các cửa sổ. Logo P mới (bong bóng vàng trên nền kem) được tích hợp vào header, favicon, toolbar và manifest icons. Toàn bộ tài nguyên đều cục bộ.

Lệnh `npm run verify` trên bản 0.2.0 đạt **44 unit/regression test và 13 mục build/integration**, gồm 5 vòng browser integration, stress, bulk, media, storage, settings, song ngữ và popup thật. Sau rà màu chữ breadcrumb, kiểm tra song ngữ được chạy lại và đạt trên CSS cuối.

| Kiểm tra bổ sung | Kết quả |
|---|---|
| Catalog tĩnh 117 mục, catalog trạng thái/nhãn động | Cả EN/VI đầy đủ, placeholder tương ứng |
| Cài đặt không có language hoặc giá trị không hỗ trợ | Chọn English; chỉ chấp nhận en/vi |
| Bốn trang ở EN/VI và sáng/tối | Nội dung, aria-label, title, placeholder, số/ngày đúng locale |
| Options đổi sang VI, popup đang mở | Đồng bộ ngay; reload giữ VI |
| Popup đổi về EN | Options đồng bộ; mở lại giữ EN |
| Bản nháp ngân sách chưa Áp dụng | Không bị ghi đè khi chuyển ngôn ngữ; ngân sách đang lưu và cài đặt khác giữ nguyên |
| Dialog dọn ảnh và thông báo nhập số ngày sai | Dịch đúng EN/VI |
| Tin nhắn có chữ trùng UI hoặc chứa HTML | Không dịch nội dung, không thực thi HTML |
| Ảnh/voice đang hiển thị | Giữ nguyên node khi đổi ngôn ngữ; voice đang phát không bị dừng khi EN→VI→EN |
| Logo SVG trong UI, manifest PNG toolbar/extension | Tải/giải mã được; có các cỡ 16/24/32/48/128/256/512 px |
| 375/768/1440 px | Không tràn ngang trong cả hai ngôn ngữ |
| Tài nguyên UI | Không có request ra mạng; không lỗi JavaScript không được xử lý |

## Popup Chrome Action thật

Matrix trên mã cuối: **24/24 popup** = EN/VI × system/light/dark × bốn cấu hình browser/scale.

- Chromium 156: scale 100%, 125%, 150%.
- Chromium 141: scale 150%.
- Mỗi popup rộng 400 px, cao 584 px; cột chữ ít nhất 250 px, logo không bị co dưới 32 px, nút language/theme cách nhau tối đa 8 px.
- Không tràn ngang hoặc cuộn dọc trong trạng thái bình thường. Đổi switch rồi đóng popup thật vẫn ghi được cài đặt ở mọi trường hợp.

Bài mới bắt được lỗi header kế thừa bố cục mobile khi thêm hai nút; đã sửa selector cho header popup và chạy lại matrix. Không nới các kiểm tra kích thước, logo hay độ sát của hai nút.

Report: `test-results/verification.json`, `test-results/i18n-brand/report.json`; ảnh song ngữ trong cùng thư mục. Report popup: `test-results/popup-action/report-0.2.0-156-1.json`, `report-0.2.0-156-1.25.json`, `report-0.2.0-156-1.5.json`, `report-0.2.0-141-1.5.json`; ảnh popup thật có cùng prefix phiên bản.

## Giới hạn của bằng chứng và bàn giao

Các lượt của bản 0.2.0 dùng profile mới, dữ liệu tổng hợp và HTTP bị chặn. Không đăng nhập hay dùng Facebook chính; không ghi nhận đây là một lượt kiểm thử Facebook production mới. Các kết quả production ở 0.1.8 và media 0.1.7 bên dưới được giữ riêng làm lịch sử. Story vẫn bị vô hiệu hóa.

Logo gốc: `extension/icons/logo.svg`; bộ tệp riêng: `release/brand/` và `PitoFacebookFixer-Logo.zip`. Icon nhỏ được xuất từ SVG bằng Chromium với scale 1, không phụ thuộc font, không dùng ảnh PitoNote gốc trong gói. Hướng dẫn: `docs/brand-guidelines.md`.

Cập nhật vào cùng thư mục extension, Reload extension rồi tải lại Facebook để nạp bản mới; không gỡ extension nếu cần giữ kho và cài đặt.

---

# Kết quả lịch sử 0.1.9 — sửa popup thực tế

Ngày kiểm tra: 03/11/2026, giờ Việt Nam. Source build: `0.1.9-popup-sizing-v1`.

## Lỗi đã tái hiện và sửa

Bài kiểm tra cũ mở popup.html trong tab thông thường có viewport đặt sẵn, nên không bắt được lỗi tự tính kích thước của popup trên thanh công cụ. Bài mới dùng Chrome Action mở bubble thật trong Chromium có cửa sổ và profile tách biệt, không ép kích thước viewport.

- Trước sửa: width 174 px; client/body 159 px; cột chữ 9,67 px; height chạm 600 px và nội dung dài 1.099 px.
- Sau sửa: width/client/body 400 px; height 584 px; cột chữ 250–250,67 px; nút cài đặt rộng 360 px; không tràn ngang hoặc cuộn dọc trong trạng thái bình thường.
- Bỏ giới hạn max-width theo viewport; đặt width/min-width trên HTML gốc, body theo gốc và min-height để tránh sai số làm tròn scale.

## Kiểm tra trên bản 0.1.9

| Kiểm tra | Kết quả |
|---|---|
| Chromium 156, scale 100%, system/light/dark | 3/3 popup thật đạt |
| Chromium 156, scale 125%, system/light/dark | 3/3 đạt |
| Chromium 156, scale 150%, system/light/dark | 3/3 đạt |
| Chromium 141, scale 150%, system/light/dark | 3/3 đạt |
| Đổi switch rồi đóng cửa sổ popup thật | 12/12 lưu được, đọc lại storage khớp |
| Unit/regression | 41/41 đạt |
| Browser integration, Chromium 141 | Đạt; kho, native bubble, cài đặt và layout |
| Bộ settings-browser | Đạt; popup đóng ngay, hai UI cùng cập nhật, 5 reload, browser restart, revision cũ, giao diện sáng/tối, responsive và bàn phím |

Lượt native cuối chạy sau khi hoàn tất CSS 400 × 584. Các kiểm tra unit/integration/settings của hotfix chạy với phần sửa width; thay đổi cuối bổ sung min-height chống sai số 1 px được kiểm tra lại trong matrix native. Không thay đổi thuật toán kho hoặc capture media; bộ kiểm thử đầy đủ gần nhất của các phần này là 0.1.8 bên dưới, không ghi nhận thành lượt chạy đầy đủ mới cho 0.1.9.

Toàn bộ kiểm tra hotfix dùng profile mới và dữ liệu tổng hợp, chặn HTTP; không mở tài khoản Facebook chính hoặc tài khoản phụ có đăng nhập. Report: `test-results/popup-action/report-156-1.json`, `report-156-1.25.json`, `report-156-1.5.json`, `report-141-1.5.json`. Ảnh native có tên tương ứng trong cùng thư mục. `tests/popup-action.mjs` đã được bổ sung vào verify cho các lần phát hành tiếp theo.

Cập nhật vào cùng thư mục extension và Reload; không gỡ/cài lại để giữ kho và cài đặt.

---

# Kết quả lịch sử 0.1.8

Ngày kiểm tra: 03/11/2026, giờ Việt Nam. Source build: `0.1.8-settings-ui-v1`.

## Kết luận

Đã tái hiện lỗi cũ: thay đổi switch trong popup rồi đóng ngay, không bấm Lưu, giá trị trong storage vẫn là mặc định. Bài kiểm tra thất bại trên bản cũ và đạt sau sửa. Công tắc nay gửi patch lưu ngay; các giới hạn số dùng nút Áp dụng riêng, có trạng thái chưa áp dụng.

Cấu hình được lưu trong `chrome.storage.local`, ghi tuần tự/hợp nhất theo patch, có revision chống phản hồi cũ. Khởi tạo/nâng cấp nằm cùng hàng đợi ghi. MAIN chờ cấu hình trước khi bật tính năng; isolated bridge thử lại nếu lần đọc đầu thất bại. Đổi theme/focus không dọn kho hoặc dựng lại bộ phát voice.

Story bị tạm vô hiệu hóa với nhãn Đang phát triển. Cấu hình cũ bật story không kích hoạt lại; fetch/XHR/WebSocket giữ native và request đánh dấu xem đi qua. Bản này không ẩn lượt xem story.

## Tự động — dữ liệu tổng hợp, profile riêng

Lệnh `npm run verify` trên mã cuối: 41 unit/regression test và cả 11 mục build/integration đều đạt.

| Phạm vi | Kết quả |
|---|---|
| 41 unit/regression test | Đạt: kho, media, hạn tuổi/ngân sách, phân tách tài khoản, quyền nguồn gửi, patch đồng thời và migration/startup |
| Extension integration trên Chromium 141 / Chrome for Testing 156 | 5/5 vòng đạt |
| Đổi switch rồi đóng popup ngay, không bấm Lưu | Giá trị được ghi và còn khi mở options |
| Hai cửa sổ thay đổi các trường khác nhau | Không ghi đè nhau; hai UI đồng bộ đúng |
| Giới hạn 64 MiB, 13 ngày và thời hạn media tùy chỉnh | Lưu qua form, giữ đúng các switch đã tắt |
| Năm lần refresh trang Facebook tổng hợp; cố ý đọc cấu hình chậm 900 ms | Storage, isolated bridge và MAIN cùng đúng cấu hình/revision; không bật guard mặc định trong lúc chờ |
| Đóng/mở lại toàn bộ trình duyệt và service worker cùng profile | Tất cả trường giữ nguyên |
| Bơm phản hồi MAIN từ revision cũ | Không vô hiệu hóa guard của cấu hình mới; kiểm chứng bằng focus thực tế |
| 512 tin, 16 điểm kiểm tra giới hạn kho, đóng/mở lại trình duyệt | Đạt; dữ liệu logic được giữ dưới giới hạn, tin mới nhất vẫn phục hồi đúng |
| 384 tin với background chậm, thu hồi 192 tin cùng đợt | Đạt; đúng nội dung/aliases trước và sau reload |
| Gỡ/chèn riêng, thông báo chia nhiều đợt, metadata trùng, chữ thu hồi đến muộn | Đạt; nhóm mơ hồ không bị ghép đoán |
| Emoji, ảnh, voice ngoài DOM; hash binary, giải mã/phát lại và URL gốc hết hạn | Đạt; alias rescan không ngắt bộ phát |
| Bảo vệ tin thu hồi, hạ ngân sách, hết hạn, dọn riêng loại tệp | Đạt; bảo vệ bản ghi và dừng ghi mới khi cần, không tự tải lại tệp đã dọn |
| Album một ảnh/lần, chuyển nhanh 30 lần, voice tự tải không phát | Đạt, qua reload |
| Bốn trang mới và popup riêng ở sáng/tối | Không lỗi JavaScript; đã xem ảnh chụp |
| 375 / 768 / 1440 px và popup 400 px | Không tràn ngang |
| Space đổi switch, Escape đóng dialog/trả focus, reduced motion | Đạt |
| Tài nguyên UI | Không request HTTP bên ngoài; Lucide bundle cục bộ kèm giấy phép |
| Story đang phát triển | Không bật được trong UI; fetch/XHR native kể cả cài đặt cũ |

Các bài dùng profile mới dưới `test-results/`, route Facebook bằng fixture. Bài media CDN giả được stub ở ranh giới worker fetch; các bước kiểm tra tệp, IndexedDB, JSON/chunk và renderer vẫn chạy mã thật. Không gọi fixture là kiểm chứng production.

Báo cáo: `test-results/verification.json`, `settings-browser-report.json`, `storage-browser-report.json`, `media-browser-report.json`, `bulk-report.json`, `stress-report.json`.

Ảnh UI: `test-results/ui-0.1.8/overview-light.png`, `overview-dark.png`, `storage-light.png`, `storage-dark.png`, `archive-light.png`, `archive-dark.png`, `diagnostics-light.png`, `diagnostics-dark.png`, `popup-light.png`, `popup-dark.png`, `mobile-dark.png`. Dữ liệu trên ảnh UI là tổng hợp.

## Facebook thật — chỉ tài khoản thử nghiệm riêng

Chỉ mở lại profile Chromium QA mà người dùng đã tự đăng nhập và xác nhận trước đó. Không dùng Facebook chính, tab/profile cá nhân hoặc người nhận khác.

- Đổi ngân sách sang 48 MiB và thời gian lưu sang 21 ngày qua giao diện mới.
- Đổi switch giữ ô soạn trong popup rồi đóng ngay, không có bước Lưu.
- Refresh self chat ba lần: cấu hình trên đĩa và cấu hình MAIN áp dụng đều khớp.
- Đóng cửa sổ QA, mở lại cùng profile và cùng build: cấu hình còn nguyên và MAIN áp dụng đúng. Trả lại cấu hình QA ban đầu sau kiểm tra.
- Thử thêm self chat gửi văn bản có mã PFF-QA → IndexedDB commit → thu hồi qua UI → thay chữ trong bong bóng gốc → reload → vẫn đúng nội dung/alias và tooltip nguồn.
- Lượt cuối xác nhận fetch/XHR thực sự native trên Facebook thật sau khi tạm bỏ story. Không dùng tài khoản chính để tự kiểm tra viewer.

Đã có hai lượt kiểm tra cài đặt, mỗi lượt ba reload và một lần khởi động lại QA. Báo cáo lượt cuối: `test-results/live-qa-0.1.8/preferences-live.json`. Smoke test tin nhắn và ảnh: `report.json`, `storage-proof.png`, `restored-message-proof.png` cùng thư mục.

Không khẳng định bản này đã được kiểm chứng bằng hai tài khoản gửi–nhận, mọi biến thể Meta, bộ gõ tiếng Việt thật hoặc hiệu quả ẩn lượt xem story. Các kết quả voice chưa bấm nghe/album trên production được kiểm chứng ở 0.1.7, tiếp tục qua hồi quy tổng hợp ở bản này. Lượt thu hồi chung 12 tin trên Messenger điện thoại đạt ở 0.1.5 là kết quả lịch sử.

## Nghiên cứu thiết kế và cập nhật

Nghiên cứu được ghi trước khi dựng UI: [UI_RESEARCH.md](UI_RESEARCH.md), tham khảo chính chủ Linear, Bitwarden, Fluent 2, Chrome Storage/Popup và WAI; dùng các skill ui-ux-pro-max, design-system, ui-styling. Không sao chép ảnh/nhận diện thương hiệu của các sản phẩm đó.

Cập nhật vào cùng thư mục extension đang dùng, Reload extension rồi tải lại Facebook. Không gỡ/cài lại hoặc đổi thư mục nếu cần giữ nguyên extension ID, kho và cấu hình của bản unpacked. Schema kho vẫn là 4; không thêm quyền extension.
