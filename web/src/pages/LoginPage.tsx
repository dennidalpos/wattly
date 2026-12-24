import React, { useState } from 'react';
import { Lock, User } from 'lucide-react';
import { OrgLogo } from '../components/layout/OrgLogo';
import { PowerGrid } from '../components/layout/PowerGrid';
import { useAuth } from '../context/AuthContext';
import { LanguageSelect, pickLangBeforeLogin } from '../components/layout/LanguageSelect';
import { tr } from '../i18n';
import { Button, Input } from '../components/ui';

export function LoginPage() {
  const { login, org } = useAuth();
  const [loginName, setLoginName] = useState('');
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
    <div className="min-h-screen bg-(--wl-slate-950) flex items-center justify-center p-4">
      <PowerGrid />
      {/* Vetro scuro: i testi secondari sono più chiari del solito, restano leggibili anche con un fulmine dietro */}
      <div className="relative w-full max-w-sm rounded-lg border border-brand/40 bg-(--wl-slate-950)/55 backdrop-blur-sm contrast-more:bg-(--wl-slate-950) [--color-muted:var(--wl-slate-300)]">
        <div className="px-6 pt-6 flex items-center gap-3">
          <OrgLogo size="lg" />
          <div>
            <h1 className="text-lg font-semibold leading-tight text-slate-900">{org.orgName}</h1>
            {org.orgSubtitle && <p className="text-xs text-muted">{org.orgSubtitle}</p>}
          </div>
        </div>

        <form onSubmit={handleSubmit} className="p-6 space-y-4">
          <label className="block">
            <span className="block text-xs font-medium text-slate-700 mb-1">{tr('Utente o email')}</span>
            <div className="relative">
              <User className="w-4 h-4 text-muted absolute left-3 top-1/2 -translate-y-1/2" />
              <Input
                className="pl-9 bg-(--wl-slate-950)/60"
                autoFocus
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
                required
                autoComplete="current-password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
              />
            </div>
          </label>

          {error && <div className="p-3 rounded-md bg-rose-50 border border-rose-200 text-rose-700 text-xs font-medium">{error}</div>}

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
      </div>
    </div>
  );
}
