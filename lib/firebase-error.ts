export function firebaseMessage(error: unknown) {
  const code =
    typeof error === "object" && error && "code" in error ? String((error as { code: string }).code) : "";

  if (code.includes("permission-denied")) {
    return "Không đủ quyền trên Firestore. Hãy đăng rules và tạo hồ sơ users cho tài khoản này.";
  }
  if (code.includes("invalid-api-key") || code.includes("api-key-not-valid") || code === "auth/invalid-api-key") {
    return "Firebase chưa được cấu hình. Điền config vào .env.local rồi chạy lại npm run dev.";
  }
  if (code === "auth/email-already-in-use") return "Email này đã được sử dụng cho tài khoản khác.";
  if (code === "auth/weak-password") return "Mật khẩu quá yếu. Vui lòng nhập ít nhất 6 ký tự.";
  if (code === "auth/invalid-email") return "Email không hợp lệ.";
  if (code === "auth/invalid-credential" || code === "auth/wrong-password" || code === "auth/user-not-found") {
    return "Email hoặc mật khẩu không đúng.";
  }
  if (code === "auth/too-many-requests") return "Đăng nhập sai quá nhiều lần. Thử lại sau.";
  if (code === "auth/network-request-failed" || code === "unavailable") return "Không kết nối được Firebase.";
  if (code === "failed-precondition") return "Firestore cần index cho truy vấn này. Mở link trong console trình duyệt để tạo index.";
  return "Có lỗi xảy ra. Thử lại.";
}
