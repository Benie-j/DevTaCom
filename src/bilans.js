// Sauvegarde locale et suivi des bilans générés côté serveur.
import { Capacitor } from '@capacitor/core';
import { LocalNotifications } from '@capacitor/local-notifications';

export function createStore(db, onReady) {
  let uid = null, busy = false;
  const read = () => {
    try { return { rows: [], outbox: [], watch: [], ...JSON.parse(localStorage.getItem('dt:' + uid)) }; }
    catch { return { rows: [], outbox: [], watch: [] }; }
  };
  const edit = fn => { const d = read(); fn(d); try { localStorage.setItem('dt:' + uid, JSON.stringify(d)); } catch (e) { console.warn(e); } };
  const send = async job => {
    const { error } = await db.functions.invoke('generate-report', { body: job });
    if (!error) edit(d => { d.outbox = d.outbox.filter(j => j.id !== job.id); });
  };
  async function sync() {
    const { data: { session } } = await db.auth.getSession();
    uid = session?.user.id;
    if (!uid || busy) return;
    busy = true;
    try {
      for (const job of read().outbox) await send(job);
      const { data, error } = await db.from('conversations').select('id,created_at,report,status').order('created_at', { ascending: false }).limit(20);
      if (error) return;
      const ready = data.filter(r => r.status !== 'pending' && read().watch.includes(r.id));
      edit(d => { d.rows = data; d.watch = d.watch.filter(id => !ready.some(r => r.id === id)); });
      for (const row of ready) onReady(row);
    } finally { busy = false; }
  }
  async function add(id, transcript) {
    uid = (await db.auth.getSession()).data.session?.user.id;
    edit(d => { d.outbox.push({ id, transcript }); d.watch.push(id); });
    if (Capacitor.isNativePlatform()) LocalNotifications.requestPermissions().catch(console.warn);
    await sync();
  }
  async function retry(id) {
    edit(d => { d.watch.push(id); });
    await db.functions.invoke('generate-report', { body: { id, transcript: [] } });
    await sync();
  }
  setInterval(() => { if (uid && (read().watch.length || read().outbox.length)) sync(); }, 8000);
  document.addEventListener('visibilitychange', () => { if (!document.hidden) sync(); });
  return { add, sync, retry, rows: async () => { uid = (await db.auth.getSession()).data.session?.user.id; return read().rows; } };
}

export function notify(text) {
  if (Capacitor.isNativePlatform()) LocalNotifications.schedule({ notifications: [{ id: Date.now() % 1e9, title: 'DevTaCom', body: text }] }).catch(console.warn);
}
