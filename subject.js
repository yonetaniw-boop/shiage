// subject.js — 「主役（目立たせたい所）」を決めて、背景ボケの量の地図を作る
//
// 一眼レフで撮る人がピントを合わせる所 ＝ 主役、と考える。決め方：
//   1) AI が見分けた「物」（人・動物・バッグ・服・料理・花・車…）を、つながった塊ごとに候補にする
//      空・壁・地面・水・山のような「背景になる物」は候補にしない
//   2) 奥行き AI で「まわりより手前に浮いている塊」も候補にする（AI が名前を知らない物用）
//   3) 候補に点数をつける：大きく写っている × 真ん中寄り × 手前にある × 背景から浮いている（人は少し優先）
//      小さく写った通行人・遠くの車・端で切れている物は点数が低い
//   4) 一番点数の高い塊が主役。同じくらいの距離にいる同じ種類（並んだ人など）も主役に入れる
//   5) どれも点数が低い（風景など）なら主役なし＝ボカさない（一眼でも風景は手前から奥までくっきり撮る）
//   6) 外れたときは、ユーザーが写真をタップした所を主役にする（tapSubject）
// ボケの量は「主役との近さの差」で決める（本物のレンズと同じ）。主役の形の中はボカさない
import { clamp, smooth, box, resize, guided } from "./util.js";

// 主役になりうる物（AI が知っている名前）と、その優先度
const KINDS = [
  { id: "person", w: 1.15, labels: ["person"] },
  { id: "animal", w: 0.95, labels: ["animal"] },
  { id: "thing", w: 0.85, labels: ["bag", "apparel", "bottle", "vase", "flower", "food", "plate", "glass", "box", "basket", "plaything", "ball", "pot", "sculpture", "cushion", "pillow", "lamp", "clock", "book", "computer", "television receiver", "monitor", "crt screen", "tray", "towel", "chair", "armchair", "swivel chair", "stool", "ottoman", "fan", "barrel", "sconce", "chandelier", "case", "bench", "signboard", "poster", "painting"] },
  { id: "vehicle", w: 0.7, labels: ["car", "truck", "bus", "van", "boat", "ship", "airplane", "bicycle", "minibike"] },
];
// 背景になる物（奥行きだけで候補を探すときも、ここは主役にしない）
const STUFF = ["sky", "wall", "floor", "ceiling", "road", "sidewalk", "earth", "grass", "sand", "field", "path", "land", "rug", "water", "sea", "river", "lake", "mountain", "hill", "building", "house", "skyscraper", "dirt track", "runway", "windowpane", "curtain", "fence", "railing", "tree", "palm", "stairs", "stairway", "step", "swimming pool", "waterfall", "bridge", "tower"];
// 画面に出す名前
const JA = { person: "人", animal: "動物", bag: "バッグ", apparel: "服", bottle: "ボトル", vase: "花びん", flower: "花", food: "料理", plate: "お皿", glass: "グラス", box: "箱", basket: "かご", plaything: "おもちゃ", ball: "ボール", pot: "鉢", sculpture: "像", cushion: "クッション", pillow: "まくら", lamp: "ライト", clock: "時計", book: "本", computer: "パソコン", chair: "いす", armchair: "いす", car: "車", truck: "トラック", bus: "バス", van: "車", boat: "船", ship: "船", airplane: "飛行機", bicycle: "自転車", minibike: "バイク", signboard: "看板", poster: "ポスター", painting: "絵", bench: "ベンチ", chandelier: "ライト", sconce: "ライト" };

const GRID = 160; // 主役探しは小さい地図（長い辺 160 マス）で行う

// analyze から呼ぶ。ctx = { w, h, Y, mI, vI, dep(なくてもよい), seg }
export function findSubject(ctx) {
  const S = prepare(ctx);
  const best = pickBest(S);
  return build(ctx, S, best);
}

// タップした所（fx,fy＝0〜1）を主役にする。主役を作り直せなければ null
export function tapSubject(ctx, S, fx, fy) {
  const { gw, gh, comp, comps, dg, stuffSky } = S;
  const gx = clamp(Math.floor(fx * gw), 0, gw - 1), gy = clamp(Math.floor(fy * gh), 0, gh - 1);
  // タップの近く（半径2マス）に「物」の塊があれば、それを主役に
  let hit = -1, hd = 99;
  for (let dy = -2; dy <= 2; dy++) for (let dx = -2; dx <= 2; dx++) {
    const x = gx + dx, y = gy + dy;
    if (x < 0 || y < 0 || x >= gw || y >= gh) continue;
    const c = comp[y * gw + x], dd = dx * dx + dy * dy;
    if (c >= 0 && dd < hd) { hd = dd; hit = c; }
  }
  if (hit >= 0) return build(ctx, S, { list: [comps[hit]], label: comps[hit].label, tapped: true });
  if (!dg) return null;
  // 物の塊がなければ、タップした所と「同じくらいの距離」でつながっている所を主役に（壁の絵・遠くの建物なども選べる）
  const vals = [];
  for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
    const x = clamp(gx + dx, 0, gw - 1), y = clamp(gy + dy, 0, gh - 1);
    vals.push(dg[y * gw + x]);
  }
  vals.sort((a, b) => a - b);
  const d0 = vals[4], tol = 0.03 + d0 * 0.08, N = gw * gh, seen = new Uint8Array(N), cells = [];
  const q = [gy * gw + gx]; seen[q[0]] = 1;
  while (q.length && cells.length < N * 0.6) {
    const i = q.pop(); cells.push(i);
    const x = i % gw, y = (i / gw) | 0;
    for (const [nx, ny] of [[x + 1, y], [x - 1, y], [x, y + 1], [x, y - 1]]) {
      if (nx < 0 || ny < 0 || nx >= gw || ny >= gh) continue;
      const j = ny * gw + nx;
      if (seen[j] || stuffSky[j] || Math.abs(dg[j] - d0) > tol) continue;
      seen[j] = 1; q.push(j);
    }
  }
  return build(ctx, S, { list: [stats(S, cells, "tap", -1)], label: "タップした所", tapped: true, focus: d0 });
}

// ---- 小さい地図を作り、候補の塊を探す ----
function prepare({ w, h, dep, seg }) {
  const s = GRID / Math.max(w, h), gw = Math.max(8, Math.round(w * s)), gh = Math.max(8, Math.round(h * s)), N = gw * gh;
  const dg = dep ? resize(dep, w, h, gw, gh) : null;
  // AI の物の番号 → 候補の種類（-1＝候補でない）と、背景の物かどうか
  const kindOf = new Int8Array(seg.names.length).fill(-1), isStuff = new Uint8Array(seg.names.length), isSky = new Uint8Array(seg.names.length);
  seg.names.forEach((nm, k) => {
    KINDS.forEach((K, j) => { if (K.labels.includes(nm)) kindOf[k] = j; });
    if (STUFF.includes(nm)) isStuff[k] = 1;
    if (nm === "sky") isSky[k] = 1;
  });
  const lab = new Uint8Array(N), kind = new Int8Array(N), stuff = new Uint8Array(N), stuffSky = new Uint8Array(N);
  for (let y = 0; y < gh; y++) for (let x = 0; x < gw; x++) {
    const sx = Math.min(seg.w - 1, Math.floor(((x + 0.5) / gw) * seg.w)), sy = Math.min(seg.h - 1, Math.floor(((y + 0.5) / gh) * seg.h));
    const k = seg.cls[sy * seg.w + sx], i = y * gw + x;
    lab[i] = k; kind[i] = kindOf[k]; stuff[i] = isStuff[k]; stuffSky[i] = isSky[k];
  }
  // 奥行きの並び（「この深さより遠い所が何割あるか」を調べる用）
  const sortedD = dg ? Float32Array.from(dg).sort() : null;
  const dMed = sortedD ? sortedD[N >> 1] : 0;

  const S = { gw, gh, N, dg, sortedD, lab, kind, stuffSky, names: seg.names, comp: new Int32Array(N).fill(-1), comps: [] };
  // 1) AI が見分けた物の塊（同じ種類どうしでつながっている所）
  label(S, i => kind[i] >= 0, (i, j) => kind[i] === kind[j], "seg");
  // 2) 奥行きで「手前に浮いている」塊（名前のない物用）。背景の物・すでに候補の所は除く
  if (dg) {
    const thr = Math.max(dMed + 0.2, 0.3);
    label(S, i => S.comp[i] < 0 && !stuff[i] && dg[i] > thr, () => true, "depth");
  }
  return S;
}

// 条件 ok を満たすマスを、same でつながる塊に分けて S.comps に足す
function label(S, ok, same, src) {
  const { gw, gh, N, comp } = S, seen = new Uint8Array(N);
  for (let i0 = 0; i0 < N; i0++) {
    if (seen[i0] || comp[i0] >= 0 || !ok(i0)) continue;
    const cells = [], q = [i0]; seen[i0] = 1;
    while (q.length) {
      const i = q.pop(); cells.push(i);
      const x = i % gw, y = (i / gw) | 0;
      for (const [nx, ny] of [[x + 1, y], [x - 1, y], [x, y + 1], [x, y - 1]]) {
        if (nx < 0 || ny < 0 || nx >= gw || ny >= gh) continue;
        const j = ny * gw + nx;
        if (seen[j] || comp[j] >= 0 || !ok(j) || !same(i, j)) continue;
        seen[j] = 1; q.push(j);
      }
    }
    if (cells.length < N * 0.0015) continue; // 小さすぎる塊は捨てる
    const id = S.comps.length;
    for (const i of cells) comp[i] = id;
    S.comps.push(stats(S, cells, src, src === "seg" ? S.kind[cells[0]] : -1));
  }
}

// 塊の大きさ・場所・距離・浮き方を調べて、主役らしさの点数をつける
function stats(S, cells, src, kindId) {
  const { gw, gh, N, dg, sortedD, lab, names } = S;
  let cx = 0, cy = 0, x0 = gw, y0 = gh, x1 = 0, y1 = 0;
  const count = new Map();
  for (const i of cells) {
    const x = i % gw, y = (i / gw) | 0;
    cx += x; cy += y;
    if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y;
    count.set(lab[i], (count.get(lab[i]) || 0) + 1);
  }
  cx = (cx / cells.length + 0.5) / gw; cy = (cy / cells.length + 0.5) / gh;
  const a = cells.length / N;
  let top = 0, topN = 0;
  for (const [k, c] of count) if (c > topN) { topN = c; top = k; }
  const label = src === "depth" ? "手前の物" : JA[names[top]] || "物";

  let dm = 0.5, near = 0.5, sep = 0.15;
  if (dg) {
    const ds = cells.map(i => dg[i]).sort((p, q) => p - q);
    dm = ds[ds.length >> 1];
    // まわり（塊を少し広げた四角の中で、塊でない所）の距離
    const mx = Math.max(3, Math.round((x1 - x0) * 0.5)), my = Math.max(3, Math.round((y1 - y0) * 0.5)), inC = new Set(cells), ring = [];
    for (let y = Math.max(0, y0 - my); y <= Math.min(gh - 1, y1 + my); y += 1) for (let x = Math.max(0, x0 - mx); x <= Math.min(gw - 1, x1 + mx); x += 1) {
      const i = y * gw + x;
      if (!inC.has(i)) ring.push(dg[i]);
    }
    ring.sort((p, q) => p - q);
    const dr = ring.length ? ring[ring.length >> 1] : dm;
    sep = dm - dr;
    // dm より遠い所が写真の何割か（多いほど「手前にある」）
    let lo = 0, hi = N;
    while (lo < hi) { const m = (lo + hi) >> 1; if (sortedD[m] < dm) lo = m + 1; else hi = m; }
    near = lo / N;
  }
  const size = smooth(0.0015, 0.03, a) * (1 - 0.6 * smooth(0.4, 0.85, a));
  const cen = 1 - clamp(Math.hypot(cx - 0.5, (cy - 0.5) * 0.9) / 0.65, 0, 1);
  const depthS = dg ? (0.35 + 0.65 * near) * (0.6 + 0.8 * clamp(sep * 3, 0, 1)) : 0.8;
  const kw = kindId >= 0 ? KINDS[kindId].w : 0.6;
  // 写真の端で切れている塊は主役になりにくく（通りすがりの人・端に停めた自転車など）。人以外は大きめでも
  const edge = x0 === 0 || x1 === gw - 1 || (y1 === gh - 1 && kindId !== 0);
  const cut = edge && a < (kindId === 0 ? 0.05 : 0.15) ? 0.6 : 1;
  const score = kw * size * (0.45 + 0.55 * cen) * depthS * cut;
  return { cells, a, cx, cy, dm, sep, near, score, kindId, label, src };
}

function pickBest(S) {
  const sorted = [...S.comps].sort((p, q) => q.score - p.score), best = sorted[0];
  if (!best || best.score < 0.08) return null; // 主役なし（風景など）
  // 同じ種類で、同じくらいの距離にいて、そこそこ目立つ塊も主役に入れる（並んだ人など）
  const list = [best];
  for (const c of sorted.slice(1)) {
    if (c.kindId === best.kindId && c.kindId >= 0 && Math.abs(c.dm - best.dm) < 0.07 && c.score > best.score * 0.35) list.push(c);
  }
  return { list, label: best.label };
}

// 小さい地図の 1 の所を r マス太らせる
function dilate(m, w, h, r) {
  const out = new Float32Array(w * h);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    if (!m[y * w + x]) continue;
    for (let dy = -r; dy <= r; dy++) for (let dx = -r; dx <= r; dx++) {
      const xx = x + dx, yy = y + dy;
      if (xx >= 0 && yy >= 0 && xx < w && yy < h && dx * dx + dy * dy <= r * r + 1) out[yy * w + xx] = 1;
    }
  }
  return out;
}
// 明るさのばらつき（ガイデッドフィルター用）
function varOf(Y, w, h, r) {
  const n = w * h, YY = new Float32Array(n);
  for (let i = 0; i < n; i++) YY[i] = Y[i] * Y[i];
  const m = box(Y, w, h, r), v = box(YY, w, h, r);
  for (let i = 0; i < n; i++) v[i] -= m[i] * m[i];
  return v;
}

// 主役の形（写真の大きさ）と、ボケの量の地図を作る
function build({ w, h, Y, mI, vI, dep }, S, pick) {
  const n = w * h, coc = new Float32Array(n);
  if (!pick) return { S, mask: null, coc, focus: null, label: null, x: null, y: null, r: null };
  const { gw, gh } = S, gm = new Float32Array(gw * gh);
  let ax = 0, ay = 0, at = 0;
  for (const c of pick.list) { for (const i of c.cells) gm[i] = 1; ax += c.cx * c.a; ay += c.cy * c.a; at += c.a; }
  // ピントが合う距離の「幅」：主役のいちばん奥〜いちばん手前（立っている人は足が近く頭が遠い。全身にピントを合わせる）
  let focus = pick.focus, fLo = focus, fHi = focus;
  if (S.dg) {
    const ds = []; for (const c of pick.list) for (const i of c.cells) ds.push(S.dg[i]);
    ds.sort((p, q) => p - q);
    if (focus == null) {
      focus = ds[ds.length >> 1];
      fLo = ds[Math.floor(ds.length * 0.08)]; fHi = ds[Math.floor(ds.length * 0.95)];
    } else { fLo = focus - 0.03; fHi = focus + 0.03; }
  }
  // 粗い形を写真の輪郭に合わせる → 「主役のいちばん奥より、さらに明らかに奥」の所（腕の間から見える背景など）だけ主役から外す
  // AI の形は粗い（髪の毛先などが抜ける）→ 少し太らせてから、写真の明るさの境目で削る（2回の平均で安定させる）
  const D = Math.hypot(w, h), big = dilate(gm, gw, gh, 2);
  const up = resize(gm, gw, gh, w, h), upBig = resize(big, gw, gh, w, h);
  const rr = Math.max(2, Math.round(D * 0.006));
  const M1 = guided(Y, box(up, w, h, 1), w, h, rr, 0.0015, mI, vI), M2 = guided(Y, upBig, w, h, rr * 2, 0.001, box(Y, w, h, rr * 2), varOf(Y, w, h, rr * 2));
  // 奥行き AI は髪の毛先のような細い所を「後ろの壁と同じ距離」とまちがえやすい
  // → AI が「主役の物」と言った所（M1）は、よほど奥でない限り主役のまま。太らせて足した所（M2）だけ、奥なら外す
  const M = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    let core = smooth(0.3, 0.7, M1[i]), ext = smooth(0.3, 0.7, M2[i] * Math.min(1, upBig[i] * 1.5));
    if (dep && focus != null) {
      const gap = fLo - dep[i];
      core *= smooth(0.45, 0.3, gap);
      ext *= smooth(0.1 + fLo * 0.25, 0.04 + fLo * 0.1, gap);
    }
    M[i] = Math.max(core, ext);
  }
  // ボケの強さ（本物のカメラと同じ考え）
  //   主役が大きく写っているほど（近くで撮るほど）背景は大きくボケる。小さく写った人（街の写真など）は少しだけ
  //   主役が背景から浮いていない（壁に彫られた像など）なら、ほとんどボケない
  let sep = 0;
  for (const c of pick.list) sep = Math.max(sep, c.sep);
  let power = (0.5 + 0.5 * smooth(0.04, 0.3, at)) * (0.45 + 0.55 * smooth(0.03, 0.25, sep));
  if (pick.tapped) power = Math.max(power, 0.5); // 自分で選んだときは、ちゃんとボカす
  // ボケの量：ピントの幅より奥はしっかり、手前は少しだけ。主役の形の中はボカさない
  for (let i = 0; i < n; i++) {
    if (!dep || focus == null) { coc[i] = (1 - M[i]) * 0.6 * power; continue; }
    const dd = dep[i];
    const back = smooth(0.02 + fLo * 0.03, 0.12 + fLo * 0.3, fLo - dd), front = smooth(0.2, 0.6, dd - fHi) * 0.5;
    coc[i] = Math.max(back, front) * (1 - 0.97 * M[i]) * power;
  }
  const r = clamp(Math.sqrt(at) * 0.75, 0.08, 0.3);
  return { S, mask: M, coc, focus, label: pick.label, tapped: !!pick.tapped, x: ax / at, y: ay / at, r };
}
