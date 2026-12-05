// 家計簿（ledger_entries の行）を読む補助と、保存する変更（D20 の 7・D47 の手順3）。ホーム・カレンダー・分析も使う。
// 互換の st を通さず、DB の行を直接読み書きする。画面を使わないので、Node でテストできる
import { sortByPosition, type CardRow, type CategoryRow, type LedgerEntryRow } from './rows.ts';

/** 家計簿の1件に、カテゴリの名前を添えたもの（画面・分析が読む） */
export type LedgerEntry = LedgerEntryRow & { category: string };
/** 分析とキリンのセリフが読む項目 */
export type LedgerFacts = Pick<LedgerEntry, 'date' | 'amount' | 'kind' | 'category'>;

/** 家計簿の行を並び順（position、同じなら id）に並べ、カテゴリの名前を添える。削除済みのカテゴリの名前もそのまま出す */
export function ledgerEntries(rows: { ledger_entries?: LedgerEntryRow[]; categories?: CategoryRow[] }): LedgerEntry[] {
  const names = new Map((rows.categories || []).map(c => [c.id, c.name]));
  return sortByPosition(rows.ledger_entries || []).map(l => ({ ...l, category: names.get(l.category_id) ?? '' }));
}

/** その月（m は 0 が1月）の記録 */
export function inMonth<T extends { date: string }>(entries: readonly T[], y: number, m: number): T[] {
  const key = `${y}-${String(m + 1).padStart(2, '0')}-`;
  return entries.filter(l => l.date.startsWith(key));
}

/** その日（'YYYY-MM-DD'）の記録 */
export const onDay = <T extends { date: string }>(entries: readonly T[], ds: string): T[] => entries.filter(l => l.date === ds);

/** 支払い方法の見出し。支出はカードの名前・「口座」・「現金」、収入は受け取り方（「口座振込」・「現金」） */
export function payLabel(l: Pick<LedgerEntryRow, 'kind' | 'payment_method' | 'card_id'>, cards: readonly Pick<CardRow, 'id' | 'name'>[]): string {
  if (l.kind === 'income') return l.payment_method === 'cash' ? '現金' : '口座振込';
  if (l.payment_method === 'card') return cards.find(c => c.id === l.card_id)?.name ?? '';
  return l.payment_method === 'bank' ? '口座' : '現金';
}

/** 入力画面で決める列（並び順のほか） */
export type LedgerFields = Pick<LedgerEntryRow, 'date' | 'kind' | 'amount' | 'name' | 'memo' | 'category_id' | 'payment_method' | 'card_id'>;

/**
 * 入力画面の値から、保存する列を作る。
 * - 支出: pay は 'cash'（現金）・'bank'（口座。D11）・'card'（cardId のカード）
 * - 収入: receive は 'cash'（現金）・'bank'（口座振込）。カードは使わない
 */
export function ledgerFields(i: {
  date: string; kind: string; amount: number; name: string; memo: string; categoryId: string;
  pay: 'cash' | 'bank' | 'card'; cardId: string | null; receive: 'cash' | 'bank';
}): LedgerFields {
  const byCard = i.kind === 'expense' && i.pay === 'card' && !!i.cardId;
  return {
    date: i.date, kind: i.kind, amount: i.amount, name: i.name, memo: i.memo, category_id: i.categoryId,
    payment_method: i.kind === 'expense' ? (byCard ? 'card' : i.pay === 'bank' ? 'bank' : 'cash') : i.receive,
    card_id: byCard ? i.cardId : null,
  };
}

/** 新しい行の position（今の最大の次） */
export const nextLedgerPosition = (rows: readonly { position?: number }[]): number => rows.reduce((max, r) => Math.max(max, r.position || 0), -1) + 1;

/** 記録を足す変更（saveRows に渡す形） */
export function insertLedger(id: string, fields: LedgerFields, position: number) {
  return { table: 'ledger_entries', action: 'insert' as const, id, row: { ...fields, position } };
}

/** 記録を変える変更。別の端末で消されていても作り直せるように、行の中身をすべて送る */
export function updateLedger(l: LedgerEntryRow, fields: LedgerFields) {
  return { table: 'ledger_entries', action: 'update' as const, id: l.id, row: { ...fields, position: l.position } };
}

/** 記録を消す変更 */
export function deleteLedgerChange(id: string) {
  return { table: 'ledger_entries', action: 'delete' as const, id };
}

/** カテゴリの名前から、行の id を探す。使っているもの（削除していないもの）を先に、なければ削除済みのものを使う。なければ null */
export function categoryIdByName(categories: readonly CategoryRow[], kind: string, name: string): string | null {
  const all = sortByPosition(categories).filter(c => c.kind === kind && c.name === name);
  return (all.find(c => !c.deleted_at) || all[0])?.id ?? null;
}
