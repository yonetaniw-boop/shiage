// util.js — いくつかのファイルで使う、計算の小道具
export const clamp = (n, a, b) => (n < a ? a : n > b ? b : n);
// a→b のあいだで 0→1 になめらかに変わる（a > b なら逆向き）
export const smooth = (a, b, x) => { const t = clamp((x - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };
export const makeCanvas = (w, h) => { const c = document.createElement("canvas"); c.width = w; c.height = h; return c; };

// ぼかし（まわり r マスの平均）。縦横に分けて計算すると速い
export function box(src, w, h, r) {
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

// 地図の大きさを変える（なめらかに引き伸ばす・縮める）
export function resize(src, sw, sh, w, h) {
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
// I＝写真の明るさ　p＝粗い地図　mI・vI＝I のまわりの平均と分散（box で先に作っておく）
export function guided(I, p, w, h, r, eps, mI, vI) {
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
