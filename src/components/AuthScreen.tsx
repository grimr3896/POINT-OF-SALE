import React, { useState } from 'react';
import { KeyRound, ShieldCheck } from 'lucide-react';
import { apiFetch, setAuthToken } from '../lib/api.ts';
import type { UserRole } from '../types/pos.ts';

export interface AuthAdmin {
  id: number;
  username: string;
  full_name: string;
  email: string;
  role: UserRole;
  last_login_at: string | null;
}

interface AuthScreenProps {
  businessName: string;
  onAuthenticated: (admin: AuthAdmin) => void;
}

export default function AuthScreen({ businessName, onAuthenticated }: AuthScreenProps) {
  const [username, setUsername] = useState('');
  const [loginRole, setLoginRole] = useState<'admin' | 'cashier'>('admin');
  const [password, setPassword] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');

  function getDeviceToken(): string {
    const key = 'galaxy_pos_device_token';
    let token = localStorage.getItem(key);
    if (!token) {
      const bytes = new Uint8Array(32);
      crypto.getRandomValues(bytes);
      token = Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
      localStorage.setItem(key, token);
    }
    return token;
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError('');
    setLoading(true);
    try {
      const isAdminLogin = loginRole === 'admin';
      const res = await apiFetch<{ admin: AuthAdmin; token: string }>(
        isAdminLogin ? '/api/auth/supabase-login' : '/api/auth/login',
        {
          method: 'POST',
          body: JSON.stringify({
            ...(isAdminLogin
              ? { email: username.trim().toLowerCase() }
              : { username: username.trim(), portal: 'cashier' }),
            password,
            device_token: getDeviceToken(),
            device_name: `${navigator.platform || 'Unknown platform'} · ${/Edg/i.test(navigator.userAgent) ? 'Edge' : /Chrome/i.test(navigator.userAgent) ? 'Chrome' : /Firefox/i.test(navigator.userAgent) ? 'Firefox' : /Safari/i.test(navigator.userAgent) ? 'Safari' : 'Browser'}`,
          }),
        },
      );
      setAuthToken(res.token);
      onAuthenticated(res.admin);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Sign in failed.');
    } finally {
      setLoading(false);
    }
  }

  return (
    <div className="min-h-screen bg-slate-900 flex items-center justify-center p-4">
      <div className="w-full max-w-md bg-white border border-slate-200 rounded-xl p-8 space-y-6">
        <div className="pb-5 border-b border-slate-200">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-lg bg-teal-700 text-white flex items-center justify-center shrink-0">
              <ShieldCheck className="w-5 h-5" />
            </div>
            <div>
              <h1 className="text-xl font-bold tracking-tight text-slate-900">
                {businessName || 'GALAXY INN'} POS
              </h1>
            </div>
          </div>
        </div>

        {error && (
          <div
            role="alert"
            className="p-3 bg-red-50 border border-red-200 rounded-lg text-sm text-red-700"
          >
            {error}
          </div>
        )}

        <div className="grid grid-cols-2 gap-2">
          <button
            type="button"
            onClick={() => { setLoginRole('admin'); setUsername(''); setError(''); }}
            className={`py-2.5 text-sm font-semibold rounded-lg border transition-colors cursor-pointer ${loginRole === 'admin' ? 'bg-teal-700 border-teal-700 text-white' : 'bg-white border-slate-300 text-slate-600 hover:bg-slate-50'}`}
          >
            Administrator
          </button>
          <button
            type="button"
            onClick={() => { setLoginRole('cashier'); setUsername(''); setError(''); }}
            className={`py-2.5 text-sm font-semibold rounded-lg border transition-colors cursor-pointer ${loginRole === 'cashier' ? 'bg-teal-700 border-teal-700 text-white' : 'bg-white border-slate-300 text-slate-600 hover:bg-slate-50'}`}
          >
            Cashier
          </button>
        </div>

        <form onSubmit={handleSubmit} className="space-y-4">
          <div>
            <label className="block text-sm font-medium text-slate-700 mb-1">
              {loginRole === 'admin' ? 'Administrator Email' : 'Cashier Email or Username'}
            </label>
            <input
              type="text"
              required
              autoComplete="username"
              value={username}
              onChange={(e) => setUsername(e.target.value)}
              placeholder={loginRole === 'admin' ? 'admin@example.com' : 'cashier email or username'}
              className="w-full px-3.5 py-2.5 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-teal-600 focus:border-teal-600"
            />
          </div>

          <div>
            <label className="block text-sm font-medium text-slate-700 mb-1">Password</label>
            <input
              type="password"
              required
              autoComplete="current-password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              placeholder="Enter password"
              className="w-full px-3.5 py-2.5 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-teal-600 focus:border-teal-600"
            />
          </div>

          <button
            type="submit"
            disabled={loading}
            className="w-full flex items-center justify-center gap-2 py-2.5 px-4 bg-teal-700 hover:bg-teal-800 disabled:opacity-60 text-white text-sm font-semibold rounded-lg transition-colors cursor-pointer"
          >
            <KeyRound className="w-4 h-4" />
            <span>{loading ? 'Signing in...' : 'Sign In'}</span>
          </button>
        </form>
      </div>
    </div>
  );
}
