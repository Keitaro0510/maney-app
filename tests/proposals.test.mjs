// 提案の言葉と作成元（src/proposals.ts）。Issue #238・D46。実行: node --test "tests/*.test.mjs"
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { describeProposal, viaLabel, viaOf, rowVia, decideProblem, mdw, ledgerMark } from '../src/proposals.ts';

const ROWS = {
  cards: [{ id: 'c1', name: 'PayPayカード' }],
  jobs: [{ id: 'j1', name: 'カフェ' }],
  plans: [{ id: 'p1', title: '旅行', created_via: 'claude' }],
  tasks: [{ id: 't1', title: 'x', created_via: 'muse' }, { id: 't2', title: 'y', created_via: null }],
  card_bill_actuals: [{ card_id: 'c1', bill_month: '2026-11-01', actual_amount: 1000 }],
  salary_actuals: [],
};

test('予定の提案: 中身（payload）から言葉にする。メモは別に出す', () => {
  const v = describeProposal({ kind: 'plan', source: 'muse', client_name: 'Muse', note: '試合があります',
    payload: { title: 'サッカー観戦', start_date: '2026-12-12', end_date: '2026-12-12', start_time: '19:00', end_time: '21:00', budget: 3000, card_id: 'c1', memo: '' } }, ROWS);
  assert.equal(v.title, '予定を追加');
  assert.equal(v.from, 'Muse');
  assert.equal(v.note, '試合があります');
  assert.deepEqual(v.lines, ['「サッカー観戦」', '12/12（土）　19:00〜21:00', '予算 ¥3,000・カード（PayPayカード）']);
  assert.deepEqual(describeProposal({ kind: 'plan', payload: { title: '旅行', start_date: '2026-12-26', end_date: '2026-12-27' } }, ROWS).lines,
    ['「旅行」', '12/26（土）〜12/27（日）　終日']);
});

test('タスクの提案: 期限・ひもづく予定・タグ', () => {
  const v = describeProposal({ kind: 'task', source: 'muse', payload: { title: 'チケットを取る', due_date: '2026-12-10', plan_id: 'p1', tags: ['遊び'] } }, ROWS);
  assert.deepEqual(v.lines, ['「チケットを取る」', '期限 12/10（木）', '予定「旅行」の準備', 'タグ: 遊び']);
  assert.equal(v.from, 'Muse');
});

test('引き落とし額・給料の提案: 見込み（または今の実額）→ 実額', () => {
  const card = describeProposal({ kind: 'card_bill_actual', payload: { card_id: 'c1', bill_month: '2026-12-01', actual_amount: 1234, estimated_amount: 1200 } }, ROWS);
  assert.deepEqual(card.lines, ['PayPayカード・2026年12月の引き落とし', '見込み ¥1,200 → 実額 ¥1,234']);
  const again = describeProposal({ kind: 'card_bill_actual', payload: { card_id: 'c1', bill_month: '2026-11-01', actual_amount: 1100 } }, ROWS);
  assert.equal(again.lines[1], '今の実額 ¥1,000 → ¥1,100');
  const sal = describeProposal({ kind: 'salary_actual', payload: { job_id: 'j1', pay_month: '2026-12-01', actual_amount: 45678, estimated_amount: 45600, paid_on: '2026-12-25' } }, ROWS);
  assert.deepEqual(sal.lines, ['カフェ・2026年12月の給料（12/25（金）に振り込み）', '見込み ¥45,600 → 実額 ¥45,678']);
});

test('おかしな中身でも止まらない（知らない種類・見つからないカード・文字ではない値）', () => {
  assert.equal(describeProposal({ kind: 'ledger', payload: {} }, ROWS).title, '知らない種類の提案');
  assert.match(describeProposal({ kind: 'card_bill_actual', payload: { card_id: 'zz', bill_month: 3, actual_amount: 'x' } }, ROWS).lines.join(' '), /見つからないカード.*（金額なし）/);
  assert.deepEqual(describeProposal({ kind: 'task', payload: null }, ROWS).lines, ['「」', '期限なし']);
});

test('viaLabel・viaOf: Claude と Muse だけラベルを出す', () => {
  assert.equal(viaLabel('claude'), 'Claude が追加');
  assert.equal(viaLabel('muse'), 'Muse の提案');
  assert.equal(viaLabel(null), '');
  assert.equal(viaOf(ROWS, 'plans', 'p1'), 'Claude が追加');
  assert.equal(viaOf(ROWS, 'tasks', 't1'), 'Muse の提案');
  assert.equal(viaOf(ROWS, 'tasks', 't2'), '');
  assert.equal(viaOf(ROWS, 'tasks', undefined), '');
});

test('rowVia: 最後に変えたのが Claude・Muse なら、そちらを出す。引き落とし額・給料は「確定」（D46）', () => {
  assert.equal(rowVia('card_bill_actuals', { created_via: null, updated_via: 'muse' }), 'Muse の提案で確定');
  assert.equal(rowVia('salary_actuals', { created_via: 'muse', updated_via: 'muse' }), 'Muse の提案で確定');
  assert.equal(rowVia('plans', { created_via: null, updated_via: 'claude' }), 'Claude が変更');
  assert.equal(rowVia('plans', { created_via: 'claude', updated_via: 'claude' }), 'Claude が追加');
  assert.equal(rowVia('plans', { created_via: 'claude', updated_via: null }), 'Claude が追加', 'アプリで変え直したら、作成元の印に戻る');
  assert.equal(rowVia('tasks', { created_via: null, updated_via: 'muse' }), 'Muse の提案で変更');
  assert.equal(rowVia('tasks', { created_via: null, updated_via: null }), '');
  assert.equal(rowVia('tasks', undefined), '');
});

test('rowVia: Claude の提案を承認したもの（claude_proposal）は、Muse・Claude の直接と区別する（D46。2026-12-10）', () => {
  assert.equal(viaLabel('claude_proposal'), 'Claude の提案');
  assert.equal(rowVia('card_bill_actuals', { created_via: null, updated_via: 'claude_proposal' }), 'Claude の提案で確定');
  assert.equal(rowVia('salary_actuals', { created_via: 'claude_proposal', updated_via: 'claude_proposal' }), 'Claude の提案で確定');
  assert.equal(rowVia('card_bill_actuals', { created_via: 'claude_proposal', updated_via: null }), 'Claude の提案で確定', 'アプリで変え直しても、作成元の印は残る');
  assert.equal(rowVia('card_bill_actuals', { created_via: 'muse', updated_via: 'claude_proposal' }), 'Claude の提案で確定', '最後に確定したほうを出す');
  assert.equal(rowVia('tasks', { created_via: null, updated_via: 'claude_proposal' }), 'Claude の提案で変更');
  assert.equal(rowVia('tasks', { created_via: 'claude_proposal', updated_via: 'claude_proposal' }), 'Claude の提案');
  assert.equal(rowVia('plans', { created_via: 'claude_proposal', updated_via: 'claude' }), 'Claude が変更');
});

test('同じ値の実額の提案は、そう書く', () => {
  const rows = { ...ROWS, card_bill_actuals: [{ card_id: 'c1', bill_month: '2026-11-01', actual_amount: 38723 }] };
  const v = describeProposal({ kind: 'card_bill_actual', payload: { card_id: 'c1', bill_month: '2026-11-01', actual_amount: 38723 } }, rows);
  assert.equal(v.lines[1], '今の実額と同じ ¥38,723（承認すると、確定額で確かめた印が付きます）');
});

test('decideProblem・mdw', () => {
  assert.equal(decideProblem({ status: 'applied' }), null);
  assert.equal(decideProblem({ status: 'rejected' }), null);
  assert.match(decideProblem({ status: 'already' }), /もう承認か却下/);
  assert.match(decideProblem({ status: 'conflict' }), /保存できませんでした/);
  assert.equal(mdw('2026-12-04'), '12/4（金）');
});

// ---------------- 家計簿の提案（明細の照合。D52） ----------------
const LROWS = {
  cards: [{ id: 'c1', name: '楽天カード' }],
  categories: [{ id: 'k1', name: '食費' }, { id: 'k2', name: '外食' }],
  ledger_entries: [{ id: 'e1', date: '2026-12-05', kind: 'expense', amount: 1500, name: '昼ごはん', category_id: 'k1', payment_method: 'card', card_id: 'c1' }],
};
const LPAY = { date: '2026-12-05', kind: 'expense', amount: 1530, name: 'すき家', category_id: 'k2', payment_method: 'card', card_id: 'c1', statement_text: 'スキヤ' };

test('家計簿の追加の提案: 名前・金額・日付・払い方・カテゴリ・明細の文', () => {
  const v = describeProposal({ kind: 'ledger_entry', source: 'claude', client_name: 'Claude', payload: LPAY }, LROWS);
  assert.equal(v.title, '家計簿に追加');
  assert.deepEqual(v.lines, ['「すき家」¥1,530', '12/5（土）・楽天カード・外食', '明細: スキヤ']);
  const bank = describeProposal({ kind: 'ledger_entry', payload: { ...LPAY, kind: 'income', payment_method: 'bank', card_id: null, statement_text: '' } }, LROWS);
  assert.deepEqual(bank.lines, ['「すき家」+¥1,530', '12/5（土）・口座振込・外食'], '収入は + を付け、口座振込');
});

test('明細で置き換えの提案: 置き換えた後と、今の記録を並べる', () => {
  const v = describeProposal({ kind: 'ledger_replace', payload: { ...LPAY, entry_id: 'e1' } }, LROWS);
  assert.equal(v.title, '明細で置き換え');
  assert.deepEqual(v.lines, ['「すき家」¥1,530', '12/5（土）・楽天カード・外食', '今の記録: 「昼ごはん」食費 ¥1,500', '明細: スキヤ']);
  const gone = describeProposal({ kind: 'ledger_replace', payload: { ...LPAY, entry_id: 'ないもの' } }, LROWS);
  assert.match(gone.lines[2], /置き換える記録が見つかりません/);
});

test('decideProblem: 置き換える記録が消えていたら、別に追加をすすめる', () => {
  assert.match(decideProblem({ status: 'missing' }), /「別に追加」なら入れられます/);
});

test('ledgerMark: 明細と照合済みを先に。なければ作成元の印', () => {
  assert.equal(ledgerMark({ statement_ref: 'x', updated_via: 'claude_proposal' }), '明細と照合済み');
  assert.equal(ledgerMark({ statement_ref: null, created_via: 'claude_proposal' }), 'Claude の提案');
  assert.equal(ledgerMark({ statement_ref: null }), '');
  assert.equal(ledgerMark(undefined), '');
});
