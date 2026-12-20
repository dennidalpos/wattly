import React, { useState } from 'react';
import { Lock, User, Zap } from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { LanguageSelect, pickLangBeforeLogin } from '../components/LanguageSelect';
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
    <div className="min-h-screen bg-gradient-to-br from-slate-900 via-sky-950 to-slate-900 flex items-center justify-center p-4">
      <div className="w-full max-w-sm bg-white rounded-2xl shadow-2xl overflow-hidden">
        <div className="bg-brand-strong text-white px-6 py-6 flex items-center gap-3">
          <div className="p-2.5 bg-sky-700 rounded-xl"><Zap className="w-6 h-6 text-amber-300" /></div>
          <div>
            <h1 className="text-lg font-extrabold tracking-tight leading-tight">{org.orgName}</h1>
            {org.orgSubtitle && <p className="text-xs text-sky-200">{org.orgSubtitle}</p>}
          </div>
        </div>

        <form onSubmit={handleSubmit} className="p-6 space-y-4">
          <label className="block">
            <span className="block text-xs font-bold text-slate-700 mb-1">{tr('Utente o email')}</span>
            <div className="relative">
              <User className="w-4 h-4 text-muted absolute left-3 top-1/2 -translate-y-1/2" />
              <Input
                className="pl-9"
                autoFocus
                required
                autoComplete="username"
                value={loginName}
                onChange={(e) => setLoginName(e.target.value)}
              />
            </div>
          </label>
          <label className="block">
            <span className="block text-xs font-bold text-slate-700 mb-1">{tr('Password')}</span>
            <div className="relative">
              <Lock className="w-4 h-4 text-muted absolute left-3 top-1/2 -translate-y-1/2" />
              <Input
                className="pl-9"
                type="password"
                required
                autoComplete="current-password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
              />
            </div>
          </label>

          {error && <div className="p-3 rounded-lg bg-rose-50 border border-rose-200 text-rose-700 text-xs font-semibold">{error}</div>}

          <Button
            type="submit"
            disabled={loading}
            variant="primary" className="w-full"
          >
            {loading ? tr('Accesso…') : tr('Accedi')}
          </Button>
          <p className="text-xs text-muted leading-relaxed">
            {tr('Usa le credenziali del gestionale fornite dall\'amministratore. Se la tua agenzia ha un portale, lo colleghi dopo l\'accesso da')} <strong>{tr('Impostazioni → Portale agenzia')}</strong>.
          </p>
          <LanguageSelect onPick={pickLangBeforeLogin} className="text-muted" />
        </form>
      </div>
    </div>
  );
}
