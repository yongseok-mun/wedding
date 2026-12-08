import { firebaseConfig } from "./firebase-config.js?v=202612082154";
import { initializeApp } from "https://www.gstatic.com/firebasejs/10.12.2/firebase-app.js";
import { getAuth, GoogleAuthProvider, signInWithPopup, signOut, onAuthStateChanged } from "https://www.gstatic.com/firebasejs/10.12.2/firebase-auth.js";
import { getFirestore, collection, doc, onSnapshot, addDoc, setDoc, updateDoc, deleteDoc, serverTimestamp, increment, query, orderBy } from "https://www.gstatic.com/firebasejs/10.12.2/firebase-firestore.js";
import { CATS, BUCKETS, startOfDay, dayDiff, catOf, costOf, group, summary, openCountByCat, budgetByCat, ownerKind, applyFilters, ago, budgetTotals, paymentList, paymentBadge, fitSize, PHOTO_MAX,
  STATUSES, INCLUDE_PRESETS, statusOf, filterVendors, vendorCounts, compareIncludes } from "./logic.js?v=202612082154";

const WEDDING = new Date(2027, 9, 17);
const VIEWS = ["home", "todo", "budget", "vendors"];
const $ = id => document.getElementById(id);
const won = n => (Number(n) || 0).toLocaleString("ko-KR");
const ms = t => t?.toMillis ? t.toMillis() : typeof t === "number" ? t : 0;
function el(tag, cls, text){ const e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; }

let items = [], users = {}, me = null, filter = "전체", editing = null, signedIn = false, pendingScroll = null, store = null;
let vendors = [], vFilter = { cat: "전체", status: "전체" }, vCompareOn = false, vEditing = null;
let prefs = { owner: "all", hideDone: false };
try { Object.assign(prefs, JSON.parse(localStorage.getItem("wedding-prefs") || "{}")); } catch {}
const savePrefs = () => { try { localStorage.setItem("wedding-prefs", JSON.stringify(prefs)); } catch {} };

// ---------- people ----------
const partnerId = () => Object.keys(users).find(u => u !== me) || null;
const nameOf = uid => uid === me ? "나" : (users[uid]?.name || "상대");
const partnerName = () => partnerId() ? nameOf(partnerId()) : "상대";
const OWNER_OPTS = () => [["me", "나"], ["partner", partnerName()], ["both", "같이"], ["none", "미정"]];
const ownerValue = kind => kind === "me" ? me : kind === "partner" ? partnerId() : kind === "both" ? "both" : "";

// ---------- D-day + collapsing app bar ----------
{
  const d = Math.round((WEDDING - startOfDay()) / 864e5);
  const s = d > 0 ? `D-${d}` : d === 0 ? "D-DAY" : `D+${-d}`;
  $("dday").textContent = s; $("abDday").textContent = s;
}
let heroVisible = true;
new IntersectionObserver(([e]) => { heroVisible = e.isIntersecting; syncAppbar(); }, { rootMargin: "-60px 0px 0px 0px" }).observe($("hero"));
const view = () => VIEWS.includes(location.hash.slice(1)) ? location.hash.slice(1) : "home";
const syncAppbar = () => $("appbar").classList.toggle("compact", view() !== "home" || !heroVisible);

// ---------- routing ----------
function route(){
  const v = signedIn ? view() : "home";
  VIEWS.forEach(n => $("view-" + n).hidden = n !== v);
  document.querySelectorAll(".tabbar a").forEach(a => a.hash === "#" + v ? a.setAttribute("aria-current", "page") : a.removeAttribute("aria-current"));
  $("addBtn").hidden = !signedIn || v === "budget";
  $("addBtn").setAttribute("aria-label", v === "vendors" ? "업체 추가" : "할 일 추가");
  if (v !== "vendors") closeVendor();
  syncAppbar();
  if (pendingScroll && v === "todo") { const t = $("g-" + pendingScroll); pendingScroll = null; if (t) requestAnimationFrame(() => t.scrollIntoView()); }
  else window.scrollTo(0, 0);
}
addEventListener("hashchange", route);
history.scrollRestoration = "manual";
document.querySelectorAll(".stat").forEach(b => b.onclick = () => {
  const go = b.dataset.go;
  if (go === "budget") { location.hash = "#budget"; return; }
  filter = "전체"; prefs.owner = "all"; prefs.hideDone = false; savePrefs(); render(); pendingScroll = go;
  location.hash === "#todo" ? route() : (location.hash = "#todo");
});

// ---------- rendering ----------
function ownerChip(it){
  const k = ownerKind(it.owner, me);
  if (k === "none") return null;
  return el("span", `owner ${k}`, k === "me" ? "나" : k === "both" ? "같이" : nameOf(it.owner));
}
function row(it, today){
  const li = el("li", it.done ? "done" : null);
  const cb = document.createElement("input"); cb.type = "checkbox"; cb.checked = !!it.done;
  cb.setAttribute("aria-label", `${it.title} 완료`);
  cb.onchange = () => toggleDone(it, cb.checked);
  const btn = el("button", "item"); btn.onclick = () => openSheet(it);
  btn.append(el("span", "t", it.title));
  const m = el("span", "meta"); m.append(el("span", "cat", catOf(it)));
  const oc = ownerChip(it); if (oc) m.append(oc);
  if (it.due) {
    const d = dayDiff(it.due, today), md = it.due.slice(5).replace("-", "/");
    const cls = it.done ? null : d < 0 ? "late" : d < 7 ? "soon" : null;
    m.append(el("span", cls, it.done ? md : d < 0 ? `${md} · ${-d}일 지남` : d === 0 ? `${md} · 오늘` : `${md} · D-${d}`));
  }
  if (it.photoCount) m.append(el("span", null, `사진 ${it.photoCount}`));
  if (it.commentCount) m.append(el("span", null, `댓글 ${it.commentCount}`));
  else if (it.memo) m.append(el("span", null, "메모"));
  if (it.done && it.updatedBy && it.updatedBy !== me) m.append(el("span", null, `${nameOf(it.updatedBy)} 완료`));
  btn.append(m);
  li.append(cb, btn);
  if (costOf(it)) li.append(el("span", "cost", won(it.cost)));
  swipe(li, () => toggleDone(it, !it.done));
  return li;
}

// Touch-only: drag a row right past 80px to toggle done. Vertical scrolling stays native (touch-action: pan-y).
function swipe(li, onSwipe){
  let x0 = null, y0 = 0, dx = 0, mode = null;
  li.addEventListener("pointerdown", e => { if (e.pointerType !== "touch") return; x0 = e.clientX; y0 = e.clientY; dx = 0; mode = null; });
  li.addEventListener("pointermove", e => {
    if (x0 == null) return;
    const mx = e.clientX - x0, my = e.clientY - y0;
    if (!mode) { if (Math.abs(mx) < 10 && Math.abs(my) < 10) return; mode = mx > Math.abs(my) ? "swipe" : "scroll"; if (mode === "swipe") li.setPointerCapture(e.pointerId); }
    if (mode !== "swipe") return;
    dx = Math.max(0, Math.min(mx, 160)); li.style.transition = "none"; li.style.transform = `translateX(${dx}px)`; li.classList.toggle("armed", dx > 80);
  });
  const end = () => {
    if (x0 == null) return; x0 = null;
    if (mode === "swipe") { li.style.transition = ""; li.style.transform = ""; li.classList.remove("armed"); if (dx > 80) { li.dataset.swiped = "1"; onSwipe(); } }
  };
  li.addEventListener("pointerup", end); li.addEventListener("pointercancel", end);
  li.addEventListener("click", e => { if (li.dataset.swiped) { delete li.dataset.swiped; e.preventDefault(); e.stopPropagation(); } }, true);
}
const dueText = (due, d) => { const md = due.slice(5).replace("-", "/"); return d < 0 ? `${md} · ${-d}일 지남` : d === 0 ? `${md} · 오늘` : `${md} · D-${d}`; };
function payLine(p){
  const li = el("li", p.paid ? "done" : null);
  const cb = document.createElement("input"); cb.type = "checkbox"; cb.checked = p.paid;
  cb.setAttribute("aria-label", `${p.title} ${p.label} 납부 완료`);
  cb.onchange = () => togglePaid(p, cb.checked);
  const btn = el("button", "item"); btn.onclick = () => { const it = items.find(i => i.id === p.itemId); if (it) openSheet(it); };
  btn.append(el("span", "t", `${p.title} · ${p.label}`));
  const m = el("span", "meta"); m.append(el("span", "cat", p.cat));
  if (p.due) m.append(el("span", p.paid ? null : p.days < 0 ? "late" : p.days < 14 ? "soon" : null, p.paid ? p.due.slice(5).replace("-", "/") : dueText(p.due, p.days)));
  else m.append(el("span", null, "기한 없음"));
  btn.append(m);
  li.append(cb, btn, el("span", "cost", won(p.amount)));
  return li;
}
function togglePaid(p, paid){
  const it = items.find(i => i.id === p.itemId); if (!it) return;
  const set = v => { const ps = (items.find(i => i.id === p.itemId)?.payments || it.payments).map((x, k) => k === p.idx ? { ...x, paid: v } : x); return store.update(p.itemId, { payments: ps }); };
  write(() => set(paid));
  snack(paid ? `${p.label} 납부 완료` : "미납으로 바꿨어요", () => write(() => set(!paid)));
}
const listOf = (rows, emptyText) => { const ul = el("ul", "list"); ul.append(...(rows.length ? rows : [el("li", "empty", emptyText)])); return ul; };

function segment(fs, name, opts, value, onChange){
  fs.querySelectorAll("label").forEach(l => l.remove());
  for (const [v, label, disabled] of opts) {
    const l = el("label"), i = document.createElement("input");
    i.type = "radio"; i.name = name; i.value = v; i.checked = v === value; i.disabled = !!disabled;
    if (onChange) i.onchange = () => onChange(v);
    l.append(i, el("span", null, label)); fs.append(l);
  }
}

function render(){
  const today = startOfDay(), s = summary(items, today);

  // home
  $("pDone").textContent = `${s.done} / ${s.total}`;
  $("pBar").style.width = s.total ? `${s.done / s.total * 100}%` : "0";
  $("tLate").querySelector("b").textContent = s.late; $("tLate").classList.toggle("alert", s.late > 0);
  $("tWeek").querySelector("b").textContent = s.week;
  $("tCost").querySelector("b").textContent = won(s.cost);
  $("upcoming").replaceChildren(...(s.upcoming.length ? s.upcoming.map(i => row(i, today)) : [el("li", "empty", s.total ? "남은 일이 없어요" : "아직 할 일이 없어요. + 버튼으로 추가하세요")]));

  // tab badge
  const b = $("todoBadge"); b.hidden = !s.todoBadge; b.textContent = s.todoBadge;
  b.parentElement.setAttribute("aria-label", s.todoBadge ? `할 일, 급한 일 ${s.todoBadge}개` : "할 일");

  // drawer filters + indicator
  segment($("dOwner"), "dOwner", [["all", "전체"], ...OWNER_OPTS()], prefs.owner, v => { prefs.owner = v; savePrefs(); render(); });
  $("dHide").checked = prefs.hideDone;
  const filtered = prefs.owner !== "all" || prefs.hideDone;
  $("filterDot").hidden = !filtered;
  $("menuBtn").setAttribute("aria-label", filtered ? "메뉴 열기, 필터 적용 중" : "메뉴 열기");

  // chips with open counts
  const counts = openCountByCat(items);
  $("chips").replaceChildren(...["전체", ...CATS].map(name => {
    const btn = el("button"); btn.setAttribute("aria-pressed", filter === name);
    const n = name === "전체" ? items.filter(i => !i.done).length : counts[name];
    btn.append(name); if (n) btn.append(el("span", "n", n));
    btn.onclick = () => { filter = name; render(); window.scrollTo(0, 0); };
    return btn;
  }));

  // grouped list with sticky headers
  $("houseLink").hidden = filter !== "혼수·신혼집";
  const g = group(applyFilters(items, { cat: filter, ...prefs }, me), today);
  const blocks = BUCKETS.filter(([k]) => g[k].length).map(([k, label]) => {
    const wrap = el(k === "done" ? "details" : "section", "grp"); wrap.id = "g-" + k;
    const h = el(k === "done" ? "summary" : "h3", `gh ${k}`); h.append(label + " ", el("span", "n", g[k].length));
    wrap.append(h, listOf(g[k].map(i => row(i, today))));
    return wrap;
  });
  const emptyMsg = !items.length ? "아직 할 일이 없어요. + 버튼으로 추가하세요" : filtered ? "조건에 맞는 할 일이 없어요. ☰ 메뉴에서 필터를 바꿔보세요" : "이 분류에는 할 일이 없어요";
  $("groups").replaceChildren(...(blocks.length ? blocks : [listOf([], emptyMsg)]));

  // budget: totals, payments, per-category
  const t = budgetTotals(items);
  $("mEst").textContent = won(t.estimate); $("mConf").textContent = won(t.confirmed);
  $("mPaid").textContent = won(t.paid); $("mRemain").textContent = won(t.remain);
  $("mBar").style.width = t.confirmed ? `${Math.min(100, t.paid / t.confirmed * 100)}%` : "0";
  const pl = paymentList(items, today), open = pl.filter(p => !p.paid), done = pl.filter(p => p.paid);
  $("payDue").replaceChildren(...(open.length ? open.map(p => payLine(p)) : [el("li", "empty", "할 일을 열고 '납부 추가'로 계약금·잔금 날짜를 넣어보세요")]));
  $("payDone").replaceChildren(...done.map(p => payLine(p)));
  $("paidBox").hidden = !done.length; $("paidCount").textContent = done.length;
  const sums = budgetByCat(items), max = Math.max(1, ...sums.map(x => x.estimate));
  $("catBudget").replaceChildren(...(sums.length ? sums.map(x => {
    const li = el("li", "brow"), bar = el("div", "bar stack"), a = el("i", "conf"), b = el("i", "paid");
    a.style.width = `${x.confirmed / max * 100}%`; b.style.width = `${x.paid / max * 100}%`; bar.append(a, b);
    li.append(el("span", null, x.c), el("span", "n", `${won(x.paid)} / ${won(x.confirmed)} / ${won(x.estimate)}`), bar); return li;
  }) : [el("li", "empty", "할 일에 예상 금액을 넣으면 여기 모여요")]));

  const pb = paymentBadge(items, today), bb = $("budgetBadge");
  bb.hidden = !pb; bb.textContent = pb;
  bb.parentElement.setAttribute("aria-label", pb ? `예산, 2주 안 납부 ${pb}건` : "예산");
  const next = open.find(p => p.due);
  $("nextPay").hidden = !next;
  if (next) $("nextPay").replaceChildren(el("span", "hint", "다음 납부"),
    el("b", null, `${next.title} · ${next.label}`),
    el("span", next.days < 0 ? "late" : next.days < 14 ? "soon" : null, `${won(next.amount)}만원 · ${dueText(next.due, next.days)}`));

  if ($("sheet").open && editing) renderHist();
  renderVendors();
}

// ---------- snackbar with undo ----------
let snackTimer = null;
function snack(msg, undo){
  $("snackMsg").textContent = msg; $("snack").hidden = false; $("snackUndo").hidden = !undo;
  $("snackUndo").onclick = () => { hideSnack(); undo(); };
  clearTimeout(snackTimer); snackTimer = setTimeout(hideSnack, 5000);
}
const hideSnack = () => { $("snack").hidden = true; clearTimeout(snackTimer); };

// ---------- writes ----------
const strip = ({ id, ...data }) => data;
async function write(fn){ try { await fn(); } catch (e) { showErr(e); } }
function toggleDone(it, done){
  write(() => store.update(it.id, { done }));
  snack(done ? "완료했어요" : "다시 할 일로 옮겼어요", () => write(() => store.update(it.id, { done: !done })));
}
function showErr(e){
  const msg = { "permission-denied": "이 계정은 저장할 권한이 없어요.", "resource-exhausted": "무료 사용량을 넘었어요. 내일 다시 해주세요." }[e?.code] || "저장하지 못했어요. 잠시 뒤 다시 해주세요.";
  $("status").textContent = msg; $("status").hidden = false;
}

// ---------- dialogs: close on backdrop tap ----------
for (const d of [$("sheet"), $("vsheet"), $("drawer"), $("confirm"), $("pview")]) d.addEventListener("click", e => {
  if (e.target !== d) return; // Enter-key submits fire synthetic clicks at (0,0) on inner buttons
  const r = d.getBoundingClientRect();
  if (e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom) d.close();
});

// ---------- bottom sheet ----------
CATS.forEach(c => $("fCat").append(new Option(c, c)));
let unsubComments = null, unsubPhotos = null;
function renderHist(){
  const it = items.find(i => i.id === editing), t = ms(it?.updatedAt);
  $("fHist").hidden = !it?.updatedBy || !t;
  if (it?.updatedBy && t) $("fHist").textContent = `마지막 수정: ${nameOf(it.updatedBy)} · ${ago(t)}`;
}
function openSheet(it){
  editing = it ? it.id : null;
  $("sheetTitle").textContent = it ? "할 일 수정" : "새 할 일";
  $("fTitle").value = it?.title || ""; $("fCat").value = it ? catOf(it) : (filter !== "전체" ? filter : "기타");
  $("fDue").value = it?.due || ""; $("fCost").value = it?.cost || ""; $("fMemo").value = it?.memo || "";
  const opts = OWNER_OPTS().map(([v, l]) => [v, v === "partner" && !partnerId() ? "상대 (로그인 전)" : l, v === "partner" && !partnerId()]);
  segment($("fOwner"), "fOwner", opts, it ? ownerKind(it.owner, me) : "none");
  $("payRows").replaceChildren(...(Array.isArray(it?.payments) ? it.payments : []).map(payRow));
  paySum();
  $("fDel").hidden = !it;
  renderHist();
  $("cmts").hidden = !it; $("cList").replaceChildren(); $("cText").value = "";
  if (it) unsubComments = store.watchComments(it.id, renderComments);
  $("pBox").hidden = !it; $("pList").replaceChildren(); $("pHint").textContent = "";
  if (it) unsubPhotos = store.watchPhotos(it.id, renderPhotos);
  $("sheet").showModal(); $("sheet").scrollTop = 0;
}
// payment lines inside the sheet
let payN = 0;
function payRow(p = {}){
  const n = ++payN, row = el("div", "payrow");
  const inp = (type, cls, label, value, extra = {}) => {
    const i = document.createElement("input"); i.type = type; i.className = cls; i.id = `pay-${cls}-${n}`;
    i.setAttribute("aria-label", label); Object.assign(i, extra);
    if (type === "checkbox") i.checked = !!value; else i.value = value ?? "";
    return i;
  };
  const label = inp("text", "pl", "납부 항목", p.label || "", { placeholder: "계약금", maxLength: 20 }); label.setAttribute("list", "payLabels");
  const amount = inp("number", "pa", "납부 금액 (만원)", p.amount || "", { placeholder: "만원", min: 0, step: 1, inputMode: "numeric" });
  const due = inp("date", "pd", "납부 기한", p.due || "");
  const paid = inp("checkbox", "pp", "납부 완료", p.paid);
  const paidL = el("label", "ppl"); paidL.append(paid, "냄");
  const rm = el("button", "rm", "×"); rm.type = "button"; rm.setAttribute("aria-label", "이 납부 삭제");
  rm.onclick = () => { row.remove(); paySum(); };
  amount.oninput = paid.onchange = paySum;
  row.append(label, amount, due, paidL, rm);
  return row;
}
const readPays = () => [...$("payRows").children].map(r => ({
  label: r.querySelector(".pl").value.trim(), amount: Number(r.querySelector(".pa").value) || 0,
  due: r.querySelector(".pd").value, paid: r.querySelector(".pp").checked,
})).filter(p => p.label || p.amount || p.due);
function paySum(){
  const ps = readPays(), total = ps.reduce((s, p) => s + p.amount, 0), paid = ps.filter(p => p.paid).reduce((s, p) => s + p.amount, 0);
  const cost = Number($("fCost").value) || 0;
  $("fPaySum").textContent = ps.length ? `${won(paid)} 냄 / ${won(total)}${cost && total !== cost ? ` · 예상 ${won(cost)}과 ${won(Math.abs(cost - total))} 차이` : ""}` : "";
}
$("addPay").onclick = () => {
  const labels = ["계약금", "중도금", "잔금"], used = readPays().map(p => p.label);
  const r = payRow({ label: labels.find(l => !used.includes(l)) || "" });
  $("payRows").append(r); r.querySelector(".pa").focus();
};
$("fCost").oninput = paySum;

function renderComments(list){
  $("cList").replaceChildren(...(list.length ? list.map(c => {
    const li = el("li", c.by === me ? "mine" : null);
    li.append(el("span", null, c.text), el("small", null, `${nameOf(c.by)} · ${ago(ms(c.at)) || "방금"}`));
    return li;
  }) : [el("li", "none", "아직 댓글이 없어요. 결정한 내용이나 물어볼 걸 남겨두세요.")]));
}
$("sheet").addEventListener("close", () => { unsubComments?.(); unsubPhotos?.(); unsubComments = unsubPhotos = null; });

// ---------- photos ----------
let viewing = null;
function renderPhotos(list){
  $("pHint").textContent = list.length ? `${list.length}장` : "";
  $("pList").replaceChildren(...list.map(p => {
    const b = el("button"); b.type = "button"; b.setAttribute("aria-label", `${nameOf(p.by)}이 올린 사진 보기`);
    const img = document.createElement("img"); img.src = p.data; img.alt = ""; img.loading = "lazy";
    b.append(img); b.onclick = () => openPhoto(p); return b;
  }));
}
function openPhoto(p){
  viewing = p; $("pImg").src = p.data;
  $("pBy").textContent = `${nameOf(p.by)} · ${ago(ms(p.at)) || "방금"}`;
  $("pview").showModal();
}
$("pClose").onclick = () => $("pview").close();
$("pDel").onclick = () => {
  const p = viewing, id = editing; if (!p || !id) return;
  $("cTitle").textContent = "이 사진을 삭제할까요?"; $("cMsg").textContent = "삭제하면 되돌릴 수 없어요.";
  $("confirm").showModal();
  $("cYes").onclick = () => { $("confirm").close(); $("pview").close(); write(() => store.removePhoto(id, p.id)); snack("사진을 삭제했어요"); };
};
// Shrinks to ≤1280px JPEG so each photo fits in one Firestore doc.
async function shrink(file){
  const bmp = await createImageBitmap(file);
  for (const [max, q] of [[1280, .8], [1280, .6], [960, .6], [720, .5]]) {
    const [w, h] = fitSize(bmp.width, bmp.height, max), c = document.createElement("canvas");
    c.width = w; c.height = h; c.getContext("2d").drawImage(bmp, 0, 0, w, h);
    const url = c.toDataURL("image/jpeg", q);
    if (url.length <= PHOTO_MAX) return url;
  }
  throw new Error("too big");
}
$("pFile").onchange = async e => {
  const files = [...e.target.files].slice(0, 10), id = editing; e.target.value = "";
  if (!files.length || !id) return;
  $("pFile").parentElement.classList.add("busy");
  let ok = 0;
  for (const f of files) {
    try { await store.addPhoto(id, await shrink(f)); ok++; }
    catch (err) { console.error(err); showErr(); }
  }
  $("pFile").parentElement.classList.remove("busy");
  if (ok) snack(`사진 ${ok}장 올렸어요`);
};
$("addBtn").onclick = () => view() === "vendors" ? openVendor(null) : openSheet(null);
$("fCancel").onclick = () => $("sheet").close();
$("f").onsubmit = e => {
  e.preventDefault();
  const kind = $("fOwner").querySelector("input:checked")?.value || "none";
  const data = { title: $("fTitle").value.trim(), cat: $("fCat").value, due: $("fDue").value, cost: Number($("fCost").value) || 0,
    memo: $("fMemo").value.trim(), owner: ownerValue(kind) || "", payments: readPays().slice(0, 20) };
  if (!data.title) return;
  const prev = items.find(i => i.id === editing);
  $("sheet").close();
  write(() => prev ? store.update(prev.id, data) : store.add({ ...data, done: false }));
  snack(prev ? "저장했어요" : "추가했어요");
};
$("cf").onsubmit = e => {
  e.preventDefault();
  const text = $("cText").value.trim(); if (!text || !editing) return;
  $("cText").value = "";
  write(() => store.addComment(editing, text));
};

// Close a sheet by pulling it down.
// Touch: pull anywhere on the sheet while it is scrolled to the top (touch events, so the pull can
// cancel native scrolling only when it starts at the top). Mouse: drag the handle.
for (const [h, sh] of [[$("handle"), $("sheet")], [$("vhandle"), $("vsheet")]]) {
  const move = dy => { sh.style.transition = "none"; sh.style.transform = `translateY(${dy}px)`; };
  const release = dy => { sh.style.transition = "transform .2s"; sh.style.transform = ""; if (dy > 100) sh.close(); };

  let ty0 = null, tdy = 0, pulling = false;
  sh.addEventListener("touchstart", e => { ty0 = e.touches.length === 1 && sh.scrollTop <= 0 ? e.touches[0].clientY : null; tdy = 0; pulling = false; }, { passive: true });
  sh.addEventListener("touchmove", e => {
    if (ty0 == null) return;
    const d = e.touches[0].clientY - ty0;
    if (!pulling) { if (d < -4) { ty0 = null; return; } if (d < 8) return; pulling = true; document.activeElement?.blur?.(); }
    tdy = Math.max(0, d); move(tdy); e.preventDefault();
  }, { passive: false });
  const tend = () => { if (pulling) release(tdy); ty0 = null; pulling = false; };
  sh.addEventListener("touchend", tend); sh.addEventListener("touchcancel", tend);

  let y0 = null, dy = 0;
  h.onpointerdown = e => { if (e.pointerType === "touch") return; y0 = e.clientY; dy = 0; h.setPointerCapture(e.pointerId); };
  h.onpointermove = e => { if (y0 == null) return; dy = Math.max(0, e.clientY - y0); move(dy); };
  h.onpointerup = h.onpointercancel = () => { if (y0 == null) return; y0 = null; release(dy); };
}

// ---------- overlay drawer ----------
$("menuBtn").onclick = () => $("drawer").showModal();
$("drClose").onclick = () => $("drawer").close();
$("dHide").onchange = () => { prefs.hideDone = $("dHide").checked; savePrefs(); render(); };

// ---------- delete confirm modal + undo ----------
$("fDel").onclick = () => {
  const it = items.find(i => i.id === editing); if (!it) return;
  $("cTitle").textContent = "이 할 일을 삭제할까요?"; $("cMsg").textContent = `"${it.title}"`;
  $("confirm").showModal();
  $("cYes").onclick = () => {
    $("confirm").close(); $("sheet").close();
    write(() => store.remove(it.id));
    snack("삭제했어요", () => write(() => store.set(it.id, strip(it))));
  };
};
$("cNo").onclick = () => $("confirm").close();

// ---------- vendors ----------
const wide = matchMedia("(min-width: 768px)");
const telOf = s => { const d = (s || "").replace(/[^\d+]/g, ""); return d.replace(/\D/g, "").length >= 9 ? d : null; };
const stPill = st => el("span", `st st-${STATUSES.indexOf(st)}`, st);

function vendorRow(v){
  const li = el("li", vEditing === v.id ? "sel" : null);
  const btn = el("button", "item"); btn.onclick = () => openVendor(v);
  if (vEditing === v.id) btn.setAttribute("aria-current", "true");
  btn.append(el("span", "t", v.name));
  const m = el("span", "meta"); m.append(stPill(statusOf(v)), el("span", "cat", catOf(v)));
  if (v.includes?.length) m.append(el("span", null, `포함 ${v.includes.length}`));
  if (v.contact) m.append(el("span", null, v.contact));
  btn.append(m); li.append(btn);
  li.append(el("span", "cost", Number(v.quote) > 0 ? won(v.quote) : "견적 –"));
  return li;
}

function renderVendors(){
  const inCat = vendors.filter(v => vFilter.cat === "전체" || catOf(v) === vFilter.cat);
  const byCat = Object.fromEntries(CATS.map(c => [c, vendors.filter(v => catOf(v) === c).length]));
  $("vCats").replaceChildren(...["전체", ...CATS].map(name => {
    const btn = el("button"); btn.setAttribute("aria-pressed", vFilter.cat === name);
    const n = name === "전체" ? vendors.length : byCat[name];
    btn.append(name); if (n) btn.append(el("span", "n", n));
    btn.onclick = () => { vFilter.cat = name; vCompareOn = false; renderVendors(); };
    return btn;
  }));
  const counts = vendorCounts(inCat);
  $("vStatus").replaceChildren(...["전체", ...STATUSES].map(s => {
    const b = el("button", null, `${s} ${counts[s]}`); b.setAttribute("aria-pressed", vFilter.status === s);
    b.onclick = () => { vFilter.status = s; renderVendors(); };
    return b;
  }));
  const list = filterVendors(vendors, vFilter);
  const canCompare = vFilter.cat !== "전체" && list.length >= 2;
  $("vCompareBtn").hidden = !canCompare;
  $("vCompareBtn").setAttribute("aria-pressed", vCompareOn && canCompare);
  $("vCompareBtn").textContent = vCompareOn && canCompare ? "목록으로 보기" : "나란히 비교";
  $("vCompare").hidden = !(vCompareOn && canCompare);
  $("vList").hidden = vCompareOn && canCompare;
  if (vCompareOn && canCompare) renderCompare(list);
  $("vList").replaceChildren(...(list.length ? list.map(vendorRow) : [el("li", "empty",
    vendors.length ? "조건에 맞는 업체가 없어요" : "상담받은 업체를 + 버튼으로 추가해 두면 견적을 나란히 비교할 수 있어요")]));
}
$("vCompareBtn").onclick = () => { vCompareOn = !vCompareOn; renderVendors(); };

function renderCompare(list){
  const table = el("table", "cmp"), head = el("tr");
  head.append(el("th", "rh", ""));
  for (const v of list) { const th = el("th"), b = el("button", "link", v.name); b.onclick = () => openVendor(v); th.append(b); head.append(th); }
  const thead = el("thead"); thead.append(head);
  const tbody = el("tbody");
  const addRow = (label, cell) => { const tr = el("tr"); tr.append(el("th", "rh", label)); for (const v of list) { const td = el("td"); const c = cell(v); typeof c === "string" ? (td.textContent = c) : td.append(c); tr.append(td); } tbody.append(tr); };
  addRow("상태", v => stPill(statusOf(v)));
  const quotes = list.map(v => Number(v.quote) || 0).filter(Boolean), low = quotes.length ? Math.min(...quotes) : null;
  addRow("견적 (만원)", v => { const q = Number(v.quote) || 0; const s = el("span", q && q === low && quotes.length > 1 ? "best" : null, q ? won(q) : "–"); return s; });
  for (const inc of compareIncludes(list, vFilter.cat)) addRow(inc, v => (v.includes || []).includes(inc) ? el("span", "yes", "포함") : el("span", "no", "–"));
  addRow("연락처", v => v.contact || "–");
  addRow("메모", v => v.memo ? (v.memo.length > 60 ? v.memo.slice(0, 60) + "…" : v.memo) : "–");
  table.append(thead, tbody);
  $("vCompare").replaceChildren(table);
}

// editor: same form, mounted in a bottom sheet (phone) or a push drawer (>=768px)
CATS.forEach(c => $("vCat").append(new Option(c, c)));
function renderIncludes(checked){
  const cat = $("vCat").value, all = [...new Set([...(INCLUDE_PRESETS[cat] || []), ...checked])];
  $("vInc").querySelectorAll("label").forEach(l => l.remove());
  all.forEach((x, k) => {
    const l = el("label"), i = document.createElement("input");
    i.type = "checkbox"; i.value = x; i.checked = checked.includes(x); i.id = `inc-${k}`;
    l.append(i, el("span", null, x)); $("vInc").append(l);
  });
  if (!all.length) $("vInc").append(el("label", "none", "이 분류는 기본 항목이 없어요. 아래에 직접 추가하세요."));
}
const readIncludes = () => [...$("vInc").querySelectorAll("input:checked")].map(i => i.value);
function syncCall(){
  const tel = telOf($("vContact").value), a = $("vCall");
  a.hidden = !tel; if (tel) { a.href = `tel:${tel}`; a.textContent = `전화 걸기 ${tel}`; }
}
function renderVHist(){
  const v = vendors.find(x => x.id === vEditing), t = ms(v?.updatedAt);
  $("vHist").hidden = !v?.updatedBy || !t;
  if (v?.updatedBy && t) $("vHist").textContent = `마지막 수정: ${nameOf(v.updatedBy)} · ${ago(t)}`;
}
function openVendor(v){
  vEditing = v ? v.id : null;
  $("vTitle").textContent = v ? "업체 정보" : "새 업체";
  $("vName").value = v?.name || ""; $("vCat").value = v ? catOf(v) : (vFilter.cat !== "전체" ? vFilter.cat : "스드메");
  $("vQuote").value = v?.quote || ""; $("vContact").value = v?.contact || ""; $("vMemo").value = v?.memo || ""; $("vIncText").value = "";
  segment($("vSt"), "vSt", STATUSES.map(s => [s, s]), v ? statusOf(v) : "검토");
  renderIncludes(v?.includes || []); syncCall(); renderVHist();
  $("vDel").hidden = !v;
  if (wide.matches) {
    $("vpanel").append($("vf")); $("vpanel").hidden = false; document.body.classList.add("pushed");
    renderVendors(); $("vName").focus();
  } else {
    if ($("vsheet").open) $("vsheet").close();
    $("vsheet").append($("vf")); $("vsheet").showModal(); $("vsheet").scrollTop = 0;
  }
}
function closeVendor(){
  if ($("vsheet").open) { $("vsheet").close(); return; } // its close event comes back here
  const wasOpen = !$("vpanel").hidden;
  $("vpanel").hidden = true; document.body.classList.remove("pushed");
  $("vformHome").append($("vf"));
  if (vEditing !== null || wasOpen) { vEditing = null; renderVendors(); }
}
$("vsheet").addEventListener("close", closeVendor);
$("vpanel").addEventListener("keydown", e => { if (e.key === "Escape") closeVendor(); });
$("vX").onclick = $("vCancel").onclick = closeVendor;
$("vCat").onchange = () => renderIncludes(readIncludes());
$("vContact").oninput = syncCall;
$("vIncAdd").onclick = () => {
  const x = $("vIncText").value.trim(); if (!x) return;
  renderIncludes([...new Set([...readIncludes(), x])]); $("vIncText").value = "";
};
$("vIncText").onkeydown = e => { if (e.key === "Enter") { e.preventDefault(); $("vIncAdd").click(); } };
$("vf").onsubmit = e => {
  e.preventDefault();
  const data = { name: $("vName").value.trim(), cat: $("vCat").value, quote: Number($("vQuote").value) || 0,
    status: $("vSt").querySelector("input:checked")?.value || "검토", contact: $("vContact").value.trim(),
    includes: readIncludes().slice(0, 30), memo: $("vMemo").value.trim() };
  if (!data.name) return;
  const prev = vendors.find(v => v.id === vEditing);
  closeVendor();
  write(() => prev ? store.vset(prev.id, data) : store.vadd(data));
  snack(prev ? "업체 정보를 저장했어요" : "업체를 추가했어요");
};
$("vDel").onclick = () => {
  const v = vendors.find(x => x.id === vEditing); if (!v) return;
  $("cTitle").textContent = "이 업체를 삭제할까요?"; $("cMsg").textContent = `"${v.name}"`;
  $("confirm").showModal();
  $("cYes").onclick = () => {
    $("confirm").close(); closeVendor();
    write(() => store.vremove(v.id));
    snack("업체를 삭제했어요", () => write(() => store.vset(v.id, strip(v))));
  };
};

// ---------- auth + data ----------
function setSignedIn(user){
  signedIn = !!user; me = user?.uid || null;
  $("login").hidden = signedIn; $("homeBody").hidden = !signedIn; $("tabbar").hidden = !signedIn; $("menuBtn").hidden = !signedIn;
  $("who").textContent = user?.email || "";
  if (!user && $("drawer").open) $("drawer").close();
  route();
}

// shortcut: ?demo on localhost renders sample rows without Firebase, for layout checks only.
if (/^(localhost|127\.0\.0\.1)$/.test(location.hostname) && new URLSearchParams(location.search).has("demo")) {
  const t = startOfDay(), iso = n => new Date(t.getTime() + n * 864e5 + 12 * 36e5).toISOString().slice(0, 10), now = Date.now();
  users = { me: { name: "민용" }, gf: { name: "지은" } };
  const mem = new Map([["a", { title: "스드메 업체 상담·계약", cat: "스드메", due: iso(-3), cost: 350, owner: "both", commentCount: 2, payments: [{ label: "계약금", amount: 50, due: iso(5) }], updatedBy: "gf", updatedAt: now - 2 * 36e5 }],
    ["b", { title: "본식 스냅 계약", cat: "본식", due: iso(2), owner: "gf" }],
    ["c", { title: "웨딩링 매장 투어", cat: "웨딩링", due: iso(20), cost: 400, memo: "x", owner: "me" }], ["d", { title: "신혼여행지 정하기", cat: "신혼여행", due: iso(80) }],
    ["e", { title: "더세인트웨딩 예약", cat: "예식장", due: iso(-1), done: true, cost: 2500, updatedBy: "gf", updatedAt: now - 864e5, payments: [{ label: "계약금", amount: 100, due: iso(-1), paid: true }, { label: "잔금", amount: 2400, due: iso(300) }] }], ["f", { title: "혼수 리스트 작성", cat: "혼수·신혼집" }]]);
  const cm = { a: [{ by: "gf", text: "아이웨딩이랑 다이렉트 견적 둘 다 받아보자", at: now - 3 * 36e5 }, { by: "me", text: "토요일 상담 예약했어", at: now - 2 * 36e5 }] };
  let watch = null;
  const stamp = d => ({ ...d, updatedBy: me, updatedAt: Date.now() });
  const sync = () => { items = [...mem].map(([id, d]) => ({ id, ...d })); render(); };
  store = { update: async (id, d) => { mem.set(id, stamp({ ...mem.get(id), ...d })); sync(); }, set: async (id, d) => { mem.set(id, stamp(d)); sync(); },
    add: async d => { mem.set(String(Date.now()), stamp(d)); sync(); }, remove: async id => { mem.delete(id); sync(); },
    watchComments: (id, cb) => { watch = () => cb(cm[id] || []); watch(); return () => { watch = null; }; },
    addComment: async (id, text) => { (cm[id] ||= []).push({ by: me, text, at: Date.now() }); const it = mem.get(id); mem.set(id, { ...it, commentCount: (it.commentCount || 0) + 1 }); sync(); watch?.(); } };
  const ph = {}; let pwatch = null;
  const bump = (id, n) => { const it = mem.get(id); mem.set(id, { ...it, photoCount: Math.max(0, (it.photoCount || 0) + n) }); sync(); pwatch?.(); };
  Object.assign(store, {
    watchPhotos: (id, cb) => { pwatch = () => cb(ph[id] || []); pwatch(); return () => { pwatch = null; }; },
    addPhoto: async (id, data) => { (ph[id] ||= []).push({ id: "p" + Date.now() + Math.random(), by: me, data, at: Date.now() }); bump(id, 1); },
    removePhoto: async (id, pid) => { ph[id] = (ph[id] || []).filter(p => p.id !== pid); bump(id, -1); } });
  const vm = new Map([
    ["v1", { name: "A스튜디오 패키지", cat: "스드메", status: "문의", quote: 380, contact: "010-1234-5678 김실장", includes: ["스튜디오 촬영", "원본 전체", "앨범", "촬영 드레스", "본식 드레스", "본식 메이크업"], memo: "헬퍼 추가 20만원, 혼주 메이크업 별도" }],
    ["v2", { name: "B웨딩 다이렉트", cat: "스드메", status: "검토", quote: 320, includes: ["스튜디오 촬영", "수정본", "촬영 드레스", "본식 드레스"], memo: "원본 추가 33만원" }],
    ["v3", { name: "C스냅", cat: "본식", status: "계약", quote: 120, contact: "카톡 csnap", includes: ["사진", "원본 전체", "2인 촬영"], updatedBy: "gf", updatedAt: now - 5 * 36e5 }]]);
  const vsync = () => { vendors = [...vm].map(([id, d]) => ({ id, ...d })); render(); };
  Object.assign(store, { vset: async (id, d) => { vm.set(id, stamp(d)); vsync(); }, vadd: async d => { vm.set("v" + Date.now(), stamp(d)); vsync(); }, vremove: async id => { vm.delete(id); vsync(); } });
  setSignedIn({ uid: "me", email: "demo@example.com" }); sync(); vsync();
} else {
  const app = initializeApp(firebaseConfig), auth = getAuth(app), fs = getFirestore(app);
  const ref = id => doc(fs, "items", id);
  const stamp = d => ({ ...d, updatedBy: me, updatedAt: serverTimestamp() });
  store = {
    update: (id, d) => updateDoc(ref(id), stamp(d)), set: (id, d) => setDoc(ref(id), stamp(d)),
    add: d => addDoc(collection(fs, "items"), stamp(d)), remove: id => deleteDoc(ref(id)),
    watchComments: (id, cb) => onSnapshot(query(collection(fs, "items", id, "comments"), orderBy("at")),
      s => cb(s.docs.map(d => d.data())), () => cb([])),
    addComment: async (id, text) => {
      await addDoc(collection(fs, "items", id, "comments"), { by: me, text, at: serverTimestamp() });
      await updateDoc(ref(id), { commentCount: increment(1) });
    },
    watchPhotos: (id, cb) => onSnapshot(query(collection(fs, "items", id, "photos"), orderBy("at")),
      s => cb(s.docs.map(d => ({ id: d.id, ...d.data() }))), () => cb([])),
    addPhoto: async (id, data) => {
      await addDoc(collection(fs, "items", id, "photos"), { by: me, data, at: serverTimestamp() });
      await updateDoc(ref(id), { photoCount: increment(1) });
    },
    removePhoto: async (id, pid) => {
      await deleteDoc(doc(fs, "items", id, "photos", pid));
      await updateDoc(ref(id), { photoCount: increment(-1) });
    },
    vset: (id, d) => setDoc(doc(fs, "vendors", id), stamp(d)), vadd: d => addDoc(collection(fs, "vendors"), stamp(d)),
    vremove: id => deleteDoc(doc(fs, "vendors", id)),
  };
  $("loginBtn").onclick = () => signInWithPopup(auth, new GoogleAuthProvider()).catch(e => { $("status").textContent = `로그인하지 못했어요 (${e.code}).`; $("status").hidden = false; });
  $("logoutBtn").onclick = () => signOut(auth);
  let unsubs = [];
  onAuthStateChanged(auth, user => {
    unsubs.forEach(u => u()); unsubs = []; items = []; users = {}; vendors = [];
    setSignedIn(user); render();
    if (!user) return;
    // Stores only a display name so the partner sees "지은 완료" instead of an id.
    setDoc(doc(fs, "users", user.uid), { name: user.displayName || user.email.split("@")[0] }, { merge: true }).catch(() => {});
    const denied = e => {
      $("status").textContent = e.code === "permission-denied" ? `${user.email} 계정은 접근 권한이 없어요.` : "목록을 불러오지 못했어요. 새로고침해 주세요.";
      $("status").hidden = false;
    };
    unsubs.push(onSnapshot(collection(fs, "users"), snap => {
      users = Object.fromEntries(snap.docs.map(d => [d.id, d.data()])); render();
    }, () => {}));
    unsubs.push(onSnapshot(collection(fs, "items"), snap => {
      $("status").hidden = true;
      items = snap.docs.map(d => ({ id: d.id, ...d.data() })).filter(i => typeof i.title === "string");
      render();
    }, denied));
    unsubs.push(onSnapshot(collection(fs, "vendors"), snap => {
      vendors = snap.docs.map(d => ({ id: d.id, ...d.data() })).filter(v => typeof v.name === "string");
      render();
    }, denied));
  });
}
render(); route();
