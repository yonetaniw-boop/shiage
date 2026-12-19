// lens.js — 一眼レフのような「背景ボケ」を作る部分
// 流れ：奥行き AI の地図から「どこをどれだけボカすか（A.coc）」がわかっている
//    → 写真を小さくして、丸い形（レンズの絞りの形）で3段階ボカした絵を作る
//    → 1画素ずつ、ボケの量に合わせて「くっきり」と「ボケ3段階」を混ぜる
// 明るい点は、ボカす前に光を強めておくと、一眼のような丸い玉ボケになる
import { makeCanvas } from "./util.js";

const clamp = (n, a, b) => (n < a ? a : n > b ? b : n);
const LIN = new Float32Array(256);
for (let v = 0; v < 256; v++) { const x = v / 255; LIN[v] = x <= 0.04045 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4; }
const toSrgb = x => (x <= 0.0031308 ? x * 12.92 : 1.055 * x ** (1 / 2.4) - 0.055);
// 玉ボケ用に明るい点を強める式と、その逆（強めた値 0〜6 → 元の明るさ）の表
const boostOf = l => (l > 0.7 ? 1 + 5 * ((l - 0.7) / 0.3) ** 2 : 1);
const UNB = new Float32Array(1024);
{ let l = 0; for (let i = 0; i < 1024; i++) { const v = (i / 1023) * 6; while (l < 1 && l * boostOf(l) < v) l += 0.0005; UNB[i] = Math.min(1, l); } }

// 地図（A.w×A.h）の値を、(x,y)＝0〜1 の場所でなめらかに読む
function sampler(arr, w, h) {
  return (fx, fy) => {
    const x = clamp(fx * w - 0.5, 0, w - 1), y = clamp(fy * h - 0.5, 0, h - 1);
    const x0 = x | 0, y0 = y | 0, x1 = Math.min(w - 1, x0 + 1), y1 = Math.min(h - 1, y0 + 1), tx = x - x0, ty = y - y0;
    const a = arr[y0 * w + x0] + (arr[y0 * w + x1] - arr[y0 * w + x0]) * tx;
    const b = arr[y1 * w + x0] + (arr[y1 * w + x1] - arr[y1 * w + x0]) * tx;
    return a + (b - a) * ty;
  };
}

// 丸い形でボカす（小さい画像の上で）。ピントが合っている所の色が背景ににじまないよう、ボケる所の色だけを集める
function diskBlur(rgb, cocS, w, h, rad) {
  const out = new Float32Array(rgb.length), R = Math.ceil(rad), offs = [];
  for (let dy = -R; dy <= R; dy++) for (let dx = -R; dx <= R; dx++) if (dx * dx + dy * dy <= rad * rad + 0.5) offs.push(dx, dy);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    let r = 0, g = 0, b = 0, ws = 0;
    for (let k = 0; k < offs.length; k += 2) {
      const xx = x + offs[k], yy = y + offs[k + 1];
      if (xx < 0 || yy < 0 || xx >= w || yy >= h) continue;
      const j = yy * w + xx, wt = 0.03 + cocS[j];
      r += rgb[j * 3] * wt; g += rgb[j * 3 + 1] * wt; b += rgb[j * 3 + 2] * wt; ws += wt;
    }
    const i = (y * w + x) * 3;
    out[i] = r / ws; out[i + 1] = g / ws; out[i + 2] = b / ws;
  }
  return out;
}

// 画像（色とボケ量）を縦横半分にする（2×2 を平均）
function half(L) {
  const w = Math.max(4, L.w >> 1), h = Math.max(4, L.h >> 1), d = new Float32Array(w * h * 3), c = new Float32Array(w * h);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const o = y * w + x;
    for (let dy = 0; dy < 2; dy++) for (let dx = 0; dx < 2; dx++) {
      const j = Math.min(L.h - 1, y * 2 + dy) * L.w + Math.min(L.w - 1, x * 2 + dx);
      d[o * 3] += L.d[j * 3] / 4; d[o * 3 + 1] += L.d[j * 3 + 1] / 4; d[o * 3 + 2] += L.d[j * 3 + 2] / 4; c[o] += L.c[j] / 4;
    }
  }
  return { d, c, w, h };
}

// ボケの段の画像から、(fx,fy)＝0〜1 の場所の色をなめらかに読んで out に入れる
function pick(L, fx, fy, out) {
  const x = clamp(fx * L.w - 0.5, 0, L.w - 1), y = clamp(fy * L.h - 0.5, 0, L.h - 1);
  const x0 = x | 0, y0 = y | 0, x1 = Math.min(L.w - 1, x0 + 1), y1 = Math.min(L.h - 1, y0 + 1), tx = x - x0, ty = y - y0;
  const a = (y0 * L.w + x0) * 3, b = (y0 * L.w + x1) * 3, c = (y1 * L.w + x0) * 3, e = (y1 * L.w + x1) * 3, D = L.d;
  for (let ch = 0; ch < 3; ch++) {
    const top = D[a + ch] + (D[b + ch] - D[a + ch]) * tx, bot = D[c + ch] + (D[e + ch] - D[c + ch]) * tx;
    out[ch] = top + (bot - top) * ty;
  }
}

// src を W×H で描いて、背景ボケをかけた絵を返す。amount 0〜1.5（0 ならボケなし）
export function depthOfField(src, A, amount, W, H) {
  const out = makeCanvas(W, H), g = out.getContext("2d", { willReadFrequently: true });
  g.drawImage(src, 0, 0, W, H);
  if (!(amount > 0.01) || !A.hasDepth || A.focus == null) return out; // 主役がいない写真はボカさない

  // 1) 小さい画像（長い辺 480px）を作り、光の強さに直して、明るい点を強める（玉ボケ用）
  const s = Math.min(1, 480 / Math.max(W, H)), sw = Math.max(16, Math.round(W * s)), sh = Math.max(16, Math.round(H * s));
  const sc = makeCanvas(sw, sh), sg = sc.getContext("2d", { willReadFrequently: true });
  sg.imageSmoothingQuality = "high";
  sg.drawImage(src, 0, 0, sw, sh);
  const sd = sg.getImageData(0, 0, sw, sh).data, n = sw * sh, rgb = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) {
    const r = LIN[sd[i * 4]], gg = LIN[sd[i * 4 + 1]], b = LIN[sd[i * 4 + 2]];
    const boost = boostOf(Math.max(r, gg, b));
    rgb[i * 3] = r * boost; rgb[i * 3 + 1] = gg * boost; rgb[i * 3 + 2] = b * boost;
  }
  const readCoc = sampler(A.coc, A.w, A.h), cocS = new Float32Array(n);
  for (let y = 0; y < sh; y++) for (let x = 0; x < sw; x++) cocS[y * sw + x] = readCoc((x + 0.5) / sw, (y + 0.5) / sh);

  // 2) 3段階のボケ（ボケの大きさは写真の対角線に対する割合。amount で大きくなる）
  //    大きいボケほど、半分・4分の1の大きさの画像の上で作る（計算がずっと速い。見た目はほぼ同じ）
  const base = Math.hypot(sw, sh) * 0.012 * amount;
  const L0 = { d: rgb, c: cocS, w: sw, h: sh }, L1 = half(L0), L2 = half(L1);
  const layers = [[L0, base], [L1, (base * 2.2) / 2], [L2, (base * 4.2) / 4]].map(([L, r]) => ({ d: diskBlur(L.d, L.c, L.w, L.h, Math.max(0.8, Math.min(r, 9))), w: L.w, h: L.h }));

  // 3) 1画素ずつ混ぜる
  const img = g.getImageData(0, 0, W, H), d = img.data;
  // 光の強さ → 画面の明るさ（明るすぎる玉ボケは白く飛ぶ＝本物のカメラと同じ）。暗い所が段々にならないよう、表は √ の目盛りで引く
  const enc = new Float32Array(4097);
  for (let i = 0; i <= 4096; i++) enc[i] = toSrgb(Math.min(1, (i / 4096) ** 2 * 4)) * 255;
  const E = x => enc[x <= 0 ? 0 : x >= 4 ? 4096 : (Math.sqrt(x / 4) * 4096 + 0.5) | 0];
  // 1) で強めた明るさを元に戻す（空のように広く明るい所は元どおり、小さな光の点だけが丸く広がって残る）
  const unboost = v => { const m = Math.max(v[0], v[1], v[2]); if (m <= 0.7) return; const l = UNB[Math.min(1023, (m / 6) * 1023) | 0], f = l / m; v[0] *= f; v[1] *= f; v[2] *= f; };
  const lo3 = [0, 0, 0], hi3 = [0, 0, 0];
  for (let y = 0; y < H; y++) {
    const fy = (y + 0.5) / H;
    for (let x = 0; x < W; x++) {
      const fx = (x + 0.5) / W;
      const c = clamp(readCoc(fx, fy) * amount, 0, 1);
      if (c < 0.03) continue; // ピントの合っている所はそのまま
      const lv = c * 3, li = Math.min(2, Math.floor(lv)), lt = lv - li; // どの段階の間か
      const k = (y * W + x) * 4;
      pick(layers[li], fx, fy, hi3); unboost(hi3);
      if (li === 0) for (let ch = 0; ch < 3; ch++) lo3[ch] = LIN[d[k + ch]];
      else { pick(layers[li - 1], fx, fy, lo3); unboost(lo3); }
      const t = li === 0 ? Math.min(1, lt * 1.3) : lt;
      for (let ch = 0; ch < 3; ch++) d[k + ch] = E(lo3[ch] + (hi3[ch] - lo3[ch]) * t);
    }
  }
  g.putImageData(img, 0, 0);
  return out;
}
