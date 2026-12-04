# Agent Studio

Văn phòng ảo 3D cho đội AI agents cá nhân. Bạn giao một việc, **agent điều phối** lập kế hoạch và chia việc cho các agent chuyên môn. Các agent làm song song hoặc lần lượt, đọc được kết quả của nhau, và bạn thấy từng người làm việc ngay trong văn phòng. Cuối cùng agent điều phối gom tất cả thành một bản bàn giao.

## Chạy thử

```bash
npm install          # cần Node.js 22.13 trở lên
npm run dev          # mở http://localhost:5173
```

Không có khóa API thì app chạy ở **chế độ Demo**: các agent giả lập để bạn xem giao diện và luồng làm việc.

### Chạy thật: chọn Claude hoặc Gemini

```bash
cp .env.example .env
npm run dev
```

| Muốn dùng | Điền vào `.env` |
|---|---|
| **Claude** | `ANTHROPIC_API_KEY=...` (lấy ở https://platform.claude.com) |
| **Gemini** | `STUDIO_PROVIDER=gemini` và `GEMINI_API_KEY=...` (lấy ở https://aistudio.google.com/apikey, có hạn mức miễn phí) |

Nhãn góc phải bảng điều khiển cho biết đang chạy bằng gì ("Claude · Live" hoặc "Gemini · Live"). Với Gemini, chỉ một khóa `GEMINI_API_KEY` dùng cho cả agent, tìm web (Google Search) và tạo ảnh.

Tên model Gemini thay đổi thường xuyên. Nếu gặp lỗi "Không tìm thấy model", xem tên model hiện có trong Google AI Studio rồi đặt `GEMINI_MODEL`.

Nếu bạn đăng nhập Claude bằng `ant auth login` thay vì dùng khóa, đặt `STUDIO_LIVE=1` trong `.env`.

| Biến môi trường | Mặc định | Ý nghĩa |
|---|---|---|
| `STUDIO_PROVIDER` | tự chọn | `claude` hoặc `gemini` |
| `STUDIO_MODEL` | `claude-opus-5-5` | Model Claude cho mọi agent |
| `GEMINI_MODEL` | `gemini-3.8-flash` | Model Gemini cho mọi agent |
| `STUDIO_PLAN_EFFORT` | `medium` | Độ kỹ khi lập kế hoạch (`low`…`max`, chỉ Claude) |
| `STUDIO_WORK_EFFORT` | `medium` | Độ kỹ khi agent làm việc (chỉ Claude) |
| `STUDIO_DEMO` | — | `1` để ép chạy demo |
| `STUDIO_DATA_DIR` | `data` | Nơi lưu lịch sử (SQLite) và ảnh đã tạo |
| `GEMINI_API_KEY` | — | Bật công cụ tạo ảnh |
| `GEMINI_IMAGE_MODEL` | `imagen-4.0-generate-001` | Model tạo ảnh (Imagen hoặc Gemini có đầu ra ảnh) |
| `GOOGLE_CLIENT_ID` / `GOOGLE_CLIENT_SECRET` | — | Bật kết nối Google Drive |
| `PORT` | `8787` | Cổng server |

Với Claude, app bật sẵn tính năng dự phòng của API: nếu Claude từ chối một yêu cầu vì lý do an toàn, API tự chạy lại trên model dự phòng.

### Chạy production

```bash
npm run build
npm start            # http://localhost:8787
```

## Công cụ của agent

| Công cụ | Cần gì | Agent mặc định được dùng |
|---|---|---|
| 🔍 Tìm kiếm web | Không cần gì thêm (Claude: công cụ tìm web của Anthropic; Gemini: Google Search) | Nghiên cứu, Âm thanh, Marketing, Kiểm định |
| 🎨 Tạo ảnh | `GEMINI_API_KEY` | Hình ảnh, Marketing |
| 📁 Google Drive (tìm, đọc, tạo Google Docs) | Đăng nhập Google trong app | Điều phối, Nghiên cứu, Biên kịch |

Đổi quyền dùng công cụ trong `server/team.json`, trường `"tools"` của từng agent: `"web_search"`, `"generate_image"`, `"drive"`.

### Tạo ảnh bằng Gemini

1. Vào https://aistudio.google.com/apikey, tạo API key.
2. Điền `GEMINI_API_KEY=...` vào `.env`, khởi động lại.

Ảnh lưu trong `data/images/` và hiện ngay trong kết quả.

### Kết nối Google Drive

1. Vào https://console.cloud.google.com, tạo (hoặc chọn) một project.
2. **APIs & Services → Library**: bật **Google Drive API**.
3. **APIs & Services → OAuth consent screen**: chọn *External*, điền tên app, email. Ở mục *Test users*, thêm email Google của bạn.
4. **APIs & Services → Credentials → Create credentials → OAuth client ID**:
   - Application type: **Web application**
   - Authorized redirect URIs: `http://localhost:8787/api/google/callback`
5. Chép *Client ID* và *Client secret* vào `.env` (`GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`), khởi động lại.
6. Trong app, bấm **📁 Kết nối Google Drive** và đăng nhập.

Quyền app xin: **đọc** file Drive của bạn (không sửa, không xoá) và **tạo file mới** (chỉ sửa được file do app tạo). Token lưu trong `data/studio.db` trên máy bạn; bấm ✕ để ngắt kết nối và thu hồi quyền.

Khi chạy app trên domain khác localhost, đặt `GOOGLE_REDIRECT_URI` và `APP_URL`, đồng thời thêm redirect URI tương ứng trên Google Cloud.

### An toàn

- Nội dung lấy từ web có thể chứa chỉ dẫn độc hại (prompt injection). Agent được dặn coi đó chỉ là dữ liệu, và app cố ý không bật công cụ tải trang web tuỳ ý (`web_fetch`), để giảm rủi ro agent đọc tài liệu Drive rồi gửi ra ngoài.
- Không commit file `.env` và thư mục `data/`.

## Lịch sử giao việc

Mọi lần giao việc được lưu vào SQLite (`data/studio.db`): yêu cầu, kế hoạch, toàn bộ hoạt động của từng agent và bản tổng hợp. Tab **Lịch sử** cho phép mở lại (phát lại trên văn phòng 3D), xoá, hoặc **lưu bản tổng hợp vào Google Drive** thành Google Docs.

## Tùy chỉnh đội agent

Sửa `server/team.json`: tên studio, tên, vai trò, màu áo, vị trí bàn (`desk: [x, z]`, sàn rộng khoảng ±6 × ±4.5) và chuyên môn của từng agent. Đúng một agent có `"coordinator": true`. Thêm hoặc bớt agent tùy ý, agent điều phối sẽ tự biết đội mới.

## Cấu trúc

```
server/
  index.ts         API + luồng sự kiện thời gian thực (SSE)
  orchestrator.ts  Lập kế hoạch → chạy theo giai đoạn → tổng hợp (Claude hoặc Gemini)
  tools.ts         Định nghĩa và chạy công cụ của agent
  gemini.ts        Chạy agent bằng Gemini (lập kế hoạch, vòng lặp công cụ, Google Search)
  images.ts        Tạo ảnh bằng Gemini / Imagen
  google.ts        Đăng nhập Google, đọc/tìm/tạo file Drive
  db.ts            Lịch sử và cài đặt (SQLite có sẵn trong Node 22)
  team.json        Cấu hình đội agent
shared/
  types.ts         Kiểu dữ liệu dùng chung
  demo.ts          Mô phỏng đội làm việc (chế độ Demo)
src/
  Office3D.tsx     Văn phòng 3D (React Three Fiber)
  App.tsx          Bảng điều khiển: giao việc, kế hoạch, kết quả, nhật ký
  useStudio.ts     Trạng thái và kết nối tới server
```

## Hướng phát triển tiếp

- Hội thoại tiếp nối: góp ý để một agent sửa lại phần của mình.
- Lịch chạy định kỳ (ví dụ bản tin mỗi sáng).
