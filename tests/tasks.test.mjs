// タスクの計算（src/tasks.ts）のテスト。実行: node --test "tests/*.test.mjs"
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  daysBetween, sortTasks, isFolded, groupForTab, startupGroups, shouldShowStartup, dueLabel, nextPosition,
  tasksOnDay, countByDay, homeSummary, parseTags, taskTags,
} from '../src/tasks.ts'; // Node が型を消して読む（D17）

const TODAY = '2026-11-02';                       // 月曜
const NOW = new Date(2026, 10, 2, 9, 0);           // 11/2 9:00（端末の時刻）
let n = 0;
const task = (props = {}) => ({
  id: `t${++n}`, title: `タスク${n}`, due_date: null, completed_at: null, memo: '', position: n,
  created_at: `2026-10-${String(10 + n).padStart(2, '0')}T00:00:00Z`, ...props,
});
const titles = list => list.map(t => t.title);

test('複数タグの入力は区切り・空欄・重複を整え、一覧の候補を作る', () => {
  assert.deepEqual(parseTags('仕事、就活, 仕事\nお金、、'), ['仕事', '就活', 'お金']);
  assert.deepEqual(taskTags([task({ tags: ['仕事', 'お金'] }), task({ tags: ['仕事'] }), task()]), ['お金', '仕事']);
});

test('日数の差（月・年をまたぐ）', () => {
  assert.equal(daysBetween('2026-11-02', '2026-11-02'), 0);
  assert.equal(daysBetween('2026-11-02', '2026-11-03'), 1);
  assert.equal(daysBetween('2026-11-02', '2026-10-31'), -2);
  assert.equal(daysBetween('2026-12-31', '2027-01-01'), 1);
});

test('期限の早い順。期限のないものは下。同じ期限なら先に作ったものが上', () => {
  const list = [
    task({ title: 'なし' }), task({ title: '11/5', due_date: '2026-11-05' }),
    task({ title: '11/3-後', due_date: '2026-11-03', created_at: '2026-10-20T00:00:00Z' }),
    task({ title: '11/3-先', due_date: '2026-11-03', created_at: '2026-10-01T00:00:00Z' }),
  ];
  assert.deepEqual(titles(sortTasks(list)), ['11/3-先', '11/3-後', '11/5', 'なし']);
});

test('完了して7日たったらたたむ。まだなら、たたまない', () => {
  assert.equal(isFolded(task(), NOW), false);
  assert.equal(isFolded(task({ completed_at: new Date(2026, 9, 27, 9, 0).toISOString() }), NOW), false); // 6日前
  assert.equal(isFolded(task({ completed_at: new Date(2026, 9, 26, 9, 0).toISOString() }), NOW), true);  // 7日前
});

test('タスクのタブ: 期限で区切り、完了したものはその場に残し、7日たったものはたたむ', () => {
  const list = [
    task({ title: '昨日まで', due_date: '2026-11-01' }),
    task({ title: '昨日まで・済み', due_date: '2026-11-01', completed_at: new Date(2026, 10, 2, 8).toISOString() }),
    task({ title: '今日', due_date: '2026-11-02' }),
    task({ title: '明日', due_date: '2026-11-03' }),
    task({ title: '2週間後', due_date: '2026-11-16' }),
    task({ title: '15日後', due_date: '2026-11-17' }),
    task({ title: '期限なし' }),
    task({ title: '先月に済み', completed_at: new Date(2026, 9, 1).toISOString() }),
    task({ title: '先週に済み', completed_at: new Date(2026, 9, 20).toISOString() }),
  ];
  const { sections, folded } = groupForTab(list, TODAY, NOW);
  assert.deepEqual(sections.map(s => [s.key, titles(s.tasks)]), [
    ['overdue', ['昨日まで', '昨日まで・済み']],
    ['today', ['今日']],
    ['tomorrow', ['明日']],
    ['soon', ['2週間後']],
    ['later', ['15日後']],
    ['none', ['期限なし']],
  ]);
  assert.deepEqual(titles(folded), ['先週に済み', '先月に済み'], 'たたんだものは、新しく済んだ順');
});

test('タスクのタブ: 空の区切りは出さない', () => {
  const { sections, folded } = groupForTab([task({ title: '期限なし' })], TODAY, NOW);
  assert.deepEqual(sections.map(s => s.key), ['none']);
  assert.equal(folded.length, 0);
});

test('開いたときの一覧: 期限切れ → 今日 → 2週間以内。期限なし・済み・15日後は出さない', () => {
  const list = [
    task({ title: '15日後', due_date: '2026-11-17' }),
    task({ title: '2週間後', due_date: '2026-11-16' }),
    task({ title: '今日', due_date: '2026-11-02' }),
    task({ title: '期限切れ', due_date: '2026-10-30' }),
    task({ title: '今日・済み', due_date: '2026-11-02', completed_at: '2026-11-02T00:00:00Z' }),
    task({ title: '期限なし' }),
  ];
  assert.deepEqual(startupGroups(list, TODAY).map(g => [g.key, titles(g.tasks)]), [
    ['overdue', ['期限切れ']],
    ['today', ['今日']],
    ['soon', ['2週間後']],
  ]);
});

test('開いたときの一覧は、開くたびに出す。「今日は表示しない」の日と、出すタスクがないときは出さない', () => {
  const tasks = [task({ due_date: '2026-11-02' })];
  const now = NOW.getTime();
  assert.equal(shouldShowStartup({ tasks, today: TODAY, now }), true, 'はじめて');
  assert.equal(shouldShowStartup({ tasks, today: TODAY, lastShownAt: now - 60 * 1000, now }), true, '起動したときは、さっき出していても出す');
  assert.equal(shouldShowStartup({ tasks, today: TODAY, hideDay: TODAY, now }), false, '今日は表示しない');
  assert.equal(shouldShowStartup({ tasks, today: TODAY, hideDay: '2026-11-01', now }), true, '前の日に「今日は表示しない」にしても、次の日は出す');
  assert.equal(shouldShowStartup({ tasks: [task()], today: TODAY, now }), false, '期限のないタスクだけなら出さない');
  assert.equal(shouldShowStartup({ tasks: [], today: TODAY, now }), false, 'タスクがなければ出さない');
});

test('ほかのアプリから戻ってきたときは、前に出してから1時間以上たっていれば出す', () => {
  const tasks = [task({ due_date: '2026-11-03' })];
  const now = NOW.getTime();
  const at = min => ({ tasks, today: TODAY, resume: true, lastShownAt: now - min * 60 * 1000, now });
  assert.equal(shouldShowStartup(at(59)), false, '59分前に出した');
  assert.equal(shouldShowStartup(at(60)), true, '1時間前に出した');
  assert.equal(shouldShowStartup({ tasks, today: TODAY, resume: true, now }), true, 'まだ出していない');
  assert.equal(shouldShowStartup({ ...at(120), hideDay: TODAY }), false, '今日は表示しないにしていれば、戻ってきても出さない');
});

test('期限の説明', () => {
  assert.equal(dueLabel(null, TODAY), '');
  assert.equal(dueLabel('2026-11-02', TODAY), '今日まで');
  assert.equal(dueLabel('2026-11-03', TODAY), '明日まで');
  assert.equal(dueLabel('2026-11-05', TODAY), '11/5（木）まで');
  assert.equal(dueLabel('2026-10-30', TODAY), '10/30（金）まで・3日すぎています');
  assert.equal(dueLabel('2026-10-30', TODAY, true), '10/30（金）まで', '完了したタスクには「すぎています」と出さない');
});

test('新しいタスクの並びは、今の最後のあと', () => {
  assert.equal(nextPosition([]), 0);
  assert.equal(nextPosition([{ position: 3 }, { position: 7 }]), 8);
});

test('カレンダー: その日が期限のタスクだけを、期限の並べ方で出す', () => {
  const list = [
    task({ title: '後に作った', due_date: '2026-11-02', created_at: '2026-10-20T00:00:00Z' }),
    task({ title: '先に作った', due_date: '2026-11-02', created_at: '2026-10-01T00:00:00Z' }),
    task({ title: '次の日', due_date: '2026-11-03' }),
    task({ title: '期限なし' }),
  ];
  assert.deepEqual(titles(tasksOnDay(list, '2026-11-02')), ['先に作った', '後に作った']);
  assert.deepEqual(tasksOnDay(list, '2026-11-05'), []);
});

test('カレンダー: 期限の日ごとに、終えていないものと終えたものを数える', () => {
  const counts = countByDay([
    task({ due_date: '2026-11-02' }),
    task({ due_date: '2026-11-02', completed_at: '2026-11-01T00:00:00Z' }),
    task({ due_date: '2026-11-02' }),
    task({ due_date: '2026-11-03', completed_at: '2026-11-01T00:00:00Z' }),
    task({}),
  ]);
  assert.deepEqual(counts.get('2026-11-02'), { open: 2, done: 1 });
  assert.deepEqual(counts.get('2026-11-03'), { open: 0, done: 1 });
  assert.equal(counts.size, 2, '期限のないタスクは数えない');
});

test('ホームの1行: 終えていないタスクのうち、今日が期限のものと期限切れのものを数える', () => {
  assert.deepEqual(homeSummary([
    task({ due_date: '2026-11-02' }),
    task({ due_date: '2026-11-02' }),
    task({ due_date: '2026-11-02', completed_at: '2026-11-02T00:00:00Z' }),
    task({ due_date: '2026-10-30' }),
    task({ due_date: '2026-10-30', completed_at: '2026-10-31T00:00:00Z' }),
    task({ due_date: '2026-11-03' }),
    task({}),
  ], TODAY), { today: 2, overdue: 1, doing: 0 });
  assert.deepEqual(homeSummary([], TODAY), { today: 0, overdue: 0, doing: 0 });
});

// ---------- 予定にひもづく準備のタスク（D44） ----------
import { prepTasksOf, openCount } from '../src/tasks.ts';

test('prepTasksOf: まとまりのどれかにひもづくタスクだけを、期限の順に。openCount は終えていない件数', () => {
  const list = [
    { id: 'a', plan_id: 't1', due_date: '2026-11-30', completed_at: null },
    { id: 'b', plan_id: 't2', due_date: '2026-11-20', completed_at: '2026-11-19T10:00:00Z' },
    { id: 'c', plan_id: 'other', due_date: null, completed_at: null },
    { id: 'd', due_date: null, completed_at: null }, // 古い端末の写し（plan_id がない）
    { id: 'e', plan_id: null, due_date: null, completed_at: null },
    { id: 'f', plan_id: 't1', due_date: null, completed_at: null },
  ];
  const prep = prepTasksOf(list, ['t1', 't2', 't3']);
  assert.deepEqual(prep.map(t => t.id), ['b', 'a', 'f']);
  assert.equal(openCount(prep), 2);
  assert.deepEqual(prepTasksOf(list, []), []);
});

// ---------- 着手中（D54） ----------
import { stageOf, isDoing, stageChanges, lastNote } from '../src/tasks.ts';

test('段階: 未着手・着手中・済み（済みが先。取りかかった日時は済みにしても残る）', () => {
  assert.equal(stageOf(task({})), 'todo');
  assert.equal(stageOf(task({ started_at: '2026-11-01T00:00:00Z' })), 'doing');
  assert.equal(stageOf(task({ started_at: '2026-11-01T00:00:00Z', completed_at: '2026-11-02T00:00:00Z' })), 'done');
  assert.equal(stageOf(task({ completed_at: '2026-11-02T00:00:00Z' })), 'done', '着手を飛ばして済みにしてもよい');
  assert.equal(isDoing(task({ started_at: '2026-11-01T00:00:00Z' })), true);
});

test('タスクのタブ: 着手中は期限にかかわらず、いちばん上にまとめる。済んだものはもとの区切りに残す', () => {
  const list = [
    task({ title: '期限切れ', due_date: '2026-10-30' }),
    task({ title: '着手中・期限切れ', due_date: '2026-10-30', started_at: '2026-10-29T00:00:00Z' }),
    task({ title: '着手中・期限なし', started_at: '2026-11-01T00:00:00Z' }),
    task({ title: '着手して済み', due_date: '2026-11-02', started_at: '2026-11-01T00:00:00Z', completed_at: '2026-11-02T00:00:00Z' }),
  ];
  const { sections } = groupForTab(list, TODAY, NOW);
  assert.deepEqual(sections.map(s => [s.key, titles(s.tasks)]), [
    ['doing', ['着手中・期限切れ', '着手中・期限なし']],
    ['overdue', ['期限切れ']],
    ['today', ['着手して済み']],
  ]);
});

test('ホームの1行: 着手中の件数', () => {
  assert.deepEqual(homeSummary([
    task({ due_date: '2026-10-30', started_at: '2026-10-29T00:00:00Z' }),
    task({ started_at: '2026-10-29T00:00:00Z' }),
    task({ started_at: '2026-10-29T00:00:00Z', completed_at: '2026-10-31T00:00:00Z' }),
  ], TODAY), { today: 0, overdue: 1, doing: 2 });
});

test('段階を変えるときに保存する列: 今と同じ列は入れない', () => {
  const NOW_ISO = '2026-11-02T00:00:00.000Z';
  const todo = task({});
  const doing = task({ started_at: '2026-11-01T00:00:00Z' });
  const done = task({ started_at: '2026-11-01T00:00:00Z', completed_at: '2026-11-01T12:00:00Z' });
  assert.deepEqual(stageChanges(todo, 'todo', NOW_ISO), {});
  assert.deepEqual(stageChanges(todo, 'doing', NOW_ISO), { started_at: NOW_ISO });
  assert.deepEqual(stageChanges(todo, 'done', NOW_ISO), { completed_at: NOW_ISO });
  assert.deepEqual(stageChanges(doing, 'doing', NOW_ISO), {}, '取りかかった日時は書き直さない');
  assert.deepEqual(stageChanges(doing, 'todo', NOW_ISO), { started_at: null });
  assert.deepEqual(stageChanges(doing, 'done', NOW_ISO), { completed_at: NOW_ISO });
  assert.deepEqual(stageChanges(done, 'doing', NOW_ISO), { completed_at: null }, '済みから着手中に戻すと、取りかかった日時は残る');
  assert.deepEqual(stageChanges(done, 'todo', NOW_ISO), { started_at: null, completed_at: null });
  assert.deepEqual(stageChanges(done, 'done', NOW_ISO), {});
});

test('途中経過: メモのいちばん下の行（空の行は飛ばす）', () => {
  assert.equal(lastNote('12/10 構成を決めた\n12/11 2章まで書いた。次は3章\n\n'), '12/11 2章まで書いた。次は3章');
  assert.equal(lastNote(''), '');
  assert.equal(lastNote(null), '');
  assert.equal(lastNote('1行だけ'), '1行だけ');
});
