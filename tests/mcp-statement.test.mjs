// 銀行・カードの明細の照合（supabase/functions/mcp/statement-logic.ts）。D52。実行: node --test "tests/*.test.mjs"
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { planStatement, statementRef, describeStatementPlan } from '../supabase/functions/mcp/statement-logic.ts';

const CARDS = [
  { id: 'c1', name: '楽天カード' },
  { id: 'c2', name: 'PayPayカード' },
  { id: 'c9', name: '昔のカード', deleted_at: '2026-01-01T00:00:00Z' },
];
const CATS = [
  { id: 'k1', name: '食費', kind: 'expense' },
  { id: 'k2', name: '外食', kind: 'expense' },
  { id: 'k3', name: '交通', kind: 'expense' },
  { id: 'k8', name: '給与', kind: 'income' },
  { id: 'k9', name: '昔のカテゴリ', kind: 'expense', deleted_at: '2026-01-01T00:00:00Z' },
];
const RAKUTEN = 'rakuten_card/楽天カード(Visa)';
const line = (o = {}) => ({ source: RAKUTEN, date: '2026-12-05', amount: 1530, direction: 'expense', description: 'スキヤ', name: 'すき家', category: '外食', card: '楽天カード', ...o });
const entry = (o = {}) => ({ id: 'e1', date: '2026-12-05', kind: 'expense', amount: 1530, name: '昼ごはん', category_id: 'k1', payment_method: 'card', card_id: 'c1', statement_ref: null, ...o });
const run = (lines, { entries = [], proposals = [] } = {}) => planStatement(lines, { entries, proposals, cards: CARDS, categories: CATS });

test('statementRef: 口座・日付・金額・向き・説明。同じ中身の2つ目からは #2', () => {
  assert.equal(statementRef(line()), `${RAKUTEN}|2026-12-05|1530|expense|スキヤ`);
  assert.equal(statementRef(line({ description: '  UBER   *EATS ' }), 2), `${RAKUTEN}|2026-12-05|1530|expense|UBER *EATS#2`);
  const [a, b] = run([line(), line()]);
  assert.notEqual(a.ref, b.ref, '同じ日に同じ明細が2つあっても、別の行として扱う');
});

test('合う記録がなければ、記録の追加。カードの明細はカード払い、口座の明細は口座', () => {
  const [p] = run([line()]);
  assert.equal(p.action, 'new');
  assert.equal(p.kind, 'ledger_entry');
  assert.deepEqual(p.payload, {
    statement_ref: `${RAKUTEN}|2026-12-05|1530|expense|スキヤ`, statement_text: 'スキヤ',
    date: '2026-12-05', kind: 'expense', amount: 1530, name: 'すき家', category_id: 'k2', payment_method: 'card', card_id: 'c1', memo: '',
  });
  const [bank] = run([line({ source: 'yucho_bank/総合', card: undefined, description: '口座振替 デンキ', name: '電気代', category: '食費' })]);
  assert.equal(bank.payload.payment_method, 'bank');
  assert.equal(bank.payload.card_id, null);
});

test('同じ日・同じカード・同じ額の記録があれば、明細で置き換え', () => {
  const [p] = run([line()], { entries: [entry()] });
  assert.equal(p.action, 'replace');
  assert.equal(p.kind, 'ledger_replace');
  assert.equal(p.payload.entry_id, 'e1');
  assert.deepEqual(p.match, { id: 'e1', name: '昼ごはん', amount: 1530, category_id: 'k1' });
});

test('置き換えでは、カテゴリは今の記録のもの（本人が選んだもの）を残す。名前・金額は明細のもの', () => {
  const [p] = run([line({ amount: 1530, category: '外食' })], { entries: [entry({ amount: 1500, category_id: 'k1' })] });
  assert.equal(p.action, 'replace');
  assert.equal(p.payload.category_id, 'k1', '明細のカテゴリ（外食）ではなく、今の記録の食費');
  assert.equal(p.payload.name, 'すき家');
  assert.equal(p.payload.amount, 1530);
  const [q] = run([line()], { entries: [entry({ category_id: null })] });
  assert.equal(q.payload.category_id, 'k2', '記録にカテゴリがなければ、明細のカテゴリ');
  assert.match(describeStatementPlan(p).result, /カテゴリは今の記録のまま/);
});

test('差が1割以内なら置き換えの候補。1割を超える・日・カード・向きが違うものは合わせない', () => {
  assert.equal(run([line()], { entries: [entry({ amount: 1500 })] })[0].action, 'replace', '¥1,500 と ¥1,530');
  assert.equal(run([line()], { entries: [entry({ amount: 1377 })] })[0].action, 'replace', 'ちょうど1割（¥153）');
  assert.equal(run([line()], { entries: [entry({ amount: 1376 })] })[0].action, 'new', '1割を超える');
  assert.equal(run([line()], { entries: [entry({ date: '2026-12-06' })] })[0].action, 'new', '日が違う');
  assert.equal(run([line()], { entries: [entry({ card_id: 'c2' })] })[0].action, 'new', 'カードが違う');
  assert.equal(run([line()], { entries: [entry({ payment_method: 'cash', card_id: null })] })[0].action, 'new', '現金の記録とは合わせない');
  assert.equal(run([line()], { entries: [entry({ kind: 'income', payment_method: 'bank', card_id: null })] })[0].action, 'new', '収入とは合わせない');
});

test('1対1で合わせ、額がぴったりのものを先に', () => {
  const entries = [entry({ id: 'near', amount: 1500 }), entry({ id: 'exact', amount: 1530 })];
  const lines = [line({ amount: 1510, description: 'A' }), line({ amount: 1530, description: 'B' })];
  const [a, b] = run(lines, { entries });
  assert.equal(b.match.id, 'exact', 'ぴったりの行が、ぴったりの記録を先に取る');
  assert.equal(a.match.id, 'near', '残った近い記録と合わせる');
  const [x, y] = run([line(), line()], { entries: [entry()] });
  assert.deepEqual([x.action, y.action], ['replace', 'new'], '記録1つに、明細の行は1つだけ');
});

test('照合済み・提案済み（却下を含む）の行は known。照合済みの記録・承認待ちの置き換えが指す記録とは合わせない', () => {
  const ref = statementRef(line());
  assert.equal(run([line()], { entries: [entry({ statement_ref: ref })] })[0].action, 'known');
  assert.equal(run([line()], { proposals: [{ id: 'p1', kind: 'ledger_entry', status: 'rejected', payload: { statement_ref: ref } }] })[0].action, 'known');
  assert.equal(run([line()], { entries: [entry({ statement_ref: 'ほかの明細' })] })[0].action, 'new', 'ほかの明細と照合済みの記録とは合わせない');
  const pendingReplace = { id: 'p2', kind: 'ledger_replace', status: 'pending', payload: { statement_ref: 'ほかの明細', entry_id: 'e1' } };
  assert.equal(run([line()], { entries: [entry()], proposals: [pendingReplace] })[0].action, 'new');
});

test('承認待ちのショートカットの提案と合う行は、承認されるまで待つ（waiting）', () => {
  const shortcut = { id: 'p3', kind: 'ledger_entry', status: 'pending', payload: { date: '2026-12-05', kind: 'expense', amount: 1530, name: 'タッチ決済', payment_method: 'card', card_id: 'c1' } };
  const [p] = run([line()], { proposals: [shortcut] });
  assert.equal(p.action, 'waiting');
  assert.equal(p.payload, undefined, '提案しない');
  assert.match(describeStatementPlan(p).result, /承認待ちのショートカットの提案「タッチ決済」/);
});

test('カード・カテゴリが見つからない・カードの返金は error（ほかの行は進める）', () => {
  const [a, b, c, d, e] = run([
    line({ card: 'ないカード' }), line({ card: '昔のカード' }), line({ category: '昔のカテゴリ' }),
    line({ direction: 'income', category: '給与' }), line({ description: 'OK' }),
  ]);
  assert.equal(a.action, 'error');
  assert.match(a.error, /カード「ないカード」が見つかりません/);
  assert.equal(b.action, 'error', '消したカードは選ばない');
  assert.equal(c.action, 'error', '消したカテゴリは選ばない');
  assert.match(d.error, /返金/);
  assert.equal(e.action, 'new');
});

test('収入（口座への振り込み）は、収入のカテゴリから選ぶ', () => {
  const [p] = run([line({ source: 'mufg_bank/普通', card: undefined, direction: 'income', description: 'フリコミ', name: '返金', category: '給与', amount: 3000 })]);
  assert.equal(p.payload.kind, 'income');
  assert.equal(p.payload.category_id, 'k8');
  assert.equal(p.payload.payment_method, 'bank');
});
