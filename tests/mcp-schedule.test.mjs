// MCP の、空き時間と重なりの道具の返す形（supabase/functions/mcp/schedule-logic.ts。D55）。数え方は src/overlap.ts（tests/overlap.test.mjs）
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { freeTimeView, overlapView, overlapNote, overlapRows } from '../supabase/functions/mcp/schedule-logic.ts';
import { planOverlaps } from '../src/overlap.ts';

const D = '2026-12-22';
// 設計書の例の日。行は、DB から読んだ形（時刻は秒つき）
const SRC = {
  plans: [],
  shifts: [{ date: D, job_id: 'job-a', start_time: '10:00:00', end_time: '19:00:00' }],
  jobs: [{ id: 'job-a', name: '仕事A' }],
  copies: [
    { date: D, start_time: '11:00:00', end_time: '12:00:00', title: '定例', calendar: '仕事A', job_id: 'job-a' },
    { date: D, start_time: '14:00:00', end_time: '15:00:00', title: null, calendar: '仕事B', job_id: null },
  ],
};
const TRIP = { id: 'p1', title: '旅行', start_date: D, end_date: D, start_time: null, end_time: null, done: false };

test('freeTimeView: 空きと、勤務中で会議のない時間を分けて返す', () => {
  assert.deepEqual(freeTimeView(SRC, D, { linkedJobIds: ['job-a'] }), {
    date: '2026-12-22', weekday: '火', all_day: [],
    free: [{ from: '07:00', to: '10:00' }, { from: '19:00', to: '23:00' }],
    work_free: [{ from: '10:00', to: '11:00', job: '仕事A' }, { from: '12:00', to: '14:00', job: '仕事A' }, { from: '15:00', to: '19:00', job: '仕事A' }],
  });
});
test('freeTimeView: 調べる時間を変えられ、終日の予定は all_day に添える', () => {
  const view = freeTimeView({ ...SRC, plans: [TRIP], copies: [{ ...SRC.copies[0], start_time: null, end_time: null, title: '出張' }] }, D, { dayStart: '09:00', dayEnd: '20:00', linkedJobIds: [] });
  assert.deepEqual(view, {
    date: D, weekday: '火', all_day: [{ title: '旅行' }, { title: '出張（仕事A）' }],
    free: [{ from: '09:00', to: '10:00' }, { from: '19:00', to: '20:00' }], work_free: [],
  });
});

test('overlapView: シフトも会議も重なりに数える', () => {
  assert.deepEqual(overlapView(SRC, D, '11:30', '12:00'), {
    date: '2026-12-22', from: '11:30', to: '12:00', overlap: true, all_day: [],
    overlaps: [
      { from: '10:00', to: '19:00', what: 'バイト（仕事A）' },
      { from: '11:00', to: '12:00', what: '予定「定例（仕事A）」' },
    ],
  });
});
test('overlapView: 重ならないとき。終日の予定は all_day に添えるだけ', () => {
  assert.deepEqual(overlapView({ ...SRC, plans: [TRIP] }, D, '19:00', '20:00'), {
    date: D, from: '19:00', to: '20:00', overlap: false, all_day: [{ title: '旅行' }], overlaps: [],
  });
});
test('overlapView: 終わりを省くと1時間。24時は越えない', () => {
  assert.equal(overlapView(SRC, D, '09:30').to, '10:30');
  assert.equal(overlapView(SRC, D, '09:30').overlap, true);
  assert.equal(overlapView(SRC, D, '23:30').to, '24:00');
});

test('overlapNote: 予定を入れたあとに添える文', () => {
  const found = planOverlaps(SRC, { ...TRIP, id: 'new', start_time: '11:30', end_time: '12:00' });
  assert.equal(overlapNote(found), '（重なり: バイト（仕事A）10:00〜19:00、予定「定例（仕事A）」11:00〜12:00）');
  assert.deepEqual(overlapRows(found)[1], { date: D, from: '11:00', to: '12:00', what: '予定「定例（仕事A）」' });
  assert.equal(overlapNote([]), '');
});
test('overlapNote: 日付が2つにまたがるときは、日付も書く', () => {
  const src = { ...SRC, shifts: [], copies: [{ ...SRC.copies[0] }, { ...SRC.copies[0], date: '2026-12-23' }] };
  const found = planOverlaps(src, { ...TRIP, id: 'new', end_date: '2026-12-23', start_time: '11:30', end_time: '12:00' });
  assert.equal(overlapNote(found), '（重なり: 2026-12-22 予定「定例（仕事A）」11:00〜12:00、2026-12-23 予定「定例（仕事A）」11:00〜12:00）');
});
