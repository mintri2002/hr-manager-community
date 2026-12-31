# HR Manager Community

> *Made by Torisu* — Phần mềm Desktop Windows hỗ trợ công việc nhân sự, chấm công, phép năm, đối chiếu bảng công, tạm ứng và tính lương **miễn phí & hoạt động 100% offline**.

## Tính năng chính
1. **Tổng quan (Dashboard):** Thống kê quân số, quỹ lương tạm tính, tổng tạm ứng, đơn phép chờ duyệt và dòng lệch bảng công theo từng tháng.
2. **Khối Hành chính / Văn phòng:**
   - Hồ sơ nhân sự, mức lương cơ bản, phụ cấp động (`theo công đi làm` / `theo công hưởng lương` / `trọn gói`), bảo hiểm & khấu trừ.
   - Chấm công lưới 31 ngày (`X`, `N`, `P`, `P/2`, `L`, `CD`, `KL`, `M`), hỗ trợ điền nhanh và import/export Excel.
   - Quản lý phép năm liên kết trực tiếp bảng công (không bị trừ phép 2 lần, xử lý trùng ngày & cảnh báo ứng phép âm).
   - KPI, thưởng/phạt & bảng lương có ngăn xem chi tiết công thức tính và khóa kỳ lương bảo toàn lịch sử đơn giá.
3. **Khối Ca kíp / Dự án:**
   - Tạo nhiều bộ phận / dự án với bộ đơn giá riêng (theo **Giờ** hoặc theo **Ca**, ca đêm cố định hoặc `% phụ cấp`, tăng ca 3 bậc, chuyên cần, phụ cấp động).
   - Hồ sơ nhân sự kèm mã thẻ chấm công và lịch sử điều chuyển bộ phận.
   - Chấm công 2 chế độ: **Lưới theo ngày 1–31** hoặc **Tổng hợp kỳ**.
   - **Đối chiếu bảng công:** Import file Excel bên ngoài gửi về (ghép cột linh hoạt, cảnh báo trùng mã thẻ), tự tô màu *Khớp / Lệch / Chỉ có ở nội bộ / Chỉ có ở đối tác*.
   - Quản lý tạm ứng lương (đơn lẻ & hàng loạt, tự trừ đúng theo từng bộ phận/dự án).
   - Bảng lương & tổng hợp chi phí/lợi nhuận theo từng bộ phận/dự án.
4. **Xuất báo cáo & Phiếu lương:**
   - Xuất **8 bộ Excel (`.xlsx`)** định dạng Corporate Navy có công thức `SUM` thực tế + **3 file Excel mẫu trống**.
   - Xuất **Phiếu lương hàng tháng** bằng **PDF** (1 file gộp hoặc tách riêng từng người, nhúng sẵn font tiếng Việt `Be Vietnam Pro` + đọc số tiền bằng chữ) và **Excel**.

## Cách cài đặt & sử dụng
- **Bộ cài đặt (Setup):** Chạy `release\HR Manager Community Setup 1.0.0.exe` để cài vào máy và tạo shortcut Desktop.
- **Bản chạy ngay (Portable):** Copy `release\HR-Manager-Community-1.0.0-portable.exe` ra bất kỳ thư mục nào và bấm đúp để dùng ngay (không cần cài đặt).
- **Lần đầu mở ứng dụng:** Chọn **thư mục sao lưu tự chọn** (trên ổ C/D/E, USB, hoặc thư mục Google Drive / OneDrive trên máy để tự đồng bộ mây miễn phí mà không cần đăng nhập trong app).
- **Dùng thử nhanh:** Vào **Cài đặt & Sao lưu → Nạp dữ liệu mẫu dùng thử** để trải nghiệm toàn bộ bảng công, phép năm, đối chiếu và phiếu lương. Khi bắt đầu nhập liệu thật, bấm **Xóa sạch dữ liệu mẫu**.

## Dữ liệu & Sao lưu an toàn
- Cơ sở dữ liệu chính (SQLite): `%APPDATA%\HR Manager Community\data\hr_manager.db` (tách biệt hoàn toàn nếu bạn cài chung với các phiên bản khác).
- Sao lưu tự động mỗi khi đóng ứng dụng (nếu có thay đổi dữ liệu) bằng `VACUUM INTO` an toàn theo chế độ WAL, tự giữ 30 bản gần nhất (`hr_manager_YYYY-MM-DD_HHmmss.db`).
- Khôi phục 1 click có kiểm tra tính toàn vẹn (`PRAGMA integrity_check`) và tự tạo 1 bản sao lưu dự phòng trước khi ghi đè.

## Dành cho lập trình viên
```powershell
npm install
npm test          # Chạy toàn bộ unit & integration tests
npm run typecheck # Kiểm tra TypeScript strict
npm run build     # Build renderer (Vite) + main/preload (esbuild)
npm run build:win # Đóng gói bộ cài NSIS & bản Portable .exe vào release/
```

---

Nếu phần mềm giúp công việc nhân sự của bạn nhẹ nhàng hơn, bạn có thể bấm **Donate / Ủng hộ** ở góc dưới bên trái ứng dụng để mời tác giả một ly cà phê nhé!

*Made by Torisu*
