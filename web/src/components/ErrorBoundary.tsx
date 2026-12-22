import React from 'react';
import { tr } from '../i18n';

interface State { error: Error | null }

/**
 * Se una pagina va in errore mostra un messaggio con "Ricarica" invece di una pagina bianca.
 * `resetKey` (es. l'indirizzo della pagina) azzera l'errore quando si cambia pagina.
 */
export class ErrorBoundary extends React.Component<{ children: React.ReactNode; resetKey?: string }, State> {
  state: State = { error: null };

  static getDerivedStateFromError(error: Error): State {
    return { error };
  }

  componentDidCatch(error: Error, info: React.ErrorInfo) {
    console.error('Errore nella pagina:', error, info.componentStack);
  }

  componentDidUpdate(prev: { resetKey?: string }) {
    if (this.state.error && prev.resetKey !== this.props.resetKey) this.setState({ error: null });
  }

  render() {
    if (!this.state.error) return this.props.children;
    const chunk = /Loading chunk|dynamically imported module|Failed to fetch/i.test(this.state.error.message);
    return (
      <div role="alert" className="max-w-lg mx-auto mt-10 bg-white border border-rose-200 rounded-lg p-6 space-y-3 text-sm">
        <h2 className="font-semibold text-rose-800">{tr('Questa pagina non si è caricata correttamente')}</h2>
        <p className="text-slate-600">
          {chunk
            ? tr('Il gestionale è stato aggiornato mentre era aperto: ricaricare la pagina per usare la versione nuova.')
            : tr('Si è verificato un errore imprevisto. Ricaricare la pagina; se il problema si ripete, avvisare l\'amministratore indicando cosa si stava facendo.')}
        </p>
        <details className="text-xs text-muted"><summary className="cursor-pointer">{tr('Dettaglio tecnico')}</summary>{this.state.error.message}</details>
        <div className="flex gap-2">
          <button onClick={() => window.location.reload()} className="px-4 py-2 rounded-md bg-brand text-white font-semibold cursor-pointer">{tr('Ricarica')}</button>
          <button onClick={() => { window.location.href = '/'; }} className="px-4 py-2 rounded-md border border-field font-semibold cursor-pointer">{tr('Torna a Oggi')}</button>
        </div>
      </div>
    );
  }
}
