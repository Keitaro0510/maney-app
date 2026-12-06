// 試験版の保存を、ローカルの Supabase（docs/db/LOCAL.md）で実際に通すテスト。
// JavaScript が作った操作を DB の apply_op が受け付けるか、2台の端末の競合を、本物の DB で確かめる。
//
// 実行（ローカルの Supabase を起動してから）: npm run test:integration（D19。CI でも流す）
// scripts/local-supabase.mjs が接続先（MANEY_LOCAL_*）を入れ、MANEY_INTEGRATION_REQUIRED=1 にする。
// そのときに環境変数が足りなければ、飛ばさずに失敗する。node --test "tests/integration/*.test.mjs" を直接動かして環境変数がなければ、飛ばす。
import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import { ledgerEntries, payLabel } from '../../src/ledger.ts'; // Node が型を消して読む（D17）
import { firstSaveChanges, settingsOf, settingsChange } from '../../src/settings.ts';
import { categoryNames, categoryListChanges } from '../../src/categories.ts';
import { loadAllTables, checkDirectChanges, makeOp, applyOutbox, acknowledge, rewriteForOverwrite, sendOp } from '../../src/data.ts';

import { skip, createUser, URL_, SERVICE } from './helpers.mjs';

const TODAY = '2026-10-01';
const opts = () => ({ newId: () => crypto.randomUUID(), now: new Date().toISOString() });

// ---------- 1台の端末（src/sync.ts の保存の流れと同じ） ----------
function device(supa) {
  const d = {
    server: null, outbox: [],
    async load() { d.server = await loadAllTables(supa); },
    rows() { return applyOutbox(d.server.rows, d.outbox); },
    // src/sync.ts の saveRows() と同じ（新しいユーザーの最初の保存には、設定の行を先頭に足す）
    saveRows(changes) {
      const now = new Date().toISOString();
      const checked = checkDirectChanges(changes);
      const first = checked.some(c => c.table === 'settings') ? [] : firstSaveChanges(d.rows(), TODAY, () => crypto.randomUUID());
      d.outbox.push(makeOp([...first, ...checked], { id: crypto.randomUUID(), epoch: d.server.epoch, now, server: d.server, outbox: d.outbox }));
    },
    /** 設定を変える（src/screens/settings.ts と同じ） */
    saveSettings(patch) { d.saveRows([settingsChange(d.rows(), patch, TODAY, () => crypto.randomUUID())]); },
    // 送信待ちを送る。最初に止まった結果（競合など）を返す
    async flush() {
      while (d.outbox.length) {
        const op = d.outbox[0];
        const res = await sendOp(supa, op);
        if (res.kind !== 'applied') return { ...res, op };
        ({ server: d.server, outbox: d.outbox } = acknowledge(d, op, res.result));
      }
      return { kind: 'done' };
    },
  };
  return d;
}

/** 画面が読む設定とカテゴリの一覧（別の端末で読み込んでも同じかを比べる） */
const comparable = rows => ({ settings: settingsOf(rows, TODAY), expense: categoryNames(rows, 'expense'), income: categoryNames(rows, 'income') });

// 家計簿の行の中身（作り直せるように、更新でもすべて送る。src/ledger.ts の updateLedger と同じ）
const ledgerContent = ({ date, kind, amount, name, memo, category_id, payment_method, card_id, position }) =>
  ({ date, kind, amount, name, memo, category_id, payment_method, card_id, position });

let alice;
before(async () => { if (!skip) alice = await createUser('alice'); });

test('複数のタスクタグをクラウドに保存し、別の端末で読み直せる', { skip }, async () => {
  const user = await createUser('tags');
  const a = device(user.supa);
  await a.load();
  const id = crypto.randomUUID();
  a.saveRows([{ table: 'tasks', action: 'insert', id, row: { title: 'タグの確認', tags: ['仕事', '就活'], position: 0 } }]);
  assert.equal((await a.flush()).kind, 'done');
  const b = device(user.supa);
  await b.load();
  assert.deepEqual(b.rows().tasks.find(task => task.id === id).tags, ['仕事', '就活']);
  b.saveRows([{ table: 'tasks', action: 'update', id, row: { tags: ['お金'] } }]);
  assert.equal((await b.flush()).kind, 'done');
  await a.load();
  assert.deepEqual(a.rows().tasks.find(task => task.id === id).tags, ['お金']);
});

test('新しいユーザーが一通り記録し、読み込み直しても同じ画面のデータになる', { skip }, async () => {
  const a = device(alice.supa);
  await a.load();
  assert.equal(a.rows().settings.length, 0, 'まだ設定の行がない');

  // 最初の保存: カテゴリの一覧を決める（設定の画面と同じ）。設定の行は、最初の保存の先頭に足される（D47）
  a.saveRows([
    ...categoryListChanges(a.rows(), 'expense', ['食費', '交通費', 'その他'], opts()),
    ...categoryListChanges(a.rows(), 'income', ['給与', 'その他'], opts()),
  ]);
  assert.deepEqual(a.outbox[0].changes.slice(0, 1).map(c => [c.table, c.action]), [['settings', 'insert']]);
  assert.equal((await a.flush()).kind, 'done');

  // カード・カードの実績も st を通さずに保存する（D47 の手順5）。記録・予定・実績はカードの ID で参照する
  const cardId = crypto.randomUUID();
  a.saveRows([{ table: 'cards', action: 'insert', id: cardId, row: { name: 'Aカード', close_day: 31, bill_day: 27, deleted_at: null, position: 0 } }]);
  // バイト先・シフト・給与の実績も st を通さずに保存する（D47 の手順4）。シフトと実績はバイト先の ID で参照する
  const jobId = crypto.randomUUID();
  a.saveRows([{ table: 'jobs', action: 'insert', id: jobId, row: { name: 'カフェ', wage: 1300, color: 'blue', night_start: '22:00:00', night_rate: 25, transport: 200, close_day: 31, pay_day: 25, deleted_at: null, position: 0 } }]);
  // 家計簿は st を通さずに保存する（D47 の手順3）。カテゴリは、送信待ちを重ねた行から ID を読む
  const cat = (kind, name) => a.rows().categories.find(c => c.kind === kind && c.name === name).id;
  a.saveRows([
    { table: 'ledger_entries', action: 'insert', id: crypto.randomUUID(), row: { date: '2026-10-01', kind: 'expense', amount: 1200, name: 'ランチ', memo: '', category_id: cat('expense', '食費'), payment_method: 'card', card_id: cardId, position: 0 } },
    { table: 'ledger_entries', action: 'insert', id: crypto.randomUUID(), row: { date: '2026-10-02', kind: 'income', amount: 100000, name: '給料', memo: '', category_id: cat('income', '給与'), payment_method: 'bank', card_id: null, position: 1 } },
  ]);
  a.saveRows(['2026-10-03', '2026-10-04'].map((date, i) => ({ table: 'shifts', action: 'insert', id: crypto.randomUUID(),
    row: { date, job_id: jobId, start_time: '10:00:00', end_time: '15:00:00', wage: 1300, rest_minutes: 0, position: i } })));
  a.saveRows([{ table: 'card_bill_actuals', action: 'insert', id: crypto.randomUUID(), row: { card_id: cardId, bill_month: '2026-10-01', actual_amount: 1200, estimated_amount: 1200, position: 0 } }]);
  // 毎月のお金（固定費。D14）と ATM の引き出し・予定・給与の実績（D47 の手順1〜4）も、st を通さずに保存する
  a.saveRows([
    { table: 'salary_actuals', action: 'insert', id: crypto.randomUUID(), row: { job_id: jobId, pay_month: '2026-11-01', paid_on: '2026-11-25', actual_amount: 13000, estimated_amount: 13000, position: 1 } },
    { table: 'plans', action: 'insert', id: crypto.randomUUID(), row: { title: '旅行', start_date: '2026-11-01', end_date: '2026-11-02', start_time: null, end_time: null, budget: 30000, memo: '', color: 'green', done: false, card_id: cardId, position: 0 } },
    { table: 'withdrawals', action: 'insert', id: crypto.randomUUID(), row: { date: '2026-10-05', amount: 3000, position: 0 } },
    { table: 'fixed_costs', action: 'insert', id: crypto.randomUUID(), row: { name: '家賃', amount: 50000, day: 27, kind: 'expense', payment_method: 'bank', card_id: null, start_month: '2026-10-01', end_month: null, position: 0 } },
    { table: 'fixed_costs', action: 'insert', id: crypto.randomUUID(), row: { name: '音楽', amount: 980, day: 2, kind: 'expense', payment_method: 'card', card_id: cardId, start_month: null, end_month: null, position: 1 } },
    { table: 'fixed_costs', action: 'insert', id: crypto.randomUUID(), row: { name: '仕送り', amount: 30000, day: 25, kind: 'income', payment_method: null, card_id: null, start_month: null, end_month: null, position: 2 } },
  ]);
  assert.equal(a.outbox.length, 6, '6つの操作が送信待ち');
  assert.equal((await a.flush()).kind, 'done');
  assert.equal(a.outbox.length, 0);

  // 編集・削除（ID を引き継ぐ）
  const lunch = a.rows().ledger_entries.find(l => l.name === 'ランチ');
  a.saveRows([{ table: 'ledger_entries', action: 'update', id: lunch.id, row: { ...ledgerContent(lunch), amount: 1500 } }]);
  a.saveRows([{ table: 'shifts', action: 'delete', id: a.rows().shifts.find(s => s.date === '2026-10-04').id }]);
  const card = a.rows().cards.find(c => c.id === cardId);
  a.saveRows([{ table: 'cards', action: 'update', id: cardId, row: { name: card.name, close_day: card.close_day, bill_day: card.bill_day, position: card.position, deleted_at: new Date().toISOString() } }]);
  assert.equal((await a.flush()).kind, 'done');

  const local = comparable(a.rows());
  assert.deepStrictEqual(local.expense, ['食費', '交通費', 'その他']);
  const fresh = device(alice.supa);
  await fresh.load();
  assert.deepStrictEqual(comparable(fresh.rows()), local, '別の端末で読み込んでも、同じ設定とカテゴリになる');
  assert.deepStrictEqual(fresh.rows().withdrawals.map(w => [w.date, w.amount]), [['2026-10-05', 3000]], '引き出しの行も同じ');
  assert.deepStrictEqual(fresh.rows().plans.map(p => [p.title, p.card_id, p.budget]), [['旅行', cardId, 30000]], '予定の行も同じ（カードは ID で参照する）');
  const ledger = ledgerEntries(fresh.rows());
  assert.deepStrictEqual(ledger.map(l => [l.name, l.amount, l.category]), [['ランチ', 1500, '食費'], ['給料', 100000, '給与']], '家計簿の行も同じ');
  assert.deepStrictEqual(fresh.rows().shifts.map(s => [s.date, s.job_id, s.start_time]), [['2026-10-03', jobId, '10:00:00']], 'シフトの行も同じ');
  assert.deepStrictEqual(fresh.rows().salary_actuals.map(x => [x.job_id, x.pay_month, x.actual_amount]), [[jobId, '2026-11-01', 13000]], '給与の実績の行も同じ');
  assert.ok(fresh.rows().cards.find(c => c.id === cardId).deleted_at, 'カードは削除済み（行は残る）');
  assert.deepStrictEqual(fresh.rows().card_bill_actuals.map(x => [x.card_id, x.bill_month, x.actual_amount]), [[cardId, '2026-10-01', 1200]], 'カードの実績の行も同じ');
  assert.equal(payLabel(ledger[0], fresh.rows().cards), 'Aカード', '削除済みのカードの記録は、正しい名前のまま');
});

test('2台の端末の競合: 別の端末が変えた記録を、この端末の内容で上書きできる', { skip }, async () => {
  const a = device(alice.supa);
  const b = device(alice.supa);
  await a.load();
  await b.load();

  const memo = (d, text) => {
    const l = d.rows().ledger_entries.find(x => x.name === 'ランチ');
    d.saveRows([{ table: 'ledger_entries', action: 'update', id: l.id, row: { ...ledgerContent(l), memo: text } }]);
  };
  memo(a, 'A が書いた');
  assert.equal((await a.flush()).kind, 'done');

  memo(b, 'B が書いた');
  const res = await b.flush();
  assert.equal(res.kind, 'conflict');
  assert.equal(res.conflicts[0].reason, 'changed');
  assert.equal(res.conflicts[0].server.memo, 'A が書いた');

  b.outbox = rewriteForOverwrite(b.outbox, res.op, res.conflicts, crypto.randomUUID());
  assert.equal((await b.flush()).kind, 'done');
  await a.load();
  assert.equal(a.rows().ledger_entries.find(x => x.name === 'ランチ').memo, 'B が書いた');
});

test('2台の端末の競合: 別の端末が消した記録を編集すると、作り直せる', { skip }, async () => {
  const a = device(alice.supa);
  const b = device(alice.supa);
  await a.load();
  await b.load();
  const w = a.rows().withdrawals[0];
  const id = w.id;

  a.saveRows([{ table: 'withdrawals', action: 'delete', id }]);
  assert.equal((await a.flush()).kind, 'done');

  // 作り直せるように、更新でも行の中身をすべて送る
  b.saveRows([{ table: 'withdrawals', action: 'update', id, row: { date: w.date, amount: 4000, position: w.position } }]);
  const res = await b.flush();
  assert.equal(res.conflicts[0].reason, 'missing');
  b.outbox = rewriteForOverwrite(b.outbox, res.op, res.conflicts, crypto.randomUUID());
  assert.equal((await b.flush()).kind, 'done');

  await a.load();
  assert.deepStrictEqual(a.rows().withdrawals.map(x => [x.id, x.amount]), [[id, 4000]]);
});

test('2台の端末の競合: 同じ月の給与の実績を別々に登録すると、サーバーの行をこの端末の内容で更新できる', { skip }, async () => {
  const a = device(alice.supa);
  const b = device(alice.supa);
  await a.load();
  await b.load();
  // 2台とも、まだ実績がないと思って、別々の id で足す
  const salary = (d, amount) => d.saveRows([{ table: 'salary_actuals', action: 'insert', id: crypto.randomUUID(), row: {
    job_id: d.rows().jobs.find(j => j.name === 'カフェ').id, pay_month: '2026-12-01', paid_on: '2026-12-25', actual_amount: amount, estimated_amount: 0, position: 9,
  } }]);

  salary(a, 20000);
  assert.equal((await a.flush()).kind, 'done');
  salary(b, 21000);
  const res = await b.flush();
  assert.equal(res.conflicts[0].reason, 'duplicate');
  b.outbox = rewriteForOverwrite(b.outbox, res.op, res.conflicts, crypto.randomUUID());
  assert.equal((await b.flush()).kind, 'done');

  await a.load();
  const december = a.rows().salary_actuals.filter(x => x.pay_month === '2026-12-01');
  assert.deepStrictEqual(december.map(x => x.actual_amount), [21000], '1件だけで、この端末の金額になる');
});

test('送れていない操作が続いていても、前の操作が保存できてから送る（base を引き継ぐ）', { skip }, async () => {
  const a = device(alice.supa);
  await a.load();
  const id = crypto.randomUUID();
  a.saveRows([{ table: 'withdrawals', action: 'insert', id, row: { date: '2026-10-20', amount: 700, position: 9 } }]);
  a.saveRows([{ table: 'withdrawals', action: 'update', id, row: { date: '2026-10-20', amount: 800, position: 9 } }]);
  a.saveRows([{ table: 'withdrawals', action: 'delete', id }]);
  assert.equal(a.outbox.length, 3);
  assert.equal(a.outbox[1].changes[0].base, `pending:${a.outbox[0].id}`);
  assert.equal((await a.flush()).kind, 'done');
  const fresh = device(alice.supa);
  await fresh.load();
  assert.ok(!fresh.rows().withdrawals.some(w => w.date === '2026-10-20'));
});

test('ほかのユーザーには、何も見えない', { skip }, async () => {
  const bob = await createUser('bob');
  const b = device(bob.supa);
  await b.load();
  assert.ok(Object.values(b.server.rows).every(rows => rows.length === 0));
});

test('移し直したあと（移行の番号が上がった）は、古い番号の操作を受け付けない', { skip }, async () => {
  const a = device(alice.supa);
  await a.load();
  a.saveSettings({ budget: 12345 });
  const res = await fetch(`${URL_}/rest/v1/sync_state`, {
    method: 'POST',
    headers: { apikey: SERVICE, Authorization: `Bearer ${SERVICE}`, 'Content-Type': 'application/json', Prefer: 'resolution=merge-duplicates' },
    body: JSON.stringify({ user_id: alice.id, epoch: 7 }),
  });
  assert.ok(res.ok, '管理者として移行の番号を上げる');
  const sent = await a.flush();
  assert.equal(sent.kind, 'stale_epoch');
  assert.equal(sent.epoch, 7);
});
