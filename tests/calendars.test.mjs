// 会社のカレンダーの読み書きと、端末の写し（src/calendars.ts。D55）を、偽の Supabase で確かめる
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { state } from '../src/state.ts';
import { initSync } from '../src/sync.ts';
import {
  initCalendars, calendarStore, restoreCalendars, loadCalendars, clearCalendars, saveCalendar, deleteCalendar, calendarProblem, copiesOf,
  coveredRanges, coveredLabel, notImported, replaceEvents, createPasteCode, pasteCodeStatus,
} from '../src/calendars.ts';

const KEY = 'test:u1:v2:calendars';
const CAL_A = { id: 'a', name: '仕事A', color: 'blue', visible: true, store_level: 'title', ai_level: 'title', job_id: 'j1', position: 0 };
const CAL_B = { id: 'b', name: '仕事B', color: 'green', visible: false, store_level: 'busy', ai_level: 'busy', job_id: null, position: 1 };
const ev = (id, calendar_id, title = null) => ({ id, calendar_id, date: '2026-12-22', start_time: '10:00:00', end_time: '11:00:00', title });
const INPUT = { name: '仕事C', color: 'pink', visible: true, store_level: 'busy', ai_level: 'busy', job_id: null };

function setup({ calendars = [CAL_A, CAL_B], events = [ev('e1', 'a', '定例'), ev('e2', 'b')] } = {}) {
  const db = { calendars: structuredClone(calendars), calendar_events: structuredClone(events), error: null, gate: null, ranges: [], writes: [], calls: [], answer: null, onCall: null };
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
  const rpc = async (name, args) => { db.calls.push([name, args]); await db.onCall?.(); return db.error ? { data: null, error: db.error } : { data: db.answer, error: null }; };
  const supa = { rpc, from: t => ({ select: () => read(t), insert: r => write('insert', t, r), update: r => write('update', t, r), delete: () => write('delete', t) }) };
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
  assert.match(await saveCalendar(INPUT, 'ない'), /もうありません/);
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

// ---------- 予定の貼り付け（D55 の2つ目） ----------
const COVERED = '{[2026-12-21,2026-12-28),[2027-01-04,2027-01-11)}';
test('入っている期間: DB の文字を、終わりの日を含む形で読む', () => {
  assert.deepEqual(coveredRanges(COVERED), [['2026-12-21', '2026-12-27'], ['2027-01-04', '2027-01-10']]);
  for (const v of ['{}', '', undefined, 'なにか']) assert.deepEqual(coveredRanges(v), []); // 前の版が端末に残した写しには、この列がない
});
test('入っている期間: 一覧に出す文', () => {
  const label = (covered, today = '2026-12-22') => { const l = coveredLabel(covered, today); return l.low ? `!${l.text}` : l.text; };
  assert.equal(label('{[2026-12-21,2026-12-28)}'), '12/27(日) まで入っています');
  assert.equal(label(COVERED), '12/27(日) まで入っています（ほかに 1/4(月)〜1/10(日)）');
  assert.equal(label(COVERED, '2026-12-27'), '12/27(日) まで入っています（ほかに 1/4(月)〜1/10(日)）');
  assert.equal(label(COVERED, '2026-12-28'), '!1/4(月)〜1/10(日) だけ入っています');
  assert.equal(label('{[2027-01-04,2027-01-05)}'), '!1/4(月) だけ入っています');
  assert.equal(label(COVERED, '2027-01-11'), '!今日からは、まだ入っていません');
  assert.equal(label('{}'), 'まだ入っていません');
  assert.equal(label(undefined), 'まだ入っていません');
});
test('まだ入っていない日: 1度も入れていないカレンダーは出さない。非表示のカレンダーは出す', () => {
  const d = { calendars: [CAL_A, { ...CAL_B, covered: COVERED }, { ...CAL_A, id: 'c', name: '仕事C', covered: '{}' }], events: [], loadedAt: '' };
  assert.deepEqual(notImported(d, ['2026-12-27', '2026-12-28', '2027-01-04']), [{ name: '仕事B', days: ['2026-12-28'] }]);
  assert.deepEqual(notImported(d, ['2026-12-27']), []);
  assert.deepEqual(notImported(null, ['2026-12-28']), []);
});

const EVENTS = [{ date: '2026-12-22', start_time: '10:00', end_time: '11:00', title: '見せない名前' }];
test('入れ替える: 予定ありだけのカレンダーなら、名前を送らない。終わったら読み直す', async () => {
  const { db } = setup();
  await loadCalendars();
  db.answer = { deleted: 1, inserted: 1 };
  db.calendar_events = [ev('e9', 'b')];
  assert.deepEqual(await replaceEvents('b', '2026-12-21', '2026-12-27', EVENTS), { deleted: 1, inserted: 1 });
  assert.deepEqual(db.calls, [['replace_calendar_events', { p_calendar_id: 'b', p_from: '2026-12-21', p_to: '2026-12-27', p_events: [{ ...EVENTS[0], title: null }] }]]);
  await settle();
  assert.deepEqual(calendarStore.get().data.events.map(e => e.id), ['e9']);
  await replaceEvents('a', '2026-12-21', '2026-12-27', EVENTS);
  assert.equal(db.calls[1][1].p_events[0].title, '見せない名前', '短い名前まで保存するカレンダーには、名前も送る');
});
test('入れ替える: 答えが届かないとき・断られたとき・もうないカレンダー', async () => {
  const { db } = setup();
  await loadCalendars();
  const before = calendarStore.get();
  // 答えが届かない（supabase-js は code を空にする）: 入ったあとかもしれないので、言い切らない
  db.error = { message: 'TypeError: Failed to fetch', code: '' };
  assert.deepEqual(await replaceEvents('b', '2026-12-21', '2026-12-27', EVENTS), { error: '入ったかどうか分かりません。通信できるところで、もう一度押してください（2回押しても、同じ中身になるだけです）' });
  assert.deepEqual(calendarStore.get().data, before.data);
  db.error = { code: '22023', message: '期間が正しくありません' };
  assert.deepEqual(await replaceEvents('b', '2026-12-21', '2026-12-27', EVENTS), { error: '入れ替えられませんでした（期間が正しくありません）' });
  db.error = { code: 'P0001', message: 'something' };
  assert.deepEqual(await replaceEvents('b', '2026-12-21', '2026-12-27', EVENTS), { error: '入れ替えられませんでした。少し待って、もう一度試してください' });
  db.error = { code: '42501', message: 'カレンダーが見つかりません' };
  assert.deepEqual(await replaceEvents('b', '2026-12-21', '2026-12-27', EVENTS), { error: 'このカレンダーは、もうありません。設定を開き直してください' });
  const calls = db.calls.length;
  assert.match((await replaceEvents('zz', '2026-12-21', '2026-12-27', EVENTS)).error, /もうありません/);
  assert.equal(db.calls.length, calls, '保存する範囲が分からないカレンダーには、送らない');
});
test('番号を出す・番号の様子を読む', async () => {
  const { db } = setup();
  const ISSUE = 'f0000000-0000-4000-8000-000000000001';
  db.answer = { code: '7KQ4M2XP', seconds_left: 600, issue_id: ISSUE };
  assert.deepEqual(await createPasteCode('b'), { code: '7KQ4M2XP', secondsLeft: 600, issueId: ISSUE });
  assert.deepEqual(db.calls, [['create_paste_code', { p_calendar_id: 'b' }]]);
  db.answer = { state: 'waiting', calendar_id: 'b', seconds_left: 12, issue_id: ISSUE };
  assert.deepEqual(await pasteCodeStatus(), { state: 'waiting', calendarId: 'b', secondsLeft: 12, issueId: ISSUE });
  db.answer = { state: 'used', calendar_id: 'b', from: '2026-12-21', to: '2026-12-27', deleted: 1, inserted: 2, issue_id: ISSUE, used_seconds_ago: 75 };
  assert.deepEqual(await pasteCodeStatus(), { state: 'used', calendarId: 'b', from: '2026-12-21', to: '2026-12-27', deleted: 1, inserted: 2, issueId: ISSUE, usedSecondsAgo: 75 });
  // 前の DB（印と時間を返さない）
  db.answer = { code: '7KQ4M2XP', seconds_left: 600 };
  assert.deepEqual(await createPasteCode('b'), { code: '7KQ4M2XP', secondsLeft: 600 });
  db.answer = { state: 'used', calendar_id: 'b', from: '2026-12-21', to: '2026-12-27', deleted: 1, inserted: 2 };
  assert.deepEqual(await pasteCodeStatus(), { state: 'used', calendarId: 'b', from: '2026-12-21', to: '2026-12-27', deleted: 1, inserted: 2 });
  for (const state of ['expired', 'none']) { db.answer = { state }; assert.deepEqual(await pasteCodeStatus(), { state }); }
  db.error = { message: 'Failed to fetch' };
  assert.equal(await pasteCodeStatus(), null);
  assert.deepEqual(await createPasteCode('b'), { error: '番号を出せませんでした。通信できるところで、もう一度試してください' });
  db.error = { code: '42501', message: '' };
  assert.match((await createPasteCode('b')).error, /もうありません/);
});

test('直す相手が別の端末で消えていたら、そう知らせて、一覧も読み直す', async () => {
  const { db } = setup();
  await loadCalendars();
  db.calendars = [CAL_B];
  assert.equal(await saveCalendar({ visible: false }, 'a'), 'このカレンダーは、もうありません。設定を開き直してください');
  await settle();
  assert.deepEqual(calendarStore.get().data.calendars.map(c => c.id), ['b']);
});
test('保存を待つ間に利用者が替わったら、次の人の中身も端末の写しも変えない', async () => {
  for (const act of [() => saveCalendar({ visible: false }, 'a'), () => deleteCalendar('a')]) {
    const { db, storage } = setup();
    await loadCalendars();
    const kept = storage.getItem(KEY);
    const write = db.writes.push.bind(db.writes);
    db.writes.push = (...a) => { state.currentUser = { id: 'u2' }; clearCalendars(); return write(...a); };
    db.gate = new Promise(() => {});
    assert.equal(await act(), null);
    assert.equal(calendarStore.get().data, null);
    assert.deepEqual([storage.getItem(KEY), storage.getItem('test:u2:v2:calendars')], [kept, null]);
  }
});
