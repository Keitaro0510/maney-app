// カードの締め日・請求額・実績（D20 の 4・D47 の手順5）。画面とホーム・カレンダーで共有する。
// 互換の st を通さず、cards・card_bill_actuals の行を直接読み書きする。参照はカードの行の ID（並びの番号では探さない）
import { rowsOf, currentRows } from './sync.ts';
import { getToday, ds2d } from './dates.ts';
import { cardCycle, cardCycleMonths, cardCloseDay as closeDayOf } from './money.ts';
import { sortByPosition, type CardBillActualRow, type CardRow } from './rows.ts';

// ---------- 読む ----------
/** カード（削除済みも含む。記録・予定・実績が参照しているため）。並び順 */
export const allCards = (): CardRow[] => sortByPosition(rowsOf('cards'));
/** 使っているカード（削除済みを除く） */
export const activeCards = (): CardRow[] => allCards().filter(c => !c.deleted_at);
export const cardById = (id: string | null | undefined): CardRow | undefined => (id ? rowsOf('cards').find(c => c.id === id) : undefined);

/** 締め日・引き落とし日だけのカード（追加する前の見本でも使う） */
export type CardDays = Pick<CardRow, 'close_day' | 'bill_day'> & { id?: string };
const asRow = (card: CardDays): CardRow =>
  ({ id: card.id ?? '__preview__', name: '', close_day: card.close_day, bill_day: card.bill_day, position: 0, deleted_at: null });

/** 引き落としの月（m は 0 が1月）→ card_bill_actuals.bill_month（'YYYY-MM-01'） */
export const billMonthOf = (y: number, m: number): string => `${y}-${String(m + 1).padStart(2, '0')}-01`;
/** その月の引き落としの実績（入れていなければ undefined） */
export const getActualCard = (cardId: string, y: number, m: number): CardBillActualRow | undefined =>
  rowsOf('card_bill_actuals').find(a => a.card_id === cardId && a.bill_month === billMonthOf(y, m));

/** 締め日（28以上は月末） */
export const cardCloseDay = (card: Pick<CardRow, 'close_day'>, y: number, m: number): number => closeDayOf(card, y, m);

/** y 年 m 月に引き落とされる分の集計（利用の期間と額） */
export function cardCycleForBillMonth(card: CardDays, y: number, m: number) {
  const n = cardCycle(currentRows(), asRow(card), y, m);
  return { cs: ds2d(n.cs), ce: ds2d(n.ce), billD: n.billD, amount: n.amount };
}

/** idx 0 は確定（次の引き落とし）、1 は集計中（その次） */
export function cycle(card: CardDays, idx: 0 | 1) {
  const mo = cardCycleMonths(asRow(card), getToday());
  const bm = idx === 0 ? mo.confirmed : mo.pending;
  const n = cardCycle(currentRows(), asRow(card), bm.y, bm.m);
  return { label: idx === 0 ? '確定' : '集計中', cs: ds2d(n.cs), ce: ds2d(n.ce), billY: n.billY, billM: n.billM, billD: n.billD, amount: n.amount };
}

/** y 年 m 月の引き落とし額: 実績があれば実績、なければ集計 */
export function cardBillAmount(card: CardRow, y: number, m: number): number {
  const actual = getActualCard(card.id, y, m);
  return actual ? actual.actual_amount : cardCycleForBillMonth(card, y, m).amount;
}

// ---------- 保存する変更（saveRows に渡す形） ----------
const nextPosition = (rows: readonly { position?: number }[]): number => rows.reduce((max, r) => Math.max(max, r.position || 0), -1) + 1;

/** カードの入力の値 */
export interface CardInput { name: string; closeDay: number; billDay: number }
const cardFields = (i: CardInput) => ({ name: i.name, close_day: i.closeDay, bill_day: i.billDay });
const cardContent = (c: CardRow) => ({ name: c.name, close_day: c.close_day, bill_day: c.bill_day, deleted_at: c.deleted_at, position: c.position });

/** 同じ名前の、使っているカードがあるか（DB は、使っているカードの名前の重なりを受け付けない。cards_name_active_key） */
export const cardNameTaken = (name: string, exceptId: string | null): boolean => activeCards().some(c => c.name === name && c.id !== exceptId);

/** カードを足す変更。削除済みのカードと同じ名前なら、その行を戻す（新しい行を作らない。今までと同じ） */
export function addCardChange(i: CardInput, newId: () => string) {
  const dead = allCards().find(c => c.deleted_at && c.name === i.name);
  if (dead) return { table: 'cards', action: 'update' as const, id: dead.id, row: { ...cardContent(dead), ...cardFields(i), deleted_at: null } };
  return { table: 'cards', action: 'insert' as const, id: newId(), row: { ...cardFields(i), deleted_at: null, position: nextPosition(rowsOf('cards')) } };
}
/** カードを変える変更。記録・予定・実績は ID で参照しているので、名前を変えても直さなくてよい */
export const updateCardChange = (card: CardRow, i: CardInput) =>
  ({ table: 'cards', action: 'update' as const, id: card.id, row: { ...cardContent(card), ...cardFields(i) } });
/** カードを削除済みにする変更（行は消さない。記録・予定・実績が参照しているため） */
export const deleteCardChange = (card: CardRow, now: string) =>
  ({ table: 'cards', action: 'update' as const, id: card.id, row: { ...cardContent(card), deleted_at: card.deleted_at || now } });

/**
 * 引き落としの実績を入れる・消す変更。amount が 0 以下なら消す（なければ変更なし）。y・m（0 が1月）は引き落としの月。
 * 新しい行の position は、給与の実績と共通の並び（2つのテーブルの最大の次）
 */
export function cardBillChanges(card: CardRow, y: number, m: number, amount: number, estimated: number, newId: () => string) {
  const current = getActualCard(card.id, y, m);
  if (amount <= 0) return current ? [{ table: 'card_bill_actuals', action: 'delete' as const, id: current.id }] : [];
  const row = { card_id: card.id, bill_month: billMonthOf(y, m), actual_amount: amount, estimated_amount: Math.max(0, estimated) };
  if (current) return [{ table: 'card_bill_actuals', action: 'update' as const, id: current.id, row: { ...row, position: current.position } }];
  const position = Math.max(nextPosition(rowsOf('card_bill_actuals')), nextPosition(rowsOf('salary_actuals')));
  return [{ table: 'card_bill_actuals', action: 'insert' as const, id: newId(), row: { ...row, position } }];
}
