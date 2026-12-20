import React, { useState } from 'react';
import { Lock, User, Zap } from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { LanguageSelect, pickLangBeforeLogin } from '../components/LanguageSelect';
import { tr } from '../i18n';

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
        <div className="bg-sky-900 text-white px-6 py-6 flex items-center gap-3">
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
              <User className="w-4 h-4 text-slate-500 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                autoFocus
                required
                autoComplete="username"
                value={loginName}
                onChange={(e) => setLoginName(e.target.value)}
                className="w-full pl-9 pr-3 py-2.5 border border-slate-300 rounded-lg text-sm focus:ring-2 focus:ring-sky-500 focus:border-sky-500 outline-none"
              />
            </div>
          </label>
          <label className="block">
            <span className="block text-xs font-bold text-slate-700 mb-1">{tr('Password')}</span>
            <div className="relative">
              <Lock className="w-4 h-4 text-slate-500 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="password"
                required
                autoComplete="current-password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                className="w-full pl-9 pr-3 py-2.5 border border-slate-300 rounded-lg text-sm focus:ring-2 focus:ring-sky-500 focus:border-sky-500 outline-none"
              />
            </div>
          </label>

          {error && <div className="p-3 rounded-lg bg-red-50 border border-red-200 text-red-700 text-xs font-semibold">{error}</div>}

          <button
            type="submit"
            disabled={loading}
            className="w-full py-2.5 rounded-lg bg-sky-800 hover:bg-sky-900 disabled:opacity-60 text-white text-sm font-bold cursor-pointer"
          >
            {loading ? tr('Accesso…') : tr('Accedi')}
          </button>
          <p className="text-xs text-slate-500 leading-relaxed">
            {tr('Usa le credenziali del gestionale fornite dall\'amministratore. Se la tua agenzia ha un portale, lo colleghi dopo l\'accesso da')} <strong>{tr('Impostazioni → Portale agenzia')}</strong>.
          </p>
          <LanguageSelect onPick={pickLangBeforeLogin} className="text-slate-500" />
        </form>
      </div>
    </div>
  );
}
