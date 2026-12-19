// styles.js — 雰囲気の「型」。ここの数字を変えると仕上がりが変わる
// global：写真全体　geo：構図のマスク（下・上の角・光・主役）　regions：AI が見分けた物の範囲（空・木・地面・水・山・建物・人など）
// 数字の目安：-1〜1（ev だけは露出の段。+1 で2倍明るい）
//   ev 露出 / temp 色温度（＋で暖かく） / tint 色かぶり（＋でピンク寄り） / contrast コントラスト
//   highlights ハイライト / shadows シャドウ / clarity 明瞭度 / dehaze かすみの除去（−でかすみを足して光が広がる） / sat 彩度
//   green 緑の色み（＋で金色・アンバー、−で青緑） / blue 青の深さ（−で青空を濃紺に）
// global だけの項目：
//   mid 仕上がりの「真ん中の明るさ」の目標（0〜1）。maxDark・autoDark は「どこまで暗くしてよいか」
//   rich 暗くした分だけ色を濃くする量（0〜1。リールは暗くしても色が濃い）
//   split 暗い所(sh)・明るい所(hi)にのせる色 [赤,緑,青] / fade 黒の浮き / vignette 周辺減光 / grain 粒子 / mono モノクロの混ぜ方 [赤,緑,青]
//   haze 遠くのかすみ（hazeColor その色） / rays 光の筋（rayColor その色）※どちらも写っていない光を足す「補完」
//
// ◆ リール（luxcapta_）から読み取った「光を描く」手順（2026-12-18、8本で同じ型だった）
//   ① 手前（下）     直線グラデーション：−露出 −シャドウ（明るい道なら −ハイライト）
//   ② 光と反対の上の角 直線グラデーション：−露出 −ハイライト
//   ③ 光が来る所     円形：＋露出 −かすみの除去（わざとかすみを足して、光をふわっと広げる）
//   ④ 主役（道の先・車・人） 円形：＋露出 ＋明瞭度 ＋テクスチャ
//   ⑤ じゃま物を消す（このアプリではまだやらない）
//   ⑥ カラーグレーディング：暗い所は青緑、明るい所はオレンジ。または全体を1色（青緑・エメラルド）に寄せる
//   ⑦ トーンカーブ 3点の S 字
// ◆ 元の写真と完成を並べると（変化はかなり大きい）
//   ・全体を 2段くらい暗くする。黒は深く、光の通り道（光 → 主役）だけ明るい
//   ・緑の森 → 金色・アンバーに。青空 → 濃い紺に、雲だけ金色に光る。灰色の雨の日 → 青緑1色に
//   ・元の写真の多くは一眼（Nikon D3200）で、主役の後ろが大きくボケている → このアプリは奥行き AI でボケを作る

export const STYLES = [
  {
    id: "cinema", name: "シネマ", sub: "暗め・光を描く",
    global: {
      mid: 0.2, maxDark: -2, autoDark: 1, contrast: 0.35, highlights: -0.3, clarity: 0.15, sat: 0, rich: 1.3, temp: 0.12,
      green: 0.85, blue: -0.65,
      split: { sh: [-0.04, 0.015, 0.05], hi: [0.07, 0.03, -0.05] },
      fade: 0.01, vignette: 0.45, grain: 0.01,
      haze: 0.08, hazeColor: [0.34, 0.3, 0.25], rays: 0.75, rayColor: [1, 0.78, 0.45],
    },
    geo: {
      bottom: { ev: -1.3, shadows: -0.4, highlights: -0.3 },
      corner: { ev: -0.9, highlights: -0.6 },
      light: { ev: 1.1, dehaze: -0.7, temp: 0.6 },
      subject: { ev: 0.8, clarity: 0.4 },
    },
    regions: {
      sky: { highlights: -0.3, dehaze: 0.25, temp: -0.2 },
      plant: { clarity: 0.2 },
      ground: { ev: -0.2, clarity: 0.15, temp: 0.3 },
      water: { highlights: -0.3, temp: -0.3, clarity: -0.15 },
      mountain: { clarity: 0.3, dehaze: 0.25 },
      building: { clarity: 0.25, sat: -0.1 },
      person: { ev: 0.2, shadows: 0.25, sat: 0.1 },
    },
  },
  {
    id: "teal", name: "青緑", sub: "1色に寄せる・静か",
    global: {
      mid: 0.22, maxDark: -2, autoDark: 1, contrast: 0.3, highlights: -0.25, clarity: 0.12, sat: -0.1, rich: 1.1, temp: -0.45,
      green: -1, blue: -0.2,
      split: { sh: [-0.07, 0.03, 0.06], hi: [-0.02, 0.04, 0.05] },
      fade: 0.02, vignette: 0.4, grain: 0.01,
      haze: 0.12, hazeColor: [0.32, 0.42, 0.44], rays: 0.45, rayColor: [0.7, 0.95, 1],
    },
    geo: {
      bottom: { ev: -1.3, shadows: -0.4 },
      corner: { ev: -0.8, highlights: -0.5 },
      light: { ev: 0.9, dehaze: -0.6 },
      subject: { ev: 0.7, clarity: 0.4 },
    },
    regions: {
      sky: { highlights: -0.3, dehaze: 0.2 },
      plant: { clarity: 0.15 },
      water: { clarity: -0.15 },
      mountain: { clarity: 0.25, dehaze: 0.2 },
      building: { clarity: 0.25 },
      person: { ev: 0.2, shadows: 0.2, sat: 0.4, temp: 0.6 },
    },
  },
  {
    id: "mono", name: "モノクロ", sub: "黒と白・重厚",
    global: {
      mid: 0.26, maxDark: -1.6, autoDark: 0.9, mono: [0.45, 0.45, 0.1], contrast: 0.5, highlights: -0.25, shadows: 0.05, clarity: 0.35,
      vignette: 0.4, grain: 0.03, haze: 0.06, hazeColor: [0.45, 0.45, 0.45], rays: 0.5, rayColor: [1, 1, 1],
    },
    geo: {
      bottom: { ev: -1.1, shadows: -0.35 },
      corner: { ev: -0.8, highlights: -0.5 },
      light: { ev: 0.9, dehaze: -0.5 },
      subject: { ev: 0.7, clarity: 0.4 },
    },
    regions: {
      sky: { ev: -0.5, highlights: -0.4 },
      plant: { clarity: 0.2 },
      water: { ev: 0.1, clarity: -0.15 },
      mountain: { clarity: 0.35, dehaze: 0.35 },
      building: { clarity: 0.3, contrast: 0.15 },
      person: { ev: 0.2, shadows: 0.3, clarity: -0.1 },
    },
  },
  {
    id: "film", name: "フィルム", sub: "やわらかい・あたたかい",
    global: {
      mid: 0.4, maxDark: -1, autoDark: 0.7, contrast: -0.08, highlights: -0.4, shadows: 0.15, sat: -0.1, rich: 0.6, temp: 0.3, tint: 0.04, green: 0.45,
      split: { sh: [0.0, 0.02, 0.04], hi: [0.05, 0.02, -0.03] },
      fade: 0.08, vignette: 0.3, grain: 0.045,
      haze: 0.12, hazeColor: [0.75, 0.66, 0.55], rays: 0.5, rayColor: [1, 0.82, 0.55],
    },
    geo: {
      bottom: { ev: -0.6, shadows: -0.15 },
      corner: { ev: -0.3 },
      light: { ev: 0.6, dehaze: -0.5, temp: 0.4 },
      subject: { ev: 0.35 },
    },
    regions: {
      sky: { highlights: -0.4, temp: -0.1, sat: -0.1 },
      water: { temp: -0.2 },
      person: { ev: 0.15, shadows: 0.15 },
    },
  },
  {
    id: "natural", name: "ナチュラル", sub: "一眼で撮ったように",
    global: { mid: 0.45, contrast: 0.12, highlights: -0.45, shadows: 0.3, clarity: 0.12, sat: 0.15, rich: 0.6, blue: -0.15, vignette: 0.2, haze: 0.05, hazeColor: [0.7, 0.75, 0.8], rays: 0.2 },
    geo: {
      bottom: { ev: -0.4, shadows: -0.1 },
      corner: { ev: -0.2, highlights: -0.3 },
      light: { ev: 0.3, dehaze: -0.2 },
      subject: { ev: 0.35, clarity: 0.3 },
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
    id: "airy", name: "透明感", sub: "明るい・やさしい",
    global: {
      mid: 0.62, contrast: -0.25, highlights: -0.35, shadows: 0.45, sat: -0.15, temp: -0.12, tint: 0.05, green: -0.3, fade: 0.05,
      haze: 0.22, hazeColor: [0.92, 0.94, 0.96], rays: 0.45, rayColor: [1, 0.97, 0.9],
    },
    geo: {
      light: { ev: 0.5, dehaze: -0.6 },
      subject: { ev: 0.3 },
    },
    regions: {
      sky: { ev: 0.1, sat: -0.2, temp: -0.1 },
      ground: { shadows: 0.2 },
      water: { temp: -0.2 },
      person: { ev: 0.15, shadows: 0.25, clarity: -0.25 },
    },
  },
];
