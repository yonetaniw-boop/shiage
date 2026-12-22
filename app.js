// app.js — 画面の動き（写真を受け取る → AI で範囲を分ける → 仕上げる → 保存）
import { loadAI, segment, estimateDepth } from "./segment.js";
import { analyze, render, overlay, describe, makeCanvas, refocus } from "./grade.js";
import { depthOfField } from "./lens.js";
import { STYLES } from "./styles.js";

const $ = s => document.querySelector(s);
const PREVIEW = 1280; // 画面で見る大きさ（長い辺）
const FULL = 3000;    // 保存する大きさの上限（長い辺）。大きくするほど保存に時間がかかる（PCで4000pxが約5秒）
const frame = () => new Promise(r => requestAnimationFrame(() => setTimeout(r, 0)));

// 使われ方を数える（GoatCounter の「イベント」。名前の回数だけ送る。写真は送らない）
// 数えの部品がまだ読み込み中なら、ページを読み終えてから送る
function count(name) {
  const go = () => { try { window.goatcounter?.count?.({ path: name, title: name, event: true }); } catch (e) { /* 数えられなくてもアプリは動かす */ } };
  if (window.goatcounter?.count || document.readyState === "complete") go();
  else window.addEventListener("load", go, { once: true });
}

const st = {
  full: null, prev: null, A: null, result: null,
  style: localStorage.getItem("shiage-style") || STYLES[0].id,
  strength: 1, bokeh: 0.2, lensed: null, view: "after", holding: false,
};
// 背景ボケをかけた絵（ボケの量が変わったときだけ作り直す）
const lensPrev = () => (st.lensed ||= depthOfField(st.prev, st.A, st.bokeh, st.A.w, st.A.h));
const curStyle = () => STYLES.find(s => s.id === st.style) || STYLES[0];

// AI はページを開いたらすぐ読み込み始める（撮るころには準備ができているように）
const aiReady = loadAI(p => { $("#aiStatus").textContent = `AIを読み込み中… ${Math.round(p * 100)}%（初回だけ約40MB）`; })
  .then(() => { $("#aiStatus").textContent = "AIの準備OK"; })
  .catch(e => { console.error(e); count("失敗：AIの読み込み"); $("#aiStatus").textContent = "AIの読み込みに失敗しました。通信を確かめて、開き直してください"; throw e; });

// ===== 写真を受け取る =====
for (const id of ["#camIn", "#pickIn", "#camIn2", "#pickIn2"]) {
  $(id).addEventListener("change", e => {
    const f = e.target.files[0];
    e.target.value = "";
    if (f) openPhoto(f);
  });
}

function fit(src, max) {
  const W = src.width, H = src.height, s = Math.min(1, max / Math.max(W, H));
  const c = makeCanvas(Math.round(W * s), Math.round(H * s)), g = c.getContext("2d");
  g.imageSmoothingQuality = "high";
  g.drawImage(src, 0, 0, c.width, c.height);
  return c;
}

function busy(text) {
  $("#busy").classList.toggle("hidden", !text);
  $("#busy span").textContent = text || "";
}

async function openPhoto(file) {
  $("#home").classList.add("hidden");
  $("#edit").classList.remove("hidden");
  window.scrollTo(0, 0);
  st.A = null;
  showSubject();
  count("写真を開いた");
  busy("写真を読み込み中…");
  try {
    const bmp = await createImageBitmap(file);
    st.full = fit(bmp, FULL);
    st.prev = fit(bmp, PREVIEW);
    bmp.close?.();
    show(st.prev);
    $("#styles").innerHTML = "";
    $("#did").innerHTML = "";
    busy("AIが写真を「空・木・地面・人…」に分けています");
    await frame();
    await aiReady;
    const seg = await segment(st.prev);
    busy("AIが奥行きを測っています（一眼レフのボケ用）");
    await frame();
    const depth = await estimateDepth(st.prev).catch(e => { console.warn(e); return null; });
    busy("仕上げ中…");
    await frame();
    st.A = analyze(st.prev, seg, depth);
    st.lensed = null;
    buildStyles();
    update();
    busy(null);
    count("仕上がった");
  } catch (e) {
    console.error(e);
    count("失敗：写真の仕上げ");
    busy("うまく読み込めませんでした。別の写真で試してください");
  }
}

// ===== 雰囲気の一覧（小さい見本つき）=====
function buildStyles() {
  const box = $("#styles");
  box.innerHTML = "";
  const s = 92 * 2 / Math.min(st.prev.width, st.prev.height);
  const tw = Math.round(st.prev.width * s), th = Math.round(st.prev.height * s);
  for (const sty of STYLES) {
    const b = document.createElement("button");
    b.className = "sty" + (sty.id === st.style ? " on" : "");
    b.dataset.id = sty.id;
    const c = render(lensPrev(), st.A, sty, 1, tw, th);
    b.append(c);
    b.insertAdjacentHTML("beforeend", `<b>${sty.name}</b><small>${sty.sub}</small>`);
    b.onclick = () => {
      st.style = sty.id;
      localStorage.setItem("shiage-style", sty.id);
      box.querySelectorAll(".sty").forEach(x => x.classList.toggle("on", x.dataset.id === sty.id));
      update();
    };
    box.append(b);
  }
}

// ===== 仕上げて表示 =====
function update() {
  if (!st.A) return;
  st.result = render(lensPrev(), st.A, curStyle(), st.strength, st.A.w, st.A.h);
  showView();
  showSubject();
  const list = describe(st.A, curStyle());
  $("#did").innerHTML =
    list.map(r => `<div class="drow"><div class="dname"><i style="background:rgb(${r.color})"></i>${r.name}${r.pct ? `<small>${r.pct}%</small>` : ""}</div><div class="ditems">${r.items.join("　")}</div></div>`).join("") +
    `<p class="dnote">「手前・上の角・光・主役」は構図に合わせて自動で置いたマスク、ほかは AI が見分けた物の範囲です。写真全体の明るさ・黒と白の位置もそろえて、「${curStyle().name}」の色をのせています。</p>`;
}

function showView() {
  if (!st.A) return;
  if (st.holding || st.view === "before") show(st.prev);
  else if (st.view === "mask") show(overlay(st.result, st.A, curStyle()));
  else show(st.result);
}

function show(c) {
  const v = $("#view");
  if (v.width !== c.width || v.height !== c.height) { v.width = c.width; v.height = c.height; }
  v.getContext("2d").drawImage(c, 0, 0);
}

// 表示の切りかえ
$("#viewSeg").addEventListener("click", e => {
  const b = e.target.closest("button");
  if (!b) return;
  st.view = b.dataset.v;
  $("#viewSeg").querySelectorAll("button").forEach(x => x.classList.toggle("on", x === b));
  showView();
});

// 写真の操作：タップ＝そこを主役（ピント）にする　長押し＝元の写真を見る
const stage = $(".stage");
let press = null;
stage.addEventListener("pointerdown", e => {
  if (!st.A) return;
  press = { x: e.clientX, y: e.clientY, timer: setTimeout(() => { st.holding = true; showView(); }, 300) };
});
stage.addEventListener("pointermove", e => {
  if (press && Math.hypot(e.clientX - press.x, e.clientY - press.y) > 12) { clearTimeout(press.timer); press = null; }
});
stage.addEventListener("pointerup", e => {
  if (st.holding) { st.holding = false; showView(); press = null; return; }
  if (!press) return;
  clearTimeout(press.timer); press = null;
  const r = $("#view").getBoundingClientRect();
  const fx = (e.clientX - r.left) / r.width, fy = (e.clientY - r.top) / r.height;
  if (fx >= 0 && fx <= 1 && fy >= 0 && fy <= 1) focusAt(fx, fy, e.clientX - stage.getBoundingClientRect().left, e.clientY - stage.getBoundingClientRect().top);
});
for (const ev of ["pointerleave", "pointercancel"]) stage.addEventListener(ev, () => {
  if (press) { clearTimeout(press.timer); press = null; }
  if (st.holding) { st.holding = false; showView(); }
});
stage.addEventListener("contextmenu", e => e.preventDefault());

async function focusAt(fx, fy, px, py) {
  const af = $("#af");
  af.style.left = `${px}px`; af.style.top = `${py}px`;
  af.className = "af on busy";
  await frame();
  if (refocus(st.A, fx, fy)) {
    st.lensed = null;
    if ($("#bokeh").value === "0") { $("#bokeh").value = 20; $("#bokehVal").textContent = "20%"; st.bokeh = 0.2; }
    update();
    buildStyles();
  }
  af.className = "af on";
  setTimeout(() => (af.className = "af"), 600);
}

// 左上に「いまの主役」を出す
function showSubject() {
  const t = $("#subjTag"), s = st.A?.subject;
  t.classList.toggle("hidden", !st.A);
  if (!st.A) return;
  t.textContent = !st.A.hasDepth ? "背景ボケなし（奥行きAIが使えません）" : s?.label ? `主役：${s.label}` : "主役なし（風景はボカさない）";
}

// 強さ
let pending = false;
$("#strength").addEventListener("input", e => {
  st.strength = e.target.value / 100;
  $("#strengthVal").textContent = `${e.target.value}%`;
  if (pending) return;
  pending = true;
  requestAnimationFrame(() => { pending = false; update(); });
});

// 背景ボケ（指を離したときに作り直す。作り直しに少し時間がかかるため）
$("#bokeh").addEventListener("input", e => { $("#bokehVal").textContent = `${e.target.value}%`; });
$("#bokeh").addEventListener("change", async e => {
  st.bokeh = e.target.value / 100;
  if (!st.A) return;
  busy("ボケを作り直しています…");
  await frame();
  st.lensed = null;
  update();
  busy(null);
});

// ===== 保存・共有（保存用は大きいサイズで仕上げ直す）=====
async function fullJpeg() {
  busy("高画質で仕上げ中…");
  await frame();
  const W = st.full.width, H = st.full.height;
  const c = render(depthOfField(st.full, st.A, st.bokeh, W, H), st.A, curStyle(), st.strength, W, H);
  const blob = await new Promise(r => c.toBlob(r, "image/jpeg", 0.92));
  busy(null);
  const t = new Date(), p = n => String(n).padStart(2, "0");
  const name = `shiage_${t.getFullYear()}${p(t.getMonth() + 1)}${p(t.getDate())}_${p(t.getHours())}${p(t.getMinutes())}${p(t.getSeconds())}.jpg`;
  return { blob, name };
}

$("#save").addEventListener("click", async () => {
  if (!st.A) return;
  const { blob, name } = await fullJpeg();
  count("保存");
  count(`保存した雰囲気：${curStyle().name}`);
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob);
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 10000);
});

// ===== スマホでアプリとして使う準備（https で開いたときだけ動く）=====
if ("serviceWorker" in navigator && isSecureContext) navigator.serviceWorker.register("sw.js").catch(console.error);

// ギャラリーの「共有」→「仕上げ」で送られてきた写真を開く
if (new URLSearchParams(location.search).has("shared") && "caches" in self) {
  (async () => {
    const c = await caches.open("shiage-shared");
    const r = await c.match("shared-photo");
    history.replaceState(null, "", location.pathname);
    if (!r) return;
    const blob = await r.blob();
    await c.delete("shared-photo");
    openPhoto(blob);
  })();
}

const canShareFiles =!!(navigator.canShare && navigator.canShare({ files: [new File([""], "a.jpg", { type: "image/jpeg" })] }));
if (canShareFiles) $("#share").classList.remove("hidden");
$("#share").addEventListener("click", async () => {
  if (!st.A) return;
  const { blob, name } = await fullJpeg();
  count("共有");
  // 写真といっしょにアプリの名前とリンクも渡す（X・LINE では文章として付く。Instagram は写真だけ）
  try { await navigator.share({ files: [new File([blob], name, { type: "image/jpeg" })], text: `SHIAGE で仕上げ ${APP_URL}` }); } catch (e) { /* 閉じただけ */ }
});

// ===== 友だちに教える（アプリのリンクを送る。共有が使えなければリンクをコピー）=====
const APP_URL = "https://yonetaniw-boop.github.io/shiage/";
function toast(t) {
  const d = document.createElement("div");
  d.className = "toast"; d.textContent = t;
  document.body.append(d);
  setTimeout(() => d.remove(), 2200);
}
$("#tellApp").addEventListener("click", async () => {
  count("友だちに教える");
  const data = { title: "SHIAGE", text: "撮った写真が、一眼レフの仕上がりに。AIが自動で仕上げる無料アプリ", url: APP_URL };
  if (navigator.share) { try { await navigator.share(data); } catch (e) { /* 閉じただけ */ } return; }
  try { await navigator.clipboard.writeText(APP_URL); toast("リンクをコピーしました"); } catch (e) { prompt("このリンクを送ってください", APP_URL); }
});

// ===== 最初の画面の見本：指で動かして「元」と「仕上げ」を見比べる =====
{
  const box = $("#compare");
  const set = p => box.style.setProperty("--x", `${Math.max(0, Math.min(100, p))}%`);
  let touched = false, drag = false;
  const at = e => { const r = box.getBoundingClientRect(); set((e.clientX - r.left) / r.width * 100); };
  box.addEventListener("pointerdown", e => { touched = drag = true; box.setPointerCapture(e.pointerId); at(e); });
  box.addEventListener("pointermove", e => { if (drag) at(e); });
  for (const ev of ["pointerup", "pointercancel"]) box.addEventListener(ev, () => (drag = false));
  // さわるまでは、ゆっくり左右に動いて「変わる」ことを見せる
  const t0 = performance.now();
  const sweep = t => {
    if (touched || !$("#home") || $("#home").classList.contains("hidden")) return;
    set(50 + 38 * Math.sin((t - t0) / 1400));
    requestAnimationFrame(sweep);
  };
  requestAnimationFrame(sweep);
}
