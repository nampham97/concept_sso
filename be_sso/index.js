require('dotenv').config();
const express = require('express');
const jwt = require('jsonwebtoken');
const cookieParser = require('cookie-parser');

const app = express();
app.use(express.json());
app.use(express.urlencoded({ extended: true }));
app.use(cookieParser());

// ─── Config ───────────────────────────────────────────────
const SECRET       = process.env.JWT_SECRET || 'mock-sso-secret';
const EXPIRES_IN   = parseInt(process.env.JWT_EXPIRES_IN || '3600');
const PORT         = parseInt(process.env.PORT || '8080');
const ALLOWED_ORIGINS = (process.env.ALLOWED_ORIGINS || '').split(',').map(s => s.trim());

// Đọc users từ env: USER_<NAME>=<userId>|<role>|<password>
const USERS = {};
for (const [key, val] of Object.entries(process.env)) {
  if (key.startsWith('USER_')) {
    const [userId, role, password] = val.split('|');
    const username = key.replace('USER_', '').toLowerCase();
    USERS[username] = { userId, role, password };
  }
}
console.log(`[SSO] Loaded ${Object.keys(USERS).length} users:`, Object.keys(USERS));

// ─── CORS ─────────────────────────────────────────────────
app.use((req, res, next) => {
  const origin = req.headers.origin;
  if (!origin || ALLOWED_ORIGINS.includes(origin)) {
    res.setHeader('Access-Control-Allow-Origin', origin || '*');
  }
  res.setHeader('Access-Control-Allow-Credentials', 'true');
  res.setHeader('Access-Control-Allow-Methods', 'GET,POST,OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type,Authorization');
  if (req.method === 'OPTIONS') return res.sendStatus(204);
  next();
});

// ─── Session đơn giản (in-memory) ─────────────────────────
// Lưu user đã login theo sessionId (cookie)
const sessions = new Map(); // sessionId → username

function getSession(req) {
  const sid = req.cookies?.sso_session;
  return sid ? sessions.get(sid) : null;
}

function createSession(res, username) {
  const sid = Math.random().toString(36).slice(2) + Date.now().toString(36);
  sessions.set(sid, username);
  res.cookie('sso_session', sid, {
    httpOnly: true,
    sameSite: 'lax',
    maxAge: EXPIRES_IN * 1000
  });
  return sid;
}

// ─── JWT ──────────────────────────────────────────────────
function issueToken(username) {
  const user = USERS[username];
  return jwt.sign(
    {
      sub:      username,
      userId:   user.userId,
      userRole: user.role,
    },
    SECRET,
    { expiresIn: EXPIRES_IN, issuer: 'mock-sso' }
  );
}

// ─── Routes ───────────────────────────────────────────────

/**
 * GET /authorize?client_id=app-a&redirect_uri=http://...&state=...
 * Angular redirect đến đây khi chưa có token
 */
app.get('/authorize', (req, res) => {
  const { redirect_uri, state, client_id } = req.query;

  if (!redirect_uri) return res.status(400).send('Missing redirect_uri');

  // Kiểm tra origin whitelist
  const origin = new URL(redirect_uri).origin;
  if (!ALLOWED_ORIGINS.includes(origin)) {
    return res.status(403).send(`Origin not allowed: ${origin}`);
  }

  // Đã có session → cấp token luôn
  const username = getSession(req);
  if (username) {
    const token = issueToken(username);
    const redirectBack = buildRedirectUrl(redirect_uri, token, state);
    console.log(`[SSO] Session found for ${username}, redirecting to ${origin}`);
    return res.redirect(redirectBack);
  }

  // Chưa login → hiện login form
  const loginUrl = `/login?redirect_uri=${encodeURIComponent(redirect_uri)}`
    + (state ? `&state=${encodeURIComponent(state)}` : '')
    + (client_id ? `&client_id=${client_id}` : '');

  res.redirect(loginUrl);
});

/**
 * GET /login  — Hiển thị form
 */
app.get('/login', (req, res) => {
  const { redirect_uri, state, client_id, error } = req.query;
  res.send(renderLoginPage({ redirect_uri, state, client_id, error }));
});

/**
 * POST /login  — Xử lý submit form
 */
app.post('/login', (req, res) => {
  const { username, password, redirect_uri, state } = req.body;

  const user = USERS[username?.toLowerCase()];

  if (!user || user.password !== password) {
    const qs = new URLSearchParams({ redirect_uri, state, error: '1' }).toString();
    return res.redirect(`/login?${qs}`);
  }

  // Tạo session cookie
  createSession(res, username.toLowerCase());

  const token = issueToken(username.toLowerCase());
  const redirectBack = buildRedirectUrl(redirect_uri, token, state);

  console.log(`[SSO] Login OK: ${username} (${user.userId}, ${user.role})`);
  res.redirect(redirectBack);
});

/**
 * POST /validate
 * Body: { token: "eyJ..." }
 * Backend apps gọi để verify token
 */
app.post('/validate', (req, res) => {
  const { token } = req.body;
  if (!token) return res.status(400).json({ valid: false, error: 'Missing token' });

  try {
    const payload = jwt.verify(token, SECRET, { issuer: 'mock-sso' });
    res.json({
      valid:    true,
      userId:   payload.userId,
      username: payload.sub,
      userRole: payload.userRole,
      exp:      payload.exp,
    });
  } catch (err) {
    res.json({ valid: false, error: err.message });
  }
});

/**
 * GET /logout?redirect_uri=http://...
 */
app.get('/logout', (req, res) => {
  const sid = req.cookies?.sso_session;
  if (sid) sessions.delete(sid);
  res.clearCookie('sso_session');
  const back = req.query.redirect_uri || '/login';
  res.redirect(back);
});

// ─── Helpers ──────────────────────────────────────────────

function buildRedirectUrl(redirectUri, token, state) {
  const url = new URL(redirectUri);
  url.searchParams.set('token', token);
  if (state) url.searchParams.set('state', state);
  return url.toString();
}

function renderLoginPage({ redirect_uri, state, client_id, error }) {
  return `<!DOCTYPE html>
<html lang="vi">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>Mock SSO Login</title>
<style>
  *{margin:0;padding:0;box-sizing:border-box}
  body{font-family:'Segoe UI',sans-serif;background:#0f172a;min-height:100vh;
       display:flex;align-items:center;justify-content:center}
  .card{background:#1e293b;border:1px solid #334155;border-radius:12px;
        padding:40px 36px;width:380px;box-shadow:0 20px 40px rgba(0,0,0,.4)}
  .tag{display:inline-block;background:rgba(99,102,241,.15);border:1px solid rgba(99,102,241,.3);
       color:#a5b4fc;font-size:11px;font-weight:700;letter-spacing:2px;text-transform:uppercase;
       padding:3px 10px;border-radius:20px;margin-bottom:14px}
  h1{color:#f1f5f9;font-size:22px;font-weight:700;margin-bottom:4px}
  .sub{color:#64748b;font-size:13px;margin-bottom:28px}
  .err{background:rgba(239,68,68,.1);border:1px solid rgba(239,68,68,.25);
       color:#fca5a5;padding:10px 14px;border-radius:8px;font-size:13px;margin-bottom:18px}
  label{display:block;color:#94a3b8;font-size:12px;font-weight:600;
        text-transform:uppercase;letter-spacing:.5px;margin-bottom:6px}
  input{width:100%;padding:10px 14px;background:#0f172a;border:1px solid #334155;
        border-radius:8px;color:#f1f5f9;font-size:14px;outline:none;transition:border .2s}
  input:focus{border-color:#6366f1}
  .fg{margin-bottom:18px}
  button{width:100%;padding:11px;background:linear-gradient(135deg,#6366f1,#8b5cf6);
         color:#fff;border:none;border-radius:8px;font-size:14px;font-weight:600;
         cursor:pointer;margin-top:4px;transition:opacity .2s}
  button:hover{opacity:.88}
  .hint{margin-top:24px;padding:12px;background:#0f172a;border-radius:8px;
        border:1px dashed #334155}
  .hint p{color:#475569;font-size:11px;margin-bottom:4px;font-weight:600;text-transform:uppercase}
  .hint table{width:100%;border-collapse:collapse}
  .hint td{color:#64748b;font-size:12px;padding:2px 0}
  .hint td:first-child{color:#94a3b8;width:80px}
</style>
</head>
<body>
<div class="card">
  <div class="tag">Mock SSO</div>
  <h1>Đăng nhập</h1>
  <p class="sub">${client_id ? `Client: <b style="color:#a5b4fc">${client_id}</b>` : 'Internal Auth Server'}</p>

  ${error ? '<div class="err">⚠ Sai tên đăng nhập hoặc mật khẩu</div>' : ''}

  <form method="POST" action="/login">
    <input type="hidden" name="redirect_uri" value="${redirect_uri || ''}">
    <input type="hidden" name="state" value="${state || ''}">
    <div class="fg">
      <label>Tên đăng nhập</label>
      <input type="text" name="username" placeholder="admin / nampd / tester" required autofocus>
    </div>
    <div class="fg">
      <label>Mật khẩu</label>
      <input type="password" name="password" placeholder="••••••••" required>
    </div>
    <button type="submit">Đăng nhập →</button>
  </form>

  <div class="hint">
    <p>Mock users</p>
    <table>
      <tr><td>admin</td><td>admin123</td><td style="color:#818cf8">ADMIN</td></tr>
      <tr><td>nampd</td><td>password</td><td style="color:#34d399">LOAN_OFFICER</td></tr>
      <tr><td>tester</td><td>test123</td><td style="color:#94a3b8">VIEWER</td></tr>
    </table>
  </div>
</div>
</body>
</html>`;
}

// ─── Start ────────────────────────────────────────────────
app.listen(PORT, () => {
  console.log(`[SSO] Mock SSO Server running at http://localhost:${PORT}`);
  console.log(`[SSO] Endpoints:`);
  console.log(`      GET  /authorize?client_id=&redirect_uri=&state=`);
  console.log(`      POST /validate  { token }`);
  console.log(`      GET  /logout?redirect_uri=`);
});
