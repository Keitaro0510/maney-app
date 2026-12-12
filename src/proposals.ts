// Muse・Claude などからの提案（Issue #238・D46）と、作成元（だれが作ったか）の、画面を使わない部分。tests/proposals.test.mjs。
// 提案の中身は、Muse が書いたメモ（note）ではなく、承認で保存される項目（payload）から言葉にする（メモと中身が違っても、だまされないように）
import type { Rows } from './data.ts';

type Row = Record<string, unknown>;
const DAYS = ['日', '月', '火', '水', '木', '金', '土'];
const str = (v: unknown): string => (typeof v === 'string' ? v : '');
const num = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) ? v : typeof v === 'string' && /^-?\d+$/.test(v) ? Number(v) : null);
const yen = (v: unknown): string => { const n = num(v); return n === null ? '（金額なし）' : `¥${n.toLocaleString()}`; };
const isDate = (s: string): boolean => /^\d{4}-\d{2}-\d{2}$/.test(s);
/** '2026-12-12' → '12/12（土）' */
export function mdw(s: string): string {
  if (!isDate(s)) return s || '（日付なし）';
  const [y, m, d] = s.split('-').map(Number);
  return `${m}/${d}（${DAYS[new Date(y, m - 1, d).getDay()]}）`;
}
const ym = (s: string): string => (isDate(s) ? `${Number(s.slice(0, 4))}年${Number(s.slice(5, 7))}月` : s || '（月なし）');
const hm = (s: string): string => s.slice(0, 5);
const nameOf = (rows: Rows, table: string, id: unknown): string | null => {
  const r = (rows[table] || []).find(x => x.id === id);
  return r ? str(r.name) || str(r.title) || null : null;
};

/** 作成元のラベル（アプリで作ったものは空）。claude は Claude が直接、claude_proposal は Claude の提案を承認したもの */
/** 家計簿の記録の印（D52）。明細と照合したものは「明細と照合済み」、ほかは作成元・最後に変えた人の印 */
export function ledgerMark(row: Row | undefined): string {
  if (!row) return '';
  return str(row.statement_ref) ? '明細と照合済み' : rowVia('ledger_entries', row);
}

export function viaLabel(via: unknown): string {
  return via === 'claude' ? 'Claude が追加' : via === 'muse' ? 'Muse の提案' : via === 'claude_proposal' ? 'Claude の提案' : '';
}

const CONFIRM_TABLES = ['card_bill_actuals', 'salary_actuals'];
/** 提案を承認して入った印（作成元・最後に変えた人）と、その出どころの名前 */
const PROPOSAL_FROM: Record<string, string> = { muse: 'Muse', claude_proposal: 'Claude' };

/** 行の印。最後に変えたのが Claude・提案の承認なら、そちら（引き落とし額・給料は「確定」）。アプリで変え直したら、作成元の印に戻る（D46）。
 *  Claude の提案は「Claude の提案で確定」、Muse の提案は「Muse の提案で確定」と、出どころで分ける */
export function rowVia(table: string, row: Row | undefined): string {
  if (!row) return '';
  const updated = row.updated_via, created = row.created_via;
  const confirm = CONFIRM_TABLES.includes(table);
  if (updated && updated !== created) {
    const from = PROPOSAL_FROM[String(updated)];
    if (from) return confirm ? `${from} の提案で確定` : `${from} の提案で変更`;
    if (updated === 'claude') return 'Claude が変更';
  }
  const from = PROPOSAL_FROM[String(created)];
  if (from && confirm) return `${from} の提案で確定`;
  return viaLabel(created);
}

/** 行の印（table の id の行） */
export function viaOf(rows: Rows, table: string, id: unknown): string {
  if (!id) return '';
  return rowVia(table, (rows[table] || []).find(r => r.id === id));
}

export type ProposalView = { title: string; lines: string[]; from: string; note: string };

/** 提案を、承認の画面に出す言葉にする */
export function describeProposal(p: Row, rows: Rows): ProposalView {
  const v = (p.payload && typeof p.payload === 'object' ? p.payload : {}) as Row;
  const from = str(p.client_name) || (p.source === 'muse' ? 'Muse' : p.source === 'claude' ? 'Claude' : 'つなぎ先');
  const note = str(p.note);
  if (p.kind === 'plan') {
    const start = str(v.start_date), end = str(v.end_date) || start;
    const time = str(v.start_time) ? `${hm(str(v.start_time))}${str(v.end_time) ? `〜${hm(str(v.end_time))}` : '〜'}` : '終日';
    const card = v.card_id ? nameOf(rows, 'cards', v.card_id) : null;
    const budget = num(v.budget) ?? 0;
    return {
      title: '予定を追加', from, note,
      lines: [
        `「${str(v.title)}」`,
        `${mdw(start)}${end !== start ? `〜${mdw(end)}` : ''}　${time}`,
        ...(budget > 0 ? [`予算 ${yen(budget)}・${v.card_id ? `カード（${card ?? '見つからないカード'}）` : '現金・口座'}`] : []),
        ...(str(v.memo) ? [`メモ: ${str(v.memo)}`] : []),
      ],
    };
  }
  if (p.kind === 'task') {
    const plan = v.plan_id ? nameOf(rows, 'plans', v.plan_id) : null;
    const tags = Array.isArray(v.tags) ? v.tags.filter(t => typeof t === 'string') : [];
    return {
      title: 'タスクを追加', from, note,
      lines: [
        `「${str(v.title)}」`,
        str(v.due_date) ? `期限 ${mdw(str(v.due_date))}` : '期限なし',
        ...(plan ? [`予定「${plan}」の準備`] : []),
        ...(tags.length ? [`タグ: ${tags.join('、')}`] : []),
        ...(str(v.memo) ? [`メモ: ${str(v.memo)}`] : []),
      ],
    };
  }
  if (p.kind === 'card_bill_actual') {
    const card = nameOf(rows, 'cards', v.card_id) ?? '見つからないカード';
    const month = str(v.bill_month);
    const now = (rows.card_bill_actuals || []).find(a => a.card_id === v.card_id && str(a.bill_month).slice(0, 7) === month.slice(0, 7));
    return {
      title: '引き落とし額を確定', from, note,
      lines: [
        `${card}・${ym(month)}の引き落とし`,
        sameOrChange(now?.actual_amount, v),
      ],
    };
  }
  if (p.kind === 'salary_actual') {
    const job = nameOf(rows, 'jobs', v.job_id) ?? '見つからないバイト先';
    const month = str(v.pay_month);
    const now = (rows.salary_actuals || []).find(a => a.job_id === v.job_id && str(a.pay_month).slice(0, 7) === month.slice(0, 7));
    return {
      title: '給料の実額を確定', from, note,
      lines: [
        `${job}・${ym(month)}の給料${str(v.paid_on) ? `（${mdw(str(v.paid_on))}に振り込み）` : ''}`,
        sameOrChange(now?.actual_amount, v),
      ],
    };
  }
  if (p.kind === 'ledger_entry' || p.kind === 'ledger_replace') {
    const after = ledgerLine(v, rows);
    const statement = str(v.statement_text) ? [`明細: ${str(v.statement_text)}`] : [];
    if (p.kind === 'ledger_entry') return { title: '家計簿に追加', from, note, lines: [after.main, after.sub, ...statement] };
    const now = (rows.ledger_entries || []).find(l => l.id === v.entry_id);
    const before = now ? `今の記録: 「${str(now.name)}」${nameOf(rows, 'categories', now.category_id) ?? ''} ${yen(now.amount)}` : '置き換える記録が見つかりません（「別に追加」なら入れられます）';
    return { title: '明細で置き換え', from, note, lines: [after.main, after.sub, before, ...statement] };
  }
  return { title: '知らない種類の提案', from, note, lines: ['この提案は、このアプリでは承認できません（却下してください）'] };
}

/** 家計簿の提案の中身（承認で入る記録）: 「名前」¥金額 と、日付・払い方・カテゴリ */
function ledgerLine(v: Row, rows: Rows): { main: string; sub: string } {
  const pay = v.payment_method === 'card' ? (nameOf(rows, 'cards', v.card_id) ?? '見つからないカード')
    : v.payment_method === 'bank' ? (v.kind === 'income' ? '口座振込' : '口座') : '現金';
  const cat = nameOf(rows, 'categories', v.category_id) ?? '見つからないカテゴリ';
  return { main: `「${str(v.name)}」${v.kind === 'income' ? '+' : ''}${yen(v.amount)}`, sub: `${mdw(str(v.date))}・${pay}・${cat}` };
}

/** 実額の提案の2行目。今の実額と同じなら、そう書く（承認すると、確定額で確かめた印だけが付く。D46） */
function sameOrChange(nowAmount: unknown, v: Row): string {
  if (nowAmount === undefined) return `見込み ${yen(v.estimated_amount)} → 実額 ${yen(v.actual_amount)}`;
  if (num(nowAmount) !== null && num(nowAmount) === num(v.actual_amount)) return `今の実額と同じ ${yen(v.actual_amount)}（承認すると、確定額で確かめた印が付きます）`;
  return `今の実額 ${yen(nowAmount)} → ${yen(v.actual_amount)}`;
}

/** 承認の結果（decide_proposal が返す apply_op の結果）を、知らせの文にする。成功なら null */
export function decideProblem(result: unknown): string | null {
  const r = result as { status?: string } | null;
  if (!r) return '保存できませんでした';
  if (r.status === 'applied' || r.status === 'rejected') return null;
  if (r.status === 'already') return 'この提案は、もう承認か却下されています';
  if (r.status === 'missing') return '置き換える記録が見つかりませんでした（消したかもしれません）。「別に追加」なら入れられます';
  if (r.status === 'conflict') return '保存できませんでした（同じものがあるか、ほかで変更されています）。アプリを読み込み直して、もう一度お願いします';
  if (r.status === 'stale_epoch') return 'データの移行があったため保存できませんでした。アプリを開き直してください';
  return `保存できませんでした（${String(r.status)}）`;
}
