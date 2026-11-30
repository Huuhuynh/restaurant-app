# Restaurant Management System - Free (Firebase Spark)

## Trạng thái hiện tại
Skeleton + Customer App cơ bản đã xong. Có thể chạy và triển khai ngay.

## Cách chạy local

```bash
cd restaurant-app
npm install --legacy-peer-deps
cp .env.local.example .env.local
# Điền Firebase config vào .env.local
npm run dev
```

Mở http://localhost:3000

## Cấu hình Firebase (Spark - Free)

1. Vào https://console.firebase.google.com
2. Tạo project mới → chọn **Spark plan** (không cần thẻ)
3. Bật **Firestore Database** (chế độ production hoặc test)
4. Bật **Authentication** → Email/Password
5. Vào Project Settings → Web app → copy config vào `.env.local`
6. Vào Firestore → Rules → dán nội dung file `firestore.rules` → Publish

## Thêm dữ liệu mẫu (để test)

Vào Firestore Console tạo:

**Collection `categories`**
```json
{
  "name": "Món chính",
  "sortOrder": 1,
  "isActive": true
}
```

**Collection `products`**
```json
{
  "name": "Phở bò",
  "categoryId": "ID_CUA_CATEGORY_O_TREN",
  "price": 45000,
  "isActive": true,
  "isAvailable": true,
  "sortOrder": 1
}
```

## Deploy

### Firebase Hosting
```bash
npm install -g firebase-tools
firebase login
firebase init hosting
# chọn thư mục: out (nếu dùng static export) hoặc .next
npm run build
firebase deploy
```

### Hoặc Vercel
Push code lên GitHub → Import vào Vercel → thêm biến môi trường → Deploy.

## Lưu ý free
- Không dùng Cloud Functions
- Không dùng Firebase Storage (ảnh dùng URL bên ngoài nếu cần)
- Quán < 10 bàn hoàn toàn nằm trong free quota
