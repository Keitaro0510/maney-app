// 重なりと空きの計算（src/overlap.ts。D55）。アプリと MCP が同じものを使う
import test from 'node:test';
import assert from 'node:assert/strict';
import { dayBlocks, overlaps, planOverlaps, shiftOverlaps, overlapNotice, freeTimes, whatOf, labelOf } from '../src/overlap.ts';

const D = '2026-12-22';
const plan = (start, end, o = {}) => ({ id: 'new', title: '歯医者', start_date: D, end_date: D, start_time: start, end_time: end, done: false, ...o });
const copy = (start, end, o = {}) => ({ date: D, start_time: start, end_time: end, title: '定例', calendar: '仕事A', job_id: 'job-a', ...o });
// 設計書の例の日: 仕事A のシフト 10〜19時、仕事A の定例 11〜12時、仕事B の予定 14〜15時
const SRC = {
  plans: [],
  shifts: [{ date: D, job_id: 'job-a', start_time: '10:00:00', end_time: '19:00:00' }],
  jobs: [{ id: 'job-a', name: '仕事A' }, { id: 'cafe', name: 'カフェ' }],
  copies: [copy('11:00:00', '12:00:00'), copy('14:00:00', '15:00:00', { title: null, calendar: '仕事B', job_id: null })],
};
const EMPTY = { plans: [], shifts: [], jobs: SRC.jobs, copies: [] };
const span = b => [b.from / 60, b.to / 60];

test('空き: 勤務の外と、勤務中で会議なしを分ける', () => {
  assert.deepEqual(freeTimes(dayBlocks(SRC, D), 420, 1380, ['job-a']), {
    free: [{ from: '07:00', to: '10:00' }, { from: '19:00', to: '23:00' }],
    workFree: [{ from: '10:00', to: '11:00', job: '仕事A' }, { from: '12:00', to: '14:00', job: '仕事A' }, { from: '15:00', to: '19:00', job: '仕事A' }],
  });
});
test('空き: 会議のない勤務日は、シフトがまるごと workFree', () => {
  assert.deepEqual(freeTimes(dayBlocks({ ...SRC, copies: [] }, D), 420, 1380, ['job-a']).workFree, [{ from: '10:00', to: '19:00', job: '仕事A' }]);
});
test('空き: 結び付けていないバイト先は workFree に出ない', () => {
  assert.deepEqual(freeTimes(dayBlocks(SRC, D), 420, 1380, []).workFree, []);
});
test('空き: 何もない日は、調べる時間がまるごと空き', () => {
  assert.deepEqual(freeTimes(dayBlocks(EMPTY, D), 420, 1380, []), { free: [{ from: '07:00', to: '23:00' }], workFree: [] });
});
test('空き: 重なった予定をまとめて引き、調べる時間の外にはみ出さない', () => {
  const day = dayBlocks({ ...EMPTY, plans: [plan('06:00', '09:00', { id: 'a' }), plan('08:00', '08:30', { id: 'b' }), plan('22:00', '23:30', { id: 'c' })] }, D);
  assert.deepEqual(freeTimes(day, 420, 1380, []).free, [{ from: '09:00', to: '22:00' }]);
});
test('空き: 24時まで調べると、24:00 と返る', () => {
  assert.deepEqual(freeTimes(dayBlocks({ ...EMPTY, shifts: [{ date: D, job_id: 'cafe', start_time: '09:00', end_time: '22:00' }] }, D), 540, 1440, []).free, [{ from: '22:00', to: '24:00' }]);
});
test('空き: 勤務中の自分の予定も workFree から引く', () => {
  const day = dayBlocks({ ...SRC, copies: [], plans: [plan('13:00', '14:00')] }, D);
  assert.deepEqual(freeTimes(day, 420, 1380, ['job-a']).workFree.map(s => [s.from, s.to]), [['10:00', '13:00'], ['14:00', '19:00']]);
});

test('重なり: 結び付けた写しとシフトは数えず、ほかのカレンダーとは数える', () => {
  const [shift, linked, other] = dayBlocks(SRC, D).timed;
  assert.equal(overlaps(shift, linked), false);
  assert.equal(overlaps(linked, shift), false);
  assert.equal(overlaps(shift, other), true);
});
test('重なり: 予定は、シフトとも会議とも重なる。端が接するだけなら重ならない', () => {
  assert.deepEqual(planOverlaps(SRC, plan('11:30', '12:00')).map(o => labelOf(o.block)), ['仕事A のシフト', '仕事A の定例']);
  assert.deepEqual(planOverlaps(SRC, plan('19:00', '20:00')), []);
  assert.deepEqual(planOverlaps(SRC, plan('09:00', '10:00')), []);
});
test('重なり: 日付が違えば重ならない', () => {
  assert.deepEqual(planOverlaps(SRC, plan('11:30', '12:00', { start_date: '2026-12-23', end_date: '2026-12-23' })), []);
});
test('重なり: 終日の予定と写しは、重なりに数えず allDay に入る', () => {
  const src = { ...EMPTY, plans: [plan(null, null, { id: 'trip', title: '旅行' })], copies: [copy(null, null, { title: '出張' })] };
  assert.deepEqual(planOverlaps(src, plan('11:00', '12:00')), []);
  assert.deepEqual(dayBlocks(src, D).allDay.map(whatOf), ['予定「旅行」', '予定「出張（仕事A）」']);
  assert.deepEqual(dayBlocks(src, D).timed, []);
});
test('重なり: 終日の予定を入れるときは、何とも重ならない', () => {
  assert.deepEqual(planOverlaps(SRC, plan(null, null)), []);
});
test('重なり: 直している予定そのものは数えない', () => {
  const src = { ...EMPTY, plans: [plan('11:00', '12:00', { id: 'old', title: '前の時間' }), plan('11:00', '12:00', { id: 'other', title: '別' })] };
  assert.deepEqual(planOverlaps(src, plan('11:30', '12:30'), 'old').map(o => o.block.title), ['別']);
  assert.deepEqual(planOverlaps(src, plan('11:30', '12:30', { id: 'old' })).map(o => o.block.title), ['別']);
});
test('重なり: 何日もある予定は、初日と最終日を調べ、日付を付けて返す', () => {
  const at = (date, title) => copy('20:00', '21:00', { date, title });
  const src = { ...EMPTY, copies: [at('2026-12-22', '初日'), at('2026-12-23', '間'), at('2026-12-24', '最終日')] };
  const trip = plan('18:00', '20:30', { end_date: '2026-12-24' });
  assert.deepEqual(planOverlaps(src, trip).map(o => [o.date, o.block.title]), [['2026-12-22', '初日'], ['2026-12-24', '最終日']]);
});

test('埋まり: 終わりのない予定は1時間とみなし、24時で切る', () => {
  const day = dayBlocks({ ...EMPTY, plans: [plan('09:00', null, { id: 'a' }), plan('23:30', null, { id: 'b' })] }, D);
  assert.deepEqual(day.timed.map(b => [...span(b), b.endKnown]), [[9, 10, false], [23.5, 24, false]]);
});
test('埋まり: 済みの予定は数えない', () => {
  assert.deepEqual(dayBlocks({ ...EMPTY, plans: [plan('09:00', '10:00', { done: true })] }, D), { timed: [], allDay: [] });
});
test('埋まり: 何日もある予定は、初日・間の日・最終日で分かれる', () => {
  const src = { ...EMPTY, plans: [plan('18:00', '10:00', { end_date: '2026-12-24' })] };
  assert.deepEqual(dayBlocks(src, '2026-12-22').timed.map(span), [[18, 24]]);
  assert.deepEqual([dayBlocks(src, '2026-12-23').timed.length, dayBlocks(src, '2026-12-23').allDay.length], [0, 1]);
  assert.deepEqual(dayBlocks(src, '2026-12-24').timed.map(span), [[0, 10]]);
  assert.deepEqual(dayBlocks(src, '2026-12-25'), { timed: [], allDay: [] });
});
test('埋まり: 日をまたぐシフトは、その日の24時まで', () => {
  const day = dayBlocks({ ...EMPTY, shifts: [{ date: D, job_id: 'cafe', start_time: '22:00', end_time: '05:00' }] }, D);
  assert.deepEqual(day.timed.map(span), [[22, 24]]);
});
test('埋まり: 同じ日の予定で終わりが始まりより前なら、日をまたぐとみなして24時まで。同じ時刻なら1時間', () => {
  assert.deepEqual(dayBlocks({ ...EMPTY, plans: [plan('22:00', '02:00')] }, D).timed.map(span), [[22, 24]]);
  assert.deepEqual(dayBlocks({ ...EMPTY, plans: [plan('14:00', '14:00')] }, D).timed.map(span), [[14, 15]]);
});
test('埋まり: 24時に終わる写しは、24時まで埋まる', () => {
  const day = dayBlocks({ ...EMPTY, copies: [copy('23:00:00', '24:00:00')] }, D);
  assert.deepEqual(day.timed.map(span), [[23, 24]]);
});
test('埋まり: 早い順に並ぶ', () => {
  assert.deepEqual(dayBlocks({ ...SRC, plans: [plan('08:00', '09:00')] }, D).timed.map(b => b.from / 60), [8, 10, 11, 14]);
});

test('呼び名: MCP 用とアプリ用', () => {
  const day = dayBlocks({ ...SRC, plans: [plan('20:00', '21:00')] }, D);
  assert.deepEqual(day.timed.map(whatOf), ['バイト（仕事A）', '予定「定例（仕事A）」', '予定「予定あり（仕事B）」', '予定「歯医者」']);
  assert.deepEqual(day.timed.map(labelOf), ['仕事A のシフト', '仕事A の定例', '仕事B の予定', '「歯医者」']);
});

test('知らせ: 重なるものを、呼び名と時刻で出す。1日だけなら日付は付けない', () => {
  const n = overlapNotice(SRC, [plan('11:30', '12:00')]);
  assert.deepEqual(n.rows.map(r => [r.date, r.label, r.span]), [[null, '仕事A のシフト', '10:00〜19:00'], [null, '仕事A の定例', '11:00〜12:00']]);
  assert.deepEqual([n.more, n.allDay], [0, []]);
});
test('知らせ: 日付がいくつもあるときは、日付の順に3件まで。残りは件数だけ', () => {
  const days = ['2026-12-25', '2026-12-22', '2026-12-24', '2026-12-23'];
  const src = { ...EMPTY, copies: days.map(date => copy('10:00', '11:00', { date })) };
  const n = overlapNotice(src, days.map(d => plan('10:30', null, { start_date: d, end_date: d })));
  assert.deepEqual(n.rows.map(r => r.date), ['2026-12-22', '2026-12-23', '2026-12-24']);
  assert.equal(n.more, 1);
});
test('知らせ: 終日の予定は、重なりに数えずに添える。3日分まで', () => {
  const days = ['2026-12-21', '2026-12-22', '2026-12-23', '2026-12-24'];
  const src = { ...EMPTY, plans: [plan(null, null, { id: 'trip', title: '旅行', start_date: days[0], end_date: days[3] })], copies: [copy(null, null, { date: D, title: null, calendar: '仕事B' })] };
  assert.deepEqual(overlapNotice(src, [plan('10:00', '11:00')]), { rows: [], more: 0, allDay: [{ date: null, labels: ['「旅行」', '仕事B の予定'] }] });
  assert.deepEqual(overlapNotice(src, days.map(d => plan('10:00', '11:00', { start_date: d, end_date: d }))).allDay.map(a => a.date), days.slice(0, 3));
});
test('知らせ: 終日の予定を入れるときは、何も出さない。直すときは、自分自身を数えない', () => {
  assert.deepEqual(overlapNotice(SRC, [plan(null, null)]), { rows: [], more: 0, allDay: [] });
  const src = { ...EMPTY, plans: [plan('10:00', '11:00', { id: 'self' }), plan(null, null, { id: 'day' })] };
  assert.deepEqual(overlapNotice(src, [plan('10:30', null)], 'self').rows, []);
  assert.deepEqual(overlapNotice(src, [plan('10:30', null)], 'day').allDay, []);
});
test('知らせ: 終わりの時刻がない予定は、始まりだけを出す', () => {
  const src = { ...EMPTY, plans: [plan('10:00', null, { id: 'x' })] };
  assert.deepEqual(overlapNotice(src, [plan('10:30', '11:00')]).rows.map(r => r.span), ['10:00〜']);
});

// 動かしたシフトの重なり（D55 の3つ目。時間の枠で動かしたあとの知らせ）
const WITH_IDS = { ...SRC, shifts: [{ id: 'a1', date: D, job_id: 'job-a', start_time: '10:00:00', end_time: '19:00:00' }] };
const cafe = (start, end) => ({ id: 'c1', date: D, job_id: 'cafe', start_time: start, end_time: end });
const names = bs => bs.map(b => [b.kind, b.kind === 'copy' ? b.calendar : b.title]);
test('シフトの重なり: その日の予定・シフト・写しと比べる（早い順）', () => {
  assert.deepEqual(names(shiftOverlaps(WITH_IDS, cafe('11:30:00', '14:30:00'))), [['shift', '仕事A'], ['copy', '仕事A'], ['copy', '仕事B']]);
});
test('シフトの重なり: 結び付けたバイト先のシフトの中の会議は数えない。元のシフトも数えない', () => {
  const moved = { id: 'a1', date: D, job_id: 'job-a', start_time: '10:00:00', end_time: '19:00:00' };
  assert.deepEqual(names(shiftOverlaps(WITH_IDS, moved, 'a1')), [['copy', '仕事B']]);
});
test('シフトの重なり: 端が接するだけなら重ならない。ほかの日は見ない', () => {
  assert.deepEqual(shiftOverlaps(WITH_IDS, cafe('19:00:00', '20:00:00')), []);
  assert.deepEqual(shiftOverlaps(WITH_IDS, { ...cafe('11:00:00', '12:00:00'), date: '2026-12-23' }), []);
});
