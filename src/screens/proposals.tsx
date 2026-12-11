// Muse などからの提案を、アプリで承認・却下する（Issue #238・D46）。
// - 承認待ちがあるときだけ、ホームに付箋を出す。押すとシートで1件ずつ見て、承認・却下する
// - 承認は、DB の decide_proposal（アプリのログインだけが呼べる）。保存はアプリと同じ apply_op で、提案を「承認済み」にするのと同じ取引
// - 中身は、提案のメモではなく、保存される項目（payload）から言葉にする（src/proposals.ts）
import { useRef } from 'react';
import { state } from '../state.ts';
import { getSupa } from '../supa.ts';
import { currentRows, loadRemote } from '../sync.ts';
import { toast } from '../ui.ts';
import { describeProposal, decideProblem } from '../proposals.ts';
import { createStore } from '../store.ts';
import { useStore } from '../react/store.ts';
import { useAppState } from '../react/use-app-state.ts';
import { CloseIcon, Sheet, type SheetOpen } from '../react/parts.tsx';

type Proposal = Record<string, unknown> & { id: string };
const pendingStore = createStore<Proposal[]>([]);
const sheetStore = createStore<SheetOpen>({ open: false });
const closeSheet = (): void => sheetStore.set(s => (s.open ? { open: false } : s));
let busy = false;

/** 承認待ちの提案のシートを開く（設定の「Claude の提案」・棒人間のふきだしから。D51） */
export function openProposalSheet(opener?: HTMLElement | null): void { sheetStore.set({ open: true, opener: opener ?? null }); }
/** 承認待ちの数（設定の行の右に出す） */
export function usePendingCount(): number { return useStore(pendingStore).length; }

/** 承認待ちを読み直して、ホームの付箋とシートを描き直す。読めなくても（オフラインなど）止めない */
export async function refreshProposals(): Promise<void> {
  if (!state.currentUser) return;
  try {
    const { data, error } = await getSupa().from('proposals').select('id, source, client_name, kind, payload, note, created_at')
      .eq('status', 'pending').order('created_at').limit(50);
    if (error) return;
    pendingStore.set((data || []) as Proposal[]);
  } catch { return; }
  if (!pendingStore.get().length) closeSheet();
}

async function decide(p: Proposal, approve: boolean): Promise<void> {
  if (busy) return;
  busy = true;
  try {
    const { data, error } = await getSupa().rpc('decide_proposal', { p_id: p.id, p_approve: approve });
    const problem = error ? `保存できませんでした: ${error.message}` : decideProblem(data);
    if (problem) { toast(problem, { ms: 7000 }); return; }
    toast(approve ? `承認しました（${describeProposal(p, currentRows()).title}）` : '却下しました');
    if (approve) await loadRemote(); // 保存された予定・タスク・実額を、この端末にも読み込む
    await refreshProposals();
  } catch {
    toast('通信できませんでした。つながってから、もう一度お願いします', { ms: 7000 });
  } finally {
    busy = false;
  }
}

/** ホームの付箋（承認待ちがあるときだけ） */
export function HomeProposals() {
  useAppState();
  const pending = useStore(pendingStore);
  const ref = useRef<HTMLButtonElement>(null);
  const from = [...new Set(pending.map(p => describeProposal(p, currentRows()).from))].join('・') || 'Muse';
  return (
    <aside className="fusen home-proposals" id="home-proposals" aria-labelledby="home-proposals-title" hidden={!pending.length}>
      <h2 className="fusen-title" id="home-proposals-title">{`${from} からの提案`}</h2>
      <p className="home-proposals-text" id="home-proposals-text">{`承認待ちが ${pending.length} 件あります`}</p>
      <button ref={ref} type="button" className="btn sm home-proposals-open" id="home-proposals-open" aria-haspopup="dialog" onClick={() => sheetStore.set({ open: true, opener: ref.current })}>見て承認する</button>
    </aside>
  );
}

/** 提案の承認（D46）。中身は、提案のメモではなく、保存される項目から作る */
export function ProposalSheet() {
  useAppState();
  const s = useStore(sheetStore);
  const pending = useStore(pendingStore);
  const rows = currentRows();
  return (
    <Sheet open={s.open} opener={s.opener} onClose={closeSheet} className="sheet" id="proposal-sheet" aria-labelledby="proposal-sheet-title">
      <div className="sheet-head">
        <h2 id="proposal-sheet-title">承認待ちの提案</h2>
        <button type="button" className="icon-btn" aria-label="閉じる" id="proposal-sheet-close" onClick={closeSheet}><CloseIcon /></button>
      </div>
      <p className="hint proposal-hint">承認すると、その内容がこのアプリに保存されます。却下すると、何も保存されません。</p>
      <ul className="proposal-list" id="proposal-list">
        {pending.map(p => {
          const v = describeProposal(p, rows);
          return (
            <li key={p.id} className="proposal-item">
              <div className="proposal-kind">{`${v.title}・${v.from} から`}</div>
              {v.lines.map((line, i) => <div key={i} className={i === 0 ? 'proposal-main' : 'proposal-line'}>{line}</div>)}
              {v.note && <div className="proposal-note">{`${v.from} のメモ: ${v.note}`}</div>}
              <div className="proposal-actions">
                <button type="button" className="btn sm" onClick={() => { void decide(p, false); }}>却下</button>
                <button type="button" className="btn primary sm" onClick={() => { void decide(p, true); }}>承認</button>
              </div>
            </li>
          );
        })}
      </ul>
    </Sheet>
  );
}
