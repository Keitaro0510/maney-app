// 朝の通知の文面（Issue #189・#236・D36）。DB や送信に触れない部分だけ置く（Node のテストあり）。
// 渡すのは、予定とタスクの「題名・日付・時刻・済みか」、シフトの「バイト先の名前・時刻」、会社の予定の「カレンダー・時刻」だけ。
// **金額（予算・時給など）と、会社の会議の名前は、型の上で受け取らない**（ロック画面に出るため。D36・D55）
// Node 22 以降はこのファイルを型を消して読める（D17）ので、enum・namespace は使わない

export type DigestPlan = { title: string; start_date: string; end_date: string; start_time?: string | null; done?: boolean }
export type DigestTask = { title: string; due_date: string | null; completed_at: string | null; position?: number | null }
/** 今日のシフト。job はバイト先の名前 */
export type DigestShift = { job: string; start_time: string; end_time: string }
/** 会社のカレンダー（D55）。covered は入れた期間（datemultirange の文字。'{[2026-11-16,2026-11-21)}'） */
export type DigestCalendar = { id: string; name: string; visible: boolean; covered: string }
/** 今日の会社の予定。名前（title）は持たない */
export type DigestWorkEvent = { calendar_id: string; start_time: string | null }

export type Digest = {
  title: string
  body: string
  /** 通知を押したときに開く画面（予定・シフト・会社の予定があればホーム、なければタスク） */
  tab: 'home' | 'task'
}

const WEEK = ['日', '月', '火', '水', '木', '金', '土']
/** 名前を出すのは、予定もタスクも3件まで（ロック画面の1行に収めるため。#236） */
const MAX_NAMES = 3
/** タスクは、今日から7日後までが期限のもの */
const TASK_DAYS = 7

/** 日本時間の今日（'YYYY-MM-DD'） */
export function todayJst(now: Date = new Date()): string {
  return new Date(now.getTime() + 9 * 3600000).toISOString().slice(0, 10)
}

const utc = (ds: string): number => Date.UTC(Number(ds.slice(0, 4)), Number(ds.slice(5, 7)) - 1, Number(ds.slice(8, 10)))
/** ds の n 日あと（'YYYY-MM-DD'） */
export function addDays(ds: string, n: number): string {
  return new Date(utc(ds) + n * 864e5).toISOString().slice(0, 10)
}
/** 「11/21（土）」 */
const mdw = (ds: string): string => `${Number(ds.slice(5, 7))}/${Number(ds.slice(8, 10))}（${WEEK[new Date(utc(ds)).getUTCDay()]}）`
/** 期限の書き方（アプリの dueLabel とそろえる）。「今日まで」「明日まで」「11/24（火）まで」 */
function dueText(due: string, today: string): string {
  const d = Math.round((utc(due) - utc(today)) / 864e5)
  return d === 0 ? '今日まで' : d === 1 ? '明日まで' : `${mdw(due)}まで`
}
/** '09:00:00' → '9:00' */
const clock = (t: string): string => t.slice(0, 5).replace(/^0/, '')

/** 通知に出す題名は短くする（長いと、ロック画面で切れる） */
export function shorten(s: string, max = 14): string {
  const t = s.replace(/\s+/g, ' ').trim()
  return [...t].length > max ? [...t].slice(0, max).join('') + '…' : t
}

/** 入れた期間（datemultirange の文字）に、その日が入っているか。'{}' は入っていない */
export function coveredOn(multirange: string, day: string): boolean {
  for (const m of (multirange || '').matchAll(/([[(])(\d{4}-\d{2}-\d{2})?,(\d{4}-\d{2}-\d{2})?([\])])/g)) {
    const [, open, from, to, close] = m
    const afterStart = !from || (open === '[' ? day >= from : day > from)
    const beforeEnd = !to || (close === ']' ? day <= to : day < to)
    if (afterStart && beforeEnd) return true
  }
  return false
}

/** 名前を3件まで並べ、残りは「ほか○件」。gap は「ほか」の前に入れるもの */
function listNames(items: string[], gap: string): string {
  const rest = items.length - MAX_NAMES
  return items.slice(0, MAX_NAMES).join('・') + (rest > 0 ? `${gap}ほか${rest}件` : '')
}

/** 今日の予定・シフト・会社の予定・1週間以内のタスク・期限切れのタスクから、朝の通知を作る。予定もタスクもなければ null（送らない） */
export function buildDigest(input: {
  today: string
  plans: DigestPlan[]
  tasks: DigestTask[]
  shifts?: DigestShift[]
  calendars?: DigestCalendar[]
  events?: DigestWorkEvent[]
}): Digest | null {
  const { today } = input
  // 済みにした予定は、数えない。終日（時刻なし）を先に、時刻のある予定は早い順。何日もある予定は、始まりの日だけ時刻を出す
  const plans = input.plans
    .filter(p => !p.done && p.start_date <= today && today <= p.end_date)
    .map(p => ({ title: p.title, time: p.start_date === today && p.start_time ? p.start_time : '' }))
    .sort((a, b) => a.time.localeCompare(b.time))
  const shifts = [...(input.shifts || [])].sort((a, b) => a.start_time.localeCompare(b.start_time))
  // 会社のカレンダーは、表示しているものだけ（D55）
  const calendars = (input.calendars || []).filter(c => c.visible)
  const work = calendars.map(c => {
    const evs = (input.events || []).filter(e => e.calendar_id === c.id)
    const times = evs.map(e => e.start_time).filter((t): t is string => !!t).sort()
    return { name: c.name, count: evs.length, first: times[0] }
  }).filter(w => w.count > 0)
  // 1度も入れていないカレンダーは、知らせない（MCP の missing と同じ）
  const missing = calendars.filter(c => /\d/.test(c.covered || '') && !coveredOn(c.covered, today))
  const until = addDays(today, TASK_DAYS)
  const open = input.tasks.filter(t => !t.completed_at && t.due_date)
  const soon = open
    .filter(t => (t.due_date as string) >= today && (t.due_date as string) <= until)
    .sort((a, b) => (a.due_date as string).localeCompare(b.due_date as string) || (a.position ?? 0) - (b.position ?? 0))
  const overdue = open.filter(t => (t.due_date as string) < today).length

  // 予定もタスクもない日は送らない（「まだ入っていません」だけでは送らない）
  if (!plans.length && !shifts.length && !work.length && !soon.length && !overdue) return null

  const lines: string[] = []
  if (plans.length) lines.push(listNames(plans.map(p => `${p.time ? clock(p.time) : '終日'} ${shorten(p.title)}`), ' '))
  if (shifts.length) lines.push('バイト ' + shifts.map(s => `${shorten(s.job)} ${clock(s.start_time)}〜${clock(s.end_time)}`).join('・'))
  if (work.length) lines.push(work.map(w => `${w.name} ${w.count}件（${w.first ? clock(w.first) + 'から' : '終日'}）`).join('・'))
  if (missing.length) lines.push(`${missing.map(c => c.name).join('・')} は今日の分がまだ入っていません`)
  if (soon.length) lines.push('タスク ' + listNames(soon.map(t => `${shorten(t.title)}（${dueText(t.due_date as string, today)}）`), ''))
  if (overdue) lines.push(`期限切れ ${overdue}件`)
  return {
    title: `${mdw(today)}の予定とタスク`,
    body: lines.join('\n'),
    tab: plans.length || shifts.length || work.length ? 'home' : 'task',
  }
}

/** 通知を押したときに開く URL（相対。Service Worker が、アプリの場所に直す） */
export const tabUrl = (tab: Digest['tab']): string => `./?tab=${tab}`
