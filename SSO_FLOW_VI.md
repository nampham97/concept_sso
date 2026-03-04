# Luồng SSO — Hướng Dẫn Chi Tiết

## Kiến Trúc Hệ Thống

```
┌──────────────────┐     ┌──────────────────┐     ┌──────────────────┐
│   App1 (Angular) │     │   SSO Server     │     │   App2 (Angular) │
│   localhost:4200  │     │   localhost:8080  │     │   localhost:4201  │
│   client_id=app-a │     │                  │     │   client_id=app-b │
└──────────────────┘     └──────────────────┘     └──────────────────┘
```

### 3 Thành Phần

| Thành phần | URL | Vai trò |
|---|---|---|
| **SSO Server** | `localhost:8080` | Quản lý trang login, session cookie, cấp JWT |
| **App1** (Angular) | `localhost:4200` | `client_id=app-a` |
| **App2** (Angular) | `localhost:4201` | `client_id=app-b` |

### Cấu Trúc File

```
be_sso/
  .env              ← cấu hình: port, JWT secret, danh sách user, whitelist origin
  index.js          ← SSO server: /authorize, /login, /validate, /logout

fe_app1/src/app/
  services/auth.service.ts       ← lưu token, redirect đến SSO, giải mã JWT
  guards/auth.guard.ts           ← route guard: chưa có token → redirect sang SSO
  components/callback/callback.component.ts  ← nhận token từ SSO trả về
  components/home/home.component.ts          ← hiển thị thông tin user
  app.routes.ts                  ← "/" (có guard), "/callback"

fe_app2/src/app/
  (cấu trúc giống App1, khác client_id + port)
```

---

## Luồng SSO Chi Tiết — Từng Bước

### BƯỚC 1: User mở App1 (`localhost:4200`)

Angular Router load route `""`, route này có `canActivate: [authGuard]`.

```ts
// app.routes.ts
{ path: '', component: HomeComponent, canActivate: [authGuard] }
```

**authGuard** chạy → kiểm tra `localStorage` có token không:

```ts
// auth.guard.ts
const auth = inject(AuthService);
if (auth.isAuthenticated()) {    // kiểm tra localStorage → không có token → false
  return true;
}
auth.redirectToSSO();            // ← chuyển hướng trình duyệt sang SSO
return false;
```

**`redirectToSSO()`** tạo URL của SSO rồi **redirect toàn bộ trình duyệt** (không phải gọi API):

```ts
// auth.service.ts
redirectToSSO(): void {
  const state = Math.random().toString(36).slice(2);
  const url = `${this.SSO_URL}/authorize?client_id=${this.CLIENT_ID}&redirect_uri=${encodeURIComponent(this.REDIRECT_URI)}&state=${state}`;
  window.location.href = url;
  // Trình duyệt điều hướng đến:
  // http://localhost:8080/authorize?client_id=app-a
  //   &redirect_uri=http%3A%2F%2Flocalhost%3A4200%2Fcallback
  //   &state=abc123
}
```

Điểm quan trọng: **`window.location.href`** = trình duyệt rời khỏi Angular hoàn toàn, chuyển sang domain SSO.

---

### BƯỚC 2: SSO Server nhận request `/authorize`

```js
// index.js — GET /authorize
app.get('/authorize', (req, res) => {
  const { redirect_uri, state, client_id } = req.query;

  // 1. Kiểm tra redirect_uri có trong whitelist không
  const origin = new URL(redirect_uri).origin;  // "http://localhost:4200"
  if (!ALLOWED_ORIGINS.includes(origin)) {
    return res.status(403).send(`Origin not allowed`);
  }

  // 2. Kiểm tra: trình duyệt đã có cookie sso_session chưa?
  const username = getSession(req);  // đọc req.cookies.sso_session → tra trong Map
  if (username) {
    // CÓ → bỏ qua login, cấp token ngay (ĐÂY LÀ "PHÉP MÀU" SSO cho App2)
    const token = issueToken(username);
    return res.redirect(buildRedirectUrl(redirect_uri, token, state));
  }

  // 3. CHƯA có session → chuyển đến trang login
  res.redirect(`/login?redirect_uri=...&client_id=app-a`);
});
```

Lần đầu → **chưa có cookie** → redirect đến trang `/login`.

---

### BƯỚC 3: User thấy form login, nhập thông tin đăng nhập

Form login **nằm trên SSO server** (`localhost:8080/login`). Form POST về chính SSO:

```html
<!-- index.js — renderLoginPage() -->
<form method="POST" action="/login">
  <input type="hidden" name="redirect_uri" value="http://localhost:4200/callback">
  <input type="hidden" name="state" value="abc123">
  <input type="text" name="username" />
  <input type="password" name="password" />
  <button type="submit">Đăng nhập</button>
</form>
```

**SSO xử lý POST `/login`:**

```js
// index.js — POST /login
app.post('/login', (req, res) => {
  const { username, password, redirect_uri, state } = req.body;
  const user = USERS[username?.toLowerCase()];

  if (!user || user.password !== password) {
    return res.redirect(`/login?error=1`);  // sai mật khẩu → hiện lỗi
  }

  // ★ Tạo session cookie trên domain SSO (localhost:8080)
  createSession(res, username.toLowerCase());
  //   → res.cookie('sso_session', '<random_id>', { httpOnly, sameSite: 'lax' })
  //   → lưu vào Map trong bộ nhớ: { random_id → "admin" }

  // ★ Tạo JWT token
  const token = issueToken(username.toLowerCase());
  //   → jwt.sign({ sub: "admin", userId: "U001", userRole: "ADMIN" }, SECRET)

  // ★ Redirect VỀ LẠI app Angular kèm token trong URL
  res.redirect("http://localhost:4200/callback?token=eyJhbG...&state=abc123");
});
```

Sau bước này, trình duyệt có:
- **Cookie `sso_session`** lưu trên domain `localhost:8080` (trình duyệt tự giữ)
- Đang được redirect về `localhost:4200/callback?token=eyJ...`

---

### BƯỚC 4: Angular App1 nhận token

Trình duyệt đến `localhost:4200/callback?token=eyJ...`

Angular Router khớp `/callback` → load **CallbackComponent**:

```ts
// callback.component.ts
ngOnInit(): void {
  const token = this.route.snapshot.queryParamMap.get('token');  // đọc từ URL
  if (token) {
    this.auth.setToken(token);       // localStorage.setItem('sso_token', 'eyJ...')
    this.router.navigate(['/']);      // chuyển đến trang home
  } else {
    this.auth.redirectToSSO();       // không có token? redirect lại SSO
  }
}
```

Giờ `authGuard` chạy lại cho `/` → `isAuthenticated()` kiểm tra localStorage → có token → kiểm tra hạn → **true** → hiển thị HomeComponent.

```ts
// auth.service.ts
isAuthenticated(): boolean {
  const token = this.getToken();       // từ localStorage
  if (!token) return false;
  const payload = JSON.parse(atob(token.split('.')[1]));  // giải mã JWT payload
  return payload.exp * 1000 > Date.now();                  // kiểm tra chưa hết hạn
}
```

**HomeComponent** giải mã JWT để hiển thị thông tin user:

```ts
// home.component.ts
private auth = inject(AuthService);
user = this.auth.getUser();
//   → JSON.parse(atob(token.split('.')[1]))
//   → { sub: "admin", userId: "U001", userRole: "ADMIN", exp: 1709571234 }
```

**App1 đã xác thực thành công.**

---

### BƯỚC 5: User mở App2 (`localhost:4201`) — PHÉP MÀU SSO

Luồng tương tự bắt đầu:

1. `authGuard` → không có token trong `localStorage` của App2 → gọi `redirectToSSO()`
2. Trình duyệt chuyển đến: `http://localhost:8080/authorize?client_id=app-b&redirect_uri=http://localhost:4201/callback`

**NHƯNG** — trình duyệt **đã có cookie `sso_session`** cho `localhost:8080` từ Bước 3!

Trình duyệt tự động gửi cookie đã lưu khi truy cập vào một domain. Nên SSO nhận được cookie:

```js
// index.js — GET /authorize
const username = getSession(req);   // ← cookie tồn tại! trả về "admin"
if (username) {
  const token = issueToken(username);  // tạo JWT MỚI cho app-b
  return res.redirect("http://localhost:4201/callback?token=eyJ...");
  // ↑ BỎ QUA LOGIN HOÀN TOÀN — user không thấy trang đăng nhập
}
```

Trải nghiệm user: Mở App2 → nhấp nháy chuyển hướng → **đã xác thực tự động**. Không cần login.

---

### BƯỚC 6: Đăng xuất (Logout)

Khi user bấm logout trên App1:

```ts
// auth.service.ts
logout(): void {
  this.removeToken();    // xóa token của App1 trong localStorage
  window.location.href = `${this.SSO_URL}/logout?redirect_uri=${encodeURIComponent(this.REDIRECT_URI)}`;
}
```

SSO server xử lý:

```js
// index.js — GET /logout
app.get('/logout', (req, res) => {
  const sid = req.cookies?.sso_session;
  if (sid) sessions.delete(sid);     // xóa session khỏi Map trong bộ nhớ
  res.clearCookie('sso_session');     // xóa cookie khỏi trình duyệt
  res.redirect(back);                // redirect về App1
});
```

**Kết quả sau khi logout:**

| | App1 | SSO | App2 |
|---|---|---|---|
| Token trong localStorage | ✗ Đã xóa | N/A | ✓ **Vẫn còn** |
| Cookie sso_session | N/A | ✗ Đã xóa | N/A |

App2 **vẫn giữ JWT** trong localStorage. Nó không biết việc logout đã xảy ra cho đến khi:
- JWT hết hạn (1 tiếng), HOẶC
- User refresh trang và guard kiểm tra lại

**Tuy nhiên**, nếu JWT của App2 hết hạn và nó redirect đến SSO `/authorize`, cookie session đã bị xóa → SSO hiện form login lại. Vậy logout ở cấp SSO **có hiệu lực** — chỉ là không tức thì với app đã có JWT hợp lệ.

---

## Sơ Đồ Luồng

```
App1 (4200)                    SSO (8080)                    App2 (4201)
    │                              │                              │
    │── GET /authorize?app-a ─────>│                              │
    │                              │── chưa có cookie → redirect  │
    │                              │   đến /login                 │
    │                              │<── POST username/password    │
    │                              │── ✓ tạo cookie sso_session   │
    │                              │── ✓ tạo JWT                  │
    │<── redirect /callback?token ─│                              │
    │── lưu JWT vào localStorage   │                              │
    │── hiển thị HomeComponent ✓   │                              │
    │                              │                              │
    │                              │   GET /authorize?app-b ──────│
    │                              │── đã có cookie!              │
    │                              │── bỏ qua login               │
    │                              │── tạo JWT MỚI                │
    │                              │── redirect /callback?token ─>│
    │                              │                    lưu JWT   │
    │                              │           hiển thị Home ✓ ───│
    │                              │                              │
    │── LOGOUT ───────────────────>│                              │
    │   xóa localStorage           │── xóa session + cookie       │
    │<── redirect về ─────────────│                              │
    │   hiện login                 │     App2 vẫn còn JWT!        │
    │                              │     (cho đến khi hết hạn)    │
```

---

## Dữ Liệu Được Lưu Ở Đâu

| Dữ liệu | Lưu ở đâu | Domain | Chia sẻ? |
|---|---|---|---|
| Cookie `sso_session` | Cookie jar trình duyệt | `localhost:8080` | Có — mọi request đến :8080 đều gửi kèm |
| JWT token (App1) | `localStorage` | `localhost:4200` | Không — chỉ App1 đọc được |
| JWT token (App2) | `localStorage` | `localhost:4201` | Không — chỉ App2 đọc được |
| Session Map | Bộ nhớ SSO server | Phía server | Có — nguồn dữ liệu duy nhất |

### Tại sao SSO hoạt động:
Cookie **`sso_session`** được lưu trên domain SSO (`localhost:8080`). Khi *bất kỳ* app nào redirect trình duyệt đến `localhost:8080/authorize`, trình duyệt **tự động** đính kèm cookie này. SSO kiểm tra, tìm thấy session đang hoạt động, và cấp JWT mới mà không cần hiện trang login.

### Tại sao logout không lan truyền tức thì:
Mỗi app có **JWT riêng trong localStorage riêng**. Xóa cookie session SSO ngăn việc cấp token *mới*, nhưng không vô hiệu hóa JWT mà các app đã có. JWT là self-contained (tự chứa đầy đủ thông tin) — chúng hợp lệ cho đến khi hết hạn.

---

## Giải Pháp Logout Đồng Bộ Trong Thực Tế

### Cách 1: Front-Channel Logout
Trang logout SSO load iframe ẩn cho mỗi app đã đăng ký:
```html
<!-- SSO trang /logout -->
<iframe src="http://localhost:4200/logout-callback" hidden></iframe>
<iframe src="http://localhost:4201/logout-callback" hidden></iframe>
```
Mỗi app có route `/logout-callback` để xóa `localStorage` của chính nó.

### Cách 2: Token ngắn hạn + làm mới tự động (Silent Refresh)
- JWT hết hạn sau 5 phút (thay vì 1 tiếng)
- App định kỳ redirect đến SSO trong iframe ẩn để lấy token mới
- Nếu session SSO đã mất → refresh thất bại → app tự logout

### Cách 3: Back-Channel Logout (chuẩn OIDC)
- SSO server gọi API đến backend của từng app khi logout xảy ra
- Yêu cầu mỗi app phải có backend nhận webhook
- Được sử dụng bởi Keycloak, Okta, Auth0, v.v.
