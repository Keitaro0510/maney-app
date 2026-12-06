// 状態の初期値（D20 の 10）と、変更の知らせ（D27。React の画面が描き直すため）。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { state, subscribe, getVersion, notifyChange } from '../src/state.ts';
import { currentRows } from '../src/sync.ts';
import { syncDevice } from './sync-device.mjs';

test('初期状態は、読み込む前（サーバーの写しなし・送信待ちなし）', () => {
  assert.equal(state.server, null);
  assert.deepEqual(state.outbox, []);
  assert.deepEqual(currentRows(), {}, '読み込む前の今の行は空（お金の計算が止まらないように）');
});

// 知らせはマイクロタスクで届くので、1回待つ
const tick = () => new Promise(resolve => setTimeout(resolve, 0));

/** 知らせの回数を数える。終わったら stop() で解除する */
function counter() {
  let count = 0;
  const stop = subscribe(() => { count++; });
  return { get count() { return count; }, stop };
}

test('state の項目に代入すると、版の番号が上がり、知らせが届く', async () => {
  const before = state.outbox;
  const c = counter();
  try {
    const v = getVersion();
    state.outbox = [];
    assert.equal(getVersion(), v + 1, '版の番号はすぐ上がる');
    assert.equal(c.count, 0, '知らせは、今の処理が終わってから届く');
    await tick();
    assert.equal(c.count, 1);
  } finally { c.stop(); state.outbox = before; await tick(); }
});

test('同じ処理の中の代入は、まとめて1回だけ知らせる。同じ値の代入では知らせない', async () => {
  const before = { outbox: state.outbox, remoteReady: state.remoteReady };
  const c = counter();
  try {
    const v = getVersion();
    state.remoteReady = !state.remoteReady;
    state.outbox = [];
    state.sending = state.sending; // 同じ値
    assert.equal(getVersion(), v + 2);
    await tick();
    assert.equal(c.count, 1);
  } finally { c.stop(); Object.assign(state, before); await tick(); }
});

test('項目の中身を直接変えただけでは知らせない。notifyChange() で知らせられる', async () => {
  const c = counter();
  try {
    const v = getVersion();
    state.outbox.push(/** @type {any} */ ({})); state.outbox.pop(); // 中身だけ
    await tick();
    assert.equal(getVersion(), v);
    assert.equal(c.count, 0);
    notifyChange();
    assert.equal(getVersion(), v + 1);
    await tick();
    assert.equal(c.count, 1);
  } finally { c.stop(); }
});

test('解除したら、もう知らせない', async () => {
  const before = state.outbox;
  const c = counter();
  c.stop();
  try {
    state.outbox = [];
    await tick();
    assert.equal(c.count, 0);
  } finally { state.outbox = before; await tick(); }
});

test('state にない項目は足せない（書き間違いに気づける）', () => {
  assert.throws(() => { state.serverr = null; }, TypeError); // ES モジュールは strict なので、封じた入れ物への追加は例外になる
  assert.deepEqual(Object.keys(state), ['server', 'outbox', 'currentUser', 'remoteReady', 'loadingRemote', 'sending', 'sendBlocked']);
});

test('保存・読み込みのたびに知らせが届き、そのときの今の行に新しい記録が入っている', async () => {
  const fixture = JSON.parse(readFileSync(new URL('./fixtures/compat-fixture.json', import.meta.url), 'utf8'));
  const NOW = '2026-11-02T00:00:00.000Z';
  const supa = {
    async rpc(_fn, { op }) {
      const rows = op.changes.filter(ch => ch.action !== 'delete').map(ch => ({ table: ch.table, id: ch.id, updated_at: NOW }));
      return { data: { status: 'applied', rows }, error: null, status: 200 };
    },
    from(table) {
      if (table === 'sync_state') return { select: () => ({ maybeSingle: async () => ({ data: { epoch: 1 }, error: null }) }) };
      const rows = fixture.rows[table] || [];
      const q = { order: () => q, range: async (a, b) => ({ data: rows.slice(a, b + 1), error: null, count: rows.length }) };
      return { select: () => q };
    },
  };
  const d = syncDevice(supa, { userId: 'u1' });
  const seen = [];
  const stop = subscribe(() => { seen.push((currentRows().tasks || []).some(t => t.title === '知らせのテスト')); });
  try {
    await d.load();
    assert.ok(seen.length > 0, '読み込んだら知らせが届く');
    seen.length = 0;
    await d.saveRows([{ table: 'tasks', action: 'insert', id: crypto.randomUUID(), row: { title: '知らせのテスト', position: 0 } }]);
    assert.ok(seen.length > 0, '保存したら知らせが届く');
    assert.equal(seen[0], true, '最初の知らせの時点で、保存した記録が今の行に入っている');
  } finally { stop(); }
});
