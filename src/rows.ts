// DB のテーブルの行の型（docs/db/SCHEMA.md・supabase/migrations/）。currentRows() の中身。
// 手元で重ねたばかりの行（送信待ち）は user_id がなく、updated_at が null のことがある（src/data.ts の applyChanges）。
// data.ts の汎用の行（Row）にもそのまま渡せるように、interface ではなく type で書く

type Base = { id: string; user_id?: string; created_at?: string; updated_at?: string | null };
/** 並び順のある一覧のテーブル（position は not null） */
type Listed = Base & { position: number };

export type SettingsRow = Base & {
  acct_base: number; base_date: string; budget: number; other_income: number;
  shift_close_day: number; shift_pay_day: number; fuyou_limit: string;
};
export type CardRow = Listed & { name: string; close_day: number; bill_day: number; deleted_at: string | null };
export type JobRow = Listed & {
  name: string; color: string; wage: number; night_start: string; night_rate: number; transport: number;
  close_day: number | null; pay_day: number | null; deleted_at: string | null;
};
export type CategoryRow = Listed & { kind: string; name: string; deleted_at: string | null };
/** statement_ref: どの明細の行と照合したか（空＝照合していない。D52）。created_via・updated_via: 作成元・最後に変えた人（D46）。
 *  どれも、列を足す前の端末の写しには無いことがある */
export type LedgerEntryRow = Listed & {
  date: string; kind: string; amount: number; name: string; memo: string;
  category_id: string; payment_method: string; card_id: string | null;
  statement_ref?: string | null; created_via?: string | null; updated_via?: string | null;
};
/** commute: その日に交通費（バイト先の交通費の往復分）が出るか。DB では not null・既定 true（D51）。列を足す前の端末の写しには無いことがあり、無ければ true として扱う */
export type ShiftRow = Listed & { date: string; job_id: string; start_time: string; end_time: string; wage: number; rest_minutes: number; commute?: boolean };
export type PlanRow = Listed & {
  title: string; start_date: string; end_date: string; start_time: string | null; end_time: string | null;
  budget: number; done: boolean; memo: string; color: string; card_id: string | null; legacy_id: number | null;
};
export type FixedCostRow = Listed & {
  name: string; amount: number; day: number; kind: string; payment_method: string | null; card_id: string | null;
  start_month: string | null; end_month: string | null; legacy_id: number | null;
};
export type WithdrawalRow = Listed & { date: string; amount: number };
export type SalaryActualRow = Listed & { job_id: string; pay_month: string; paid_on: string; actual_amount: number; estimated_amount: number };
export type CardBillActualRow = Listed & { card_id: string; bill_month: string; actual_amount: number; estimated_amount: number };
export type TaskRow = Listed & { title: string; due_date: string | null; started_at?: string | null; completed_at: string | null; memo: string; tags?: string[]; plan_id?: string | null };

/** 会社のカレンダー（D55）。title＝短い名前まで・busy＝予定ありだけ。DbRows には入れない（送信待ち・履歴を通らない。src/calendars.ts） */
export type CalendarLevel = 'title' | 'busy';
export type CalendarRow = Listed & {
  name: string; color: string; visible: boolean; store_level: CalendarLevel; ai_level: CalendarLevel; job_id: string | null;
  /** 写しが入っている期間（DB の datemultirange の文字。読み方は src/calendars.ts の coveredRanges）。前の版が端末に残した写しにはない */
  covered?: string;
};
/** 会社の予定の写し。1行は1日の中だけ。時刻が両方空なら終日、title が空なら「予定あり」 */
export type CalendarEventRow = { id: string; calendar_id: string; date: string; start_time: string | null; end_time: string | null; title: string | null };

/** テーブルの名前 → 行の一覧（読み込む前は空） */
export type DbRows = {
  settings?: SettingsRow[]; cards?: CardRow[]; jobs?: JobRow[]; categories?: CategoryRow[];
  ledger_entries?: LedgerEntryRow[]; shifts?: ShiftRow[]; plans?: PlanRow[]; fixed_costs?: FixedCostRow[];
  withdrawals?: WithdrawalRow[]; salary_actuals?: SalaryActualRow[]; card_bill_actuals?: CardBillActualRow[]; tasks?: TaskRow[];
};

/** 一覧のテーブルの並び順（position、同じなら id）。DB から読むときと同じ順。元の配列は変えない */
export function sortByPosition<T extends { position?: number | null; id: string }>(rows: readonly T[]): T[] {
  return [...rows].sort((a, b) => ((a.position ?? 0) - (b.position ?? 0)) || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
}
