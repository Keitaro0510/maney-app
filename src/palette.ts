// 色と、最初のカテゴリ（D20 の 1）。js/app-core.js から移した。
// - 予定・バイト先の色の選択肢（PLAN_COLORS）と、色の読み上げの名前、カテゴリごとのグラフの色、最初のカテゴリ
import { DEF_EXP, DEF_INC } from './default-categories.ts';
export { DEF_EXP, DEF_INC } from './default-categories.ts';

export interface PlanColor { key: string; bg: string; fg: string; dot: string }

/** 色の読み上げ用の名前（色の選択肢はボタンで、文字がないため） */
export const COLOR_NAMES: Record<string, string> = { pink: 'ピンク', blue: '青', green: '緑', orange: 'オレンジ', purple: '紫', teal: '青緑' };

export const PLAN_COLORS: PlanColor[] = [
  { key: 'pink', bg: '#FBEAF0', fg: '#993556', dot: '#E06080' },
  { key: 'blue', bg: '#E6F1FB', fg: '#185FA5', dot: '#3A8FE0' },
  { key: 'green', bg: '#EAF3DE', fg: '#3B6D11', dot: '#5CA020' },
  { key: 'orange', bg: '#FAEEDA', fg: '#BA7517', dot: '#E09030' },
  { key: 'purple', bg: '#EEEDFE', fg: '#3C3489', dot: '#7060D0' },
  { key: 'teal', bg: '#DEF3EF', fg: '#0F6E56', dot: '#209070' },
];

/** 色の名前（key）から色を引く。なければ最初の色 */
export const planColor = (key: string | undefined): PlanColor => PLAN_COLORS.find(c => c.key === key) || PLAN_COLORS[0];

/** 会社のカレンダー（D55）の点と帯の色。深い緑の地で見分けられる明るさにした組（見本の TONE） */
const CALENDAR_TONES: Record<string, string> = { pink: '#F58FB0', blue: '#7CC0FF', green: '#A5D86A', orange: '#FFB45C', purple: '#BDAEFF', teal: '#62E0D0' };
export const calendarTone = (key: string | undefined): string => CALENDAR_TONES[key ?? ''] || CALENDAR_TONES.green;

type JobLike = { id: string; color?: string | null };
/** バイト先の色。色の指定がなければ、並び（jobs。削除済みも含めた並び順）の順に色を割り当てる。バイト先がなければ最初の色 */
export function jobColorObj(job: JobLike | null | undefined, jobs: readonly JobLike[]): PlanColor {
  if (!job) return PLAN_COLORS[0];
  if (job.color) return planColor(job.color);
  const idx = jobs.findIndex(j => j.id === job.id);
  return PLAN_COLORS[idx >= 0 ? idx % PLAN_COLORS.length : 0];
}
/** バイト先の行の id から色を引く */
export const jobColorById = (id: string | null | undefined, jobs: readonly JobLike[]): PlanColor => jobColorObj(jobs.find(j => j.id === id), jobs);

/** 最初のカテゴリ（新しいユーザー・カテゴリが空のとき） */

/** グラフのカテゴリごとの色 */
export const CAT_COL: Record<string, string> = {
  '食費': '#185FA5', '交通費': '#3B6D11', '外食': '#993556', '娯楽': '#BA7517', '日用品': '#3C3089', '通信費': '#0F6E56',
  '固定費': '#C45000', 'その他': '#5F5E5A', '給与': '#3B6D11', 'バイト': '#185FA5', '仕送り': '#BA7517',
};
/** 支出の円グラフ・日別グラフの点の色 */
export const DOTC = ['#185FA5', '#3B6D11', '#993556', '#BA7517', '#3C3489'];
