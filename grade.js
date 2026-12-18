// grade.js — 写真を「部分ごとに」仕上げる部分（Lightroom のマスク編集を自動でやる）
// 流れ：analyze() で AI の粗い地図を写真の輪郭にぴったり合わせる
//    → render() で雰囲気の型（styles.js）どおりに、部分ごとに明るさと色を変える
import { REGIONS } from "./segment.js";

const clamp = (n, a, b) => (n < a ? a : n > b ? b : n);
const smooth = (a, b, x) => { const t = clamp((x - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };
export const makeCanvas = (w, h) => { const c = document.createElement("canvas"); c.width = w; c.height = h; return c; };

// 調整の種類（Lightroom と同じ名前）。数字は -1〜1 くらい。ev は露出の段（+1 で2倍明るい）
const KEYS = ["ev", "temp", "tint", "contrast", "highlights", "shadows", "clarity", "dehaze", "sat", "green", "blue"];
const [EV, TEMP, TINT, CON, HI, SH, CLA, DEH, SAT, GRN, BLU] = KEYS.map((_, i) => i);
const NP = KEYS.length;
export const PARAM_NAMES = { ev: "露出", temp: "色温度", tint: "色かぶり", contrast: "コントラスト", highlights: "ハイライト", shadows: "シャドウ", clarity: "明瞭度", dehaze: "かすみの除去", sat: "彩度", green: "緑の色み", blue: "青の深さ" };
const toVec = (o = {}) => KEYS.map(k => o[k] || 0);

// 画面の明るさ（sRGB）⇔ 光の強さ（リニア）の変換。露出は光の強さでかけると自然になる
const toLin = x => (x <= 0.04045 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4);
const ENC_N = 4096, ENC_MAX = 4, ENC = new Float32Array(ENC_N + 1);
for (let i = 0; i <= ENC_N; i++) {
  let x = (i / ENC_N) * ENC_MAX;
  if (x > 0.8) x = 0.8 + 0.2 * (1 - Math.exp(-(x - 0.8) / 0.2)); // 明るすぎる所はなだらかに白へ（白とびしにくい）
  ENC[i] = x <= 0.0031308 ? x * 12.92 : 1.055 * x ** (1 / 2.4) - 0.055;
}
const enc = x => ENC[x <= 0 ? 0 : x >= ENC_MAX ? ENC_N : (x * (ENC_N / ENC_MAX)) | 0];

// ぼかし（まわり r マスの平均）。縦横に分けて計算すると速い
function box(src, w, h, r) {
  const tmp = new Float32Array(w * h), out = new Float32Array(w * h);
  for (let y = 0; y < h; y++) {
    const o = y * w;
    let s = 0;
    for (let x = 0; x <= r && x < w; x++) s += src[o + x];
    for (let x = 0; x < w; x++) {
      tmp[o + x] = s / (Math.min(w - 1, x + r) - Math.max(0, x - r) + 1);
      if (x + r + 1 < w) s += src[o + x + r + 1];
      if (x - r >= 0) s -= src[o + x - r];
    }
  }
  for (let x = 0; x < w; x++) {
    let s = 0;
    for (let y = 0; y <= r && y < h; y++) s += tmp[y * w + x];
    for (let y = 0; y < h; y++) {
      out[y * w + x] = s / (Math.min(h - 1, y + r) - Math.max(0, y - r) + 1);
      if (y + r + 1 < h) s += tmp[(y + r + 1) * w + x];
      if (y - r >= 0) s -= tmp[(y - r) * w + x];
    }
  }
  return out;
}

// 粗い地図を大きくする（なめらかに引き伸ばす）
function resize(src, sw, sh, w, h) {
  const out = new Float32Array(w * h);
  for (let y = 0; y < h; y++) {
    const fy = ((y + 0.5) * sh) / h - 0.5, y0 = clamp(Math.floor(fy), 0, sh - 1), y1 = Math.min(sh - 1, y0 + 1), ty = clamp(fy - y0, 0, 1);
    for (let x = 0; x < w; x++) {
      const fx = ((x + 0.5) * sw) / w - 0.5, x0 = clamp(Math.floor(fx), 0, sw - 1), x1 = Math.min(sw - 1, x0 + 1), tx = clamp(fx - x0, 0, 1);
      const a = src[y0 * sw + x0] + (src[y0 * sw + x1] - src[y0 * sw + x0]) * tx;
      const b = src[y1 * sw + x0] + (src[y1 * sw + x1] - src[y1 * sw + x0]) * tx;
      out[y * w + x] = a + (b - a) * ty;
    }
  }
  return out;
}

// ガイデッドフィルター：粗い地図のふちを、写真の明るさの境目（空と木の境など）に沿わせる
function guided(I, p, w, h, r, eps, mI, vI) {
  const n = w * h, Ip = new Float32Array(n);
  for (let i = 0; i < n; i++) Ip[i] = I[i] * p[i];
  const mp = box(p, w, h, r), mIp = box(Ip, w, h, r);
  const a = new Float32Array(n), b = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    a[i] = (mIp[i] - mI[i] * mp[i]) / (vI[i] + eps);
    b[i] = mp[i] - a[i] * mI[i];
  }
  const ma = box(a, w, h, r), mb = box(b, w, h, r);
  for (let i = 0; i < n; i++) Ip[i] = clamp(ma[i] * I[i] + mb[i], 0, 1);
  return Ip;
}

// ===== 準備：写真を調べて、範囲の地図を整える。depth は奥行き AI の結果（なくてもよい）=====
export function analyze(pic, seg, depth) {
  const w = pic.width, h = pic.height, n = w * h;
  const d = pic.getContext("2d", { willReadFrequently: true }).getImageData(0, 0, w, h).data;
  const Y = new Float32Array(n), hist = new Uint32Array(256);
  for (let i = 0; i < n; i++) {
    const y = (0.299 * d[i * 4] + 0.587 * d[i * 4 + 1] + 0.114 * d[i * 4 + 2]) / 255;
    Y[i] = y;
    hist[Math.round(y * 255)]++;
  }
  const D = Math.hypot(w, h);

  // 範囲の地図を、写真の輪郭に合わせる
  const r = Math.max(2, Math.round(D * 0.01));
  const mI = box(Y, w, h, r), YY = new Float32Array(n);
  for (let i = 0; i < n; i++) YY[i] = Y[i] * Y[i];
  const vI = box(YY, w, h, r);
  for (let i = 0; i < n; i++) vI[i] -= mI[i] * mI[i];
  const masks = seg.maps.map(m => {
    let mx = 0;
    for (let i = 0; i < m.length; i++) if (m[i] > mx) mx = m[i];
    if (mx < 0.25) return null; // ほぼ写っていない範囲は使わない
    return guided(Y, resize(m, seg.w, seg.h, w, h), w, h, r, 0.002, mI, vI);
  });
  // 1つの場所で、範囲の合計が 1 を超えないように
  for (let i = 0; i < n; i++) {
    let s = 0;
    for (const m of masks) if (m) s += m[i];
    if (s > 1) for (const m of masks) if (m) m[i] /= s;
  }

  // 範囲ごとの広さと、名前を書く場所（範囲の真ん中あたりで、ちゃんと範囲の中の点）
  const info = masks.map(m => {
    if (!m) return { area: 0 };
    let area = 0, cx = 0, cy = 0, c = 0;
    for (let y = 0; y < h; y += 2) for (let x = 0; x < w; x += 2) {
      const v = m[y * w + x];
      area += v;
      if (v > 0.5) { cx += x; cy += y; c++; }
    }
    area /= Math.ceil(h / 2) * Math.ceil(w / 2);
    if (!c) return { area };
    cx /= c; cy /= c;
    let best = Infinity, lx = cx, ly = cy;
    const step = Math.max(2, Math.round(D / 200));
    for (let y = 0; y < h; y += step) for (let x = 0; x < w; x += step) {
      if (m[y * w + x] < 0.7) continue;
      const dd = (x - cx) ** 2 + (y - cy) ** 2;
      if (dd < best) { best = dd; lx = x; ly = y; }
    }
    return { area, lx: lx / w, ly: ly / h };
  });
  const U = masks.map(m => {
    if (!m) return null;
    const u = new Uint8Array(n);
    for (let i = 0; i < n; i++) u[i] = m[i] * 255 + 0.5;
    return u;
  });

  // 明瞭度用：大きくぼかした明るさ（これとの差＝細かい凹凸）
  const rb = Math.max(2, Math.round(D * 0.012));
  const Lb = box(box(Y, w, h, rb), w, h, rb);

  // 明るさの分布
  const pct = p => { let s = 0; for (let v = 0; v < 256; v++) { s += hist[v]; if (s / n >= p) return v / 255; } return 1; };

  // 光の中心：大きくぼかして一番明るい所（夕日・木もれ日・窓など）。光はふつう上から来るので、上7割から探す
  // 上にあるほど・空であるほど「光らしい」とみなす（明るい砂浜や白い服を光と間違えないため）
  const G = 24, Lc = box(Lb, w, h, Math.max(2, Math.round(D * 0.03))), skyM = masks[REGIONS.findIndex(r => r.id === "sky")];
  let best = -1, bestV = 0, gx = 0.5, gy = 0.3, mean = 0, cnt = 0;
  for (let ty = 0; ty < G * 0.7; ty++) for (let tx = 1; tx < G - 1; tx++) {
    const x = Math.min(w - 1, Math.round(((tx + 0.5) / G) * w)), y = Math.min(h - 1, Math.round(((ty + 0.5) / G) * h));
    const v = Lc[y * w + x], score = v - 0.25 * (y / h) + (skyM ? 0.1 * skyM[y * w + x] : 0);
    mean += v; cnt++;
    if (score > best) { best = score; bestV = v; gx = x / w; gy = y / h; }
  }
  mean /= cnt;

  // 主役：人・車・動物が写っていればそこ。いなければ、真ん中あたりで明るくて目が行く所（道の先など）
  const pj = REGIONS.findIndex(r => r.id === "person");
  let sx, sy, sr;
  if (masks[pj] && info[pj].area > 0.004) {
    let cx = 0, cy = 0, c = 0;
    for (let y = 0; y < h; y += 2) for (let x = 0; x < w; x += 2) { const v = masks[pj][y * w + x]; if (v > 0.5) { cx += x * v; cy += y * v; c += v; } }
    sx = cx / c / w; sy = cy / c / h; sr = clamp(Math.sqrt(info[pj].area) * 0.75, 0.08, 0.3);
  } else {
    let bs = -1;
    for (let ty = 0; ty < G; ty++) for (let tx = 0; tx < G; tx++) {
      const fx = (tx + 0.5) / G, fy = (ty + 0.5) / G;
      if (fx < 0.2 || fx > 0.8 || fy < 0.3 || fy > 0.75) continue;
      const v = Lc[Math.min(h - 1, Math.round(fy * h)) * w + Math.min(w - 1, Math.round(fx * w))] - Math.hypot(fx - 0.5, fy - 0.55) * 0.3;
      if (v > bs) { bs = v; sx = fx; sy = fy; }
    }
    sr = 0.12;
  }

  // 構図のマスク（リールで手で置いている、直線・円形のグラデーションを自動で置く）
  const geo = makeGeo(w, h, { lx: gx, ly: gy, sx, sy, sr });

  // ===== 一眼レフっぽさの準備 =====
  // 奥行き（0＝遠い〜1＝近い）。輪郭に合わせて、空は一番遠いことにする
  let dep;
  if (depth) {
    dep = guided(Y, resize(depth.data, depth.w, depth.h, w, h), w, h, r, 0.004, mI, vI);
    if (skyM) for (let i = 0; i < n; i++) dep[i] = Math.min(dep[i], 1 - skyM[i]);
  }
  // ピントを合わせる深さ：人・車・動物がいればその平均、いなければ主役の場所
  let focus = 0.6;
  if (dep) {
    let s = 0, c = 0;
    if (masks[pj] && info[pj].area > 0.004) {
      for (let i = 0; i < n; i += 3) if (masks[pj][i] > 0.5) { s += dep[i]; c++; }
    }
    if (!c) {
      const x0 = Math.round(sx * w), y0 = Math.round(sy * h), rr = Math.max(2, Math.round(D * 0.02));
      for (let y = Math.max(0, y0 - rr); y < Math.min(h, y0 + rr); y++) for (let x = Math.max(0, x0 - rr); x < Math.min(w, x0 + rr); x++) { s += dep[y * w + x]; c++; }
    }
    if (c) focus = s / c;
  }
  // ボケの量の地図（0＝くっきり〜1＝一番ボケる）。ボケは「近さの差」に比例する（本物のレンズと同じ）
  // 人・車・動物がいる写真：主役にピント、奥は大きく・手前は少しボケる（ポートレート）
  // いない写真（風景）：一眼でも手前から奥までくっきり撮るので、手前はボカさず、奥だけ少し
  const hasSubj = !!(masks[pj] && info[pj].area > 0.004);
  const coc = new Float32Array(n), far = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const dd = dep ? dep[i] : 0.5;
    const back = smooth(0.06, 0.5, focus - dd), front = hasSubj ? smooth(0.15, 0.6, dd - focus) * 0.6 : 0;
    coc[i] = Math.max(back, front) * (hasSubj ? 1 - 0.95 * masks[pj][i] : 0.55);
    far[i] = dep ? 1 - dd : 0;
  }

  // 光の筋：光の場所に向かって明るい所を引き伸ばす（木の間から差し込む光のように）。小さい画像で計算して広げる
  const rs = Math.min(1, 220 / Math.max(w, h)), rw = Math.max(8, Math.round(w * rs)), rh = Math.max(8, Math.round(h * rs));
  const small = resize(Y, w, h, rw, rh), skyS = skyM ? resize(skyM, w, h, rw, rh) : null;
  const src = new Float32Array(rw * rh);
  for (let i = 0; i < rw * rh; i++) src[i] = smooth(0.55, 0.95, small[i]) * (skyS ? 0.4 + 0.6 * skyS[i] : 1);
  const rayS = new Float32Array(rw * rh), lxs = gx * rw, lys = gy * rh, N = 36;
  let rmax = 1e-6;
  for (let y = 0; y < rh; y++) for (let x = 0; x < rw; x++) {
    let acc = 0, wsum = 0, decay = 1;
    for (let k = 0; k < N; k++) {
      const t = k / N, px = x + (lxs - x) * t * 0.95, py = y + (lys - y) * t * 0.95;
      acc += src[(py | 0) * rw + (px | 0)] * decay; wsum += decay; decay *= 0.97;
    }
    const v = acc / wsum;
    rayS[y * rw + x] = v;
    if (v > rmax) rmax = v;
  }
  for (let i = 0; i < rw * rh; i++) rayS[i] /= rmax;
  const rays = resize(rayS, rw, rh, w, h);

  return {
    w, h, Y, Lb, masks: U, info, geo, coc, far, rays, focus, hasDepth: !!dep,
    p005: pct(0.005), p50: pct(0.5), p995: pct(0.995),
    glow: { x: gx, y: gy, str: clamp((bestV - mean) / 0.3, 0.2, 1) },
  };
}

// 構図のマスク4つ。lx,ly＝光の場所　sx,sy,sr＝主役の場所と大きさ（どれも 0〜1）
export const GEO = [
  { id: "bottom", name: "手前（下）", color: [255, 40, 40] },
  { id: "corner", name: "上の角", color: [40, 230, 255] },
  { id: "light", name: "光", color: [255, 225, 0] },
  { id: "subject", name: "主役", color: [60, 90, 255] },
];
function makeGeo(w, h, { lx, ly, sx, sy, sr }) {
  const n = w * h, D = Math.hypot(w, h);
  const out = GEO.map(() => new Uint8Array(n));
  // 上の角：光と反対側の上の角から、斜めの直線グラデーション
  const ccx = lx < 0.5 ? w : 0, ccy = 0;
  let dx = w / 2 - ccx, dy = h / 2 - ccy;
  const dl = Math.hypot(dx, dy); dx /= dl; dy /= dl;
  const ls2 = 2 * (0.2 * D) ** 2, ss2 = 2 * (sr * D) ** 2;
  const sxp = sx * w, syp = sy * h, lxp = lx * w, lyp = ly * h;
  for (let y = 0; y < h; y++) {
    const bottom = smooth(0.5, 0.96, y / h);
    for (let x = 0; x < w; x++) {
      const i = y * w + x;
      const u = ((x - ccx) * dx + (y - ccy) * dy) / D; // 角からの距離（対角線の向き）
      out[0][i] = bottom * 255;
      out[1][i] = (1 - smooth(0.05, 0.42, u)) * 255;
      out[2][i] = Math.exp(-((x - lxp) ** 2 + (y - lyp) ** 2) / ls2) * 255;
      out[3][i] = Math.exp(-((x - sxp) ** 2 + (y - syp) ** 2) / ss2) * 255;
    }
  }
  return { masks: out, pts: [[0.5, 0.88], [lx < 0.5 ? 0.82 : 0.18, 0.1], [lx, ly], [sx, sy]] };
}

// ===== 仕上げ：src（元の写真）を W×H の大きさで、style の型で仕上げる。s は強さ（1 = 100%）=====
export function render(src, A, style, s, W, H) {
  const out = makeCanvas(W, H), g = out.getContext("2d", { willReadFrequently: true });
  g.drawImage(src, 0, 0, W, H);
  const img = g.getImageData(0, 0, W, H), d = img.data;
  const Gl = style.global || {};

  // 写真全体の調整
  const gv = toVec(Gl).map(v => v * s);
  // 真ん中の明るさを型の目標へ。暗くするほうは控えめに（白い背景の写真まで灰色にしないため）
  const rawEv = Math.log2(toLin(Gl.mid ?? 0.45) / Math.max(toLin(A.p50), 1e-3));
  // 白い背景の写真（真ん中の明るさが 0.7 より上）は、一番明るい所が 0.9 より暗くならない範囲で
  const floorEv = A.p50 > 0.7 ? Math.min(0, Math.log2(toLin(0.9) / Math.max(toLin(A.p995), 1e-3))) : -9;
  // 劇的な型（シネマなど）は、写真全体をしっかり暗くしてよい（maxDark・autoDark）
  const autoEv = rawEv > 0 ? Math.min(1.5, rawEv * 0.75) : Math.max(Gl.maxDark ?? -0.8, floorEv, rawEv * (Gl.autoDark ?? 0.5));
  gv[EV] += autoEv * s;
  const s1 = Math.min(1, s);
  const bp = clamp(A.p005 - 0.01, 0, 0.12) * s1 * 0.8, wp = 1 - clamp(0.985 - A.p995, 0, 0.15) * s1 * 0.8; // 黒と白の位置をそろえる
  const LUT = new Float32Array(256);
  for (let v = 0; v < 256; v++) LUT[v] = toLin(clamp((v / 255 - bp) / (wp - bp), 0, 1));

  // 部分ごとの上乗せ
  const act = [];
  REGIONS.forEach((reg, j) => {
    const m = A.masks[j], o = style.regions?.[reg.id];
    if (m && o) act.push({ m, v: toVec(o).map(x => x * s) });
  });
  GEO.forEach((gm, j) => {
    const o = style.geo?.[gm.id];
    if (o) act.push({ m: A.geo.masks[j], v: toVec(o).map(x => x * s) });
  });
  const mono = Gl.mono, ms = s1, split = Gl.split;
  const fade = (Gl.fade || 0) * s, grain = (Gl.grain || 0) * s, vig = (Gl.vignette || 0) * s;
  const glowEv = (Gl.glow || 0) * A.glow.str * s * 0.6, glowWarm = (Gl.glowWarm || 0) * s * 0.5;

  // 光（明るい所を中心にふわっと明るく）と周辺減光の形。行と列に分けて先に計算しておく
  const D = Math.hypot(W, H), sig2 = 2 * (0.3 * D) ** 2, cxg = A.glow.x * W, cyg = A.glow.y * H;
  const colG = new Float32Array(W), rowG = new Float32Array(H), colV = new Float32Array(W), rowV = new Float32Array(H);
  for (let x = 0; x < W; x++) { colG[x] = Math.exp(-((x - cxg) ** 2) / sig2); colV[x] = ((x - W / 2) / (D / 2)) ** 2; }
  for (let y = 0; y < H; y++) { rowG[y] = Math.exp(-((y - cyg) ** 2) / sig2); rowV[y] = ((y - H / 2) / (D / 2)) ** 2; }

  // 地図の読み方。地図（A.w×A.h）と仕上げる大きさ（W×H）が違うときは、なめらかに引き伸ばして読む
  const aw = A.w;
  const X0 = new Int32Array(W), X1 = new Int32Array(W), TX = new Float32Array(W);
  const Y0 = new Int32Array(H), Y1 = new Int32Array(H), TY = new Float32Array(H);
  for (let x = 0; x < W; x++) { const f = ((x + 0.5) * A.w) / W - 0.5, x0 = clamp(Math.floor(f), 0, A.w - 1); X0[x] = x0 * NP; X1[x] = Math.min(A.w - 1, x0 + 1) * NP; TX[x] = clamp(f - x0, 0, 1); }
  for (let y = 0; y < H; y++) { const f = ((y + 0.5) * A.h) / H - 0.5, y0 = clamp(Math.floor(f), 0, A.h - 1); Y0[y] = y0; Y1[y] = Math.min(A.h - 1, y0 + 1); TY[y] = clamp(f - y0, 0, 1); }

  // 地図の1行ぶんの「調整の数字」＝ 全体 ＋ Σ（範囲らしさ × 範囲の調整）。明瞭度用のぼかしも最後に入れておく
  // （1画素ずつ計算すると遅いので、地図の行ごとにまとめて計算して、使い回す）
  // 行の後ろに：明瞭度用のぼかし・光の筋・遠さ の3つも入れておく
  const RW = aw * NP + aw * 3;
  const cache = new Map();
  const mapRow = my => {
    let o = cache.get(my);
    if (o) return o;
    o = new Float32Array(RW);
    for (let c = 0; c < aw; c++) for (let q = 0; q < NP; q++) o[c * NP + q] = gv[q];
    for (const { m, v } of act) {
      const base = my * aw;
      for (let c = 0; c < aw; c++) {
        const wt = m[base + c] / 255;
        if (wt > 0.004) for (let q = 0; q < NP; q++) o[c * NP + q] += wt * v[q];
      }
    }
    for (let c = 0; c < aw; c++) {
      const i = my * aw + c;
      o[aw * NP + c] = A.Lb[i]; o[aw * NP + aw + c] = A.rays[i]; o[aw * NP + aw * 2 + c] = A.far[i];
    }
    if (cache.size > 4) cache.delete(cache.keys().next().value);
    cache.set(my, o);
    return o;
  };
  const row = new Float32Array(RW);

  let seed = 1234567; // 粒子用の乱数（毎回同じ粒になる）
  const rnd = () => { seed ^= seed << 13; seed ^= seed >>> 17; seed ^= seed << 5; return (seed >>> 0) / 4294967296; };
  const p = new Float32Array(NP), LN2 = Math.LN2, lbOff = aw * NP, rayOff = lbOff + aw, farOff = lbOff + aw * 2;
  // 空気感（遠くほどかすむ）と光の筋（補完：写っていない光を足す）
  const haze = (Gl.haze || 0) * s, hz = Gl.hazeColor || [0.62, 0.66, 0.68];
  const rayAmt = (Gl.rays || 0) * s * A.glow.str, rc = Gl.rayColor || [1, 0.85, 0.6];

  for (let y = 0; y < H; y++) {
    const ra = mapRow(Y0[y]), rb = mapRow(Y1[y]), ty = TY[y];
    for (let c = 0; c < RW; c++) row[c] = ra[c] + (rb[c] - ra[c]) * ty;
    for (let x = 0; x < W; x++) {
      const k = (y * W + x) * 4, c0 = X0[x], c1 = X1[x], tx = TX[x];
      for (let q = 0; q < NP; q++) p[q] = row[c0 + q] + (row[c1 + q] - row[c0 + q]) * tx;
      const a0 = c0 / NP, a1 = c1 / NP;
      const lb0 = row[lbOff + a0], lb1 = row[lbOff + a1];
      const rayV = row[rayOff + a0] + (row[rayOff + a1] - row[rayOff + a0]) * tx;
      const farV = row[farOff + a0] + (row[farOff + a1] - row[farOff + a0]) * tx;

      const R = d[k], Gc = d[k + 1], B = d[k + 2];
      const y0 = (0.299 * R + 0.587 * Gc + 0.114 * B) / 255;
      const det = y0 - (lb0 + (lb1 - lb0) * tx); // 細かい凹凸

      // 1) 露出と色温度（光の強さでかける）
      const glow = colG[x] * rowG[y];
      const vg = smooth(0.35, 1.0, Math.sqrt(colV[x] + rowV[y]));
      const ev = p[EV] + glowEv * glow - vig * 1.3 * vg;
      const temp = p[TEMP] + glowWarm * glow;
      const m = Math.exp(ev * LN2);
      let r = enc(LUT[R] * m * (1 + 0.2 * temp)), gg = enc(LUT[Gc] * m * (1 - 0.08 * p[TINT])), b = enc(LUT[B] * m * (1 - 0.2 * temp));

      // 2) モノクロ（赤・緑・青の混ぜ方で、空の暗さなどが決まる）
      if (mono) { const v = mono[0] * r + mono[1] * gg + mono[2] * b; r += (v - r) * ms; gg += (v - gg) * ms; b += (v - b) * ms; }

      // 3) 明るさの調整（色は変えずに明るさだけ）
      const L = 0.299 * r + 0.587 * gg + 0.114 * b;
      let t = L;
      const hi = clamp(p[HI], -1, 1), sh = clamp(p[SH], -0.8, 0.8), deh = clamp(p[DEH], -1, 1);
      // ハイライトは明るさ0.85あたりに一番効かせ、真っ白（白い背景など）にはあまり効かせない
      if (t > 0.5) { const u = (t - 0.5) * 2; t += hi * 0.22 * (u < 0.7 ? u / 0.7 : 1 - ((u - 0.7) / 0.3) * 0.75); }
      else { const u = t * 2; t += sh * 0.15 * 4 * u * (1 - u); }
      // 明瞭度。差を大きくしすぎると人のまわりに白いふちが出るので、上限をつける
      t += p[CLA] * 0.9 * clamp(det, -0.06, 0.06) * 4 * clamp(t, 0, 1) * (1 - clamp(t, 0, 1));
      t = clamp(t, 0, 1);
      const con = clamp(p[CON] + deh * 0.3, -0.6, 1);
      t += con * (t * t * (3 - 2 * t) - t);
      if (deh > 0) t = (t - deh * 0.05) / (1 - deh * 0.05);
      else if (deh < 0) t += -deh * 0.22 * (1 - t) * (0.3 + t); // かすみを足す：暗い所を少し持ち上げて、光がふわっと広がって見える
      t = clamp(t, 0, 1);
      if (L > 1e-3) { const f = Math.min(4, t / L); r *= f; gg *= f; b *= f; } else { r = gg = b = t; }

      // 4) 色：緑の色み（＋で金色・アンバー寄り、−で青緑寄り）・青の深さ（−で青空を濃紺に）と彩度
      const gr = clamp(p[GRN], -1.2, 1.2);
      if (gr) {
        const gw = gg - Math.max(r, b);
        if (gw > 0) {
          const q = Math.min(1, gw * 5) * gr;
          if (q > 0) { r += q * (gg - r) * 0.95; gg -= q * gg * 0.16; b -= q * b * 0.35; } // 緑 → 金色
          else { b += -q * (gg - b) * 0.75; r -= -q * r * 0.25; } // 緑 → 青緑
        }
      }
      const bl = clamp(p[BLU], -1, 1);
      if (bl) {
        const bw = Math.min(1, Math.max(0, (b - Math.max(r, gg)) * 5));
        if (bw > 0) { const f = 1 + bl * 0.55 * bw; r *= f * (1 + bl * 0.15 * bw); gg *= f; b *= f; } // −で暗く深い紺に
      }
      const sat = p[SAT] + deh * 0.25;
      if (sat) {
        const Lc = 0.299 * r + 0.587 * gg + 0.114 * b, cs = Math.max(r, gg, b) - Math.min(r, gg, b);
        const e = sat > 0 ? sat * (1 - clamp(cs, 0, 1)) : sat; // 足すときは、くすんだ色ほど多めに（やりすぎ防止）
        r = Lc + (r - Lc) * (1 + e); gg = Lc + (gg - Lc) * (1 + e); b = Lc + (b - Lc) * (1 + e);
      }

      // 5) 暗い所と明るい所に別々の色をのせる（スプリットトーン）
      if (split) {
        const ws = (1 - t) * (1 - t) * s, wh = t * t * s;
        r += split.sh[0] * ws + split.hi[0] * wh; gg += split.sh[1] * ws + split.hi[1] * wh; b += split.sh[2] * ws + split.hi[2] * wh;
      }
      // 5.5) 空気感：遠い所ほどうっすらかすませる（一眼の望遠・映画のような奥行き）
      if (haze && farV > 0) { const f = haze * farV * farV; r += (hz[0] - r) * f; gg += (hz[1] - gg) * f; b += (hz[2] - b) * f; }
      // 5.6) 光の筋：光の色を「スクリーン」で重ねる（明るくなるだけで黒くはならない）
      if (rayAmt && rayV > 0.02) { const q = Math.min(1, rayAmt * rayV); r = 1 - (1 - r) * (1 - q * rc[0]); gg = 1 - (1 - gg) * (1 - q * rc[1]); b = 1 - (1 - b) * (1 - q * rc[2]); }
      // 6) フェード（黒を少し浮かせる）と粒子
      if (fade) { r = fade + r * (1 - fade * 1.5); gg = fade + gg * (1 - fade * 1.5); b = fade + b * (1 - fade * 1.5); }
      if (grain) { const nz = (rnd() + rnd() - 1) * grain * (0.4 + 2.4 * t * (1 - t)); r += nz; gg += nz; b += nz; }

      d[k] = r * 255 + 0.5; d[k + 1] = gg * 255 + 0.5; d[k + 2] = b * 255 + 0.5; // 0〜255 からはみ出た分は自動で切られる
    }
  }
  g.putImageData(img, 0, 0);
  return out;
}

// 範囲ごとに「何をしたか」の言葉（例：−露出 ＋明瞭度）
export function regionItems(o = {}) {
  return KEYS.filter(k => Math.abs(o[k] || 0) >= 0.1).map(k => `${o[k] > 0 ? "＋" : "−"}${PARAM_NAMES[k]}`);
}

// この写真で使ったマスクの一覧。geo＝構図のマスク（下・上の角・光・主役）、region＝AI が見分けた物の範囲
function layers(A, style) {
  const out = [];
  GEO.forEach((gm, j) => {
    const items = regionItems(style.geo?.[gm.id]);
    if (items.length) out.push({ kind: "geo", name: gm.name, color: gm.color, mask: A.geo.masks[j], items, pt: A.geo.pts[j] });
  });
  REGIONS.forEach((reg, j) => {
    const inf = A.info[j], items = regionItems(style.regions?.[reg.id]);
    if (A.masks[j] && items.length && inf.area >= 0.02) out.push({ kind: "region", name: reg.name, color: reg.color, mask: A.masks[j], items, pt: inf.lx === undefined ? null : [inf.lx, inf.ly], pct: Math.round(inf.area * 100) });
  });
  return out;
}

// AI がやったことの一覧
export function describe(A, style) {
  return layers(A, style).map(l => ({ name: l.name, color: l.color, pct: l.pct, items: l.items, kind: l.kind }));
}

// 「範囲を見る」画面：どこをどう触ったかを、リールのような斜線と文字で写真の上に描く
export function overlay(base, A, style) {
  const W = base.width, H = base.height, n = W * H;
  const out = makeCanvas(W, H), g = out.getContext("2d", { willReadFrequently: true });
  g.drawImage(base, 0, 0);
  const img = g.getImageData(0, 0, W, H), d = img.data;
  const sp = Math.max(5, Math.round(Math.hypot(W, H) / 110)); // 斜線の太さ
  const L = layers(A, style), geo = L.filter(l => l.kind === "geo"), reg = L.filter(l => l.kind === "region");
  for (let i = 0; i < n; i++) {
    const x = i % W, y = (i / W) | 0, k = i * 4;
    let r = d[k] * 0.55, gg = d[k + 1] * 0.55, b = d[k + 2] * 0.55;
    // 物の範囲はうっすら色をつける
    let best = null, bw = 0;
    for (const l of reg) if (l.mask[i] > bw) { bw = l.mask[i]; best = l; }
    if (best && bw > 90) { const c = best.color, a = 0.22 * (bw / 255); r += (c[0] - r) * a; gg += (c[1] - gg) * a; b += (c[2] - b) * a; }
    // 構図のマスクは斜線（リールと同じ見せ方）
    best = null; bw = 0;
    for (const l of geo) if (l.mask[i] > bw) { bw = l.mask[i]; best = l; }
    if (best && bw > 115 && (((x + y) / sp) | 0) % 3 === 0) { const c = best.color, a = 0.85 * smooth(115, 200, bw); r += (c[0] - r) * a; gg += (c[1] - gg) * a; b += (c[2] - b) * a; }
    d[k] = r; d[k + 1] = gg; d[k + 2] = b;
  }
  g.putImageData(img, 0, 0);

  // 名前と、やったこと（構図のマスクを先に置き、物の範囲は広いものだけ）
  const fs = Math.max(12, Math.round(Math.min(W, H) / 24));
  g.textAlign = "center";
  g.textBaseline = "middle";
  g.lineJoin = "round";
  const boxes = []; // もう書いた文字の場所（重ならないようにずらすため）
  const hit = (x, y, w, h) => boxes.some(b => Math.abs(b.x - x) * 2 < b.w + w && Math.abs(b.y - y) * 2 < b.h + h + fs * 0.8);
  const labels = [...geo, ...reg.filter(l => l.pct >= 8 && l.pt).sort((a, b) => b.pct - a.pct)];
  for (const l of labels) {
    const lines = [l.name, ...l.items];
    const lh = fs * 1.22, bh = lh * lines.length;
    g.font = `900 ${fs}px "Hiragino Sans","Yu Gothic UI","Meiryo",sans-serif`;
    const bw = Math.max(...lines.map(s => g.measureText(s).width)) + fs * 0.6;
    const cx = clamp(l.pt[0] * W, bw / 2 + 6, W - bw / 2 - 6);
    let cy = clamp(l.pt[1] * H, bh / 2 + 6, H - bh / 2 - 6), ok = !hit(cx, cy, bw, bh);
    for (let k = 1; k < 40 && !ok; k++) {
      const dy = Math.ceil(k / 2) * lh * (k % 2 ? 1 : -1); // 下・上・もっと下… と順に試す
      const ny = clamp(l.pt[1] * H + dy, bh / 2 + 6, H - bh / 2 - 6);
      if (!hit(cx, ny, bw, bh)) { cy = ny; ok = true; }
    }
    if (!ok && l.kind === "region") continue; // 置く場所がなければ物の範囲の文字は省く
    boxes.push({ x: cx, y: cy, w: bw, h: bh });
    lines.forEach((s, li) => {
      const yy = cy - bh / 2 + lh * (li + 0.5);
      g.font = `${li ? 700 : 900} ${li ? Math.round(fs * 0.82) : fs}px "Hiragino Sans","Yu Gothic UI","Meiryo",sans-serif`;
      g.lineWidth = Math.max(3, fs / 4);
      g.strokeStyle = "rgba(0,0,0,.85)";
      g.strokeText(s, cx, yy);
      g.fillStyle = li ? "#fff" : `rgb(${l.color})`;
      g.fillText(s, cx, yy);
    });
  }
  return out;
}
