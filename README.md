# GoldTag

Phần mềm in tem vàng dành cho tiệm vàng.

Phần mềm đi kèm máy in tem thường đã cũ: muốn in phải nhập hàng vào Excel trước, rồi mở thêm một chương trình khác với giao diện rối rắm, đầy nút và menu mà phần lớn không bao giờ dùng tới. In được một con tem phải qua nhiều bước, chữ nhỏ khó nhìn, lỡ tay sửa nhầm file Excel là sai cả lô, và chẳng biết món nào đã in, món nào chưa.

GoldTag làm lại mọi thứ cho đơn giản. Chỉ một màn hình: nhập món hàng xong là in được ngay. Bỏ hết những chức năng không cần thiết, chỉ giữ đúng những việc tiệm vàng làm mỗi ngày.

![Màn hình GoldTag](docs/screenshot.png)

## Nhập hàng như ghi sổ

Màn hình chính là một bảng giống Excel. Dòng màu vàng trên cùng là chỗ nhập món mới: gõ tên món, loại vàng, trọng lượng, tiền công rồi bấm Enter. Món vừa nhập nằm ngay bên dưới, chờ in.

Trọng lượng gõ theo chỉ, phân, ly như thói quen ở tiệm. Gõ `1.235` hay `1c2p3,5` đều được hiểu là 1 chỉ 2 phân 3,5 ly. Trọng lượng vàng tự trừ phần đá, không phải tính tay.

Nhập cả lô cùng loại thì càng nhanh: lưu xong một món, loại vàng và tiền công vẫn được giữ lại cho món sau, chỉ cần gõ tên và trọng lượng.

## Thấy con tem trước khi in

Phía trên bảng luôn có hình con tem. Đang gõ món nào thì tem hiện món đó, bấm vào món nào trong danh sách thì tem đổi theo món đó. Nhìn là biết tem in ra sẽ thế nào, tránh in sai rồi phải in lại.

## In một lần cho cả lô

Mỗi món đều ghi rõ **Đã in** hay **Chưa in**. Nhập xong cả lô, bấm **In tất cả chưa in** là xong. Tem bị rách hay thất lạc thì chọn lại món đó và in lại.

## Tem theo ý của tiệm

Trong phần Cài đặt, tiệm tự chọn những gì in lên tem: tên tiệm, tên món, loại vàng, trọng lượng, tiền công, mã hàng, mã vạch hoặc mã QR. Chọn xếp chữ bên trái hay bên phải, chia đều hai mặt hay chỉ in một mặt, đều có hình minh hoạ để chọn cho dễ.

Tem in ra bị lệch thì bấm mũi tên để dời chữ, in thử lại cho đến khi vừa. Không cần đo đạc gì cả.

## Dễ nhìn, dễ dùng

Chữ to, ô nhập rõ ràng, chỉnh được cỡ chữ cho vừa mắt. Gần như mọi việc đều làm được bằng bàn phím, không cần cầm chuột.

Dữ liệu nằm ngay trên máy tính của tiệm, không cần mạng, và được tự động sao lưu mỗi ngày.

## Cài đặt

Tải file cài đặt ở mục [Releases](../../releases), bấm đúp để cài. Nếu Windows hiện thông báo "Windows protected your PC", bấm **More info** rồi **Run anyway**.

Cắm máy in tem vào, mở GoldTag. Lần đầu vào **Cài đặt** để gõ tên tiệm, chọn mẫu tem, bấm **Tự dò tem** và in thử một con. Từ lần sau, mở lên là dùng.

Chạy trên Windows 10 và Windows 11, với máy in tem Godex.

## Phím tắt

| Phím | Tác dụng |
|---|---|
| Enter | Lưu món đang nhập |
| Ctrl + Enter | Lưu và in ngay |
| Esc | Xoá dòng đang nhập |
| Ctrl + F | Tìm món hàng |
| Bấm đúp một món | Sửa lại món đó |
