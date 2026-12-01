// 画面の操作・文字の描画・プレビュー・GIF の保存と共有。
// 動きの計算は preview.js / animation.js、ドットの描画は raster.js、GIF のエンコードは gif.js に任せる。
import { ROWS, BADGE_WIDTH as BADGE_W, ANIMATION_FRAME_WIDTH, APPROXIMATE_MODES, frameInterval, renderFrame, applyBlinkAndAnts } from './preview.js';
import { COLORS, layout, palette, rasterize } from './raster.js';
import { EFFECT_TICK, buildFrames } from './animation.js';
import { GifWriter } from './gif.js';
import { composePostText } from './share.js';

const STORE_KEY = 'ledbanner.v1';

const $ = (id) => document.getElementById(id);

// ---------- state ----------
const defaults = () => ({
  text: 'HELLO', mode: 0, speed: 4, blink: false, ants: false,
  font: $('font').options[0].value, size: 11, yoff: 0, threshold: 110, bold: false, spacing: 0,
  color: 'red', brightness: 100,
  dot: 12, postText: '', postUseText: false,
  bitmap: null, // { width, px: number[] } row-major, 1 = on
});

let state = load() || (() => { const s = defaults(); s.bitmap = renderText(s); return s; })();

// 保存された内容が壊れていても画面が動かなくならないよう、形が合わない値は初期値に戻す。
function load() {
  try {
    const saved = JSON.parse(localStorage.getItem(STORE_KEY));
    if (!saved || typeof saved !== 'object') return null;
    const s = { ...defaults(), ...saved };
    const bm = s.bitmap;
    const valid = bm && Number.isInteger(bm.width) && bm.width > 0 && bm.width % 8 === 0
      && Array.isArray(bm.px) && bm.px.length === bm.width * ROWS;
    // 選択肢にないフォント（以前の既定値など）は既定に戻す。画面の選択欄が空になり、何で描いたか分からなくなるため。
    // 前の既定値はスマートフォンで汎用の等幅フォントに落ちて文字がかすれたので、ビットマップも描き直す
    const fontChanged = ![...$('font').options].some((o) => o.value === s.font);
    if (fontChanged) s.font = $('font').options[0].value;
    if (!valid || fontChanged) s.bitmap = renderText(s);
    if (!COLORS[s.color]) s.color = 'red';
    s.brightness = [25, 50, 75, 100].includes(s.brightness) ? s.brightness : 100;
    if (![8, 12, 16].includes(s.dot)) s.dot = 12;
    if (typeof s.postText !== 'string') s.postText = '';
    s.postUseText = s.postUseText === true;
    return s;
  } catch {
    return null;
  }
}
function save() {
  try { localStorage.setItem(STORE_KEY, JSON.stringify(state)); } catch {}
}

// ---------- text -> bitmap ----------
function renderText(m) {
  const font = `${m.bold ? 'bold ' : ''}${m.size}px ${m.font}`;
  const meas = document.createElement('canvas').getContext('2d');
  meas.font = font;
  const chars = Array.from(m.text || '');
  const advs = chars.map((c) => meas.measureText(c).width);
  const total = Math.ceil(advs.reduce((a, b) => a + b + Number(m.spacing), 0));
  const width = Math.max(8, Math.ceil(Math.max(total, 1) / 8) * 8);

  const cv = document.createElement('canvas');
  cv.width = width; cv.height = ROWS;
  const ctx = cv.getContext('2d', { willReadFrequently: true });
  ctx.font = font;
  ctx.fillStyle = '#000';
  ctx.textBaseline = 'middle';
  let x = 0;
  chars.forEach((c, i) => { ctx.fillText(c, Math.round(x), ROWS / 2 + 0.5 + Number(m.yoff)); x += advs[i] + Number(m.spacing); });

  const data = ctx.getImageData(0, 0, width, ROWS).data;
  const px = new Array(width * ROWS);
  for (let i = 0; i < px.length; i++) px[i] = data[i * 4 + 3] >= m.threshold ? 1 : 0;
  return { width, px };
}

// ---------- form ----------
const fields = ['text', 'mode', 'speed', 'blink', 'ants', 'font', 'size', 'yoff', 'threshold', 'bold', 'spacing', 'brightness', 'dot', 'postText', 'postUseText'];
const renderFields = new Set(['text', 'font', 'size', 'yoff', 'threshold', 'bold', 'spacing']);
const textFields = new Set(['text', 'font', 'postText']);
// プレビューの見た目に関係しない設定。変えても描き直さず、保存だけする
const saveOnlyFields = new Set(['dot', 'postText', 'postUseText']);

function buildSwatches() {
  const box = $('colors');
  for (const [key, { label, rgb }] of Object.entries(COLORS)) {
    const l = document.createElement('label');
    l.title = label;
    const input = document.createElement('input');
    input.type = 'radio'; input.name = 'color'; input.value = key;
    input.setAttribute('aria-label', label);
    input.addEventListener('input', () => { state.color = key; changed(); });
    const sw = document.createElement('span');
    sw.style.background = `rgb(${rgb.join(',')})`;
    l.append(input, sw);
    box.appendChild(l);
  }
}

function loadForm() {
  fields.forEach((f) => {
    const el = $(f);
    if (el.type === 'checkbox') el.checked = !!state[f]; else el.value = state[f];
  });
  $('speedv').textContent = state.speed;
  $('thresholdv').textContent = state.threshold;
  const radio = document.querySelector(`input[name="color"][value="${state.color}"]`);
  if (radio) radio.checked = true;
}

fields.forEach((f) => {
  const el = $(f);
  el.addEventListener('input', () => {
    state[f] = el.type === 'checkbox' ? el.checked : textFields.has(f) ? el.value : Number(el.value);
    if (f === 'speed') $('speedv').textContent = state.speed;
    if (f === 'threshold') $('thresholdv').textContent = state.threshold;
    if (renderFields.has(f)) state.bitmap = renderText(state);
    if (saveOnlyFields.has(f)) save(); else changed();
  });
});

function changed() { drawDots(); restartPreview(); save(); }

function editBitmap(fn) { fn(state.bitmap); changed(); }
$('addcols').onclick = () => editBitmap((bm) => {
  const w = bm.width + 8, px = new Array(w * ROWS).fill(0);
  for (let y = 0; y < ROWS; y++) for (let x = 0; x < bm.width; x++) px[y * w + x] = bm.px[y * bm.width + x];
  bm.width = w; bm.px = px;
});
$('delcols').onclick = () => editBitmap((bm) => {
  if (bm.width <= 8) return;
  const w = bm.width - 8, px = new Array(w * ROWS);
  for (let y = 0; y < ROWS; y++) for (let x = 0; x < w; x++) px[y * w + x] = bm.px[y * bm.width + x];
  bm.width = w; bm.px = px;
});
$('clear').onclick = () => editBitmap((bm) => bm.px.fill(0));
$('invert').onclick = () => editBitmap((bm) => { bm.px = bm.px.map((v) => (v ? 0 : 1)); });
$('regen').onclick = () => { state.bitmap = renderText(state); changed(); };

// ---------- dot editor ----------
const DOT = 14;
const dots = $('dots');
function drawDots() {
  const { width, px } = state.bitmap;
  dots.width = width * DOT; dots.height = ROWS * DOT;
  const ctx = dots.getContext('2d');
  const [, off, on] = palette(state.color, 100);
  ctx.fillStyle = '#000'; ctx.fillRect(0, 0, dots.width, dots.height);
  for (let y = 0; y < ROWS; y++) for (let x = 0; x < width; x++) {
    ctx.fillStyle = `rgb(${(px[y * width + x] ? on : off.map((v) => v + 24)).join(',')})`;
    ctx.fillRect(x * DOT + 1, y * DOT + 1, DOT - 2, DOT - 2);
  }
  ctx.strokeStyle = '#4a90e2'; ctx.lineWidth = 2;
  // アニメーションは 48 列ごとのコマで切り替わるため、区切りの位置もそれに合わせる。
  const pageW = Number(state.mode) === 5 ? ANIMATION_FRAME_WIDTH : BADGE_W;
  for (let x = pageW; x < width; x += pageW) { ctx.beginPath(); ctx.moveTo(x * DOT, 0); ctx.lineTo(x * DOT, dots.height); ctx.stroke(); }
}
let paint = null;
function dotAt(e) {
  const r = dots.getBoundingClientRect();
  return [Math.floor((e.clientX - r.left) / DOT), Math.floor((e.clientY - r.top) / DOT)];
}
function setDot(e) {
  const bm = state.bitmap;
  const [x, y] = dotAt(e);
  if (x < 0 || y < 0 || x >= bm.width || y >= ROWS) return;
  const i = y * bm.width + x;
  if (paint === null) paint = bm.px[i] ? 0 : 1;
  if (bm.px[i] !== paint) { bm.px[i] = paint; drawDots(); }
}
dots.addEventListener('pointerdown', (e) => { paint = null; dots.setPointerCapture(e.pointerId); setDot(e); });
dots.addEventListener('pointermove', (e) => { if (e.buttons) setDot(e); });
dots.addEventListener('pointerup', () => { paint = null; restartPreview(); save(); });

// ---------- preview ----------
// GIF と同じ raster.js で描き、画面と保存した GIF の見た目を一致させる。
const pv = $('preview');
const pvLayout = layout({ dot: 16 });
pv.width = pvLayout.width; pv.height = pvLayout.height;
const pvCtx = pv.getContext('2d');
const pvImage = pvCtx.createImageData(pv.width, pv.height);
let timer = null;

function drawFrame(grid) {
  const pal = palette(state.color, state.brightness);
  const idx = rasterize(grid, pvLayout), d = pvImage.data;
  for (let i = 0; i < idx.length; i++) {
    const c = pal[idx[i]];
    d[i * 4] = c[0]; d[i * 4 + 1] = c[1]; d[i * 4 + 2] = c[2]; d[i * 4 + 3] = 255;
  }
  pvCtx.putImageData(pvImage, 0, 0);
}
// 一時停止中は、止めた時刻の画面を設定が変わるたびに描き直す（止めたまま、しきい値やフォントの見え方を確かめられるように）。
let start = 0, paused = false, pausedAt = 0;

function drawAt(elapsed, m) {
  const interval = frameInterval(m.mode, m.speed);
  const frame = Math.floor(elapsed / interval), tick = Math.floor(elapsed / EFFECT_TICK);
  // 止めているときは点滅を外す。点滅で消えている瞬間に止めると、真っ暗なまま調整することになるため
  const effects = paused ? { ...m, blink: false } : m;
  drawFrame(applyBlinkAndAnts(renderFrame(m.bitmap, m.mode, frame), effects, tick));
}

/**
 * プレビューを動かし直す。
 * @param {number} from 始める時刻（ミリ秒）。設定を変えたときは 0 から、再開のときは止めた時刻から
 */
function restartPreview(from = 0) {
  clearInterval(timer);
  const m = state;
  $('previewNote').hidden = !APPROXIMATE_MODES.has(Number(m.mode));
  if (paused) { drawAt(pausedAt, m); return; }
  // 点滅と枠アニメはモードの速さに連動させず、EFFECT_TICK ごとに進める（led-name-badge と同じ）。
  const interval = frameInterval(m.mode, m.speed);
  start = performance.now() - from;
  let last = '';
  const step = () => {
    const elapsed = performance.now() - start;
    // 画面が変わらないときは描き直さない（rasterize は 1 コマで数万ピクセルを塗るため）
    const key = `${Math.floor(elapsed / interval)}:${Math.floor(elapsed / EFFECT_TICK)}`;
    if (key === last) return;
    last = key;
    drawAt(elapsed, m);
  };
  step();
  timer = setInterval(step, Math.min(interval, EFFECT_TICK));
}

// ---------- リセット ----------
// 保存した内容を消して初期値に戻す。テーマは見た目の好みで、バナーの設定とは別に保存しているので残す。
// 押し間違いで作りかけのバナーを失わないよう、確認してから戻す（元に戻す機能は持たない）。
$('reset').addEventListener('click', () => {
  if (!window.confirm('文字列と設定をすべて初期値に戻します。よろしいですか？')) return;
  try { localStorage.removeItem(STORE_KEY); } catch {}
  state = defaults();
  state.bitmap = renderText(state);
  loadForm();
  changed();
  setStatus('');
});

const pauseButton = $('pause');
pauseButton.addEventListener('click', () => {
  paused = !paused;
  pauseButton.setAttribute('aria-pressed', String(paused));
  pauseButton.textContent = paused ? '▶ 再生' : '⏸ 一時停止';
  if (paused) {
    pausedAt = performance.now() - start;
    restartPreview();
  } else {
    restartPreview(pausedAt);
  }
});

// ---------- GIF ----------
// GIF はプレビューと同じ raster.js で描き、コマは animation.js がプレビューと同じ時刻の画面を作る。
// Web Worker で作らないのは、共有（navigator.share）がクリックの直後（ユーザーの操作中）でないと
// ブラウザに止められるため。作るのは数百ミリ秒〜1 秒ほどなので、同期で作る。
function makeGif() {
  const lay = layout({ dot: state.dot });
  const frames = buildFrames(state);
  const writer = new GifWriter({ width: lay.width, height: lay.height, palette: palette(state.color, state.brightness) });
  for (const f of frames) writer.addFrame(rasterize(f.grid, lay), f.delay);
  const bytes = writer.finish();
  const seconds = frames.reduce((n, f) => n + f.delay, 0) / 100;
  return {
    file: new File([bytes], 'led-banner.gif', { type: 'image/gif' }),
    summary: `${lay.width}×${lay.height}・${frames.length} コマ・${seconds.toFixed(1)} 秒・${formatBytes(bytes.length)}`,
  };
}
const formatBytes = (n) => (n >= 1024 * 1024 ? `${(n / 1024 / 1024).toFixed(1)} MB` : `${Math.ceil(n / 1024)} KB`);

function setStatus(text, kind = '') {
  const st = $('status');
  st.textContent = text;
  st.className = `status ${kind}`;
}

function download(file) {
  const url = URL.createObjectURL(file);
  const a = document.createElement('a');
  a.href = url; a.download = file.name;
  document.body.appendChild(a); a.click(); a.remove();
  // すぐに解放すると、ブラウザによってはダウンロードが始まる前に URL が無効になるため、少し待つ
  setTimeout(() => URL.revokeObjectURL(url), 60000);
}

// 失敗を画面に出す（GIF が作れないときに、ボタンを押しても何も起きないように見えないよう）。
function guarded(fn) {
  return async () => {
    try { await fn(); } catch (e) {
      console.error(e);
      // 原因を調べられるよう、エラーの種類（NotAllowedError など）も出す
      setStatus(`エラー: ${e && e.name ? `${e.name}: ` : ''}${e && e.message ? e.message : e}`, 'err');
    }
  };
}

$('saveGif').addEventListener('click', guarded(() => {
  const gif = makeGif();
  download(gif.file);
  setStatus(`GIF を保存しました（${gif.summary}）`, 'ok');
}));

// ---------- 共有 ----------
// 主な使い道はスマートフォンなので、ファイルを共有できるブラウザでは「共有…」をメインのボタンにする。
// 共有シートで X などのアプリを選べば、GIF を添付した状態で投稿画面になる。
// X の投稿画面の URL（Web Intent）では画像を渡せず、保存してから手で添付してもらうしかないため、X 専用のボタンは置かない。
// API で直接投稿するには利用者の X アカウントの認可を預かるサーバーが要り、「外部に送信しない」方針に反するので採らない。
const postText = () => composePostText(state);

// ファイルを共有できるかは GIF の中身ではなく種類で決まるため、小さなダミーで確かめてボタンを出し分ける。
const canShareGif = (() => {
  try {
    return !!navigator.canShare && navigator.canShare({ files: [new File([new Uint8Array(1)], 'a.gif', { type: 'image/gif' })] });
  } catch {
    return false;
  }
})();
['shareFile', 'shareOptions', 'shareNote'].forEach((id) => { $(id).hidden = !canShareGif; });
// 共有できないブラウザでは保存がメインの操作になる
$('saveGif').classList.toggle('primary', !canShareGif);

$('shareFile').addEventListener('click', guarded(async () => {
  const gif = makeGif();
  try {
    await navigator.share({ files: [gif.file], text: postText() });
    setStatus(`共有しました（${gif.summary}）`, 'ok');
  } catch (e) {
    // 共有先のアプリで失敗したときも AbortError が返るブラウザがあるため、閉じただけと決めつけてメッセージを消さない
    if (e && e.name === 'AbortError') {
      setStatus('共有は完了しませんでした（取り消したか、共有先でエラーになった可能性があります）。うまくいかないときは「GIF を保存」して、投稿するアプリで添付してください。');
      return;
    }
    throw e;
  }
}));

// テーマはバナーの設定とは別に保存する（state の検証に含めず、壊れても初期値に戻すだけで済むように）。
const THEME_KEY = 'ledbanner.theme';
const themeSelect = $('theme');
themeSelect.value = document.documentElement.dataset.theme; // index.html の先頭で dark / light / auto のどれかに決めてある
themeSelect.addEventListener('input', () => {
  document.documentElement.dataset.theme = themeSelect.value;
  try { localStorage.setItem(THEME_KEY, themeSelect.value); } catch {}
});

buildSwatches();
loadForm();
changed();
