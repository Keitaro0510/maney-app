// 時間の枠の計算（src/calendar-layout.ts。D55 の3つ目）。画面を使わない部品
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  addDay, viewDays, stepOf, rangeTitle, packColumns, moveSpan, resizeEnd, slotSpan, gridDay, chipLimit, dropMessage, HOUR_PX, LAST_MIN,
  flickSpeed, swipeGo,
} from '../src/calendar-layout.ts';

test('日付の並び: 1日・3日・週（日曜はじまり）。月と年をまたぐ', () => {
  assert.deepEqual(viewDays('2026-11-12', 'list'), ['2026-11-12']);
  assert.deepEqual(viewDays('2026-11-12', '1'), ['2026-11-12']);
  assert.deepEqual(viewDays('2026-11-30', '3'), ['2026-11-30', '2026-12-01', '2026-12-02']);
  assert.deepEqual(viewDays('2026-11-12', '7'), ['2026-11-08', '2026-11-09', '2026-11-10', '2026-11-11', '2026-11-12', '2026-11-13', '2026-11-14']);
  assert.deepEqual(viewDays('2026-12-31', '7'), ['2026-12-27', '2026-12-28', '2026-12-29', '2026-12-30', '2026-12-31', '2027-01-01', '2027-01-02']);
  assert.equal(addDay('2026-12-31', 1), '2027-01-01');
  assert.equal(addDay('2026-03-01', -1), '2026-02-28');
});

test('前へ・次への幅: 一覧は1か月、ほかは表示の日数', () => {
  assert.equal(stepOf('list'), 'month');
  assert.equal(stepOf('1'), 1);
  assert.equal(stepOf('3'), 3);
  assert.equal(stepOf('7'), 7);
  assert.deepEqual(HOUR_PX, { 1: 52, 3: 52, 7: 46 });
  assert.equal(chipLimit('7'), 3);
  assert.equal(chipLimit('1'), 4);
  assert.equal(chipLimit('3'), 4);
});

test('見出し: 1日は曜日と今日、何日かは月と年をまたぐときだけ書き足す', () => {
  assert.equal(rangeTitle(['2026-11-12'], '2026-11-12'), '11月12日（木）・今日');
  assert.equal(rangeTitle(['2026-11-13'], '2026-11-12'), '11月13日（金）');
  assert.equal(rangeTitle(viewDays('2026-11-12', '7'), '2026-11-12'), '11月8日〜14日');
  assert.equal(rangeTitle(viewDays('2026-12-01', '7'), '2026-11-12'), '11月29日〜12月5日');
  assert.equal(rangeTitle(viewDays('2026-12-31', '7'), '2026-11-12'), '12月27日〜2027年1月2日');
});

test('横の並べ方: 重なるかたまりごとに列を割り当てる', () => {
  const cols = items => packColumns(items).map(p => [p.item.n, p.col, p.cols]);
  assert.deepEqual(cols([{ n: 'a', from: 600, to: 660 }, { n: 'b', from: 720, to: 780 }]), [['a', 0, 1], ['b', 0, 1]]);
  assert.deepEqual(cols([{ n: 'b', from: 630, to: 690 }, { n: 'a', from: 600, to: 660 }]), [['a', 0, 2], ['b', 1, 2]]);
  // 連鎖: 3つ目は、空いた 0 列目に戻る
  assert.deepEqual(cols([{ n: 'a', from: 600, to: 660 }, { n: 'b', from: 630, to: 720 }, { n: 'c', from: 660, to: 750 }]), [['a', 0, 2], ['b', 1, 2], ['c', 0, 2]]);
  // 端が接するだけなら、別のかたまり
  assert.deepEqual(cols([{ n: 'a', from: 600, to: 660 }, { n: 'b', from: 660, to: 720 }]), [['a', 0, 1], ['b', 0, 1]]);
  // 同じ始まりなら、長いほうが先
  assert.deepEqual(cols([{ n: 'short', from: 600, to: 630 }, { n: 'long', from: 600, to: 720 }]), [['long', 0, 2], ['short', 1, 2]]);
});

test('動かす: 動かした量を15分きざみにし、長さを保って 0:00〜23:59 に収める', () => {
  assert.deepEqual(moveSpan({ from: 610, to: 670 }, 7), { from: 610, to: 670 });
  assert.deepEqual(moveSpan({ from: 610, to: 670 }, 8), { from: 625, to: 685 });
  assert.deepEqual(moveSpan({ from: 610, to: 670 }, 15), { from: 625, to: 685 });
  assert.deepEqual(moveSpan({ from: 610, to: 670 }, -7), { from: 610, to: 670 });
  // 24時まである四角も、動かした量が 0 なら、そのまま（1px のずれで 23:29 などにしない）
  assert.deepEqual(moveSpan({ from: 1410, to: 1440 }, 3), { from: 1410, to: 1440 });
  assert.deepEqual(moveSpan({ from: 1080, to: 1440 }, -5), { from: 1080, to: 1440 });
  assert.deepEqual(moveSpan({ from: 1380, to: 1439 }, 60), { from: 1380, to: 1439 });
  assert.deepEqual(moveSpan({ from: 30, to: 90 }, -60), { from: 0, to: 60 });
  assert.equal(LAST_MIN, 1439);
});

test('動かす: 下の端では、23:59 に収まるいちばん下の15分の目盛りで止まり、長さは変えない（D55 の3つ目。2026-12-23 ユーザーが A に決定）', () => {
  // 22:00〜23:00 を1時間下へ → 22:45〜23:45（22:59〜23:59 にしない）
  assert.deepEqual(moveSpan({ from: 1320, to: 1380 }, 60), { from: 1365, to: 1425 });
  // 目盛りから外れた予定（21:10〜22:10）も、下の端では目盛りに合わせる（上の端の 0:00 と同じ）
  assert.deepEqual(moveSpan({ from: 1270, to: 1330 }, 120), { from: 1365, to: 1425 });
  // 長い予定（10:00〜23:50）は、下へ動かしても、もう下がれないのでそのまま（10:09〜23:59 にしない）
  assert.deepEqual(moveSpan({ from: 600, to: 1430 }, 30), { from: 600, to: 1430 });
  // 24時まである四角を下へ動かしても、上へは動かさない
  assert.deepEqual(moveSpan({ from: 1410, to: 1440 }, 15), { from: 1410, to: 1440 });
  // 上へは、これまでどおり動かせる
  assert.deepEqual(moveSpan({ from: 1410, to: 1440 }, -15), { from: 1395, to: 1425 });
});

test('長さを変える: 終わりだけ。15分より短くせず、23:59 を超えない', () => {
  assert.deepEqual(resizeEnd({ from: 600, to: 660 }, 30), { from: 600, to: 690 });
  assert.deepEqual(resizeEnd({ from: 600, to: 660 }, -60), { from: 600, to: 615 });
  assert.deepEqual(resizeEnd({ from: 600, to: 1430 }, 30), { from: 600, to: 1439 });
  assert.deepEqual(resizeEnd({ from: 610, to: 670 }, 7), { from: 610, to: 670 });
});

test('空いた所: 30分きざみの位置に1時間', () => {
  assert.deepEqual(slotSpan(611), { from: 600, to: 660 });
  assert.deepEqual(slotSpan(659), { from: 630, to: 690 });
  assert.deepEqual(slotSpan(1420), { from: 1380, to: 1439 });
  assert.deepEqual(slotSpan(-5), { from: 0, to: 60 });
});

const D = '2026-11-12';
const plan = (id, o = {}) => ({ id, title: id, start_date: D, end_date: D, start_time: null, end_time: null, color: '#E7729B', done: false, ...o });
const shift = (id, o = {}) => ({ id, date: D, jobId: 'cafe', title: 'カフェ', start_time: '17:00:00', end_time: '22:00:00', color: '#4BA3F7', ...o });
const copy = (key, o = {}) => ({ key, date: D, start_time: '10:00:00', end_time: '11:00:00', title: '定例', calendar: '仕事A', color: '#A5D86A', ...o });
const input = (o = {}) => ({ plans: [], shifts: [], copies: [], linkedJobIds: [], readOnly: false, ...o });
const brief = day => day.blocks.map(({ item: b, col, cols }) => [b.key, b.kind, b.from, b.to, b.endKnown, b.movable, col, cols]);

test('四角: 1日の時刻ありの予定は動かせる。終わりがない・始まりと同じなら1時間で、終わりは分からない', () => {
  const day = gridDay(input({ plans: [
    plan('映画', { start_time: '18:30:00', end_time: '20:00:00' }),
    plan('歯医者', { start_time: '10:00:00' }),
    plan('電話', { start_time: '12:00:00', end_time: '12:00:00' }),
    plan('夜', { start_time: '22:00:00', end_time: '01:00:00' }),
    plan('大学祭'),
  ] }), D);
  assert.deepEqual(brief(day), [
    ['p:歯医者', 'plan', 600, 660, false, true, 0, 1],
    ['p:電話', 'plan', 720, 780, false, true, 0, 1],
    ['p:映画', 'plan', 1110, 1200, true, true, 0, 1],
    ['p:夜', 'plan', 1320, 1440, true, false, 0, 1], // 終わりが始まりより前（古いデータ）は24時まで。動かさない
  ]);
  assert.deepEqual(day.allDayPlans.map(p => p.id), ['大学祭']);
  assert.equal(day.blocks[0].item.title, '歯医者');
  assert.equal(day.blocks[0].item.color, '#E7729B');
});

test('四角: 何日もある予定（1行の形）は、初日と最終日だけ時間の枠。中日は終日。動かさない', () => {
  const p = plan('合宿', { start_date: '2026-11-21', end_date: '2026-11-23', start_time: '10:00:00', end_time: '15:00:00' });
  const at = ds => gridDay(input({ plans: [p] }), ds);
  assert.deepEqual(brief(at('2026-11-21')), [['p:合宿', 'plan', 600, 1440, true, false, 0, 1]]);
  assert.deepEqual(brief(at('2026-11-22')), []);
  assert.deepEqual(at('2026-11-22').allDayPlans.map(x => x.id), ['合宿']);
  assert.deepEqual(brief(at('2026-11-23')), [['p:合宿', 'plan', 0, 900, true, false, 0, 1]]);
  // 最終日が 0:00 に終わるなら、その日には出さない
  const z = plan('夜行', { start_date: '2026-11-21', end_date: '2026-11-22', start_time: '22:00:00', end_time: '00:00:00' });
  assert.deepEqual(brief(gridDay(input({ plans: [z] }), '2026-11-22')), []);
  assert.deepEqual(gridDay(input({ plans: [z] }), '2026-11-22').allDayPlans, []);
});

test('四角: 済みの予定も出す。済みかどうかを渡す', () => {
  const day = gridDay(input({ plans: [plan('済んだ', { start_time: '09:00:00', end_time: '10:00:00', done: true })] }), D);
  assert.equal(day.blocks[0].item.done, true);
  assert.equal(day.blocks[0].item.movable, true);
});

test('四角: 結び付けたバイト先のシフトは後ろの帯。会議を横に押しのけない', () => {
  const src = input({
    shifts: [shift('a', { jobId: 'job-a', title: '仕事A', start_time: '09:30:00', end_time: '18:30:00' }), shift('c')],
    copies: [copy('x'), copy('y', { start_time: '17:30:00', end_time: '18:00:00', title: null, calendar: '仕事B', color: '#BDAEFF' })],
    linkedJobIds: ['job-a'],
  });
  const day = gridDay(src, D);
  assert.deepEqual(day.bands.map(b => [b.key, b.kind, b.from, b.to, b.movable, b.id]), [['b:a', 'band', 570, 1110, false, 'a']]);
  assert.deepEqual(brief(day), [
    ['c:x', 'copy', 600, 660, true, false, 0, 1],
    ['s:c', 'shift', 1020, 1320, true, true, 0, 2],
    ['c:y', 'copy', 1050, 1080, true, false, 1, 2],
  ]);
  assert.equal(day.blocks[2].item.title, '予定あり');
  assert.equal(day.blocks[2].item.calendar, '仕事B');
  assert.equal(day.blocks[1].item.title, 'カフェ');
});

test('四角: 見るだけ（相手のカレンダー）は、どれも動かさず、帯にもしない', () => {
  const day = gridDay(input({
    plans: [plan('映画', { start_time: '18:30:00', end_time: '20:00:00' })],
    shifts: [shift('a', { jobId: 'job-a' })], linkedJobIds: ['job-a'], readOnly: true,
  }), D);
  assert.deepEqual(day.bands, []);
  assert.deepEqual(brief(day).map(b => [b[0], b[5]]), [['s:a', false], ['p:映画', false]]);
});

test('四角: 時刻のない写しは終日に。ほかの日のものは出さない', () => {
  const day = gridDay(input({
    copies: [copy('z', { start_time: null, end_time: null, title: null }), copy('w', { date: '2026-11-13' })],
    shifts: [shift('n', { date: '2026-11-13' })], plans: [plan('明日', { start_date: '2026-11-13', end_date: '2026-11-13', start_time: '10:00:00' })],
  }), D);
  assert.deepEqual(day.allDayCopies.map(c => c.key), ['z']);
  assert.deepEqual(day.blocks, []);
});

test('知らせの文: 日時・重なり（2つまで）・まだ入っていないカレンダー', () => {
  const m = o => dropMessage({ date: '2026-11-12', from: 810, to: 900, resized: false, overlaps: [], missing: [], ...o });
  assert.equal(m(), '11/12(木) 13:30〜15:00 に動かしました');
  assert.equal(m({ resized: true }), '11/12(木) 13:30〜15:00 にしました');
  assert.equal(m({ from: 570, to: 600 }), '11/12(木) 9:30〜10:00 に動かしました');
  assert.equal(m({ overlaps: ['仕事A の定例'] }), '11/12(木) 13:30〜15:00 に動かしました。仕事A の定例と重なっています');
  assert.equal(m({ overlaps: ['仕事A の定例', '「映画」', 'カフェ のシフト'] }), '11/12(木) 13:30〜15:00 に動かしました。仕事A の定例・「映画」ほか1件と重なっています');
  assert.equal(m({ missing: ['仕事B'] }), '11/12(木) 13:30〜15:00 に動かしました。仕事B は、この日がまだ入っていません');
});

test('払う速さ: 離す前の 100ms の動きで測る（押してからの平均にしない）', () => {
  // 押して 700ms 止まり、そのあと 30ms で 60px 動かして離した
  const pts = [{ x: 300, t: 0 }, { x: 300, t: 700 }, { x: 280, t: 710 }, { x: 260, t: 720 }, { x: 240, t: 730 }];
  assert.equal(flickSpeed(pts, 730), -2);
  // 速く動かしてから 200ms 止まって離した → 速さは 0
  assert.equal(flickSpeed([{ x: 300, t: 0 }, { x: 200, t: 50 }], 250), 0);
  // 1つしかないときは 0
  assert.equal(flickSpeed([{ x: 300, t: 0 }], 0), 0);
});

test('払いが届いたか: 幅の22%を超えたか、30px を超えて 0.5px/ms より速い', () => {
  assert.equal(swipeGo(-90, 390, 0), true);
  assert.equal(swipeGo(-60, 390, -2), true);
  assert.equal(swipeGo(-60, 390, -0.1), false);
  assert.equal(swipeGo(-25, 390, -3), false);
  assert.equal(swipeGo(-60, 390, 2), false); // 最後に逆の向きへ速く戻した
});
