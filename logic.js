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

export const budgetByCat = items => CATS.map(c => {
  const xs = items.filter(i => catOf(i) === c);
  return { c, total: xs.reduce((s, i) => s + costOf(i), 0), paid: xs.filter(i => i.done).reduce((s, i) => s + costOf(i), 0) };
}).filter(s => s.total);
