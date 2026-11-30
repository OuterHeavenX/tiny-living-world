// Runs widget/Willowbrook.js in Node with stand-ins for Scriptable's APIs, so the widget can be
// tested and previewed without a phone. Drawing becomes SVG, widgets become HTML; with --png the
// previews are rendered to images with Playwright.
// Usage: node tools/preview-widget.mjs [--png] [outDir]
import { readFileSync, writeFileSync, mkdirSync, existsSync, rmSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Society } from '../src/sim/society.js';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const argv = process.argv.slice(2), PNG = argv.includes('--png');
const outDir = argv.find(a => !a.startsWith('--')) || join(root, 'widget', 'preview');
mkdirSync(outDir, { recursive: true });
const SCRIPT = readFileSync(join(root, 'widget/Willowbrook.js'), 'utf8');
const xml = s => String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);

// ---------- Scriptable stand-ins ----------
function makeEnv({ now, family, runsInApp = false, docs, query = {}, alerts = [] }) {
  const RealDate = Date;
  class FakeDate extends RealDate { constructor(...a) { super(...(a.length ? a : [now])); } static now() { return now; } }
  class Color { constructor(hex, alpha = 1) { this.hex = hex.replace('#', ''); this.alpha = alpha; } css() { return `#${this.hex}`; } }
  for (const [k, v] of Object.entries({ gray: '8e8e93', red: 'ff3b30', white: 'ffffff', black: '000000' })) Color[k] = () => new Color(v);
  class Size { constructor(w, h) { this.width = w; this.height = h; } }
  class Point { constructor(x, y) { this.x = x; this.y = y; } }
  class Rect { constructor(x, y, w, h) { Object.assign(this, { x, y, width: w, height: h }); } }
  const Font = new Proxy({}, { get: (_, name) => size => ({ name, size }) });
  class Path {
    constructor() { this.d = ''; }
    move(p) { this.d += `M${p.x} ${p.y}`; } addLine(p) { this.d += `L${p.x} ${p.y}`; }
    addLines(ps) { ps.forEach((p, i) => (i ? this.addLine(p) : this.move(p))); } closeSubpath() { this.d += 'Z'; }
    addRect(r) { this.d += `M${r.x} ${r.y}h${r.width}v${r.height}h${-r.width}Z`; }
    addRoundedRect(r, rx) { const k = Math.min(rx, r.width / 2, r.height / 2); this.d += `M${r.x + k} ${r.y}H${r.x + r.width - k}A${k} ${k} 0 0 1 ${r.x + r.width} ${r.y + k}V${r.y + r.height - k}A${k} ${k} 0 0 1 ${r.x + r.width - k} ${r.y + r.height}H${r.x + k}A${k} ${k} 0 0 1 ${r.x} ${r.y + r.height - k}V${r.y + k}A${k} ${k} 0 0 1 ${r.x + k} ${r.y}Z`; }
    addEllipse(r) { const rx = r.width / 2, ry = r.height / 2, cx = r.x + rx, cy = r.y + ry; this.d += `M${cx - rx} ${cy}a${rx} ${ry} 0 1 0 ${2 * rx} 0a${rx} ${ry} 0 1 0 ${-2 * rx} 0Z`; }
  }
  class DrawContext {
    constructor() { this.el = []; this.fill = new Color('#000'); this.stroke = new Color('#000'); this.lw = 1; this.paths = []; this.font = { size: 12, name: 'systemFont' }; this.tc = new Color('#000'); }
    setFillColor(c) { this.fill = c; } setStrokeColor(c) { this.stroke = c; } setLineWidth(w) { this.lw = w; }
    setFont(f) { this.font = f; } setTextColor(c) { this.tc = c; } setTextAlignedCenter() {} setTextAlignedLeft() {}
    fillRect(r) { this.el.push(`<rect x="${r.x}" y="${r.y}" width="${r.width}" height="${r.height}" fill="${this.fill.css()}" fill-opacity="${this.fill.alpha}"/>`); }
    fillEllipse(r) { this.el.push(`<ellipse cx="${r.x + r.width / 2}" cy="${r.y + r.height / 2}" rx="${r.width / 2}" ry="${r.height / 2}" fill="${this.fill.css()}" fill-opacity="${this.fill.alpha}"/>`); }
    addPath(p) { this.paths.push(p.d); }
    fillPath() { for (const d of this.paths) this.el.push(`<path d="${d}" fill="${this.fill.css()}" fill-opacity="${this.fill.alpha}"/>`); this.paths = []; }
    strokePath() { for (const d of this.paths) this.el.push(`<path d="${d}" fill="none" stroke="${this.stroke.css()}" stroke-opacity="${this.stroke.alpha}" stroke-width="${this.lw}" stroke-linecap="round"/>`); this.paths = []; }
    drawText(t, p) { this.el.push(`<text x="${p.x}" y="${p.y + this.font.size}" font-size="${this.font.size}" font-family="-apple-system,Helvetica" font-weight="700" fill="${this.tc.css()}" fill-opacity="${this.tc.alpha}">${xml(t)}</text>`); }
    getImage() { const { width: w, height: h } = this.size; return { svg: `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}">${this.el.join('')}</svg>`, w, h }; }
  }
  const img = i => `data:image/svg+xml;base64,${Buffer.from(i.svg).toString('base64')}`;
  class Node { constructor(kind) { this.kind = kind; this.kids = []; this.pad = [0, 0, 0, 0]; this.dir = kind === 'list' ? 'column' : 'row'; this.align = 'flex-start'; }
    addStack() { const s = new Node('stack'); this.kids.push(s); return s; }
    addText(t) { const n = new Node('text'); n.text = t; n.font = { size: 14, name: 'systemFont' }; this.kids.push(n); return n; }
    addImage(i) { const n = new Node('image'); n.image = i; this.kids.push(n); return n; }
    addSpacer(l) { const n = new Node('spacer'); n.len = l; this.kids.push(n); return n; }
    setPadding(t, l, b, r) { this.pad = [t, l, b, r]; } layoutVertically() { this.dir = 'column'; } layoutHorizontally() { this.dir = 'row'; }
    centerAlignContent() { this.align = 'center'; } topAlignContent() { this.align = 'flex-start'; } bottomAlignContent() { this.align = 'flex-end'; }
    centerAlignText() { this.ta = 'center'; } leftAlignText() {} rightAlignText() {} centerAlignImage() {}
    html(parentDir) {
      if (this.kind === 'spacer') return this.len != null ? `<div style="flex:0 0 ${this.len}px"></div>` : '<div style="flex:1"></div>';
      if (this.kind === 'text') { const f = this.font || {}; const bold = /bold/i.test(f.name) ? 700 : /semibold/i.test(f.name) ? 600 : /medium/i.test(f.name) ? 500 : 400;
        return `<div style="font:${bold} ${f.size}px -apple-system,Helvetica;color:${this.textColor ? this.textColor.css() : '#000'};opacity:${this.textColor ? this.textColor.alpha : 1};${this.lineLimit ? `display:-webkit-box;-webkit-line-clamp:${this.lineLimit};-webkit-box-orient:vertical;overflow:hidden;` : ''}text-align:${this.ta || 'left'};min-width:0">${xml(this.text)}</div>`; }
      if (this.kind === 'image') { const s = this.imageSize || { width: this.image.w, height: this.image.h }; return `<img src="${img(this.image)}" style="width:${s.width}px;height:${s.height}px">`; }
      const bg = this.backgroundImage ? `background:url(${img(this.backgroundImage)}) center/cover;` : this.backgroundColor ? `background:${this.backgroundColor.css()}${Math.round(this.backgroundColor.alpha * 255).toString(16).padStart(2, '0')};` : '';
      const size = this.size ? `${this.size.width ? `width:${this.size.width}px;` : 'align-self:stretch;'}${this.size.height ? `height:${this.size.height}px;flex:0 0 auto;` : ''}` : '';
      const grow = this.kids.some(k => k.kind === 'spacer' && k.len == null);
      const fill = grow ? (parentDir === 'column' ? 'align-self:stretch;' : 'flex:1;') : '';
      return `<div style="display:flex;flex-direction:${this.dir};align-items:${this.dir === 'row' ? this.align : 'flex-start'};${bg}${size}${fill}padding:${this.pad.join('px ')}px;border-radius:${this.cornerRadius || 0}px;min-width:0;box-sizing:border-box">${this.kids.map(k => k.html(this.dir)).join('')}</div>`;
    }
  }
  class ListWidget extends Node { constructor() { super('list'); this.pad = [16, 16, 16, 16]; } presentSmall() {} presentMedium() {} presentLarge() {} }
  const files = {};
  const fm = { documentsDirectory: () => docs, cacheDirectory: () => docs, joinPath: (a, b) => join(a, b), fileExists: p => existsSync(p), readString: p => readFileSync(p, 'utf8'), writeString: (p, s) => writeFileSync(p, s) };
  const shown = { tables: [], html: [], alerts: [] };
  class UITableRow { constructor() { this.cells = []; } addText(t, s) { const c = { t, s }; this.cells.push(c); return c; } addImage(i) { const c = { i, centerAligned() {} }; this.cells.push(c); return c; } }
  class UITable { constructor() { this.rows = []; } removeAllRows() { this.rows = []; } addRow(r) { this.rows.push(r); } reload() {} async present() { shown.tables.push(this); } }
  class Alert { constructor() { this.actions = []; } addAction(a) { this.actions.push(a); } addDestructiveAction(a) { this.actions.push(a); } addCancelAction() {} addTextField() {} textFieldValue() { return ''; }
    async presentAlert() { shown.alerts.push({ title: this.title, message: this.message }); return alerts.length ? alerts.shift() : 0; } async presentSheet() { shown.alerts.push({ title: this.title, sheet: this.actions }); return alerts.length ? alerts.shift() : 0; } }
  const ctx = {
    console, Math, JSON, Object, Array, String, Number, Boolean, Error, Promise, Set, Map, RegExp, parseInt, parseFloat, isNaN, encodeURIComponent, Infinity, NaN,
    Date: FakeDate, Color, Size, Point, Rect, Font, Path, DrawContext, ListWidget, UITable, UITableRow, Alert,
    FileManager: { local: () => fm, iCloud: () => fm },
    Script: { name: () => 'Willowbrook', setWidget(w) { shown.widget = w; }, complete() {} },
    config: { runsInWidget: !runsInApp, runsInApp, runsInAccessoryWidget: false, widgetFamily: family },
    args: { queryParameters: query },
    WebView: { loadHTML: async html => { shown.html.push(html); } },
    DocumentPicker: { open: async () => [join(docs, 'game-export.json')], exportString: async (s, name) => { writeFileSync(join(docs, name), s); shown.exported = name; } },
    SFSymbol: { named: () => ({ image: { svg: '<svg xmlns="http://www.w3.org/2000/svg"/>', w: 1, h: 1 } }) },
  };
  return { ctx, shown };
}

async function run(opts) {
  const { ctx, shown } = makeEnv(opts);
  const fn = new Function(...Object.keys(ctx), `return (async () => {\n${SCRIPT}\n})();`);
  await fn(...Object.values(ctx));
  return shown;
}

// A town at a given day and minute, saved where the widget will find it.
function prepareTown(docs, { seed, day, minute, pace = 'real', now, mode }) {
  const S = Society.create(seed, { abs: 0 });
  for (let left = (day - 1) * 1440 + minute; left > 0; left -= 60) S.advance(Math.min(60, left));
  if (mode) S.setMode(mode);
  writeFileSync(join(docs, 'willowbrook-widget.json'), JSON.stringify({ app: 'willowbrook-widget', meta: { pace, lastReal: now, created: now, seenEdition: 0 }, society: S.s }));
  return S;
}

const SIZES = { small: [170, 170], medium: [364, 170], large: [364, 382], accessoryRectangular: [172, 76] };
function widgetHtml(w, family) {
  const [W, H] = SIZES[family];
  const dark = family.startsWith('accessory');
  return `<div style="width:${W}px;height:${H}px;border-radius:${dark ? 12 : 22}px;overflow:hidden;display:flex;flex-direction:column;background:${w.backgroundImage ? `url(data:image/svg+xml;base64,${Buffer.from(w.backgroundImage.svg).toString('base64')}) center/cover` : w.backgroundColor ? w.backgroundColor.css() : dark ? '#333' : '#fff'};padding:${w.pad.join('px ')}px;box-sizing:border-box;color:#fff;box-shadow:0 2px 10px #0003">${w.kids.map(k => k.html('column')).join('')}</div>`;
}

// ---------- scenarios ----------
const docsRoot = join(outDir, '.docs'); rmSync(docsRoot, { recursive: true, force: true });
const scenes = [];
let n = 0;
async function scenario(label, family, town) {
  const docs = join(docsRoot, String(n++)); mkdirSync(docs, { recursive: true });
  const d = new Date(2026, 10, 30, Math.floor(town.minute / 60), town.minute % 60).getTime();
  let S = null;
  if (town.seed) S = prepareTown(docs, { ...town, now: d });
  const shown = await run({ now: d, family, docs });
  scenes.push({ label, family, html: widgetHtml(shown.widget, family) });
  return { shown, S, docs };
}

// find a seed/day where a construction project is under way, for the busy scene
function findBusy() {
  for (let seed = 1; seed < 40; seed++) {
    const S = Society.create(seed, { abs: 0 });
    for (let d = 1; d <= 45; d++) { S.advance(1440); if (Object.values(S.s.projects).some(p => p.type === 'construction' && p.status === 'active' && p.phase > 3)) return { seed, day: d + 1 }; }
  }
  return { seed: 3, day: 20 };
}

const busy = findBusy();
await scenario('Brand-new town, 8:40', 'medium', { minute: 8 * 60 + 40 });
await scenario(`Day ${busy.day} afternoon (construction), 14:20`, 'medium', { ...busy, minute: 14 * 60 + 20 });
await scenario('Day 9 dusk, 18:45', 'medium', { seed: 11, day: 9, minute: 18 * 60 + 45 });
await scenario('Day 30 night, 23:10', 'medium', { seed: 5, day: 30, minute: 23 * 60 + 10 });
await scenario('Small, 12:30', 'small', { seed: 8, day: 14, minute: 12 * 60 + 30 });
await scenario('Small, 6:50 sunrise', 'small', { seed: 8, day: 15, minute: 6 * 60 + 50 });
await scenario(`Large, day ${busy.day} 10:15`, 'large', { ...busy, minute: 10 * 60 + 15 });
await scenario('Large, 20:40', 'large', { seed: 2, day: 22, minute: 20 * 60 + 40 });
await scenario('Lock Screen', 'accessoryRectangular', { seed: 2, day: 22, minute: 13 * 60 });

// ---------- app mode: open the town, a person, The Times, and try every action ----------
{
  const docs = join(docsRoot, 'app'); mkdirSync(docs, { recursive: true });
  const now = new Date(2026, 10, 30, 15, 0).getTime();
  const S = prepareTown(docs, { seed: 4, day: 12, minute: 15 * 60, now });
  // a game export to import
  writeFileSync(join(docs, 'game-export.json'), JSON.stringify({ version: '0.6.0', saveFormat: 5, savedAt: now, minutes: 600, day: 7, residents: [], society: Society.create(99, { abs: 6 * 1440 + 600 }).s }));
  const shown = await run({ now, runsInApp: true, docs, query: { view: 'times' }, alerts: [] });
  const home = shown.tables[0];
  const titles = home.rows.map(r => r.cells.find(c => c.t)?.t).filter(Boolean);
  const press = async label => { const r = home.rows.find(r => r.cells.some(c => c.t && c.t.includes(label))); if (!r) throw new Error('no row ' + label); await r.onSelect(); };
  for (const label of ['Sponsor a festival', 'Introduce two residents', 'Encourage someone', 'Skip ahead 1 hour', 'Export this town', 'Import my town', 'Oliver Hart']) await press(label);
  const saved = JSON.parse(readFileSync(join(docs, 'willowbrook-widget.json'), 'utf8'));
  writeFileSync(join(outDir, 'times.html'), shown.html[0]);
  console.log('app rows:', titles.length, '| alerts:', shown.alerts.map(a => a.title).join(' / '));
  console.log('exported:', shown.exported, '| town after import: day', Society.fromJSON(saved.society).day, '| person sheets:', shown.tables.length - 1);
  const exp = JSON.parse(readFileSync(join(docs, shown.exported), 'utf8'));
  console.log('export loads in the game format:', !!Society.fromJSON(exp.society) && exp.saveFormat === 5);
}

writeFileSync(join(outDir, 'index.html'), `<!doctype html><body style="margin:0;padding:24px;background:linear-gradient(135deg,#d7e3f4,#e9dcf0);font:13px -apple-system,Helvetica;display:flex;flex-wrap:wrap;gap:28px;align-items:flex-start">${scenes.map(s => `<figure style="margin:0">${s.html}<figcaption style="margin-top:8px;color:#333">${xml(s.label)}</figcaption></figure>`).join('')}</body>`);
console.log(`preview: ${join(outDir, 'index.html')} (${scenes.length} widgets)`);
rmSync(docsRoot, { recursive: true, force: true });

if (PNG) {
  let chromium;
  try { ({ chromium } = await import('playwright')); } catch { ({ chromium } = (await import('node:module')).createRequire(import.meta.url)('playwright')); }
  const browser = await chromium.launch();
  const page = await browser.newPage({ viewport: { width: 1240, height: 900 }, deviceScaleFactor: 2 });
  await page.goto('file://' + join(outDir, 'index.html'));
  await page.screenshot({ path: join(outDir, 'widgets.png'), fullPage: true });
  await page.setViewportSize({ width: 430, height: 900 });
  await page.goto('file://' + join(outDir, 'times.html'));
  await page.screenshot({ path: join(outDir, 'times.png'), fullPage: false });
  await browser.close();
  console.log('images:', join(outDir, 'widgets.png'), join(outDir, 'times.png'));
}
