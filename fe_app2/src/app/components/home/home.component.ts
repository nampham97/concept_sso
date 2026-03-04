import { Component, inject } from '@angular/core';
import { AuthService } from '../../services/auth.service';

@Component({
  selector: 'app-home',
  standalone: true,
  template: `
    <div class="container">
      <div class="card">
        <span class="badge">App 2</span>
        <h1>SSO Demo — App 2</h1>
        <p class="subtitle">Port 4201 &middot; client_id: app-b</p>

        @if (user) {
          <div class="info">
            <div class="row"><span class="label">Username</span><span class="value">{{ user.sub }}</span></div>
            <div class="row"><span class="label">User ID</span><span class="value">{{ user.userId }}</span></div>
            <div class="row"><span class="label">Role</span><span class="value role">{{ user.userRole }}</span></div>
          </div>
        }

        <div class="actions">
          <a class="link" href="http://localhost:4200" target="_blank">Open App 1 (4200) →</a>
          <button class="btn-logout" (click)="logout()">Logout</button>
        </div>
      </div>
    </div>
  `,
  styles: [`
    .container { min-height: 100vh; display: flex; align-items: center; justify-content: center;
                 background: #0f172a; font-family: 'Segoe UI', sans-serif; }
    .card { background: #1e293b; border: 1px solid #334155; border-radius: 12px;
            padding: 40px 36px; width: 420px; box-shadow: 0 20px 40px rgba(0,0,0,.4); }
    .badge { display: inline-block; background: rgba(16,185,129,.15); border: 1px solid rgba(16,185,129,.3);
             color: #34d399; font-size: 11px; font-weight: 700; letter-spacing: 2px;
             text-transform: uppercase; padding: 3px 10px; border-radius: 20px; margin-bottom: 14px; }
    h1 { color: #f1f5f9; font-size: 22px; margin-bottom: 4px; }
    .subtitle { color: #64748b; font-size: 13px; margin-bottom: 28px; }
    .info { background: #0f172a; border-radius: 8px; padding: 16px; margin-bottom: 24px; }
    .row { display: flex; justify-content: space-between; padding: 6px 0;
           border-bottom: 1px solid #1e293b; }
    .row:last-child { border-bottom: none; }
    .label { color: #64748b; font-size: 13px; }
    .value { color: #e2e8f0; font-size: 13px; font-weight: 600; }
    .role { color: #34d399; }
    .actions { display: flex; justify-content: space-between; align-items: center; }
    .link { color: #34d399; font-size: 13px; text-decoration: none; }
    .link:hover { text-decoration: underline; }
    .btn-logout { padding: 8px 20px; background: rgba(239,68,68,.15); border: 1px solid rgba(239,68,68,.3);
                  color: #fca5a5; border-radius: 8px; font-size: 13px; cursor: pointer; }
    .btn-logout:hover { background: rgba(239,68,68,.25); }
  `]
})
export class HomeComponent {
  private auth = inject(AuthService);
  user = this.auth.getUser();
  logout() { this.auth.logout(); }
}
