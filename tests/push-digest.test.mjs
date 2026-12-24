// 朝の通知の文面（supabase/functions/push/digest.ts）。Issue #189・#236・D36。実行: node --test "tests/*.test.mjs"
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildDigest, todayJst, shorten, tabUrl, addDays, coveredOn } from '../supabase/functions/push/digest.ts'; // Node が型を消して読む（D17）

const TODAY = '2026-11-21'; // 土曜日
const plan = (over) => ({ title: '予定', start_date: TODAY, end_date: TODAY, start_time: null, done: false, ...over });
const task = (over) => ({ title: 'タスク', due_date: TODAY, completed_at: null, ...over });
const shift = (over) => ({ job: 'カフェ', start_time: '09:00:00', end_time: '13:00:00', ...over });
const cal = (over) => ({ id: 'a', name: '仕事A', visible: true, covered: '{}', ...over });
const ev = (over) => ({ calendar_id: 'a', start_time: '10:00:00', ...over });
const digest = (over) => buildDigest({ today: TODAY, plans: [], tasks: [], ...over });

test('todayJst: 日本時間の日付（UTC の夕方は、もう翌日）', () => {
  assert.equal(todayJst(new Date('2026-11-16T14:59:59Z')), '2026-11-16'); // 23:59:59 JST
  assert.equal(todayJst(new Date('2026-11-16T15:00:00Z')), '2026-11-17'); // 0:00 JST
  assert.equal(todayJst(new Date('2026-11-16T23:00:00Z')), '2026-11-17'); // 朝8時に送る時刻（cron: 23:00 UTC）
});

test('addDays: 月をまたいでも数える', () => {
  assert.equal(addDays('2026-11-21', 7), '2026-11-28');
  assert.equal(addDays('2026-11-28', 7), '2026-12-05');
  assert.equal(addDays('2026-12-31', 1), '2027-01-01');
});

test('buildDigest: 予定もタスクもない日は送らない（null）', () => {
  assert.equal(digest({}), null);
  // 別の日の予定・済みの予定・期限のないタスク・済みのタスク・8日より先のタスクは、数えない
  assert.equal(digest({
    plans: [plan({ start_date: '2026-11-22', end_date: '2026-11-22' }), plan({ done: true })],
    tasks: [task({ due_date: null }), task({ completed_at: '2026-11-20T10:00:00Z' }), task({ due_date: '2026-11-29' })],
  }), null);
});

test('buildDigest: おすすめの組み合わせの例（予定・シフト・会社・タスク・期限切れを1行ずつ）', () => {
  const d = digest({
    plans: [
      plan({ title: '飲み会', start_time: '19:00:00' }),
      plan({ title: '合宿', end_date: '2026-11-22' }),
      plan({ title: '歯医者', start_time: '10:00:00' }),
    ],
    shifts: [shift()],
    calendars: [cal(), cal({ id: 'b', name: '仕事B' })],
    events: [ev({ start_time: '13:30:00' }), ev({ start_time: '10:00:00' }), ev({ start_time: '17:30:00' }), ev({ start_time: '11:00:00' }),
      ev({ calendar_id: 'b', start_time: '15:00:00' }), ev({ calendar_id: 'b', start_time: '13:00:00' })],
    tasks: [task({ title: 'レポート', due_date: '2026-11-22' }), task({ title: '寝袋を借りる' }), task({ title: '洗濯', due_date: '2026-11-25' }), task({ title: 'しおりを読む', due_date: '2026-11-26' }), task({ due_date: '2026-11-19' })],
  });
  assert.deepEqual(d, {
    title: '11/21（土）の予定とタスク',
    body: [
      '終日 合宿・10:00 歯医者・19:00 飲み会',
      'バイト カフェ 9:00〜13:00',
      '仕事A 4件（10:00から）・仕事B 2件（13:00から）',
      'タスク 寝袋を借りる（今日まで）・レポート（明日まで）・洗濯（11/25（水）まで）ほか1件',
      '期限切れ 1件',
    ].join('\n'),
    tab: 'home',
  });
});

test('buildDigest: 予定の名前は3件まで。残りは「ほか○件」', () => {
  const d = digest({ plans: ['A', 'B', 'C', 'D', 'E'].map((t, i) => plan({ title: t, start_time: `1${i}:00:00` })) });
  assert.equal(d.body, '10:00 A・11:00 B・12:00 C ほか2件');
});

test('buildDigest: 何日もある予定は、始まりの日だけ時刻を出し、ほかの日は終日', () => {
  const trip = plan({ title: '旅行', start_date: '2026-11-20', end_date: '2026-11-22', start_time: '08:30:00' });
  assert.equal(digest({ plans: [trip] }).body, '終日 旅行');
  assert.equal(buildDigest({ today: '2026-11-20', plans: [trip], tasks: [] }).body, '8:30 旅行');
  assert.equal(buildDigest({ today: '2026-11-23', plans: [trip], tasks: [] }), null);
});

test('buildDigest: 長い予定の名前は14文字で切る', () => {
  assert.equal(digest({ plans: [plan({ title: 'あいうえおかきくけこさしすせそ' })] }).body, '終日 あいうえおかきくけこさしすせ…');
});

test('buildDigest: シフトは時刻の順。時刻の頭の0は付けない', () => {
  const d = digest({ shifts: [shift({ job: '塾', start_time: '17:00:00', end_time: '21:00:00' }), shift()] });
  assert.equal(d.body, 'バイト カフェ 9:00〜13:00・塾 17:00〜21:00');
  assert.equal(d.tab, 'home');
});

test('buildDigest: タスクは1週間以内のものを、期限の近い順に3件まで。期限切れは最後に件数だけ', () => {
  const d = digest({
    tasks: [
      task({ title: 'D', due_date: '2026-11-28' }), // 7日後まで入る
      task({ title: 'C', due_date: '2026-11-24' }),
      task({ title: 'B', due_date: '2026-11-22' }),
      task({ title: 'A' }),
      task({ title: '遅れ1', due_date: '2026-11-20' }),
      task({ title: '遅れ2', due_date: '2026-11-01' }),
    ],
  });
  assert.equal(d.body, 'タスク A（今日まで）・B（明日まで）・C（11/24（火）まで）ほか1件\n期限切れ 2件');
  assert.ok(!/遅れ/.test(d.body), '期限切れは名前を出さない');
  assert.equal(d.tab, 'task');
});

test('buildDigest: 同じ期限のタスクは、並び（position）の順', () => {
  const d = digest({ tasks: [task({ title: '後', position: 2 }), task({ title: '先', position: 1 })] });
  assert.equal(d.body, 'タスク 先（今日まで）・後（今日まで）');
});

test('buildDigest: 期限切れだけの日も送る。タスクの画面を開く', () => {
  const d = digest({ tasks: [task({ due_date: '2026-11-10' })] });
  assert.deepEqual(d, { title: '11/21（土）の予定とタスク', body: '期限切れ 1件', tab: 'task' });
});

test('buildDigest: 会社の会議は件数と最初の時刻だけ。終日だけなら（終日）', () => {
  const d = digest({ calendars: [cal()], events: [ev({ start_time: null }), ev({ start_time: '14:00:00' }), ev({ start_time: '09:30:00' })] });
  assert.equal(d.body, '仕事A 3件（9:30から）');
  assert.equal(d.tab, 'home');
  assert.equal(digest({ calendars: [cal()], events: [ev({ start_time: null })] }).body, '仕事A 1件（終日）');
});

test('buildDigest: 会社の会議の名前は、渡されても文面に出ない', () => {
  const d = digest({ calendars: [cal()], events: [ev({ title: '極秘の会議' })] });
  assert.ok(!/極秘/.test(`${d.title}${d.body}`), d.body);
});

test('buildDigest: 表示を切った会社のカレンダーは数えない', () => {
  assert.equal(digest({ calendars: [cal({ visible: false })], events: [ev()] }), null);
  const d = digest({ calendars: [cal({ visible: false }), cal({ id: 'b', name: '仕事B' })], events: [ev(), ev({ calendar_id: 'b' })] });
  assert.equal(d.body, '仕事B 1件（10:00から）');
});

test('buildDigest: 今日の分がまだ入っていない会社のカレンダーは、そう添える', () => {
  const plans = [plan({ title: '歯医者', start_time: '10:00:00' })];
  // 11/16〜11/20 だけ入っている（11/21 は入っていない）
  const d = digest({ plans, calendars: [cal({ covered: '{[2026-11-16,2026-11-21)}' }), cal({ id: 'b', name: '仕事B', covered: '{[2026-11-16,2026-11-21)}' })] });
  assert.equal(d.body, '10:00 歯医者\n仕事A・仕事B は今日の分がまだ入っていません');
  // 入っている日なら添えない。1度も入れていないカレンダーも添えない（MCP の missing と同じ）。表示を切ったものも添えない
  assert.equal(digest({ plans, calendars: [cal({ covered: '{[2026-11-16,2026-11-23)}' })] }).body, '10:00 歯医者');
  assert.equal(digest({ plans, calendars: [cal({ covered: '{}' })] }).body, '10:00 歯医者');
  assert.equal(digest({ plans, calendars: [cal({ visible: false, covered: '{[2026-11-16,2026-11-21)}' })] }).body, '10:00 歯医者');
});

test('buildDigest: 「まだ入っていません」だけの日は送らない', () => {
  assert.equal(digest({ calendars: [cal({ covered: '{[2026-11-16,2026-11-21)}' })] }), null);
});

test('buildDigest: 金額は、入っていても文面に出ない（予算・時給・メモなどの列は使わない）', () => {
  const d = digest({
    plans: [{ ...plan({ title: '旅行' }), budget: 50000, memo: '秘密のメモ', card_id: 'x' }],
    tasks: [{ ...task(), memo: '秘密のメモ' }],
    shifts: [{ ...shift(), wage: 1200, transport: 340 }],
  });
  assert.ok(!/50000|5万|1200|340|¥|円|秘密/.test(`${d.title}${d.body}`), d.body);
});

test('coveredOn: 入れた期間（datemultirange の文字）に、その日が入っているか', () => {
  assert.equal(coveredOn('{}', '2026-11-21'), false);
  assert.equal(coveredOn('', '2026-11-21'), false);
  const r = '{[2026-11-16,2026-11-21),[2026-11-25,2026-11-27)}';
  assert.equal(coveredOn(r, '2026-11-15'), false);
  assert.equal(coveredOn(r, '2026-11-16'), true);
  assert.equal(coveredOn(r, '2026-11-20'), true);
  assert.equal(coveredOn(r, '2026-11-21'), false); // ) は含まない
  assert.equal(coveredOn(r, '2026-11-26'), true);
  assert.equal(coveredOn('{[2026-11-16,2026-11-21]}', '2026-11-21'), true); // ] は含む
});

test('shorten: 長い題名は切って…を付ける（絵文字も1文字として数える）', () => {
  assert.equal(shorten('短い'), '短い');
  assert.equal(shorten('あいうえおかきくけこさしすせそ'), 'あいうえおかきくけこさしすせ…');
  assert.equal(shorten('  空白   だらけ  '), '空白 だらけ');
  assert.equal(shorten('😀😀😀', 2), '😀😀…');
});

test('tabUrl: 通知を押したときの URL', () => {
  assert.equal(tabUrl('home'), './?tab=home');
  assert.equal(tabUrl('task'), './?tab=task');
});
