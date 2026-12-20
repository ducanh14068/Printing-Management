# Quản lý tiệm in – bản cho thuê (multi-tenant)

Phần mềm quản lý bán hàng cho tiệm in / photocopy, chạy online. **Một máy chủ phục vụ nhiều tiệm**, dữ liệu mỗi tiệm tách riêng hoàn toàn (mọi truy vấn đều lọc theo `tenant_id` lấy từ phiên đăng nhập, không lấy từ dữ liệu người dùng gửi lên).

Công nghệ: Node.js 22 + Express 5 + SQLite (better-sqlite3). Giao diện là HTML/JS thuần, không cần build. Thư viện biểu đồ và Excel nằm sẵn trong `public/vendor`, không phụ thuộc CDN.

## Chức năng

| Khu vực | Ai dùng | Nội dung |
|---|---|---|
| **Bán hàng** | Tất cả | Bán nhanh kiểu MISA: tìm hàng không cần gõ dấu, chọn xong thì con trỏ nhảy ngay vào ô số lượng; ô bán nhanh; chọn khách; giảm giá; lưu tạm (F9); thanh toán (F10) bằng tiền mặt (tính tiền thừa) hoặc chuyển khoản (QR VietQR có sẵn số tiền và mã HĐ); in hoá đơn khổ 80mm (POS-80) |
| **Hoá đơn** | Tất cả | Lọc Chờ thu / Đã thu / Đã huỷ theo ngày, xem chi tiết, mở lại hoá đơn lưu tạm để sửa hoặc thu tiền, in lại, huỷ, xuất Excel. Nhân viên chỉ thấy hoá đơn của mình |
| **Khách hàng** | Tất cả | Thêm/sửa, tìm kiếm, nhập Excel (tự dò cột của MISA/KiotViet), xuất Excel |
| **Hàng hoá** | Tất cả | Nhóm hàng, giá, đơn vị tính, ô bán nhanh, ngừng bán, nhập/xuất Excel |
| **Nhân viên** | Chủ tiệm | Thêm tài khoản, phân vai trò, cấp quyền sửa giá, khoá tài khoản |
| **Chấm công** | Tất cả | Nút Vào ca / Ra ca trên thanh đầu trang; bảng tháng, tổng ngày công và số giờ; chủ tiệm được sửa giờ; xuất Excel |
| **Thống kê** | Chủ tiệm | Doanh thu theo ngày/tháng/năm, tiền mặt và chuyển khoản, theo nhân viên lập HĐ, theo thu ngân, top hàng bán chạy, số HĐ đang chờ thu |
| **Cài đặt** | Tất cả | Chủ tiệm: thông tin in trên bill, tài khoản ngân hàng, số ngày lưu hoá đơn, nhật ký thao tác. Mọi người: đổi mật khẩu |
| **Đăng ký** | Chủ tiệm mới | Tự tạo tiệm ở màn đăng nhập (link “Đăng ký dùng thử”), được dùng thử `TRIAL_DAYS` ngày (mặc định 14), đăng ký xong vào luôn. Tắt bằng `ALLOW_SIGNUP=0`. Mỗi IP tạo tối đa 5 tiệm / giờ |
| **/quantri** | Nhà cung cấp (mày) | Tạo tiệm mới kèm tài khoản chủ tiệm, gia hạn +1/3/6/12 tháng, khoá/mở tiệm, đặt lại mật khẩu chủ tiệm, xem tiệm nào sắp hết hạn |

### Vai trò
- **Chủ tiệm (owner)**: toàn quyền.
- **Thu ngân (cashier)**: bán hàng, thu tiền, huỷ HĐ chưa thu, thêm khách và hàng. Chỉ sửa giá khi được chủ tiệm cấp quyền.
- **Nhân viên (staff)**: chỉ lưu tạm hoá đơn, không thu tiền.

Máy chủ tự kiểm tra lại giá: ai chưa có quyền sửa giá mà gửi giá khác bảng giá thì bị từ chối, kể cả khi sửa giao diện. Mọi lần đổi giá, huỷ hoá đơn, đổi cài đặt đều được ghi vào nhật ký.

### Khi tiệm hết hạn
Tiệm hết hạn hoặc bị khoá thì không đăng nhập được nữa, và các phiên đang mở bị chặn ngay ở lần thao tác kế tiếp. **Dữ liệu vẫn được giữ**, gia hạn xong là dùng tiếp. Còn ≤ 7 ngày thì phần mềm hiện thanh nhắc gia hạn.

## Chạy thử trên máy

```bash
npm install
cp .env.example .env      # rồi sửa SA_PASSWORD; chạy thử ở máy thì đặt COOKIE_SECURE=0
npm start
```
- Trang tiệm: http://localhost:3000
- Trang quản trị: http://localhost:3000/quantri (mật khẩu là `SA_PASSWORD`)

Lần đầu: ở trang chính bấm **Đăng ký dùng thử** để tự tạo tiệm. Hoặc vào `/quantri`, bấm **Tạo tiệm mới** rồi dùng mã tiệm + tài khoản vừa tạo để đăng nhập.

> Chạy ở máy (http, không có https) thì **phải đặt `COOKIE_SECURE=0`**, nếu không trình duyệt sẽ không lưu phiên đăng nhập.

## Đưa lên mạng (VPS)

Gợi ý: một VPS Ubuntu 1–2 GB RAM, có tên miền (vd `app.nhainada.vn`).

**Cách 1: Docker**
```bash
docker build -t quanly-tiem-in .
docker run -d --name qlti --restart unless-stopped -p 127.0.0.1:3000:3000 \
  -v /srv/qlti-data:/data -e SA_PASSWORD='mat-khau-rat-dai' \
  -e COOKIE_SECURE=1 -e TRUST_PROXY=1 quanly-tiem-in
```

**Cách 2: Node + PM2**
```bash
npm ci --omit=dev
npm i -g pm2
pm2 start npm --name qlti -- start
pm2 save && pm2 startup
```

**HTTPS bằng Caddy** (tự xin chứng chỉ SSL), file `/etc/caddy/Caddyfile`:
```
app.nhainada.vn {
    reverse_proxy 127.0.0.1:3000
}
```

### Sao lưu (bắt buộc làm)
```bash
npm run backup -- /srv/qlti-backup     # chạy được khi app đang chạy, giữ 30 bản gần nhất
```
Cài cron cho chạy mỗi đêm lúc 2 giờ:
```
0 2 * * * cd /srv/quanly-tiem-in && /usr/bin/npm run backup -- /srv/qlti-backup
```
Nên chép thêm thư mục backup sang chỗ khác (Google Drive bằng rclone, hoặc một máy khác).

## Cấu trúc
```
src/server.js     API + phục vụ giao diện + việc định kỳ
src/db.js         tạo bảng SQLite
src/auth.js       băm mật khẩu (scrypt), phiên cookie HttpOnly, phân quyền, chống dò mật khẩu
public/           giao diện tiệm (index.html, app.js), quản trị (admin.html, admin.js)
scripts/backup.js sao lưu CSDL
```

## Bảo mật đã có
- Mật khẩu băm bằng scrypt có salt; phiên lưu dạng băm SHA-256; cookie HttpOnly + SameSite=Lax (+ Secure khi chạy https).
- Sai mật khẩu quá 10 lần trong 15 phút thì bị chặn (theo IP + mã tiệm).
- Đổi mật khẩu hoặc khoá nhân viên thì phiên của người đó bị đăng xuất ngay.
- Mọi chỗ hiển thị đều được escape để chống XSS. Header nosniff, chặn nhúng iframe.

## Hướng phát triển tiếp
- Tự xác nhận chuyển khoản qua webhook ngân hàng (SePay/Casso) dựa trên nội dung `mã-tiệm mã-HĐ` đã có sẵn trong QR.
- Kết nối module in tự động kiểu ADA Print (máy in LAN tại tiệm gửi đơn lên server qua API).
- Tồn kho giấy/vật tư, công nợ khách, thanh toán phí thuê tự động.
- Khi có nhiều tiệm thì chuyển SQLite sang PostgreSQL (các câu SQL đã viết theo chuẩn, đổi khá nhẹ).
