import { Injectable } from '@angular/core';

@Injectable({ providedIn: 'root' })
export class AuthService {
  private readonly SSO_URL = 'http://localhost:8080';
  private readonly CLIENT_ID = 'app-a';
  private readonly REDIRECT_URI = 'http://localhost:4200/callback';
  private readonly TOKEN_KEY = 'sso_token';

  getToken(): string | null {
    return localStorage.getItem(this.TOKEN_KEY);
  }

  setToken(token: string): void {
    localStorage.setItem(this.TOKEN_KEY, token);
  }

  removeToken(): void {
    localStorage.removeItem(this.TOKEN_KEY);
  }

  isAuthenticated(): boolean {
    const token = this.getToken();
    if (!token) return false;
    try {
      const payload = JSON.parse(atob(token.split('.')[1]));
      return payload.exp * 1000 > Date.now();
    } catch {
      return false;
    }
  }

  getUser(): { sub: string; userId: string; userRole: string } | null {
    const token = this.getToken();
    if (!token) return null;
    try {
      return JSON.parse(atob(token.split('.')[1]));
    } catch {
      return null;
    }
  }

  redirectToSSO(): void {
    const state = Math.random().toString(36).slice(2);
    const url = `${this.SSO_URL}/authorize?client_id=${this.CLIENT_ID}&redirect_uri=${encodeURIComponent(this.REDIRECT_URI)}&state=${state}`;
    window.location.href = url;
  }

  logout(): void {
    this.removeToken();
    window.location.href = `${this.SSO_URL}/logout?redirect_uri=${encodeURIComponent(this.REDIRECT_URI)}`;
  }
}
