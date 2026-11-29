// 何日もある予定のまとまりと、準備のタスクのひもづけ先（D44）。アプリ（src/plans.ts）と MCP（supabase/functions/mcp/logic.ts）が同じ答えになるか。
// 実行: node --test "tests/*.test.mjs"
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { planGroup, planAnchorId, planChoices } from '../src/plans.ts'; // Node が型を消して読む（D17）
import { planGroupOf } from '../supabase/functions/mcp/logic.ts';

const plan = (id, title, start, end = start, position = 0) => ({ id, title, start_date: start, end_date: end, position });
// 3日の旅行（D40 で日ごとに分かれた予定。並びはばらばら）・とびとびの休み・前からある連続の予定・同じ日の同じタイトル・月をまたぐまとまり
const PLANS = [
  plan('t2', '旅行', '2026-12-02', '2026-12-02', 5),
  plan('t1', '旅行', '2026-12-01', '2026-12-01', 6),
  plan('t3', ' 旅行 ', '2026-12-03', '2026-12-03', 7),
  plan('x', '飲み会', '2026-12-02'),
  plan('h1', '休み', '2026-12-10'),
  plan('h2', '休み', '2026-12-12'),
  plan('r', '合宿', '2026-12-20', '2026-12-22'),
  plan('r2', '合宿', '2026-12-23'),
  plan('d1', '歯医者', '2026-12-15', '2026-12-15', 1),
  plan('d2', '歯医者', '2026-12-15', '2026-12-15', 2),
  plan('m1', '帰省', '2026-12-31'),
  plan('m2', '帰省', '2027-01-01'),
  plan('old', '去年の旅行', '2025-08-01'),
];
const ids = list => list.map(p => p.id);

test('planGroup: 同じタイトルで日付が続く1日の予定を、日付の順にまとめる（どの日から引いても同じ）', () => {
  for (const id of ['t1', 't2', 't3']) assert.deepEqual(ids(planGroup(PLANS, id)), ['t1', 't2', 't3']);
  assert.equal(planAnchorId(PLANS, 't3'), 't1', '準備のタスクは初日にひもづける');
  assert.deepEqual(ids(planGroup(PLANS, 'm2')), ['m1', 'm2'], '月・年をまたいでもつながる');
});

test('planGroup: とびとびの日・ほかのタイトル・前からある連続の予定は、別々', () => {
  assert.deepEqual(ids(planGroup(PLANS, 'h1')), ['h1']);
  assert.deepEqual(ids(planGroup(PLANS, 'h2')), ['h2']);
  assert.deepEqual(ids(planGroup(PLANS, 'x')), ['x']);
  assert.deepEqual(ids(planGroup(PLANS, 'r')), ['r'], '開始日〜終了日の1行は、その行だけ');
  assert.deepEqual(ids(planGroup(PLANS, 'r2')), ['r2'], '連続の予定の次の日の1日の予定とは、つながない');
});

test('planGroup: 同じ日に同じタイトルが2つあれば、それぞれ自分を含む。ない予定は空', () => {
  assert.deepEqual(ids(planGroup(PLANS, 'd1')), ['d1']);
  assert.deepEqual(ids(planGroup(PLANS, 'd2')), ['d2']);
  assert.deepEqual(planGroup(PLANS, 'nope'), []);
  assert.equal(planAnchorId(PLANS, 'nope'), null);
});

test('MCP の planGroupOf は、アプリの planGroup と同じ答えになる', () => {
  for (const p of PLANS) assert.deepEqual(ids(planGroupOf(PLANS, p.id)), ids(planGroup(PLANS, p.id)), p.id);
  assert.deepEqual(planGroupOf(PLANS, 'nope'), []);
});

test('planChoices: まとまりの初日だけを、日付の順に。終わった予定は出さない（今ひもづいている予定は出す）', () => {
  const today = '2026-12-02';
  const choices = planChoices(PLANS, today);
  assert.deepEqual(choices.map(c => [c.plan.id, c.start, c.end]), [
    ['t1', '2026-12-01', '2026-12-03'], // 初日は過ぎても、まとまりが終わっていなければ出す
    ['x', '2026-12-02', '2026-12-02'],
    ['h1', '2026-12-10', '2026-12-10'],
    ['h2', '2026-12-12', '2026-12-12'],
    ['d1', '2026-12-15', '2026-12-15'],
    ['d2', '2026-12-15', '2026-12-15'],
    ['r', '2026-12-20', '2026-12-22'],
    ['r2', '2026-12-23', '2026-12-23'],
    ['m1', '2026-12-31', '2027-01-01'],
  ]);
  assert.ok(planChoices(PLANS, today, 'old').some(c => c.plan.id === 'old'), '今ひもづいている予定は、終わっていても出す');
});
