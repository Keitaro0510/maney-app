// 週1回のふりかえりのポップアップ（D49 の 3）。計算と文は ../weekly-review.ts。
// - 日曜の21時を過ぎてアプリを開くと、その週（月〜日）のふりかえりを、真ん中にふわっと出す。×で閉じたら、その週はもう出さない（端末に覚える）
// - 開いたときの「今日のタスク」が出ているときは、それを閉じてから出す
// - 通知は送らない。決まった場所にも置かない（D49）
// - ジムの記録は、アプリの読み込み（currentRows）に入っていないので、出すときだけ DB から読む（D43 の例外。読めなければジムの節を出さない）
import { state } from '../state.ts';
import { currentRows, userKey } from '../sync.ts';
import { getToday } from '../dates.ts';
import { getSupa } from '../supa.ts';
import * as MoneyUI from '../ui.ts';
import { el } from '../ui.ts';
import { ledgerEntries } from '../ledger.ts';
import type { DbRows } from '../rows.ts';
import { weeklyReview, reviewWeekStart, reviewInputFromRows, gymFromRows, addDays, type GymRows, type ReviewGymWorkout } from '../weekly-review.ts';

// 端末に覚えること: 閉じた週（月曜の日付）。これと同じか後の週は、もう出さない
const SEEN = 'weeklyReviewSeen';
function readSeen(): string | null { try { return localStorage.getItem(userKey(SEEN)); } catch { return null; } }
function writeSeen(week: string): void { try { localStorage.setItem(userKey(SEEN), week); } catch { /* 覚えられなくても続ける */ } }

let loading = false;
/** いま出しているふりかえりの週（閉じたら覚える） */
let shownWeek: string | null = null;
function markSeen(): void { if (shownWeek) writeSeen(shownWeek); }

/** ジムの記録（weekEnd までの全部）。読めなければ null */
async function loadGym(weekEnd: string): Promise<ReviewGymWorkout[] | null> {
  try {
    const supa = getSupa();
    const PAGE = 1000;
    const pages = async <T>(make: (from: number, to: number) => PromiseLike<{ data: T[] | null; error: unknown }>): Promise<T[]> => {
      const out: T[] = [];
      for (let from = 0; ; from += PAGE) {
        const { data, error } = await make(from, from + PAGE - 1);
        if (error) throw error;
        out.push(...(data || []));
        if (!data || data.length < PAGE) return out;
      }
    };
    type G = GymRows;
    const workouts = await pages<G['workouts'][number]>((a, b) => supa.from('gym_workouts').select('id, date').lte('date', weekEnd).order('id').range(a, b));
    if (!workouts.length) return [];
    const sets: G['sets'] = [];
    const ids = workouts.map(w => w.id);
    for (let i = 0; i < ids.length; i += 100) {
      const chunk = ids.slice(i, i + 100);
      sets.push(...await pages<G['sets'][number]>((a, b) => supa.from('gym_sets').select('workout_id, exercise_id, kg, reps').in('workout_id', chunk).order('id').range(a, b)));
    }
    const exercises = await pages<G['exercises'][number]>((a, b) => supa.from('gym_exercises').select('id, name').order('id').range(a, b));
    return gymFromRows({ workouts, sets, exercises });
  } catch { return null; }
}

/** Claude が書いたその週のふりかえり（段階2）。なければ・読めなければ null */
async function loadClaudeText(week: string): Promise<string | null> {
  try {
    const { data, error } = await getSupa().from('weekly_reviews').select('body').eq('week_start', week).maybeSingle();
    if (error || !data) return null;
    const body = String((data as { body?: unknown }).body ?? '').trim();
    return body || null;
  } catch { return null; }
}

/**
 * ふりかえりを描く。Claude が書いた文があれば、それを先に出し、アプリが数えた数字は「もとの数字」として畳んで下に置く（段階2）。
 * Claude の文は、文字としてだけ出す（HTML として読まない）。空の行で段落を分ける
 */
function render(review: ReturnType<typeof weeklyReview>, claudeText: string | null): void {
  // 日曜の夜（ふりかえる週のうち）に開けば「今週」、次の週に入ってから開けば「先週」
  MoneyUI.elementById('weekly-review-title').textContent = getToday() <= review.weekEnd ? '今週のふりかえり' : '先週のふりかえり';
  MoneyUI.elementById('weekly-review-range').textContent = review.range;
  const sections = review.sections.map(s =>
    el('section', { className: `weekly-review-sec weekly-review-${s.key}` }, [
      el('h3', { className: 'weekly-review-sec-title', textContent: s.title }),
      el('ul', {}, s.lines.map(line => el('li', { textContent: line }))),
    ]));
  const body = MoneyUI.elementById('weekly-review-body');
  if (!claudeText) { body.replaceChildren(...sections); return; }
  const paragraphs = claudeText.split(/\n\s*\n/).map(p => p.trim()).filter(Boolean);
  body.replaceChildren(
    el('div', { className: 'weekly-review-claude' }, [
      ...paragraphs.map(p => el('p', { textContent: p })),
      el('p', { className: 'weekly-review-by', textContent: 'Claude が数字をもとに書きました' }),
    ]),
    el('details', { className: 'weekly-review-numbers' }, [el('summary', { textContent: 'もとの数字' }), ...sections]),
  );
}

/**
 * 出すふりかえりがあれば出す。起動したとき・日付が変わったとき・ほかのアプリから戻ってきたときに呼ぶ（「今日のタスク」のあと）。
 * まだ閉じていない週で、その週の終わりまでに家計簿の記録が1件でもあれば出す
 */
export async function maybeShowWeeklyReview(): Promise<void> {
  if (!state.currentUser || !state.server || loading) return;
  const week = reviewWeekStart(new Date()), weekEnd = addDays(week, 6);
  const seen = readSeen();
  if (seen && seen >= week) return;
  if (!ledgerEntries(currentRows()).some(l => l.date <= weekEnd)) return; // 使い始めたばかり
  const open = document.querySelector('dialog[open]');
  if (open) {
    // 「今日のタスク」が出ていたら、閉じたあとに出す。ほかの画面が開いていれば、今回は出さない
    if (open.id === 'task-startup') open.addEventListener('close', () => void maybeShowWeeklyReview(), { once: true });
    return;
  }
  if (document.querySelector('.mbg.open')) return;
  loading = true;
  try {
    const [gym, claudeText] = await Promise.all([loadGym(weekEnd), loadClaudeText(week)]);
    const review = weeklyReview(reviewInputFromRows(currentRows() as DbRows, getToday(), gym), week);
    if (document.querySelector('.mbg.open, dialog[open]')) return; // 読んでいるあいだに、ほかの画面が開いた
    render(review, claudeText);
    const dialog = MoneyUI.dialogById('weekly-review');
    shownWeek = week;
    // ×で閉じたときはすぐ覚える（close の合図は少し遅れて届くことがある）。Esc などで閉じたときは close で覚える
    dialog.addEventListener('close', markSeen, { once: true });
    MoneyUI.openSheet(dialog, null);
  } finally { loading = false; }
}

/** 閉じるボタン（起動時に1回だけ登録する） */
export function bindWeeklyReview(): void {
  MoneyUI.elementById('weekly-review-close').addEventListener('click', () => { markSeen(); MoneyUI.dialogById('weekly-review').close(); });
}
