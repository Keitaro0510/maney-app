// Claude から予定・タスクを入れる・変える MCP サーバー（Issue #190・D37）。Muse など、Claude 以外のつなぎ先には読むツールだけを出す（Issue #238・D46）。
// 認証は、Supabase Auth を OAuth 2.1 の認可サーバーにする。この関数は、トークンを確かめて、その人として動く（RLS が効く）。
// 書けるのは、予定（plans）・タスク（tasks）・シフト（shifts）・毎月のお金（fixed_costs。D48）だけ（Claude だけ）。家計簿・お金・ジムは、読むツールだけ（Claude にも Muse にも出す。D46。money-view.ts）。時給は、Claude に返さない（シフトを作るとき、バイト先の時給をコピーするだけ）。家計簿の記録は、直接は書けない。明細と照合して「提案」だけできる（reconcile_statement。アプリで承認したものだけ入る。D52）。
// 書き込みは、アプリと同じ apply_op（履歴・競合の検知・二重保存の防止つき）を通す。削除も履歴に残り、戻せる（docs/db/RESTORE.md）。
// DB や MCP に触れない部分は logic.ts（Node のテストあり）。
import 'jsr:@supabase/functions-js/edge-runtime.d.ts'

import { createMcpHandler, McpServer } from 'npm:@modelcontextprotocol/server@^2.0.0'
import { pipeline } from 'npm:@supabase/middleware@1'
import { withOAuthProtectedResource, withSupabase } from 'npm:@supabase/server@1'
import { z } from 'npm:zod@^4.3.6'

import {
  addDays, applyOpProblem, buildNewPlan, buildNewTask, buildPlanUpdate, buildTaskUpdate, describePlan, describeTask,
  findDuplicatePlan, findDuplicateTask, formatPlan, formatTask, formatShift, describeShift, buildNewShift, buildShiftUpdate, findDuplicateShift, isValidDate, isValidTime, norm, todayJst, MAX_BUDGET,
  planGroupOf, openPrepCount, prepChangesForPlanDelete,
  type CardRef, type JobFull, type JobRef, type Row,
} from './logic.ts'
import {
  moneySummary, moneySchedule, cardBills, salaries, formatLedger, formatFixedCost, gymView, daySchedule,
  type Rows,
} from './money-view.ts'
import { weeklyReview, reviewWeekStart, reviewInputFromRows, gymFromRows, type GymRows } from '../../../src/weekly-review.ts'
import type { DbRows } from '../../../src/rows.ts'
import type { CopyEvent, OverlapPlan, OverlapSource } from '../../../src/overlap.ts'
import { freeTimeView, notImportedNote, overlapRows, overlapView, savedCheck, savedNotes, type Missing, type SavedCheck } from './schedule-logic.ts'
import { buildCardBillProposal, buildSalaryProposal, planPayload, taskPayload, formatProposal } from './proposal-logic.ts'
import { planStatement, describeStatementPlan } from './statement-logic.ts'
import {
  buildNewFixedCost, buildFixedCostUpdate, buildFixedCostSwitch, findOverlappingFixedCost, isEnded, describeFixedCost,
} from './fixed-cost-logic.ts'

// deno-lint-ignore no-explicit-any
type Db = any

const text = (message: string, data?: unknown) => ({
  content: [{ type: 'text' as const, text: data === undefined ? message : `${message}\n${JSON.stringify(data, null, 2)}` }],
})
const problem = (message: string) => ({ isError: true, content: [{ type: 'text' as const, text: message }] })

/** 移行の番号（アプリと同じ。行がなければ 1） */
async function epochOf(db: Db): Promise<number> {
  const { data } = await db.from('sync_state').select('epoch').maybeSingle()
  return (data?.epoch as number | undefined) ?? 1
}

/** apply_op で保存する。成功なら null、だめなら、Claude に返す文面 */
async function applyOp(db: Db, changes: Row[]): Promise<string | null> {
  const { data, error } = await db.rpc('apply_op', { op: { id: crypto.randomUUID(), epoch: await epochOf(db), changes } })
  if (error) return `保存できませんでした: ${error.message}`
  return applyOpProblem(data)
}

async function cardsOf(db: Db): Promise<CardRef[]> {
  const { data, error } = await db.from('cards').select('id, name').is('deleted_at', null).order('position').order('id')
  if (error) throw new Error(error.message)
  return data as CardRef[]
}

/** 使えるバイト先（削除していないもの。時給つき。時給は、シフトを作るときのコピー元で、Claude には返さない） */
async function jobsOf(db: Db): Promise<JobFull[]> {
  const { data, error } = await db.from('jobs').select('id, name, wage').is('deleted_at', null).order('position').order('id')
  if (error) throw new Error(error.message)
  return data as JobFull[]
}

/** 名前を引くためのバイト先（削除済みも。過去のシフトの表示のため） */
async function jobNamesOf(db: Db): Promise<JobRef[]> {
  const { data } = await db.from('jobs').select('id, name')
  return (data as JobRef[]) ?? []
}

async function nextPosition(db: Db, table: 'plans' | 'tasks' | 'shifts' | 'fixed_costs'): Promise<number> {
  const { data, error } = await db.from(table).select('position').order('position', { ascending: false }).limit(1)
  if (error) throw new Error(error.message)
  return ((data?.[0]?.position as number | undefined) ?? -1) + 1
}

async function getRow(db: Db, table: 'plans' | 'tasks' | 'shifts' | 'fixed_costs', id: string): Promise<Row | null> {
  const { data, error } = await db.from(table).select('*').eq('id', id).maybeSingle()
  if (error) throw new Error(error.message)
  return data as Row | null
}

/** まとまりを見分けるための予定の一覧（準備のタスク。D44） */
async function plansForGroup(db: Db): Promise<Row[]> {
  const { data, error } = await db.from('plans').select('id, title, start_date, end_date, position')
  if (error) throw new Error(error.message)
  return data as Row[]
}

/** ひもづけ先の予定を、まとまりの初日に直す（何日もある予定は初日にひもづける。D44）。ない予定なら null */
async function anchorPlan(db: Db, planId: string): Promise<{ anchor: Row; group: Row[] } | null> {
  const group = planGroupOf(await plansForGroup(db), planId)
  return group.length ? { anchor: group[0], group } : null
}

/** その予定（まとまり）の準備のタスク */
async function prepTasksOf(db: Db, planIds: string[]): Promise<Row[]> {
  const { data, error } = await db.from('tasks').select('*').in('plan_id', planIds)
  if (error) throw new Error(error.message)
  return data as Row[]
}

const notFound = (what: string, tool: string): ReturnType<typeof problem> =>
  problem(`その${what}が見つかりません（消されたか、id が違います）。${tool} で、id を確かめてください`)

// ---------------- 入力の形 ----------------
const date = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'YYYY-MM-DD の形で')
const time = z.string().regex(/^\d{2}:\d{2}$/, 'HH:MM の形で（24時間）')
const id = z.string().uuid().describe('list_plans / list_tasks で確かめた id')
const tags = z.array(z.string().min(1).max(60)).max(20)
/** 終わりの時刻は 24:00 も使える */
const isEndTime = (t: string): boolean => t === '24:00' || isValidTime(t)

const PLAN_ASK = '時間（開始・終了）、予算（金額）、払い方（現金かカードか。カードならどのカードか）を、ユーザーが言っていないときは、呼ぶ前に必ず聞くこと。聞いて「なし」「決まっていない」と言われたら、省いて呼ぶ。'

/** 表を全部読む（PostgREST は1回に1000行までなので、分けて読む）。build で絞り込みを足す */
async function selectAll(db: Db, table: string, columns: string, build: (q: Db) => Db = q => q): Promise<Row[]> {
  const out: Row[] = []
  for (let from = 0; ; from += 1000) {
    const { data, error } = await build(db.from(table).select(columns)).order('id').range(from, from + 999)
    if (error) throw new Error(`${table} を読めませんでした: ${error.message}`)
    out.push(...(data as Row[]))
    if ((data as Row[]).length < 1000) return out
  }
}

/** 会社の予定の写し（D55）。カレンダーごとの「AI に見せる範囲」で絞った分だけが、DB の関数から返る。
 *  読めないときは投げる（空にすると「重なりなし・空いている」と答えてしまう） */
async function copiesOf(db: Db, from: string, to: string): Promise<{ copies: CopyEvent[]; linkedJobIds: string[]; missing: Missing[] }> {
  const { data, error } = await db.rpc('calendar_events_for_ai', { p_from: from, p_to: to })
  if (error || !data) throw new Error(`会社のカレンダーを読めませんでした: ${error?.message ?? '応答が空です'}`)
  return { copies: data.events as CopyEvent[], linkedJobIds: data.linked_job_ids as string[], missing: (data.missing ?? []) as Missing[] }
}

/** from〜to の、予定・シフト・写し。どれか1つでも読めなければ投げる */
async function scheduleRows(db: Db, from: string, to: string): Promise<{ plans: Row[]; shifts: Row[]; jobs: Row[]; copies: CopyEvent[]; linkedJobIds: string[]; missing: Missing[] }> {
  const [plans, shifts, jobs, copied] = await Promise.all([
    selectAll(db, 'plans', 'id, title, start_date, end_date, start_time, end_time, done', q => q.lte('start_date', to).gte('end_date', from)),
    selectAll(db, 'shifts', 'id, date, job_id, start_time, end_time', q => q.gte('date', from).lte('date', to)),
    selectAll(db, 'jobs', 'id, name'),
    copiesOf(db, from, to),
  ])
  return { plans, shifts, jobs, ...copied }
}

/** 保存した予定の、初日と最終日を調べる（重なり・終日の予定・まだ入っていない会社の予定）。調べられなければ null（保存は取り消さない） */
async function checkSaved(db: Db, plan: Row): Promise<SavedCheck | null> {
  try {
    const p = plan as unknown as OverlapPlan
    const [first, last] = await Promise.all([...new Set([p.start_date, p.end_date])].map(d => scheduleRows(db, d, d)))
    const rows = last ? { plans: [...first.plans, ...last.plans.filter(x => !first.plans.some(y => y.id === x.id))], shifts: [...first.shifts, ...last.shifts],
      jobs: first.jobs, copies: [...first.copies, ...last.copies] } : first
    return savedCheck(rows as unknown as OverlapSource, p, [...first.missing, ...(last?.missing ?? [])])
  } catch (e) {
    console.error('重なりを調べられませんでした', e)
    return null
  }
}
const OVERLAP_UNKNOWN = '（重なりは確かめられませんでした）'

/** お金の計算（src/money.ts）に渡す行。アプリの currentRows() と同じ形。家計簿は、残高の基準日と、カードの集計に要る2か月前より後だけ、シフトは半年前より後だけ読む */
async function moneyRows(db: Db, today: string): Promise<Rows & Record<string, Row[]>> {
  const settings = await selectAll(db, 'settings', '*')
  const base = String(settings[0]?.base_date ?? today)
  const ledgerFrom = [base, addDays(today, -95)].sort()[0]
  const [cards, jobs, ledger_entries, shifts, plans, fixed_costs, withdrawals, salary_actuals, card_bill_actuals, categories] = await Promise.all([
    selectAll(db, 'cards', '*'), selectAll(db, 'jobs', '*'),
    selectAll(db, 'ledger_entries', '*', q => q.gte('date', ledgerFrom)),
    selectAll(db, 'shifts', '*', q => q.gte('date', addDays(today, -190))),
    selectAll(db, 'plans', '*'), selectAll(db, 'fixed_costs', '*'),
    selectAll(db, 'withdrawals', '*', q => q.gte('date', ledgerFrom)),
    selectAll(db, 'salary_actuals', '*'), selectAll(db, 'card_bill_actuals', '*'), selectAll(db, 'categories', 'id, name, kind'),
  ])
  return { settings, cards, jobs, ledger_entries, shifts, plans, fixed_costs, withdrawals, salary_actuals, card_bill_actuals, categories } as unknown as Rows & Record<string, Row[]>
}

/** canWrite: 書き込みのツールを出すか。Claude（とアプリ）だけ。Muse など、それ以外のつなぎ先は読むだけ（D46。DB のトリガーでも止める）。
 *  家計簿・お金・ジムを読むツールは、だれにでも出す（D46。2026-12-04 にユーザーが Claude にも見せると決めた） */
function registerTools(server: McpServer, db: Db, canWrite: boolean): void {
  // deno-lint-ignore no-explicit-any
  const writeTool: typeof server.registerTool = canWrite ? server.registerTool.bind(server) : ((() => undefined) as any)
  // ---------- 読む ----------
  server.registerTool('list_cards', {
    description: '登録されているカードの名前の一覧（予定の払い方で、カード払いのときに、どのカードか確かめるため）。',
    inputSchema: z.object({}),
    annotations: { readOnlyHint: true },
  }, async () => {
    const cards = await cardsOf(db)
    return text(cards.length ? `カードは ${cards.length} 枚です。` : 'カードは登録されていません。', cards.map(c => c.name))
  })

  server.registerTool('list_plans', {
    description: '予定の一覧（変える・消す・済みにする相手の id を調べるときにも使う）。期間は、その期間に重なる予定。省くと、今日から60日先まで。会社のカレンダーの予定は含まない（それは get_day_schedule で読む）。',
    inputSchema: z.object({
      from: date.optional().describe('この日から（省くと今日）'),
      to: date.optional().describe('この日まで（省くと from の60日後）'),
      query: z.string().max(100).optional().describe('タイトル・メモに含まれる言葉'),
      limit: z.number().int().min(1).max(100).default(50),
    }),
    annotations: { readOnlyHint: true },
  }, async ({ from, to, query, limit }) => {
    const start = from ?? todayJst()
    const end = to ?? addDays(start, 60)
    const { data, error } = await db.from('plans').select('*').lte('start_date', end).gte('end_date', start)
      .order('start_date').order('start_time', { nullsFirst: true }).limit(200)
    if (error) return problem(`予定を読めませんでした: ${error.message}`)
    const cards = await cardsOf(db)
    const q = query ? norm(query) : ''
    const rows = (data as Row[]).filter(p => !q || norm(`${p.title} ${p.memo}`).includes(q)).slice(0, limit).map(p => formatPlan(p, cards))
    return text(`${start}〜${end} の予定は ${rows.length} 件です。`, rows)
  })

  server.registerTool('list_tasks', {
    description: 'タスクの一覧（変える・消す・着手する・済みにする相手の id を調べるときにも使う）。省くと、まだ終えていないタスクを、期限の近い順に。それぞれ status（todo: 未着手・doing: 着手中・done: 済み）と、取りかかった日時（started_at）を返す。今取りかかっているものは status に doing。',
    inputSchema: z.object({
      include_done: z.boolean().default(false).describe('済みのタスクも含める'),
      status: z.enum(['todo', 'doing']).optional().describe('この段階のものだけ（todo: 未着手・doing: 着手中）'),
      due_before: date.optional().describe('この日までが期限のもの（期限なしは含めない）'),
      query: z.string().max(100).optional().describe('タイトル・メモに含まれる言葉'),
      plan_id: z.string().uuid().optional().describe('この予定の準備のタスクだけ（list_plans で確かめた id。何日もある予定は、どの日の id でもよい）'),
      limit: z.number().int().min(1).max(100).default(50),
    }),
    annotations: { readOnlyHint: true },
  }, async ({ include_done, status, due_before, query, plan_id, limit }) => {
    const plans = await plansForGroup(db)
    let q = db.from('tasks').select('*')
    if (!include_done || status) q = q.is('completed_at', null)
    if (status === 'doing') q = q.not('started_at', 'is', null)
    if (status === 'todo') q = q.is('started_at', null)
    if (due_before) q = q.lte('due_date', due_before)
    if (plan_id) {
      const group = planGroupOf(plans, plan_id)
      if (!group.length) return notFound('予定', 'list_plans')
      q = q.in('plan_id', group.map(p => p.id))
    }
    const { data, error } = await q.order('due_date', { ascending: true, nullsFirst: false }).order('position').limit(200)
    if (error) return problem(`タスクを読めませんでした: ${error.message}`)
    const w = query ? norm(query) : ''
    const rows = (data as Row[]).filter(t => !w || norm(`${t.title} ${t.memo}`).includes(w)).slice(0, limit).map(t => formatTask(t, plans))
    return text(`タスクは ${rows.length} 件です。`, rows)
  })

  server.registerTool('list_shifts', {
    description: 'バイトのシフトの一覧（バイト先の名前・日付・曜日・開始と終了・休憩・実働時間・交通費が出る日か（commute））。「バイト」「シフト」の予定は、list_plans ではなく、こちら。id は、変える・消すときに使う。期間は、その期間のシフト。省くと、今日から30日先まで。',
    inputSchema: z.object({
      from: date.optional().describe('この日から（省くと今日）'),
      to: date.optional().describe('この日まで（省くと from の30日後）'),
      limit: z.number().int().min(1).max(100).default(60),
    }),
    annotations: { readOnlyHint: true },
  }, async ({ from, to, limit }) => {
    const start = from ?? todayJst()
    const end = to ?? addDays(start, 30)
    const { data, error } = await db.from('shifts').select('id, date, job_id, start_time, end_time, rest_minutes, commute')
      .gte('date', start).lte('date', end).order('date').order('start_time').limit(limit)
    if (error) return problem(`シフトを読めませんでした: ${error.message}`)
    const jobNames = await jobNamesOf(db)
    const rows = (data as Row[]).map(s => formatShift(s, jobNames))
    return text(`${start}〜${end} のシフトは ${rows.length} 件です。`, rows.map(r => ({ ...r, summary: describeShift(r) })))
  })

  server.registerTool('list_jobs', {
    description: 'バイト先の名前の一覧（シフトを入れるとき、どのバイト先か確かめるため）。時給などは返さない。',
    inputSchema: z.object({}),
    annotations: { readOnlyHint: true },
  }, async () => {
    const jobs = await jobsOf(db)
    return text(jobs.length ? `バイト先は ${jobs.length} 件です。` : 'バイト先は登録されていません。', jobs.map(j => j.name))
  })

  // ---------- シフト ----------
  const SHIFT_ASK = '休憩（分）を、ユーザーが言っていないときは、呼ぶ前に聞くこと（「なし」と言われたら 0）。バイト先が1つだけなら、聞かずにそれでよい。複数あって指定がないときは、list_jobs で確かめて聞く。'
  const COMMUTE = 'その日に交通費が出るか。出る日は true（金額はバイト先に入れた交通費の往復分で、指定しない）。在宅・送ってもらう日など、交通費が出ないとユーザーが言った日は false。'
  writeTool('add_shift', {
    description: `バイトのシフトを1件追加する。${SHIFT_ASK} 時給は指定しない（バイト先の時給が自動で入る）。交通費は、出ない日だけ commute を false にする（省くと出る）。退勤は、出勤より後の時刻にする（日をまたぐシフトは、アプリでも入れられない）。日付は YYYY-MM-DD（今日の日付から計算して渡す）。同じバイト先・同じ日・同じ時間のシフトがすでにあるときは、入れずに知らせる。シフトを入れると、今年の収入の予想が変わる。`,
    inputSchema: z.object({
      job: z.string().min(1).max(100).describe('バイト先の名前'),
      date: date,
      start_time: time.describe('出勤'),
      end_time: time.describe('退勤（出勤より後）'),
      rest_minutes: z.number().int().min(0).max(720).optional().describe('休憩（分）。省くと 0'),
      commute: z.boolean().optional().describe(`${COMMUTE}省くと true`),
      allow_duplicate: z.boolean().default(false),
    }),
  }, async (input) => {
    const jobs = await jobsOf(db)
    const built = buildNewShift(input, jobs, await nextPosition(db, 'shifts'))
    if (!built.ok) return problem(built.error)
    if (!input.allow_duplicate) {
      const { data } = await db.from('shifts').select('id, job_id, date, start_time, end_time').eq('date', input.date)
      const dup = findDuplicateShift((data as Row[]) ?? [], String(built.value.job_id), input.date, input.start_time, input.end_time)
      if (dup) return text(`同じシフトがすでにあるので、入れませんでした（id: ${dup.id}）。別のシフトとして入れるなら allow_duplicate を true にして、もう一度呼んでください。`)
    }
    const rowId = crypto.randomUUID()
    const failed = await applyOp(db, [{ table: 'shifts', action: 'insert', id: rowId, row: built.value }])
    if (failed) return problem(failed)
    return text(`シフトを追加しました: ${describeShift(formatShift({ ...built.value, id: rowId }, await jobNamesOf(db)))}`, { id: rowId })
  })

  writeTool('update_shift', {
    description: 'シフトを変える（バイト先・日付・出勤・退勤・休憩・交通費が出るか）。変えたい項目だけ渡す。時間を変えるときは、出勤と退勤の両方がそろって、退勤が出勤より後になること。バイト先を変えると、時給も新しいバイト先のものになる。id は list_shifts で確かめる。シフトを変えると、今年の収入の予想が変わる。',
    inputSchema: z.object({
      id,
      job: z.string().min(1).max(100).optional().describe('バイト先の名前'),
      date: date.optional(),
      start_time: time.optional(),
      end_time: time.optional(),
      rest_minutes: z.number().int().min(0).max(720).optional(),
      commute: z.boolean().optional().describe(`${COMMUTE}省くと今のまま`),
    }),
    annotations: { idempotentHint: true },
  }, async ({ id: shiftId, ...patch }) => {
    const current = await getRow(db, 'shifts', shiftId)
    if (!current) return notFound('シフト', 'list_shifts')
    const built = buildShiftUpdate(current, patch, await jobsOf(db))
    if (!built.ok) return problem(built.error)
    const names = await jobNamesOf(db)
    if (!Object.keys(built.value.changes).length) return text(`変更はありません: ${describeShift(formatShift(current, names))}`)
    const failed = await applyOp(db, [{ table: 'shifts', action: 'update', id: shiftId, base: current.updated_at, row: built.value.changes }])
    if (failed) return problem(failed)
    return text(`シフトを変えました: ${describeShift(formatShift({ ...current, ...built.value.merged }, names))}`)
  })

  writeTool('delete_shift', {
    description: 'シフトを削除する。削除は履歴に残り、あとから戻せるが、ユーザーに、どのシフトを消すか確かめてから呼ぶこと。シフトを消すと、今年の収入の予想が変わる。id は list_shifts で確かめる。',
    inputSchema: z.object({ id }),
    annotations: { destructiveHint: true },
  }, async ({ id: shiftId }) => {
    const current = await getRow(db, 'shifts', shiftId)
    if (!current) return notFound('シフト', 'list_shifts')
    const failed = await applyOp(db, [{ table: 'shifts', action: 'delete', id: shiftId, base: current.updated_at }])
    if (failed) return problem(failed)
    return text(`シフトを削除しました: ${describeShift(formatShift(current, await jobNamesOf(db)))}`)
  })

  // ---------- 予定 ----------
  writeTool('add_plan', {
    description: `予定を1件追加する。${PLAN_ASK} カードで払うときは、先に list_cards でカードの名前を確かめる。日付は YYYY-MM-DD（今日の日付から計算して渡す）。同じタイトル・同じ日の予定がすでにあるときは、入れずに知らせる。`,
    inputSchema: z.object({
      title: z.string().min(1).max(200),
      start_date: date.describe('はじめの日'),
      end_date: date.optional().describe('終わりの日（複数日のとき。省くと1日だけ）'),
      start_time: time.optional().describe('開始時刻（省くと終日）'),
      end_time: time.optional().describe('終了時刻（開始時刻があるときだけ）'),
      budget: z.number().int().min(0).max(MAX_BUDGET).optional().describe('予算（円）。省くと 0'),
      payment: z.enum(['cash', 'card']).optional().describe('払い方。cash＝現金、card＝カード'),
      card: z.string().max(100).optional().describe('カードの名前（カード払いのとき）'),
      memo: z.string().max(2000).optional(),
      allow_duplicate: z.boolean().default(false).describe('同じ予定がすでにあっても、別の予定として入れる'),
    }),
  }, async (input) => {
    const cards = await cardsOf(db)
    const built = buildNewPlan(input, cards, await nextPosition(db, 'plans'))
    if (!built.ok) return problem(built.error)
    if (!input.allow_duplicate) {
      const { data } = await db.from('plans').select('id, title, start_date').eq('start_date', input.start_date)
      const dup = findDuplicatePlan((data as Row[]) ?? [], input.title, input.start_date)
      if (dup) return text(`同じ予定がすでにあるので、入れませんでした（id: ${dup.id}）。別の予定として入れるなら allow_duplicate を true にして、もう一度呼んでください。`)
    }
    const rowId = crypto.randomUUID()
    const failed = await applyOp(db, [{ table: 'plans', action: 'insert', id: rowId, row: built.value }])
    if (failed) return problem(failed)
    const check = await checkSaved(db, { ...built.value, id: rowId })
    return text(`予定を追加しました: ${describePlan(formatPlan({ ...built.value, id: rowId }, cards))}${check ? savedNotes(check) : OVERLAP_UNKNOWN}`,
      { id: rowId, ...(check?.found.length ? { overlaps: overlapRows(check.found) } : {}) })
  })

  writeTool('update_plan', {
    description: `予定を変える（日付・時間・予算・払い方・タイトル・メモ・済み）。変えたい項目だけ渡す。はじめの日だけ変えると、期間の長さを保って終わりの日もずれる。時間を消して終日にするときは start_time に null。カード払いから現金にするときは payment を cash に。id は list_plans で確かめる。時間・予算・払い方を足したり変えたりするとき、ユーザーが具体的に言っていなければ、聞いてから呼ぶこと。`,
    inputSchema: z.object({
      id,
      title: z.string().min(1).max(200).optional(),
      start_date: date.optional(),
      end_date: date.optional(),
      start_time: time.nullable().optional().describe('null で時間を消す（終日）'),
      end_time: time.nullable().optional().describe('null で終了時刻を消す'),
      budget: z.number().int().min(0).max(MAX_BUDGET).optional(),
      payment: z.enum(['cash', 'card']).optional(),
      card: z.string().max(100).optional(),
      memo: z.string().max(2000).optional(),
      done: z.boolean().optional().describe('済みにする（予算に含めなくなる）／戻す'),
    }),
    annotations: { idempotentHint: true },
  }, async ({ id: planId, ...patch }) => {
    const current = await getRow(db, 'plans', planId)
    if (!current) return notFound('予定', 'list_plans')
    const cards = await cardsOf(db)
    const built = buildPlanUpdate(current, patch, cards)
    if (!built.ok) return problem(built.error)
    if (!Object.keys(built.value.changes).length) return text(`変更はありません: ${describePlan(formatPlan(current, cards))}`)
    const failed = await applyOp(db, [{ table: 'plans', action: 'update', id: planId, base: current.updated_at, row: built.value.changes }])
    if (failed) return problem(failed)
    // 済みにしたとき、終わっていない準備のタスクがあれば知らせる（D44。止めはしない）
    let note = ''
    if (built.value.changes.done === true) {
      const group = planGroupOf(await plansForGroup(db), planId).map(p => String(p.id))
      const ids = group.length ? group : [planId]
      const left = openPrepCount(await prepTasksOf(db, ids), ids)
      if (left) note = `\nこの予定の準備のタスクが、まだ ${left} 件終わっていません（list_tasks の plan_id で確かめられます）。ユーザーに伝えてください。`
    }
    // 日付か時刻を変えたときだけ、重なりを調べる（D55）
    const merged: Row = { ...current, ...built.value.merged }
    const moved = !merged.done && ['start_date', 'end_date', 'start_time', 'end_time'].some(k => k in built.value.changes)
    const check = moved ? await checkSaved(db, merged) : undefined
    return text(`予定を変えました: ${describePlan(formatPlan(merged, cards))}${check ? savedNotes(check) : check === null ? OVERLAP_UNKNOWN : ''}${note}`,
      check?.found.length ? { overlaps: overlapRows(check.found) } : undefined)
  })

  writeTool('delete_plan', {
    description: '予定を削除する。削除は履歴に残り、あとから戻せるが、ユーザーに、どの予定を消すか確かめてから呼ぶこと。id は list_plans で確かめる。準備のタスクがひもづいている予定は、prep_tasks を省くと消さずに件数を返すので、「一緒に消す（delete）」か「タスクは残す（keep。ひもづけだけ外す）」かをユーザーに聞いてから、prep_tasks を付けて呼び直す。',
    inputSchema: z.object({
      id,
      prep_tasks: z.enum(['delete', 'keep']).optional().describe('ひもづいた準備のタスクを、delete＝一緒に消す／keep＝残してひもづけだけ外す'),
    }),
    annotations: { destructiveHint: true },
  }, async ({ id: planId, prep_tasks }) => {
    const current = await getRow(db, 'plans', planId)
    if (!current) return notFound('予定', 'list_plans')
    const cards = await cardsOf(db)
    // 準備のタスクは、予定の削除と同じ1回の保存で直す（アプリと同じ。DB の外部キーは安全網。D44）
    const linked = await prepTasksOf(db, [planId])
    if (linked.length && !prep_tasks) {
      return text(`この予定には、準備のタスクが ${linked.length} 件あります（${linked.map(t => `「${t.title}」`).join('、')}）。まだ消していません。一緒に消すか（prep_tasks: "delete"）、タスクは残してひもづけだけ外すか（prep_tasks: "keep"）を、ユーザーに聞いてから、もう一度呼んでください。`)
    }
    const prepChanges = prep_tasks ? prepChangesForPlanDelete(linked, prep_tasks) : []
    const failed = await applyOp(db, [...prepChanges, { table: 'plans', action: 'delete', id: planId, base: current.updated_at }])
    if (failed) return problem(failed)
    const prepNote = !linked.length ? '' : prep_tasks === 'delete' ? `（準備のタスク ${linked.length} 件も消しました）` : `（準備のタスク ${linked.length} 件は、ひもづけを外して残しました）`
    return text(`予定を削除しました: ${describePlan(formatPlan(current, cards))}${prepNote}`)
  })

  // ---------- 毎月のお金（固定費。D48） ----------
  // 行の中身の決まりと「ある月から変える」は、アプリと同じ src/monthly.ts（fixed-cost-logic.ts から使う）。保存はアプリと同じ apply_op
  const month = z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/, 'YYYY-MM の形で（例: 2026-12）')
  const fcId = z.string().uuid().describe('list_fixed_costs で確かめた id')
  const fcAmount = z.number().int().min(0).max(MAX_BUDGET).describe('金額（円・整数）')
  const fcDay = z.number().int().min(1).max(31).describe('毎月何日か（1〜31。29〜31日は、その日がない月は月末として数える）')
  const fcPayment = z.enum(['card', 'bank', 'cash']).describe('払い方（支出のとき）。card＝カード、bank＝口座からの引き落とし・振込、cash＝現金')
  const fcCard = z.string().min(1).max(100).describe('カードの名前（カード払いのとき。list_cards にある名前）')
  const fcView = async (row: Row): Promise<Row> => formatFixedCost(row, await selectAll(db, 'cards', 'id, name'))
  const FC_EFFECT = '変えると、カードの引き落とし（list_card_bills）・お金の予定（list_money_schedule）・使えるお金（get_money_summary）の見込みも変わる。'

  writeTool('add_fixed_cost', {
    description: `毎月のお金（家賃・サブスク・仕送りなど、毎月決まった日に動くお金）を1件追加する。金額・日・払い方・カードをユーザーが言っていないときは、呼ぶ前に聞くこと。カード払いなら先に list_cards で名前を確かめる。kind は expense＝支出、income＝収入（入金）。収入は口座に入るものとして数えるので、payment と card は省く。from_month・until_month は YYYY-MM（省くと「ずっと」）。同じ名前で期間が重なる毎月のお金がすでにあるときは、入れずに知らせる（別のものとして入れるなら allow_duplicate を true に）。${FC_EFFECT}`,
    inputSchema: z.object({
      name: z.string().min(1).max(100).describe('名前（例: 家賃、Claude）'),
      kind: z.enum(['expense', 'income']).describe('expense＝支出、income＝収入（入金）'),
      amount: fcAmount,
      day: fcDay,
      payment: fcPayment.optional(),
      card: fcCard.optional(),
      from_month: month.optional().describe('数え始める月（YYYY-MM）。省くと、前から続いている'),
      until_month: month.optional().describe('数える最後の月（YYYY-MM）。省くと、ずっと続く'),
      allow_duplicate: z.boolean().default(false).describe('同じ名前で期間が重なるものがあっても、別のものとして入れる'),
    }),
  }, async (input) => {
    const cards = await cardsOf(db)
    const built = buildNewFixedCost(input, cards, await nextPosition(db, 'fixed_costs'))
    if (!built.ok) return problem(built.error)
    if (!input.allow_duplicate) {
      const dup = findOverlappingFixedCost(await selectAll(db, 'fixed_costs', '*'), input.name, input.from_month, input.until_month)
      if (dup) return text(`同じ名前で期間が重なる毎月のお金がすでにあるので、入れませんでした: ${describeFixedCost(await fcView(dup))}（id: ${dup.id}）。中身を変えるなら update_fixed_cost か switch_fixed_cost を、別のものとして入れるなら allow_duplicate を true にして、もう一度呼んでください。`)
    }
    const rowId = crypto.randomUUID()
    const failed = await applyOp(db, [{ table: 'fixed_costs', action: 'insert', id: rowId, row: built.value }])
    if (failed) return problem(failed)
    const view = await fcView({ ...built.value, id: rowId })
    return text(`毎月のお金を追加しました: ${describeFixedCost(view)}`, view)
  })

  writeTool('update_fixed_cost', {
    description: `毎月のお金を変える（名前・種類・金額・日・払い方・カード・いつから・いつまで）。変えたい項目だけ渡す。from_month・until_month に null を渡すと、その制限を消す（前から続いている・ずっと続く）。金額や日を書き換えると、期間内のすべての月（過去の月も含む）がその値で数え直される。ある月から金額や日が変わるときは、これではなく switch_fixed_cost を使うこと。やめるときは、until_month を最後に払う月にする。カードを変えるときは、先に list_cards で名前を確かめる。id は list_fixed_costs で確かめる。${FC_EFFECT}`,
    inputSchema: z.object({
      id: fcId,
      name: z.string().min(1).max(100).optional(),
      kind: z.enum(['expense', 'income']).optional().describe('expense＝支出、income＝収入（入金）'),
      amount: fcAmount.optional(),
      day: fcDay.optional(),
      payment: fcPayment.optional(),
      card: fcCard.optional(),
      from_month: month.nullable().optional().describe('数え始める月（YYYY-MM）。null で「前から続いている」にする'),
      until_month: month.nullable().optional().describe('数える最後の月（YYYY-MM）。null で「ずっと続く」にする'),
    }),
    annotations: { idempotentHint: true },
  }, async ({ id: rowId, ...patch }) => {
    const current = await getRow(db, 'fixed_costs', rowId)
    if (!current) return notFound('毎月のお金', 'list_fixed_costs')
    const built = buildFixedCostUpdate(current, patch, await cardsOf(db))
    if (!built.ok) return problem(built.error)
    if (!Object.keys(built.value.changes).length) return text(`変更はありません: ${describeFixedCost(await fcView(current))}`)
    const failed = await applyOp(db, [{ table: 'fixed_costs', action: 'update', id: rowId, base: current.updated_at, row: built.value.changes }])
    if (failed) return problem(failed)
    const view = await fcView(built.value.merged)
    return text(`毎月のお金を変えました: ${describeFixedCost(view)}`, view)
  })

  writeTool('switch_fixed_cost', {
    description: `毎月のお金の中身を、ある月から変える（値上げ・プランの変更・引き落とし日の変更など）。元の毎月のお金を from_month の前の月で終わらせ、from_month から新しい内容の毎月のお金を作る。2つの変更は1回の保存でまとめて行う（片方だけにはならない）。from_month より前の月は、元の内容のまま数える。新しいほうの「いつまで」は、元のものを引き継ぐ。変える項目（name・amount・day・payment・card）だけ渡す（渡さない項目は元のまま）。from_month が元の毎月のお金の始まりの月と同じか前のときは、これではなく update_fixed_cost を使う。カードを変えるときは、先に list_cards で名前を確かめる。id は list_fixed_costs で確かめる。終わらせた毎月のお金と、作った毎月のお金（どちらも id つき）を返す。${FC_EFFECT}`,
    inputSchema: z.object({
      id: fcId,
      from_month: month.describe('新しい内容が始まる月（YYYY-MM）'),
      name: z.string().min(1).max(100).optional(),
      amount: fcAmount.optional(),
      day: fcDay.optional(),
      payment: fcPayment.optional(),
      card: fcCard.optional(),
    }),
  }, async ({ id: rowId, from_month, ...patch }) => {
    const current = await getRow(db, 'fixed_costs', rowId)
    if (!current) return notFound('毎月のお金', 'list_fixed_costs')
    const newId = crypto.randomUUID()
    const built = buildFixedCostSwitch(current, from_month, patch, await cardsOf(db), { newId: () => newId, position: await nextPosition(db, 'fixed_costs') })
    if (!built.ok) return problem(built.error)
    // 元の行の更新には、読んだときの updated_at を付ける（あとから変えられていたら、両方とも保存しない）
    const changes = built.value.changes.map((c, i) => (i === 0 ? { ...c, base: current.updated_at } : c))
    const failed = await applyOp(db, changes)
    if (failed) return problem(failed)
    const [ended, created] = await Promise.all([fcView(built.value.ended), fcView(built.value.created)])
    return text(`${from_month} から中身を変えました。\n終わらせたもの: ${describeFixedCost(ended)}\n作ったもの: ${describeFixedCost(created)}`, { ended, created })
  })

  writeTool('delete_fixed_cost', {
    description: `毎月のお金を削除する。削除は履歴に残り、あとから戻せるが、ユーザーに、どの固定費を消すか確かめてから呼ぶこと。やめた固定費は、消すより until_month で終わらせるほうがよい（過去の請求の見込みが変わらないため。update_fixed_cost で until_month を最後に払う月にする）。消すのは、まちがえて入れたものなど。id は list_fixed_costs で確かめる。${FC_EFFECT}`,
    inputSchema: z.object({ id: fcId }),
    annotations: { destructiveHint: true },
  }, async ({ id: rowId }) => {
    const current = await getRow(db, 'fixed_costs', rowId)
    if (!current) return notFound('毎月のお金', 'list_fixed_costs')
    const failed = await applyOp(db, [{ table: 'fixed_costs', action: 'delete', id: rowId, base: current.updated_at }])
    if (failed) return problem(failed)
    return text(`毎月のお金を削除しました: ${describeFixedCost(await fcView(current))}`)
  })

  // ---------- タスク ----------
  // タスクの途中経過（D54）。Claude とのチャットで進めることが多いので、どこまで進んだかをメモに残す
  const TASK_PROGRESS_NOTE = '途中経過（どこまで進んだか・次にやること）は、update_task でメモ（memo）の末尾に「12/14 〜まで済み。次は〜」のように日付と一言を足して残す。今のメモは消さず、list_tasks で読んだメモの後ろに足す。'
  writeTool('add_task', {
    description: 'タスク（やること）を1件追加する。期限（日付）は、ユーザーが言っていなければ、聞いてよい（なければ省く）。日付は YYYY-MM-DD（今日の日付から計算して渡す）。同じタイトル・同じ期限の、まだ終えていないタスクがあるときは、入れずに知らせる。予定の準備（「旅行の前に宿を予約する」など）なら、list_plans で予定の id を確かめて plan_id に渡すと、その予定の準備のタスクになる（アプリの予定の詳細に出る）。何日もある予定は、どの日の id を渡しても、初日の予定にひもづく。',
    inputSchema: z.object({
      title: z.string().min(1).max(200),
      due_date: date.optional().describe('期限（省くと期限なし）'),
      memo: z.string().max(2000).optional(),
      tags: tags.optional().describe('用途のタグ（例: 就活）'),
      plan_id: z.string().uuid().optional().describe('準備のタスクにする予定の id（list_plans で確かめる）'),
      allow_duplicate: z.boolean().default(false),
    }),
  }, async (input) => {
    const linked = input.plan_id ? await anchorPlan(db, input.plan_id) : null
    if (input.plan_id && !linked) return notFound('予定', 'list_plans')
    const built = buildNewTask(input, await nextPosition(db, 'tasks'), linked ? String(linked.anchor.id) : null)
    if (!built.ok) return problem(built.error)
    if (!input.allow_duplicate) {
      const { data } = await db.from('tasks').select('id, title, due_date, completed_at').is('completed_at', null)
      const dup = findDuplicateTask((data as Row[]) ?? [], input.title, input.due_date ?? null)
      if (dup) return text(`同じタスクがすでにあるので、入れませんでした（id: ${dup.id}）。別のタスクとして入れるなら allow_duplicate を true にして、もう一度呼んでください。`)
    }
    const rowId = crypto.randomUUID()
    const failed = await applyOp(db, [{ table: 'tasks', action: 'insert', id: rowId, row: built.value }])
    if (failed) return problem(failed)
    return text(`タスクを追加しました: ${describeTask(formatTask({ ...built.value, id: rowId }, linked ? [linked.anchor] : []))}`, { id: rowId })
  })

  writeTool('update_task', {
    description: `タスクを変える（タイトル・期限・メモ・タグ・ひもづく予定）。変えたい項目だけ渡す。期限をなくすときは due_date に null。予定の準備にするときは plan_id に予定の id（何日もある予定は初日にひもづく）、ひもづけを外すときは null。id は list_tasks で確かめる。取りかかったときは start_task、済みにするときは complete_task を使う。${TASK_PROGRESS_NOTE}`,
    inputSchema: z.object({
      id,
      title: z.string().min(1).max(200).optional(),
      due_date: date.nullable().optional().describe('null で期限なし'),
      memo: z.string().max(2000).optional(),
      tags: tags.optional(),
      plan_id: z.string().uuid().nullable().optional().describe('準備のタスクにする予定の id。null でひもづけを外す'),
    }),
    annotations: { idempotentHint: true },
  }, async ({ id: taskId, plan_id, ...rest }) => {
    const current = await getRow(db, 'tasks', taskId)
    if (!current) return notFound('タスク', 'list_tasks')
    const linked = plan_id ? await anchorPlan(db, plan_id) : null
    if (plan_id && !linked) return notFound('予定', 'list_plans')
    const patch = plan_id === undefined ? rest : { ...rest, plan_id: linked ? String(linked.anchor.id) : null }
    const built = buildTaskUpdate(current, patch)
    if (!built.ok) return problem(built.error)
    if (!Object.keys(built.value.changes).length) return text(`変更はありません: ${describeTask(formatTask(current))}`)
    const failed = await applyOp(db, [{ table: 'tasks', action: 'update', id: taskId, base: current.updated_at, row: built.value.changes }])
    if (failed) return problem(failed)
    return text(`タスクを変えました: ${describeTask(formatTask({ ...current, ...built.value.merged }, await plansForGroup(db)))}`)
  })

  writeTool('start_task', {
    description: `タスクに取りかかった（着手中にする）と記録する。ユーザーとの会話でタスクを進め始めたら呼ぶ（アプリに「着手中」と出る）。started を false にすると、未着手に戻す。済みのタスクには使えない（未完了に戻すなら complete_task の done: false）。id は list_tasks で確かめる。${TASK_PROGRESS_NOTE}`,
    inputSchema: z.object({ id, started: z.boolean().default(true) }),
    annotations: { idempotentHint: true },
  }, async ({ id: taskId, started }) => {
    const current = await getRow(db, 'tasks', taskId)
    if (!current) return notFound('タスク', 'list_tasks')
    if (current.completed_at) return text(`済みのタスクなので、変えませんでした: ${describeTask(formatTask(current))}。まだ終わっていないなら、complete_task で done を false にしてください（着手中に戻ります）。`)
    if (!!current.started_at === started) return text(`すでに${started ? '着手中' : '未着手'}です: ${describeTask(formatTask(current))}`)
    const started_at = started ? new Date().toISOString() : null
    const failed = await applyOp(db, [{ table: 'tasks', action: 'update', id: taskId, base: current.updated_at, row: { started_at } }])
    if (failed) return problem(failed)
    return text(`タスクを${started ? '着手中にしました' : '未着手に戻しました'}: ${describeTask(formatTask({ ...current, started_at }))}`)
  })

  writeTool('complete_task', {
    description: 'タスクを済みにする（done を false にすると、未完了に戻す。取りかかった日時は残るので、着手していたものは着手中に戻る）。着手（start_task）を飛ばして済みにしてもよい。id は list_tasks で確かめる。',
    inputSchema: z.object({ id, done: z.boolean().default(true) }),
    annotations: { idempotentHint: true },
  }, async ({ id: taskId, done }) => {
    const current = await getRow(db, 'tasks', taskId)
    if (!current) return notFound('タスク', 'list_tasks')
    if (!!current.completed_at === done) return text(`すでに${done ? '済み' : '未完了'}です: ${describeTask(formatTask(current))}`)
    const completed_at = done ? new Date().toISOString() : null
    const failed = await applyOp(db, [{ table: 'tasks', action: 'update', id: taskId, base: current.updated_at, row: { completed_at } }])
    if (failed) return problem(failed)
    return text(`タスクを${done ? '済みにしました' : '未完了に戻しました'}: ${describeTask(formatTask({ ...current, completed_at }))}`)
  })

  writeTool('delete_task', {
    description: 'タスクを削除する。削除は履歴に残り、あとから戻せるが、ユーザーに、どのタスクを消すか確かめてから呼ぶこと。終えたタスクは、消さずに complete_task で済みにするのがふつう。id は list_tasks で確かめる。',
    inputSchema: z.object({ id }),
    annotations: { destructiveHint: true },
  }, async ({ id: taskId }) => {
    const current = await getRow(db, 'tasks', taskId)
    if (!current) return notFound('タスク', 'list_tasks')
    const failed = await applyOp(db, [{ table: 'tasks', action: 'delete', id: taskId, base: current.updated_at }])
    if (failed) return problem(failed)
    return text(`タスクを削除しました: ${describeTask(formatTask(current))}`)
  })

  // ---------- 1日の予定と空いている時間（予定とシフトだけを使う。だれにでも出す） ----------
  server.registerTool('get_day_schedule', {
    description: '日ごとの、埋まっている時間（時刻のある予定・バイトのシフト）と、空いている時間。「この日は何時が空いている？」に答えるときに使う。終わりの時刻がない予定は1時間とみなす（end_known: false）。終日の予定は all_day に出し、空きの計算には入れない。会社のカレンダーの予定も含み、「名前（カレンダー名）」の形で出る（名前を見せない設定なら「予定あり（カレンダー名）」）。期間は14日まで。',
    inputSchema: z.object({
      from: date.optional().describe('この日から（省くと今日）'),
      to: date.optional().describe('この日まで（省くと from と同じ日。from から13日後まで）'),
      day_start: time.optional().describe('空きを数える始まり（省くと 07:00）'),
      day_end: time.optional().describe('空きを数える終わり（省くと 23:00）'),
    }),
    annotations: { readOnlyHint: true },
  }, async ({ from, to, day_start, day_end }) => {
    const start = from ?? todayJst()
    const end = to ?? start
    if (end < start) return problem('to は from と同じ日か、それより後にしてください')
    if (end > addDays(start, 13)) return problem('期間は14日までにしてください')
    const { plans, shifts, jobs, copies } = await scheduleRows(db, start, end)
    return text(`${start}〜${end} の予定と空いている時間です。`, daySchedule(plans, shifts, jobs, start, end, { dayStart: day_start, dayEnd: day_end, copies }))
  })

  server.registerTool('get_free_time', {
    description: '指定した日の空き時間。「明日空いてる？」「会議を入れられる時間は？」に答えるときに使う。free は何も入っていない時間、work_free は勤務中（シフトの中）だが会議のない時間。「空いてる？」には free を答え、work_free は会議を入れられる時間を聞かれたときに使う。終日の予定は all_day に出し、空きの計算には入れない。not_imported があれば、その会社の予定はまだ入っていないので、空いていると言い切らず、そのことも伝える。',
    inputSchema: z.object({
      date: date.optional().describe('調べる日（省くと今日）'),
      day_start: time.optional().describe('空きを数える始まり（省くと 07:00）'),
      day_end: time.optional().describe('空きを数える終わり（省くと 23:00。24:00 まで）'),
    }),
    annotations: { readOnlyHint: true },
  }, async ({ date: day, day_start, day_end }) => {
    const ds = day ?? todayJst()
    const from = day_start ?? '07:00', to = day_end ?? '23:00'
    if (!isValidDate(ds)) return problem(`日付が正しくありません: ${ds}`)
    if (!isValidTime(from) || !isEndTime(to) || to <= from) return problem('day_start と day_end は 00:00〜24:00 で、day_end を後にしてください')
    const { linkedJobIds, missing, ...rows } = await scheduleRows(db, ds, ds)
    const notImported = missing.map(m => m.calendar)
    return text(`${ds} の空き時間です。${notImportedNote(notImported)}`, freeTimeView(rows as unknown as OverlapSource, ds, { dayStart: from, dayEnd: to, linkedJobIds, notImported }))
  })

  server.registerTool('check_overlap', {
    description: '指定した時間に、予定・シフト・会社のカレンダーの予定が重なっているか。予定を入れる前に「その時間かぶってない？」を確かめるときに使う。シフトの時間も重なりに数える。10:00 に終わるものと 10:00 に始まるものは重ならない。終日の予定は重なりに数えず、all_day に出す。not_imported があれば、その会社の予定はまだ入っていないので、重なりがないと言い切らず、そのことも伝える。',
    inputSchema: z.object({
      date: date.describe('調べる日'),
      start_time: time.describe('始まり'),
      end_time: time.optional().describe('終わり（省くと1時間。24:00 まで）'),
    }),
    annotations: { readOnlyHint: true },
  }, async ({ date: ds, start_time, end_time }) => {
    if (!isValidDate(ds)) return problem(`日付が正しくありません: ${ds}`)
    if (!isValidTime(start_time)) return problem(`時刻が正しくありません: ${start_time}`)
    if (end_time !== undefined && (!isEndTime(end_time) || end_time <= start_time)) return problem('end_time は start_time より後で、24:00 までにしてください')
    const { linkedJobIds: _linked, missing, ...rows } = await scheduleRows(db, ds, ds)
    const notImported = missing.map(m => m.calendar)
    const view = overlapView(rows as unknown as OverlapSource, ds, start_time, end_time, notImported)
    return text(`${ds} ${view.from}〜${view.to} ${view.overlap ? 'は重なっています。' : 'に重なりはありません。'}${notImportedNote(notImported)}`, view)
  })

  registerMoneyTools(server, db)
  registerWeeklyReviewTools(server, db, writeTool)
  // 「提案」のツール（アプリで承認したものだけ保存される。D46）。書けないつなぎ先（Muse など）には書き込みの代わりに、
  // Claude には、本人が見ていないとき（Claude Duet の定期の照合など）に使うものとして出す（2026-12-10 に決め直し）
  registerProposalTools(server, db, canWrite)

  // ---------- 動作確認 ----------
  server.registerTool('whoami', {
    description: '動作確認用。ログインしている人のメールアドレスを返す。データには触れない',
    inputSchema: z.object({}),
    annotations: { readOnlyHint: true },
  }, async () => {
    const { data, error } = await db.auth.getUser()
    if (error) throw new Error(error.message)
    return text(data.user?.email ?? '(メールなし)')
  })
}

/** 家計簿・お金・ジムを読むツール（読むだけ。Claude にも Muse にも出す。D46）。数え方はアプリと同じ（src/money.ts。money-view.ts） */
function registerMoneyTools(server: McpServer, db: Db): void {
  const RO = { readOnlyHint: true }
  server.registerTool('get_money_summary', {
    description: 'お金の今の様子: 口座の残高（推定）・使えるお金（この先90日で口座が0を割らない上限）・次の給料日・今月の支出と収入・今月の予算と残り・カードごとの次の引き落とし（日と額）。金額は円。',
    inputSchema: z.object({}),
    annotations: RO,
  }, async () => {
    const today = todayJst()
    return text('お金の今の様子です。', moneySummary(await moneyRows(db, today), today))
  })

  server.registerTool('list_money_schedule', {
    description: 'これから（または過去）の、口座に入る・出るお金の一覧（給料・カードの引き落とし・毎月のお金・家計簿の口座の入出金・ATM・予定の予算）と、その日の終わりの残高の見込み。カードとバイトの締め日も出す。カレンダーの代わりに「いつ何のお金が動くか」を見るときに使う。期間は120日まで。',
    inputSchema: z.object({
      from: date.optional().describe('この日から（省くと明日）'),
      to: date.optional().describe('この日まで（省くと from の30日後）'),
    }),
    annotations: RO,
  }, async ({ from, to }) => {
    const today = todayJst()
    const start = from ?? addDays(today, 1)
    const end = to ?? addDays(start, 30)
    if (end < start) return problem('to は from と同じ日か、それより後にしてください')
    if (end > addDays(start, 120)) return problem('期間は120日までにしてください')
    return text(`${start}〜${end} のお金の動きです。`, moneySchedule(await moneyRows(db, today), today, start, end))
  })

  server.registerTool('list_card_bills', {
    description: 'カードごとの締め日・引き落とし日と、次の引き落とし（確定した利用期間の分）・その次（集計中）の額、過去の実額。confirmed_by_user が true の額は、ユーザーが実額を入れたもの。false は、家計簿・毎月のお金・予定のカード払いから数えた見込み（マネーフォワードなどの実際の請求額と違えば、ユーザーに知らせてよい）。',
    inputSchema: z.object({ history_months: z.number().int().min(0).max(24).default(6).describe('過去の実額を何か月分') }),
    annotations: RO,
  }, async ({ history_months }) => {
    const today = todayJst()
    return text('カードの引き落としです。', cardBills(await moneyRows(db, today), today, history_months))
  })

  server.registerTool('list_salaries', {
    description: 'バイト先ごとの給料日と、月ごとの給料の額。actual が true の月はユーザーが入れた実額、false は前の月のシフトからの見込み（交通費込み。交通費の出ない日（commute が false）の分は入れない）。',
    inputSchema: z.object({
      months_back: z.number().int().min(0).max(12).default(3),
      months_ahead: z.number().int().min(0).max(6).default(2),
    }),
    annotations: RO,
  }, async ({ months_back, months_ahead }) => {
    const today = todayJst()
    return text('給料です。', salaries(await moneyRows(db, today), today, months_back, months_ahead))
  })

  server.registerTool('list_ledger', {
    description: '家計簿の記録（支出・収入）。日付・金額・名前・カテゴリ・払い方（現金・口座・カード）・カード・メモ。入れ忘れの確かめ（マネーフォワードの明細と比べるなど）に使う。期間は省くと今月。366日まで。',
    inputSchema: z.object({
      from: date.optional().describe('この日から（省くと今月の1日）'),
      to: date.optional().describe('この日まで（省くと今日）'),
      kind: z.enum(['expense', 'income']).optional().describe('expense＝支出だけ、income＝収入だけ'),
      query: z.string().max(100).optional().describe('名前・メモに含まれる言葉'),
      limit: z.number().int().min(1).max(500).default(200),
    }),
    annotations: RO,
  }, async ({ from, to, kind, query, limit }) => {
    const today = todayJst()
    const start = from ?? `${today.slice(0, 7)}-01`
    const end = to ?? today
    if (end < start) return problem('to は from と同じ日か、それより後にしてください')
    if (end > addDays(start, 366)) return problem('期間は366日までにしてください')
    const [rows, categories, cards] = await Promise.all([
      selectAll(db, 'ledger_entries', 'id, date, kind, amount, name, memo, category_id, payment_method, card_id', q => {
        let x = q.gte('date', start).lte('date', end)
        if (kind) x = x.eq('kind', kind)
        return x
      }),
      selectAll(db, 'categories', 'id, name'), selectAll(db, 'cards', 'id, name'),
    ])
    const w = query ? norm(query) : ''
    const list = rows.filter(l => !w || norm(`${l.name} ${l.memo}`).includes(w))
      .sort((a, b) => String(a.date).localeCompare(String(b.date))).map(l => formatLedger(l, categories, cards))
    const total = (k: string) => list.filter(l => l.kind === k).reduce((a, l) => a + Number(l.amount), 0)
    return text(`${start}〜${end} の家計簿は ${list.length} 件です（支出 ¥${total('支出').toLocaleString()}・収入 ¥${total('収入').toLocaleString()}）。`, list.slice(0, limit))
  })

  server.registerTool('list_categories', {
    description: '家計簿のカテゴリの一覧（支出・収入）。明細の照合（reconcile_statement）で、カテゴリを名前で選ぶときに使う。',
    inputSchema: z.object({}),
    annotations: RO,
  }, async () => {
    const rows = await selectAll(db, 'categories', 'id, kind, name, position, deleted_at')
    const live = rows.filter(c => !c.deleted_at).sort((a, b) => (Number(a.position) || 0) - (Number(b.position) || 0))
    const names = (k: string) => live.filter(c => c.kind === k).map(c => String(c.name))
    return text('家計簿のカテゴリです。', { expense: names('expense'), income: names('income') })
  })

  server.registerTool('list_fixed_costs', {
    description: '毎月のお金（家賃・サブスク・仕送りなど、毎月決まった日に動くお金）の一覧。いつから・いつまで（月）も出す。id は、変える・ある月から変える・消すときに使う。省くと、もう終わったもの（until_month が先月以前）は出さない。終わったものも見るときは include_ended を true にする。',
    inputSchema: z.object({
      include_ended: z.boolean().default(false).describe('もう終わった毎月のお金（until_month が先月以前）も出す'),
    }),
    annotations: RO,
  }, async ({ include_ended }) => {
    const today = todayJst()
    const [rows, cards] = await Promise.all([selectAll(db, 'fixed_costs', '*'), selectAll(db, 'cards', 'id, name')])
    const list = rows.filter(fc => include_ended || !isEnded(fc, today))
      .sort((a, b) => (Number(a.position) || 0) - (Number(b.position) || 0)).map(fc => formatFixedCost(fc, cards))
    const ended = include_ended ? '' : `（終わったもの ${rows.filter(fc => isEnded(fc, today)).length} 件は出していません）`
    return text(`毎月のお金は ${list.length} 件です${ended}。`, list)
  })

  server.registerTool('list_gym_workouts', {
    description: 'ジムの記録: 行った日・始めた時刻・時間（分）・種目ごとのセット（kg・回数・RPE）。期間の中で何日行ったか（days_went）と、週ごとの回数も出す。期間は省くと過去30日。366日まで。',
    inputSchema: z.object({
      from: date.optional().describe('この日から（省くと30日前）'),
      to: date.optional().describe('この日まで（省くと今日）'),
    }),
    annotations: RO,
  }, async ({ from, to }) => {
    const today = todayJst()
    const end = to ?? today
    const start = from ?? addDays(end, -30)
    if (end < start) return problem('to は from と同じ日か、それより後にしてください')
    if (end > addDays(start, 366)) return problem('期間は366日までにしてください')
    const workouts = await selectAll(db, 'gym_workouts', 'id, performed_at, date, note, duration_sec', q => q.gte('date', start).lte('date', end))
    const ids = workouts.map(w => String(w.id))
    const sets: Row[] = []
    for (let i = 0; i < ids.length; i += 100) sets.push(...await selectAll(db, 'gym_sets', 'workout_id, exercise_id, kg, reps, rpe, position', q => q.in('workout_id', ids.slice(i, i + 100))))
    const exercises = await selectAll(db, 'gym_exercises', 'id, name')
    return text(`${start}〜${end} のジムの記録です。`, gymView(workouts, sets, exercises))
  })
}

/** 週1回のふりかえり（D49）。数字は、アプリのポップアップと同じ計算（src/weekly-review.ts）。
 *  get_weekly_review はだれでも読める。save_weekly_review は Claude だけ（DB でも Claude だけが書ける） */
const REVIEW_STYLE = [
  '日本語で、友だちに話すようなやさしい口調。です・ます調でよい',
  '数字は get_weekly_review の sections にあるものだけを使う。ない数字を作らない・計算し直さない',
  '全体で300〜600字くらい。2〜4段落。段落の間は空の行',
  'Markdown の記号（#・*・-・表）は使わない。アプリはそのままの文字で出す',
  '責めない。使いすぎた週も、理由（予定・週末など）と次の週の見通しにつなげる',
  'ジムの自己ベストなど、よかったことがあれば1つ触れる',
]
function registerWeeklyReviewTools(server: McpServer, db: Db, writeTool: typeof server.registerTool): void {
  const monday = date.refine(d => new Date(`${d}T00:00:00Z`).getUTCDay() === 1, '月曜の日付にしてください')
  /** 今のふりかえりの週（日本時間の日曜21時から、その週）。Deno は UTC なので、日本時間に9時間ずらした日時で数える */
  const currentWeek = (): string => reviewWeekStart(new Date(Date.now() + 9 * 3600000))
  /** 家計簿は「今日の95日前」から読むので、比べる4週を含めて数えられる週だけ受け付ける */
  const weekProblem = (week: string, today: string): string | null =>
    week > today ? 'まだ始まっていない週です'
      : week < addDays(today, -56) ? '8週より前の週は、ふりかえれません（比べる前の週の家計簿を読まないため）' : null

  server.registerTool('get_weekly_review', {
    description: '週1回のふりかえり（月〜日）の数字: 支出と前の週との比べ・気づいたこと・ジム・次の週（予定・給料日・カードの引き落とし・使えるお金）。アプリが日曜21時から出すポップアップと同じ計算。week_start を省くと、今のふりかえりの週（日曜21時までは前の週）。Claude が書いた文（claude_text）がもうあれば、それも返す。',
    inputSchema: z.object({ week_start: monday.optional().describe('週の月曜の日付（省くと今のふりかえりの週）') }),
    annotations: { readOnlyHint: true },
  }, async ({ week_start }) => {
    const today = todayJst()
    const week = week_start ?? currentWeek()
    const bad = weekProblem(week, today)
    if (bad) return problem(bad)
    const weekEnd = addDays(week, 6)
    const [rows, workouts, exercises, saved] = await Promise.all([
      moneyRows(db, today),
      selectAll(db, 'gym_workouts', 'id, date', q => q.lte('date', weekEnd)),
      selectAll(db, 'gym_exercises', 'id, name'),
      db.from('weekly_reviews').select('body, updated_at').eq('week_start', week).maybeSingle(),
    ])
    const ids = workouts.map(w => String(w.id))
    const sets: Row[] = []
    for (let i = 0; i < ids.length; i += 100) sets.push(...await selectAll(db, 'gym_sets', 'workout_id, exercise_id, kg, reps', q => q.in('workout_id', ids.slice(i, i + 100))))
    const gym = gymFromRows({ workouts, sets, exercises } as unknown as GymRows)
    const review = weeklyReview(reviewInputFromRows(rows as unknown as DbRows, today, gym), week)
    return text(`${review.range} のふりかえりの数字です。`, {
      week_start: review.weekStart, week_end: review.weekEnd, range: review.range, sections: review.sections,
      claude_text: saved.data?.body ?? null, claude_text_updated_at: saved.data?.updated_at ?? null,
      writing_guide: REVIEW_STYLE,
      notes: ['sections は、アプリのポップアップに「もとの数字」として出るもの', 'save_weekly_review で文を入れると、アプリのポップアップに先に出る（Claude だけが入れられる）'],
    })
  })

  writeTool('save_weekly_review', {
    description: `週1回のふりかえりの文を、アプリに入れる（Claude だけ）。アプリは日曜21時からのポップアップで、この文を先に出し、数字は「もとの数字」として下に畳む。先に get_weekly_review で、同じ週の数字を読んでから書く。同じ週にもう一度入れると上書きする。書き方: ${REVIEW_STYLE.join('。')}。`,
    inputSchema: z.object({
      week_start: monday.describe('週の月曜の日付（get_weekly_review の week_start）'),
      body: z.string().trim().min(1).max(3000).describe('ふりかえりの文（段落の間は空の行。Markdown は使わない）'),
    }),
  }, async ({ week_start, body }) => {
    const bad = weekProblem(week_start, todayJst())
    if (bad) return problem(bad)
    const { error } = await db.from('weekly_reviews').upsert({ week_start, body }, { onConflict: 'user_id,week_start' })
    if (error) return problem(`入れられませんでした: ${error.message}`)
    return text(`${week_start} の週のふりかえりの文を入れました。アプリのポップアップに出ます（ユーザーがその週をもう閉じていたら、出ません）。`)
  })
}

/** 提案のツール（D46）。提案は、ユーザーがアプリで承認したときだけ保存される。だれにでも出す（Muse などは書き込みの代わり、
 *  Claude は本人が見ていないときの確定額の提案など。2026-12-10 に決め直し）。canWrite: 直接書けるつなぎ先（Claude）か */
function registerProposalTools(server: McpServer, db: Db, canWrite: boolean): void {
  const APPROVE = '保存はされず、アプリの「承認待ち」に入る。ユーザーがアプリで承認したときだけ保存される。承認されたかは list_proposals で確かめられる。'
  // Claude には直接書くツールもあるので、使い分けを書く（予定・タスク）
  const PREFER_DIRECT = canWrite ? 'ユーザーがその場で追加を頼んだときは、提案ではなく add_plan・add_task を使う。提案は、ユーザーが見ていないとき（定期の確認など）に、確かめてもらいたいものを残すときに使う。' : ''
  const note = z.string().max(1000).default('').describe('なぜ提案するか（ユーザーがアプリで読む。例: 「マネーフォワードの請求額が ¥1,234 でした」）')
  async function propose(kind: string, payload: Row, memo: string, summary: string) {
    const { data, error } = await db.rpc('propose', { p_kind: kind, p_payload: payload, p_note: memo })
    if (error) return problem(`提案できませんでした: ${error.message}`)
    return text(`提案しました（承認待ち）: ${summary}。ユーザーがアプリで承認すると保存されます。`, { id: data })
  }

  server.registerTool('propose_plan', {
    description: `予定の追加を提案する。${APPROVE} ${PREFER_DIRECT}${PLAN_ASK} 同じタイトル・同じ日の予定がすでにあるときは、提案せずに知らせる。`,
    inputSchema: z.object({
      title: z.string().min(1).max(200), start_date: date, end_date: date.optional(),
      start_time: time.optional(), end_time: time.optional(),
      budget: z.number().int().min(0).max(MAX_BUDGET).optional(), payment: z.enum(['cash', 'card']).optional(), card: z.string().max(100).optional(),
      memo: z.string().max(2000).optional(), note,
    }),
  }, async ({ note: memo, ...input }) => {
    const built = buildNewPlan(input, await cardsOf(db), 0)
    if (!built.ok) return problem(built.error)
    const { data } = await db.from('plans').select('id, title, start_date').eq('start_date', input.start_date)
    const dup = findDuplicatePlan((data as Row[]) ?? [], input.title, input.start_date)
    if (dup) return text(`同じ予定がすでにあるので、提案しませんでした（id: ${dup.id}）。`)
    return propose('plan', planPayload(built.value), memo, describePlan(formatPlan({ ...built.value, id: '' }, await cardsOf(db))))
  })

  server.registerTool('propose_task', {
    description: `タスク（やること）の追加を提案する。${APPROVE} ${PREFER_DIRECT}予定の準備なら plan_id に予定の id（list_plans で確かめる）。`,
    inputSchema: z.object({
      title: z.string().min(1).max(200), due_date: date.optional(), memo: z.string().max(2000).optional(), tags: tags.optional(),
      plan_id: z.string().uuid().optional(), note,
    }),
  }, async ({ note: memo, ...input }) => {
    const linked = input.plan_id ? await anchorPlan(db, input.plan_id) : null
    if (input.plan_id && !linked) return notFound('予定', 'list_plans')
    const built = buildNewTask(input, 0, linked ? String(linked.anchor.id) : null)
    if (!built.ok) return problem(built.error)
    return propose('task', taskPayload(built.value), memo, describeTask(formatTask({ ...built.value, id: '' }, linked ? [linked.anchor] : [])))
  })

  server.registerTool('propose_card_bill', {
    description: `カードの引き落とし額の確定（実額）を提案する。カード会社のメールやマネーフォワードで請求額が分かり、アプリの見込み（list_card_bills）と違うときに使う。${APPROVE} month は引き落とされる月。`,
    inputSchema: z.object({
      card: z.string().min(1).max(100).describe('カードの名前（list_cards で確かめる）'),
      month: z.string().regex(/^\d{4}-\d{2}$/).describe('引き落とされる月（YYYY-MM）'),
      amount: z.number().int().min(0).max(10_000_000).describe('請求額（円）'), note,
    }),
  }, async ({ card, month, amount, note: memo }) => {
    const today = todayJst()
    const built = buildCardBillProposal(await moneyRows(db, today), card, month, amount)
    if (!built.ok) return problem(built.error)
    return propose('card_bill_actual', built.value.payload as Row, memo, String(built.value.summary))
  })

  server.registerTool('propose_salary', {
    description: `給料の実額の確定を提案する。振り込まれた額が分かり、アプリの見込み（list_salaries）と違うときに使う。${APPROVE} month は振り込まれる月。`,
    inputSchema: z.object({
      job: z.string().min(1).max(100).describe('バイト先の名前（list_jobs で確かめる）'),
      month: z.string().regex(/^\d{4}-\d{2}$/).describe('振り込まれる月（YYYY-MM）'),
      amount: z.number().int().min(0).max(10_000_000).describe('振り込まれた額（円）'),
      paid_on: date.optional().describe('振り込まれた日'), note,
    }),
  }, async ({ job, month, amount, paid_on, note: memo }) => {
    const today = todayJst()
    const built = buildSalaryProposal(await moneyRows(db, today), job, month, amount, paid_on)
    if (!built.ok) return problem(built.error)
    return propose('salary_actual', built.value.payload as Row, memo, String(built.value.summary))
  })

  const statementLine = z.object({
    source: z.string().trim().min(1).max(100).describe('明細の口座の印。Moneytree なら「institution_entity_key/institution_account_name」（例: rakuten_card/楽天カード(Visa)）。同じ明細の行を見分けるのに使うので、毎回同じ形で渡す'),
    date: date.describe('明細の日付'),
    amount: z.number().int().min(1).max(10_000_000).describe('金額（円）。支出も正の数'),
    direction: z.enum(['expense', 'income']).describe('expense＝支出（明細でマイナス）、income＝入金'),
    description: z.string().trim().min(1).max(200).describe('明細の文（Moneytree の transaction_description をそのまま）'),
    name: z.string().trim().min(1).max(100).describe('記録の名前。明細の文を読みやすくした店名など（例: スキヤ → すき家、UBER *EATS → Uber Eats）'),
    category: z.string().trim().min(1).max(50).describe('maney のカテゴリの名前（list_categories で確かめる）'),
    card: z.string().trim().min(1).max(100).optional().describe('カードの明細なら、maney のカードの名前（list_cards）。口座の明細なら省く'),
  })

  server.registerTool('reconcile_statement', {
    description: `銀行・カードの明細（Moneytree などで読んだもの）を家計簿と照合して、提案する（D52）。${APPROVE}
- 同じ日・同じ払い方（カードの明細は同じカード、口座の明細は払い方「口座」）で、金額が同じか差が1割以内の記録があれば「明細で置き換え」（名前・金額を明細のものにする。カテゴリは今の記録のまま。ユーザーはアプリで「別に追加」も選べる）、なければ「記録の追加」を提案する
- 照合済みの行・一度提案した行（却下したものも）は、もう提案しない。毎回、数日分を重ねて渡してよい
- 渡さないもの: 口座からのカードの引き落とし（propose_card_bill を使う）・給料の振り込み（propose_salary）・毎月のお金（list_fixed_costs）にあるもの・自分の口座どうしの移動・ATM
- Suica などへのチャージは、支出として渡す（D52。カテゴリは交通など）
- dry_run が true なら、提案せずに、どうなるかだけ返す`,
    inputSchema: z.object({
      lines: z.array(statementLine).min(1).max(40).describe('明細の行（40行まで）'),
      dry_run: z.boolean().default(false),
      note,
    }),
  }, async ({ lines, dry_run, note: memo }) => {
    const dates = lines.map(l => l.date).sort()
    const from = dates[0], to = dates[dates.length - 1]
    if (to > addDays(from, 62)) return problem('明細の期間は62日までにしてください（分けて呼ぶ）')
    const [entries, proposals, cards, categories] = await Promise.all([
      selectAll(db, 'ledger_entries', 'id, date, kind, amount, name, category_id, payment_method, card_id, statement_ref', q => q.gte('date', from).lte('date', to)),
      selectAll(db, 'proposals', 'id, kind, status, payload', q => q.in('kind', ['ledger_entry', 'ledger_replace']).gte('payload->>date', from).lte('payload->>date', to)),
      selectAll(db, 'cards', 'id, name, deleted_at'),
      selectAll(db, 'categories', 'id, name, kind, deleted_at'),
    ])
    const plans = planStatement(lines, { entries, proposals, cards, categories })
    const sent: string[] = []
    let stopped: string | null = null
    for (const p of plans) {
      if (dry_run || !p.kind || !p.payload) continue
      if (stopped) { p.action = 'error'; p.error = '前の提案で止まったので、出していません（あとで、もう一度呼ぶ）'; continue }
      const { data, error } = await db.rpc('propose', { p_kind: p.kind, p_payload: p.payload, p_note: memo })
      if (!error) { sent.push(String(data)); continue }
      if (error.code === '23505') { p.action = 'known'; continue }
      stopped = error.message
      p.action = 'error'
      p.error = error.message
    }
    const count = (a: string) => plans.filter(p => p.action === a).length
    const head = dry_run ? '照合しました（dry_run なので、提案はしていません）' : `照合して、${sent.length} 件を提案しました（承認待ち）`
    const tally = `記録の追加 ${count('new')}・明細で置き換え ${count('replace')}・照合済みか提案済み ${count('known')}・ショートカットの承認待ち ${count('waiting')}・提案できない ${count('error')}`
    return text(`${head}。${tally}。${stopped ? `途中で止まりました: ${stopped}` : ''}`, plans.map(describeStatementPlan))
  })

  server.registerTool('list_proposals', {
    description: '出した提案と、その状態（承認待ち・承認済み・却下）。新しい順。Claude と Muse など、どこから出した提案も含む（from が出どころ）。同じ提案を重ねて出さないよう、提案する前に承認待ちを確かめる。',
    inputSchema: z.object({ status: z.enum(['pending', 'approved', 'rejected']).optional(), limit: z.number().int().min(1).max(100).default(30) }),
    annotations: { readOnlyHint: true },
  }, async ({ status, limit }) => {
    let q = db.from('proposals').select('id, source, client_name, kind, status, payload, note, created_at, decided_at')
    if (status) q = q.eq('status', status)
    const { data, error } = await q.order('created_at', { ascending: false }).limit(limit)
    if (error) return problem(`提案を読めませんでした: ${error.message}`)
    return text(`提案は ${(data as Row[]).length} 件です。`, (data as Row[]).map(formatProposal))
  })
}

Deno.serve(
  pipeline(
    // 1. MCP クライアントに「どこで認証するか」を教える 2. その人のトークンを確かめ、その人として動くクライアントを渡す
    [withOAuthProtectedResource(), withSupabase({ auth: 'user' })],
    async (req, { supabase }) => {
      // どのつなぎ先か（D46）。読めなければ、書き込みを出さない（安全な側に倒す）
      const { data: kind } = await supabase.rpc('request_client_kind')
      const canWrite = kind === 'claude' || kind === 'app'
      // Edge Functions は状態を持たないので、リクエストごとにサーバーを作る
      const handler = createMcpHandler(() => {
        const server = new McpServer({ name: 'maney', version: '0.1.0' })
        registerTools(server, supabase, canWrite)
        return server
      })
      return handler.fetch(req)
    },
  ),
)
