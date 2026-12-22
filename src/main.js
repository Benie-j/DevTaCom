import { createClient } from '@supabase/supabase-js';
import { GoogleGenAI, InteractionWebRTCTransport } from '@google/genai';

const db = createClient('https://eteqrpogcbfmegcjsntx.supabase.co', 'sb_publishable_00MtuFJ0icSpfNO_MN3idg_uh_Cb2G-');
const app = document.querySelector('#app');
const $ = s => app.querySelector(s);
// Les textes dynamiques sont échappés avant insertion.
const esc = v => String(v ?? '').replace(/[&<>"]/g, c => `&#${c.charCodeAt(0)};`);
const view = html => { app.innerHTML = html; };
let live = null;

function auth(msg = '') {
  view(`<div class="voices" aria-hidden="true"><i></i><i></i></div><h1>Trouvez vos mots.</h1><p>Connectez-vous à DevTaCom pour parler à voix haute et retrouver vos bilans.</p><input id="m" type="email" autocomplete="email" aria-label="E-mail" placeholder="E-mail"><input id="p" type="password" autocomplete="current-password" aria-label="Mot de passe" placeholder="Mot de passe"><button class="go" id="in">Se connecter</button><button id="up">Créer un compte</button><p role="alert">${esc(msg)}</p>`);
  const say = t => { $('[role="alert"]').textContent = t; };
  const errors = { invalid_credentials: 'E-mail ou mot de passe incorrect.', user_already_exists: 'Ce compte existe déjà : connectez-vous.', weak_password: 'Mot de passe trop faible (6 caractères minimum).', email_not_confirmed: 'Confirmez votre e-mail, puis connectez-vous.' };
  const run = async method => {
    const email = $('#m').value.trim(), password = $('#p').value;
    if (!email || !password) return say('Saisissez votre e-mail et votre mot de passe.');
    say('Patientez…');
    const { data, error } = await db.auth[method]({ email, password });
    if (error) say(errors[error.code] ?? error.message); else if (data.session) home(); else say('Confirmez votre e-mail, puis connectez-vous.');
  };
  $('#in').onclick = () => run('signInWithPassword');
  $('#up').onclick = () => run('signUp');
}

async function home(msg = '') {
  view(`<h1>Parlez, et progressez.</h1><p>Une vraie conversation à voix haute, puis un bilan.</p><button class="talk" id="go">Lancer une<br>conversation</button><p role="alert">${esc(msg)}</p><div id="past"></div><button class="quiet" id="out">Se déconnecter</button>`);
  $('#go').onclick = start;
  $('#out').onclick = async () => { await db.auth.signOut(); auth(); };
  const past = $('#past');
  const { data, error } = await db.from('conversations').select('created_at,report,transcript').order('created_at', { ascending: false }).limit(20);
  if (error) past.textContent = 'Historique indisponible.';
  else for (const row of data) {
    const b = document.createElement('button');
    b.textContent = 'Bilan du ' + new Date(row.created_at).toLocaleString('fr', { dateStyle: 'long', timeStyle: 'short' });
    b.onclick = () => report(row.report);
    past.append(b);
  }
}

async function start() {
  view(`<div id="orb"></div><p id="state" role="status">Connexion…</p><button id="mute" disabled>Couper le micro</button><button class="go" id="end">Terminer</button><details><summary>Transcription</summary><div id="log"></div></details>`);
  const s = live = { turns: new Map(), muted: false };
  const state = t => { if (live === s) $('#state').textContent = t; };
  $('#end').onclick = () => end(s);
  try {
    s.stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true } });
    const { data, error } = await db.functions.invoke('create-live-session', { method: 'POST' });
    if (error) throw error;
    if (live !== s) return stop(s);
    const ai = new GoogleGenAI({ apiKey: data.authToken, apiVersion: data.apiVersion });
    const transport = new InteractionWebRTCTransport({ mediaStream: s.stream, audioElement: document.querySelector('#voice') });
    const connect = () => ai.interactions.connect(data.interactionId, { transport, api_version: data.apiVersion }, { timeout_ms: 30000 });
    s.session = await connect();
    if (live !== s) return stop(s);
    state('En ligne, à vous.'); $('#orb').className = 'live';
    $('#mute').disabled = false;
    $('#mute').onclick = () => {
      s.muted = !s.muted; s.session.transport.setAudioEnabled(!s.muted);
      $('#mute').textContent = s.muted ? 'Réactiver le micro' : 'Couper le micro';
    };
    await s.session.send('Engage la conversation.');
    let again = true;
    while (again && live === s) {
      again = false;
      for await (const e of s.session.receive()) {
        if (e.event_type === 'output.transcript.start') s.turns.set(e.transcript_id, { source: e.source ?? 'model', text: '' });
        else if (e.event_type === 'output.transcript.delta' && e.transcription_type !== 'interim') {
          const t = s.turns.get(e.transcript_id);
          if (t) t.text += e.text ?? '';
          if (live === s) $('#log').innerHTML = [...s.turns.values()].map(x => `<p>${x.source === 'user' ? 'Vous' : 'Interlocuteur'} : ${esc(x.text)}</p>`).join('');
        } else if (e.event_type === 'interaction.completed') { s.done?.(); break; }
        else if (e.event_type === 'interaction.requires_reconnection') {
          state('Reconnexion…'); s.session.detach();
          s.session = await connect(); s.session.transport.setAudioEnabled(!s.muted);
          state('En ligne.'); again = true; break;
        } else if (e.event_type === 'error') throw new Error(e.error?.message);
      }
    }
    if (live === s && !s.ending) throw new Error('Connexion interrompue');
  } catch (err) {
    console.error(err);
    if (live !== s || s.ending) return;
    state(err.name === 'NotAllowedError' ? 'Micro refusé. Autorisez-le puis relancez.' : 'La connexion a échoué. Touchez « Terminer » pour garder les échanges.');
    $('#orb').className = ''; stop(s);
  }
}

function stop(s) {
  s.stream?.getTracks().forEach(t => t.stop());
  s.session?.detach();
}

async function end(s) {
  s.ending = true; $('#end').disabled = true;
  s.stream?.getTracks().forEach(t => t.stop());
  try {
    if (s.session) await Promise.race([new Promise((ok, ko) => { s.done = ok; Promise.resolve(s.session.complete()).catch(ko); }), new Promise(ok => setTimeout(ok, 4000))]);
  } catch (e) { console.warn(e); }
  stop(s); live = null;
  const turns = [...s.turns.values()].filter(t => t.text.trim());
  if (!turns.length) return home('Aucune parole transcrite : pas de bilan.');
  analyse(turns);
}

async function analyse(transcript) {
  view('<h1>Bilan en préparation…</h1><p>Quelques secondes, le temps de relire vos échanges.</p><div id="orb"></div>');
  const { data, error } = await db.functions.invoke('generate-report', { body: { transcript } });
  if (!error) return report(data.report);
  view('<h1>Bilan indisponible</h1><button class="go" id="re">Réessayer</button><button id="h">Abandonner</button>');
  $('#re').onclick = () => analyse(transcript);
  $('#h').onclick = () => home();
}

const titles = { resume: 'En bref', points_forts: 'Points forts', priorites: 'À travailler en priorité', clarte: 'Clarté', formulation: 'Formulation', vocabulaire: 'Vocabulaire', organisation: 'Organisation des idées', arguments: 'Arguments', ecoute: 'Écoute et objections', digressions: 'Digressions' };
function report(r) {
  view('<h1>Votre bilan</h1>' + Object.entries(titles).filter(([k]) => r[k]?.length).map(([k, t]) => `<section><h2>${t}</h2><p>${[r[k]].flat().map(esc).join('<br>')}</p></section>`).join('') + '<button class="go" id="h">Retour à l’accueil</button>');
  $('#h').onclick = () => home();
}

db.auth.getSession().then(({ data }) => data.session ? home() : auth());
