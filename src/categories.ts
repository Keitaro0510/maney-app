// カテゴリ（categories の行。D47 の手順6）を読む補助と、保存する変更。互換の st を通さず、行を直接読み書きする。
// 決まりは、今までの互換層（D9。src/compat.ts の stToRows。D47 でなくした）と同じ:
// - 一覧は、使っている（削除していない）カテゴリを並び順に。その種類の行が1つもなければ、最初のカテゴリ（DEF_EXP・DEF_INC）を見せる
// - 一覧から消したカテゴリは、行を消さずに削除済みにする（家計簿の記録が参照しているため）。削除済みと同じ名前で足すと、その行を戻す
// 画面を使わず、今の行（currentRows() の形）を受け取るので、Node でテストできる
import { sortByPosition, type CategoryRow } from './rows.ts';
import { DEF_EXP, DEF_INC } from './default-categories.ts';

export type Kind = 'expense' | 'income';
type Rows = { categories?: CategoryRow[] };
type Change = { table: 'categories'; action: 'insert' | 'update'; id: string; row: Record<string, unknown> };
export interface ChangeOptions { newId: () => string; now: string }

const defaultsOf = (kind: Kind): string[] => [...(kind === 'expense' ? DEF_EXP : DEF_INC)];
const ofKind = (rows: Rows, kind: string): CategoryRow[] => sortByPosition(rows.categories || []).filter(c => c.kind === kind);

/** 一覧に出すカテゴリの名前（使っているものを並び順に。1つもなければ最初のカテゴリ） */
export function categoryNames(rows: Rows, kind: Kind): string[] {
  const names = ofKind(rows, kind).filter(c => !c.deleted_at).map(c => c.name);
  return names.length ? names : defaultsOf(kind);
}

/**
 * 一覧を names にする変更の列（今までの互換層と同じ決まり）。
 * - 使っている行は、そのまま（並びも変えない）
 * - 削除済みと同じ名前は、その行を戻して最後に並べる。どちらもなければ、新しい行を最後に作る
 * - names にない、使っている行は、削除済みにする
 */
export function categoryListChanges(rows: Rows, kind: Kind, names: string[], { newId, now }: ChangeOptions): Change[] {
  const current = ofKind(rows, kind);
  const work = new Map(current.map(c => [c.id, { ...c }]));
  const changed = new Set<string>(), inserted = new Set<string>();
  const nextPosition = (): number => [...work.values()].reduce((max, r) => Math.max(max, r.position), -1) + 1;
  const listed = new Set<string>();
  for (const name of names) {
    const all = [...work.values()].filter(r => r.name === name);
    const active = all.find(r => !r.deleted_at && !listed.has(r.id));
    if (active) { listed.add(active.id); continue; }
    const dead = all.find(r => r.deleted_at);
    if (dead) {
      work.set(dead.id, { ...dead, deleted_at: null, position: nextPosition() });
      changed.add(dead.id); listed.add(dead.id);
      continue;
    }
    const id = newId();
    work.set(id, { id, kind, name, position: nextPosition(), deleted_at: null });
    inserted.add(id); listed.add(id);
  }
  for (const r of work.values()) {
    if (!r.deleted_at && !listed.has(r.id)) { work.set(r.id, { ...r, deleted_at: now }); changed.add(r.id); }
  }
  const content = (r: CategoryRow) => ({ kind: r.kind, name: r.name, position: r.position, deleted_at: r.deleted_at });
  return [...work.values()].flatMap((r): Change[] => inserted.has(r.id)
    ? [{ table: 'categories', action: 'insert', id: r.id, row: content(r) }]
    : changed.has(r.id) ? [{ table: 'categories', action: 'update', id: r.id, row: content(r) }] : []);
}

/**
 * 家計簿の記録に付けるカテゴリの行の id。使っているものを先に、なければ削除済みのものを使う。
 * その種類の行が1つもない（新しいユーザーで、最初のカテゴリを見せているだけ）ときは、見せている一覧の行を作る変更も返す
 * （記録と同じ1回の保存に入れる）。見つからなければ null
 */
export function categoryIdFor(rows: Rows, kind: Kind, name: string, options: ChangeOptions): { id: string; changes: Change[] } | null {
  const all = ofKind(rows, kind).filter(c => c.name === name);
  const found = all.find(c => !c.deleted_at) || all[0];
  if (found) return { id: found.id, changes: [] };
  if (ofKind(rows, kind).length) return null;
  const changes = categoryListChanges(rows, kind, categoryNames(rows, kind), options);
  const made = changes.find(c => c.row.name === name);
  return made ? { id: made.id, changes } : null;
}
