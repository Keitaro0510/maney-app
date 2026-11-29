// 状態の初期値と、読み込んだ古い予定の補完（D20 の 10）。変更の知らせ（D27。React の画面が描き直すため）。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { state, defaultSt, fixDefaults, subscribe, getVersion, notifyChange } from '../src/state.ts';
import { syncDevice } from './sync-device.mjs';

test('初期状態は TypeScript の画面からすぐ読める', () => {
  assert.deepEqual(state.st, defaultSt());
  const first = defaultSt(), second = defaultSt();
  first.ledger.push({ date: '2026-11-01', amount: 1, name: 'A', cat: '食費', type: 'expense', pay: '現金' });
  assert.equal(second.ledger.length, 0);
});

test('古い予定の時刻と空のカテゴリを補う', () => {
  const before = state.st;
  try {
    state.st = { ...defaultSt(), catExp: [], catInc: [], plans: [{ id: 1, title: '予定', date: '2026-11-01' }] };
    fixDefaults();
    assert.equal(state.st.plans[0].timeStart, '');
    assert.equal(state.st.plans[0].timeEnd, '');
    assert.ok(state.st.catExp.length > 0);
    assert.ok(state.st.catInc.length > 0);
  } finally { state.st = before; }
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
  const before = state.st;
  const c = counter();
  try {
    const v = getVersion();
    state.st = defaultSt();
    assert.equal(getVersion(), v + 1, '版の番号はすぐ上がる');
    assert.equal(c.count, 0, '知らせは、今の処理が終わってから届く');
    await tick();
    assert.equal(c.count, 1);
  } finally { c.stop(); state.st = before; await tick(); }
});

test('同じ処理の中の代入は、まとめて1回だけ知らせる。同じ値の代入では知らせない', async () => {
  const before = { st: state.st, outbox: state.outbox };
  const c = counter();
  try {
    const v = getVersion();
    state.st = defaultSt();
    state.outbox = [];
    state.sending = state.sending; // 同じ値
    assert.equal(getVersion(), v + 2);
    await tick();
    assert.equal(c.count, 1);
  } finally { c.stop(); Object.assign(state, before); await tick(); }
});

test('st の中身を直接変えただけでは知らせない。notifyChange() で知らせられる', async () => {
  const c = counter();
  try {
    const v = getVersion();
    state.st.budget = state.st.budget; // 中身だけ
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
  const before = state.st;
  const c = counter();
  c.stop();
  try {
    state.st = defaultSt();
    await tick();
    assert.equal(c.count, 0);
  } finally { state.st = before; await tick(); }
});

test('state にない項目は足せない（書き間違いに気づける）', () => {
  assert.throws(() => { state.stt = defaultSt(); }, TypeError); // ES モジュールは strict なので、封じた入れ物への追加は例外になる
  assert.deepEqual(Object.keys(state), ['st', 'server', 'outbox', 'currentUser', 'remoteReady', 'loadingRemote', 'sending', 'sendBlocked']);
});

test('保存・読み込みのたびに知らせが届き、そのときの st が新しい記録になっている', async () => {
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
  const d = syncDevice(supa, { userId: 'u1', defaultSt });
  const seen = [];
  const stop = subscribe(() => { seen.push(state.st.ledger.some(r => r.name === '知らせのテスト')); });
  try {
    await d.load();
    assert.ok(seen.length > 0, '読み込んだら知らせが届く');
    seen.length = 0;
    await d.save(st => st.ledger.push({ date: '2026-11-02', amount: 500, name: '知らせのテスト', cat: st.catExp[0], type: 'expense', pay: '現金', memo: '' }));
    assert.ok(seen.length > 0, '保存したら知らせが届く');
    assert.equal(seen[0], true, '最初の知らせの時点で、保存した記録が st に入っている');
  } finally { stop(); }
});
