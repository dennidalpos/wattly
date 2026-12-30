import React, { useState } from 'react';
import { Lock, User } from 'lucide-react';
import { LoginFrame } from '../components/layout/LoginFrame';
import { LAST_LOGIN_KEY, useAuth } from '../context/AuthContext';
import { LanguageSelect, pickLangBeforeLogin } from '../components/layout/LanguageSelect';
import { tr } from '../i18n';
import { Notice, Button, Input } from '../components/ui';

function readLastLogin(): string {
  try { return localStorage.getItem(LAST_LOGIN_KEY) || ''; } catch { return ''; }
}

export function LoginPage() {
  const { login } = useAuth();
  const [initialLogin] = useState<string>(() => readLastLogin());
  const [loginName, setLoginName] = useState(initialLogin);
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    setLoading(true);
    try {
      await login(loginName.trim(), password);
    } catch (err) {
      setError((err as Error).message || tr('Accesso non riuscito'));
    } finally {
      setLoading(false);
    }
  };

  return (
    <LoginFrame>
      <form onSubmit={handleSubmit} className="p-6 space-y-4">
        <label className="block">
          <span className="block text-xs font-medium text-slate-700 mb-1">{tr('Utente o email')}</span>
          <div className="relative">
            <User className="w-4 h-4 text-muted absolute left-3 top-1/2 -translate-y-1/2" />
            <Input
              className="pl-9 bg-(--wl-slate-950)/60"
              autoFocus={!initialLogin}
              required
              autoComplete="username"
              value={loginName}
              onChange={(e) => setLoginName(e.target.value)}
            />
          </div>
        </label>
        <label className="block">
          <span className="block text-xs font-medium text-slate-700 mb-1">{tr('Password')}</span>
          <div className="relative">
            <Lock className="w-4 h-4 text-muted absolute left-3 top-1/2 -translate-y-1/2" />
            <Input
              className="pl-9 bg-(--wl-slate-950)/60"
              type="password"
              autoFocus={Boolean(initialLogin)}
              required
              autoComplete="current-password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
            />
          </div>
        </label>

        {error && <Notice tone="error">{error}</Notice>}

        <Button
          type="submit"
          disabled={loading}
          variant="primary" className="w-full"
        >
          {loading ? tr('Accesso…') : tr('Accedi')}
        </Button>
        <p className="text-xs text-muted leading-relaxed">
          {tr('Le credenziali le fornisce l\'amministratore.')}
        </p>
        <LanguageSelect onPick={pickLangBeforeLogin} className="text-muted" />
      </form>
    </LoginFrame>
  );
}
