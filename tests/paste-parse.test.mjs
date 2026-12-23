// 貼った会社の予定の読み取り（src/paste-parse.ts。D55 の2つ目）。アプリと会社の PC のページが同じものを使う
import test from 'node:test';
import assert from 'node:assert/strict';
import { pasteState, toEvents, requestText, dropLine, lineRange, dayLabel, missingText, sameList } from '../src/paste-parse.ts';

const TODAY = '2026-12-21'; // 月曜
const read = (line, today = TODAY) => {
  const { rows, bad } = pasteState(line, today);
  assert.equal(rows.length + bad.length, 1, line);
  const r = rows[0];
  return r ? [r.date, r.kind, r.start, r.end, r.title] : bad[0].why;
};
const reads = (line, want, today) => assert.deepEqual(read(line, today), want, line);

test('時刻のある行を読む（書き方のゆれ）', () => {
  const D = '2026-12-22';
  reads('12/22 10:00-11:00 定例', [D, 'timed', '10:00', '11:00', '定例']);
  reads('12/22 10:00-11:00', [D, 'timed', '10:00', '11:00', null]);
  reads('- １２／２２（火）　１３時〜１４時半　面談', [D, 'timed', '13:00', '14:30', '面談']);
  reads('・12/22(火曜日) 14時15分～15時 面談', [D, 'timed', '14:15', '15:00', '面談']);
  reads('12月22日火曜 9:30から24:00', [D, 'timed', '09:30', '24:00', null]);
  reads('12/22 火 9:30−10:00', [D, 'timed', '09:30', '10:00', null]);
  reads('2026年12月22日 10:00—11:00', [D, 'timed', '10:00', '11:00', null]);
  for (const sep of ['-', '–', '—', '~', '〜', 'から', ' - ']) reads(`12/22 10:00${sep}11:00 定例`, [D, 'timed', '10:00', '11:00', '定例']);
  reads('12/22 10:00-11:00 PMO の定例', [D, 'timed', '10:00', '11:00', 'PMO の定例']);
});
test('表計算や Outlook からの写し（タブ・切れない空白・CRLF・見えない文字）も読む', () => {
  const p = pasteState('12/22\t10:00\u00a0–\u00a011:00\t定例\r\n\u200b12/23 終日\u200b\r\n\u200b\r\n', TODAY);
  assert.deepEqual(p.bad, []);
  assert.deepEqual(p.rows.map(r => [r.date, r.kind, r.start, r.end, r.title]), [['2026-12-22', 'timed', '10:00', '11:00', '定例'], ['2026-12-23', 'allday', null, null, null]]);
});
test('終日と「なし」を読む', () => {
  reads('2026-12-23 終日 研修', ['2026-12-23', 'allday', null, null, '研修']);
  reads('12/23 終日', ['2026-12-23', 'allday', null, null, null]);
  reads('12/24 なし', ['2026-12-24', 'none', null, null, null]);
  reads('12/24(木) 予定なし', ['2026-12-24', 'none', null, null, null]);
});
test('年がなければ、今日にいちばん近い日になる年', () => {
  reads('1/5 10:00-11:00', ['2027-01-05', 'timed', '10:00', '11:00', null]);
  reads('12/28 10:00-11:00', ['2026-12-28', 'timed', '10:00', '11:00', null], '2027-01-03');
  reads('2028/2/29 終日', ['2028-02-29', 'allday', null, null, null]);
  reads('2027/2/29 終日', '日付が読めません');
});
test('迷う行は読まず、理由を出す', () => {
  for (const l of ['2/30 10:00-11:00', '来週の予定です', '10:00-11:00 定例', '26/12/22 10:00-11:00']) reads(l, '日付が読めません');
  for (const l of ['12/22 午後3時〜4時', '12/22 10:00-11:00 PM', '12/22 3:00-4:00pm', '12/22 3:00-4:00 p.m. 定例', '12/22 10:00-11:00 午後', '12/22 10:00 定例', '12/22', '12/22 定例',
    '12/22 25:00-26:00', '12/22 10:70-11:00', '12/22 10:00-24:30', '12/22 たぶん 10:00-11:00', '12/22 終日研修']) reads(l, '時刻が読めません');
  reads('12/22(月) 10:00-11:00', '曜日が合いません（12/22 は火曜）');
  for (const l of ['12/22 23:00-1:00', '12/22 10:00-10:00']) reads(l, '終わりが始まりより後になっていません。日をまたぐ予定は、2行に分けてください');
});
test('1行に2件あれば読まない（2件目をなくさない）', () => {
  for (const l of ['12/22 10:00-11:00、13:00-14:00', '12/22 10:00-11:00 定例 13時〜14時 面談', '12/22 10:00-11:00-12:00']) reads(l, '時刻が読めません');
});
test('名前は40文字で切る（絵文字も1文字）', () => {
  const [, , , , title] = read(`12/22 10:00-11:00 ${'🎉'.repeat(41)}`);
  assert.equal(title, '🎉'.repeat(40));
});

test('空の行とコードの囲みだけ飛ばす。前置きは読めない行（行の番号は元の文のまま）', () => {
  const p = pasteState('```\n\n来週の予定です\n12/22 10:00-11:00\n```', TODAY);
  assert.deepEqual(p.bad, [{ line: 2, raw: '来週の予定です', why: '日付が読めません' }]);
  assert.equal(p.rows[0].line, 3);
});
test('同じ日に予定と「なし」があれば、「なし」の行を読まない', () => {
  const p = pasteState('12/22 なし\n12/23 なし\n12/22 10:00-11:00\nあ', TODAY);
  assert.deepEqual(p.bad.map(b => [b.line, b.why]), [[0, '同じ日に予定があります'], [3, '日付が読めません']]);
  assert.deepEqual(p.rows.map(r => r.date), ['2026-12-23', '2026-12-22']);
});

const WEEK = '12/23 10:00-11:00 定例\n12/21 なし\n12/25 終日 研修\n12/23 9:00-9:30';
test('期間は、読めた行の最初の日から最後の日まで。行のない日を知らせる', () => {
  const p = pasteState(WEEK, TODAY);
  assert.deepEqual([p.empty, p.from, p.to, p.problem], [false, '2026-12-21', '2026-12-25', null]);
  assert.deepEqual(p.days, ['2026-12-21', '2026-12-22', '2026-12-23', '2026-12-24', '2026-12-25']);
  assert.deepEqual(p.missing, ['2026-12-22', '2026-12-24']);
  assert.equal(missingText(p), '行のない日: 12/22(火)・12/24(木)。この日の予定はなくなります。');
  assert.equal(p.events.length, 3);
  assert.deepEqual(p.outside, []);
});
test('期間を変えると、外の予定は入れない', () => {
  const p = pasteState(WEEK, TODAY, '2026-12-22', '2026-12-24');
  assert.deepEqual([p.from, p.to, p.events.length, p.outside.map(r => r.date), p.problem], ['2026-12-22', '2026-12-24', 2, ['2026-12-25'], null]);
  assert.equal(pasteState(WEEK, TODAY, '', '').from, '2026-12-21', '空の日付は、変えていないのと同じ');
});
test('「なし」だけの週も入れ替えられる', () => {
  const p = pasteState([21, 22, 23, 24, 25, 26, 27].map(d => `12/${d} なし`).join('\n'), TODAY);
  assert.deepEqual([p.events.length, p.missing.length, p.days.length, p.problem, missingText(p)], [0, 0, 7, null, '']);
});
test('行のない日が多ければ、6日までにまとめる', () => {
  assert.equal(missingText(pasteState('12/21 なし\n12/31 なし', TODAY)), '行のない日: 12/22(火)・12/23(水)・12/24(木)・12/25(金)・12/26(土)・12/27(日) ほか3日。この日の予定はなくなります。');
});

test('入れ替えられない理由を、1つだけ出す', () => {
  const problem = (text, ...range) => pasteState(text, TODAY, ...range).problem;
  assert.deepEqual([pasteState(' \n', TODAY).empty, problem(' \n')], [true, null]);
  assert.equal(problem('あ\nい\n12/22 なし', '2026-12-25', '2026-12-22'), '読めない行が2件あります。直すか、外してください');
  assert.equal(problem('```'), '読める行がありません');
  assert.equal(problem('12/22 なし', '2026-12-25', '2026-12-22'), '終わりの日を、始まりの日より後にしてください');
  assert.equal(problem('12/21 なし', '2026-12-21', '2027-02-20'), null, '62日はよい');
  assert.equal(problem('12/21 なし', '2026-12-21', '2027-02-21'), '一度に入れ替えられるのは62日分までです');
  assert.equal(problem(Array(1000).fill('12/22 10:00-11:00').join('\n')), null);
  assert.equal(problem(Array(1001).fill('12/22 10:00-11:00').join('\n')), '一度に入れられるのは1000件までです');
});

test('送る形: 予定ありだけなら、名前はすべて捨てる', () => {
  const p = pasteState('12/22 10:00-11:00 定例\n12/23 終日 研修\n12/24 なし', TODAY);
  assert.deepEqual(toEvents(p, 'title'), [
    { date: '2026-12-22', start_time: '10:00', end_time: '11:00', title: '定例' }, { date: '2026-12-23', start_time: null, end_time: null, title: '研修' }]);
  assert.deepEqual(toEvents(p, 'busy').map(e => e.title), [null, null]);
});

test('お願い文: 次の月曜から日曜。はじめは名前を書かせない', () => {
  assert.equal(requestText(TODAY, false), `来週（12/28〜1/3）の私の予定を、次の形だけで出してください。
12/28 10:00-11:00
12/29 終日
12/30 なし
・1行に1件。前置きや説明は書かない
・予定のない日は「なし」と書き、どの日も1行は書く
・会議の名前・参加者・場所・資料は書かない
・日をまたぐ予定は、日ごとに分ける`);
  const named = requestText('2026-12-27', true); // 日曜。次の月曜は明日
  assert.match(named, /^来週（12\/28〜1\/3）/);
  assert.match(named, /\n12\/28 10:00-11:00 定例\n12\/29 終日 研修\n12\/30 なし\n/);
  assert.match(named, /・名前は10文字までの短い言い方にする。参加者・場所・資料は書かない\n/);
  assert.doesNotMatch(named, /会議の名前/);
});
test('お願い文の例は、そのまま貼っても読める', () => {
  for (const names of [false, true]) {
    const p = pasteState(requestText(TODAY, names).split('\n').slice(1, 4).join('\n'), TODAY);
    assert.deepEqual([p.rows.length, p.bad.length], [3, 0]);
  }
});

test('行を外す・行を選ぶ（CRLF でもずれない）', () => {
  const text = 'あ\r\n12/22 なし\nいう';
  assert.equal(dropLine(text, 0), '12/22 なし\nいう');
  assert.equal(dropLine(text, 2), 'あ\r\n12/22 なし');
  assert.deepEqual([0, 1, 2].map(n => text.slice(...lineRange(text, n))), ['あ', '12/22 なし', 'いう']);
  assert.deepEqual(lineRange(text, 9), [text.length, text.length], 'もうない行は、最後');
});
test('日の書き方', () => assert.equal(dayLabel('2026-12-22'), '12/22(火)'));

test('終日の行に2件目があれば読まない。改行が消えてつながった行も読まない', () => {
  for (const l of ['12/23 終日 研修 13:00-14:00 面談', '12/23 終日 13:00-15:00', '12/28 終日 12/29 10:00-11:00 定例 12/30 なし',
    '12/28 10:00-11:00 12/29 終日 12/30 なし', '12/28 10:00-11:00 定例 12/29 なし', '12/28 終日 研修 2026/12/29(火) 終日']) reads(l, '時刻が読めません');
  // 名前の中の日付や数だけなら、名前として読む
  reads('12/23 終日 研修 2日目', ['2026-12-23', 'allday', null, null, '研修 2日目']);
  reads('12/23 10:00-11:00 12/28 の準備', ['2026-12-23', 'timed', '10:00', '11:00', '12/28 の準備']);
  reads('12/23 10:00-11:00 1/2 期の計画', ['2026-12-23', 'timed', '10:00', '11:00', '1/2 期の計画']);
});

test('時刻のあとの（午後）は、かっこが付いていても読まない', () => {
  for (const l of ['12/22 3:00-4:00（午後）', '12/22 3:00-4:00 (PM) 定例']) reads(l, '時刻が読めません');
  reads('12/22 15:00-16:00 (定例)', ['2026-12-22', 'timed', '15:00', '16:00', '(定例)']);
});

test('貼りかえたか: 前の予定が1つでも残っていれば同じ一覧、なければ別の一覧', () => {
  const week = '来週の予定です\n12/21 10:00-11:00 定例\n12/22 なし';
  assert.equal(sameList(week, week + '\n12/23 終日', TODAY), true);
  assert.equal(sameList(week, week.replace('定例', '朝会'), TODAY), true); // 1行だけ直した
  assert.equal(sameList(week, '来週の予定です\n12/28 10:00-11:00 定例\n12/29 なし', TODAY), false); // 次の週
  assert.equal(sameList(week, '', TODAY), false);
});

test('入れ替えられるのは、31日前から1年後までの日（DB と同じ）。期間を変えても同じ', () => {
  const why = (text, from, to) => pasteState(text, TODAY, from, to).problem, far = '入れ替えられるのは、31日前から1年後までの日です';
  assert.equal(why('2025/12/28 10:00-11:00'), far); // 年を書いた去年の日
  assert.equal(why('2026/11/20 10:00-11:00'), null); // 31日前
  assert.equal(why('2026/11/19 10:00-11:00'), far);
  assert.equal(why('2027/12/22 10:00-11:00'), null); // 366日後
  assert.equal(why('2027/12/23 10:00-11:00'), far);
  assert.equal(why('2026/12/22 10:00-11:00', '2026-11-19', '2026-12-22'), far);
});

test('日の書き方: 今日から半年より離れた日には、年も付ける（年のない日付は、いちばん近い日と読むため）', () => {
  assert.equal(dayLabel('2027-01-04', TODAY), '1/4(月)');
  assert.equal(dayLabel('2027-06-21', TODAY), '6/21(月)'); // 182日後
  assert.equal(dayLabel('2027-06-22', TODAY), '2027/6/22(火)');
  assert.equal(dayLabel('2025-12-28', TODAY), '2025/12/28(日)');
  assert.equal(pasteState('2027/12/20 10:00-11:00', TODAY).today, TODAY);
  assert.equal(missingText(pasteState('2027/12/20 10:00-11:00\n2027/12/22 なし', TODAY)), '行のない日: 2027/12/21(火)。この日の予定はなくなります。');
});
