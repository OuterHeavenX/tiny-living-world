// Willowbrook widget for Scriptable. Runs the real society simulation on the phone.
// Home Screen: a little picture of the town as it is right now (sky, buildings, lit windows,
// residents where they really are) with the latest news. Tap it to open the town: The Times,
// every resident's day and journal, influence actions, and import/export of game saves.
// This file is combined with src/sim/*.js by tools/build-widget.mjs; it is not run on its own.

const { Society, money, DAY, HOUR, AMBITIONS, WEEKDAYS, weekday, dayOf, CATEGORIES, SAVE_FORMAT } = __sim.society;
const GAME_VERSION = '__GAME_VERSION__';
const SAVE_NAME = 'willowbrook-widget.json';

// How fast the town lives while you're away. "real": the town clock matches yours.
const PACES = {
  real: { label: 'Real time', note: '1 town day = 1 real day; the town clock matches yours', perMin: 1 },
  relaxed: { label: 'Relaxed', note: 'about 4 town days per real day', perMin: 4 },
  game: { label: 'Game speed', note: '1 real second = 1 town minute, like the game at 1×', perMin: 60 },
};
const MAX_CATCHUP = 14 * DAY;
const REFRESH_MIN = 15;

// Resident looks, from src/residents.js (swatch, skin, hair).
const LOOKS = {
  R1: { body: '#4e839a', skin: '#f1c7a3', hair: '#ffffff' }, // Oliver (baker's toque)
  R2: { body: '#db7993', skin: '#f6d4b8', hair: '#e8c37a' },
  R3: { body: '#866eb1', skin: '#e8b996', hair: '#2c1e1a' },
  R4: { body: '#343c4c', skin: '#8d5a3b', hair: '#c9c9c9' },
  R5: { body: '#de9b5b', skin: '#b7794f', hair: '#2a1a14' },
  R6: { body: '#5677b2', skin: '#d9a27c', hair: '#e07b39' }, // Noah (orange cap)
  R7: { body: '#a96d97', skin: '#f3cfb2', hair: '#d9493c' }, // Lily (red beret)
  R8: { body: '#7f9a52', skin: '#c68e66', hair: '#3b2a20' },
};
const MOOD_EMOJI = { elated: '😄', upbeat: '🙂', steady: '😐', low: '😕', miserable: '😢' };

// ======================================================================
// Storage and time
// ======================================================================
const FM = FileManager.local();
const SAVE_PATH = FM.joinPath(FM.documentsDirectory(), SAVE_NAME);

function newTown() {
  const now = new Date();
  const S = Society.create((Date.now() % 2147483647) >>> 0, { abs: now.getHours() * HOUR });
  S.advance(now.getMinutes());
  return { S, meta: { pace: 'real', lastReal: Date.now(), created: Date.now(), seenEdition: S.s.seq.ed } };
}

function loadTown() {
  if (FM.fileExists(SAVE_PATH)) {
    try {
      const obj = JSON.parse(FM.readString(SAVE_PATH));
      return { S: Society.fromJSON(obj.society), meta: { pace: 'real', ...obj.meta } };
    } catch (e) {
      try { FM.writeString(SAVE_PATH + '.unreadable', FM.readString(SAVE_PATH)); } catch (e2) {}
    }
  }
  return newTown();
}

function saveTown(town) {
  town.meta.savedAt = Date.now();
  FM.writeString(SAVE_PATH, JSON.stringify({ app: 'willowbrook-widget', version: GAME_VERSION, meta: town.meta, society: town.S.s }));
}

// Same rule as the game's offline progress: every hour is processed exactly once.
function advanceTown(S, minutes) {
  for (let left = minutes; left > 0; left -= 60) S.advance(Math.min(60, left));
}

function catchUp(town) {
  const pace = PACES[town.meta.pace] || PACES.real;
  const now = Date.now(), last = town.meta.lastReal || now;
  const owed = Math.max(0, (now - last) / 60000 * pace.perMin);
  const whole = Math.floor(Math.min(MAX_CATCHUP, owed));
  if (whole >= 1) advanceTown(town.S, whole);
  // Only mark the whole minutes as spent, so the leftover fraction carries into the next refresh
  // and the town clock never drifts behind. Time past the catch-up cap, or a phone clock that
  // went backwards, starts the count fresh from now.
  town.meta.lastReal = (owed > MAX_CATCHUP || now < last) ? now : last + whole / pace.perMin * 60000;
}

// Nudges the town clock forward (never back) so its time of day matches the phone's.
function alignToClock(S) {
  const now = new Date(), want = now.getHours() * 60 + now.getMinutes();
  const diff = (want - S.minuteOfDay + DAY) % DAY;
  if (diff > 0) advanceTown(S, diff);
}

// ======================================================================
// Reading the town
// ======================================================================
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const pad2 = n => String(n).padStart(2, '0');
const timeText = S => `${pad2(Math.floor(S.minuteOfDay / 60))}:${pad2(Math.floor(S.minuteOfDay % 60))}`;
const dayText = S => `${WEEKDAYS[weekday(S.day)]} · Day ${S.day}`;

function influencePoints(S) { return S.s.town.influence.points; }

function latestPaper(S) { return S.s.papers[S.s.papers.length - 1] || null; }

// The line under the picture: today's Times, or the latest notable happening.
function headline(S) {
  const quiet = /^(project\.phase|social\.date$|town\.|player\.|sandbox\.|person\.artSold|person\.rejected|community\.market)/;
  const ev = S.s.events.slice().reverse().find(e => e.imp >= 3 && !quiet.test(e.type) && S.s.abs - e.at < DAY);
  const paper = latestPaper(S);
  const story = paper && paper.stories[0];
  if (story && S.s.abs - paper.published < 18 * HOUR && (!ev || ev.at <= paper.published)) return { text: story.headline, kind: 'times', sub: 'The Willowbrook Times' };
  if (ev) return { text: ev.text, kind: 'event', sub: 'Just now in Willowbrook' };
  if (story) return { text: story.headline, kind: 'times', sub: 'The Willowbrook Times' };
  return { text: 'A quiet day in Willowbrook.', kind: 'none', sub: '' };
}

function doingText(S, p) {
  const d = p.decision;
  if (!d) return 'At home';
  return d.label || 'Out and about';
}

// The residents worth showing right now: plans with others, surprises, not asleep.
function featured(S, n) {
  const hourSeed = Math.floor(S.s.abs / HOUR);
  return Object.values(S.s.people).map((p, i) => {
    const d = p.decision || {};
    let score = ((i * 7 + hourSeed) % 8) / 8;
    if (d.kind === 'sleep') score -= 3;
    if (d.whim || d.surprise) score += 1.5;
    if (['date', 'socialize', 'festival', 'market', 'opening'].includes(d.kind) || d.with) score += 1.2;
    if (S.s.interactions.some(x => (x.a === p.id || x.b === p.id) && S.s.abs - x.at < 60)) score += 1;
    return { p, score };
  }).sort((a, b) => b.score - a.score).slice(0, n).map(x => x.p);
}

// What each plot looks like right now.
function plotVisual(S, pl) {
  const s = S.s;
  const b = pl.building && s.buildings[pl.building];
  const biz = pl.business && s.businesses[pl.business];
  const pr = pl.project && s.projects[pl.project];
  const v = {
    id: pl.id, kind: pl.id === 'P006' ? 'park' : pl.id === 'P012' ? 'pond' : 'lot',
    closed: !!biz && ['closed', 'for-sale', 'closed-temp'].includes(biz.status),
    struggling: !!biz && ['struggling', 'in-debt'].includes(biz.status),
    open: !!biz && S.isOpen(biz), forSale: !!pl.forSale, project: null, progress: 0,
  };
  if (b && (b.status === 'standing' || b.status === 'demolishing')) v.kind = b.kind;
  if (biz && CATEGORIES[biz.category] && b && b.status === 'standing' && !b.land) v.kind = CATEGORIES[biz.category].building;
  if (pr && !['done', 'denied'].includes(pr.status)) {
    v.project = pr.type;
    v.target = pr.target.kind || (pr.target.category && CATEGORIES[pr.target.category] ? CATEGORIES[pr.target.category].building : 'house');
    try { v.progress = (S.propertyInfo(pl.id).project.percent || 0) / 100; } catch (e) {}
    v.paused = pr.status === 'paused-funds';
  }
  return v;
}

// ======================================================================
// Drawing helpers
// ======================================================================
function hexRgb(h) { h = h.replace('#', ''); return [0, 2, 4].map(i => parseInt(h.slice(i, i + 2), 16)); }
function rgbHex(c) { return '#' + c.map(v => pad2(Math.round(clamp(v, 0, 255)).toString(16))).join(''); }
function mix(a, b, t) { const A = hexRgb(a), B = hexRgb(b); return rgbHex(A.map((v, i) => v + (B[i] - v) * t)); }
function C(hex, alpha = 1) { return new Color(hex, alpha); }

// Sky and light through the day: [minute, sky top, sky bottom, darkness 0..1]
const SKY = [
  [0, '#0b1026', '#1d2754', 1], [300, '#0b1026', '#24305e', 1], [360, '#3b4a8a', '#e8a07a', .55],
  [420, '#6ea8e8', '#f7d2a6', .2], [510, '#5aa9f0', '#cfe8ff', 0], [1020, '#5aa9f0', '#cfe8ff', 0],
  [1095, '#5a78c8', '#f6b27a', .3], [1170, '#2d3a78', '#c46f72', .65], [1230, '#0f1633', '#2a3266', .95], [1440, '#0b1026', '#1d2754', 1],
];
function skyAt(minute) {
  for (let i = 1; i < SKY.length; i++) {
    const [m1, t1, b1, d1] = SKY[i], [m0, t0, b0, d0] = SKY[i - 1];
    if (minute <= m1) { const t = (minute - m0) / (m1 - m0); return { top: mix(t0, t1, t), bottom: mix(b0, b1, t), dark: d0 + (d1 - d0) * t }; }
  }
  return { top: SKY[0][1], bottom: SKY[0][2], dark: 1 };
}

function rect(dc, x, y, w, h, color) { dc.setFillColor(color); dc.fillRect(new Rect(x, y, w, h)); }
function rrect(dc, x, y, w, h, r, color) { const p = new Path(); p.addRoundedRect(new Rect(x, y, w, h), r, r); dc.addPath(p); dc.setFillColor(color); dc.fillPath(); }
function ellipse(dc, x, y, w, h, color) { dc.setFillColor(color); dc.fillEllipse(new Rect(x, y, w, h)); }
function poly(dc, pts, color) { const p = new Path(); p.addLines(pts.map(([x, y]) => new Point(x, y))); p.closeSubpath(); dc.addPath(p); dc.setFillColor(color); dc.fillPath(); }
function line(dc, x1, y1, x2, y2, color, w = 1) { const p = new Path(); p.move(new Point(x1, y1)); p.addLine(new Point(x2, y2)); dc.addPath(p); dc.setStrokeColor(color); dc.setLineWidth(w); dc.strokePath(); }

// Tiny deterministic random numbers for stars, flowers, etc.
function seeded(n) { let a = n >>> 0; return () => { a = (a + 0x6D2B79F5) | 0; let t = Math.imul(a ^ a >>> 15, 1 | a); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; }; }

// ======================================================================
// The town picture
// ======================================================================
const SHOP_STYLE = {
  bakery: { wall: '#f3e1c7', awning: ['#d9534f', '#ffffff'], trim: '#8a5a32' },
  cafe: { wall: '#f6d7b0', awning: ['#8b5a3c', '#f2c14e'], trim: '#6e4a35' },
  florist: { wall: '#fbe3ea', awning: ['#db7993', '#ffffff'], trim: '#b85c78' },
  repair: { wall: '#c9d1d9', awning: ['#5677b2', '#dfe6ef'], trim: '#3f4a6b' },
  bookstore: { wall: '#d6e4f0', awning: ['#2f466b', '#e9eef5'], trim: '#2f466b' },
  general: { wall: '#e3f1d8', awning: ['#4f9d58', '#ffffff'], trim: '#3b7a43' },
  restaurant: { wall: '#f2d0c4', awning: ['#8e2c2c', '#f4e3d7'], trim: '#6b2020' },
  gallery: { wall: '#fafafa', awning: ['#222222', '#ffffff'], trim: '#222222' },
};
const HOUSE_WALLS = { P001: '#f4e4c1', P002: '#f9d9e0', P003: '#dfe7f5', P004: '#e2efd9', P010: '#f2e6d0', P011: '#e9e1f3', P005: '#f3e1c7', P007: '#fbe3ea', P008: '#f6d7b0' };
const ROOFS = ['#b5523b', '#8a5a32', '#5e6b8c', '#6d8f4e'];

// Screen layout: three streets, back to front (Willow Lane, Maple Street, Orchard Road).
// `bottom` keeps the lowest strip free for text laid over the picture.
function layout(W, H, bottom = 0) {
  const band = H - bottom;
  const rows = [
    { plots: ['P001', 'P002', 'P003', 'P004'], base: .5, s: .64 },
    { plots: ['P005', 'P006', 'P007', 'P008'], base: .71, s: .81 },
    { plots: ['P012', 'P010', 'P009', 'P011'], base: .95, s: 1 },
  ];
  for (const r of rows) r.y = band * r.base;
  const unit = Math.min(W / 4.6, band * .36);
  const at = {};
  rows.forEach((r, ri) => r.plots.forEach((id, i) => {
    const spread = W * (.205 + .02 * r.s);
    at[id] = { row: ri, cx: W / 2 + (i - 1.5) * spread, by: r.y, s: r.s, b: unit * r.s };
  }));
  return { rows, at, unit, horizon: band * .36 };
}

function drawSky(dc, W, H, sky, minute, L) {
  const bands = 18;
  for (let i = 0; i < bands; i++) rect(dc, 0, (L.horizon + 4) * i / bands, W, (L.horizon + 4) / bands + 1, C(mix(sky.top, sky.bottom, i / (bands - 1))));
  if (sky.dark > .45) {
    const r = seeded(7), a = (sky.dark - .45) / .55;
    for (let i = 0; i < 26; i++) { const x = r() * W, y = r() * L.horizon * .9, z = .6 + r() * 1.1; ellipse(dc, x, y, z, z, C('#ffffff', a * (.4 + r() * .6))); }
  }
  // sun from 6:00 to 18:30, moon otherwise
  const dayT = (minute - 360) / (1110 - 360);
  if (dayT > -.05 && dayT < 1.05) {
    const x = W * (.08 + .84 * dayT), y = L.horizon * (.9 - .75 * Math.sin(Math.PI * clamp(dayT, 0, 1)));
    ellipse(dc, x - 11, y - 11, 22, 22, C('#ffe9a8', .35));
    ellipse(dc, x - 6.5, y - 6.5, 13, 13, C(sky.dark > .2 ? '#ffb36b' : '#fff1b8'));
  } else {
    const t = ((minute - 1110 + 1440) % 1440) / (1440 - 750);
    const x = W * (.1 + .8 * clamp(t, 0, 1)), y = L.horizon * (.85 - .6 * Math.sin(Math.PI * clamp(t, 0, 1)));
    ellipse(dc, x - 6, y - 6, 12, 12, C('#f4f1de'));
    ellipse(dc, x - 2.5, y - 7.5, 12, 12, C(mix(sky.top, sky.bottom, .3)));
  }
  // far hills
  const hill = mix('#7fb36a', '#18213f', sky.dark * .85);
  const p = new Path(); p.move(new Point(0, L.horizon + 6));
  for (let x = 0; x <= W; x += W / 12) p.addLine(new Point(x, L.horizon + 2 - Math.sin(x / W * Math.PI * 2.3 + 1) * 7 - 4));
  p.addLine(new Point(W, H)); p.addLine(new Point(0, H)); p.closeSubpath();
  dc.addPath(p); dc.setFillColor(C(hill)); dc.fillPath();
}

function drawGround(dc, W, H, sky, L) {
  const grass = mix('#8cc96e', '#1c2a35', sky.dark * .8), grass2 = mix('#7dbb63', '#18242f', sky.dark * .8);
  rect(dc, 0, L.horizon + 8, W, H, C(grass));
  const road = mix('#c9bfae', '#2f3445', sky.dark * .8), edge = mix('#b3a891', '#262b3a', sky.dark * .8);
  for (const r of L.rows) {
    const y = r.y, h = 6 * r.s + 2;
    rect(dc, 0, y, W, h, C(road));
    rect(dc, 0, y + h - 1, W, 1.2, C(edge));
    rect(dc, 0, y + h, W, r === L.rows[2] ? H : H * .03, C(grass2));
  }
}

function drawLamps(dc, W, H, sky, L) {
  for (const r of L.rows) {
    const y = r.y, h = 18 * r.s;
    for (const fx of [.115, .5, .885]) {
      const x = W * fx;
      line(dc, x, y + 1, x, y - h, C(mix('#5b5f6b', '#1b1f2b', sky.dark * .5)), 1.3 * r.s);
      if (sky.dark > .4) {
        const a = (sky.dark - .4) / .6;
        ellipse(dc, x - 9 * r.s, y - h - 9 * r.s, 18 * r.s, 18 * r.s, C('#ffd479', .22 * a));
        ellipse(dc, x - 9 * r.s, y - 3 * r.s, 18 * r.s, 6 * r.s, C('#ffd479', .18 * a));
      }
      ellipse(dc, x - 2 * r.s, y - h - 2 * r.s, 4 * r.s, 4 * r.s, C(sky.dark > .4 ? '#ffe6a3' : '#e9e4d4'));
    }
  }
}

function windowColor(lit, sky) { return lit && sky.dark > .3 ? C('#ffd479') : C(mix('#9fc4e8', '#2a3550', sky.dark)); }

function drawTree(dc, x, by, h, sky, fruit) {
  rect(dc, x - h * .06, by - h * .45, h * .12, h * .45, C(mix('#7a5236', '#2b2230', sky.dark * .7)));
  ellipse(dc, x - h * .32, by - h * 1.02, h * .64, h * .66, C(mix('#5aa65a', '#1b3530', sky.dark * .75)));
  ellipse(dc, x - h * .22, by - h * .98, h * .3, h * .3, C(mix('#72be6a', '#22403a', sky.dark * .75)));
  if (fruit) { const r = seeded(Math.round(x)); for (let i = 0; i < 4; i++) ellipse(dc, x - h * .25 + r() * h * .45, by - h * .95 + r() * h * .5, h * .07, h * .07, C('#e0533f')); }
}

function drawHouse(dc, v, a, sky, lit) {
  const { cx, by, b } = a, w = b * .78, h = b * .5;
  const wall = C(mix(HOUSE_WALLS[v.id] || '#efe6d2', '#29304a', sky.dark * .65));
  rect(dc, cx + w * .22, by - h - b * .3, w * .1, b * .2, C(mix('#8c6f5e', '#2b2635', sky.dark * .6))); // chimney
  rect(dc, cx - w / 2, by - h, w, h, wall);
  poly(dc, [[cx - w * .6, by - h + 1], [cx, by - h - b * .32], [cx + w * .6, by - h + 1]], C(mix(ROOFS[(+v.id.slice(1)) % 4], '#1f2233', sky.dark * .55)));
  rect(dc, cx - w * .08, by - h * .55, w * .16, h * .55, C(mix('#7a5236', '#2b2230', sky.dark * .6))); // door
  for (const dx of [-.3, .3]) rect(dc, cx + w * dx - w * .1, by - h * .72, w * .2, h * .32, windowColor(lit, sky));
}

function drawShop(dc, v, a, sky, lit) {
  const { cx, by, b } = a, w = b * .86, h = b * .62;
  const st = SHOP_STYLE[v.kind] || SHOP_STYLE.general;
  const dim = c => mix(v.closed ? mix(c, '#9a9a9a', .75) : c, '#29304a', sky.dark * .6);
  rect(dc, cx - w / 2, by - h, w, h, C(dim(st.wall)));
  rect(dc, cx - w / 2 - 1, by - h - 3, w + 2, 4, C(dim(st.trim))); // parapet
  rect(dc, cx - w * .3, by - h + 2, w * .6, h * .14, C(dim(st.trim))); // sign board
  // awning stripes
  const ay = by - h * .56, n = 6, sw = w / n;
  for (let i = 0; i < n; i++) poly(dc, [[cx - w / 2 + i * sw, ay - h * .1], [cx - w / 2 + (i + 1) * sw, ay - h * .1], [cx - w / 2 + (i + 1) * sw + 1, ay + h * .04], [cx - w / 2 + i * sw - 1, ay + h * .04]], C(dim(st.awning[i % 2])));
  // shop window and door
  const winLit = lit || (v.open && sky.dark > .3);
  rect(dc, cx - w * .42, by - h * .44, w * .52, h * .38, v.closed ? C(dim('#6b5848')) : windowColor(winLit, sky));
  if (v.closed) { line(dc, cx - w * .42, by - h * .44, cx + w * .1, by - h * .06, C('#4a3a2c'), 1.4); line(dc, cx + w * .1, by - h * .44, cx - w * .42, by - h * .06, C('#4a3a2c'), 1.4); }
  rect(dc, cx + w * .17, by - h * .48, w * .2, h * .48, C(dim(st.trim)));
  if (v.kind === 'florist') for (let i = 0; i < 5; i++) ellipse(dc, cx - w * .42 + i * w * .12, by - h * .08, w * .06, w * .06, C(['#ff7aa2', '#ffd166', '#c792ea'][i % 3]));
  if (v.open && sky.dark < .5) rect(dc, cx + w * .2, by - h * .62, w * .14, h * .07, C('#30d158')); // OPEN light
}

function drawTownHall(dc, v, a, sky, lit) {
  const { cx, by, b } = a, w = b * 1.25, h = b * .62;
  const stone = c => C(mix(c, '#29304a', sky.dark * .6));
  rect(dc, cx - w / 2, by - h, w, h, stone('#efe7d8'));
  poly(dc, [[cx - w * .55, by - h], [cx, by - h - b * .26], [cx + w * .55, by - h]], stone('#c9bba3'));
  for (let i = 0; i < 4; i++) rect(dc, cx - w * .36 + i * w * .24 - 2, by - h * .85, 4, h * .85, stone('#fbf7ef'));
  for (let i = 0; i < 3; i++) rect(dc, cx - w * .26 + i * w * .24 - w * .05, by - h * .66, w * .1, h * .3, windowColor(lit, sky));
  ellipse(dc, cx - b * .07, by - h - b * .19, b * .14, b * .14, C('#fffdf5'));
  line(dc, cx, by - h - b * .12, cx, by - h - b * .17, C('#333333'), 1);
  line(dc, cx + w * .5, by - h, cx + w * .5, by - h - b * .55, C('#777777'), 1.2);
  poly(dc, [[cx + w * .5, by - h - b * .55], [cx + w * .5 + b * .18, by - h - b * .49], [cx + w * .5, by - h - b * .43]], C('#d9493c'));
}

function drawPark(dc, v, a, sky, extra) {
  const { cx, by, b } = a;
  drawTree(dc, cx - b * .42, by, b * .55, sky);
  drawTree(dc, cx + b * .42, by, b * .5, sky);
  ellipse(dc, cx - b * .2, by - b * .1, b * .4, b * .1, C(mix('#b9c6d1', '#2c3447', sky.dark * .6)));
  ellipse(dc, cx - b * .15, by - b * .085, b * .3, b * .06, C(mix('#6fc3ef', '#22406a', sky.dark * .6)));
  line(dc, cx, by - b * .08, cx, by - b * .26, C(mix('#bfe7ff', '#3a5a80', sky.dark * .6), .8), 1.5);
  if (extra.festival || extra.market) {
    const cols = ['#ff6b6b', '#ffd166', '#4ecdc4', '#c792ea', '#7bd389'];
    if (extra.festival) for (let i = 0; i <= 8; i++) { const x = cx - b * .4 + i * b * .1, y = by - b * .45 + Math.sin(i / 8 * Math.PI) * b * .07; ellipse(dc, x - 2, y - 2, 4, 4, C(cols[i % 5], sky.dark > .3 ? 1 : .85)); if (sky.dark > .3) ellipse(dc, x - 5, y - 5, 10, 10, C(cols[i % 5], .25)); }
    if (extra.market) for (const dx of [-.28, .12]) { poly(dc, [[cx + dx * b - b * .1, by - b * .2], [cx + dx * b + b * .05, by - b * .3], [cx + dx * b + b * .2, by - b * .2]], C(cols[dx < 0 ? 0 : 2])); rect(dc, cx + dx * b - b * .08, by - b * .2, b * .26, b * .12, C(mix('#e8d9bf', '#29304a', sky.dark * .6))); }
  }
}

function drawPond(dc, v, a, sky) {
  const { cx, by, b } = a;
  ellipse(dc, cx - b * .55, by - b * .2, b * 1.1, b * .24, C(mix('#5fb4e6', '#1d3555', sky.dark * .6)));
  ellipse(dc, cx - b * .4, by - b * .16, b * .5, b * .07, C('#ffffff', .25));
  const duck = (x, y) => { ellipse(dc, x - 4, y - 3, 8, 5, C(mix('#ffffff', '#8d97a8', sky.dark * .5))); ellipse(dc, x + 1.5, y - 6, 4, 4, C(mix('#2f7a4a', '#1b3530', sky.dark * .5))); rect(dc, x + 5, y - 4.6, 2.4, 1.4, C('#f2a33a')); };
  duck(cx - b * .1, by - b * .06); duck(cx + b * .22, by - b * .12);
  for (let i = 0; i < 5; i++) line(dc, cx + b * .45 + i * 2, by - b * .02, cx + b * .43 + i * 2.5, by - b * .2, C(mix('#5f8f3e', '#1b3530', sky.dark * .6)), 1.2);
  drawTree(dc, cx - b * .62, by - b * .05, b * .5, sky);
}

function drawGarden(dc, v, a, sky) {
  const { cx, by, b } = a;
  for (let i = 0; i < 3; i++) {
    rect(dc, cx - b * .5 + i * b * .35, by - b * .14, b * .28, b * .12, C(mix('#8b5e3c', '#2b2230', sky.dark * .6)));
    for (let j = 0; j < 3; j++) ellipse(dc, cx - b * .48 + i * b * .35 + j * b * .09, by - b * .19, b * .07, b * .07, C(mix('#6fbf5a', '#1b3530', sky.dark * .7)));
  }
  for (let i = 0; i <= 6; i++) line(dc, cx - b * .55 + i * b * .18, by, cx - b * .55 + i * b * .18, by - b * .08, C(mix('#ffffff', '#5a6070', sky.dark * .6)), 1);
}

function drawOrchard(dc, v, a, sky) {
  const { cx, by, b } = a;
  drawTree(dc, cx - b * .38, by - b * .03, b * .42, sky, true);
  drawTree(dc, cx + b * .02, by, b * .46, sky, true);
  drawTree(dc, cx + b * .4, by - b * .03, b * .4, sky, true);
}

function drawLot(dc, v, a, sky) {
  const { cx, by, b } = a;
  rect(dc, cx - b * .45, by - b * .06, b * .9, b * .06, C(mix('#b08a5e', '#2b2230', sky.dark * .6)));
  for (let i = 0; i <= 5; i++) rect(dc, cx - b * .45 + i * b * .18 - 1, by - b * .14, 2, b * .14, C(mix('#9c7a52', '#2b2230', sky.dark * .6)));
}

function drawForSale(dc, a, sky) {
  const { cx, by, b } = a, x = cx + b * .3;
  line(dc, x, by, x, by - b * .32, C('#6b5848'), 1.4);
  rect(dc, x - b * .13, by - b * .34, b * .26, b * .14, C(mix('#ffffff', '#8d97a8', sky.dark * .5)));
  rect(dc, x - b * .11, by - b * .315, b * .22, b * .04, C('#d9493c'));
}

function drawScaffold(dc, v, a, sky) {
  const { cx, by, b } = a, w = b * .9, h = b * .7 * (v.project === 'demolition' ? 1 - v.progress * .8 : Math.max(.2, v.progress));
  if (v.project === 'construction') {
    const st = SHOP_STYLE[v.target];
    rect(dc, cx - w * .42, by - h, w * .84, h, C(mix(st ? st.wall : '#e6dccb', '#29304a', sky.dark * .6), .85));
  }
  const pole = C(v.paused ? '#8d8d8d' : '#f2a33a');
  for (let i = 0; i <= 4; i++) line(dc, cx - w / 2 + i * w / 4, by, cx - w / 2 + i * w / 4, by - h - 4, pole, 1.2);
  for (let j = 1; j <= 3; j++) line(dc, cx - w / 2, by - (h + 4) * j / 3, cx + w / 2, by - (h + 4) * j / 3, pole, 1);
  if (v.project === 'demolition') for (let i = 0; i < 6; i++) ellipse(dc, cx - w * .45 + i * w * .17, by - b * .07, b * .14, b * .09, C(mix('#9a8f84', '#2b2230', sky.dark * .6)));
  if (!v.paused && v.project !== 'renovation') { // crane
    const top = by - b * 1.05;
    line(dc, cx + w * .55, by, cx + w * .55, top, C('#f2c14e'), 1.4);
    line(dc, cx - w * .1, top, cx + w * .75, top, C('#f2c14e'), 1.4);
    line(dc, cx + w * .1, top, cx + w * .1, top + b * .25, C('#555555'), .8);
  }
}

function drawFigure(dc, x, by, h, look, opts = {}) {
  const leg = opts.walk ? Math.sin(opts.walk) * h * .08 : 0;
  rect(dc, x - h * .13 + leg, by - h * .3, h * .1, h * .3, C('#3b3f4a'));
  rect(dc, x + h * .03 - leg, by - h * .3, h * .1, h * .3, C('#3b3f4a'));
  rrect(dc, x - h * .2, by - h * .68, h * .4, h * .42, h * .1, C(look.body));
  ellipse(dc, x - h * .16, by - h * .98, h * .32, h * .32, C(look.skin));
  ellipse(dc, x - h * .17, by - h * 1.02, h * .34, h * .17, C(look.hair));
  if (opts.dim) ellipse(dc, x - h * .3, by - h * 1.05, h * .6, h * 1.08, C('#0b1026', opts.dim));
}

function drawBubble(dc, x, y, s, kind) {
  rrect(dc, x - 7 * s, y - 7 * s, 14 * s, 9 * s, 3 * s, C(kind === 'argument' ? '#ff8a80' : '#ffffff', .95));
  poly(dc, [[x - 2 * s, y + 1.5 * s], [x + 1 * s, y + 1.5 * s], [x - 2.5 * s, y + 4.5 * s]], C(kind === 'argument' ? '#ff8a80' : '#ffffff', .95));
  for (let i = -1; i <= 1; i++) ellipse(dc, x + i * 3.6 * s - 1 * s, y - 3.5 * s, 2 * s, 2 * s, C('#6b6b6b'));
}

// Where each resident is on screen.
function placePeople(S, L) {
  const s = S.s, out = [], byPlot = {};
  for (const p of Object.values(s.people)) {
    const d = p.decision;
    if (p.loc.arrived) {
      const plot = p.loc.plot || p.home;
      const sleeping = d && d.kind === 'sleep';
      const inside = sleeping || (d ? d.inside !== false && plot !== 'P006' && plot !== 'P012' && plot !== 'P010' && plot !== 'P011' : true);
      const e = { p, plot, inside, sleeping };
      out.push(e); if (!inside) (byPlot[plot] ||= []).push(e);
    } else if (d) {
      const A = L.at[p.loc.from || p.home], B = L.at[d.plot];
      if (!A || !B) continue;
      const t = clamp((s.abs - d.since) / Math.max(1, d.arriveAt - d.since), 0, 1);
      // walk along the street in front of the start, then across to the destination
      out.push({ p, walking: true, x: A.cx + (B.cx - A.cx) * t, by: A.by + 5 * A.s + (B.by - A.by) * t + 3, s: A.s + (B.s - A.s) * t, t });
    }
  }
  for (const [plot, list] of Object.entries(byPlot)) {
    const a = L.at[plot]; if (!a) continue;
    list.forEach((e, i) => { e.x = a.cx + (i - (list.length - 1) / 2) * a.b * .24 - a.b * .05; e.by = a.by + 4 * a.s; e.s = a.s; });
  }
  return out;
}

function drawScene(S, W, H, bottom = 0) {
  const dc = new DrawContext();
  dc.size = new Size(W, H); dc.opaque = true; dc.respectScreenScale = true;
  const minute = S.minuteOfDay, sky = skyAt(minute), L = layout(W, H, bottom), s = S.s;
  const people = placePeople(S, L);
  const awakeInside = {};
  for (const e of people) if (e.inside && !e.sleeping) awakeInside[e.plot] = true;
  const live = kind => s.town.scheduled.some(e => e.active && e.kind === kind);
  const extra = { festival: live('festival'), market: live('market') };

  drawSky(dc, W, H, sky, minute, L);
  drawGround(dc, W, H, sky, L);

  L.rows.forEach((r, ri) => {
    for (const id of r.plots) {
      const pl = s.plots[id], a = L.at[id], v = plotVisual(S, pl), lit = !!awakeInside[id];
      if (v.project === 'construction') { drawLot(dc, v, a, sky); drawScaffold(dc, v, a, sky); }
      else if (v.kind === 'park') drawPark(dc, v, a, sky, extra);
      else if (v.kind === 'pond') drawPond(dc, v, a, sky);
      else if (v.kind === 'garden') drawGarden(dc, v, a, sky);
      else if (v.kind === 'orchard') drawOrchard(dc, v, a, sky);
      else if (v.kind === 'townhall') drawTownHall(dc, v, a, sky, lit || sky.dark > .4 && sky.dark < .95);
      else if (v.kind === 'house') drawHouse(dc, v, a, sky, lit);
      else if (SHOP_STYLE[v.kind]) drawShop(dc, v, a, sky, lit);
      else drawLot(dc, v, a, sky);
      if (v.project && v.project !== 'construction') drawScaffold(dc, v, a, sky);
      if (v.forSale) drawForSale(dc, a, sky);
      // sleepers: z z over the roof
      const sleepers = people.filter(e => e.sleeping && e.plot === id).length;
      if (sleepers && sky.dark > .3) { dc.setFont(Font.boldRoundedSystemFont(7 + 4 * a.s)); dc.setTextColor(C('#e6ecff', .85)); dc.drawText(sleepers > 1 ? 'z z' : 'z', new Point(a.cx + a.b * .12, a.by - a.b * .98)); }
    }
    // residents standing on this street, plus walkers heading through it
    for (const e of people) {
      if (e.inside || e.x == null) continue;
      const rowOf = e.walking ? (e.by < (L.rows[0].y + L.rows[1].y) / 2 + 6 ? 0 : e.by < (L.rows[1].y + L.rows[2].y) / 2 + 6 ? 1 : 2) : L.at[e.plot].row;
      if (rowOf !== ri) continue;
      drawFigure(dc, e.x, e.by, L.unit * .3 * e.s, LOOKS[e.p.id], { walk: e.walking ? e.t * 40 : 0, dim: sky.dark > .5 ? (sky.dark - .5) * .5 : 0 });
    }
  });

  // chat bubbles from the last half hour
  for (const x of s.interactions.filter(x => s.abs - x.at < 30)) {
    const a = people.find(e => e.p.id === x.a && !e.inside && e.x != null), b = people.find(e => e.p.id === x.b && !e.inside && e.x != null);
    if (a && b && a.plot === b.plot) drawBubble(dc, (a.x + b.x) / 2, a.by - L.unit * .4 * a.s, a.s, x.kind);
  }
  drawLamps(dc, W, H, sky, L);
  return dc.getImage();
}

// ======================================================================
// Widgets
// ======================================================================
function runUrl(params = {}) {
  const q = Object.entries({ scriptName: Script.name(), ...params }).map(([k, v]) => `${k}=${encodeURIComponent(v)}`).join('&');
  return `scriptable:///run?${q}`;
}

function pill(parent, text, size, opts = {}) {
  const st = parent.addStack();
  st.backgroundColor = C('#0b1026', opts.alpha ?? .55);
  st.cornerRadius = size + 2;
  st.setPadding(3, 7, 3, 7);
  st.centerAlignContent();
  const t = st.addText(text);
  t.font = opts.bold ? Font.boldRoundedSystemFont(size) : Font.semiboldRoundedSystemFont(size);
  t.textColor = C(opts.color || '#ffffff');
  t.lineLimit = opts.lines || 1;
  t.minimumScaleFactor = .7;
  return st;
}

function dots(n) { return '●'.repeat(n) + '○'.repeat(Math.max(0, 3 - n)); }

function buildSmall(town) {
  const S = town.S, w = new ListWidget();
  w.backgroundImage = drawScene(S, 170, 170, 34);
  w.setPadding(8, 8, 8, 8);
  w.url = runUrl();
  pill(w, `${timeText(S)} · Day ${S.day}`, 10, { bold: true });
  w.addSpacer();
  const p = featured(S, 1)[0];
  if (p) pill(w, `${p.name}: ${doingText(S, p)}`, 9, { lines: 2 });
  return w;
}

function buildMedium(town) {
  const S = town.S, w = new ListWidget();
  w.backgroundImage = drawScene(S, 340, 160, 36);
  w.setPadding(8, 9, 8, 9);
  w.url = runUrl();
  const top = w.addStack(); top.centerAlignContent();
  pill(top, `Willowbrook · ${WEEKDAYS[weekday(S.day)].slice(0, 3)} ${timeText(S)} · Day ${S.day}`, 10, { bold: true });
  top.addSpacer();
  if (S.s.town.influence) pill(top, dots(influencePoints(S)), 8, { color: '#ffd166' });
  w.addSpacer();
  const h = headline(S);
  const news = pill(w, (h.kind === 'times' ? '📰 ' : '') + h.text, 10, { lines: 2, alpha: .62 });
  news.url = runUrl({ view: h.kind === 'times' ? 'times' : 'home' });
  return w;
}

function buildLarge(town) {
  const S = town.S, w = new ListWidget();
  w.backgroundColor = C('#111418');
  w.setPadding(0, 0, 10, 0);
  w.url = runUrl();
  const sceneStack = w.addStack();
  sceneStack.backgroundImage = drawScene(S, 360, 196);
  sceneStack.size = new Size(0, 196);
  sceneStack.layoutVertically();
  sceneStack.setPadding(8, 10, 8, 10);
  const top = sceneStack.addStack(); top.centerAlignContent();
  pill(top, `Willowbrook · ${dayText(S)} · ${timeText(S)}`, 11, { bold: true });
  top.addSpacer();
  sceneStack.addSpacer();

  const body = w.addStack(); body.layoutVertically(); body.setPadding(8, 12, 0, 12);
  const h = headline(S);
  const news = body.addStack(); news.layoutVertically(); news.url = runUrl({ view: h.kind === 'times' ? 'times' : 'home' });
  if (h.sub) { const s1 = news.addText(h.sub.toUpperCase()); s1.font = Font.semiboldSystemFont(9); s1.textColor = C('#8e8e93'); }
  const t = news.addText(h.text); t.font = Font.boldSystemFont(13); t.textColor = C('#f2f2f7'); t.lineLimit = 2; t.minimumScaleFactor = .8;
  body.addSpacer(6);

  for (const p of featured(S, 6)) {
    const row = body.addStack(); row.centerAlignContent(); row.url = runUrl({ view: 'person', id: p.id });
    const dot = row.addStack(); dot.size = new Size(8, 8); dot.cornerRadius = 4; dot.backgroundColor = C(LOOKS[p.id].body);
    row.addSpacer(6);
    const n = row.addText(p.name); n.font = Font.semiboldSystemFont(12); n.textColor = C('#f2f2f7');
    row.addSpacer(5);
    const d = row.addText(doingText(S, p)); d.font = Font.systemFont(12); d.textColor = C('#c7c7cc'); d.lineLimit = 1; d.minimumScaleFactor = .75;
    row.addSpacer();
    const m = row.addText(MOOD_EMOJI[S.moodWord(p)] || ''); m.font = Font.systemFont(11);
    body.addSpacer(3);
  }
  body.addSpacer();
  const db = S.dashboard();
  const f = body.addText(`👥 ${db.employed}/${db.population} working · 🏪 ${db.businesses} open · 🏛 ${money(db.treasury)} · ★ ${db.approval}%`);
  f.font = Font.systemFont(10); f.textColor = C('#8e8e93'); f.lineLimit = 1; f.minimumScaleFactor = .7;
  return w;
}

function buildAccessory(town, family) {
  const S = town.S, w = new ListWidget();
  w.url = runUrl();
  const p = featured(S, 1)[0];
  if (family === 'accessoryInline') { w.addText(`🏡 ${p ? p.name + ': ' + doingText(S, p) : 'Willowbrook'}`); return w; }
  if (family === 'accessoryCircular') {
    w.addAccessoryWidgetBackground = true;
    const a = w.addText('🏡'); a.font = Font.systemFont(14); a.centerAlignText();
    const b = w.addText(timeText(S)); b.font = Font.boldRoundedSystemFont(11); b.centerAlignText();
    return w;
  }
  const t = w.addText(`Willowbrook · ${timeText(S)}`); t.font = Font.semiboldSystemFont(12);
  const h = headline(S);
  const l = w.addText(p ? `${p.name}: ${doingText(S, p)}` : h.text); l.font = Font.systemFont(12); l.lineLimit = 2; l.minimumScaleFactor = .8;
  return w;
}

function buildWidget(town, family) {
  let w;
  if (family && family.startsWith('accessory')) w = buildAccessory(town, family);
  else if (family === 'small') w = buildSmall(town);
  else if (family === 'large' || family === 'extraLarge') w = buildLarge(town);
  else w = buildMedium(town);
  w.refreshAfterDate = new Date(Date.now() + REFRESH_MIN * 60000);
  return w;
}

// ======================================================================
// In the app: the town viewer
// ======================================================================
function esc(t) { return String(t ?? '').replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]); }

async function say(title, message) {
  const a = new Alert(); a.title = title; a.message = message || ''; a.addAction('OK'); await a.presentAlert();
}

async function confirm(title, message, ok, destructive) {
  const a = new Alert(); a.title = title; a.message = message || '';
  if (destructive) a.addDestructiveAction(ok); else a.addAction(ok);
  a.addCancelAction('Cancel');
  return (await a.presentAlert()) === 0;
}

async function pickPerson(S, title, filter = () => true, exclude) {
  const list = Object.values(S.s.people).filter(p => p.id !== exclude && filter(p));
  if (!list.length) { await say(title, 'Nobody fits right now.'); return null; }
  const a = new Alert(); a.title = title;
  for (const p of list) a.addAction(`${p.full} · ${p.occupation}`);
  a.addCancelAction('Cancel');
  const i = await a.presentSheet();
  return i < 0 ? null : list[i];
}

// Runs one of the game's influence actions (the town must be in Influence mode for it).
async function influence(town, action, args) {
  const S = town.S, prev = S.s.town.mode;
  S.setMode('influence');
  const r = S.influence(action, args);
  if (prev !== 'influence') S.setMode(prev);
  saveTown(town);
  await say(r.ok ? 'Done' : 'Not this time', r.message);
  return r.ok;
}

async function showTimes(S) {
  const papers = S.s.papers.slice(-5).reverse();
  const body = papers.length ? papers.map((p, i) => `
    <section class="${i ? 'old' : ''}">
      <div class="meta">Edition ${p.no} · Day ${p.day} · ${WEEKDAYS[weekday(p.day)]}</div>
      ${p.stories.length ? p.stories.map((s, j) => `<h${j ? 3 : 2}>${esc(s.headline)}</h${j ? 3 : 2}><p>${esc(s.body)}</p>`).join('') : '<p><em>A quiet day. Nothing made the paper.</em></p>'}
      ${p.facts.length ? `<ul>${p.facts.map(f => `<li>${esc(f)}</li>`).join('')}</ul>` : ''}
    </section>`).join('') : '<p>The first edition comes out at 6:00 tomorrow.</p>';
  const html = `<!doctype html><meta name="viewport" content="width=device-width,initial-scale=1">
  <style>
    body{font:17px/1.45 Georgia,serif;margin:0;padding:18px 18px 40px;background:#f6f1e7;color:#1d1b17}
    @media (prefers-color-scheme:dark){body{background:#1c1a17;color:#eee6d6}.meta,li{color:#b9ae98!important}hr,section{border-color:#4a4438!important}}
    h1{font:700 30px/1.1 Georgia,serif;text-align:center;margin:4px 0 2px;letter-spacing:.5px}
    .mast{text-align:center;font:13px -apple-system,sans-serif;letter-spacing:2px;text-transform:uppercase;color:#7a6f5c;border-bottom:3px double #1d1b17;padding-bottom:10px;margin-bottom:12px}
    section{border-bottom:1px solid #d8ccb4;padding:10px 0 14px}.old{opacity:.8}
    .meta{font:12px -apple-system,sans-serif;text-transform:uppercase;letter-spacing:1px;color:#7a6f5c}
    h2{font-size:23px;line-height:1.2;margin:6px 0}h3{font-size:18px;margin:12px 0 4px}p{margin:4px 0}
    ul{font:14px -apple-system,sans-serif;color:#5c5446;padding-left:18px}
  </style>
  <h1>The Willowbrook Times</h1><div class="mast">Est. Day 1 · ${esc(dayText(S))}</div>${body}`;
  await WebView.loadHTML(html, null, null, true);
}

async function showPerson(town, id) {
  const S = town.S, p = S.s.people[id]; if (!p) return;
  const t = new UITable(); t.showSeparators = true;
  const render = () => {
    t.removeAllRows();
    const j = S.journal(id);
    const add = (title, sub, opts = {}) => {
      const r = new UITableRow(); r.dismissOnSelect = false;
      const c = r.addText(title, sub); c.titleFont = opts.bold ? Font.boldSystemFont(opts.size || 16) : Font.systemFont(opts.size || 15); c.subtitleFont = Font.systemFont(13); c.subtitleColor = Color.gray();
      if (opts.height) r.height = opts.height; if (opts.onSelect) r.onSelect = opts.onSelect; if (opts.header) r.isHeader = true;
      t.addRow(r); return r;
    };
    const head = new UITableRow(); head.height = 110;
    const img = head.addImage(portrait(id)); img.widthWeight = 25;
    const txt = head.addText(j.name, `${j.age} · ${j.occupation}\n${MOOD_EMOJI[j.mood] || ''} ${j.mood} · happiness ${j.happiness} · stress ${j.stress}`);
    txt.widthWeight = 75; txt.titleFont = Font.boldSystemFont(20); txt.subtitleFont = Font.systemFont(13); txt.subtitleColor = Color.gray();
    t.addRow(head);
    add(j.bio, null, { size: 14 });
    add('RIGHT NOW', null, { header: true });
    add(doingText(S, p), j.decision ? j.decision.reason : '');
    if (j.intent) add(`Today: ${j.intent.label}`, j.intent.reason + (j.intent.source === 'ai' ? ' · AI' : ''));
    add('LIFE', null, { header: true });
    add(j.job ? `${j.job.role} · ${j.job.where}` : 'Looking for work', `${money(j.cash)} cash${j.debt ? ' · ' + money(j.debt) + ' debt' : ''} · lives at ${j.homeName}`);
    add(`Goal: ${j.ambition.label} (${j.ambition.progress}%)`, j.ambition.milestones.map(m => (m.done ? '✓ ' : '○ ') + m.label).join('\n'), { height: 44 + 18 * j.ambition.milestones.length });
    if (j.worries.length) add('Worries', j.worries.join(' · '));
    if (j.relationships.length) {
      add('PEOPLE', null, { header: true });
      for (const r of j.relationships.slice(0, 6)) add(`${r.name}${j.partner === r.name ? ' ❤️' : ''}`, `${r.status} · friendship ${r.friendship}%${r.rivalry > 30 ? ' · rivalry ' + r.rivalry + '%' : ''}`);
    }
    const diary = (p.diary || []).slice(-3).reverse();
    if (diary.length) { add('DIARY', null, { header: true }); for (const d of diary) add(`Day ${d.day}`, d.text + (d.source === 'ai' ? ' (AI)' : ''), { height: 70 }); }
    if (j.timeline.length) { add('RECENTLY', null, { header: true }); for (const e of j.timeline.slice(0, 5)) add(e.text, `Day ${e.day}`, { size: 14, height: 62 }); }
    add(`INFLUENCE  ${dots(influencePoints(S))}`, null, { header: true });
    add(`Encourage ${p.name}'s goal`, 'They decide for themselves, and might say no', { onSelect: async () => { await influence(town, 'encourage', { person: id }); render(); } });
    if (!p.job) add(`Help ${p.name} find a job`, 'Their next applications go better', { onSelect: async () => { await influence(town, 'help-job', { person: id }); render(); } });
    add(`Introduce ${p.name} to someone`, 'They meet in the park next hour', { onSelect: async () => { const q = await pickPerson(S, `Introduce ${p.name} to…`, () => true, id); if (q) { await influence(town, 'introduce', { a: id, b: q.id }); render(); } } });
    t.reload();
  };
  render();
  await t.present(false);
}

function portrait(id) {
  const dc = new DrawContext(); dc.size = new Size(80, 90); dc.opaque = false; dc.respectScreenScale = true;
  ellipse(dc, 5, 5, 70, 70, C(LOOKS[id].body, .18));
  drawFigure(dc, 40, 84, 78, LOOKS[id]);
  return dc.getImage();
}

async function importSave(town) {
  let path;
  try { path = (await DocumentPicker.open(['public.json', 'public.text', 'public.data']))[0]; } catch (e) { return false; }
  if (!path) return false;
  let obj;
  try { obj = JSON.parse(FM.readString(path)); } catch (e) {
    try { obj = JSON.parse(FileManager.iCloud().readString(path)); } catch (e2) { await say('Could not read that file', 'Pick the .json file from the game’s Settings → Export save file.'); return false; }
  }
  let S;
  try {
    if (obj && obj.society) S = Society.fromJSON(obj.society);
    else if (obj && Array.isArray(obj.residents)) S = Society.migrate(obj);
    else throw new Error('not a save');
  } catch (e) { await say('That isn’t a Willowbrook save', 'Use Settings → Export save file in the game, then pick that file here.'); return false; }
  const bad = S.checkInvariants();
  if (!(await confirm('Replace the widget’s town?', `Imported town: day ${S.day}${bad.length ? ` (${bad.length} small issues found; it will still run)` : ''}. The current widget town will be replaced.`, 'Replace', true))) return false;
  if (town.meta.pace === 'real') alignToClock(S);
  town.S = S; town.meta.lastReal = Date.now(); town.meta.seenEdition = S.s.seq.ed;
  saveTown(town);
  await say('Town imported ✓', `Willowbrook is on day ${S.day}.${town.meta.pace === 'real' ? ' Its clock now matches yours.' : ''}`);
  return true;
}

async function exportSave(town) {
  const S = town.S;
  const payload = { version: GAME_VERSION + '-widget', saveFormat: SAVE_FORMAT, savedAt: Date.now(), minutes: S.minuteOfDay, day: S.day, events: ['Welcome back from the widget!'], seenEdition: S.s.seq.ed, residents: [], society: S.s };
  try { await DocumentPicker.exportString(JSON.stringify(payload), `willowbrook-day-${S.day}.json`); } catch (e) { return; }
  await say('Exported', 'In the game: Settings → Import save file, then pick this file.');
}

async function openApp(town, params) {
  const S0 = () => town.S;
  if (params.view === 'times') await showTimes(S0());
  if (params.view === 'person' && params.id) await showPerson(town, params.id);

  const t = new UITable(); t.showSeparators = true;
  const render = () => {
    const S = S0();
    t.removeAllRows();
    const add = (title, sub, opts = {}) => {
      const r = new UITableRow(); r.dismissOnSelect = false;
      const c = r.addText(title, sub); c.titleFont = opts.bold ? Font.boldSystemFont(opts.size || 16) : Font.systemFont(opts.size || 15); c.subtitleFont = Font.systemFont(12); c.subtitleColor = Color.gray();
      if (opts.color) c.titleColor = opts.color;
      if (opts.height) r.height = opts.height; if (opts.onSelect) r.onSelect = opts.onSelect; if (opts.header) r.isHeader = true;
      t.addRow(r); return r;
    };
    const pic = new UITableRow(); pic.height = 190;
    const img = pic.addImage(drawScene(S, 380, 190)); img.centerAligned();
    t.addRow(pic);
    add(`${WEEKDAYS[weekday(S.day)]} ${timeText(S)}`, `Willowbrook · Day ${S.day} · ${PACES[town.meta.pace].label}`, { bold: true, size: 20, height: 60 });

    const paper = latestPaper(S);
    add(paper ? `THE WILLOWBROOK TIMES · EDITION ${paper.no}` : 'THE WILLOWBROOK TIMES', null, { header: true });
    if (paper && paper.stories.length) for (const st of paper.stories.slice(0, 3)) add(st.headline, st.body, { height: 64, onSelect: async () => showTimes(S) });
    else add(paper ? 'A quiet day. Nothing made the paper.' : 'The first edition comes out at 6:00.', null, { onSelect: async () => showTimes(S) });

    add('PEOPLE', null, { header: true });
    for (const p of Object.values(S.s.people)) {
      const r = add(`${MOOD_EMOJI[S.moodWord(p)] || ''} ${p.full}`, `${doingText(S, p)} · ${p.decision ? p.decision.reason : ''}`, { height: 58, onSelect: async () => { await showPerson(town, p.id); render(); } });
    }

    add(`INFLUENCE  ${dots(influencePoints(S))}  (one point back each day)`, null, { header: true });
    add('🎉 Sponsor a festival', 'In the park tomorrow evening ($300 from the treasury)', { onSelect: async () => { await influence(town, 'sponsor-festival', {}); render(); } });
    add('🤝 Introduce two residents', 'They meet in the park next hour', { onSelect: async () => { const a = await pickPerson(S, 'Introduce…'); if (!a) return; const b = await pickPerson(S, `…${a.name} to`, () => true, a.id); if (b) { await influence(town, 'introduce', { a: a.id, b: b.id }); render(); } } });
    add('⭐️ Encourage someone’s goal', 'They might say no', { onSelect: async () => { const p = await pickPerson(S, 'Encourage whose goal?'); if (p) { await influence(town, 'encourage', { person: p.id }); render(); } } });
    if (Object.values(S.s.people).some(p => !p.job)) add('💼 Help someone find a job', null, { onSelect: async () => { const p = await pickPerson(S, 'Help who?', q => !q.job); if (p) { await influence(town, 'help-job', { person: p.id }); render(); } } });
    const forSale = Object.values(S.s.plots).filter(pl => pl.forSale);
    if (forSale.length) add('🏠 Encourage an investment', forSale.map(pl => `${S.plotName(pl.id)} · ${money(pl.forSale.price)}`).join('\n'), { height: 44 + 16 * forSale.length, onSelect: async () => {
      const a = new Alert(); a.title = 'Which property?'; for (const pl of forSale) a.addAction(`${S.plotName(pl.id)} · ${money(pl.forSale.price)}`); a.addCancelAction('Cancel');
      const i = await a.presentSheet(); if (i < 0) return;
      const p = await pickPerson(S, 'Encourage who to buy it?'); if (p) { await influence(town, 'encourage-investment', { person: p.id, plot: forSale[i].id }); render(); }
    } });
    if (S.s.town.proposals.some(q => q.status === 'pending')) add('🏛 Support the proposal at Town Hall', null, { onSelect: async () => { await influence(town, 'support-proposal', { plot: 'P009' }); render(); } });

    add('RECENTLY', null, { header: true });
    const quiet = /^(project\.phase|social\.date$|town\.|player\.|sandbox\.)/;
    for (const e of S.s.events.filter(e => e.imp >= 3 && !quiet.test(e.type)).slice(-6).reverse()) add(e.text, `Day ${e.day}`, { size: 14, height: 62 });

    add('TIME', null, { header: true });
    const ff = async (mins, label) => { advanceTown(S0(), mins); saveTown(town); render(); };
    add('⏩ Skip ahead 1 hour', town.meta.pace === 'real' ? 'The town clock will run ahead of yours' : null, { onSelect: () => ff(60) });
    add('⏩ Skip ahead 1 day', null, { onSelect: () => ff(DAY) });
    add(`Pace: ${PACES[town.meta.pace].label}`, PACES[town.meta.pace].note, { onSelect: async () => {
      const keys = Object.keys(PACES), a = new Alert(); a.title = 'How fast should Willowbrook live?';
      for (const k of keys) a.addAction(`${PACES[k].label}: ${PACES[k].note}`); a.addCancelAction('Cancel');
      const i = await a.presentSheet(); if (i < 0) return;
      town.meta.pace = keys[i]; if (keys[i] === 'real') alignToClock(S0()); saveTown(town); render();
    } });

    add('TOWN FILE', null, { header: true });
    add('📥 Import my town from the game', 'Game: Settings → Export save file, then pick it here', { onSelect: async () => { if (await importSave(town)) render(); } });
    add('📤 Export this town for the game', 'Game: Settings → Import save file', { onSelect: async () => exportSave(town) });
    add('🌱 Start a new town', null, { color: Color.red(), onSelect: async () => {
      if (!(await confirm('Start a new Willowbrook?', 'The widget’s current town will be replaced. Export it first if you want to keep it.', 'Start over', true))) return;
      const pace = town.meta.pace; const n = newTown(); town.S = n.S; town.meta = { ...n.meta, pace }; saveTown(town); render();
    } });
    add(`Tiny Living World v${GAME_VERSION}`, 'The real simulation, running on your phone', { size: 12 });
    t.reload();
  };
  render();
  await t.present(false);
}

// ======================================================================
// Entry point
// ======================================================================
const town = loadTown();
catchUp(town);
saveTown(town);
if (config.runsInWidget || config.runsInAccessoryWidget) {
  Script.setWidget(buildWidget(town, config.widgetFamily));
} else if (config.runsInApp) {
  await openApp(town, args.queryParameters || {});
  catchUp(town);
  saveTown(town);
} else {
  Script.setWidget(buildWidget(town, 'medium'));
}
Script.complete();
