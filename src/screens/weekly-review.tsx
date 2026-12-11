// 週1回のふりかえりのポップアップ（D49 の 3・D50）。計算と文は ../weekly-review.ts。
// - 日曜の21時を過ぎてアプリを開くと、その週（月〜日）のふりかえりを、真ん中にふわっと出す。×で閉じたら、その週はもう出さない（端末に覚える）
// - 開いたときの「今日のタスク」が出ているときは、それを閉じてから出す
// - 通知は送らない。決まった場所にも置かない（D49）
// - ジムの記録は、アプリの読み込み（currentRows）に入っていないので、出すときだけ DB から読む（D43 の例外。読めなければジムの節を出さない）
import { state } from '../state.ts';
import { currentRows, userKey } from '../sync.ts';
import { getToday } from '../dates.ts';
import { getSupa } from '../supa.ts';
import { ledgerEntries } from '../ledger.ts';
import type { DbRows } from '../rows.ts';
import { weeklyReview, reviewWeekStart, reviewInputFromRows, gymFromRows, addDays, type GymRows, type ReviewGymWorkout } from '../weekly-review.ts';
import { createStore } from '../store.ts';
import { useStore } from '../react/store.ts';
import { CloseIcon, Sheet } from '../react/parts.tsx';

// 端末に覚えること: 閉じた週（月曜の日付）。これと同じか後の週は、もう出さない
const SEEN = 'weeklyReviewSeen';
function readSeen(): string | null { try { return localStorage.getItem(userKey(SEEN)); } catch { return null; } }
function writeSeen(week: string): void { try { localStorage.setItem(userKey(SEEN), week); } catch { /* 覚えられなくても続ける */ } }

type Review = ReturnType<typeof weeklyReview>;
/** いま出しているふりかえり（week: 閉じたら覚える週） */
const reviewStore = createStore<{ open: boolean; week: string | null; review: Review | null; claudeText: string | null }>({ open: false, week: null, review: null, claudeText: null });
function markSeen(): void { const w = reviewStore.get().week; if (w) writeSeen(w); }
let loading = false;

/** ジムの記録（weekEnd までの全部）。読めなければ null */
async function loadGym(weekEnd: string): Promise<ReviewGymWorkout[] | null> {
  try {
    const supa = getSupa();
    const PAGE = 1000;
    const pages = async <T,>(make: (from: number, to: number) => PromiseLike<{ data: T[] | null; error: unknown }>): Promise<T[]> => {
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
 * ほかの画面が開いているか。「今日のタスク」が出ていたら、閉じたあとにもう一度試す。ほかの画面が開いていれば、今回は出さない
 */
function otherScreenOpen(): boolean {
  const open = document.querySelector('dialog[open]');
  if (open?.id === 'task-startup') open.addEventListener('close', () => void maybeShowWeeklyReview(), { once: true });
  return !!open || !!document.querySelector('.mbg.open');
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
  if (otherScreenOpen()) return;
  loading = true;
  try {
    const [gym, claudeText] = await Promise.all([loadGym(weekEnd), loadClaudeText(week)]);
    const review = weeklyReview(reviewInputFromRows(currentRows() as DbRows, getToday(), gym), week);
    // 「今日のタスク」は、画面（React）が描いてから開くので、読んでいるあいだに開いていることが多い。もう一度確かめる
    if (otherScreenOpen()) return;
    reviewStore.set({ open: true, week, review, claudeText });
  } finally { loading = false; }
}

/**
 * ふりかえりの画面。Claude が書いた文があれば、それを先に出し、アプリが数えた数字は「もとの数字」として畳んで下に置く（段階2）。
 * Claude の文は、文字としてだけ出す（HTML として読まない）。空の行で段落を分ける
 */
export function WeeklyReview() {
  const s = useStore(reviewStore);
  const review = s.review;
  // ×で閉じたときも、Esc などで閉じたときも、その週を覚える
  const close = (): void => { markSeen(); reviewStore.set(c => (c.open ? { ...c, open: false } : c)); };
  const sections = review?.sections.map(sec => (
    <section key={sec.key} className={`weekly-review-sec weekly-review-${sec.key}`}>
      <h3 className="weekly-review-sec-title">{sec.title}</h3>
      <ul>{sec.lines.map((line, i) => <li key={i}>{line}</li>)}</ul>
    </section>
  ));
  const paragraphs = s.claudeText ? s.claudeText.split(/\n\s*\n/).map(p => p.trim()).filter(Boolean) : [];
  return (
    <Sheet open={s.open} onClose={close} className="sheet task-startup-dialog weekly-review-dialog" id="weekly-review" aria-labelledby="weekly-review-title">
      <div className="sheet-head">
        {/* 日曜の夜（ふりかえる週のうち）に開けば「今週」、次の週に入ってから開けば「先週」 */}
        <div><h2 id="weekly-review-title">{review && getToday() > review.weekEnd ? '先週のふりかえり' : '今週のふりかえり'}</h2><div className="task-startup-date" id="weekly-review-range">{review?.range}</div></div>
        <button type="button" className="icon-btn" aria-label="閉じる" id="weekly-review-close" onClick={close}><CloseIcon /></button>
      </div>
      <div id="weekly-review-body">
        {!paragraphs.length ? sections : <>
          <div className="weekly-review-claude">
            {paragraphs.map((p, i) => <p key={i}>{p}</p>)}
            <p className="weekly-review-by">Claude が数字をもとに書きました</p>
          </div>
          <details className="weekly-review-numbers"><summary>もとの数字</summary>{sections}</details>
        </>}
      </div>
    </Sheet>
  );
}
