// 設定（settings の1行。D47 の手順6）を読む補助と、保存する変更。互換の st を通さず、行を直接読み書きする。
// 画面を使わず、今の行（currentRows() の形）を受け取るので、Node でテストできる
import type { SettingsRow } from './rows.ts';

/** 設定の値（行がないときは既定の値） */
export type Settings = Pick<SettingsRow, 'acct_base' | 'base_date' | 'budget' | 'other_income' | 'shift_close_day' | 'shift_pay_day' | 'fuyou_limit'>;

/** 新しいユーザーの設定（今までの st の既定値と同じ）。基準日は今日 */
export const defaultSettings = (today: string): Settings => ({
  acct_base: 0, base_date: today, budget: 0, other_income: 0, shift_close_day: 31, shift_pay_day: 10, fuyou_limit: '1300000',
});

/** 今の設定の行（なければ undefined） */
export const settingsRowOf = (rows: { settings?: SettingsRow[] }): SettingsRow | undefined => (rows.settings || [])[0];

/** 今の設定。行がなければ既定の値 */
export function settingsOf(rows: { settings?: SettingsRow[] }, today: string): Settings {
  const row = settingsRowOf(rows);
  if (!row) return defaultSettings(today);
  const { acct_base, base_date, budget, other_income, shift_close_day, shift_pay_day, fuyou_limit } = row;
  return { acct_base, base_date, budget, other_income, shift_close_day, shift_pay_day, fuyou_limit };
}

/** 設定を変える変更（行の中身をすべて送る）。行がなければ、既定の値に patch を重ねて入れる。何も変わらなければ null */
export function settingsChange(rows: { settings?: SettingsRow[] }, patch: Partial<Settings>, today: string, newId: () => string) {
  const row = settingsRowOf(rows);
  const now = settingsOf(rows, today);
  const next = { ...now, ...patch };
  if (row && (Object.keys(next) as (keyof Settings)[]).every(k => String(next[k]) === String(now[k]))) return null;
  return row
    ? { table: 'settings', action: 'update' as const, id: row.id, row: next }
    : { table: 'settings', action: 'insert' as const, id: newId(), row: next };
}

/**
 * 新しいユーザーの最初の保存に足す変更: 設定の行（今まで、最初の保存で互換の st から作っていたもの。書き出しは設定の行があることを前提にしている）。
 * 設定の行があれば、何も足さない。カテゴリの行は、一覧を変えるときや、家計簿で使うときに作る（src/categories.ts）
 */
export function firstSaveChanges(rows: { settings?: SettingsRow[] }, today: string, newId: () => string) {
  if (settingsRowOf(rows)) return [];
  return [{ table: 'settings', action: 'insert' as const, id: newId(), row: { ...defaultSettings(today) } }];
}
