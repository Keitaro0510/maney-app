// 銀行・カードの明細の照合（D52）の、DB や MCP に触れない部分。tests/mcp-statement.test.mjs。
// Claude が Moneytree などで読んだ明細の行を受け取り、家計簿の記録と照合して、提案の中身を決める。
// - 合う記録: 同じ日・同じ向き（支出・収入）・同じ払い方（カードの明細は同じカード、口座の明細は「口座」）で、
//   金額が同じか、差が1割以内。額がぴったりのものを先に、1対1で合わせる
// - 合う記録があれば「明細で置き換え」（ledger_replace）、なければ「記録の追加」（ledger_entry）
//   置き換えでは、カテゴリは今の記録のもの（本人が選んだもの）を残す。名前・金額は明細のもの（2026-12-12 にユーザーが決めた）
// - 照合済みの行（記録に statement_ref がある）・一度提案した行（却下を含む）は、もう提案しない（known）
// - 承認待ちのショートカットの提案（statement_ref のない ledger_entry）と合う行は、承認されるまで待つ（waiting）
import { norm, type Result } from './logic.ts';

type Row = Record<string, unknown>;
const ok = <T>(value: T): Result<T> => ({ ok: true, value });
const fail = (error: string): Result<never> => ({ ok: false, error });

/** 明細の1行（Claude が渡す） */
export type StatementLine = {
  /** 明細の口座の印（例: 'rakuten_card/楽天カード(Visa)'）。同じ明細の行を見分けるのに使うので、毎回同じものを渡す */
  source: string;
  date: string;
  /** 円（支出も正の数） */
  amount: number;
  direction: 'expense' | 'income';
  /** 明細の文（そのまま） */
  description: string;
  /** 読みやすくした名前 */
  name: string;
  /** maney のカテゴリの名前 */
  category: string;
  /** カードの明細なら maney のカードの名前。口座の明細なら省く */
  card?: string;
};

export type StatementPlan = {
  line: StatementLine;
  ref: string;
  action: 'new' | 'replace' | 'known' | 'waiting' | 'error';
  error?: string;
  /** 置き換える記録（replace）・待っているショートカットの提案（waiting） */
  match?: { id: string; name: string; amount: number; category_id: string | null };
  /** 提案の種類と中身（new・replace） */
  kind?: 'ledger_entry' | 'ledger_replace';
  payload?: Row;
};

const yen = (n: number): string => `¥${n.toLocaleString()}`;
const str = (v: unknown): string => (typeof v === 'string' ? v : '');

/** 明細の行の印（口座・日付・金額・向き・説明）。同じ中身の行が同じ日に2つあれば、2つ目から「#2」を付ける */
export function statementRef(line: Pick<StatementLine, 'source' | 'date' | 'amount' | 'direction' | 'description'>, occurrence = 1): string {
  const desc = line.description.replace(/\s+/g, ' ').trim().slice(0, 120);
  return `${line.source.trim().slice(0, 100)}|${line.date}|${line.amount}|${line.direction}|${desc}${occurrence > 1 ? `#${occurrence}` : ''}`;
}

/** 名前から1つ選ぶ（完全に同じ名前が優先。なければ一部が合うものが1つだけのとき） */
function pickByName(items: Row[], name: string, label: string): Result<Row> {
  const want = norm(name);
  const exact = items.filter(x => norm(str(x.name)) === want);
  if (exact.length === 1) return ok(exact[0]);
  const partial = items.filter(x => want && norm(str(x.name)).includes(want));
  if (partial.length === 1) return ok(partial[0]);
  const all = items.map(x => `「${str(x.name)}」`).join('、') || 'なし';
  return fail(partial.length > 1 ? `「${name}」に合う${label}が複数あります（${partial.map(x => `「${str(x.name)}」`).join('、')}）`
    : `${label}「${name}」が見つかりません（登録されている${label}: ${all}）`);
}

/** 差が1割以内か（明細の額を基準に） */
const near = (statement: number, entry: number): boolean => Math.abs(statement - entry) <= Math.floor(statement / 10);

type Candidate = { id: string; name: string; amount: number; date: string; kind: string; payment_method: string; card_id: string | null; category_id: string | null; waiting: boolean };

/**
 * 明細の行を照合する。
 * ctx.entries: その期間の家計簿の記録（id・date・kind・amount・name・category_id・payment_method・card_id・statement_ref）
 * ctx.proposals: 家計簿の提案（kind が ledger_entry・ledger_replace。status・payload）
 */
export function planStatement(lines: StatementLine[], ctx: { entries: Row[]; proposals: Row[]; cards: Row[]; categories: Row[] }): StatementPlan[] {
  const cards = ctx.cards.filter(c => !c.deleted_at);
  const known = new Set<string>([
    ...ctx.entries.map(e => str(e.statement_ref)).filter(Boolean),
    ...ctx.proposals.map(p => str((p.payload as Row | null)?.statement_ref)).filter(Boolean),
  ]);
  // もう明細と照合した記録・承認待ちの置き換えの提案が指している記録は、ほかの行と合わせない
  const claimed = new Set<string>([
    ...ctx.entries.filter(e => str(e.statement_ref)).map(e => String(e.id)),
    ...ctx.proposals.filter(p => p.kind === 'ledger_replace' && p.status === 'pending').map(p => str((p.payload as Row).entry_id)),
  ]);
  const pool: Candidate[] = [
    ...ctx.entries.filter(e => !claimed.has(String(e.id))).map(e => ({
      id: String(e.id), name: str(e.name), amount: Number(e.amount), date: str(e.date), kind: str(e.kind),
      payment_method: str(e.payment_method), card_id: (e.card_id as string | null) ?? null,
      category_id: (e.category_id as string | null) ?? null, waiting: false,
    })),
    // 承認待ちのショートカットの提案（明細の行の印がないもの）
    ...ctx.proposals.filter(p => p.kind === 'ledger_entry' && p.status === 'pending' && !str((p.payload as Row).statement_ref)).map(p => {
      const v = p.payload as Row;
      return {
        id: String(p.id), name: str(v.name), amount: Number(v.amount), date: str(v.date), kind: str(v.kind),
        payment_method: str(v.payment_method), card_id: (v.card_id as string | null) ?? null,
        category_id: (v.category_id as string | null) ?? null, waiting: true,
      };
    }),
  ];

  // 1. 行ごとに、カード・カテゴリ・印を決める
  const seen = new Map<string, number>();
  const plans: (StatementPlan & { fields?: Row })[] = lines.map(line => {
    const base = statementRef(line);
    const n = (seen.get(base) ?? 0) + 1;
    seen.set(base, n);
    const ref = statementRef(line, n);
    if (known.has(ref)) return { line, ref, action: 'known' as const };
    let cardId: string | null = null;
    if (line.card) {
      if (line.direction === 'income') return { line, ref, action: 'error' as const, error: 'カードの返金・取り消しは提案しません（もとの記録を手で直してください）' };
      const card = pickByName(cards, line.card, 'カード');
      if (!card.ok) return { line, ref, action: 'error' as const, error: card.error };
      cardId = String(card.value.id);
    }
    const cat = pickByName(ctx.categories.filter(c => !c.deleted_at && c.kind === line.direction), line.category, line.direction === 'expense' ? '支出のカテゴリ' : '収入のカテゴリ');
    if (!cat.ok) return { line, ref, action: 'error' as const, error: cat.error };
    const fields: Row = {
      date: line.date, kind: line.direction, amount: line.amount, name: line.name.trim(), category_id: cat.value.id,
      payment_method: cardId ? 'card' : 'bank', card_id: cardId,
    };
    return { line, ref, action: 'new' as const, fields };
  });

  // 2. 合う記録を探す。額がぴったりのものを先に（全部の行で）、そのあと差が1割以内で、いちばん近いもの
  const used = new Set<string>();
  const sameKey = (c: Candidate, f: Row): boolean =>
    c.date === f.date && c.kind === f.kind && c.payment_method === f.payment_method && (c.card_id ?? null) === (f.card_id ?? null);
  for (const exact of [true, false]) {
    for (const p of plans) {
      if (p.action !== 'new' || p.match || !p.fields) continue;
      const amount = p.line.amount;
      const hits = pool.filter(c => !used.has(c.id) && sameKey(c, p.fields!) && (exact ? c.amount === amount : near(amount, c.amount)))
        .sort((a, b) => Math.abs(a.amount - amount) - Math.abs(b.amount - amount));
      const hit = hits[0];
      if (!hit) continue;
      used.add(hit.id);
      p.match = { id: hit.id, name: hit.name, amount: hit.amount, category_id: hit.category_id };
      p.action = hit.waiting ? 'waiting' : 'replace';
    }
  }

  // 3. 提案の中身
  return plans.map(({ fields, ...p }) => {
    if (!fields || (p.action !== 'new' && p.action !== 'replace')) return p;
    const payload: Row = { statement_ref: p.ref, statement_text: p.line.description.trim().slice(0, 200), ...fields, memo: '' };
    if (p.action === 'replace') {
      // カテゴリは今の記録のものを残す（記録にカテゴリがないときだけ、明細のカテゴリ）
      const category_id = p.match!.category_id ?? payload.category_id;
      return { ...p, kind: 'ledger_replace' as const, payload: { entry_id: p.match!.id, ...payload, category_id } };
    }
    return { ...p, kind: 'ledger_entry' as const, payload };
  });
}

/** 照合の結果を、Claude に返す形に */
export function describeStatementPlan(p: StatementPlan): Row {
  const what = `${p.line.date} ${p.line.name} ${yen(p.line.amount)}`;
  const action = {
    new: '記録の追加を提案',
    replace: `「${p.match?.name}」${p.match ? yen(p.match.amount) : ''} を明細で置き換える提案（カテゴリは今の記録のまま）`,
    known: 'もう照合済みか、提案済み（何もしない）',
    waiting: `承認待ちのショートカットの提案「${p.match?.name}」と合う（承認されてから照合する）`,
    error: `提案できない: ${p.error}`,
  }[p.action];
  return { line: what, description: p.line.description, result: action };
}
