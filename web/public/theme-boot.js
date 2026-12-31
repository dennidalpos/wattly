// Applica subito l'ultimo aspetto usato (tema, colore, testo, densità), prima che parta l'interfaccia: senza, ricaricando
// col tema scuro la pagina lampeggia chiara. Lo scrive web/src/lib/ui-prefs.ts; è un file a parte perché la CSP
// ammette solo script del server. Con "Come il sistema" il tema si ricalcola qui.
(function () {
  // Colori che non ci sono più → il più vicino: copia di OLD_ACCENTS in web/src/lib/look-legacy.ts
  var OLD_ACCENTS = {
    blue: 'sky', cyan: 'sky',
    teal: 'emerald', green: 'emerald',
    indigo: 'violet', purple: 'violet', fuchsia: 'violet',
    rose: 'orange', red: 'orange', amber: 'orange'
  };
  try {
    var saved = JSON.parse(localStorage.getItem('ui.boot') || 'null');
    if (!saved) return;
    if (saved.system) saved['data-theme'] = matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
    if (Object.prototype.hasOwnProperty.call(OLD_ACCENTS, saved['data-accent'])) saved['data-accent'] = OLD_ACCENTS[saved['data-accent']];
    ['data-theme', 'data-accent', 'data-density', 'data-text', 'data-width', 'data-zebra', 'data-motion'].forEach(function (k) {
      if (typeof saved[k] === 'string') document.documentElement.setAttribute(k, saved[k]);
    });
  } catch { /* copia locale assente o illeggibile: aspetto di base */ }
})();
