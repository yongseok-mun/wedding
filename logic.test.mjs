import { test } from "node:test";
import assert from "node:assert/strict";
import { bucket, group, summary, openCountByCat, budgetByCat } from "./logic.js";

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
  assert.deepEqual(budgetByCat(items), [{ c: "스드메", total: 350, paid: 50 }]);
});
