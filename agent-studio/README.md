# Agent Studio

Văn phòng ảo 3D cho đội AI agents cá nhân. Bạn giao một việc, **agent điều phối** lập kế hoạch và chia việc cho các agent chuyên môn. Các agent làm song song hoặc lần lượt, đọc được kết quả của nhau, và bạn thấy từng người làm việc ngay trong văn phòng. Cuối cùng agent điều phối gom tất cả thành một bản bàn giao.

## Chạy thử

```bash
npm install
npm run dev          # mở http://localhost:5173
```

Không có khóa API thì app chạy ở **chế độ Demo**: các agent giả lập để bạn xem giao diện và luồng làm việc.

### Bật Claude thật

```bash
export ANTHROPIC_API_KEY=sk-ant-...   # lấy ở https://platform.claude.com
npm run dev
```

Nếu bạn đăng nhập bằng `ant auth login` thay vì dùng khóa, chạy kèm `STUDIO_LIVE=1`.

| Biến môi trường | Mặc định | Ý nghĩa |
|---|---|---|
| `STUDIO_MODEL` | `claude-opus-5-5` | Model dùng cho mọi agent |
| `STUDIO_PLAN_EFFORT` | `medium` | Độ kỹ khi lập kế hoạch (`low`…`max`) |
| `STUDIO_WORK_EFFORT` | `medium` | Độ kỹ khi agent làm việc |
| `STUDIO_DEMO` | — | `1` để ép chạy demo |
| `PORT` | `8787` | Cổng server |

App bật sẵn tính năng dự phòng của API: nếu Claude từ chối một yêu cầu vì lý do an toàn, API tự chạy lại trên model dự phòng.

### Chạy production

```bash
npm run build
npm start            # http://localhost:8787
```

## Tùy chỉnh đội agent

Sửa `server/team.json`: tên studio, tên, vai trò, màu áo, vị trí bàn (`desk: [x, z]`, sàn rộng khoảng ±6 × ±4.5) và chuyên môn của từng agent. Đúng một agent có `"coordinator": true`. Thêm hoặc bớt agent tùy ý, agent điều phối sẽ tự biết đội mới.

## Cấu trúc

```
server/
  index.ts         API + luồng sự kiện thời gian thực (SSE)
  orchestrator.ts  Lập kế hoạch → chạy theo giai đoạn → tổng hợp (Claude API)
  team.json        Cấu hình đội agent
shared/types.ts    Kiểu dữ liệu dùng chung
src/
  Office3D.tsx     Văn phòng 3D (React Three Fiber)
  App.tsx          Bảng điều khiển: giao việc, kế hoạch, kết quả, nhật ký
  useStudio.ts     Trạng thái và kết nối tới server
```

## Hướng phát triển tiếp

- Lưu lịch sử các lần giao việc (SQLite).
- Cho agent dùng công cụ thật: tìm kiếm web, đọc Google Drive, tạo ảnh.
- Hội thoại tiếp nối: góp ý để một agent sửa lại phần của mình.
- Lịch chạy định kỳ (ví dụ bản tin mỗi sáng).
