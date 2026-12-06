// 保存・送信・読み込みの本物の流れ（src/sync.ts。D19 の手順4）を、ローカルの Supabase で通す。
// 画面が saveRows で保存し、送る・通信の失敗と送り直し・2台の端末の競合・移し直したあと を、本物の DB で確かめる。
// 実行: npm run test:integration（ローカルの Supabase を起動してから。CI でも流す）
import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import { skip, createUser, URL_, SERVICE } from './helpers.mjs';
import { syncDevice } from '../sync-device.mjs';
import { settingsOf, settingsChange } from '../../src/settings.ts';
import { categoryIdFor } from '../../src/categories.ts';

const TODAY = '2026-11-01';
/** 設定の予算を変える（src/screens/settings.ts と同じ。設定の行の更新） */
const setBudget = async (d, budget) => d.saveRows([settingsChange(await d.rows(), { budget }, TODAY, () => crypto.randomUUID())]);
const budgetOf = async d => settingsOf(await d.rows(), TODAY).budget;

// 通信できない状態にできる Supabase（apply_op だけ止める）
function switchable(supa) {
  const s = {
    offline: false,
    from: (...a) => supa.from(...a),
    rpc: (...a) => (s.offline ? Promise.reject(new TypeError('Failed to fetch')) : supa.rpc(...a)),
  };
  return s;
}

let user;
const device = supa => syncDevice(supa, { userId: user.id });
before(async () => { if (!skip) user = await createUser('flow'); });

test('保存すると DB に入り、別の端末で読み込むと見える', { skip }, async () => {
  const a = device(user.supa);
  await a.load();
  // 新しいユーザー: カテゴリの行はまだない。家計簿の画面と同じく、最初のカテゴリの行を、記録と同じ1回の保存で作る（D47 の手順6）。
  // 設定の行は、saveRows が最初の保存の先頭に足す
  const food = categoryIdFor(await a.rows(), 'expense', '食費', { newId: () => crypto.randomUUID(), now: new Date().toISOString() });
  assert.ok(food.changes.length > 0, 'カテゴリの行を作る');
  await a.saveRows([...food.changes, { table: 'ledger_entries', action: 'insert', id: crypto.randomUUID(), row: {
    date: '2026-11-02', kind: 'expense', amount: 800, name: '本物のランチ', memo: '', category_id: food.id, payment_method: 'cash', card_id: null, position: 0,
  } }]);
  assert.equal(a.sendBlocked, null);
  assert.equal(a.outbox.length, 0);
  const b = device(user.supa);
  await b.load();
  const rows = await b.rows();
  assert.ok(rows.ledger_entries.some(l => l.name === '本物のランチ' && l.amount === 800));
  assert.equal(rows.settings.length, 1, '設定の行もできている');
});

test('通信できないと送信待ちに残り、「もう一度送る」で DB に入る', { skip }, async () => {
  const supa = switchable(user.supa);
  const a = device(supa);
  await a.load();
  supa.offline = true;
  await setBudget(a, 30000);
  assert.equal(a.outbox.length, 1);
  assert.match(a.banner.msg, /通信できないため/);
  supa.offline = false;
  await a.click('もう一度送る');
  assert.equal(a.outbox.length, 0);
  const b = device(user.supa);
  await b.load();
  assert.equal(await budgetOf(b), 30000);
});

test('2台の端末の競合: 「この端末の内容で上書き」で、この端末の内容が DB に入る', { skip }, async () => {
  const a = device(user.supa);
  const b = device(user.supa);
  await a.load();
  await b.load();
  await setBudget(b, 41000);
  await setBudget(a, 42000);
  assert.equal(a.sendBlocked, 'conflict');
  assert.match(a.banner.msg, /・設定: 別の端末で変更されています/);
  await a.click('この端末の内容で上書き');
  assert.equal(a.sendBlocked, null);
  assert.equal(a.outbox.length, 0);
  await b.load();
  assert.equal(await budgetOf(b), 42000);
});

test('2台の端末の競合: 「サーバーの内容にする」で、この端末の変更を捨ててサーバーの内容になる', { skip }, async () => {
  const a = device(user.supa);
  const b = device(user.supa);
  await a.load();
  await b.load();
  await setBudget(b, 51000);
  await setBudget(a, 52000);
  assert.equal(a.sendBlocked, 'conflict');
  await a.click('サーバーの内容にする');
  assert.equal(a.sendBlocked, null);
  assert.equal(a.outbox.length, 0);
  assert.equal(await budgetOf(a), 51000);
});

test('移し直したあと（移行の番号が上がった）は止めて、「捨てて読み込み直す」で新しい番号から保存できる', { skip }, async () => {
  const a = device(user.supa);
  await a.load();
  const res = await fetch(`${URL_}/rest/v1/sync_state`, {
    method: 'POST',
    headers: { apikey: SERVICE, Authorization: `Bearer ${SERVICE}`, 'Content-Type': 'application/json', Prefer: 'resolution=merge-duplicates' },
    body: JSON.stringify({ user_id: user.id, epoch: 9 }),
  });
  assert.ok(res.ok, '管理者として移行の番号を上げる');
  await setBudget(a, 61000);
  assert.equal(a.sendBlocked, 'stale_epoch');
  assert.match(a.banner.msg, /移し直されたため、この端末の送れていない変更（1件）は保存できません/);
  await a.click('捨てて読み込み直す');
  assert.equal(a.server.epoch, 9);
  await setBudget(a, 62000);
  assert.equal(a.sendBlocked, null);
  assert.equal(a.outbox.length, 0);
});
