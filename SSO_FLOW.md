# SSO Flow — Detailed Guide

## Architecture

```
┌──────────────────┐     ┌──────────────────┐     ┌──────────────────┐
│   App1 (Angular) │     │   SSO Server     │     │   App2 (Angular) │
│   localhost:4200  │     │   localhost:8080  │     │   localhost:4201  │
│   client_id=app-a │     │                  │     │   client_id=app-b │
└──────────────────┘     └──────────────────┘     └──────────────────┘
```

### 3 Players

| Player | URL | Role |
|---|---|---|
| **SSO Server** | `localhost:8080` | Owns the login page, session cookie, issues JWT |
| **App1** (Angular) | `localhost:4200` | `client_id=app-a` |
| **App2** (Angular) | `localhost:4201` | `client_id=app-b` |

### Key Files

```
be_sso/
  .env              ← config: port, JWT secret, users, allowed origins
  index.js          ← SSO server: /authorize, /login, /validate, /logout

fe_app1/src/app/
  services/auth.service.ts       ← token storage, SSO redirect, JWT decode
  guards/auth.guard.ts           ← route guard: no token → redirect to SSO
  components/callback/callback.component.ts  ← receives token from SSO
  components/home/home.component.ts          ← display user info
  app.routes.ts                  ← "/" (guarded), "/callback"

fe_app2/src/app/
  (same structure, different client_id + port)
```

---

## The Full SSO Flow — Step by Step

### STEP 1: User opens App1 (`localhost:4200`)

Angular Router loads route `""` which has `canActivate: [authGuard]`.

```ts
// app.routes.ts
{ path: '', component: HomeComponent, canActivate: [authGuard] }
```

**authGuard** runs → checks `localStorage` for token:

```ts
// auth.guard.ts
const auth = inject(AuthService);
if (auth.isAuthenticated()) {    // checks localStorage → no token → false
  return true;
}
auth.redirectToSSO();            // ← triggers browser redirect
return false;
```

**`redirectToSSO()`** builds SSO URL and does a **full browser redirect** (not an API call):

```ts
// auth.service.ts
redirectToSSO(): void {
  const state = Math.random().toString(36).slice(2);
  const url = `${this.SSO_URL}/authorize?client_id=${this.CLIENT_ID}&redirect_uri=${encodeURIComponent(this.REDIRECT_URI)}&state=${state}`;
  window.location.href = url;
  // Browser navigates to:
  // http://localhost:8080/authorize?client_id=app-a
  //   &redirect_uri=http%3A%2F%2Flocalhost%3A4200%2Fcallback
  //   &state=abc123
}
```

Key point: **`window.location.href`** = browser leaves Angular entirely, goes to SSO domain.

---

### STEP 2: SSO Server receives `/authorize`

```js
// index.js — GET /authorize
app.get('/authorize', (req, res) => {
  const { redirect_uri, state, client_id } = req.query;

  // 1. Validate redirect_uri is in whitelist
  const origin = new URL(redirect_uri).origin;  // "http://localhost:4200"
  if (!ALLOWED_ORIGINS.includes(origin)) {
    return res.status(403).send(`Origin not allowed`);
  }

  // 2. Check: does browser already have sso_session cookie?
  const username = getSession(req);  // reads req.cookies.sso_session → looks up in Map
  if (username) {
    // YES → skip login, issue token immediately (THIS IS THE SSO MAGIC for App2)
    const token = issueToken(username);
    return res.redirect(buildRedirectUrl(redirect_uri, token, state));
  }

  // 3. NO session → redirect to login form
  res.redirect(`/login?redirect_uri=...&client_id=app-a`);
});
```

First time → **no cookie** → redirects browser to `/login` page.

---

### STEP 3: User sees login form, submits credentials

The login form is **hosted on SSO server** (`localhost:8080/login`). The form POSTs back to SSO:

```html
<!-- index.js — renderLoginPage() -->
<form method="POST" action="/login">
  <input type="hidden" name="redirect_uri" value="http://localhost:4200/callback">
  <input type="hidden" name="state" value="abc123">
  <input type="text" name="username" />
  <input type="password" name="password" />
  <button type="submit">Login</button>
</form>
```

**SSO handles POST `/login`:**

```js
// index.js — POST /login
app.post('/login', (req, res) => {
  const { username, password, redirect_uri, state } = req.body;
  const user = USERS[username?.toLowerCase()];

  if (!user || user.password !== password) {
    return res.redirect(`/login?error=1`);  // wrong password → show error
  }

  // ★ Create session cookie on SSO domain (localhost:8080)
  createSession(res, username.toLowerCase());
  //   → res.cookie('sso_session', '<random_id>', { httpOnly, sameSite: 'lax' })
  //   → stores in memory Map: { random_id → "admin" }

  // ★ Issue JWT token
  const token = issueToken(username.toLowerCase());
  //   → jwt.sign({ sub: "admin", userId: "U001", userRole: "ADMIN" }, SECRET)

  // ★ Redirect BACK to Angular app with token in URL
  res.redirect("http://localhost:4200/callback?token=eyJhbG...&state=abc123");
});
```

After this step, the browser has:
- **Cookie `sso_session`** stored on `localhost:8080` domain (set by SSO, browser keeps it)
- Being redirected to `localhost:4200/callback?token=eyJ...`

---

### STEP 4: Angular App1 receives the token

Browser lands on `localhost:4200/callback?token=eyJ...`

Angular Router matches `/callback` → loads **CallbackComponent**:

```ts
// callback.component.ts
ngOnInit(): void {
  const token = this.route.snapshot.queryParamMap.get('token');  // reads from URL
  if (token) {
    this.auth.setToken(token);       // localStorage.setItem('sso_token', 'eyJ...')
    this.router.navigate(['/']);      // navigate to home page
  } else {
    this.auth.redirectToSSO();       // no token? redirect to SSO again
  }
}
```

Now `authGuard` runs again for `/` → `isAuthenticated()` checks localStorage → finds token → checks expiry → **true** → renders HomeComponent.

```ts
// auth.service.ts
isAuthenticated(): boolean {
  const token = this.getToken();       // from localStorage
  if (!token) return false;
  const payload = JSON.parse(atob(token.split('.')[1]));  // decode JWT payload
  return payload.exp * 1000 > Date.now();                  // check not expired
}
```

**HomeComponent** decodes the JWT to display user info:

```ts
// home.component.ts
private auth = inject(AuthService);
user = this.auth.getUser();
//   → JSON.parse(atob(token.split('.')[1]))
//   → { sub: "admin", userId: "U001", userRole: "ADMIN", exp: 1709571234 }
```

**App1 is now authenticated.**

---

### STEP 5: User opens App2 (`localhost:4201`) — THE SSO MAGIC

Exact same flow starts:

1. `authGuard` → no token in App2's `localStorage` → calls `redirectToSSO()`
2. Browser navigates to: `http://localhost:8080/authorize?client_id=app-b&redirect_uri=http://localhost:4201/callback`

**BUT** — the browser **already has the `sso_session` cookie** for `localhost:8080` from Step 3!

The browser automatically sends stored cookies when navigating to a domain. So SSO receives the cookie:

```js
// index.js — GET /authorize
const username = getSession(req);   // ← cookie exists! returns "admin"
if (username) {
  const token = issueToken(username);  // issue a NEW JWT for app-b
  return res.redirect("http://localhost:4201/callback?token=eyJ...");
  // ↑ SKIPS LOGIN ENTIRELY — user never sees login page
}
```

User experience: App2 opens → brief redirect flash → **authenticated automatically**. No login form.

---

### STEP 6: Logout

When user clicks logout on App1:

```ts
// auth.service.ts
logout(): void {
  this.removeToken();    // clear App1's localStorage
  window.location.href = `${this.SSO_URL}/logout?redirect_uri=${encodeURIComponent(this.REDIRECT_URI)}`;
}
```

SSO server handles:

```js
// index.js — GET /logout
app.get('/logout', (req, res) => {
  const sid = req.cookies?.sso_session;
  if (sid) sessions.delete(sid);     // delete session from in-memory Map
  res.clearCookie('sso_session');     // clear cookie from browser
  res.redirect(back);                // redirect back to App1
});
```

**What happens after logout:**

| | App1 | SSO | App2 |
|---|---|---|---|
| localStorage token | ✗ Cleared | N/A | ✓ **Still exists** |
| SSO session cookie | N/A | ✗ Cleared | N/A |

App2 **still has its JWT** in localStorage. It won't know logout happened until:
- The JWT expires (1 hour), OR
- User manually refreshes and the guard re-checks

**However**, if App2's token expires and it redirects to SSO `/authorize`, the session cookie is gone → SSO shows login form again. So SSO-level logout **does** work — just not instantly for apps that already have a valid JWT.

---

## Sequence Diagram

```
App1 (4200)                    SSO (8080)                    App2 (4201)
    │                              │                              │
    │── GET /authorize?app-a ─────>│                              │
    │                              │── no cookie → redirect       │
    │                              │   to /login                  │
    │                              │<── POST username/password    │
    │                              │── ✓ set cookie sso_session   │
    │                              │── ✓ issue JWT                │
    │<── redirect /callback?token ─│                              │
    │── save JWT to localStorage   │                              │
    │── show HomeComponent ✓       │                              │
    │                              │                              │
    │                              │   GET /authorize?app-b ──────│
    │                              │── cookie exists!             │
    │                              │── skip login                 │
    │                              │── issue NEW JWT              │
    │                              │── redirect /callback?token ─>│
    │                              │                     save JWT │
    │                              │              show Home ✓ ────│
    │                              │                              │
    │── LOGOUT ───────────────────>│                              │
    │   clear localStorage         │── delete session + cookie    │
    │<── redirect back ───────────│                              │
    │   show login                 │        App2 still has JWT!   │
    │                              │        (until it expires)    │
```

---

## Where each piece of data lives

| Data | Stored where | Domain | Shared? |
|---|---|---|---|
| `sso_session` cookie | Browser cookie jar | `localhost:8080` | Yes — any request to :8080 sends it |
| JWT token (App1) | `localStorage` | `localhost:4200` | No — only App1 can read it |
| JWT token (App2) | `localStorage` | `localhost:4201` | No — only App2 can read it |
| Session Map | SSO server memory | Server-side | Yes — single source of truth |

### Why SSO works:
The **`sso_session` cookie** is stored on the SSO domain (`localhost:8080`). When *any* app redirects the browser to `localhost:8080/authorize`, the browser **automatically** attaches this cookie. SSO checks it, finds an active session, and issues a new JWT without showing the login page.

### Why logout doesn't propagate:
Each app has its **own JWT in its own `localStorage`**. Clearing the SSO session cookie prevents *new* tokens from being issued, but doesn't invalidate JWTs that apps already have. JWTs are self-contained — they're valid until they expire.

---

## Production solutions for cross-app logout

### Option 1: Front-Channel Logout
SSO logout page loads hidden iframes for each registered app:
```html
<!-- SSO /logout page -->
<iframe src="http://localhost:4200/logout-callback" hidden></iframe>
<iframe src="http://localhost:4201/logout-callback" hidden></iframe>
```
Each app's `/logout-callback` clears its own `localStorage`.

### Option 2: Short-lived tokens + silent refresh
- JWTs expire in 5 minutes (not 1 hour)
- Apps periodically redirect to SSO in a hidden iframe to get a fresh token
- If SSO session is gone → refresh fails → app logs out

### Option 3: Back-Channel Logout (OIDC standard)
- SSO server calls each app's backend when logout happens
- Requires apps to have a backend that can receive webhook-style calls
- Used by Keycloak, Okta, Auth0, etc.
