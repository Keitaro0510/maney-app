// ATM の引き出し（withdrawals の行）。互換の st を通さず、DB の行を直接読み書きする（D47 の手順1）。画面は src/screens/atm.ts。
// 画面を使わないので、Node でテストできる。残高の計算（口座から出ていくお金）は src/money.ts が同じ行を読む
import type { WithdrawalRow } from './rows.ts';

/** 並び順（position、同じなら id）。DB から読むときと同じ順 */
export function sortWithdrawals(rows: readonly WithdrawalRow[]): WithdrawalRow[] {
  return [...rows].sort((a, b) => (a.position - b.position) || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
}

/** 引き出し履歴: 新しく足した順に、多くて limit 件 */
export function recentWithdrawals(rows: readonly WithdrawalRow[], limit = 10): WithdrawalRow[] {
  return sortWithdrawals(rows).reverse().slice(0, limit);
}

/** その日（'YYYY-MM-DD'）の引き出し */
export function withdrawalsOn(rows: readonly WithdrawalRow[], date: string): WithdrawalRow[] {
  return sortWithdrawals(rows).filter(w => w.date === date);
}

/** 新しい行の position（今の最大の次） */
export function nextPosition(rows: readonly WithdrawalRow[]): number {
  return rows.reduce((max, r) => Math.max(max, r.position || 0), -1) + 1;
}

/** 引き出しを1件足す変更（saveRows に渡す形） */
export function insertWithdrawal(rows: readonly WithdrawalRow[], { id, date, amount }: { id: string; date: string; amount: number }) {
  return { table: 'withdrawals', action: 'insert' as const, id, row: { date, amount, position: nextPosition(rows) } };
}

/** 引き出しを1件消す変更（saveRows に渡す形） */
export function deleteWithdrawal(id: string) {
  return { table: 'withdrawals', action: 'delete' as const, id };
}
