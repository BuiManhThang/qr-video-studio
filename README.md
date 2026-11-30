# QR Video Studio (Chrome Extension)

Chrome Extension (Manifest V3, 100% offline) giúp:
- **Tạo QR Video**: Chuyển văn bản dài (hỗ trợ UTF-8 Tiếng Việt, nén Gzip, kiểm tra toàn vẹn CRC32) thành chuỗi mã QR phát dạng video hoặc **lưới QR (1×1, 2×1, 2×2, 3×2, 3×3)**, có đếm ngược, toàn màn hình và xuất trực tiếp file `.webm`.
- **Giải mã Video QR**: Nhận file video (`.mp4`, `.webm`, `.mov`, `.mkv`...), quét tuần tự tốc độ cao, tự động nhận diện nhiều mã QR trên cùng khung hình, hỗ trợ tùy chọn dừng sớm khi phát hiện thiếu mảnh và ghép lại văn bản hoàn chỉnh.
- **QR Ảnh thông thường**: Tạo ảnh QR tùy chỉnh màu/kích thước (tải PNG / copy ảnh) và giải mã ảnh QR (kéo thả, chọn file hoặc dán `Ctrl+V`).

## Cài đặt trên Chrome
1. Mở `chrome://extensions/` và bật **Developer mode**.
2. Chọn **Load unpacked** → trỏ tới thư mục dự án này.
3. Bấm icon **QR Video Studio** trên thanh công cụ Chrome để sử dụng.
