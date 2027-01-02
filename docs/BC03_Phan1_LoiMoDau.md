# PHẦN 1: LỜI MỞ ĐẦU

## 1. Tính cấp thiết của đề tài

Mua sắm trực tuyến đã trở thành thói quen phổ biến của người tiêu dùng Việt Nam. Theo Báo cáo Chỉ số Thương mại điện tử Việt Nam 2026 của Hiệp hội Thương mại điện tử Việt Nam (VECOM), quy mô thị trường thương mại điện tử năm 2025 đạt khoảng 38,5 tỷ USD, tăng 21% so với năm trước, và 90% người tiêu dùng được khảo sát đã từng mua hàng trực tuyến [1]. Theo cách thống kê của Bộ Công Thương, con số này là khoảng 31 tỷ USD, tăng 25,5% và chiếm khoảng 10% tổng mức bán lẻ hàng hóa và dịch vụ [2]. Hai nguồn có phạm vi tính khác nhau nhưng cùng cho thấy thị trường đang tăng trưởng ở mức hai con số.

Quà tặng là nhóm hàng có đặc điểm riêng trong bức tranh đó. Người mua không phải là người sử dụng, nên họ phải đoán sở thích của người nhận, cân đối ngân sách, chọn cách gói và viết lời chúc, thường là trong thời gian gấp trước một dịp lễ. Trong một khảo sát do Etsy công bố, 71% người trả lời cho biết từng thấy lo lắng khi đi mua quà trong năm trước đó [3]. Khảo sát của nhóm với 50 người, chủ yếu là sinh viên, cũng ghi nhận khó khăn lớn nhất là “không biết tặng gì”, được 92,0% người trả lời lựa chọn.

Các kênh bán hàng hiện nay mới giải quyết được một phần của vấn đề. Sàn thương mại điện tử có nhiều hàng và giá tốt, nhưng người mua muốn ghép một hộp quà từ nhiều gian hàng thì phải tự gom và tự gói. Các cửa hàng quà tặng có sẵn hộp quà và thiệp, nhưng việc chọn món nào hợp với ai, trong mức tiền nào vẫn chủ yếu dựa vào khách hàng tự lọc hoặc hỏi nhân viên tư vấn.

Từ thực tế đó, nhóm chọn đề tài “Xây dựng website thương mại điện tử kinh doanh quà tặng GiftCraft”. Website tập trung vào hai chức năng: công cụ tự thiết kế hộp quà (Gift Box Builder) và công cụ gợi ý quà theo người nhận, dịp tặng, sở thích và ngân sách (Gift Recommendation). Đề tài vừa có ý nghĩa thực tiễn với người mua quà, vừa giúp nhóm vận dụng kiến thức môn Thương mại điện tử vào một sản phẩm hoàn chỉnh.

---

## 2. Mục tiêu đề tài

### 2.1. Mục tiêu tổng quát

Xây dựng một website thương mại điện tử theo mô hình B2C, cho phép khách hàng tìm, tự thiết kế và đặt mua quà tặng trực tuyến, đồng thời đề xuất phương án kinh doanh phù hợp cho website đó.

### 2.2. Mục tiêu cụ thể

- Hệ thống hóa cơ sở lý thuyết về thương mại điện tử B2C, cá nhân hóa sản phẩm, hệ thống gợi ý, marketing điện tử và quản trị quan hệ khách hàng.
- Khảo sát nhu cầu mua quà trực tuyến và phân tích bốn đối thủ để xác định khách hàng mục tiêu, định vị và mô hình kinh doanh của GiftCraft.
- Xây dựng website với 24 chức năng cho khách hàng và quản trị viên. Trọng tâm là Gift Box Builder có kiểm tra sức chứa, tồn kho và tự động tính giá, cùng chức năng gợi ý quà theo quy tắc.
- Hoàn thiện quy trình mua hàng gồm giỏ hàng, mã giảm giá, đặt hàng, thanh toán khi nhận hàng (COD) hoặc qua VNPay Sandbox và theo dõi đơn hàng.
- Kiểm thử hệ thống theo bộ ca kiểm thử của nhóm và lấy ý kiến của 5–10 người dùng thử trước khi nghiệm thu.

---

## 3. Phương pháp nghiên cứu

- Nghiên cứu tài liệu: thu thập báo cáo thị trường của VECOM và Bộ Công Thương, văn bản pháp luật và các công trình học thuật về cá nhân hóa sản phẩm, hành vi tặng quà và hệ thống gợi ý.
- Khảo sát bằng bảng hỏi: phát hành bảng hỏi trực tuyến qua Google Forms, không thu thập họ tên, số điện thoại hay số căn cước của người trả lời. Kết quả được xử lý bằng thống kê mô tả.
- Phân tích và so sánh: đánh giá bốn đối thủ theo cùng một bộ 10 tiêu chí, sau đó tổng hợp bằng ma trận SWOT và Business Model Canvas.
- Thiết kế: xây dựng sơ đồ trang, wireframe và giao diện trên Figma; mô hình hóa chức năng và dữ liệu bằng các sơ đồ Use Case, Activity, Sequence và ERD.
- Lập trình: giao diện dùng ReactJS và Tailwind CSS, máy chủ dùng Node.js/Express, cơ sở dữ liệu MySQL, mã nguồn quản lý trên GitHub.
- Kiểm thử: kiểm thử chức năng, phân quyền, khả năng hiển thị trên điện thoại và kiểm thử chấp nhận với người dùng (UAT).

---

## 4. Đối tượng và phạm vi nghiên cứu

### 4.1. Đối tượng nghiên cứu

Đối tượng nghiên cứu là mô hình thương mại điện tử B2C trong lĩnh vực quà tặng, nhu cầu và hành vi mua quà trực tuyến của người tiêu dùng, cùng các giải pháp công nghệ hỗ trợ cá nhân hóa hộp quà và gợi ý quà.

### 4.2. Phạm vi nghiên cứu

Phạm vi nghiên cứu được giới hạn như sau:

- Về nội dung: 80 sản phẩm thuộc 8 danh mục. Trong đó có 60 món quà thuộc 6 danh mục (gấu bông, nến thơm, hoa khô, sổ tay và bút, móc khóa, ly cốc) và 20 sản phẩm đóng gói thuộc 2 danh mục (hộp quà; thiệp và phụ kiện). Chức năng gợi ý dùng tập quy tắc, không dùng mô hình học máy.
- Về thị trường: người tiêu dùng cá nhân tại Việt Nam, trọng tâm là nhóm 18–22 tuổi.
- Về thời gian: đề tài được thực hiện từ ngày 06/12/2026 đến đầu tháng 01/2027. Khảo sát khách hàng diễn ra đến ngày 01/01/2027 với 50 phản hồi.
- Về dữ liệu: thông tin sản phẩm do nhóm tổng hợp để phục vụ đồ án, ảnh sản phẩm mang tính minh họa; dữ liệu khách hàng, đơn hàng và đánh giá là dữ liệu mô phỏng phục vụ kiểm thử. Thanh toán VNPay chạy trên môi trường Sandbox, không phát sinh giao dịch thật.

---

## Tài liệu tham khảo

[1] Hiệp hội Thương mại điện tử Việt Nam (VECOM), *Báo cáo Chỉ số Thương mại điện tử Việt Nam 2026*, Hà Nội, 2026, tr. 8, 46–49. https://vecom.vn/bao-cao-chi-so-thuong-mai-dien-tu-viet-nam-2026

[2] “Hoàn thiện thể chế, khơi thông thị trường, thúc đẩy thương mại điện tử bứt phá”, *Tạp chí Công Thương*, 26/12/2025 (số liệu do Cục Thương mại điện tử và Kinh tế số, Bộ Công Thương công bố tại hội nghị tổng kết ngày 24/12/2025). https://tapchicongthuong.vn/hoan-thien-the-che--khoi-thong-thi-truong--thuc-day-thuong-mai-dien-tu-but-pha-369931.htm

[3] L. Forristal, “Etsy launches ‘Gift Mode,’ a new AI-powered feature that generates 200+ gift guides”, *TechCrunch*, 24/01/2024. https://techcrunch.com/2024/01/24/etsy-launches-gift-mode-a-new-ai-powered-feature-that-generates-200-gift-guides/
