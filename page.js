// The home page: paper that burns, with the app's fire behind it.
const $ = (id) => document.getElementById(id), body = document.body, canvas = $('fire'), page = $('page');
const PAPER = [0.925, 0.933, 0.933], HOLD = 850, BURN = 3.6, calmly = matchMedia('(prefers-reduced-motion: reduce)');
const FILES = [['poster', 'Garden poster.pdf'], ['sunset', 'Blurry sunset.tiff'], ['logo', 'Logo final FINAL.png'], ['pancakes', 'Pancakes.pdf'], ['lake', 'Lake, first try.tiff'], ['notes', 'Meeting notes.pdf'], ['slides', 'Presentation old.pdf'], ['dunes', 'Dunes 14.tiff']];
const SPOTS = [-0.24, 0.02, 0.25, -0.1, 0.14, -0.3, 0.3, -0.02];

for (const [i, [name, title]] of FILES.entries()) {
  const item = document.createElement('li'), button = Object.assign(document.createElement('button'), { type: 'button', disabled: true }), image = Object.assign(new Image(), { src: `files/${name}.avif`, alt: '', draggable: false });
  button.append(image, Object.assign(document.createElement('span'), { textContent: title })); button.onclick = () => toss(i, button); item.append(button); $('files').append(item);
}
const buttons = [...$('files').querySelectorAll('button')];

let fire, state = 'paper', far = 2.4, held = 0, from = null, tossed = [], quiet;
/** Scrolling: how far it asks the fire to be, how far the fire has followed, and the small scorch that hints at it. */
let pull = 0, reach = 0, glow = 0, armed = true, away = false;
const SCROLL = 0.45, OPEN = 0.3, SPOT = [0.82, 0.5]; // The part of a screen that lights it, how much of the burn scrolling does itself, and where it starts.
const wait = (ms) => new Promise((done) => setTimeout(done, ms));

/** Prints the part of the page that is on screen, exactly where the browser put it. */
function print() {
  const box = canvas.getBoundingClientRect(), k = Math.min(devicePixelRatio, 2, 4096 / box.width, 4096 / box.height), out = Object.assign(document.createElement('canvas'), { width: box.width * k, height: box.height * k }), c = out.getContext('2d');
  c.scale(k, k); c.textBaseline = 'alphabetic'; const seen = (r) => r.width && r.bottom > 0 && r.top < box.height;
  for (const image of document.querySelectorAll('.top img, main img')) {
    const r = image.getBoundingClientRect(); if (!seen(r) || !image.complete || !image.naturalWidth) continue;
    const s = getComputedStyle(image), w = image.offsetWidth, h = image.offsetHeight, radii = [s.borderTopLeftRadius, s.borderTopRightRadius, s.borderBottomRightRadius, s.borderBottomLeftRadius].map(parseFloat);
    c.save(); c.translate(r.left + r.width / 2, r.top + r.height / 2); c.rotate(((parseFloat(s.rotate) || 0) * Math.PI) / 180); c.beginPath(); c.roundRect(-w / 2, -h / 2, w, h, radii); c.clip();
    const fit = Math.max(w / image.naturalWidth, h / image.naturalHeight), iw = image.naturalWidth * fit, ih = image.naturalHeight * fit; c.drawImage(image, -iw / 2, -ih / 2, iw, ih); c.restore();
  }
  for (const b of document.querySelectorAll('.press')) { const r = b.getBoundingClientRect(); if (!seen(r) || body.classList.contains('burnt')) continue; c.fillStyle = getComputedStyle(b).backgroundColor; c.beginPath(); c.roundRect(r.left, r.top, r.width, r.height, r.height / 2); c.fill(); }
  const range = document.createRange(), walker = document.createTreeWalker(body, NodeFilter.SHOW_TEXT);
  while (walker.nextNode()) {
    const node = walker.currentNode, el = node.parentElement; if (!node.data.trim() || !el.closest('main, .top, .foot') || el.offsetWidth < 2 || !seen(el.getBoundingClientRect())) continue;
    const s = getComputedStyle(el); if (el.closest('.ask, .try') && !body.classList.contains('ready') || s.visibility === 'hidden') continue;
    c.font = `${s.fontWeight} ${s.fontSize} ${s.fontFamily}`; c.letterSpacing = s.letterSpacing === 'normal' ? '0px' : s.letterSpacing; c.fillStyle = s.color;
    const m = c.measureText('x'), lines = [];
    for (const word of node.data.matchAll(/\S+/g)) {
      range.setStart(node, word.index); range.setEnd(node, word.index + word[0].length); const r = range.getClientRects()[0], last = lines.at(-1); if (!r) continue;
      if (last && Math.abs(last.top - r.top) < 3) last.text += ' ' + word[0]; else lines.push({ text: word[0], left: r.left, top: r.top, height: r.height });
    }
    for (const l of lines) c.fillText(l.text, l.left, l.top + (l.height + m.fontBoundingBoxAscent - m.fontBoundingBoxDescent) / 2);
  }
  return out;
}

const color = (value) => document.querySelector('meta[name=theme-color]').setAttribute('content', value);
function place() { const a = canvas.clientWidth / canvas.clientHeight; fire.view = a > 1 ? { h: 1, y: -0.12, x: -Math.min(0.2, Math.max(0, 1 - a / 2)) } : { h: Math.max(1, 0.98 / a), y: -0.12, x: 0 }; }
function showFire() { body.classList.add('burnt'); body.classList.remove('over'); color('#120a06'); buttons.forEach((b) => (b.disabled = false)); state = 'fire'; armed = false; setRun(false); aim(true); }
function showPaper() { body.classList.remove('burnt', 'appear'); color('#eceeee'); clearTimeout(quiet); buttons.forEach((b) => { b.disabled = true; b.classList.remove('gone'); }); tossed = []; $('said').textContent = ''; pull = reach = 0; away = false; }

/** The fire burns low behind parts that are for reading. */
let goal = 1, side = 0;
function aim(now) { const middle = innerHeight / 2; for (const part of document.querySelectorAll('[data-fire]')) { const r = part.getBoundingClientRect(); if (r.top <= middle && r.bottom > middle) { goal = +part.dataset.fire; side = part.classList.contains('pile') ? 1 : 0; } } if (now) fire.dim = goal; }
const across = () => { const a = canvas.clientWidth / canvas.clientHeight; return a > 1 ? -Math.max(Math.min(0.2, Math.max(0, 1 - a / 2)), side * a * 0.25) : 0; };

const reachOf = (x, y) => { const w = innerWidth, h = canvas.clientHeight; return Math.hypot(Math.max(x / w, 1 - x / w) * (w / h), Math.max(y / h, 1 - y / h)) / Math.max(w / h, 1); };
function begin(x, y) {
  if (state !== 'paper' || from || !fire || pull) return;
  from = { x, y, print: setTimeout(cover, 110), done: setTimeout(burn, HOLD), time: performance.now() };
}
function cover() { // A quick click never gets this far.
  from.covered = true; if (!fire.calm) lay(from.x / innerWidth, from.y / canvas.clientHeight);
}
/** Swaps the page for its print, ready to catch at that spot. */
function lay(x, y) {
  const s = fire.sheet; if (!s || !body.classList.contains('over')) { fire.reset(); fire.dim = 1; place(); fire.cover(print(), PAPER); fire.sheet.scorch = 0; }
  const moved = Math.hypot(fire.sheet.at[0] - x, fire.sheet.at[1] - y) > 0.01, again = fire.sheet.scorch > 0.05 && !moved; far = reachOf(x * innerWidth, y * canvas.clientHeight); reach = 0;
  Object.assign(fire.sheet, { state: 'whole', front: -0.3, flash: 0, at: [x, y], scorch: again ? fire.sheet.scorch : 0, seed: again ? fire.sheet.seed : Math.random() });
  fire.advance(0); fire.draw(); body.classList.add('over'); fire.start();
}
function let_go() { if (!from) return; clearTimeout(from.print); clearTimeout(from.done); from = null; held = 0; }
async function burn() {
  if (state !== 'paper' || !from) return; clearTimeout(from.print); clearTimeout(from.done); if (!from.covered) cover(); from = null; held = 0; catchFire();
}
async function catchFire() {
  state = 'burning'; glow = 0;
  if (fire.calm) { body.classList.add('veiled'); await wait(700); fire.reset(); place(); if (fire.sheet) fire.sheet.state = 'gone'; fire.ignite(); showFire(); fire.start(); await wait(300); body.classList.remove('veiled'); return; }
  fire.sheet.state = 'burn'; fire.sheet.since = fire.time - opened() * BURN; pull = 0;
}
const opened = () => Math.max(0, (reach - 0.4) / 0.6) * OPEN; // First it scorches, then a hole opens.
const frontAt = (k, a) => -0.02 / a + (far + 0.8 / a) * k ** 1.3;

/** The first screen stays put while there is a run to scroll through. Taking it away or adding it at the top moves nothing on screen. */
function setRun(on) {
  if (body.classList.contains('run') === on) return; const length = document.querySelector('.stage').offsetHeight - document.querySelector('.hero').offsetHeight, y = scrollY;
  body.classList.toggle('run', on); if (!on && y) scrollTo({ top: Math.max(0, y - length), behavior: 'instant' });
}
function scrolled() {
  if (state === 'paper' && fire) {
    let_go(); if (scrollY > innerHeight / 2) away = true; if (!armed && away && scrollY <= 0 && !fire.calm) { armed = true; setRun(true); }
    if (armed && !fire.calm) { pull = Math.min(1, Math.max(0, scrollY) / (innerHeight * SCROLL)); if (pull && !fire.running) lay(...SPOT); }
  }
  aim();
}
/** A few seconds of smouldering, for someone who hasn’t touched anything yet. */
async function smoulder() { await wait(1600); if (state !== 'paper' || from || pull || !armed || fire.calm || scrollY > 0 || document.hidden) return; lay(...SPOT); glow = 0.5; await wait(3800); glow = 0; }
async function bringBack() {
  if (state !== 'fire') return; state = 'returning';
  if (fire.calm) { body.classList.add('veiled'); await wait(700); showPaper(); fire.stop(); await wait(50); body.classList.remove('veiled'); state = 'paper'; focusBack(); return; }
  body.classList.add('over'); showPaper(); fire.cover(print(), PAPER); Object.assign(fire.sheet, { state: 'gold', since: fire.time + 0.3, front: far + 0.3, scorch: 0 }); fire.burst(260, [0, 0.2, 0.3], [0.6, 0.2, 0.05], 0.7, true);
}
const focusBack = () => { if (document.activeElement === body) $('press').focus({ preventScroll: true }); };

function step(dt) {
  if (state === 'fire') { fire.dim += (goal - fire.dim) * Math.min(1, dt * 4); fire.view.x += (across() - fire.view.x) * (fire.calm ? 1 : Math.min(1, dt * 3)); return; }
  const s = fire.sheet; if (!s || s.state === 'gone') return; const a = Math.max(canvas.clientWidth / canvas.clientHeight, 1), t = fire.time - s.since;
  if (s.state === 'whole') { reach += (pull > glow ? (pull - reach) * Math.min(1, dt * 10) : (glow - reach) * Math.min(1, dt * 1.6)); const k = opened(); s.front = k > 0 ? frontAt(k, a) : -0.3; if (k > 0.08) fire.ignite(); if (pull === 1 && reach > 0.97) { catchFire(); return; } }
  if (from) held = Math.min(1, (performance.now() - from.time) / HOLD);
  if (s.state !== 'gold') s.scorch += ((s.state === 'whole' ? Math.max(held, Math.min(glow ? 0.6 : 1, reach / 0.4)) : s.scorch) - s.scorch) * Math.min(1, dt * 8);
  if (s.state === 'whole' && !from && !pull && !glow && s.scorch < 0.01) { body.classList.remove('over'); fire.stop(); }
  if (s.state === 'burn') { const k = Math.min(1, t / BURN); s.front = frontAt(k, a); if (k > 0.1) fire.ignite(); if (k >= 1) { s.state = 'gone'; body.classList.add('appear'); showFire(); } }
  if (s.state === 'gold') {
    const k = Math.min(1, Math.max(0, t / 1.7)); s.front = (far + 0.35 / a) * (1 - k * k * (3 - 2 * k)) - 0.35 / a; s.flash = 1 - k;
    if (k >= 1) { s.state = 'whole'; s.flash = 0; state = 'paper'; body.classList.remove('over'); fire.stop(); focusBack(); }
  }
}

// Files thrown on the fire.
function toss(i, button) {
  if (state !== 'fire' || button.classList.contains('gone')) return; button.classList.add('gone'); tossed.push(i); if (fire.cards.length > 7) fire.cards.shift();
  const n = tossed.length; fire.toss(i, SPOTS[(n - 1) % SPOTS.length] * (canvas.clientWidth < 760 ? 0.8 : 1), 0.004 * n, (Math.random() - 0.5) * 0.16, 0.24); clearTimeout(quiet); $('said').textContent = '';
  quiet = setTimeout(() => { const again = Object.assign(document.createElement('button'), { type: 'button', textContent: tossed.length === 1 ? 'Restore it' : 'Restore them', onclick: putBack }); $('said').replaceChildren(tossed.length === 1 ? 'Burned 1 file. It would be in the Trash now. ' : `Burned ${tossed.length} files. They would be in the Trash now. `, again); }, 1900);
}
async function putBack() {
  const back = tossed; tossed = []; $('said').textContent = back.length === 1 ? 'Back where it was.' : 'Back where they were.'; fire.restore(); await wait(1500 + 130 * back.length);
  if (state !== 'fire') return; fire.cards = fire.cards.filter((c) => c.state === 'burn' && fire.time - c.since < 2); back.forEach((i) => buttons[i].classList.remove('gone')); if (document.activeElement === body) buttons[back[0]].focus({ preventScroll: true });
}

async function prepare() {
  const { Fire } = await import('./fire.js'); fire = await Fire.create(canvas, { scene: 'fireplace', base: './', files: FILES.map((f) => f[0]) });
  body.classList.toggle('calm', fire.calm); calmly.addEventListener('change', () => { if (state === 'paper' || state === 'fire') { fire.calm = calmly.matches; body.classList.toggle('calm', fire.calm); if (state === 'paper') { pull = 0; if (fire.calm) setRun(false); } } });
  fire.onframe = step; fire.onresize = () => { if (!fire) return; place(); if (state !== 'fire' && fire.sheet && body.classList.contains('over')) fire.cover(print(), PAPER); }; place();
  addEventListener('scroll', scrolled, { passive: true });
  page.addEventListener('pointerdown', (e) => { if (!e.button && e.isPrimary && !e.target.closest('a, .back, .press')) begin(e.clientX, e.clientY); });
  addEventListener('pointermove', (e) => { if (from && Math.hypot(e.clientX - from.x, e.clientY - from.y) > 14) let_go(); }, { passive: true });
  for (const name of ['pointerup', 'pointercancel', 'blur']) addEventListener(name, let_go);
  page.addEventListener('contextmenu', (e) => { if (from) e.preventDefault(); });
  $('press').onclick = () => { if (state !== 'paper') return; const r = $('press').getBoundingClientRect(); if (!pull && !fire.calm) lay((r.left + r.width / 2) / innerWidth, r.top / canvas.clientHeight); let_go(); catchFire(); };
  for (const b of document.querySelectorAll('.back')) b.onclick = bringBack;
  body.classList.add('ready');
  if (scrollY > innerHeight && performance.getEntriesByType('navigation')[0]?.type !== 'navigate') { armed = false; setRun(false); } // Coming back to where one was reading.
  if (scrollY > 0) scrolled(); else smoulder();
}
// Without the fire this is still a readable page.
const begun = () => prepare().catch((e) => { console.warn(e); fire = null; body.classList.add('still'); setRun(false); });
if (!navigator.connection?.saveData && !calmly.matches) body.classList.add('run');
if (navigator.connection?.saveData) body.classList.add('still'); else if (document.readyState === 'complete') begun(); else addEventListener('load', begun);
window.pyre = { get fire() { return fire; }, get state() { return state; } };
