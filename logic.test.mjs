import { test } from "node:test";
import assert from "node:assert/strict";
import { bucket, group, summary, openCountByCat, budgetByCat, ownerKind, applyFilters, ago, budgetTotals, paymentList, paymentBadge } from "./logic.js";

test("owner kinds and filters", () => {
  assert.equal(ownerKind("u1", "u1"), "me");
  assert.equal(ownerKind("u2", "u1"), "partner");
  assert.equal(ownerKind("both", "u1"), "both");
  assert.equal(ownerKind(undefined, "u1"), "none");
  const items = [
    { title: "a", owner: "u1", cat: "스드메" }, { title: "b", owner: "u2", cat: "스드메", done: true },
    { title: "c", owner: "both", cat: "웨딩링" }, { title: "d" },
  ];
  const t = (f) => applyFilters(items, f, "u1").map(i => i.title).join("");
  assert.equal(t({}), "abcd");
  assert.equal(t({ owner: "me" }), "a");
  assert.equal(t({ owner: "partner" }), "b");
  assert.equal(t({ owner: "none" }), "d");
  assert.equal(t({ cat: "스드메", hideDone: true }), "a");
});

test("ago", () => {
  const now = new Date(2027, 0, 10, 12).getTime();
  assert.equal(ago(0, now), "");
  assert.equal(ago(now - 30e3, now), "방금");
  assert.equal(ago(now - 5 * 6e4, now), "5분 전");
  assert.equal(ago(now - 3 * 36e5, now), "3시간 전");
  assert.equal(ago(now - 2 * 864e5, now), "2일 전");
  assert.equal(ago(new Date(2026, 10, 3).getTime(), now), "11/3");
});

const today = new Date(2026, 11, 31); // Dec 31: month/year boundary

test("bucket boundaries", () => {
  assert.equal(bucket({ due: "2026-12-30" }, today), "late");
  assert.equal(bucket({ due: "2026-12-31" }, today), "week");   // today
  assert.equal(bucket({ due: "2027-01-06" }, today), "week");   // +6
  assert.equal(bucket({ due: "2027-01-07" }, today), "month");  // +7
  assert.equal(bucket({ due: "2027-01-29" }, today), "month");  // +29
  assert.equal(bucket({ due: "2027-01-30" }, today), "later");  // +30
  assert.equal(bucket({ due: "" }, today), "later");
  assert.equal(bucket({ due: "2026-01-01", done: true }, today), "done");
});

test("group sorts by due, undated last", () => {
  const g = group([{ title: "b" }, { title: "a", due: "2027-03-01" }, { title: "c", due: "2027-02-01" }], today);
  assert.deepEqual(g.later.map(i => i.title), ["c", "a", "b"]);
});

test("summary and budget", () => {
  const items = [
    { title: "x", due: "2026-12-01", cat: "스드메", cost: 300 },
    { title: "y", due: "2027-01-02", cat: "스드메", cost: "50", done: true },
    { title: "z", due: "2027-01-03", cat: "없는분류" },
  ];
  const s = summary(items, today);
  assert.deepEqual([s.total, s.done, s.late, s.week, s.todoBadge, s.cost], [3, 1, 1, 1, 2, 350]);
  assert.deepEqual(s.upcoming.map(i => i.title), ["x", "z"]);
  assert.equal(openCountByCat(items)["기타"], 1);
});

test("budget totals and payments", () => {
  const items = [
    { id: "a", title: "스드메", cat: "스드메", cost: 300, done: true, payments: [
      { label: "계약금", amount: 50, due: "2026-12-20", paid: true },
      { label: "잔금", amount: 250, due: "2027-01-10" }] },
    { id: "b", title: "반지", cat: "웨딩링", cost: "400" },
    { id: "c", title: "스냅", cat: "본식", cost: 100, done: true, payments: [{ amount: "30", due: "2026-12-29" }, { amount: 10 }] },
  ];
  assert.deepEqual(budgetTotals(items), { estimate: 800, confirmed: 400, paid: 50, remain: 350 });
  assert.deepEqual(budgetByCat(items).map(x => [x.c, x.estimate, x.confirmed, x.paid]),
    [["스드메", 300, 300, 50], ["웨딩링", 400, 0, 0], ["본식", 100, 100, 0]]);
  const list = paymentList(items, today);
  assert.deepEqual(list.map(p => [p.itemId, p.label, p.days, p.paid]),
    [["c", "납부", -2, false], ["a", "잔금", 10, false], ["c", "납부", null, false], ["a", "계약금", -11, true]]);
  assert.equal(paymentBadge(items, today), 2);
  assert.deepEqual(budgetTotals([]), { estimate: 0, confirmed: 0, paid: 0, remain: 0 });
});

import { sortVendors, filterVendors, vendorCounts, compareIncludes, statusOf } from "./logic.js";
test("vendors", () => {
  const vs = [
    { name: "B스튜디오", cat: "스드메", status: "검토", quote: 300, includes: ["앨범", "커스텀"] },
    { name: "A스튜디오", cat: "스드메", status: "계약", quote: 400, includes: ["앨범", "원본 전체"] },
    { name: "C", cat: "스드메", status: "문의" },
    { name: "D", cat: "스드메", status: "문의", quote: 250 },
    { name: "링", cat: "웨딩링", status: "이상한값" },
  ];
  assert.equal(statusOf(vs[4]), "검토");
  assert.deepEqual(sortVendors(vs).map(v => v.name), ["A스튜디오", "D", "C", "B스튜디오", "링"]);
  assert.deepEqual(filterVendors(vs, { cat: "스드메", status: "문의" }).map(v => v.name), ["D", "C"]);
  assert.deepEqual(vendorCounts(vs), { 전체: 5, 검토: 2, 문의: 2, 계약: 1 });
  assert.deepEqual(compareIncludes(vs.slice(0, 2), "스드메"), ["원본 전체", "앨범", "커스텀"]);
});

import { fitSize } from "./logic.js";
test("photo resize keeps aspect, never upscales", () => {
  assert.deepEqual(fitSize(4032, 3024, 1280), [1280, 960]);
  assert.deepEqual(fitSize(3024, 4032, 1280), [960, 1280]);
  assert.deepEqual(fitSize(800, 600, 1280), [800, 600]);
});
