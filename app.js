import { firebaseConfig } from "./firebase-config.js";
import { initializeApp } from "https://www.gstatic.com/firebasejs/10.12.2/firebase-app.js";
import { getAuth, GoogleAuthProvider, signInWithPopup, signOut, onAuthStateChanged } from "https://www.gstatic.com/firebasejs/10.12.2/firebase-auth.js";
import { getFirestore, collection, doc, onSnapshot, addDoc, setDoc, updateDoc, deleteDoc } from "https://www.gstatic.com/firebasejs/10.12.2/firebase-firestore.js";
import { CATS, BUCKETS, startOfDay, dayDiff, catOf, costOf, group, summary, openCountByCat, budgetByCat } from "./logic.js";

const WEDDING = new Date(2027, 9, 17);
const VIEWS = ["home", "todo", "budget"];
const $ = id => document.getElementById(id);
const won = n => (Number(n) || 0).toLocaleString("ko-KR");
function el(tag, cls, text){ const e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; }

let items = [], filter = "전체", editing = null, signedIn = false, pendingScroll = null, store = null;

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
  syncAppbar();
  if (pendingScroll && v === "todo") { const t = $("g-" + pendingScroll); pendingScroll = null; if (t) requestAnimationFrame(() => t.scrollIntoView()); }
  else window.scrollTo(0, 0);
}
addEventListener("hashchange", route);
document.querySelectorAll(".stat").forEach(b => b.onclick = () => {
  const go = b.dataset.go;
  if (go === "budget") { location.hash = "#budget"; return; }
  filter = "전체"; render(); pendingScroll = go;
  location.hash === "#todo" ? route() : (location.hash = "#todo");
});

// ---------- rendering ----------
function row(it, today){
  const li = el("li", it.done ? "done" : null);
  const cb = document.createElement("input"); cb.type = "checkbox"; cb.checked = !!it.done;
  cb.setAttribute("aria-label", `${it.title} 완료`);
  cb.onchange = () => toggleDone(it, cb.checked);
  const btn = el("button", "item"); btn.onclick = () => openSheet(it);
  btn.append(el("span", "t", it.title));
  const m = el("span", "meta"); m.append(el("span", "cat", catOf(it)));
  if (it.due) {
    const d = dayDiff(it.due, today), md = it.due.slice(5).replace("-", "/");
    const cls = it.done ? null : d < 0 ? "late" : d < 7 ? "soon" : null;
    m.append(el("span", cls, it.done ? md : d < 0 ? `${md} · ${-d}일 지남` : d === 0 ? `${md} · 오늘` : `${md} · D-${d}`));
  }
  if (it.memo) m.append(el("span", null, "메모"));
  btn.append(m);
  li.append(cb, btn);
  if (costOf(it)) li.append(el("span", "cost", won(it.cost)));
  return li;
}
const listOf = (rows, emptyText) => { const ul = el("ul", "list"); ul.append(...(rows.length ? rows : [el("li", "empty", emptyText)])); return ul; };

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
  const shown = filter === "전체" ? items : items.filter(i => catOf(i) === filter);
  const g = group(shown, today);
  const blocks = BUCKETS.filter(([k]) => g[k].length).map(([k, label]) => {
    const wrap = el(k === "done" ? "details" : "section", "grp"); wrap.id = "g-" + k;
    const h = el(k === "done" ? "summary" : "h3", `gh ${k}`); h.append(label + " ", el("span", "n", g[k].length));
    wrap.append(h, listOf(g[k].map(i => row(i, today))));
    return wrap;
  });
  $("groups").replaceChildren(...(blocks.length ? blocks : [listOf([], items.length ? "이 분류에는 할 일이 없어요" : "아직 할 일이 없어요. + 버튼으로 추가하세요")]));

  // budget
  const sums = budgetByCat(items), max = Math.max(1, ...sums.map(x => x.total));
  $("budget").replaceChildren(...(sums.length ? sums.map(x => {
    const li = el("li", "brow"), bar = el("div", "bar"), i = el("i"); i.style.width = `${x.total / max * 100}%`; bar.append(i);
    li.append(el("span", null, x.c), el("span", "n", `${won(x.paid)} / ${won(x.total)}`), bar); return li;
  }) : [el("li", "empty", "할 일에 금액을 넣으면 여기 모여요")]));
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

// ---------- bottom sheet ----------
CATS.forEach(c => $("fCat").append(new Option(c, c)));
function openSheet(it){
  editing = it ? it.id : null;
  $("sheetTitle").textContent = it ? "할 일 수정" : "새 할 일";
  $("fTitle").value = it?.title || ""; $("fCat").value = it ? catOf(it) : (filter !== "전체" ? filter : "기타");
  $("fDue").value = it?.due || ""; $("fCost").value = it?.cost || ""; $("fMemo").value = it?.memo || "";
  $("fDel").hidden = !it;
  $("sheet").showModal();
}
$("addBtn").onclick = () => openSheet(null);
$("fCancel").onclick = () => $("sheet").close();
$("sheet").addEventListener("click", e => { if (e.target === $("sheet")) $("sheet").close(); }); // tap on backdrop
$("f").onsubmit = e => {
  e.preventDefault();
  const data = { title: $("fTitle").value.trim(), cat: $("fCat").value, due: $("fDue").value, cost: Number($("fCost").value) || 0, memo: $("fMemo").value.trim() };
  if (!data.title) return;
  const prev = items.find(i => i.id === editing);
  $("sheet").close();
  write(() => prev ? store.set(prev.id, { ...data, done: !!prev.done }) : store.add({ ...data, done: false }));
  snack(prev ? "저장했어요" : "추가했어요");
};

// drag the handle down to close
{
  const h = $("handle"), sh = $("sheet"); let y0 = null, dy = 0;
  h.onpointerdown = e => { y0 = e.clientY; dy = 0; h.setPointerCapture(e.pointerId); sh.style.transition = "none"; };
  h.onpointermove = e => { if (y0 == null) return; dy = Math.max(0, e.clientY - y0); sh.style.transform = `translateY(${dy}px)`; };
  h.onpointerup = h.onpointercancel = () => {
    if (y0 == null) return; y0 = null; sh.style.transition = "transform .2s";
    if (dy > 90) sh.close();
    sh.style.transform = "";
  };
}

// ---------- delete confirm modal + undo ----------
$("fDel").onclick = () => {
  const it = items.find(i => i.id === editing); if (!it) return;
  $("cMsg").textContent = `"${it.title}"`;
  $("confirm").showModal();
  $("cYes").onclick = () => {
    $("confirm").close(); $("sheet").close();
    write(() => store.remove(it.id));
    snack("삭제했어요", () => write(() => store.set(it.id, strip(it))));
  };
};
$("cNo").onclick = () => $("confirm").close();

// ---------- auth + data ----------
function setSignedIn(user){
  signedIn = !!user;
  $("login").hidden = signedIn; $("homeBody").hidden = !signedIn; $("tabbar").hidden = !signedIn;
  $("who").textContent = user?.email || "";
  route();
}

// shortcut: ?demo on localhost renders sample rows without Firebase, for layout checks only.
if (/^(localhost|127\.0\.0\.1)$/.test(location.hostname) && new URLSearchParams(location.search).has("demo")) {
  const t = startOfDay(), iso = n => new Date(t.getTime() + n * 864e5 + 12 * 36e5).toISOString().slice(0, 10);
  const mem = new Map([["a", { title: "스드메 업체 상담·계약", cat: "스드메", due: iso(-3), cost: 350 }], ["b", { title: "본식 스냅 계약", cat: "본식", due: iso(2) }],
    ["c", { title: "웨딩링 매장 투어", cat: "웨딩링", due: iso(20), cost: 400, memo: "x" }], ["d", { title: "신혼여행지 정하기", cat: "신혼여행", due: iso(80) }],
    ["e", { title: "더세인트웨딩 예약", cat: "예식장", due: iso(-1), done: true }], ["f", { title: "혼수 리스트 작성", cat: "혼수·신혼집" }]]);
  const sync = () => { items = [...mem].map(([id, d]) => ({ id, ...d })); render(); };
  store = { update: async (id, d) => { mem.set(id, { ...mem.get(id), ...d }); sync(); }, set: async (id, d) => { mem.set(id, d); sync(); },
    add: async d => { mem.set(String(Date.now()), d); sync(); }, remove: async id => { mem.delete(id); sync(); } };
  setSignedIn({ email: "demo@example.com" }); sync();
} else {
  const app = initializeApp(firebaseConfig), auth = getAuth(app), fs = getFirestore(app);
  const ref = id => doc(fs, "items", id);
  store = {
    update: (id, d) => updateDoc(ref(id), d), set: (id, d) => setDoc(ref(id), d),
    add: d => addDoc(collection(fs, "items"), d), remove: id => deleteDoc(ref(id)),
  };
  $("loginBtn").onclick = () => signInWithPopup(auth, new GoogleAuthProvider()).catch(e => { $("status").textContent = `로그인하지 못했어요 (${e.code}).`; $("status").hidden = false; });
  $("logoutBtn").onclick = () => signOut(auth);
  let unsub = null;
  onAuthStateChanged(auth, user => {
    unsub?.(); unsub = null; items = []; render();
    setSignedIn(user);
    if (!user) return;
    unsub = onSnapshot(collection(fs, "items"), snap => {
      $("status").hidden = true;
      items = snap.docs.map(d => ({ id: d.id, ...d.data() })).filter(i => typeof i.title === "string");
      render();
    }, e => {
      $("status").textContent = e.code === "permission-denied" ? `${user.email} 계정은 접근 권한이 없어요.` : "목록을 불러오지 못했어요. 새로고침해 주세요.";
      $("status").hidden = false;
    });
  });
}
render(); route();
