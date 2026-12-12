// Muse などからの「提案」（Issue #238・D46）の、DB や MCP に触れない部分。tests/mcp-proposals.test.mjs。
// 提案の中身（payload）は、DB の decide_proposal() が読む項目だけにする。承認すると、アプリと同じ apply_op で保存される。
// 見込み（estimated_amount）は、アプリと同じ数え方（src/money.ts）で添える。アプリの承認の画面で「見込み → 実額」と見比べられるように
import * as Money from '../../../src/money.ts';
import type { Rows } from '../../../src/money.ts';
import { isValidDate, norm, type Result } from './logic.ts';

type Row = Record<string, unknown>;
const ok = <T>(value: T): Result<T> => ({ ok: true, value });
const fail = (error: string): Result<never> => ({ ok: false, error });
const MONTH = /^(\d{4})-(0[1-9]|1[0-2])$/;
const MAX_AMOUNT = 10_000_000;

/** 名前から1つ選ぶ（完全に同じ名前が優先。なければ一部が合うものが1つだけのとき） */
function pick<T extends { name: string }>(items: T[], name: string, label: string): Result<T> {
  const want = norm(name);
  const exact = items.filter(x => norm(x.name) === want);
  if (exact.length === 1) return ok(exact[0]);
  const partial = items.filter(x => want && norm(x.name).includes(want));
  if (partial.length === 1) return ok(partial[0]);
  const all = items.map(x => `「${x.name}」`).join('、') || 'なし';
  return fail(partial.length > 1 ? `「${name}」に合う${label}が複数あります（${partial.map(x => `「${x.name}」`).join('、')}）` : `${label}「${name}」が見つかりません（登録されている${label}: ${all}）`);
}

const checkAmount = (n: number): string | null => (Number.isInteger(n) && n >= 0 && n <= MAX_AMOUNT ? null : `金額は 0〜${MAX_AMOUNT.toLocaleString()} 円の整数にしてください`);

/** カードの引き落とし額の確定の提案。month は引き落としの月（'YYYY-MM'）。見込みは、その月の集計（家計簿・毎月のお金・予定のカード払い） */
export function buildCardBillProposal(rows: Rows, cardName: string, month: string, amount: number): Result<Row> {
  const m = MONTH.exec(month);
  if (!m) return fail(`引き落としの月が正しくありません（${month}）。YYYY-MM の形にしてください`);
  const bad = checkAmount(amount);
  if (bad) return fail(bad);
  const card = pick((rows.cards || []).filter(c => !(c as Row).deleted_at), cardName, 'カード');
  if (!card.ok) return card;
  const y = Number(m[1]), mo = Number(m[2]) - 1;
  const counted = Money.cardCycle(rows, card.value, y, mo);
  const now = Money.cardBill(rows, card.value, y, mo);
  return ok({
    payload: { card_id: card.value.id, bill_month: `${month}-01`, actual_amount: amount, estimated_amount: counted.amount },
    summary: `${card.value.name} の ${month} の引き落とし: ${now.actual ? '今入っている実額' : '見込み'} ¥${now.amount.toLocaleString()} → ¥${amount.toLocaleString()}（${counted.cs}〜${counted.ce} の利用分）`,
  });
}

/** 給料の実額の確定の提案。month は振り込まれる月（'YYYY-MM'）。見込みは、前の月のシフトから */
export function buildSalaryProposal(rows: Rows, jobName: string, month: string, amount: number, paidOn?: string): Result<Row> {
  const m = MONTH.exec(month);
  if (!m) return fail(`給料の月が正しくありません（${month}）。YYYY-MM の形にしてください（振り込まれる月）`);
  const bad = checkAmount(amount);
  if (bad) return fail(bad);
  if (paidOn !== undefined && !isValidDate(paidOn)) return fail(`振り込まれた日が正しくありません（${paidOn}）`);
  const job = pick((rows.jobs || []).filter(j => !j.deleted_at), jobName, 'バイト先');
  if (!job.ok) return job;
  const y = Number(m[1]), mo = Number(m[2]) - 1;
  const work = new Date(y, mo - 1, 1);
  const estimated = Money.monthJobIncome(rows, job.value, work.getFullYear(), work.getMonth());
  const now = Money.salary(rows, job.value, y, mo);
  return ok({
    payload: { job_id: job.value.id, pay_month: `${month}-01`, actual_amount: amount, estimated_amount: estimated, paid_on: paidOn ?? null },
    summary: `${job.value.name} の ${month} の給料: ${now.actual ? '今入っている実額' : '見込み'} ¥${now.amount.toLocaleString()} → ¥${amount.toLocaleString()}`,
  });
}

/** 予定の提案の中身（buildNewPlan で確かめた行から、承認で使う項目だけ） */
export const planPayload = (row: Row): Row => ({
  title: row.title, start_date: row.start_date, end_date: row.end_date, start_time: row.start_time ?? null, end_time: row.end_time ?? null,
  budget: row.budget ?? 0, card_id: row.card_id ?? null, memo: row.memo ?? '',
});

/** タスクの提案の中身（buildNewTask で確かめた行から） */
export const taskPayload = (row: Row): Row => ({
  title: row.title, due_date: row.due_date ?? null, memo: row.memo ?? '', tags: row.tags ?? [], plan_id: row.plan_id ?? null,
});

const STATUS: Record<string, string> = { pending: '承認待ち', approved: '承認済み', rejected: '却下' };
const KIND: Record<string, string> = {
  plan: '予定', task: 'タスク', card_bill_actual: '引き落とし額の確定', salary_actual: '給料の実額の確定',
  ledger_entry: '家計簿の記録の追加', ledger_replace: '家計簿の記録を明細で置き換え',
};

const SOURCE: Record<string, string> = { claude: 'Claude', muse: 'Muse' };

/** 出した提案を、読みやすい形に。from は出どころ（Claude・Muse など） */
export function formatProposal(p: Row): Row {
  const from = (typeof p.client_name === 'string' && p.client_name) || SOURCE[String(p.source)] || 'つなぎ先';
  return { id: p.id, from, kind: KIND[String(p.kind)] ?? p.kind, status: STATUS[String(p.status)] ?? p.status, payload: p.payload, note: p.note, created_at: p.created_at, decided_at: p.decided_at ?? null };
}
