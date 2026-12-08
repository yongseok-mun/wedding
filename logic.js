// Pure functions (no DOM, no Firebase) so they can be tested with `node --test`.
export const CATS = ["예식장","스드메","웨딩링","신혼여행","예복·한복","청첩장","본식","혼수·신혼집","기타"];
export const BUCKETS = [["late","기한 지남"],["week","7일 안"],["month","30일 안"],["later","나중에"],["done","완료"]];

export const startOfDay = (d = new Date()) => new Date(d.getFullYear(), d.getMonth(), d.getDate());
export const dayDiff = (iso, today) => Math.round((new Date(iso + "T00:00:00") - today) / 864e5);
export const catOf = i => CATS.includes(i.cat) ? i.cat : "기타";
export const costOf = i => Number(i.cost) || 0;

export function bucket(item, today){
  if (item.done) return "done";
  if (!item.due) return "later";
  const d = dayDiff(item.due, today);
  return d < 0 ? "late" : d < 7 ? "week" : d < 30 ? "month" : "later";
}

const byDue = (a, b) => (a.due || "9999").localeCompare(b.due || "9999") || String(a.title).localeCompare(String(b.title));

export function group(items, today){
  const g = Object.fromEntries(BUCKETS.map(([k]) => [k, []]));
  for (const i of items) g[bucket(i, today)].push(i);
  for (const k in g) g[k].sort(byDue);
  return g;
}

export function summary(items, today){
  const g = group(items, today);
  return {
    total: items.length, done: g.done.length, late: g.late.length, week: g.week.length,
    todoBadge: g.late.length + g.week.length,
    cost: items.reduce((s, i) => s + costOf(i), 0),
    upcoming: [...g.late, ...g.week, ...g.month, ...g.later].slice(0, 3),
  };
}

export const openCountByCat = items =>
  Object.fromEntries(CATS.map(c => [c, items.filter(i => !i.done && catOf(i) === c).length]));

// owner: a user's uid, "both", or empty (unassigned). Filter values: all | me | partner | both | none
export function ownerKind(owner, me){
  if (!owner) return "none";
  if (owner === "both") return "both";
  return owner === me ? "me" : "partner";
}

export function applyFilters(items, { cat = "전체", owner = "all", hideDone = false } = {}, me){
  return items.filter(i => (cat === "전체" || catOf(i) === cat)
    && (owner === "all" || ownerKind(i.owner, me) === owner)
    && !(hideDone && i.done));
}

export function ago(ms, now = Date.now()){
  if (!ms) return "";
  const m = Math.floor((now - ms) / 6e4);
  if (m < 1) return "방금";
  if (m < 60) return `${m}분 전`;
  if (m < 60 * 24) return `${Math.floor(m / 60)}시간 전`;
  if (m < 60 * 24 * 30) return `${Math.floor(m / 1440)}일 전`;
  const d = new Date(ms); return `${d.getMonth() + 1}/${d.getDate()}`;
}

// Money model (만원): cost = 예상 금액. A done item counts as 확정(contracted).
// payments = [{label, amount, due, paid}] split of what must actually be paid (계약금/중도금/잔금).
const pays = i => Array.isArray(i.payments) ? i.payments : [];
const sum = (xs, f) => xs.reduce((s, x) => s + (Number(f(x)) || 0), 0);
const paidOf = i => sum(pays(i).filter(p => p.paid), p => p.amount);

export function budgetTotals(items){
  const confirmed = sum(items.filter(i => i.done), costOf), paid = sum(items, paidOf);
  return { estimate: sum(items, costOf), confirmed, paid, remain: Math.max(0, confirmed - paid) };
}

export const budgetByCat = items => CATS.map(c => {
  const xs = items.filter(i => catOf(i) === c), t = budgetTotals(xs);
  return { c, estimate: t.estimate, confirmed: t.confirmed, paid: t.paid };
}).filter(s => s.estimate || s.paid);

// Every payment line, unpaid first by due date (undated last), then paid ones.
export function paymentList(items, today){
  const out = [];
  for (const i of items) pays(i).forEach((p, idx) => out.push({
    itemId: i.id, idx, title: i.title, cat: catOf(i), label: p.label || "납부", amount: Number(p.amount) || 0,
    due: p.due || "", paid: !!p.paid, days: p.due ? dayDiff(p.due, today) : null,
  }));
  const key = p => (p.paid ? "1" : "0") + (p.due || "9999");
  return out.sort((a, b) => key(a).localeCompare(key(b)) || a.title.localeCompare(b.title));
}

// Unpaid payments that are overdue or due within 14 days.
export const paymentBadge = (items, today) => paymentList(items, today).filter(p => !p.paid && p.days != null && p.days < 14).length;

// ---------- vendors ----------
// vendor = { name, cat, status, contact, quote (만원), includes: [string], memo }
export const STATUSES = ["검토", "문의", "계약"];
export const INCLUDE_PRESETS = {
  "스드메": ["스튜디오 촬영", "원본 전체", "수정본", "앨범", "액자", "촬영 드레스", "본식 드레스", "헬퍼", "촬영 메이크업", "본식 메이크업", "혼주 메이크업"],
  "본식": ["사진", "영상", "원본 전체", "앨범", "2인 촬영"],
  "웨딩링": ["각인", "사이즈 수정", "케이스"],
  "신혼여행": ["항공", "숙소", "픽업", "가이드"],
};
export const statusOf = v => STATUSES.includes(v.status) ? v.status : "검토";

// 계약 first, then 문의, then 검토; cheaper quote first (no quote last), then name.
export function sortVendors(vs){
  const rank = v => 2 - STATUSES.indexOf(statusOf(v));
  const q = v => Number(v.quote) > 0 ? Number(v.quote) : Infinity;
  return [...vs].sort((a, b) => rank(a) - rank(b) || q(a) - q(b) || String(a.name).localeCompare(String(b.name)));
}

export const filterVendors = (vs, { cat = "전체", status = "전체" } = {}) =>
  sortVendors(vs.filter(v => (cat === "전체" || catOf(v) === cat) && (status === "전체" || statusOf(v) === status)));

export const vendorCounts = vs => Object.fromEntries(["전체", ...STATUSES].map(s => [s, s === "전체" ? vs.length : vs.filter(v => statusOf(v) === s).length]));

// Rows for a side-by-side comparison: union of includes across vendors, presets first.
export function compareIncludes(vs, cat){
  const all = new Set(INCLUDE_PRESETS[cat] || []);
  vs.forEach(v => (v.includes || []).forEach(x => all.add(x)));
  return [...all].filter(x => vs.some(v => (v.includes || []).includes(x)));
}

// Photos are shrunk on the phone and stored inside Firestore (no Storage bucket needed).
export const PHOTO_MAX = 900000; // data-URL chars; Firestore docs cap at 1 MiB
export function fitSize(w, h, max){
  const k = Math.min(1, max / Math.max(w, h));
  return [Math.round(w * k), Math.round(h * k)];
}
