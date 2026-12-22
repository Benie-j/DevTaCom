// Divertissements pendant la préparation du bilan.
const virelangues = ['Les chaussettes de l’archiduchesse sont-elles sèches, archi-sèches ?', 'Un chasseur sachant chasser doit savoir chasser sans son chien.', 'Trois tortues trottaient sur un trottoir très étroit.', 'Si six scies scient six cyprès, six cent six scies scient six cent six cyprès.', 'Je veux et j’exige d’exquises excuses.'];
const mots = ['marché', 'voyage', 'courage', 'téléphone', 'amitié', 'pluie', 'travail', 'musique'];

export function salle(zone) {
  zone.innerHTML = '<section><h2>Défi virelangue</h2><p id="vl"></p><button id="next">Un autre</button></section><section><h2>Attrape les bulles</h2><p>Score : <b id="score">0</b></p><div id="arena"><button id="bulle" aria-label="Attraper la bulle"></button></div></section><section><h2>Mot surprise</h2><p>Parlez 30 secondes, à voix haute, sur ce mot.</p><button id="mot">Tirer un mot</button></section>';
  const q = s => zone.querySelector(s);
  let i = Math.floor(Math.random() * virelangues.length), score = 0;
  const next = () => { q('#vl').textContent = virelangues[i++ % virelangues.length]; };
  next(); q('#next').onclick = next;
  const move = () => { const b = q('#bulle'); b.style.left = Math.random() * 80 + '%'; b.style.top = Math.random() * 65 + '%'; };
  q('#bulle').onclick = () => { q('#score').textContent = ++score; move(); };
  move();
  const timer = setInterval(() => q('#bulle')?.isConnected ? move() : clearInterval(timer), 1400);
  q('#mot').onclick = e => { e.target.textContent = mots[Math.floor(Math.random() * mots.length)]; };
}
