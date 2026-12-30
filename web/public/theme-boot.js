// Applica subito l'ultimo aspetto usato (tema, colore, testo, densità), prima che parta l'interfaccia: senza, ricaricando
// col tema scuro la pagina lampeggia chiara. Lo scrive web/src/lib/ui-prefs.ts; è un file a parte perché la CSP
// ammette solo script del server. Con "Come il sistema" il tema si ricalcola qui.
(function () {
  try {
    var saved = JSON.parse(localStorage.getItem('ui.boot') || 'null');
    if (!saved) return;
    if (saved.system) { saved['data-theme'] = matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light'; saved['data-variant'] = 'none'; }
    ['data-theme', 'data-variant', 'data-accent', 'data-density', 'data-text', 'data-width', 'data-corners', 'data-sidebar', 'data-font', 'data-zebra', 'data-motion'].forEach(function (k) {
      if (typeof saved[k] === 'string') document.documentElement.setAttribute(k, saved[k]);
    });
  } catch { /* copia locale assente o illeggibile: aspetto di base */ }
})();
