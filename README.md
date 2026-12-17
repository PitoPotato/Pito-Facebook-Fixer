# PitoFacebookFixer

Extension Manifest V3 cho Chrome/Edge trên máy tính. Bản thử nghiệm 0.7.1.

## Bản 0.7.1: giữ con trỏ chắc hơn, lưu tin an toàn khi bộ nhớ đầy

**Giữ con trỏ nhập.** Trước đây chỉ chặn khi Facebook gọi `focus()` thẳng vào ô nhắn tin khác, và chỉ trong 30 giây kể từ lần gõ cuối. Bây giờ:
- Chặn mọi kiểu Facebook cướp con trỏ khi bật cửa sổ chat mới: focus vào ô nhắn, vào khung cửa sổ, vào nút tiêu đề, đặt vùng chọn vào ô mới, hoặc `blur()` ô đang gõ.
- Có hiệu lực ngay khi bấm vào ô (chưa cần gõ), không hết hạn sau 30 giây (giữ tới 10 phút không thao tác).
- Vị trí con trỏ được nhớ theo số ký tự nên vẫn đúng chỗ khi trình soạn thảo của Facebook dựng lại chữ; trước đây có lúc con trỏ nhảy về đầu ô, nhất là đang gõ tiếng Việt có dấu.
- Ô bình luận, ô tìm kiếm cũng được giữ khi chat bật lên. Bấm chỗ khác, Tab hoặc Esc thì thả như cũ.

**Lưu tin khi bộ nhớ đầy.** Lỗi cũ: mỗi lần trình duyệt báo hết dung lượng, extension xoá 25% kho (kể cả tin thu hồi) rồi thử lại; trang Facebook thử lại nhiều lần nên kho bị xoá dần. Một video lớn cũng có thể đẩy hết tin cũ ra khỏi ngân sách 32 MiB. Bây giờ:
- Tin thu hồi không bao giờ bị xoá để lấy chỗ. Trước tiên chỉ bỏ ảnh/tệp của tin thường cũ nhất (giữ chữ để còn khôi phục khi bị thu hồi); chỉ khi vẫn không đủ mới xoá vài tin thường cũ, vừa đủ cho chữ của lô đang lưu.
- Lô tin được thử lần lượt: đầy đủ → chỉ chữ → chỉ đánh dấu thu hồi. Mỗi lần là một giao dịch nên không ghi dở. Không còn vòng thử lại xoá dữ liệu.
- Khi bộ nhớ gần hết (dưới 64 MiB) hoặc vừa bị đầy, tạm ngừng tải ảnh/tệp mới; chữ và tin thu hồi vẫn lưu.
- Cài đặt và cửa sổ nhỏ hiện cảnh báo rõ: đã bỏ bao nhiêu ảnh/tệp, xoá bao nhiêu tin, bao nhiêu tin chưa lưu được.
- Một tin không được chiếm quá 1/5 ngân sách kho; tệp quá lớn bị bỏ, chữ vẫn lưu.
- Thêm quyền `unlimitedStorage` (không hiện cảnh báo khi cài): Chrome không áp hạn mức riêng cho extension và không tự dọn dữ liệu của nó khi ổ gần đầy.

Kiểm thử: `npm run test:focus` (mới), `tests/quota.test.js` (mới). Cập nhật: **Reload** extension, kiểm tra phiên bản **0.7.1**, tải lại tab Facebook.

## Bản 0.7.0: chat chưa tải, sao lưu nhãn và nhẹ hơn

- **Chat đã xếp nhưng Messenger chưa tải vẫn hiện.** Khi gắn nhãn hoặc đưa vào thư mục, extension nhớ tên chat như danh sách hiển thị (chỉ tên, không đọc tin nhắn). Thư mục đếm đủ số chat và liệt kê cả chat chưa tải theo tên; bộ lọc nhãn hiện thêm mục **Chưa tải trong danh sách**. Bấm để mở chat đó.
- **Nhãn và thư mục có trong bản sao lưu `.pffbak`.** Khi nhập, nhãn/thư mục trùng tên được dùng lại, chat đã được xếp chỗ khác giữ nguyên. Bản sao lưu cũ vẫn nhập được; bản mới vẫn mở được bằng bản cũ (chỉ không có nhãn).
- **Trang cài đặt:** bấm số chat ở mỗi nhãn/thư mục để xem danh sách chat, mở chat hoặc bỏ chat ra. **Popup** có công tắc **Nhãn và thư mục chat**.
- **Nhẹ hơn:** phần nhãn không còn quét lại khi bảng tin hoặc cuộc trò chuyện thay đổi, mỗi hàng chỉ đo kiểu hiển thị một lần, bản sao chat trong thư mục không đọc lại HTML. Phần lưu tin không đọc hàng của danh sách chat như tin nhắn nữa (bộ đếm "thiếu mã tin" trong Chẩn đoán bớt nhiễu).
- Mở **Tin nhắn chờ/Lưu trữ** nhận thêm nhiều ngôn ngữ của Facebook; nếu không nhận ra, menu của Messenger được để mở để bạn tự chọn. Trên messenger.com dùng đúng đường dẫn.
- Chẩn đoán ghi đúng phiên bản; lưu cài đặt không còn gửi thông báo hai lần tới tab Facebook; `npm run check` chạy cả test nhãn; thêm `npm run test:labels-perf`.

Kiểm thử: xem [TEST_RESULTS.md](TEST_RESULTS.md). Cập nhật: **Reload** extension, kiểm tra phiên bản **0.7.0**, tải lại tab Facebook. Tên chat chỉ được nhớ sau khi chat hiện trong danh sách ít nhất một lần với bản 0.7.0.

## Bản 0.6.0: nhãn tự quản lý và thư mục gom chat

- **Không còn nhãn mặc định.** Bạn tự tạo, đổi tên, đổi màu, sắp xếp và xóa nhãn. Tạo ngay trong Messenger: rê chuột lên đoạn chat, bấm nút hình nhãn, chọn **＋ Nhãn mới…**, gõ tên rồi Enter; chat đó được gắn luôn nhãn mới. Nhãn đã tạo ở bản 0.5.x vẫn giữ nguyên cùng các chat đã gắn.
- **Thư mục gom nhiều chat thành một dòng.** Trong cùng menu nút nhãn: chọn thư mục có sẵn, **＋ Thư mục mới…** hoặc **Bỏ khỏi thư mục**. Các chat trong thư mục được gập vào một dòng thư mục (biểu tượng, tên, số chat, chấm xanh khi có chat chưa đọc) đặt ở vị trí chat mới nhất của nó. Bấm dòng thư mục để mở/gập; bấm một chat trong thư mục là mở đúng chat đó như bình thường.
- **Quản lý thư mục:** nút **⋯** trên dòng thư mục để **Đổi tên**, chọn biểu tượng trong 24 emoji có sẵn hoặc **Emoji khác…**, và **Xóa thư mục** (chat trở lại danh sách, không mất gì).
- Trang cài đặt **Nhãn & thư mục** có hai danh sách: nhãn (màu, tên, thứ tự, xóa) và thư mục (biểu tượng, tên, thứ tự, xóa), mỗi dòng có số chat.
- Bộ lọc nhãn vẫn áp dụng bên trong thư mục; thư mục không còn chat nào khớp thì tạm ẩn. Gõ trong ô tên không kích hoạt phím tắt của Facebook.
- Giới hạn: 12 nhãn, 20 thư mục. Chỉ áp dụng cho các chat Facebook đã tải; dữ liệu chỉ nằm trong trình duyệt này, theo từng tài khoản Facebook.

Kiểm thử: 111 unit test; `npm run test:labels` 8/8 (tạo nhãn/thư mục từ menu, gập chat, mở chat trong thư mục, đổi tên, đổi icon, bộ lọc, trang cài đặt, công tắc); settings, i18n, features vẫn đạt. Trên Facebook thật (tài khoản test, trang /messages) đã thử: tạo thư mục từ menu, gom 2 chat, mở/gập, bấm chat trong thư mục mở đúng chat, đổi icon, đổi tên, tạo nhãn mới trong menu. Ô chat nổi (popover) dùng cùng cấu trúc đã kiểm ở 0.5.1 nhưng chưa thử riêng phần thư mục.

Cập nhật: **Reload** extension, kiểm tra phiên bản **0.6.0**, tải lại tab Facebook.

## Bản 0.5.1: nhãn nằm chung hàng tab của Messenger

Theo yêu cầu, nhãn không còn là hàng riêng. Hàng tab của Messenger được thay bằng một hàng duy nhất theo thứ tự: **Tất cả · Chưa đọc · Quan trọng · Chính · Ít quan trọng · Nhóm · Cộng đồng · Tin nhắn chờ · Tin nhắn lưu trữ** (các nhãn tự tạo nằm cùng chỗ với nhãn sẵn có). Hàng tự xuống dòng khi khung hẹp.

- Tab gốc của Facebook vẫn nằm trong trang nhưng bị thu gọn; các nút của extension bấm hộ vào tab gốc, nên Facebook vẫn tự lọc *Chưa đọc / Nhóm / Cộng đồng*. Chọn một nhãn thì Messenger được đưa về *Tất cả* rồi mới lọc theo nhãn.
- *Tin nhắn chờ* và *Tin nhắn lưu trữ* mở qua chính menu tùy chọn của Messenger (chạy được cả trong ô chat). Nếu không tìm thấy menu, *Tin nhắn chờ* mở trang `/messages/requests/`.
- Bỏ nút *Chưa phân loại* và nút bánh răng khỏi hàng; *Quản lý nhãn* vẫn có trong menu của nút gắn nhãn.
- Hàng vẫn giữ khi một tab không có chat nào (ví dụ *Chưa đọc* trống). Danh sách Tin nhắn chờ có hàng tab riêng của Facebook nên không bị thay và không bị lọc. Bộ lọc nhãn không còn nhớ qua lần tải lại trang, giống tab của Facebook.

Đã thử trên Facebook thật bằng bản chèn tạm (tài khoản thử nghiệm): thứ tự hàng, bấm *Chưa đọc / Nhóm / Quan trọng / Tất cả*, mở *Tin nhắn lưu trữ* và *Tin nhắn chờ*. `npm run test:labels` cập nhật theo cấu trúc mới (bản sao ẩn của hàng tab trong ô chat, menu tùy chọn, danh sách Tin nhắn chờ).

Cập nhật: **Reload** extension, kiểm tra phiên bản **0.5.1**, tải lại tab Facebook.

## Bản 0.5.0: gắn nhãn và lọc đoạn chat

Tính năng mới **Gắn nhãn và lọc đoạn chat** (bật sẵn, tắt được ở Tổng quan). Có 3 nhãn sẵn: **Quan trọng**, **Chính**, **Ít quan trọng**; tự thêm tối đa 12 nhãn, đổi tên, màu, thứ tự ở trang cài đặt **Nhãn đoạn chat**.

- Ngay dưới hàng tab *Tất cả / Chưa đọc / Nhóm / Cộng đồng* của Messenger có thêm một hàng nút lọc theo nhãn, ở cả trang `facebook.com/messages` lẫn ô chat Messenger mở từ thanh trên cùng.
- Rê chuột lên một đoạn chat sẽ hiện nút hình nhãn (cạnh nút "..." của Facebook); bấm để chọn hoặc bỏ nhãn. Chat có nhãn có vạch màu ở mép trái.
- Nhãn gắn theo mã cuộc trò chuyện trong link `/messages/t/<id>` (kể cả chat mã hóa `/e2ee/t/`), tách theo tài khoản, lưu trong `chrome.storage.local` qua service worker. Không đọc tên hay nội dung chat.
- Giới hạn: bộ lọc chỉ áp dụng cho các chat Facebook đã tải trong danh sách; khi lọc mà không còn chat nào, thanh lọc nhắc cuộn để tải thêm. Nhãn không đồng bộ sang app Messenger hay máy khác.

Vị trí chèn được đo trên giao diện Facebook thật (tài khoản thử nghiệm, 16/12/2026): danh sách chat là `[role=grid]` gồm các `[role=row]`, nằm sau khối `[role=tablist]`. Chỉ dựa vào role, link và thuộc tính `data-pff-cl-*` của extension, không dùng class sinh tự động của Facebook.

Kiểm thử: `tests/labels.test.js` (dữ liệu nhãn, link, giới hạn) và `npm run test:labels` (Facebook giả lập theo cấu trúc thật: gắn nhãn, lọc ở hai danh sách, chat mới được thêm, React vẽ lại, đổi tên/xóa nhãn từ cài đặt, tắt bật công tắc). Các bài `settings`, `i18n`, `features` cũ vẫn đạt. Đã thử thanh lọc và menu trên ô chat Messenger thật bằng bản chèn tạm (không phải extension đã cài).

Cập nhật: bấm **Reload** extension ở `chrome://extensions`, kiểm tra phiên bản **0.5.0**, rồi tải lại các tab Facebook.

## Bản 0.4.2: nhận đúng trạng thái thu hồi khi nhãn hàng chứa câu báo xóa

Đã tái hiện lỗi **bắt và lưu được nội dung gốc nhưng không hiện lại**: khi `aria-label` của hàng chứa cả câu “Bạn đã xóa một tin nhắn”, bộ đọc giao diện coi câu báo xóa là nội dung tin thường. Vì vậy nó không yêu cầu đọc bản lưu; nếu mã tin giữ nguyên, câu báo xóa còn trở thành bản hiện tại trong kho (nội dung cũ vào lịch sử sửa).

Đã sửa cách phân biệt nội dung thật và thông báo thu hồi. Nhãn mô tả giao diện không còn được dùng làm bằng chứng đây là tin thường; nội dung có nguồn xác định từ model hoặc trường nội dung vẫn giữ nguyên, kể cả khi người dùng thực sự gửi câu “You unsent a message”. Không đổi schema, quyền hoặc dữ liệu kho cũ.

`npm run test:recall` kiểm từng khâu lưu → nhận thu hồi → đọc kho → hiện trong bong bóng, bằng extension thật và dữ liệu giả lập: 6 ca EN/VI, giữ mã/đổi mã; thêm ca thiếu bản gốc để phân biệt với lỗi hiển thị. **Chưa xác nhận trên cuộc trò chuyện thật trong ảnh người dùng.** Chi tiết và bằng chứng trước/sau: [TEST_RESULTS.md](TEST_RESULTS.md).

Cập nhật: bản đã build nằm trong `dist`. Bấm **Reload** extension ở `chrome://extensions` hoặc `edge://extensions`, kiểm tra phiên bản **0.4.2**, rồi **tải lại tất cả tab Facebook/Messenger**. Bản sửa ngăn nhận nhầm ở các lượt quan sát mới; không tự khôi phục bản hiện tại đã bị bản cũ ghi thành câu báo xóa hoặc đoán ghép những mã tin cũ chưa có liên kết. Có thể xem nội dung trước đó trong lịch sử sửa nếu kho còn giữ.

## Bản 0.4.1: giữ tín hiệu đã đọc cho chat nổi trên Facebook

Tính năng **Hạn chế tự làm mới** trước đây chặn mọi listener `visibilitychange`, `focus`, `blur` trên trang bảng tin và giả lập trang luôn hiển thị. Chat nổi dùng chung trang đó, nên các callback cập nhật trạng thái đọc/thông báo cũng có thể bị chặn dù request đánh dấu đọc không bị lọc.

Đã bỏ việc chặn listener và giả lập trạng thái hiển thị. Tính năng chỉ hủy các điều hướng tự động reload/reset về trang chủ phù hợp; click chủ động, các trang messages/Messenger và luồng đăng nhập vẫn được giữ. Một số kiểu dựng lại bảng tin bằng JavaScript sẽ không được ngăn.

Đã tái hiện callback đọc tin bị chặn bằng Chromium và dữ liệu giả lập; mã cũ giữ dấu chưa đọc, mã sửa cho callback chạy. Đây là kiểm chứng lỗi can thiệp sự kiện của extension, chưa phải xác nhận trạng thái đọc trên Facebook thật hoặc loại trừ lỗi đồng bộ phía Facebook.

Cập nhật: `npm run build`, bấm **Reload** PitoFacebookFixer trong `chrome://extensions` hoặc `edge://extensions`, rồi **tải lại tất cả tab Facebook/Messenger**. Script cũ vẫn tồn tại trong tab chưa tải lại. Để đối chiếu với bản cũ, tắt riêng **Hạn chế tự làm mới**, tải lại tab và thử đọc cùng một cuộc trò chuyện; nếu vẫn lỗi, tắt extension rồi tải lại tab để tiếp tục khoanh vùng.

## Bản 0.4.0: đọc tin từ dữ liệu của Messenger, chạy song song với cách cũ

Kết quả kiểm thử: mục đầu của [TEST_RESULTS.md](TEST_RESULTS.md). Cập nhật từ 0.3.1: bấm Reload extension ở `chrome://extensions`, rồi tải lại tab Facebook. Kho giữ nguyên.

Từ bản này extension có **hai nguồn** cùng ghi vào một kho, theo ID tin nên không tạo bản trùng:

- **Đọc giao diện (cách cũ, luôn chạy).** Đọc các dòng tin Messenger đã vẽ ra. Đây vẫn là nguồn duy nhất của ảnh, voice, video và file.
- **Đọc dữ liệu của Messenger (mới, [src/bridge.js](src/bridge.js)).** Nhận tin ngay khi Messenger chuyển nó vào trang, trước khi vẽ ra:
  - Chat mã hóa đầu-cuối: qua `MAWBridgeUIEventHandler.handleEvents`.
  - Chat nhóm và chat không mã hóa: qua các thủ tục `LSInsertMessage`, `LSUpsertMessage`, `LSDeleteThenInsertMessage`. Vị trí từng trường được đọc từ chính mã của thủ tục, không gán cứng.

**Nguồn mới thêm được gì**

- Lưu tin chữ **khi chưa mở đoạn chat** (chỉ cần một tab Facebook đang mở, kể cả trang chủ), gồm cả tin nhắn chờ từ người lạ.
- Có **người gửi và giờ gửi** chính xác cho tin chữ, và bổ sung hai thông tin này cho ảnh/voice mà cách cũ đọc được.
- Biết tin bị sửa và giữ bản trước khi sửa (chat mã hóa).
- Ghi nhận thu hồi ngay cả khi dòng tin chưa từng hiện lên; nhiều tin bị thu hồi cùng lúc được ghép đúng từng ô "đã thu hồi" theo giờ gửi.
- Đọc lại nội dung từ bộ nhớ của Messenger ngay trước khi lệnh thu hồi xóa nó, cho tin đã tải từ lịch sử.

**Giới hạn**

- Ảnh, voice, file trong đoạn chat **chưa mở** vẫn không lưu được.
- Tin nhóm bị sửa khi chưa mở chat chưa được bắt.
- Phụ thuộc tên module nội bộ của Facebook. Khi Facebook đổi, nguồn mới tự im lặng (xem số đếm ở trang Chẩn đoán) và cách cũ vẫn chạy.
- Vẫn cần ít nhất một tab Facebook hoặc Messenger đang mở.

**An toàn.** Nguồn mới chỉ đọc: tham số, `this` và giá trị trả về tới Messenger giữ nguyên; mọi lỗi bị nuốt và đếm lại. Tắt bằng công tắc *Đọc tin từ dữ liệu của Messenger (thử nghiệm)* trong trang tùy chọn (mặc định bật); khi tắt, extension chạy như 0.3.1.

## Bản 0.3.1: ảnh thu hồi hiện lại tại chỗ, phóng to và chuyển ảnh

Kết quả kiểm thử: mục đầu của [TEST_RESULTS.md](TEST_RESULTS.md). Cập nhật từ 0.3.0: bấm Reload extension ở `chrome://extensions` (thư mục `dist` sau `npm run build`), rồi tải lại tab Facebook. Kho giữ nguyên.

**Lỗi đã sửa.** Ảnh đã lưu của tin bị thu hồi có thể chỉ hiện dòng chữ *“Ảnh đã thu hồi — bản lưu trên máy”* thay cho ảnh. Đó là chữ thay thế của khung ảnh khi dữ liệu ảnh chưa tải xong. Đã tái hiện được hai nguyên nhân, cả hai bằng dữ liệu tổng hợp:

- Một lần đọc kho lỗi tạm thời (worker bận, đang khởi động lại) làm ảnh bị đánh dấu hỏng vĩnh viễn, không thử lại. Nay mỗi phần 192 KiB được thử lại 3 lần (0,3 s, 1 s, 3 s). Lỗi thật (tệp đã bị dọn, kho đang khóa) hiện ô *Nhấn để thử lại* thay vì chữ thay thế.
- Khi Facebook vẽ lại bong bóng thu hồi, phần ảnh bị xóa và đọc lại từ phần đầu tiên. Ảnh lớn có thể không bao giờ tải xong. Nay một tệp chỉ đọc một lần cho mọi chỗ hiển thị nó; bong bóng vẽ lại dùng tiếp lượt đọc đang chạy hoặc ảnh đã tải.
- Đọc tệp đã lưu không còn phải xếp hàng sau các lượt ghi. Trước đây mỗi phần ảnh phải chờ các lượt lưu tin, và mỗi lượt có thể tải media từ CDN trong nhiều giây.

**Hiển thị mới**

- Mọi ảnh của tin hiện **ngay trong bong bóng thu hồi**, dạng lưới như Messenger: 1 ảnh giữ đúng tỉ lệ; 2 và 4 ảnh xếp 2 cột; còn lại 3 cột. Tối đa 6 ô, ô cuối ghi *+N* nếu còn ảnh. Trong lúc tải, ô hiện nền chờ thay vì chữ thay thế.
- Nhấn một ảnh để mở **trình xem toàn màn hình**:
  - Phóng to bằng nút +/−, con lăn chuột (giữ nguyên điểm dưới con trỏ), chụm hai ngón, phím `+` `-` `0`, hoặc nhấn vào ảnh (2,5×; nhấn lần nữa để thu về). Khi đã phóng to, kéo để di chuyển.
  - Chuyển ảnh bằng nút ‹ ›, phím ← → Home End, dải ảnh nhỏ bên dưới, hoặc vuốt/kéo ngang khi chưa phóng to. Mỗi lần chuyển ảnh, mức phóng to trở về vừa màn hình.
  - Nút tải ảnh về máy. Đóng bằng Esc, nút ×, hoặc nhấn vùng tối quanh ảnh; focus quay lại ảnh vừa mở.
- Trình xem nằm trên lớp cao nhất của trang và trong shadow DOM, nên CSS và phím tắt của Facebook không tác động tới nó. Nhấn ảnh không lan xuống hàng tin của Facebook.
- Video, voice và tệp vẫn hiển thị trong bong bóng như trước.
- Tắt lưu trữ, khóa kho, xóa kho hoặc đổi tài khoản sẽ đóng trình xem và thu hồi mọi URL ảnh.
- Trang *Bản lưu* của extension dùng cùng lưới và trình xem.
- Bộ nhớ: ảnh rời khỏi màn hình được giữ tối đa 24 MiB để quay lại nhanh, cũ nhất bị bỏ trước. Ảnh đang hiển thị tối đa 64 MiB; vẫn chỉ 2 lượt đọc cùng lúc.

**Chưa thử trên Facebook thật.** Bản sửa mới chỉ qua dữ liệu tổng hợp, chưa thử với tin nhận từ tài khoản khác.

## Bản 0.3.0: kho an toàn hơn, sao lưu, khóa mật khẩu và nhẹ hơn

Kết quả kiểm thử: [TEST_RESULTS.md](TEST_RESULTS.md). Danh sách việc và tình trạng từng mục: [TODO.md](TODO.md).

- **Đã thử trên Facebook thật** (tài khoản thử nghiệm, profile Chromium riêng, chỉ đoạn chat với chính tài khoản): 8/8 chu kỳ lưu → thu hồi → hiện lại trong bong bóng gốc, lịch sử sửa, khóa mật khẩu, tải lại trang.
- **Chỉ mới qua bài thử tổng hợp (fixture):** sticker, GIF, tệp, video, sao lưu và nhập, tìm kiếm, mẫu câu thu hồi ngoài EN/VI, hiệu năng.
- Mọi bản build đã qua `npm run verify` (98 unit test, 15 mục build/trình duyệt) và 5 vòng kiểm tra độc lập.

**Giữ dữ liệu**

- Khi kho đầy, **tin thường bị dọn trước**; tin đã thu hồi chỉ bị dọn khi không còn tin thường nào (và chính sách cho phép).
- Tin đã thu hồi được giữ đủ số ngày **tính từ lúc thu hồi**, không phải từ lúc lưu lần đầu.
- Một lượt ghi thất bại không còn bị bỏ: trang giữ lại và thử lại tối đa 3 lần (5 s, 20 s, 60 s), có giới hạn 128 tin và 64 MiB media. Mọi quan sát đến sau của cùng tin (bản sửa mới, thông báo thu hồi) xếp sau tin đang chờ và được ghi theo đúng thứ tự, nên bản đầy đủ hơn không bị mất và thu hồi vẫn tìm được bản lưu.
- **Sao lưu mã hóa** (trang *Sao lưu & khóa*): xuất ra một tệp `.pffbak` mã hóa AES-256-GCM bằng mật khẩu (PBKDF2 600.000 vòng). Nhập lại chỉ thêm tin chưa có, không ghi đè và không xóa gì để lấy chỗ. Tệp bị cắt, sửa, sai mật khẩu hoặc không phải tệp sao lưu thì không nhập gì; trường lạ trong tệp bị bỏ. Tệp đính kèm không đọc được bị bỏ riêng và được báo, tin nhắn vẫn được xuất. Không có gì được tải lên mạng.
- Nút yêu cầu trình duyệt **bảo vệ kho khỏi tự dọn** (`navigator.storage.persist()`); dung lượng trình duyệt báo cáo hiện ở trang Lưu trữ và trang Sao lưu & khóa.

**Thông tin trong bản lưu**

- **Lịch sử sửa:** giữ tối đa 5 bản trước của một tin, tính vào ngân sách kho.
- Lưu **tên người gửi** (từ tiêu đề hàng tin) và **nội dung trả lời**; chi tiết đến sau chỉ được bổ sung, không xóa cái đã có. **Mã người gửi và giờ gửi** được lưu khi trang có, nhưng trên Facebook thật hiện chưa lấy được: dữ liệu React quanh hàng tin không chứa chúng. Cần adapter dữ liệu (TODO mục 2.1).
- Trang bản lưu có bộ lọc *Đã thu hồi / Chưa thu hồi / Tất cả*, và **tìm kiếm trong toàn bộ kho** (gồm cả bản sửa cũ, tên người gửi), quét từng phần để không giữ worker quá lâu. Mục *Đã tự xóa* hiển thị nhưng bị khóa với nhãn **Đang phát triển**.
- Lưu thêm **sticker, GIF, tệp đính kèm** có liên kết trực tiếp (tối đa 8 MiB/tệp; tệp chỉ để tải về, luôn ở dạng `application/octet-stream`) và **video** (mặc định **tắt**, giới hạn riêng 1–64 MiB). Video chỉ tải khi bấm vào. Media giải mã trên trang được gửi sang worker theo từng phần 1 MiB, không còn chuỗi base64 cả tệp.

**Khóa bằng mật khẩu (tùy chọn, mặc định tắt)**

- Mã hóa chữ, tệp, tên người gửi, nội dung trả lời và lịch sử sửa. Mỗi tin có khóa AES riêng, bọc bằng một cặp khóa RSA; khóa riêng được bọc bằng mật khẩu và chỉ được mở trong `chrome.storage.session` (mất khi đóng trình duyệt).
- Khi đang khóa, **tin mới vẫn được lưu và niêm phong**. Bản sửa và tệp thêm vào tin đã lưu trước đó bị bỏ qua cho đến khi mở khóa. Bong bóng giữ nguyên thông báo thu hồi của Facebook cho đến khi mở khóa.
- Vẫn đọc được: mã tài khoản/hội thoại/tin, thời gian, loại và dung lượng tệp. Mỗi tin tốn thêm khoảng 0,5 KiB.
- Tin cũ được niêm phong dần trong nền ngay sau khi bật, tiếp tục khi mở lại trình duyệt. Trong lúc đó, một tin cũ chưa tới lượt mà bị sửa vẫn được ghi dạng thường rồi niêm phong sau.
- **Quên mật khẩu thì không mở được.** Cách duy nhất là *Xóa toàn bộ kho*, thao tác này cũng gỡ khóa.
- Một tin không mở được (dữ liệu hỏng) chỉ hiện là "không mở được", không làm hỏng danh sách, việc tìm kiếm hay sao lưu. Khi còn tin như vậy, việc tắt khóa dừng lại và giữ khóa để không để lại tin niêm phong mà không còn chìa. Tin không niêm phong được vì có tệp không đọc được sẽ được đếm và hiển thị.
- Nhập sao lưu đúng lúc khóa được bật/tắt thì lô đó được chuẩn bị lại theo trạng thái mới. Trang cài đặt chỉ cho chạy một thao tác sao lưu/khóa mỗi lúc.

**Nhẹ hơn trên tab Facebook** (số đo trong TEST_RESULTS)

- Không đọc lại hàng tin không đổi khi cuộn; quét sau khi cuộn dừng (tối đa 400 ms); hàng không nhận diện được không bị đọc lại mỗi lần cuộn. Một hàng được coi là đã đổi khi DOM, thuộc tính định danh hoặc props React của nó đổi, để danh sách ảo hóa tái sử dụng node cho tin khác không bị bỏ sót.
- Thay đổi chữ/ảnh chỉ được theo dõi quanh vùng chat có tin; cấu trúc trang vẫn theo dõi toàn bộ để không sót popup. Phía isolated chỉ theo dõi từng hàng đang hiển thị bản lưu, thay vì cả trang.
- Không dùng `innerText` (gây tính lại bố cục) khi nhận diện tin.
- Ảnh trên CDN đã lưu không bị tải lại, kể cả khi Facebook đổi chữ ký trong URL. Ảnh blob đã lưu cũng không bị gửi lại.
- Dọn kho chạy theo từng phần 256 tin và chỉ ghi lại tin thật sự thay đổi; tin mới vẫn được lưu xen giữa các phần.

**Ngôn ngữ**

- Thông báo lỗi dùng mã ổn định và được dịch EN/VI nơi hiển thị.
- Nhận diện câu thu hồi thêm tiếng Tây Ban Nha, Pháp, Đức, Ý, Bồ Đào Nha, Indonesia. **Các mẫu này chưa được đối chiếu trên Facebook thật**; chỉ EN/VI đã được kiểm.

Schema kho nâng từ 4 lên 5 (thêm chỉ mục), giữ nguyên dữ liệu cũ. Không thêm quyền extension.

**Cập nhật từ 0.2.0:** ghi đè mã mới vào đúng thư mục đang nạp (thư mục `dist` sau `npm run build`), bấm Reload extension ở `chrome://extensions`, rồi tải lại tab Facebook. Kho cũ được nâng cấp tự động, không mất dữ liệu.

## Bản 0.2.0: English / Tiếng Việt và logo Pito

- **English mặc định** cho cài đặt mới và cài đặt cũ chưa có trường ngôn ngữ. Nút **EN/VI** nằm cạnh nút giao diện hệ thống/sáng/tối ở cả trang cài đặt và popup; lựa chọn được lưu và đồng bộ giữa các cửa sổ.
- Dịch các trang, hộp xác nhận, thông báo lưu/lỗi, chẩn đoán, bộ đếm, ngày giờ và nhãn hỗ trợ đọc màn hình. Nội dung tin nhắn do người dùng gửi không được dịch. Đổi ngôn ngữ không ghi đè bản nháp giới hạn hoặc thay bộ phát voice đang chạy.
- Logo mới tham khảo nhận diện PitoNote do người dùng cung cấp: nền kem bo góc, bong bóng chat vàng và chữ P màu graphite. SVG gốc và PNG 16–512 px được dùng cho toolbar, danh sách extension, favicon, popup và cài đặt.
- Tài nguyên ngôn ngữ và logo đều bundle cục bộ. Không thêm quyền, không thay schema kho. Story vẫn mang nhãn **In development / Đang phát triển** và bị vô hiệu hóa.
- Nguồn logo: `extension/icons/logo.svg`. Bộ tệp tải riêng: `release/brand/`; hướng dẫn: `docs/brand-guidelines.md`.

## Bản sửa 0.1.9: popup trên thanh công cụ bị co hẹp

- Loại bỏ `max-width:100vw` gây vòng phụ thuộc khi Chrome tự tính kích thước popup. Đặt chiều rộng và chiều rộng tối thiểu 400 px ở phần tử HTML gốc; body theo chiều rộng đó. Chiều cao tối thiểu 584 px tránh cuộn thừa do làm tròn ở các mức scale.
- Đã tái hiện lỗi bằng **popup thật qua Chrome Action**: bản cũ chỉ rộng 174 px, cột chữ khoảng 9,7 px. Bản sửa rộng 400 px, cột chữ ít nhất 250 px, trạng thái bình thường không cần cuộn.
- Thêm `npm run test:popup`: mở/đóng popup thật, không ép viewport như tab thông thường; kiểm tra sáng/tối và lưu công tắc sau khi đóng. Đã thử 12 lượt qua Chromium 141/156 và các mức scale 100/125/150%.
- Không thay đổi logic kho hoặc cơ chế lưu cài đặt. Cập nhật vào cùng thư mục đang dùng và Reload extension; không gỡ extension.

## Bản sửa 0.1.8: cài đặt bền vững và giao diện mới

- **Công tắc tự lưu ngay**. Không còn phải bấm Lưu sau khi bật/tắt trong popup. Đã tái hiện lỗi cũ bằng bài thử đóng popup ngay sau khi đổi, rồi xác nhận bản sửa giữ đúng giá trị.
- Cấu hình nằm trong `chrome.storage.local`. Background lưu từng patch tuần tự, hợp nhất với trạng thái mới nhất, không ghi đè các trường khác bằng bản cấu hình cũ từ cửa sổ khác. Khởi tạo/nâng cấp dùng cùng hàng đợi; revision ngăn phản hồi cũ thay thế cấu hình mới.
- Facebook chờ đọc xong cấu hình đã lưu mới bật tính năng. Có thử lại khi không lấy được cấu hình, không tự bật mặc định trong lúc chờ. Popup/options/tab đang mở được đồng bộ; đổi giao diện hoặc giữ ô nhập không vẽ lại các bản tin/phát lại voice.
- **Ngân sách, số tin và số ngày** có nút **Áp dụng giới hạn** riêng. Thay đổi chưa áp dụng được ghi rõ, vì hạ giới hạn có thể gây dọn dữ liệu.
- Dựng lại hoàn toàn popup và trang cài đặt: Tổng quan, Lưu trữ, Bản lưu, Chẩn đoán; giao diện hệ thống/sáng/tối, công tắc thật, xác nhận dọn tệp, điều hướng bàn phím và bố cục màn hình nhỏ. Mã tài khoản/hội thoại nằm trong phần mở rộng của bản lưu.
- **Chặn đã xem story: Đang phát triển**. Công tắc bị vô hiệu hóa; cấu hình cũ `blockStory=true` cũng không bật chặn. Fetch/XHR của trang được giữ nguyên native. Facebook vẫn ghi nhận xem story bình thường.
- Nghiên cứu trước khi dựng giao diện: cách chia mục của Linear, workflow extension của Bitwarden, switch của Fluent 2, Chrome Storage/Popup và WAI. Chi tiết nguồn và quyết định nằm trong [UI_RESEARCH.md](UI_RESEARCH.md). Icon Lucide được bundle cục bộ, kèm giấy phép; không tải font/icon/script từ CDN khi chạy.

Sau khi cập nhật vào **cùng thư mục extension đang dùng**, bấm Reload extension, rồi tải lại Facebook. Không gỡ/cài lại hoặc nạp sang thư mục khác nếu muốn giữ nguyên kho và cấu hình. Xem kết quả kiểm thử thật/giả lập tách biệt trong [TEST_RESULTS.md](TEST_RESULTS.md).

## Bản sửa 0.1.7: quản lý kho, voice chưa nghe và album ảnh

- Nhập ngân sách riêng từ **2–8192 MiB**, số tin tối đa và thời gian lưu **0–3650 ngày**. 0 ngày tắt dọn theo tuổi; giới hạn dung lượng/số tin vẫn áp dụng. Không xin quyền `unlimitedStorage`; dung lượng thực tế còn phụ thuộc quota của trình duyệt.
- Tắt **Cho phép tự dọn tin đã thu hồi** để bảo vệ toàn bộ các bản ghi này, gồm ảnh và voice. Nếu phần được bảo vệ không còn chỗ cho tin mới, kho **giữ nguyên tin được bảo vệ, dừng lưu mới và báo đầy**. Hạ ngân sách thấp hơn phần được bảo vệ cũng không xóa phần đó. Tăng ngân sách/lưu lại cấu hình hoặc chủ động dọn kho để thử tiếp tục. Mặc định giữ chính sách cũ: cho phép tự dọn cả tin thu hồi; bạn có thể tắt công tắc này.
- Tuổi ảnh và voice có thể đặt riêng. **Dọn riêng ảnh / Dọn riêng voice** có bộ lọc số ngày và xác nhận; mặc định bỏ qua tệp trong tin đã thu hồi. Muốn xóa cả tệp được bảo vệ phải chọn rõ trong bảng xác nhận. Giữ chữ và loại tệp còn lại; tệp đã dọn không tự được tải lại cho cùng mã tin.
- **Tự tải voice để lưu**: với voice đang hiển thị, extension gọi bộ tải của Facebook, lấy binary sau khi Facebook giải mã và chặn việc bắt đầu phát âm thanh. Kiểm tra kho trước khi tải, bỏ qua voice đã lưu/đã dọn hoặc kho đã đầy. Hàng chờ tối đa 16, một tác vụ tại một thời điểm, tối đa hai lần thử cho một hàng. Không ghi microphone. Có công tắc tắt và bộ đếm thành công/thất bại. Đây vẫn phụ thuộc giao diện/bộ tải của Facebook; waveform không chứng minh đã có binary, và voice thu hồi trước khi lưu xong vẫn có thể mất.
- Album phục hồi hiển thị **một ảnh trong một bong bóng Facebook**, có nút ảnh trước/sau và số thứ tự bên dưới. Đọc một ảnh đang chọn vào RAM, hủy URL cũ khi chuyển; không tải đồng thời cả album. Lưu tối đa **20 tệp/tin**, vẫn giới hạn **8 MiB/tệp, 16 MiB/tin**; album lớn có thể chỉ lưu được một phần. Giữ thứ tự và ghép các ảnh tải về ở những lần quan sát khác nhau.
- Không đổi schema 4, không xóa kho cũ và không thêm quyền extension. Chỉ chặn xem story; request đánh dấu đọc tin nhắn vẫn đi qua.

Đã thử voice không bấm nghe và album hai ảnh bằng tài khoản phụ, self chat riêng: binary được commit trước thu hồi, ảnh giải mã/voice phát được từ bản lưu. Kết quả tự động và phạm vi kiểm chứng thật nằm trong [TEST_RESULTS.md](TEST_RESULTS.md).

## Bản sửa 0.1.6: emoji, ảnh và tin nhắn thoại

- Đọc nội dung Unicode từ `alt` của ảnh emoji, gồm emoji đơn, ghép gia đình, cờ, màu da và keycap. Hiển thị lại emoji trong bong bóng thu hồi, cỡ lớn hơn chữ thường.
- Lưu **dữ liệu ảnh** mà trình duyệt đã tải, không chỉ URL. Ảnh trong chat có thể là bản xem trước; không cam kết ảnh gốc/HD nếu Facebook chưa cung cấp bản đó trên trang.
- Lưu **voice** từ bộ phát Messenger khi người dùng tải/phát trên web. Với E2EE, âm thanh thường là Blob được tạo ngoài DOM: nhận đúng bộ phát của hàng vừa được người dùng chọn, đọc dữ liệu và ghi vào kho. Voice chưa tải/phát trên web trước khi thu hồi có thể chưa có dữ liệu để lưu.
- Không lưu video, ảnh thumbnail video, sticker, avatar hoặc tệp đính kèm khác. Không ghi nhầm nhãn Sent/thời lượng phát thành tin nhắn.
- Binary ảnh/voice nằm trong cùng bản ghi IndexedDB dưới dạng Blob; giữ cùng ngân sách 32 MiB / 20.000 tin / 30 ngày mặc định. Tối đa **8 MiB/tệp**, **4 tệp/tin**, **16 MiB/tin**. Xóa/hết hạn bản ghi cũng xóa binary liên quan; tệp quá giới hạn bị bỏ qua.
- Khi thu hồi, ảnh và bộ phát voice nằm trong bong bóng gốc của Facebook. Dữ liệu được đọc từ kho theo chunk 192 KiB, không phụ thuộc URL cũ. Giữ nguyên bộ phát đang chạy khi đổi alias; URL blob để hiển thị được thu hồi khi hàng bị tháo/tắt tính năng/xóa kho; giới hạn cache hiển thị 32 MiB và 2 lượt đọc cùng lúc.
- Thêm quyền host giới hạn cho `*.fbcdn.net` và `*.fbsbx.com` để tải media qua background. Không thêm quyền cookies, debugger, webRequest hay microphone; không chạy content script trên các CDN này.

Đã kiểm chứng gửi → lưu → thu hồi → hiển thị trên Facebook thật bằng tài khoản phụ cho emoji, ảnh và voice; ảnh giải mã được, voice phát được, SHA-256 khớp với dữ liệu trong kho cả sau reload. Xem [TEST_RESULTS.md](TEST_RESULTS.md).

## Bản sửa 0.1.5: nối đúng các bản ghi gỡ/chèn riêng

- Log từ lượt thu hồi trên Messenger điện thoại cho thấy Facebook phát `removeChild` và `insertBefore` thành hai MutationRecord riêng, có thể xen kẽ thay đổi heading/trạng thái của tin bên cạnh. Bài tổng hợp của 0.1.4 dùng một lần `replaceWith` nên chưa bao phủ trường hợp này.
- Ghép theo cùng phần tử cha và đúng hai đối tượng sibling trước/sau trong MutationRecord, chỉ khi có duy nhất một hàng cũ và một hàng mới trong liên kết đó. Vẫn kiểm tra tài khoản, metadata và thay đổi vùng cuộn; không ghép bằng số thứ tự hàng hoặc đoán từ nội dung trùng nhau.
- Thêm chẩn đoán trên bảng trạng thái: **Bản lưu đang hiển thị**, **Có bản lưu, chờ bong bóng**, **Chưa có bản lưu khớp mã tin**. Mục cuối có thể do chưa ghi được tin hoặc không nối được mã mới; không đồng nghĩa chắc chắn tin chưa từng được quan sát.
- Giữ cách thay chữ trực tiếp trong bong bóng Facebook, giới hạn bộ nhớ và schema 4. Chặn đã xem tin nhắn tiếp tục được gỡ, chỉ giữ story.

Bài hồi quy theo dạng gỡ/chèn riêng thất bại trên 0.1.4 và đạt sau sửa. Đã thử điện thoại thật bằng tài khoản phụ: người dùng thu hồi chung 12 tin trong Messenger, web phục hồi đủ 12/12 trước reload và 12/12 sau reload; từng mã native khớp đúng ID/aliases trong kho. Kết quả chi tiết nằm trong [TEST_RESULTS.md](TEST_RESULTS.md).

## Bản sửa 0.1.4: thu hồi nhiều tin và chỉ chặn xem story

- Ghép riêng từng cặp hàng bị Facebook thay thế trong cùng một lượt cập nhật DOM, kể cả nhiều tin có cùng nội dung/thời gian. Không gộp mọi lần thay thế dưới cùng phần tử cha thành một cặp duy nhất.
- Bridge chỉ gửi batch tiếp theo sau khi background xử lý batch trước. Khi hàng chờ đầy, bộ nhận diện giữ việc cần làm và quét tiếp bằng con trỏ DOM; không bỏ tin cũ để lấy chỗ cho tin mới. RAM vẫn có giới hạn.
- Giữ phản hồi bản lưu nếu nó đến trước lúc Facebook dựng xong chữ thu hồi; chèn khi bong bóng sẵn sàng. Các lượt dựng lại nhiều bong bóng được xử lý nối tiếp từng nhóm.
- Đã bỏ tính năng chặn đã xem **tin nhắn**, gồm công tắc, cấu hình cũ, bộ lọc MQTT/WebSocket và nhận diện request đánh dấu đọc. WebSocket không còn bị extension bọc lại. Chỉ giữ chặn đã xem **story**.
- Không thay schema kho, không xóa bản lưu, không thêm quyền.

Bài hồi quy mới: ghi đủ 384 tin với background phản hồi chậm, thu hồi đồng thời 192 tin không liền nhau, kiểm tra đúng nội dung trước/sau reload và tình huống chữ thu hồi xuất hiện trễ. Các bài này dùng dữ liệu tổng hợp, tách biệt với 3 chu kỳ self chat trên Facebook thật. Xem [TEST_RESULTS.md](TEST_RESULTS.md).

## Bản sửa 0.1.3: dùng bong bóng thu hồi của Facebook

- Thay nội dung thông báo thu hồi bằng văn bản đã lưu ngay trong bong bóng gốc. Không tạo thẻ, shadow root, viền màu, badge hoặc khối thông tin riêng.
- Giữ nguyên phần tử, text node, class, style, viền, màu và chữ nghiêng của Facebook. Không sửa nút thao tác, tên người gửi hoặc trạng thái gửi.
- Rê chuột lên nội dung để xem tooltip “Đã thu hồi · Bản lưu từ PitoFacebookFixer”. Có mô tả hỗ trợ trình đọc màn hình; không thêm dòng nhãn trong chat.
- Khi Facebook viết lại nội dung, áp dụng lại bản lưu đúng mã tin. Khi tắt tính năng hoặc xóa kho, trả lại thông báo thu hồi gốc; không ghi đè thay đổi mới của Facebook.
- Bộ nhận diện không coi phần chữ extension vừa phục hồi là một tin nhắn mới để ghi vào kho.

Đã kiểm chứng lại 3 chu kỳ trên Facebook thật bằng tài khoản thử nghiệm riêng và kiểm tra sau reload. Xem [TEST_RESULTS.md](TEST_RESULTS.md).

## Bản sửa 0.1.2: ghi dữ liệu và khóa tin E2EE

- Kiểm tra `MessageSender` theo extension ID và URL/origin xác thực do trình duyệt cung cấp; không bắt buộc trường `frameId` tùy chọn phải bằng 0. Vẫn từ chối nguồn ngoài danh sách và không cho content script gọi API quản trị kho. Lỗi nguồn có mã chẩn đoán thay vì chỉ báo “Trang không được hỗ trợ”.
- Tách đúng nội dung khi Facebook đặt nhãn “Sent”, “Delivered” hoặc trạng thái khác trong cùng hàng. Đối chiếu lá nội dung với nhãn truy cập của hàng, bỏ heading tên người gửi; không chọn nội dung theo vị trí hàng.
- Chuẩn hóa ID số tạm của Messenger và dạng ID được thêm tiền tố sau khi máy chủ xác nhận, tránh ghi trùng cùng một tin.
- Theo dõi thay đổi mã khi một hàng tin đã quan sát chuyển sang thu hồi. Chỉ ánh xạ khi còn đúng phần tử/article đang theo dõi, hoặc một cặp hàng bị thay thế duy nhất dưới cùng phần tử cha trong cùng lượt cập nhật DOM; tài khoản và metadata thời gian/người gửi phải khớp, không có chuyển vùng cuộn chưa được quét lại.
- Ánh xạ mã tombstone nằm cùng bản ghi, tối đa 4 mã phụ mỗi tin; index phục vụ đọc lại sau khi reload. Xóa/hết hạn bản tin cũng xóa ánh xạ, không có kho ánh xạ tăng vô hạn riêng. Nếu không có mối liên hệ đủ rõ, bỏ qua thay vì đoán theo tên hoặc nội dung.
- Chèn lại hộp bản lưu nếu Facebook dựng lại nội dung hàng và xóa hộp extension. Kiểm tra lại mã tin, tài khoản, dấu thu hồi và trạng thái tính năng trước khi chèn.
- Schema IndexedDB hiện là 4, nâng cấp giữ dữ liệu cũ. Không bổ sung quyền extension.

Đã kiểm chứng 3 chu kỳ gửi → ghi IndexedDB → thu hồi → hiển thị bản lưu có nhãn trên Facebook thật trong self chat của tài khoản thử nghiệm riêng, và hiển thị lại sau reload. Đây chưa phải kiểm chứng tin nhận từ tài khoản khác hoặc trạng thái đã xem. Kết quả chi tiết: [TEST_RESULTS.md](TEST_RESULTS.md).

Xem [QA.md](QA.md) và chạy `npm run verify` để kiểm tra hồi quy, 5 vòng browser test, giới hạn kho và đóng/mở trình duyệt. Kết quả fixture và Facebook thật được báo cáo riêng. Tuyệt đối không dùng Facebook chính của người dùng làm môi trường kiểm thử.

## Bản sửa 0.1.1: popup Facebook không ghi được tin

Đã đối chiếu DOM trên Facebook thật: popup dùng `role="log"`, các hàng có `data-message-id` và `data-scope="messages_table"`; tên người gửi nằm trong heading có `dir="auto"`. Bản 0.1.0 đòi hỏi mã hội thoại theo cấu trúc chưa khớp popup và tính heading vào các ứng viên nội dung, khiến tin bị bỏ qua. Các kiểm thử ban đầu chỉ dùng fixture đơn giản nên chưa bắt được trường hợp này.

0.1.1 bổ sung:

- Nhận vùng `role="log"`, bỏ tên người gửi/heading khi lấy nội dung.
- Lấy hội thoại từ tiền tố ID của tin E2EE; nếu tin có ID Facebook toàn cục nhưng không có thread ID, vẫn ghi theo ID thật, không đoán theo tên chat/vị trí. Index theo tài khoản + mã tin giúp nối bản lưu giữa popup và trang messages khi chỉ một bên có thread ID.
- Nhận cả “đã xóa/xoá một tin nhắn”, “đã thu hồi” và các biến thể tiếng Anh.
- Dự phòng mã tài khoản qua module `CurrentUser`/`CurrentUserInitialData` của Facebook nếu không đọc được `c_user` từ trang. Không thêm quyền cookies.
- Bộ đếm kho cập nhật theo sự kiện ghi; trạng thái hiển thị số batch đã ghi và lý do bỏ qua tin.
- Nâng schema IndexedDB từ 1 lên 2 mà giữ dữ liệu cũ; giữ nguyên quyền của extension.

Đã đạt 18 unit test và browser test với mẫu DOM popup trên, gồm trường hợp không đọc được cookie nhưng nhận diện được viewer từ module. Việc đối chiếu trang thật là đọc cấu trúc DOM, chưa phải thử gửi và thu hồi tin trên tài khoản thật bằng bản mới.

**Cập nhật lên 0.1.6:** nếu đang nạp thư mục `dist` của dự án, chỉ cần vào `chrome://extensions`, bấm nút tải lại trên thẻ PitoFacebookFixer rồi tải lại tab Facebook. Nếu đang dùng thư mục giải nén ZIP riêng, ghi đè file của ZIP 0.1.6 vào đúng thư mục đã nạp, sau đó làm hai bước tải lại trên. Không cần gỡ extension hay xóa kho. Mở popup và kiểm tra footer hiển thị **0.1.6**; “Tin đã quan sát”, “Batch đã ghi thành công” và “Tin đang lưu” cần tăng khi trang có tin văn bản nhận diện được. Cần tải lại tab để bỏ hook chặn đã xem tin nhắn của phiên bản cũ đang chạy trên trang.

## Cài ngay

1. Mở `chrome://extensions` hoặc `edge://extensions`.
2. Bật **Developer mode / Chế độ dành cho nhà phát triển**.
3. Chọn **Load unpacked / Tải tiện ích đã giải nén**, chọn thư mục `dist` trong dự án này.
4. Tải lại các tab Facebook một lần. Mở biểu tượng extension để xem trạng thái; chọn **Cài đặt & bản lưu** để thay đổi giới hạn kho.

Nếu dùng file ZIP phát hành, giải nén vào một thư mục cố định rồi chọn thư mục chứa `manifest.json`. Không xóa thư mục đó khi còn dùng extension. Khi cập nhật, giữ nguyên thư mục cài để giữ ID và kho cục bộ của bản unpacked.

## Các phần đã hiện thực

| Chức năng | Cách hoạt động | Giới hạn |
|---|---|---|
| Lưu và hiển thị tin thu hồi — một tính năng | Nhận diện ID tài khoản/cuộc trò chuyện/tin; lưu văn bản/emoji/ảnh/voice/sticker/GIF/tệp và video tùy chọn, lịch sử sửa, người gửi; phục hồi trong bong bóng thu hồi, có tooltip nguồn bản lưu | Chỉ ghi binary đã tải/nhận diện; tự tải voice đang hiển thị khi được hỗ trợ; ảnh có thể là preview; chỉ bắt được tin đã hiện trên tab đang mở, không có lịch sử trong nền |
| Sao lưu và khóa | Xuất/nhập tệp mã hóa; khóa kho bằng mật khẩu tùy chọn | Quên mật khẩu thì không mở được; khi khóa, bản sửa của tin cũ bị bỏ qua |
| Giữ ô soạn | Chặn lời gọi focus sang ô chat khác khi đang gõ; khôi phục focus khi cần | Có thời hạn giữ 30 giây sau thao tác gõ; click, Tab, Escape chủ động sẽ nhả giữ; cần kiểm tra thêm với bộ gõ thật |
| Hạn chế Facebook tự làm mới | Hủy một số điều hướng reload/reset về trang chủ; giữ nguyên visibility/focus để chat nổi nhận tín hiệu đọc tin | Ngoài màn hình messages; không thay đổi cơ chế bỏ tab khỏi RAM; không ngăn mọi kiểu dựng lại bảng tin |
| Chặn đã xem story | Đang phát triển, tạm vô hiệu hóa | Facebook vẫn ghi nhận lượt xem; fetch/XHR giữ native, kể cả cài đặt cũ đã bật |

Các tính năng đã hỗ trợ mặc định bật khi chưa có lựa chọn lưu trước đó; story luôn tắt. Bảng trạng thái hiển thị số lượt quan sát/chặn. Khi trang khởi động, các bộ can thiệp chờ cấu hình đã lưu trước khi hoạt động; không tự bật mặc định trong lúc chờ hoặc khi đọc cấu hình thất bại.

Đây là mã viết mới, tham khảo phạm vi tính năng và cơ chế trong bản J2TEAM đang phân phối. Không đóng gói mã hay tài sản J2TEAM. Không thay đổi tùy chọn read-receipt cấp tài khoản của Meta; tắt extension sẽ ngừng can thiệp, sau khi tải lại tab.

## Một kho duy nhất cho tính năng tin thu hồi

Kho nằm trong **IndexedDB thuộc origin của extension**, không phải `window.localStorage` của Facebook. `chrome.storage.local` chỉ lưu cấu hình. Các lý do chọn IndexedDB:

- Ghi từng bản tin bằng transaction, không đọc/ghi lại một JSON chứa toàn bộ lịch sử.
- Khóa `[account, thread, messageId]` tránh trùng và tránh lấy nhầm cuộc trò chuyện/tài khoản.
- Index theo hạn lưu và thời điểm ghi cho phép dọn tin bằng cursor; không tải toàn bộ lịch sử vào RAM.
- Nội dung từ 1 KiB trở lên được thử nén gzip bằng API trình duyệt; chỉ dùng bản nén nếu nhỏ hơn. Không cần thư viện runtime.
- Tin sửa hiển thị bản mới nhất và giữ tối đa 5 bản trước; tin đã xác nhận thu hồi không bị ghi đè bởi placeholder.
- Lần xem lại không kéo dài thời gian lưu. Không suy luận thu hồi chỉ vì một phần tử biến mất khỏi DOM khi cuộn.

Giới hạn mặc định áp dụng chung cho mọi tài khoản trong extension:

- **32 MiB ngân sách dữ liệu tính toán**, bao gồm nội dung nén và phần dự phòng cho metadata/index.
- **20.000 tin**.
- **30 ngày** tính từ lần đầu extension ghi nhận; với tin đã thu hồi, tính từ lúc phát hiện thu hồi.
- **16.000 đơn vị UTF-16 mỗi tin**; tin dài hơn được cắt và gắn nhãn rút gọn.

Khi vượt giới hạn dung lượng hoặc số tin, xóa tin thường cũ nhất trước, rồi mới đến tin thu hồi, đến dưới 95% cả hai giới hạn nếu có thể. Chính sách **Cho phép tự dọn tin đã thu hồi** quyết định các tin này có bị dọn hay được bảo vệ; mặc định vẫn cho phép dọn như bản cũ. Phần được bảo vệ vượt ngân sách sẽ được giữ và kho ngừng lưu mới. Hết hạn thì tự xóa bản ghi đủ điều kiện; dọn khi ghi, mở bảng cài đặt, khởi động trình duyệt và qua alarm mỗi 30 phút. Tuổi riêng của ảnh/voice được kiểm tra mỗi 30 phút và khi lưu cấu hình. Trình duyệt đóng thì việc dọn tiếp tục ở lần mở sau.

Khi gặp lỗi quota, thử dọn thêm và ghi lại một lần; lỗi còn tồn tại được báo ở trạng thái tab. Không yêu cầu `unlimitedStorage`.

**Không thể giữ tất cả tin vĩnh viễn mà dung lượng cố định.** Giới hạn trên kiểm soát dữ liệu logic; file IndexedDB thực tế còn phần quản lý, journal và cơ chế cấp phát/tái sử dụng của trình duyệt. Không hứa file trên đĩa luôn chính xác dưới 32 MiB hoặc thu nhỏ ngay sau khi xóa. RAM cũng có giới hạn: MAIN giữ tối đa 128 quan sát chờ gửi, 64 tin mỗi batch và chỉ một batch đang chờ phản hồi; isolated world có tối đa 2 batch chờ xử lý (để hỗ trợ đổi cấu hình khi batch cũ chưa xong). Bộ nhận diện giữ tối đa 256 hàng DOM, dùng TreeWalker quét tiếp phần còn lại. Nhóm vẽ lại tối đa 64 hàng rồi quét tiếp nếu cần. Không giữ toàn bộ lịch sử trong Map; cache theo hàng DOM dùng WeakMap.

## Hiển thị bản lưu

Extension thay chữ “đã thu hồi/xóa một tin nhắn” bằng nội dung đã ghi, ngay trong bong bóng viền/chữ nghiêng sẵn có của Facebook. Không có hộp riêng. Tooltip khi rê chuột ghi nguồn bản lưu và thời điểm lưu; thông tin đầy đủ của bản ghi vẫn có trong trang cài đặt extension.

Ảnh đã lưu hiện thành lưới ngay trong bong bóng đó. Nhấn một ảnh để mở trình xem toàn màn hình: phóng to, kéo và chuyển giữa các ảnh của cùng tin. Video, voice và tệp hiện bên dưới lưới. Phần hiển thị media nằm trong shadow DOM, nên không bị tính là nội dung tin và CSS của Facebook không tác động tới nó.

“Phát hiện thu hồi” là thời điểm extension quan sát được, không nhất thiết là thời điểm chính xác người gửi nhấn thu hồi. Tải lại trang vẫn có thể phục hồi nếu Facebook còn cung cấp đúng ID và kho chưa dọn bản tin đó. Nếu không nhận diện được ID hoặc vùng chữ thu hồi rõ ràng, extension bỏ qua thay vì đoán theo nội dung/vị trí hoặc thay cả hàng chat.

## Dữ liệu và quyền

- Không backend, analytics, mã từ CDN hay lưu khóa đăng nhập. Không tải lịch sử bằng API riêng, không lấy token.
- Chỉ chạy trên `www.facebook.com`, `web.facebook.com`, `www.messenger.com`, `messenger.com` qua HTTPS.
- Chỉ xin `storage`, `alarms`, host Facebook/Messenger và CDN `*.fbcdn.net`, `*.fbsbx.com`. Không xin cookies, debugger, webRequest, unlimitedStorage, microphone hoặc quyền mọi website.
- Đọc mã tài khoản từ `c_user` hoặc module nhận diện viewer của Facebook để phân tách dữ liệu; không lưu toàn bộ cookie.
- Mặc định kho chưa mã hóa: ai dùng được profile trình duyệt và trang cài đặt extension có thể đọc bản lưu. Bật *Khóa bằng mật khẩu* để mã hóa nội dung (xem phần 0.3.0 ở trên để biết phần nào vẫn đọc được).
- **Giới hạn đã biết:** script của chính trang Facebook chạy cùng "MAIN world" với phần nhận diện, nên về nguyên tắc có thể giả một quan sát và khiến extension hiện một bản lưu của tin có mã mà trang đã biết, đồng thời đánh dấu tin đó là đã thu hồi trong kho. Không chặn hoàn toàn được vì trang kiểm soát DOM; extension vẫn kiểm tra tài khoản, mã tin và khóa hàng trước khi hiển thị. Các thao tác quản trị kho (xem danh sách, xóa, sao lưu, khóa) chỉ mở cho trang của extension.
- Nội dung được gán vào dữ liệu text node hiện có; không phân tích hay thực thi HTML từ tin nhắn.
- Có nút xóa toàn bộ kho kèm xác nhận trong cài đặt (cũng gỡ khóa mật khẩu). Gỡ extension cũng xóa kho; hãy xuất bản sao lưu nếu muốn giữ.
- Khi chuyển tài khoản, bản lưu gửi về chỉ được hiển thị nếu mã tài khoản và khóa hàng hiện tại còn khớp.

## Phát triển và kiểm thử

Yêu cầu Node.js 20+, npm. Python 3 chỉ dùng nếu đóng ZIP bằng script package.

```powershell
npm ci
npm run build
npm test
npx playwright install chromium
npm run test:browser
npm run package
```

`npm run check` chạy unit test, build và browser test theo thứ tự. `npm run verify` chạy toàn bộ: unit test, build, 5 vòng tích hợp trên Chromium 141/156, ghi liên tục, thu hồi hàng loạt, media, chính sách kho, cài đặt, song ngữ, tính năng 0.3.0 (`tests/features-browser.mjs`), nhận diện dưới các tối ưu (`tests/adapter-browser.mjs`) và popup thật.

So sánh hiệu năng (dữ liệu tổng hợp): `node tests/perf-browser.mjs`. Biến môi trường: `PFF_PERF_VARIANTS="none,baseline=<thư mục dist cũ>,current=dist"`, `PFF_PERF_ROUNDS`, `PFF_PERF_SECONDS`, `PFF_PERF_ARCHIVE`. Kết quả ghi vào `test-results/perf/`. Cách kiểm thử trên Facebook thật bằng tài khoản thử nghiệm: xem [QA.md](QA.md). Runtime extension không cần Node hay Python. Dependency dùng phiên bản chốt trong `package-lock.json`.

Unit test dùng fake IndexedDB để kiểm tra nén, phân tách tài khoản, sửa tin, hết hạn, giới hạn dung lượng/số tin sau 1.200 lần ghi, phân trang cùng timestamp, không ghi khi tắt và nhận diện request story. Browser test nạp extension thật vào **profile Chromium thử nghiệm riêng**, chặn toàn bộ kết nối đến Facebook bằng trang fixture. Không đăng nhập, không đọc hay gửi tin qua tài khoản thật. Ảnh kiểm tra giao diện nằm trong `test-results/`. `npm run test:bulk` kiểm tra thu hồi hàng loạt và phản hồi kho chậm; bài này cũng chạy trong `npm run verify`.

**Browser test trên fixture không chứng minh tương thích Facebook đang triển khai cho tài khoản của bạn.** Phần tích hợp dựa vào props/module/protocol nội bộ cần được hiệu chỉnh khi Meta thay đổi. Bản này không sửa cài đặt tài khoản hay gửi tin thử cho người khác.

Quy trình kiểm tra thực tế sau khi cài:

1. Mở cài đặt, kiểm tra “Đã kết nối bộ can thiệp” và “Tin đã quan sát” tăng khi mở một cuộc trò chuyện. Nếu không tăng, adapter hiện tại chưa nhận diện được giao diện đó.
2. Dùng cuộc trò chuyện thử có người tham gia biết trước: nhận tin văn bản, chờ kho tăng, thu hồi và kiểm tra nội dung xuất hiện trong bong bóng gốc; rê chuột xem tooltip, tải lại rồi kiểm tra lại.
3. Đang gõ một đoạn tiếng Việt thì để popup khác xuất hiện; kiểm tra chữ và con trỏ vẫn ở ô cũ. Kiểm tra click/Tab chuyển được.
4. Rời tab bảng tin vài phút rồi quay lại, kiểm tra vị trí/bài đang đọc; F5 và click điều hướng vẫn phải hoạt động.
5. Story đang phát triển và không chặn lượt xem. Chỉ thử hiệu quả ẩn lượt xem khi tính năng được bật lại ở bản phát hành sau.

## Cấu trúc mã

- `src/archive.js`: IndexedDB, nén, chống trùng, lịch sử sửa, hạn lưu, dọn kho theo phần, tìm kiếm và niêm phong.
- `src/vault.js`, `src/keys.js`: khóa bằng mật khẩu và nơi giữ khóa trong phiên.
- `src/backup.js`: định dạng tệp sao lưu mã hóa, xuất và nhập.
- `src/adapter.js`: đọc hàng tin nhắn từ DOM/props React với ID ổn định.
- `src/media.js`, `src/media-dom.js`: kiểm tra loại/giới hạn tệp, emoji, tải voice không phát.
- `src/media-render.js`: đọc tệp từ kho (thử lại, dùng chung một lượt đọc cho mọi chỗ hiển thị), lưới ảnh trong bong bóng, trình xem phóng to/chuyển ảnh.
- `src/guards.js`: giữ focus và hạn chế tự làm mới.
- `src/protocol.js`: nhận diện request story dành cho nghiên cứu/hồi quy; hiện không nối vào hook runtime.
- `src/main.js`: các hook chạy trong MAIN world từ document_start.
- `src/content.js`: cầu nối isolated world, giao tiếp background, chèn bản lưu.
- `src/background.js`: kiểm tra nguồn yêu cầu, tuần tự hóa ghi và alarm.
- `src/ui.js`, `extension/popup.html`, `extension/options.html`, `extension/ui.css`: popup riêng, cài đặt, giao diện sáng/tối và bản lưu phân trang.
- `dist/`: extension có thể nạp trực tiếp, tạo bằng build.

## Nguồn nghiên cứu

- [J2TEAM Security trên Chrome Web Store](https://chromewebstore.google.com/detail/j2team-security/hmlcjjclebjnfohgmgikjfnbmfkigocc). Đối chiếu gói 2.4.3 từ dịch vụ cập nhật Chrome: visibility/focus guard; LightSpeed task 21; cơ chế native read-receipt setting. Bản Pito không áp dụng cơ chế đổi setting cấp tài khoản.
- [Repo J2TEAM công khai đã archive](https://github.com/J2TEAM/J2TEAM-Security). Repo này khác gói đang phân phối; không dùng làm bằng chứng tương thích hiện tại.
- [Chrome: storage và cookies trong extension](https://developer.chrome.com/docs/extensions/develop/concepts/storage-and-cookies).
- [Chrome Storage API](https://developer.chrome.com/docs/extensions/reference/api/storage).
- [Chrome: cross-origin network requests](https://developer.chrome.com/docs/extensions/develop/concepts/network-requests).
- [Chrome: message passing và JSON serialization](https://developer.chrome.com/docs/extensions/develop/concepts/messaging).
- [MDN: Navigation navigate event](https://developer.mozilla.org/en-US/docs/Web/API/Navigation/navigate_event).
- [Meta: giải thích mã hóa đầu cuối Messenger](https://about.fb.com/news/2024/03/end-to-end-encryption-on-messenger-explained/).
- [Playwright: kiểm thử extension](https://playwright.dev/docs/chrome-extensions).

- Nghiên cứu các cách bắt và khôi phục tin khác (tầng dữ liệu, media, tin tự xóa): [docs/message-recovery-research.md](docs/message-recovery-research.md) và phần 2 của [TODO.md](TODO.md).

Tệp tải về để nghiên cứu nằm trong `.research`, được bỏ qua khi đóng gói.
