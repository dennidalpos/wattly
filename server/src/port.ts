import net from 'node:net';

export const PORT = Number(process.env.PORT || 3000);
export const HOST = process.env.HOST || '0.0.0.0';

/** Apre e richiude la porta: se non si può, l'avvio si ferma prima di toccare i dati (che possono essere in uso da un altro Wattly). */
export const checkPort = () => new Promise<void>((resolve, reject) => {
  const probe = net.createServer((s) => { s.destroy(); });
  probe.once('error', reject);
  probe.listen(PORT, HOST, () => { probe.close(() => resolve()); });
});
