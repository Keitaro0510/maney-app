// MCP の毎月のお金（固定費）を変えるツールの、DB や MCP に触れない部分（D48）。
// 行の中身の決まり・「ある月から変える」は、アプリと同じ src/monthly.ts を使う（MCP だけの別の決まりは作らない）。
// npm:・jsr: の import を持たない（Node のテストが、そのまま読めるように）。tests/mcp-fixed-costs.test.mjs。
// 月は、Claude とは 'YYYY-MM'、DB とは 'YYYY-MM-01' でやりとりする。
import * as Monthly from '../../../src/monthly.ts';
import { norm, resolveCard, type CardRef, type Result, type Row } from './logic.ts';

const ok = <T>(value: T): Result<T> => ({ ok: true, value });
const fail = (error: string): Result<never> => ({ ok: false, error });

export type Kind = 'expense' | 'income';
export type Payment = 'card' | 'bank' | 'cash';
/** 新しく入れるときの値 */
export type FixedCostInput = {
  name: string; kind: Kind; amount: number; day: number;
  payment?: Payment; card?: string; from_month?: string; until_month?: string;
};
/** 変えるときの値（渡した項目だけ変える。月は null で制限を消す） */
export type FixedCostPatch = {
  name?: string; kind?: Kind; amount?: number; day?: number; payment?: Payment; card?: string;
  from_month?: string | null; until_month?: string | null;
};
/** 「ある月から変える」で変えられる項目 */
export type FixedCostSwitch = Pick<FixedCostPatch, 'name' | 'amount' | 'day' | 'payment' | 'card'>;

/** 'YYYY-MM' か（月は 01〜12） */
export const isValidMonth = (s: unknown): s is string => typeof s === 'string' && /^\d{4}-(0[1-9]|1[0-2])$/.test(s);
/** 'YYYY-MM' → DB の月（'YYYY-MM-01'）。null・undefined はそのまま */
export const toDbMonth = (m: string | null | undefined): string | null => (m ? `${m}-01` : null);
const ym = (first: unknown): string | null => (first ? String(first).slice(0, 7) : null);

/** DB の行を、ルールの形（src/monthly.ts の MonthlyRow）にする */
export function asRule(r: Row): Monthly.MonthlyRow {
  return {
    id: String(r.id), name: String(r.name), amount: Number(r.amount), day: Number(r.day), kind: String(r.kind),
    payment_method: (r.payment_method as string | null) ?? null, card_id: (r.card_id as string | null) ?? null,
    start_month: r.start_month ? String(r.start_month).slice(0, 10) : null, end_month: r.end_month ? String(r.end_month).slice(0, 10) : null,
    position: Number(r.position) || 0,
  };
}

/**
 * 払い方とカードを決める。current は今の値（変えるとき）。
 * - 収入: 口座に入るものとして数える（払い方なし）。bank は受け付けるが、card・cash やカードの名前は誤り
 * - 支出: カードの名前があればカード払い。card で名前がなければ、今のカードのまま（なければ誤り）。bank・cash にカードの名前は誤り
 */
function resolvePay(kind: Kind, payment: Payment | undefined, cardName: string | undefined,
  current: { payment_method: string | null; card_id: string | null }, cards: CardRef[]): Result<{ payment_method: string | null; card_id: string | null }> {
  const cardList = cards.map(c => `「${c.name}」`).join('、') || 'なし';
  if (kind === 'income') {
    if (cardName || payment === 'card' || payment === 'cash') return fail('収入（入金）は、口座に入るものとして数えるので、払い方とカードは指定できません。payment と card を省いてください');
    return ok({ payment_method: null, card_id: null });
  }
  if (cardName) {
    if (payment && payment !== 'card') return fail(`${payment === 'bank' ? '口座払い（bank）' : '現金払い（cash）'}とカードの名前は、同時には指定できません`);
    const c = resolveCard(cards, cardName);
    return c.ok ? ok({ payment_method: 'card', card_id: c.value.id }) : c;
  }
  if (payment === 'card') {
    if (current.payment_method === 'card' && current.card_id) return ok({ payment_method: 'card', card_id: current.card_id });
    return fail(`カード払いです。どのカードか、card に名前を渡してください（list_cards で確かめる。登録されているカード: ${cardList}）`);
  }
  if (payment) return ok({ payment_method: payment, card_id: null });
  // 指定がなければ、今の払い方のまま（払い方とカードの2つだけを返す）
  if (current.payment_method) return ok({ payment_method: current.payment_method, card_id: current.card_id });
  return fail('支出の払い方（payment）を指定してください: card＝カード、bank＝口座からの引き落とし・振込、cash＝現金');
}

/** 月の入力を確かめる（'YYYY-MM' か、変えるときの null） */
function checkMonths(...months: [string, unknown][]): string | null {
  for (const [label, m] of months) {
    if (m !== undefined && m !== null && !isValidMonth(m)) return `${label} が正しくありません（${String(m)}）。YYYY-MM の形にしてください（例: 2026-12）`;
  }
  return null;
}

/** 新しい毎月のお金の行（apply_op の insert の row）を作る。アプリと同じ決まり（src/monthly.ts の ruleProblem）で確かめる */
export function buildNewFixedCost(input: FixedCostInput, cards: CardRef[], position: number): Result<Row> {
  const badMonth = checkMonths(['from_month', input.from_month], ['until_month', input.until_month]);
  if (badMonth) return fail(badMonth);
  const pay = resolvePay(input.kind, input.payment, input.card, { payment_method: null, card_id: null }, cards);
  if (!pay.ok) return pay;
  const row = {
    name: input.name.trim(), amount: input.amount, day: input.day, kind: input.kind, ...pay.value,
    start_month: toDbMonth(input.from_month), end_month: toDbMonth(input.until_month),
  };
  const bad = Monthly.ruleProblem(row);
  if (bad) return fail(fixMonthWords(bad));
  return ok({ ...row, position });
}

/** 毎月のお金を変える。変えた列だけを返す（merged は変えたあとの行）。月は null で制限を消す */
export function buildFixedCostUpdate(current: Row, patch: FixedCostPatch, cards: CardRef[]): Result<{ changes: Row; merged: Row }> {
  const badMonth = checkMonths(['from_month', patch.from_month], ['until_month', patch.until_month]);
  if (badMonth) return fail(badMonth);
  const cur = asRule(current);
  const kind = (patch.kind ?? cur.kind) as Kind;
  // 種類を変えたときは、今の払い方を引き継がない（支出→収入で払い方を消す。収入→支出は払い方を指定してもらう）
  const base = kind === cur.kind ? cur : { payment_method: null, card_id: null };
  const pay = resolvePay(kind, patch.payment, patch.card, base, cards);
  if (!pay.ok) return pay;
  const next = {
    name: patch.name !== undefined ? patch.name.trim() : cur.name,
    amount: patch.amount ?? cur.amount, day: patch.day ?? cur.day, kind, ...pay.value,
    start_month: patch.from_month !== undefined ? toDbMonth(patch.from_month) : cur.start_month,
    end_month: patch.until_month !== undefined ? toDbMonth(patch.until_month) : cur.end_month,
  };
  const bad = Monthly.ruleProblem(next);
  if (bad) return fail(fixMonthWords(bad));
  const changes: Row = {};
  for (const [k, v] of Object.entries(next)) if (v !== (cur as unknown as Row)[k]) changes[k] = v;
  return ok({ changes, merged: { ...current, ...next } });
}

/**
 * ある月（from_month）から中身を変える（アプリの「来月から変える」と同じ src/monthly.ts の switchFromMonthChanges）。
 * 元の行を from_month の前の月で終わらせる変更と、from_month からの新しい行を作る変更の、2つを返す（1回の apply_op で送る）
 */
export function buildFixedCostSwitch(current: Row, fromMonth: string, patch: FixedCostSwitch, cards: CardRef[], options: Monthly.NewRowOptions):
  Result<{ changes: Row[]; ended: Row; created: Row }> {
  const badMonth = checkMonths(['from_month', fromMonth]);
  if (badMonth) return fail(badMonth);
  const cur = asRule(current);
  const from = toDbMonth(fromMonth)!;
  if (cur.start_month && from <= cur.start_month) {
    return fail(`from_month（${fromMonth}）が、この毎月のお金の始まり（${ym(cur.start_month)}）と同じか前です。始まりから中身を変えるなら、switch_fixed_cost ではなく update_fixed_cost を使ってください`);
  }
  if (cur.end_month && cur.end_month < from) {
    return fail(`この毎月のお金は ${ym(cur.end_month)} で終わっているので、${fromMonth} から変えられません。list_fixed_costs（include_ended: true）で確かめてください`);
  }
  const pay = resolvePay(cur.kind as Kind, patch.payment, patch.card, cur, cards);
  if (!pay.ok) return pay;
  const fields: Partial<Monthly.MonthlyRow> = { ...pay.value };
  if (patch.name !== undefined) fields.name = patch.name.trim();
  if (patch.amount !== undefined) fields.amount = patch.amount;
  if (patch.day !== undefined) fields.day = patch.day;
  let changes: Row[];
  try {
    changes = Monthly.switchFromMonthChanges(cur, from, fields, options) as unknown as Row[];
  } catch (e) {
    return fail((e as Error).message);
  }
  const created = (changes[1] as { id: string; row: Row });
  const bad = Monthly.ruleProblem(created.row as unknown as Monthly.MonthlyRow);
  if (bad) return fail(fixMonthWords(bad));
  const endRow = (changes[0] as { row: Row }).row;
  return ok({ changes, ended: { ...current, ...endRow }, created: { ...created.row, id: created.id } });
}

/** 同じ名前で、期間が重なる毎月のお金（入れる前に知らせる）。なければ null */
export function findOverlappingFixedCost(existing: Row[], name: string, fromMonth?: string | null, untilMonth?: string | null): Row | null {
  const want = norm(name);
  const period = { start_month: toDbMonth(fromMonth), end_month: toDbMonth(untilMonth) };
  return existing.find(r => norm(String(r.name)) === want && Monthly.periodsOverlap(asRule(r), period)) ?? null;
}

/** もう終わったもの（「いつまで」が先月以前）か */
export const isEnded = (r: Row, today: string): boolean => Monthly.status(asRule(r), today) === 'ended';

/** 一文で言う（返事の文に使う） */
export function describeFixedCost(fc: Row): string {
  const kind = fc.kind === '入金' || fc.kind === 'income' ? '入金' : '支出';
  const pay = fc.card ? `${fc.card}` : fc.payment ? String(fc.payment) : '';
  const from = fc.from_month ? `${fc.from_month}から` : '', until = fc.until_month ? `${fc.until_month}まで` : '';
  const period = from || until ? `（${from}${until}）` : '（ずっと）';
  return `「${fc.name}」毎月${fc.day}日 ${kind} ¥${Number(fc.amount).toLocaleString('ja-JP')}${pay ? `・${pay}` : ''}${period}`;
}

// src/monthly.ts の文は「2026年12月」の形。MCP では YYYY-MM でやりとりするので、そのまま伝わるように補う
const fixMonthWords = (message: string): string => message.replace('「いつまで」', 'until_month').replace('が「いつから」', 'が from_month');
