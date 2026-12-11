// シフト・バイト先・給与の実績（D20 の 5・D47 の手順4）。画面とホーム・カレンダーで共有する。
// 互換の st を通さず、jobs・shifts・salary_actuals の行を直接読み書きする。参照はバイト先の行の ID（名前では探さない）。
// 設定の締め日・給料日は、設定の行から読む（currentSettings。D47 の手順6）
import { rowsOf, currentSettings } from './sync.ts';
import { addM, monthDay, toDS } from './dates.ts';
import { shiftIncome, type ShiftIncome, type JobRates } from './money.ts';
import { sortByPosition, type JobRow, type SalaryActualRow, type ShiftRow } from './rows.ts';

// ---------- 読む ----------
/** バイト先（削除済みも含む。シフトと給与の実績が参照しているため）。並び順 */
export const allJobs = (): JobRow[] => sortByPosition(rowsOf('jobs'));
/** 選べるバイト先（削除済みを除く） */
export const activeJobs = (): JobRow[] => allJobs().filter(j => !j.deleted_at);
export const jobById = (id: string | null | undefined): JobRow | undefined => (id ? rowsOf('jobs').find(j => j.id === id) : undefined);
/** バイト先の名前（見つからなければ空） */
export const jobName = (id: string | null | undefined): string => jobById(id)?.name ?? '';
/** シフト（並び順） */
export const allShifts = (): ShiftRow[] => sortByPosition(rowsOf('shifts'));

const ym = (y: number, m: number): string => `${y}-${String(m + 1).padStart(2, '0')}`;
/** その月（m は 0 が1月）のシフト */
export const monthShifts = (y: number, m: number): ShiftRow[] => allShifts().filter(s => s.date.startsWith(`${ym(y, m)}-`));
export const closeDay = (y: number, m: number): number => currentSettings().shift_close_day >= 28 ? new Date(y, m + 1, 0).getDate() : currentSettings().shift_close_day;
/** 給料日（バイト先にあればそれ、なければ設定の給料日、なければ10日） */
export const jobPayDay = (job?: Pick<JobRow, 'pay_day'> | null): number => parseInt(String(job?.pay_day)) || currentSettings().shift_pay_day || 10;
export function jobCloseDayNum(job: Pick<JobRow, 'close_day'> | null | undefined, y: number, m: number): number {
  const cl = parseInt(String(job?.close_day)) || currentSettings().shift_close_day || 31;
  return cl >= 28 ? new Date(y, m + 1, 0).getDate() : cl;
}
/** 勤務した月（shiftM は 0 が1月）の給料が入る月（salary_actuals.pay_month。'YYYY-MM-01'） */
export const payMonthOf = (shiftY: number, shiftM: number): string => { const pm = addM(shiftY, shiftM, 1); return `${ym(pm.y, pm.m)}-01`; };
/** その勤務の月の給与の実績（入れていなければ undefined） */
export const getActualSalary = (jobId: string, shiftY: number, shiftM: number): SalaryActualRow | undefined =>
  rowsOf('salary_actuals').find(a => a.job_id === jobId && a.pay_month === payMonthOf(shiftY, shiftM));

/** 給料の計算に使うバイト先の値 */
export const jobRates = (job: JobRow | undefined): JobRates | undefined =>
  job && { wage: job.wage, nightStart: job.night_start, nightRate: job.night_rate, transport: job.transport };
/** 1回のシフトの給料（時給は、今のバイト先の時給で数える）。交通費は、その日に出るとき（commute）だけ、バイト先の交通費の往復分 */
export function calcShiftInc(shift: Pick<ShiftRow, 'job_id' | 'start_time' | 'end_time' | 'rest_minutes' | 'commute'>): ShiftIncome {
  return shiftIncome({ start: shift.start_time ?? '', end: shift.end_time ?? '', rest: shift.rest_minutes, commute: shift.commute }, jobRates(jobById(shift.job_id)));
}
export const totalShiftIncNoTransport = (y: number, m: number): number => monthShifts(y, m).reduce((a, s) => { const r = calcShiftInc(s); return a + r.wage + r.nightWage; }, 0);
export const jobMonthShifts = (jobId: string, y: number, m: number): ShiftRow[] => monthShifts(y, m).filter(s => s.job_id === jobId);
export const totalShiftIncForJob = (jobId: string, y: number, m: number): number => jobMonthShifts(jobId, y, m).reduce((a, s) => a + calcShiftInc(s).total, 0);
export const totalShiftIncNoTransportForJob = (jobId: string, y: number, m: number): number => jobMonthShifts(jobId, y, m).reduce((a, s) => { const r = calcShiftInc(s); return a + r.wage + r.nightWage; }, 0);

// ---------- 保存する変更（saveRows に渡す形） ----------
/** 'HH:MM' → DB の時刻（'HH:MM:00'） */
const toDbTime = (t: string): string => (t.length === 5 ? `${t}:00` : t);
const nextPosition = (rows: readonly { position?: number }[]): number => rows.reduce((max, r) => Math.max(max, r.position || 0), -1) + 1;

/** シフトの行の中身（作り直せるように、すべて送る）。交通費が出るか（commute）は、列を足す前の写しで無ければ true（DB の既定と同じ） */
export const shiftContent = ({ date, job_id, start_time, end_time, wage, rest_minutes, commute, position }: ShiftRow) =>
  ({ date, job_id, start_time, end_time, wage, rest_minutes, commute: commute !== false, position });

/**
 * 選んだ日それぞれにシフトを足す変更。時給は今のバイト先の時給を写す。
 * commute: その日に交通費が出るか（選んだ日すべてに同じ値。省くと出る）。金額はバイト先にだけ持ち、シフトには写さない
 */
export function insertShifts(job: JobRow, days: Iterable<string>, t: { start: string; end: string; rest: number; commute?: boolean }, newId: () => string) {
  let position = nextPosition(rowsOf('shifts'));
  return [...days].map(date => ({
    table: 'shifts', action: 'insert' as const, id: newId(),
    row: {
      date, job_id: job.id, start_time: toDbTime(t.start), end_time: toDbTime(t.end), wage: job.wage, rest_minutes: Math.max(0, t.rest),
      commute: t.commute !== false, position: position++,
    },
  }));
}

/** バイト先の入力の値 */
export interface JobInput { name: string; wage: number; nightStart: string; nightRate: number; transport: number; closeDay: number; payDay: number; color: string }
const jobFields = (i: JobInput) => ({
  name: i.name, color: i.color, wage: i.wage, night_start: toDbTime(i.nightStart || '22:00'), night_rate: i.nightRate,
  transport: i.transport, close_day: i.closeDay, pay_day: i.payDay,
});
const jobContent = (j: JobRow) => ({
  name: j.name, color: j.color, wage: j.wage, night_start: j.night_start, night_rate: j.night_rate,
  transport: j.transport, close_day: j.close_day, pay_day: j.pay_day, deleted_at: j.deleted_at, position: j.position,
});

/** バイト先を足す変更。削除済みのバイト先と同じ名前なら、その行を戻す（新しい行を作らない） */
export function addJobChange(i: JobInput, newId: () => string) {
  const dead = allJobs().find(j => j.deleted_at && j.name === i.name);
  if (dead) return { table: 'jobs', action: 'update' as const, id: dead.id, row: { ...jobContent(dead), ...jobFields(i), deleted_at: null } };
  return { table: 'jobs', action: 'insert' as const, id: newId(), row: { ...jobFields(i), deleted_at: null, position: nextPosition(rowsOf('jobs')) } };
}
/** バイト先を変える変更。シフトと給与の実績は ID で参照しているので、名前を変えても直さなくてよい */
export const updateJobChange = (job: JobRow, i: JobInput) =>
  ({ table: 'jobs', action: 'update' as const, id: job.id, row: { ...jobContent(job), ...jobFields(i) } });
/** バイト先を削除済みにする変更（行は消さない。シフトと給与の実績が参照しているため） */
export const deleteJobChange = (job: JobRow, now: string) =>
  ({ table: 'jobs', action: 'update' as const, id: job.id, row: { ...jobContent(job), deleted_at: job.deleted_at || now } });

/**
 * 給与の実績を入れる・消す変更。amount が 0 以下なら消す（なければ変更なし）。
 * payY・payM（1〜12）は振り込まれる年月、shiftY・shiftM（0〜11）は勤務した年月。見込みは、その月のシフトの給料（交通費のほか）
 * 新しい行の position は、カードの実績と共通の並び（2つのテーブルの最大の次）
 */
export function salaryChanges(job: JobRow, payY: number, payM: number, shiftY: number, shiftM: number, amount: number, newId: () => string) {
  const current = getActualSalary(job.id, shiftY, shiftM);
  if (amount <= 0) return current ? [{ table: 'salary_actuals', action: 'delete' as const, id: current.id }] : [];
  const row = {
    job_id: job.id, pay_month: payMonthOf(shiftY, shiftM), paid_on: toDS(payY, payM - 1, monthDay(payY, payM - 1, jobPayDay(job))),
    actual_amount: amount, estimated_amount: totalShiftIncNoTransportForJob(job.id, shiftY, shiftM),
  };
  if (current) return [{ table: 'salary_actuals', action: 'update' as const, id: current.id, row: { ...row, position: current.position } }];
  const position = Math.max(nextPosition(rowsOf('card_bill_actuals')), nextPosition(rowsOf('salary_actuals')));
  return [{ table: 'salary_actuals', action: 'insert' as const, id: newId(), row: { ...row, position } }];
}
