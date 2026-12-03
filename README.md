# 🚗 Smart Parking System — Hệ thống Quản lý & Hướng dẫn Đỗ xe Thông minh IoT

## 📌 1. Tổng quan & Công dụng

**Smart Parking System** là giải pháp IoT giám sát, điều phối và hướng dẫn đỗ xe theo thời gian thực dành cho các bãi xe nhiều tầng (tòa nhà, trung tâm thương mại, hầm xe chung cư).

### Công dụng thực tế của hệ thống:
- **Giảm thời gian tìm chỗ trống:** Tài xế nhìn từ xa qua **Bảng đèn LED chỉ dẫn** ở giữa 2 dãy để biết ngay các ô còn trống, tên tầng và hướng mũi tên đi vào ô.
- **Tự động điều phối khi hết chỗ tầng 1:** Khi Tầng 1 đầy cả 12/12 vị trí, bảng LED tự động bật mũi tên **↓ XUỐNG TẦNG 2** và hiển thị các ô trống ở tầng tiếp theo; xe mới vào bãi cũng tự động được chuyển lên tầng còn chỗ.
- **Giám sát chính xác bằng cảm biến IoT:** Kết nối phần cứng mô phỏng **ESP32 + cảm biến siêu âm HC-SR04** trên Wokwi đồng bộ **2 chiều** với Web Dashboard qua **ThingSpeak Cloud**.
- **Tự động ghi nhận giờ vào – ra & tính phí minh bạch:** Tự động bấm giờ vào thực tế khi xe vào ô, chốt giờ ra và tính phí cố định **`5.000 VNĐ`/lượt** khi xe rời bãi (`✓ Hoàn thành`).
- **Tối ưu vận hành:** Hạn chế ùn tắc lối đi trong hầm xe, giảm nhân lực kiểm tra thủ công và dễ dàng mở rộng nhiều node ESP32 cho nhiều tầng.

---

## 🛠️ 2. Công nghệ sử dụng & Kiến trúc

```text
[Wokwi: ESP32 + 6 HC-SR04 + 6 LED] ⇄ [ThingSpeak Cloud] ⇄ [React Dashboard (Docker)] ⇄ [Supabase Auth & DB]
```

| Thành phần | Công nghệ / Vai trò |
|---|---|
| **Phần cứng IoT (Mô phỏng)** | ESP32 DevKit v1, 6 cảm biến siêu âm HC-SR04, 6 đèn LED đỏ (Wokwi) |
| **Cloud trung gian** | ThingSpeak REST API (Channel ID: `3317554`) đồng bộ 2 chiều |
| **Frontend Web** | React.js, Tailwind CSS, Axios, SVG Map tương tác (`http://localhost:3001`) |
| **Backend & Xác thực** | Supabase (Authentication + PostgreSQL) |
| **Đóng gói & Triển khai** | Docker & Docker Compose (`smart-parking-web`) |

---

## ⚙️ 3. Các tính năng chính

- ✅ **Quản lý 4 tầng × 12 ô = 48 vị trí đỗ xe thật** (`P1-01..P1-06`, `P1-B01..P1-B06`, tương tự cho Tầng 2, 3, 4).
- ✅ **Đồng bộ 2 chiều Wokwi ↔ Web** cho 6 ô dãy trên Tầng 1 (`P1-01` → `P1-06`) theo thông số hầm xe (`trần cao 250 cm`, ngưỡng phát hiện xe `d < 150 cm`, tức xe cao từ `100 cm` trở lên):
  - Kéo cảm biến `< 150 cm` (ví dụ `90–110 cm` tương ứng trần xe cách trần hầm) trên Wokwi → LED đỏ sáng → Web tự điều khiển xe chạy vào ô và bấm giờ vào.
  - Kéo cảm biến `≥ 150 cm` (ví dụ `250 cm` chạm mặt đất) → LED tắt → Web tự cho xe rời ô, chốt giờ ra và tính **`5.000 VNĐ`**.
  - Bấm cho xe vào/ra trên Web → Đèn LED trên mạch Wokwi tự bật/tắt theo.
- ✅ **Cảm biến tương tác cho toàn bộ 48 ô:** Bấm trực tiếp vào bất kỳ ô nào trên bản đồ Web (cả 4 tầng) để mô phỏng trạng thái có xe / trống của ô đó.
- ✅ **Bảng đèn LED chỉ dẫn ở giữa 2 dãy:**
  - Chỉ hiển thị **đèn LED xanh của các ô còn trống** kèm tên tầng và mũi tên (`↑` Dãy trên / `↓` Dãy dưới).
  - Khi Tầng 1 đầy (12/12 ô) → tự chuyển sang hiện **`TẦNG 1 ĐẦY`**, mũi tên **`↓ XUỐNG TẦNG 2`** và danh sách ô trống của Tầng 2.
- ✅ **Bảng theo dõi thời gian thực & Tính tiền từng xe:**
  - Hiển thị đồng bộ biển số xe, ô đỗ, giờ vào, giờ ra, trạng thái **`Đang đỗ`** / **`✓ Hoàn thành`**, và tổng tiền theo VNĐ.

---

## 📂 4. Cấu trúc dự án

```text
smart-parking-system/
├── wokwi/
│   ├── sketch.ino                 # Code ESP32 đồng bộ 2 chiều với ThingSpeak
│   └── diagram.json               # Sơ đồ nối dây ESP32 + 6 HC-SR04 + 6 LED
├── src/
│   ├── components/
│   │   ├── Dashboard.jsx          # Giao diện chính: 4 xe mẫu, bảng giờ vào/ra, tính tiền, đồng bộ cảm biến
│   │   ├── TeslaMapPanel.jsx      # Bản đồ 12 ô/tầng, hiệu ứng xe chạy & bảng đèn LED giữa 2 dãy
│   │   └── ...
│   ├── supabaseClient.js          # Kết nối Supabase Auth & Database
│   └── App.js
├── Dockerfile                     # Cấu hình đóng gói React App (Node 20 Alpine)
├── docker-compose.yml             # Chạy container smart-parking-web trên cổng 3001
├── .dockerignore
├── supabase_schema.sql            # Các script khởi tạo bảng trên Supabase
├── supabase_wallet_schema.sql
├── supabase_security_schema.sql
├── supabase_enhancement.sql
└── package.json
```

---

## 🛠️ 5. Hướng dẫn cài đặt lần đầu

### Bước 1: Thiết lập cơ sở dữ liệu Supabase
1. Tạo project miễn phí tại [https://supabase.com](https://supabase.com).
2. Vào **SQL Editor**, chạy lần lượt 4 file SQL:
   - `supabase_schema.sql`
   - `supabase_wallet_schema.sql`
   - `supabase_security_schema.sql`
   - `supabase_enhancement.sql`
3. Vào **Authentication → Sign In / Providers → Email** và tắt **Confirm email** để đăng nhập ngay sau khi đăng ký (hoặc xác nhận email qua SQL).
4. Vào **Project Settings → API Keys**, copy **Project URL** và **Publishable / anon public key**.

### Bước 2: Tạo file `.env`
Tạo file `.env` tại thư mục gốc `smart-parking-system/` với nội dung:

```env
REACT_APP_SUPABASE_URL=https://<project-id-cua-ban>.supabase.co
REACT_APP_SUPABASE_ANON_KEY=<publishable-hoac-anon-key-cua-ban>
```

### Bước 3: Chạy Web Dashboard

#### Cách 1: Chạy bằng Docker (Khuyên dùng)
Đảm bảo **Docker Desktop** đang mở, chạy lệnh:
```powershell
docker compose up -d --build
```
Sau đó mở trình duyệt truy cập: **`http://localhost:3001`**

*(Các lần chạy sau chỉ cần mở Docker Desktop và chạy `docker compose up -d` hoặc bấm nút Start cạnh container `smart-parking-web`.)*

#### Cách 2: Chạy trực tiếp bằng Node.js
```powershell
npm install --legacy-peer-deps
npm start
```
Truy cập: **`http://localhost:3000`**

---

## 🧪 6. Hướng dẫn chạy & Demo từng bước

### Chuẩn bị màn hình Demo
1. Mở Web Dashboard tại **`http://localhost:3001`**, đăng nhập và chọn **Level 1**.
2. Mở mô phỏng Wokwi:
   - Vào [https://wokwi.com/projects/459802884165306369](https://wokwi.com/projects/459802884165306369) (hoặc link dự án bạn đã Save).
   - Copy toàn bộ code trong `wokwi/sketch.ino` dán vào tab `sketch.ino` trên Wokwi.
   - Bấm **Play (▶)** và chờ khung Serial Monitor hiện **`Connected! 2-Way Sync Ready.`**.

### Kịch bản Demo 3 tình huống

#### 1. Demo Cảm biến phần cứng → Web (`Wokwi → Web`)
- Quy ước hầm xe thực tế: trần cao **`250 cm`**, chiều cao xe tối thiểu **`100 cm`** → ngưỡng phát hiện **`d < 150 cm`**.
- Trên Wokwi, bấm vào cảm biến **HC-SR04** (ví dụ ô 2) kéo **`Distance < 150 cm`** (ví dụ `100 cm` — mô phỏng xe cao `150 cm` đậu dưới trần `250 cm`).
- **Kết quả:** Đèn LED đỏ số 2 sáng lên; sau nhịp cập nhật ThingSpeak (~15s), trên Web ô **`P1-02`** tự động có xe chạy vào, hiện biển số và bắt đầu ghi nhận **giờ vào thực tế**.
- Kéo lại cảm biến lên **`≥ 150 cm`** (ví dụ `250 cm` — đo tới mặt sàn) → đèn LED tắt → Web tự cho xe rời ô, cập nhật giờ ra, đổi trạng thái **`✓ Hoàn thành`** và tính **`5.000 VNĐ`**.

#### 2. Demo Điều phối tự động & Đồng bộ 2 chiều (`Web → Wokwi`)
- Trên Web, bấm chọn **Xe 1 (`51A-123.45`)** → **Vào ô trống**.
- **Kết quả:** Hệ thống tự tìm ô trống đầu tiên dựa trên trạng thái cảm biến, xe tự chạy vào ô, bảng dưới ghi nhận trạng thái **`Đang đỗ`** (`0 VNĐ`), đồng thời đèn LED tương ứng trên Wokwi tự bật sáng đỏ.
- Bấm **`Cho xe ra`** trên thẻ xe → chốt giờ ra, chuyển trạng thái **`✓ Hoàn thành`** và cộng **`5.000 VNĐ`** vào **Tổng cộng**.

#### 3. Demo Bảng đèn LED chỉ dẫn & Chuyển tầng khi hết chỗ
- Quan sát **Bảng đèn LED ở giữa 2 dãy**: chỉ hiển thị các bóng LED xanh của những ô còn trống và mũi tên chỉ hướng (`↑` Dãy trên / `↓` Dãy dưới).
- Bấm trực tiếp lên các ô trống còn lại của **Tầng 1** trên bản đồ để lấp đầy cả `12/12` ô.
- **Kết quả:** Đồng hồ `OCCUPANCY` báo `100%`, `FREE SPOTS` báo `0`, và bảng LED ở giữa tự chuyển sang cảnh báo **`TẦNG 1 ĐẦY`**, hiện mũi tên **`↓ XUỐNG TẦNG 2`** cùng danh sách các ô trống của Tầng 2. Khi chọn thêm xe vào bãi, hệ thống tự động chuyển sang Tầng 2.

---

## ⚠️ Lưu ý kỹ thuật khi sử dụng
- **Độ trễ ~15 giây trên ThingSpeak:** Gói ThingSpeak miễn phí giới hạn tốc độ ghi 15 giây/lần. Giữa mỗi lần bấm Web và kéo cảm biến Wokwi nên cách nhau khoảng 15 giây để đồng bộ ổn định nhất.
- **42 ô còn lại trên Web:** Ngoài 6 ô đầu Tầng 1 nối phần cứng Wokwi (`P1-01` → `P1-06`), 42 ô còn lại được mô phỏng cảm biến trực tiếp bằng cách click vào từng ô trên bản đồ.
