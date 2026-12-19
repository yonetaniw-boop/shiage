// segment.js — AI が写真を「空・木・地面・水・山・建物・人」に分ける部分
// 使う AI：SegFormer（150種類の物を見分けられるように学習済み・無料）。
// ブラウザの中で動くので、写真はどこにも送らない。初回だけ AI 本体（約15MB）を読み込み、2回目からは保存分を使う。
// もう1つの AI：Depth Anything V2（写真の「奥行き」を推定する・無料・約26MB）。一眼レフのような背景ボケに使う
import { AutoModelForSemanticSegmentation, AutoModelForDepthEstimation, AutoProcessor, RawImage } from "https://cdn.jsdelivr.net/npm/@huggingface/transformers@4.3.2";

const MODEL = "Xenova/segformer-b0-finetuned-ade-512-512";
const DEPTH_MODEL = "onnx-community/depth-anything-v2-small";
const SIZE = 512; // AI に見せる大きさ

// 分ける範囲。labels は AI が知っている物の名前（英語）で、どの範囲にまとめるか
export const REGIONS = [
  { id: "sky", name: "空", color: [77, 163, 255], labels: ["sky"] },
  { id: "plant", name: "木・草", color: [60, 207, 107], labels: ["tree", "grass", "plant", "flower", "palm", "field"] },
  { id: "ground", name: "地面・道", color: [235, 160, 60], labels: ["road", "floor", "sidewalk", "earth", "path", "dirt track", "sand", "land", "runway", "stairs", "stairway", "step"] },
  { id: "water", name: "水", color: [63, 214, 214], labels: ["water", "sea", "river", "lake", "swimming pool", "waterfall", "fountain"] },
  { id: "mountain", name: "山・岩", color: [176, 128, 255], labels: ["mountain", "hill", "rock", "stone"] },
  { id: "building", name: "建物", color: [255, 106, 90], labels: ["building", "house", "skyscraper", "wall", "tower", "bridge", "hovel", "fence", "railing", "column", "ceiling", "windowpane", "door", "awning", "booth", "pier"] },
  { id: "person", name: "人・車・動物", color: [255, 216, 77], labels: ["person", "car", "truck", "bus", "van", "bicycle", "minibike", "boat", "animal", "airplane", "ship"] },
];

let model, processor, loading, dModel, dProcessor;

// AI を読み込む。onProgress(0〜1) で進み具合を知らせる
export function loadAI(onProgress) {
  if (loading) return loading;
  const files = {};
  const progress_callback = p => {
    if (p.status !== "progress" || !p.total) return;
    files[p.file] = [p.loaded, p.total];
    let a = 0, b = 0;
    for (const [l, t] of Object.values(files)) { a += l; b += t; }
    onProgress?.(a / b);
  };
  loading = Promise.all([
    AutoProcessor.from_pretrained(MODEL),
    AutoModelForSemanticSegmentation.from_pretrained(MODEL, { dtype: "fp32", device: "wasm", progress_callback }),
    // 奥行き AI は読み込めなくても仕上げはできるようにする（ボケなしになるだけ）
    Promise.all([
      AutoProcessor.from_pretrained(DEPTH_MODEL),
      AutoModelForDepthEstimation.from_pretrained(DEPTH_MODEL, { dtype: "q8", device: "wasm", progress_callback }),
    ]).catch(e => { console.warn("depth model failed", e); return [null, null]; }),
  ]).then(([p, m, [dp, dm]]) => { processor = p; model = m; dProcessor = dp; dModel = dm; });
  return loading;
}

// 写真 → 奥行きの地図（0＝遠い 〜 1＝近い）。AI が使えないときは null
export async function estimateDepth(src) {
  await loadAI();
  if (!dModel) return null;
  const s = 518 / Math.max(src.width, src.height);
  const w = Math.max(14, Math.round(src.width * s)), h = Math.max(14, Math.round(src.height * s));
  const c = document.createElement("canvas");
  c.width = w; c.height = h;
  const g = c.getContext("2d", { willReadFrequently: true });
  g.drawImage(src, 0, 0, w, h);
  const image = new RawImage(g.getImageData(0, 0, w, h).data, w, h, 4).rgb();
  const inputs = await dProcessor(image);
  const { predicted_depth } = await dModel(inputs);
  const dims = predicted_depth.dims, dh = dims[dims.length - 2], dw = dims[dims.length - 1];
  const raw = predicted_depth.data, n = dw * dh;
  // AI の答えは「近さ」（1÷距離 に比例）。一番近い所（上から2%）を 1 にした割合にする。
  // 引き伸ばさないので、壁や看板のように平らな写真は全部 1 に近く＝ボケない（本物のレンズと同じ）
  const sorted = Float32Array.from(raw).sort();
  const hi = Math.max(1e-6, sorted[Math.floor(n * 0.98)]);
  const data = new Float32Array(n);
  for (let i = 0; i < n; i++) data[i] = Math.min(1, Math.max(0, raw[i] / hi));
  return { w: dw, h: dh, data };
}

// 写真 → 範囲ごとの「らしさ」0〜1 の地図（128×128 くらいの粗い地図）
export async function segment(src) {
  await loadAI();
  const c = document.createElement("canvas");
  c.width = c.height = SIZE;
  const g = c.getContext("2d", { willReadFrequently: true });
  g.drawImage(src, 0, 0, SIZE, SIZE);
  const image = new RawImage(g.getImageData(0, 0, SIZE, SIZE).data, SIZE, SIZE, 4).rgb();
  const inputs = await processor(image);
  const { logits } = await model(inputs);
  const [, K, h, w] = logits.dims;
  const L = logits.data, n = w * h;

  // AI の150種類 → 7つの範囲 の対応表
  const id2label = model.config.id2label;
  const group = new Int8Array(K).fill(-1);
  for (let k = 0; k < K; k++) {
    const name = String(id2label[k] ?? "").trim().toLowerCase();
    REGIONS.forEach((r, j) => { if (r.labels.includes(name)) group[k] = j; });
  }

  // 1マスごとに「各物である確率」を出して、範囲ごとに足し合わせる
  // cls には「一番それらしい物の番号」を入れておく（主役を探すのに使う。names[番号] が物の名前）
  const maps = REGIONS.map(() => new Float32Array(n)), cls = new Uint8Array(n);
  for (let i = 0; i < n; i++) {
    let mx = -Infinity, best = 0;
    for (let k = 0; k < K; k++) { const v = L[k * n + i]; if (v > mx) { mx = v; best = k; } }
    cls[i] = best;
    let sum = 0;
    for (let k = 0; k < K; k++) sum += Math.exp(L[k * n + i] - mx);
    for (let k = 0; k < K; k++) {
      const j = group[k];
      if (j >= 0) maps[j][i] += Math.exp(L[k * n + i] - mx) / sum;
    }
  }
  const names = Array.from({ length: K }, (_, k) => String(id2label[k] ?? "").trim().toLowerCase());
  return { w, h, maps, cls, names };
}
