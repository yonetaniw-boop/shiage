// styles.js — 雰囲気の「型」。ここの数字を変えると仕上がりが変わる
// global：写真全体　geo：構図のマスク（下・上の角・光・主役）　regions：AI が見分けた物の範囲（空・木・地面・水・山・建物・人など）
// 数字の目安：-1〜1（ev だけは露出の段。+1 で2倍明るい）
//   ev 露出 / temp 色温度（＋で暖かく） / tint 色かぶり（＋でピンク寄り） / contrast コントラスト
//   highlights ハイライト / shadows シャドウ / clarity 明瞭度 / dehaze かすみの除去（−でかすみを足して光が広がる） / sat 彩度 / green 緑の色み（＋で黄・オリーブ、−で青緑）
// global だけの項目：
//   mid 仕上がりの「真ん中の明るさ」の目標（0〜1）。写真ごとの明るさの差はここで自動でそろえる
//   split 暗い所(sh)・明るい所(hi)にのせる色 [赤,緑,青] / fade 黒の浮き / vignette 周辺減光 / glow 光の中心を明るく / glowWarm その光の暖かさ / grain 粒子 / mono モノクロの混ぜ方 [赤,緑,青]
//
// ◆ リール（luxcapta_）から読み取った「光を描く」手順（2026-12-18、8本で同じ型だった）
//   ① 手前（下）     直線グラデーション：−露出 −シャドウ（明るい道なら −ハイライト）
//   ② 光と反対の上の角 直線グラデーション：−露出 −ハイライト
//   ③ 光が来る所     円形：＋露出 −かすみの除去（わざとかすみを足して、光をふわっと広げる）
//   ④ 主役（道の先・車・人） 円形：＋露出 ＋明瞭度 ＋テクスチャ
//   ⑤ じゃま物を消す（このアプリではまだやらない）
//   ⑥ カラーグレーディング：暗い所は青緑、明るい所はオレンジ。または全体を1色（青緑・エメラルド）に寄せる
//   ⑦ トーンカーブ 3点の S 字
//   仕上がりは全体にかなり暗く、光の通り道（光 → 主役）だけが明るい
// → geo の4つがこの ①〜④。シネマ・青緑・モノクロに強く、ほかの雰囲気には弱めに入れている

export const STYLES = [
  {
    id: "cinema", name: "シネマ", sub: "暗め・光を描く",
    global: {
      mid: 0.34, contrast: 0.28, highlights: -0.3, clarity: 0.1, sat: -0.12, temp: 0.05,
      split: { sh: [-0.035, 0.012, 0.045], hi: [0.05, 0.02, -0.04] },
      fade: 0.015, vignette: 0.35, grain: 0.01,
    },
    geo: {
      bottom: { ev: -0.9, shadows: -0.35, highlights: -0.25 },
      corner: { ev: -0.6, highlights: -0.5 },
      light: { ev: 0.45, dehaze: -0.5, temp: 0.4 },
      subject: { ev: 0.4, clarity: 0.35 },
    },
    regions: {
      sky: { highlights: -0.4, dehaze: 0.2, temp: -0.3, sat: 0.1 },
      plant: { ev: -0.15, sat: -0.15, green: 0.6, clarity: 0.2, temp: 0.15 },
      ground: { ev: -0.15, clarity: 0.15 },
      water: { highlights: -0.3, temp: -0.3, clarity: -0.15 },
      mountain: { clarity: 0.3, dehaze: 0.25 },
      building: { clarity: 0.25, sat: -0.1 },
      person: { ev: 0.15, shadows: 0.2 },
    },
  },
  {
    id: "teal", name: "青緑", sub: "1色に寄せる・静か",
    global: {
      mid: 0.33, contrast: 0.25, highlights: -0.25, clarity: 0.1, sat: -0.35, temp: -0.3,
      split: { sh: [-0.05, 0.02, 0.045], hi: [-0.01, 0.025, 0.035] },
      fade: 0.02, vignette: 0.35, grain: 0.01,
    },
    geo: {
      bottom: { ev: -0.9, shadows: -0.35 },
      corner: { ev: -0.5, highlights: -0.5 },
      light: { ev: 0.4, dehaze: -0.45 },
      subject: { ev: 0.35, clarity: 0.35 },
    },
    regions: {
      sky: { highlights: -0.3, dehaze: 0.2 },
      plant: { green: -0.6, sat: -0.1, clarity: 0.15 },
      water: { clarity: -0.15 },
      mountain: { clarity: 0.25, dehaze: 0.2 },
      building: { clarity: 0.25 },
      person: { ev: 0.15, shadows: 0.2, sat: 0.25, temp: 0.3 },
    },
  },
  {
    id: "film", name: "フィルム", sub: "やわらかい・あたたかい",
    global: {
      mid: 0.47, contrast: -0.12, highlights: -0.4, shadows: 0.2, sat: -0.12, temp: 0.22, tint: 0.04,
      split: { sh: [0.0, 0.015, 0.03], hi: [0.03, 0.01, -0.02] },
      fade: 0.08, vignette: 0.25, grain: 0.04,
    },
    geo: {
      bottom: { ev: -0.3 },
      light: { ev: 0.25, dehaze: -0.3, temp: 0.3 },
      subject: { ev: 0.2 },
    },
    regions: {
      sky: { highlights: -0.4, temp: -0.15, sat: -0.1 },
      plant: { green: 0.35, sat: -0.1 },
      ground: { shadows: 0.1 },
      water: { temp: -0.2 },
      person: { ev: 0.1, shadows: 0.15 },
    },
  },
  {
    id: "natural", name: "ナチュラル", sub: "自然にきれい",
    global: { mid: 0.47, contrast: 0.08, highlights: -0.4, shadows: 0.3, clarity: 0.08, sat: 0.12, vignette: 0.12 },
    geo: {
      bottom: { ev: -0.25, shadows: -0.1 },
      corner: { highlights: -0.25 },
      light: { ev: 0.15, dehaze: -0.15 },
      subject: { ev: 0.2, clarity: 0.2 },
    },
    regions: {
      sky: { ev: -0.2, highlights: -0.5, dehaze: 0.2, sat: 0.15 },
      plant: { sat: 0.1, clarity: 0.15 },
      ground: { shadows: 0.15, clarity: 0.1 },
      water: { dehaze: 0.15, sat: 0.1 },
      mountain: { dehaze: 0.3, clarity: 0.2 },
      building: { clarity: 0.2 },
      person: { ev: 0.15, shadows: 0.2, clarity: -0.1 },
    },
  },
  {
    id: "mono", name: "モノクロ", sub: "黒と白・重厚",
    global: { mid: 0.38, mono: [0.45, 0.45, 0.1], contrast: 0.35, highlights: -0.25, shadows: 0.05, clarity: 0.3, vignette: 0.3, grain: 0.025 },
    geo: {
      bottom: { ev: -0.7, shadows: -0.3 },
      corner: { ev: -0.45, highlights: -0.4 },
      light: { ev: 0.35, dehaze: -0.3 },
      subject: { ev: 0.35, clarity: 0.35 },
    },
    regions: {
      sky: { ev: -0.4, highlights: -0.4 },
      plant: { clarity: 0.2 },
      ground: { ev: -0.15 },
      water: { ev: 0.1, clarity: -0.15 },
      mountain: { clarity: 0.35, dehaze: 0.35 },
      building: { clarity: 0.3, contrast: 0.15 },
      person: { ev: 0.15, shadows: 0.25, clarity: -0.1 },
    },
  },
  {
    id: "airy", name: "透明感", sub: "明るい・やさしい",
    global: { mid: 0.6, contrast: -0.22, highlights: -0.35, shadows: 0.4, sat: -0.12, temp: -0.12, tint: 0.05, fade: 0.04 },
    geo: {
      light: { ev: 0.25, dehaze: -0.35 },
      subject: { ev: 0.2 },
    },
    regions: {
      sky: { ev: 0.1, sat: -0.2, temp: -0.1 },
      plant: { ev: 0.1, sat: -0.2, green: -0.25 },
      ground: { shadows: 0.2 },
      water: { temp: -0.2 },
      person: { ev: 0.15, shadows: 0.25, clarity: -0.25 },
    },
  },
];
