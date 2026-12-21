// 会社のカレンダーの読み書きと、端末の写し（src/calendars.ts。D55）を、偽の Supabase で確かめる
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { state } from '../src/state.ts';
import { initSync } from '../src/sync.ts';
import {
  initCalendars, calendarStore, restoreCalendars, loadCalendars, clearCalendars, saveCalendar, deleteCalendar, calendarProblem, copiesOf,
} from '../src/calendars.ts';

const KEY = 'test:u1:v2:calendars';
const CAL_A = { id: 'a', name: '仕事A', color: 'blue', visible: true, store_level: 'title', ai_level: 'title', job_id: 'j1', position: 0 };
const CAL_B = { id: 'b', name: '仕事B', color: 'green', visible: false, store_level: 'busy', ai_level: 'busy', job_id: null, position: 1 };
const ev = (id, calendar_id, title = null) => ({ id, calendar_id, date: '2026-12-22', start_time: '10:00:00', end_time: '11:00:00', title });
const INPUT = { name: '仕事C', color: 'pink', visible: true, store_level: 'busy', ai_level: 'busy', job_id: null };

function setup({ calendars = [CAL_A, CAL_B], events = [ev('e1', 'a', '定例'), ev('e2', 'b')] } = {}) {
  const db = { calendars: structuredClone(calendars), calendar_events: structuredClone(events), error: null, gate: null, ranges: [], writes: [] };
  const read = table => {
    const q = { order: () => q, range: async (a, b) => {
      db.ranges.push([table, a]);
      const rows = structuredClone(db[table]); // 読み始めたときの中身
      if (db.gate) await db.gate;
      return db.error ? { data: null, error: db.error, count: null } : { data: rows.slice(a, b + 1), error: null, count: rows.length };
    } };
    return q;
  };
  const write = (kind, table, row) => {
    let id = null;
    const run = async () => {
      db.writes.push([kind, table, row ?? id]);
      if (db.error) return { data: null, error: db.error };
      if (kind === 'insert') { const r = { id: 'new', ...row }; db[table].push(r); return { data: [r], error: null }; }
      const hit = db[table].filter(r => r.id === id);
      if (kind === 'update') hit.forEach(r => Object.assign(r, row)); else db[table] = db[table].filter(r => r.id !== id);
      return { data: structuredClone(hit), error: null };
    };
    const q = { eq: (_c, v) => { id = v; return q; }, select: () => run() };
    return q;
  };
  const supa = { from: t => ({ select: () => read(t), insert: r => write('insert', t, r), update: r => write('update', t, r), delete: () => write('delete', t) }) };
  const m = new Map();
  const storage = { getItem: k => m.get(k) ?? null, setItem: (k, v) => { m.set(k, v); }, removeItem: k => { m.delete(k); } };
  const ui = { showBanner() {}, hideBanner() {}, renderCurrentSection() {}, updateSyncStatus() {}, hasOpenModal: () => false, downloadJson() {} };
  initSync({ supa, ui, storagePrefix: 'test:', storage });
  initCalendars(supa);
  state.currentUser = { id: 'u1' };
  clearCalendars();
  return { db, storage, saved: () => JSON.parse(m.get(KEY) ?? 'null') };
}
const settle = () => new Promise(r => setTimeout(r, 5));

test('読み込む: カレンダーと写しを読み、端末にも置く', async () => {
  const { saved } = setup();
  await loadCalendars();
  const { data, stale } = calendarStore.get();
  assert.equal(stale, false);
  assert.deepEqual([data.calendars.map(c => c.name), data.events.length], [['仕事A', '仕事B'], 2]);
  assert.deepEqual(saved(), data);
});
test('読み込む: 写しが500件を超えても、全部読む', async () => {
  const { db } = setup({ events: Array.from({ length: 1200 }, (_, i) => ev(`e${i}`, 'a')) });
  await loadCalendars();
  assert.equal(calendarStore.get().data.events.length, 1200);
  assert.deepEqual(db.ranges.filter(r => r[0] === 'calendar_events').map(r => r[1]), [0, 500, 1000]);
});
test('読めなかったとき: 前の中身を残して、古い印を付ける。次に読めたら印が消える', async () => {
  const { db } = setup();
  await loadCalendars();
  const before = calendarStore.get().data;
  db.error = { message: 'Failed to fetch' };
  await loadCalendars();
  assert.deepEqual(calendarStore.get(), { data: before, stale: true });
  db.error = null;
  await loadCalendars();
  assert.equal(calendarStore.get().stale, false);
});
test('端末の写し: 開いた直後は、古い印を付けて出す。なければ空のまま', async () => {
  const { storage } = setup();
  restoreCalendars();
  assert.deepEqual(calendarStore.get(), { data: null, stale: false });
  await loadCalendars();
  const kept = storage.getItem(KEY);
  clearCalendars();
  assert.equal(calendarStore.get().data, null);
  assert.equal(storage.getItem(KEY), kept, '画面から消しても、端末の写しは残る（消すのはログアウト）');
  restoreCalendars();
  assert.equal(calendarStore.get().stale, true);
  assert.equal(calendarStore.get().data.calendars.length, 2);
});
test('読んでいる間にログアウトしたら、画面にも端末にも残さない', async () => {
  const { db, storage } = setup();
  let open; db.gate = new Promise(r => { open = r; });
  const loading = loadCalendars();
  state.currentUser = null;
  open(); await loading;
  assert.equal(calendarStore.get().data, null);
  assert.equal(storage.getItem(KEY), null);
});

test('足す: 並びの最後に入り、すぐ一覧に出る', async () => {
  const { db, saved } = setup();
  await loadCalendars();
  assert.equal(await saveCalendar(INPUT, null), null);
  assert.deepEqual(db.writes[0], ['insert', 'calendars', { ...INPUT, position: 2 }]);
  assert.deepEqual(calendarStore.get().data.calendars.map(c => c.name), ['仕事A', '仕事B', '仕事C']);
  assert.equal(saved().calendars.length, 3);
});
test('足す: 名前の前後の空白は落とす', async () => {
  const { db } = setup();
  await loadCalendars();
  await saveCalendar({ ...INPUT, name: ' 仕事C ' }, null);
  assert.equal(db.writes[0][2].name, '仕事C');
});
test('直す: 予定ありだけに変えると、端末の写しからも名前がすぐ消える', async () => {
  const { db, saved } = setup();
  await loadCalendars();
  db.gate = new Promise(() => {}); // 読み直しが終わらなくても
  assert.equal(await saveCalendar({ ...INPUT, name: '仕事A' }, 'a'), null);
  assert.deepEqual(calendarStore.get().data.events.map(e => e.title), [null, null]);
  assert.doesNotMatch(JSON.stringify(saved()), /定例/);
});
test('直す: 変えた列だけを送る（別の端末で変えた設定を、古い中身で上書きしない）', async () => {
  const { db } = setup();
  await loadCalendars();
  db.calendars[0].ai_level = 'busy'; // 別の端末でせばめた
  assert.equal(await saveCalendar({ visible: false }, 'a'), null);
  assert.deepEqual(db.writes, [['update', 'calendars', { visible: false }]]);
  assert.deepEqual([db.calendars[0].visible, db.calendars[0].ai_level], [false, 'busy']);
  assert.equal(calendarStore.get().data.calendars[0].ai_level, 'busy');
});

test('直す前に始まった読み込みが、あとから届いても、直した中身を戻さない', async () => {
  const { db } = setup();
  await loadCalendars();
  let open; db.gate = new Promise(r => { open = r; });
  const old = loadCalendars();
  await saveCalendar({ ...INPUT, name: '新しい名前' }, 'a');
  open(); await old; await settle();
  assert.equal(calendarStore.get().data.calendars[0].name, '新しい名前');
});
test('保存できなかったとき: 文を返し、中身は変えない', async () => {
  const { db } = setup();
  await loadCalendars();
  const before = calendarStore.get();
  db.error = { message: 'Failed to fetch' };
  assert.match(await saveCalendar(INPUT, null), /保存できませんでした/);
  assert.match(await deleteCalendar('a'), /消せませんでした/);
  assert.deepEqual(calendarStore.get(), before);
  db.error = { code: '23505', message: 'duplicate key' };
  assert.match(await saveCalendar(INPUT, null), /同じ名前/);
});
test('直す相手がもうないとき: 保存できたことにしない', async () => {
  setup();
  await loadCalendars();
  assert.match(await saveCalendar(INPUT, 'ない'), /保存できませんでした/);
});
test('消す: カレンダーと、その写しが消える', async () => {
  const { saved } = setup();
  await loadCalendars();
  assert.equal(await deleteCalendar('a'), null);
  const { data } = calendarStore.get();
  assert.deepEqual([data.calendars.map(c => c.id), data.events.map(e => e.id)], [['b'], ['e2']]);
  assert.doesNotMatch(JSON.stringify(saved()), /定例/);
});

test('calendarProblem: 直し方の分かる文を返す', () => {
  assert.equal(calendarProblem(INPUT, [CAL_A]), null);
  assert.match(calendarProblem({ ...INPUT, name: '  ' }, []), /名前を入れて/);
  assert.match(calendarProblem({ ...INPUT, name: 'あ'.repeat(21) }, []), /20文字まで/);
  assert.equal(calendarProblem({ ...INPUT, name: '😀'.repeat(20) }, []), null, '絵文字は1文字と数える（DB と同じ）');
  assert.match(calendarProblem({ ...INPUT, name: ' 仕事A ' }, [CAL_A]), /同じ名前/);
  assert.match(calendarProblem({ ...INPUT, ai_level: 'title' }, []), /AI/);
});
test('copiesOf: カレンダーの名前とバイト先を付ける。非表示のカレンダーも含む', async () => {
  setup();
  assert.deepEqual(copiesOf(null), []);
  await loadCalendars();
  assert.deepEqual(copiesOf(calendarStore.get().data), [
    { date: '2026-12-22', start_time: '10:00:00', end_time: '11:00:00', title: '定例', calendar: '仕事A', job_id: 'j1' },
    { date: '2026-12-22', start_time: '10:00:00', end_time: '11:00:00', title: null, calendar: '仕事B', job_id: null },
  ]);
});
