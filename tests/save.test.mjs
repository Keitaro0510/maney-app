// 保存の向き（行の変更 → 送信待ちの操作）のテスト。実行: node --test "tests/*.test.mjs"
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  TABLES,
  checkDirectChanges, makeOp, applyChanges, applyOutbox, isReady, acknowledge, rewriteForOverwrite, discardOp, sendOp,
} from '../src/data.ts'; // Node が型を消して読む（D17）

const fixture = JSON.parse(readFileSync(new URL('./fixtures/compat-fixture.json', import.meta.url), 'utf8'));
const NOW = '2026-10-30T00:00:00.000Z';

const rowOf = (table, pred) => fixture.rows[table].find(pred);

// ============================================================
// 送信待ちの操作
// ============================================================

const server = { rows: fixture.rows, epoch: 2 };
const train = rowOf('ledger_entries', r => r.name === '電車');

test('操作の base は、サーバーの写しの updated_at', () => {
  const op = makeOp([{ table: 'ledger_entries', action: 'update', id: train.id, row: { amount: 1 } }],
    { id: 'op1', epoch: 2, now: NOW, server, outbox: [] });
  assert.equal(op.changes[0].base, train.updated_at);
  assert.equal(op.epoch, 2);
  assert.ok(isReady(op));
});

test('前の送信待ちの操作が変えた行の base は、その操作が保存できてから決める', () => {
  const op1 = makeOp([{ table: 'ledger_entries', action: 'update', id: train.id, row: { amount: 1 } }],
    { id: 'op1', epoch: 2, now: NOW, server, outbox: [] });
  const op2 = makeOp([{ table: 'ledger_entries', action: 'delete', id: train.id }],
    { id: 'op2', epoch: 2, now: NOW, server, outbox: [op1] });
  assert.equal(op2.changes[0].base, 'pending:op1');
  assert.ok(!isReady(op2));

  const after = acknowledge({ server, outbox: [op1, op2] }, op1, {
    status: 'applied', rows: [{ table: 'ledger_entries', id: train.id, action: 'update', updated_at: '2026-10-30T01:00:00+00:00' }],
  });
  assert.deepStrictEqual(after.outbox.map(o => o.id), ['op2']);
  assert.equal(after.outbox[0].changes[0].base, '2026-10-30T01:00:00+00:00');
  const saved = after.server.rows.ledger_entries.find(r => r.id === train.id);
  assert.equal(saved.amount, 1);
  assert.equal(saved.updated_at, '2026-10-30T01:00:00+00:00');
});

test('サーバーの写しに送信待ちを重ねると、追加・更新・削除が見える（消えた行の更新は重ねない）', () => {
  const outbox = [{
    id: 'op1', createdAt: NOW, changes: [
      { table: 'withdrawals', action: 'insert', id: 'w-new', row: { date: '2026-10-30', amount: 500, position: 9 } },
      { table: 'ledger_entries', action: 'update', id: train.id, row: { amount: 2 } },
      { table: 'ledger_entries', action: 'update', id: 'gone', row: { amount: 3 } },
    ],
  }, {
    id: 'op2', createdAt: NOW, changes: [{ table: 'withdrawals', action: 'delete', id: fixture.rows.withdrawals[0].id }],
  }];
  const rows = applyOutbox(fixture.rows, outbox);
  assert.equal(rows.withdrawals.length, fixture.rows.withdrawals.length);
  assert.ok(rows.withdrawals.some(w => w.id === 'w-new' && w.created_at === NOW));
  assert.equal(rows.ledger_entries.find(r => r.id === train.id).amount, 2);
  assert.ok(!rows.ledger_entries.some(r => r.id === 'gone'));
  assert.equal(fixture.rows.ledger_entries.find(r => r.id === train.id).amount, 500, '元の写しは変えない');
});

test('「この端末の内容で上書き」: 競合の理由ごとに操作を書き換える', () => {
  const op = {
    id: 'op1', epoch: 2, createdAt: NOW, changes: [
      { table: 'ledger_entries', action: 'update', id: 'a', base: 'old', row: { amount: 1 } },
      { table: 'ledger_entries', action: 'update', id: 'b', base: 'old', row: { amount: 2 } },
      { table: 'ledger_entries', action: 'insert', id: 'c', row: { amount: 3 } },
      { table: 'salary_actuals', action: 'insert', id: 'mine', row: { actual_amount: 4 } },
    ],
  };
  const later = { id: 'op2', epoch: 2, createdAt: NOW, changes: [{ table: 'salary_actuals', action: 'update', id: 'mine', base: 'pending:op1', row: { actual_amount: 5 } }] };
  const conflicts = [
    { index: 1, table: 'ledger_entries', id: 'a', reason: 'changed', server: { id: 'a', updated_at: 'srv-a' } },
    { index: 2, table: 'ledger_entries', id: 'b', reason: 'missing', server: null },
    { index: 3, table: 'ledger_entries', id: 'c', reason: 'exists', server: { id: 'c', updated_at: 'srv-c' } },
    { index: 4, table: 'salary_actuals', id: 'mine', reason: 'duplicate', server: { id: 'theirs', updated_at: 'srv-t' } },
  ];
  const [rewritten, next] = rewriteForOverwrite([op, later], op, conflicts, 'op1b');
  assert.equal(rewritten.id, 'op1b', '新しい操作 ID を付ける');
  assert.deepStrictEqual(rewritten.changes.map(c => [c.action, c.id, c.base]), [
    ['update', 'a', 'srv-a'],
    ['insert', 'b', undefined],
    ['update', 'c', 'srv-c'],
    ['update', 'theirs', 'srv-t'],
  ]);
  assert.equal(next.changes[0].id, 'theirs', 'あとの操作の ID も付け替える');
});

test('送れない操作を捨てると、それを前提にしたあとの操作も捨てる', () => {
  const ops = [
    { id: 'op1', changes: [{ table: 'withdrawals', action: 'insert', id: 'w1', row: {} }] },
    { id: 'op2', changes: [{ table: 'withdrawals', action: 'update', id: 'w1', base: 'pending:op1', row: {} }] },
    { id: 'op3', changes: [{ table: 'withdrawals', action: 'delete', id: 'w1', base: 'pending:op2' }] },
    { id: 'op4', changes: [{ table: 'withdrawals', action: 'insert', id: 'w2', row: {} }] },
  ];
  assert.deepStrictEqual(discardOp(ops, 'op1').map(o => o.id), ['op4']);
  assert.deepStrictEqual(discardOp(ops, 'op4').map(o => o.id), ['op1', 'op2', 'op3']);
});

// ============================================================
// apply_op を呼ぶ
// ============================================================

const readyOp = { id: 'op1', epoch: 2, createdAt: NOW, changes: [{ table: 'withdrawals', action: 'insert', id: 'w', row: {} }] };
const fakeRpc = response => ({ rpc: async (name, args) => { assert.equal(name, 'apply_op'); assert.ok(!('createdAt' in args.op)); return typeof response === 'function' ? response() : response; } });

test('apply_op の結果を種類に分ける', async () => {
  assert.equal((await sendOp(fakeRpc({ data: { status: 'applied', rows: [] }, error: null, status: 200 }), readyOp)).kind, 'applied');
  assert.equal((await sendOp(fakeRpc({ data: { status: 'conflict', conflicts: [] }, error: null, status: 200 }), readyOp)).kind, 'conflict');
  assert.equal((await sendOp(fakeRpc({ data: { status: 'stale_epoch', epoch: 3 }, error: null, status: 200 }), readyOp)).epoch, 3);
  assert.equal((await sendOp(fakeRpc(() => { throw new TypeError('Failed to fetch'); }), readyOp)).kind, 'network');
  assert.equal((await sendOp(fakeRpc({ data: null, error: { message: 'TypeError: Failed to fetch' }, status: 0 }), readyOp)).kind, 'network');
  assert.equal((await sendOp(fakeRpc({ data: null, error: { message: 'bad gateway' }, status: 502 }), readyOp)).kind, 'network');
  assert.equal((await sendOp(fakeRpc({ data: null, error: { code: '23514', message: 'check' }, status: 400 }), readyOp)).kind, 'error');
});

test('base が決まっていない操作は送らない', async () => {
  const op = { ...readyOp, changes: [{ table: 'withdrawals', action: 'delete', id: 'w', base: 'pending:op0' }] };
  await assert.rejects(sendOp(fakeRpc({}), op), /まだ保存できていません/);
});

// ============================================================
// 互換の st を通さないテーブル（tasks。D1）
// ============================================================

const task = {
  id: 'a0000000-0000-4000-8000-0000000007a1', title: 'レポートを出す', due_date: '2026-11-05', completed_at: null,
  memo: '', position: 0, created_at: '2026-10-30T00:00:00+00:00', updated_at: '2026-10-30T00:00:00+00:00',
};
const withTasks = { ...fixture.rows, tasks: [task] };

test('タスクを直接保存する変更: 追加・更新・削除を受け付ける', () => {
  const changes = [
    { table: 'tasks', action: 'insert', id: 't-new', row: { title: '部屋の片付け', due_date: null, memo: '' } },
    { table: 'tasks', action: 'update', id: task.id, row: { completed_at: '2026-11-04T01:00:00.000Z' } },
  ];
  assert.equal(checkDirectChanges(changes), changes);
  assert.doesNotThrow(() => checkDirectChanges([{ table: 'tasks', action: 'delete', id: task.id }]));
});

test('ATM の引き出しは、直接保存の入り口から保存できる（D47 の手順1）', () => {
  const changes = [
    { table: 'withdrawals', action: 'insert', id: 'w-new', row: { date: '2026-10-30', amount: 1000, position: 2 } },
    { table: 'withdrawals', action: 'delete', id: fixture.rows.withdrawals[0].id },
  ];
  assert.equal(checkDirectChanges(changes), changes);
  const rows = applyChanges(fixture.rows, changes, NOW);
  assert.deepStrictEqual(rows.withdrawals.map(w => [w.date, w.amount]), [['2026-09-10', 9000], ['2026-10-30', 1000]]);
});

test('固定費（毎月のお金）は直接保存できる。「来月から金額を変える」は1つの操作で2行を変える', () => {
  const fc = fixture.rows.fixed_costs[0];
  const changes = checkDirectChanges([
    { table: 'fixed_costs', action: 'update', id: fc.id, row: { end_month: '2026-11-01' } },
    { table: 'fixed_costs', action: 'insert', id: 'fc-new', row: { name: fc.name, amount: 1000, day: fc.day, kind: fc.kind,
      payment_method: fc.payment_method, card_id: fc.card_id, start_month: '2026-12-01', end_month: null, position: 9 } },
  ]);
  const op = makeOp(changes, { id: 'op-fc', epoch: 2, now: NOW, server: { rows: fixture.rows, epoch: 2 }, outbox: [] });
  assert.equal(op.changes[0].base, fc.updated_at);
  const rows = applyOutbox(fixture.rows, [op]);
  assert.equal(rows.fixed_costs.find(r => r.id === fc.id).end_month, '2026-11-01');
  assert.equal(rows.fixed_costs.find(r => r.id === 'fc-new').amount, 1000);
});

test('直接保存する変更: 正しくなければ送信待ちに積まない', () => {
  assert.throws(() => checkDirectChanges([]), /変更がありません/);
  assert.throws(() => checkDirectChanges([{ table: 'nothing', action: 'delete', id: 'x' }]),
    /この入り口からは保存できません/, '知らないテーブル');
  for (const t of TABLES) assert.doesNotThrow(() => checkDirectChanges([{ table: t, action: 'delete', id: 'x' }]), `${t} は保存できる（D47 で、すべてのテーブルを画面が直接保存するようにした）`);
  assert.throws(() => checkDirectChanges([{ table: 'tasks', action: 'upsert', id: 'x', row: {} }]), /action/);
  assert.throws(() => checkDirectChanges([{ table: 'tasks', action: 'insert', row: { title: 'x' } }]), /id がありません/);
  assert.throws(() => checkDirectChanges([{ table: 'tasks', action: 'insert', id: 'x' }]), /中身がありません/);
  assert.throws(() => checkDirectChanges([{ table: 'tasks', action: 'insert', id: 'x', row: { title: 'x', user_id: 'u' } }]),
    /サーバーが決める列/);
  assert.throws(() => checkDirectChanges([
    { table: 'tasks', action: 'update', id: 'x', row: { title: 'a' } },
    { table: 'tasks', action: 'delete', id: 'x' },
  ]), /2回変えています/);
});

test('タスクの操作も、ほかのテーブルと同じ送信待ちの仕組みに乗る', () => {
  const srv = { rows: withTasks, epoch: 2 };
  const op = makeOp(checkDirectChanges([
    { table: 'tasks', action: 'update', id: task.id, row: { completed_at: '2026-11-04T01:00:00.000Z' } },
    { table: 'tasks', action: 'insert', id: 't-new', row: { title: '部屋の片付け', due_date: null, memo: '', position: 1 } },
  ]), { id: 'op-task', epoch: 2, now: NOW, server: srv, outbox: [] });
  assert.equal(op.changes[0].base, task.updated_at, '更新の base は、サーバーの写しの updated_at');
  assert.equal(op.changes[1].base, undefined, '追加には base がない');

  const rows = applyOutbox(withTasks, [op]);
  assert.equal(rows.tasks.length, 2);
  assert.equal(rows.tasks.find(t => t.id === task.id).completed_at, '2026-11-04T01:00:00.000Z');
  assert.ok(rows.tasks.some(t => t.id === 't-new' && t.title === '部屋の片付け'));

  const after = acknowledge({ server: srv, outbox: [op] }, op, {
    status: 'applied', rows: [
      { table: 'tasks', id: task.id, action: 'update', updated_at: '2026-11-04T01:00:01+00:00' },
      { table: 'tasks', id: 't-new', action: 'insert', updated_at: '2026-11-04T01:00:01+00:00' },
    ],
  });
  assert.equal(after.outbox.length, 0);
  assert.equal(after.server.rows.tasks.length, 2);
  assert.equal(after.server.rows.tasks.find(t => t.id === task.id).updated_at, '2026-11-04T01:00:01+00:00');
});

test('読み込みの写しに tasks がなくても（tasks を足す前の端末の写し）、保存できる', () => {
  const { tasks, ...noTasks } = fixture.rows;
  const op = makeOp(checkDirectChanges([{ table: 'tasks', action: 'insert', id: 't1', row: { title: 'x' } }]),
    { id: 'op-t', epoch: 2, now: NOW, server: { rows: noTasks, epoch: 2 }, outbox: [] });
  assert.equal(applyOutbox(noTasks, [op]).tasks.length, 1);
});
