import { createClient } from '@supabase/supabase-js';
import { GoogleGenAI, InteractionWebRTCTransport } from '@google/genai';
import { createStore, notify } from './bilans.js';
import { salle } from './attente.js';

const db = createClient('https://eteqrpogcbfmegcjsntx.supabase.co', 'sb_publishable_00MtuFJ0icSpfNO_MN3idg_uh_Cb2G-');
const app = document.querySelector('#app');
const $ = s => app.querySelector(s);
// Les textes dynamiques sont échappés avant insertion.
const esc = v => String(v ?? '').replace(/[&<>"]/g, c => `&#${c.charCodeAt(0)};`);
const view = html => { app.innerHTML = html; };
let live = null;
let attendu = null;
const store = createStore(db, ready);
let choix = 0;
// [titre, consigne envoyée à l'interlocuteur au démarrage]
const situations = [
  ['Discussion libre', ''],
  ['Entretien d’embauche', 'Joue un recruteur qui me fait passer un entretien. Demande-moi d’abord quel poste je vise.'],
  ['Négocier un prix', 'Joue un vendeur au marché. Annonce un article et un prix en francs CFA, puis défends ton prix pendant que je négocie.'],
  ['Défendre une idée', 'Demande-moi quelle idée je veux défendre, puis oppose-moi des objections sérieuses, une à la fois.'],
];

function auth(msg = '') {
  view(`<div class="wave" aria-hidden="true">${[2,5,1,7,3,6,4,8,2].map(n => `<i style="--n:${n}"></i>`).join('')}</div><h1>Trouvez vos mots.</h1><p>Connectez-vous à DevTaCom pour parler à voix haute et retrouver vos bilans.</p><input id="m" type="email" autocomplete="email" aria-label="E-mail" placeholder="E-mail"><input id="p" type="password" autocomplete="current-password" aria-label="Mot de passe" placeholder="Mot de passe"><button class="go" id="in">Se connecter</button><button id="up">Créer un compte</button><p role="alert">${esc(msg)}</p>`);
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
  view(`<h1>Parlez, et progressez.</h1><p>Une vraie conversation à voix haute, puis un bilan.</p><div class="picks" role="group" aria-label="Choisissez une situation">${situations.map(([t], i) => `<button data-i="${i}" aria-pressed="${i === choix}">${t}</button>`).join('')}</div><div class="stage"><button class="talk" id="go">Lancer une<br>conversation</button></div><p role="alert">${esc(msg)}</p><div class="count" id="count"></div><div id="past"></div><button class="quiet" id="out">Se déconnecter</button>`);
  $('#go').onclick = start;
  const picks = app.querySelectorAll('.picks button');
  picks.forEach(b => b.onclick = () => {
    choix = Number(b.dataset.i);
    picks.forEach(x => x.setAttribute('aria-pressed', x === b));
  });
  $('#out').onclick = async () => { await db.auth.signOut(); auth(); };
  await liste();
  await store.sync();
  await liste();
}

async function liste() {
  const rows = await store.rows(), past = $('#past');
  if (!past) return;
  $('#count').innerHTML = rows.length ? `<b>${rows.length}</b><span>${rows.length > 1 ? 'bilans' : 'bilan'}</span>` : '<p>Votre premier bilan apparaîtra ici.</p>';
  past.replaceChildren(...rows.map(row => {
    const b = document.createElement('button');
    const note = { pending: ' (en préparation)', error: ' (échec, relancer)' }[row.status] ?? '';
    b.textContent = 'Bilan du ' + new Date(row.created_at).toLocaleString('fr', { dateStyle: 'long', timeStyle: 'short' }) + note;
    b.onclick = () => ouvrir(row);
    return b;
  }));
}

function ouvrir(row) {
  if (row.status === 'done') return report(row.report);
  if (row.status === 'error') store.retry(row.id);
  attendre(row.id);
}

function ready(row) {
  const ok = row.status === 'done';
  const text = ok ? 'Votre bilan est prêt.' : 'Le bilan a échoué. Touchez-le dans la liste pour relancer.';
  notify(text);
  if (attendu === row.id && $('#arena')) return ok ? report(row.report) : home(text);
  liste();
  const t = document.createElement('button');
  t.className = 'toast'; t.textContent = text;
  t.onclick = () => { t.remove(); if (!live) ouvrir(row); };
  document.body.append(t);
  setTimeout(() => t.remove(), 10000);
}

async function start() {
  view(`<div class="stage"><div id="orb"></div></div><h2>${situations[choix][0]}</h2><p id="state" role="status">Connexion…</p><button id="mute" disabled>Couper le micro</button><button class="go" id="end">Terminer</button><details><summary>Transcription</summary><div id="log"></div></details>`);
  const s = live = { turns: new Map(), muted: false };
  const state = t => { if (live === s) $('#state').textContent = t; };
  $('#end').onclick = () => end(s);
  try {
    s.stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true } });
    pulse(s);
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
    await s.session.send(situations[choix][1] ? `Situation d’entraînement choisie. ${situations[choix][1]} Reste dans ce rôle, parle simplement et commence maintenant.` : 'Engage la conversation.');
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

// La forme grossit avec le volume du micro.
function pulse(s) {
  try {
    const audio = s.audio = new AudioContext(), meter = audio.createAnalyser();
    audio.createMediaStreamSource(s.stream).connect(meter);
    const wave = new Uint8Array(meter.fftSize);
    const draw = () => {
      const orb = $('#orb');
      if (!orb || audio.state === 'closed') return;
      meter.getByteTimeDomainData(wave);
      const peak = s.muted ? 0 : Math.max(...wave.map(v => Math.abs(v - 128))) / 128;
      orb.style.setProperty('--lvl', Math.min(1, peak * 2));
      requestAnimationFrame(draw);
    };
    draw();
  } catch (e) { console.warn(e); }
}

function stop(s) {
  s.audio?.close().catch(() => {});
  s.audio = null;
  s.stream?.getTracks().forEach(t => t.stop());
  s.session?.detach();
}

async function end(s) {
  s.ending = true; $('#end').disabled = true; $('#orb').className = '';
  s.stream?.getTracks().forEach(t => t.stop());
  try {
    if (s.session) await Promise.race([new Promise((ok, ko) => { s.done = ok; Promise.resolve(s.session.complete()).catch(ko); }), new Promise(ok => setTimeout(ok, 4000))]);
  } catch (e) { console.warn(e); }
  stop(s); live = null;
  const turns = [...s.turns.values()].filter(t => t.text.trim());
  if (!turns.length) return home('Aucune parole transcrite : pas de bilan.');
  analyse(turns);
}

function attendre(id) {
  attendu = id;
  view('<h1>Bilan en préparation…</h1><p>Vous pouvez fermer l’application : il se prépare sur le serveur.</p><div id="jeux"></div><button class="quiet" id="h">Retour à l’accueil</button>');
  salle($('#jeux'));
  $('#h').onclick = () => home();
}

function analyse(transcript) {
  const id = crypto.randomUUID();
  attendre(id);
  store.add(id, transcript);
}

const titles = { resume: 'En bref', points_forts: 'Points forts', priorites: 'À travailler en priorité', clarte: 'Clarté', formulation: 'Formulation', vocabulaire: 'Vocabulaire', organisation: 'Organisation des idées', arguments: 'Arguments', ecoute: 'Écoute et objections', digressions: 'Digressions' };
function report(r) {
  view('<h1>Votre bilan</h1>' + Object.entries(titles).filter(([k]) => r[k]?.length).map(([k, t]) => `<section><h2>${t}</h2><p>${[r[k]].flat().map(esc).join('<br>')}</p></section>`).join('') + '<button class="go" id="h">Retour à l’accueil</button>');
  $('#h').onclick = () => home();
}

db.auth.getSession().then(({ data }) => data.session ? home() : auth());
