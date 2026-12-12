// 週1回のふりかえり（D49 の 3・D50・D51）。計算と文は ../weekly-review.ts。
// - 日曜の21時を過ぎてアプリを開くと、ホームの棒人間が「今週のふりかえりができたよ。Claude からの提案も N つあるよ」と知らせる（D51。真ん中に勝手に出すのはやめた）
// - ふきだしの「見る」で、下からシートを出す。Claude が書いた文・アプリが数えた数字・今週の提案（承認待ち）を並べる
// - シートを閉じたら、その週はもう知らせない（端末に覚える）。通知は送らない（D49）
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
import { BottomSheet, Fig, Icon } from '../react/parts.tsx';
import { ProposalList, proposalsStore, openProposalSheet, type Proposal } from './proposals.tsx';
import type { Announce } from './home-land.tsx';

// 端末に覚えること: 閉じた週（月曜の日付）。これと同じか後の週は、もう出さない
const SEEN = 'weeklyReviewSeen';
function readSeen(): string | null { try { return localStorage.getItem(userKey(SEEN)); } catch { return null; } }
function writeSeen(week: string): void { try { localStorage.setItem(userKey(SEEN), week); } catch { /* 覚えられなくても続ける */ } }

type Review = ReturnType<typeof weeklyReview>;
/** 用意したふりかえり（week: 閉じたら覚える週。ready: 棒人間が知らせる。open: シートを開いている） */
const reviewStore = createStore<{ ready: boolean; open: boolean; week: string | null; review: Review | null; claudeText: string | null }>({ ready: false, open: false, week: null, review: null, claudeText: null });
let loading = false;
/** この時刻までに届いた提案は、もう棒人間から知らせない（シートで見たあと） */
let propsSeenAt = '';
const newestOf = (ps: Proposal[]): string => ps.reduce((a, p) => (String(p.created_at ?? '') > a ? String(p.created_at ?? '') : a), '');

function openWeekly(): void { reviewStore.set(c => ({ ...c, open: true })); }
function closeWeekly(): void {
  const w = reviewStore.get().week;
  if (w) writeSeen(w);
  propsSeenAt = newestOf(proposalsStore.get());
  reviewStore.set(c => ({ ...c, open: false, ready: false }));
}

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
 * 知らせるふりかえりがあれば用意する。起動したとき・日付が変わったとき・ほかのアプリから戻ってきたときに呼ぶ。
 * まだ閉じていない週で、その週の終わりまでに家計簿の記録が1件でもあれば、棒人間が知らせる（D51）
 */
export async function maybeShowWeeklyReview(): Promise<void> {
  if (!state.currentUser || !state.server || loading) return;
  const week = reviewWeekStart(new Date()), weekEnd = addDays(week, 6);
  const seen = readSeen();
  if (seen && seen >= week) return;
  if (reviewStore.get().week === week && reviewStore.get().ready) return;
  if (!ledgerEntries(currentRows()).some(l => l.date <= weekEnd)) return; // 使い始めたばかり
  loading = true;
  try {
    const [gym, claudeText] = await Promise.all([loadGym(weekEnd), loadClaudeText(week)]);
    const review = weeklyReview(reviewInputFromRows(currentRows() as DbRows, getToday(), gym), week);
    reviewStore.set({ ready: true, open: false, week, review, claudeText });
  } finally { loading = false; }
}

/**
 * ホームの棒人間が知らせること（D51）。週1回のふりかえりがあれば、それを。なければ、新しく届いた提案を。
 * fresh でないもの（もうシートで見た提案）は、自分からは言わず、押したときだけ言う
 */
export function useHomeAnnounce(): Announce | null {
  const s = useStore(reviewStore);
  const pending = useStore(proposalsStore);
  const n = pending.length;
  if (s.ready && s.week) {
    const w = s.review && getToday() > s.review.weekEnd ? '先週' : '今週';
    return { key: 'weekly:' + s.week, fresh: true, text: n ? `${w}のふりかえりができたよ。Claude からの提案も${n}つあるよ` : `${w}のふりかえりができたよ。いっしょに見てみよう`, onSee: openWeekly };
  }
  if (!n) return null;
  const newest = newestOf(pending);
  return {
    key: 'prop:' + newest, fresh: newest > propsSeenAt, text: `Claude からの提案が${n}つ届いてるよ`,
    onSee: opener => { propsSeenAt = newest; openProposalSheet(opener); },
  };
}

/**
 * ふりかえりのシート。Claude が書いた文があれば、それを先に出し、アプリが数えた数字は「もとの数字」として畳んで下に置く（段階2）。
 * Claude の文は、文字としてだけ出す（HTML として読まない）。空の行で段落を分ける。下に、今週の提案（承認待ち）を並べる
 */
export function WeeklyReview() {
  const s = useStore(reviewStore);
  const n = useStore(proposalsStore).length;
  const review = s.review;
  const sections = review?.sections.map(sec => (
    <section key={sec.key} className={`weekly-review-sec weekly-review-${sec.key}`}>
      <h4 className="weekly-review-sec-title">{sec.title}</h4>
      <ul>{sec.lines.map((line, i) => <li key={i}>{line}</li>)}</ul>
    </section>
  ));
  const paragraphs = s.claudeText ? s.claudeText.split(/\n\s*\n/).map(p => p.trim()).filter(Boolean) : [];
  // 日曜の夜（ふりかえる週のうち）に開けば「今週」、次の週に入ってから開けば「先週」
  const title = review && getToday() > review.weekEnd ? '先週のふりかえり' : '今週のふりかえり';
  return (
    <BottomSheet open={s.open} onClose={closeWeekly} id="weekly-review" labelId="weekly-review-title" className="weekly-review-dialog"
      title={<>{title}<small className="sh-sub" id="weekly-review-range">{review?.range}</small></>}>
      <div className="sh-body wk" id="weekly-review-body">
        <div className="wk-hd"><Fig /><p className="bubble">{`${title.slice(0, 2)}もおつかれさま！ ふりかえり${n ? 'と、Claude からの提案' : ''}だよ`}</p></div>
        {!paragraphs.length
          ? <div className="group wk-txt weekly-review-numbers-only">{sections}</div>
          : <>
            <div className="group wk-txt weekly-review-claude">
              {paragraphs.map((p, i) => <p key={i}>{p}</p>)}
              <p className="wk-by weekly-review-by"><Icon name="spark" />Claude が数字をもとに書きました</p>
            </div>
            <details className="group weekly-review-numbers"><summary>もとの数字</summary>{sections}</details>
          </>}
        <h3 className="wk-h">{`${title.slice(0, 2)}の提案`}<span>{n ? `${n}件` : 'ぜんぶ見ました'}</span></h3>
        <ProposalList />
        <p className="foot">提案は「追加する」「確定する」を押すまで保存されません。毎週日曜の夜、Claude がふりかえりと提案を用意し、棒人間が知らせます。</p>
      </div>
    </BottomSheet>
  );
}
