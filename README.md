# Kiểm tra cờ vua

Tạo bài trắc nghiệm cờ vua (bàn cờ + 4 đáp án), bấm một nút để có link công khai gửi học viên, rồi xem và tải bảng kết quả. Dữ liệu nằm trên máy của bạn.

## Chạy

Cần [Node.js](https://nodejs.org) 18.17 trở lên. Không cần `npm install` vì dự án không dùng thư viện ngoài.

```
git clone https://github.com/HiepKV/test-chess.git
cd test-chess
npm run dev
```

Trang quản lý tự mở tại http://localhost:8001.

1. Chọn mức độ, thể loại, số câu, thời gian rồi bấm **Tạo link cho học viên**. Lần đầu, ứng dụng tự tải `cloudflared` (vài chục MB) vào thư mục `bin/`.
2. Bấm **Sao chép** và gửi link cho học viên.
3. Xem tab **Kết quả**. Bảng tự cập nhật, bấm **Tải Excel** để lưu về.

**Giữ máy bật và cửa sổ lệnh luôn mở trong lúc học viên làm bài.** Mỗi lần chạy lại, Cloudflare cấp một tên miền mới nên phải gửi lại link; bài và kết quả cũ vẫn còn.

## Câu hỏi

Có sẵn 210 câu: 3 mức × 70 câu, gồm Khai cuộc, Chiến thuật, Chiếu hết, Tàn cuộc, Đánh giá thế cờ. Trong tab **Ngân hàng câu hỏi** có thể:

- thêm, sửa, xóa từng câu, dùng FEN để tự vẽ bàn cờ hoặc tải ảnh lên;
- import `.xlsx` hoặc `.csv` theo file mẫu. Trùng mã thì cập nhật, dòng lỗi được báo lại;
- xuất toàn bộ ra Excel, sửa rồi import lại;
- nạp lại các câu mẫu đã xóa.

## Dữ liệu

Mọi thứ nằm trong `data/` (câu hỏi, bài thi, kết quả, ảnh). Thư mục này không được đưa lên git vì có tên học viên. Muốn sao lưu hoặc chuyển máy thì chép cả thư mục.

## Cổng

| Cổng | Dùng cho | Truy cập từ internet |
|---|---|---|
| 8000 | Học viên làm bài | Có, qua Cloudflare Tunnel |
| 8001 | Quản lý | Không, chỉ trên máy này |

Nếu tự chạy tunnel, chỉ dùng cổng 8000: `cloudflared tunnel --url http://localhost:8000`. Đổi cổng bằng biến môi trường `PORT` và `ADMIN_PORT` nếu chương trình khác đang dùng cổng đó.

## Kiểm thử

`npm test`

## Nguồn

- Thế cờ và nước giải: [Lichess puzzle database](https://database.lichess.org/#puzzles) (CC0), đã kiểm tra lại bằng Stockfish. Tàn cuộc Vua và Tốt được đối chiếu với tablebase của Lichess.
- Hình quân cờ: bộ Cburnett của Colin M.L. Burnett, lấy từ [lichess-org/lila](https://github.com/lichess-org/lila) (GPLv2+).
