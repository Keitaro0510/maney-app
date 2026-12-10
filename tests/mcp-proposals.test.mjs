// Muse などからの提案（supabase/functions/mcp/proposal-logic.ts）。Issue #238・D46。実行: node --test "tests/*.test.mjs"
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildCardBillProposal, buildSalaryProposal, planPayload, taskPayload, formatProposal } from '../supabase/functions/mcp/proposal-logic.ts';

const ROWS = {
  settings: [{ acct_base: 0, base_date: '2026-12-01', shift_pay_day: 25 }],
  cards: [
    { id: 'c1', name: 'PayPayカード', close_day: 31, bill_day: 27, position: 0 },
    { id: 'c2', name: '楽天カード', close_day: 31, bill_day: 27, position: 1 },
    { id: 'c9', name: '昔のカード', close_day: 15, bill_day: 10, deleted_at: '2026-01-01T00:00:00Z' },
  ],
  jobs: [{ id: 'j1', name: 'カフェ', wage: 1000, transport: 0, pay_day: 25, position: 0 }],
  ledger_entries: [{ id: 'l1', date: '2026-11-10', kind: 'expense', amount: 1200, name: 'コンビニ', payment_method: 'card', card_id: 'c1' }],
  shifts: [{ date: '2026-11-03', job_id: 'j1', start_time: '10:00:00', end_time: '15:00:00', rest_minutes: 0 }],
  plans: [], fixed_costs: [], withdrawals: [], salary_actuals: [], card_bill_actuals: [],
};
const ok = r => { assert.equal(r.ok, true, r.error); return r.value; };

test('buildCardBillProposal: カード名で選び、引き落としの月の1日・実額・記録から数えた見込みを入れる', () => {
  const v = ok(buildCardBillProposal(ROWS, 'paypay', '2026-12', 1234));
  assert.deepEqual(v.payload, { card_id: 'c1', bill_month: '2026-12-01', actual_amount: 1234, estimated_amount: 1200 });
  assert.match(v.summary, /PayPayカード の 2026-12 の引き落とし: 見込み ¥1,200 → ¥1,234/);
  assert.equal(buildCardBillProposal(ROWS, 'カード', '2026-12', 1).ok, false, '複数に合う名前は選ばない');
  assert.equal(buildCardBillProposal(ROWS, '昔のカード', '2026-12', 1).ok, false, '消したカードは選ばない');
  assert.equal(buildCardBillProposal(ROWS, 'PayPay', '2026-13', 1).ok, false);
  assert.equal(buildCardBillProposal(ROWS, 'PayPay', '2026-12', -1).ok, false);
  assert.equal(buildCardBillProposal(ROWS, 'PayPay', '2026-12', 1.5).ok, false);
});

test('buildSalaryProposal: 振り込まれる月・実額・前の月のシフトからの見込み・振り込まれた日', () => {
  const v = ok(buildSalaryProposal(ROWS, 'カフェ', '2026-12', 5100, '2026-12-25'));
  assert.deepEqual(v.payload, { job_id: 'j1', pay_month: '2026-12-01', actual_amount: 5100, estimated_amount: 5000, paid_on: '2026-12-25' });
  assert.match(v.summary, /見込み ¥5,000 → ¥5,100/);
  assert.equal(ok(buildSalaryProposal(ROWS, 'カフェ', '2026-12', 5100)).payload.paid_on, null);
  assert.equal(buildSalaryProposal(ROWS, 'カフェ', '2026-12', 1, '2026-02-30').ok, false);
  assert.equal(buildSalaryProposal(ROWS, '居酒屋', '2026-12', 1).ok, false);
});

test('planPayload・taskPayload: 承認で使う項目だけを残す（色・位置・済みなどは入れない）', () => {
  assert.deepEqual(planPayload({ title: '試合', start_date: '2026-12-12', end_date: '2026-12-12', start_time: '19:00', end_time: null, budget: 0, card_id: null, memo: '', color: 'pink', done: false, position: 3 }),
    { title: '試合', start_date: '2026-12-12', end_date: '2026-12-12', start_time: '19:00', end_time: null, budget: 0, card_id: null, memo: '' });
  assert.deepEqual(taskPayload({ title: 'チケット', due_date: '2026-12-10', memo: '', tags: ['遊び'], plan_id: null, position: 0, completed_at: null }),
    { title: 'チケット', due_date: '2026-12-10', memo: '', tags: ['遊び'], plan_id: null });
});

test('formatProposal: 種類と状態を言葉で', () => {
  const p = formatProposal({ id: 'p1', kind: 'card_bill_actual', status: 'pending', payload: {}, note: 'メールの額', created_at: 'x' });
  assert.equal(p.kind, '引き落とし額の確定');
  assert.equal(p.status, '承認待ち');
  assert.equal(p.decided_at, null);
  assert.equal(p.from, 'つなぎ先');
  assert.equal(formatProposal({ id: 'p2', source: 'claude', client_name: 'Claude', kind: 'plan', status: 'approved' }).from, 'Claude');
  assert.equal(formatProposal({ id: 'p3', source: 'muse', client_name: null, kind: 'plan', status: 'rejected' }).from, 'Muse');
});
