// 互換層（テーブル分割 #11 の移行のためだけ。docs/DECISIONS.md の D9）
//
//   DB のテーブル（正規化・ID が中心）
//     ↓ この層で変換
//   互換の st（今の画面と計算のためだけ。今の user_data の JSON と同じ形）
//     ↓
//   今の画面・計算
//
// - 新しい機能はここに積まない。Phase 4 などで画面と計算が DB のモデルを直接読むようにしたら、この層は消す
// - 変換は DB の逆の変換（private.export_to_user_data）と同じ。テスト（tests/compat.test.mjs）で一致を確かめている
// - 2026-12（D47）: 設定とカテゴリの一覧だけが残っている。ほかのテーブルは、画面が行を直接読み書きする
import type { Row, Rows } from './data.ts';
import type { CategoryRow, DbRows } from './rows.ts';

// ---------- 互換の st の形 ----------
export type St = {
  acctBase: number; baseDate: string; budget: number; otherIncome: number; shiftCloseDay: number; shiftPayDay: number; fuyouLimit: string;
  catExp: string[]; catInc: string[];
};

// position, id の順（DB の読み込みと同じ）
const byPosition = (a: { position: number; id: string }, b: { position: number; id: string }): number =>
  (a.position - b.position) || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);
const sorted = <T extends { position: number; id: string }>(list: T[] | undefined): T[] => [...(list || [])].sort(byPosition);

// テーブルの行（{settings: [...], categories: [...], ...}）から、互換の st を組み立てる。
// 設定の行がなければ null を返す（まだ移行していない）。
export function rowsToSt(rows: DbRows): St | null {
  const settings = (rows.settings || [])[0];
  if (!settings) return null;

  const categories = sorted(rows.categories);

  return {
    acctBase: settings.acct_base,
    baseDate: settings.base_date,
    budget: settings.budget,
    otherIncome: settings.other_income,
    shiftCloseDay: settings.shift_close_day,
    shiftPayDay: settings.shift_pay_day,
    fuyouLimit: settings.fuyou_limit,

    // カテゴリの一覧には削除済みを含めない（記録には名前だけが残る）
    catExp: categories.filter(c => c.kind === 'expense' && !c.deleted_at).map(c => c.name),
    catInc: categories.filter(c => c.kind === 'income' && !c.deleted_at).map(c => c.name),

    // 設定とカテゴリのほかは st に入れない。画面が行を直接読み書きする（固定費は D14、家計簿・予定・ATM の引き出し・
    // バイト先・シフト・給与の実績・カード・カードの実績は D47 の手順1〜5）
  };
}

// 互換の st から、行の情報（_id など）を除いた、今の JSON の形を返す（照らし合わせに使う）
export function stripMeta(st: unknown): unknown {
  return JSON.parse(JSON.stringify(st, (k, v) => (k.startsWith('_') ? undefined : v)));
}

// ============================================================
// 逆向き: 画面で変えた互換の st → テーブルの行
// ============================================================

// 数値にする。数値にできなければエラー（DB に変な値を送らない）。
// parseInt(String(value), 10) は parseInt(value, 10) と同じ（parseInt は中で文字に直す）
function toInt(value: unknown, label: string): number {
  const n = typeof value === 'number' ? value : parseInt(String(value), 10);
  if (!Number.isFinite(n)) throw new Error(`${label} が数値ではありません: ${value}`);
  return n;
}

const nextPosition = (list: { position?: unknown }[] | undefined): number =>
  (list || []).reduce((max, r) => Math.max(max, r.position as number), -1) + 1;

/** 組み立て中の行（中身はテーブルによって違う） */
type Built = Row & { position?: number; name?: unknown; kind?: unknown; deleted_at?: unknown };

// 互換の st を、テーブルの行に戻す。base は今の行（サーバーの写しに送信待ちを重ねたもの）。
// - 設定は1行。カテゴリは名前の並びから、行を足す・削除済みにする（消さない）。削除済みと同じ名前で足したら、その行を戻す
// - 行の並び（position）は今の行のまま。新しい行は最後に付ける
// options: { newId: () => uuid, now: ISO の日時 }
export function stToRows(st: St, base: DbRows, options: { newId: () => string; now: string }): Rows {
  const { newId, now } = options;
  const out: Rows = {};
  const newRow = (position: number): { id: string; position: number; created_at: string } => ({ id: newId(), position, created_at: now });

  // ---------- 設定 ----------
  const settings = (base.settings || [])[0] || { id: newId(), created_at: now };
  out.settings = [{
    ...settings,
    acct_base: toInt(st.acctBase, '口座残高'),
    base_date: st.baseDate,
    budget: toInt(st.budget, '予算'),
    other_income: toInt(st.otherIncome, 'その他の収入'),
    shift_close_day: toInt(st.shiftCloseDay, 'シフトの締め日'),
    shift_pay_day: toInt(st.shiftPayDay, 'シフトの給料日'),
    fuyou_limit: String(st.fuyouLimit),
  }];

  // ---------- カテゴリ（catExp・catInc の名前の並び） ----------
  const categories = new Map<string, Built>((base.categories || []).map((r: CategoryRow) => [r.id, { ...r }]));
  const nextCategoryPosition = (kind: string): number => nextPosition([...categories.values()].filter(r => r.kind === kind));
  for (const [kind, names] of [['expense', st.catExp || []], ['income', st.catInc || []]] as const) {
    const listed = new Set<string>();
    for (const name of names) {
      const all = [...categories.values()].filter(r => r.kind === kind && r.name === name);
      const active = all.find(r => !r.deleted_at && !listed.has(r.id));
      if (active) { listed.add(active.id); continue; }
      const dead = all.find(r => r.deleted_at);
      if (dead) {
        categories.set(dead.id, { ...dead, deleted_at: null, position: nextCategoryPosition(kind) });
        listed.add(dead.id);
        continue;
      }
      const row = { ...newRow(nextCategoryPosition(kind)), kind, name, deleted_at: null };
      categories.set(row.id, row);
      listed.add(row.id);
    }
    // 一覧から消したカテゴリは、削除済みにする
    for (const row of categories.values()) {
      if (row.kind === kind && !row.deleted_at && !listed.has(row.id)) categories.set(row.id, { ...row, deleted_at: now });
    }
  }
  out.categories = [...categories.values()];

  return out;
}
