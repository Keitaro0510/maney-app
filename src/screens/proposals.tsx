// Claude・Muse などからの提案を、アプリで承認・却下する（Issue #238・D46・D51）。
// - 承認待ちがあるときは、ホームの棒人間が知らせる（「Claude からの提案が N つ届いてるよ」→「見る」でシート）。設定の「Claude の提案」からも開ける
// - 週1回のふりかえりのシート（weekly-review.tsx）にも、同じカードを並べる
// - 承認は、DB の decide_proposal（アプリのログインだけが呼べる）。保存はアプリと同じ apply_op で、提案を「承認済み」にするのと同じ取引
// - 中身は、提案のメモではなく、保存される項目（payload）から言葉にする（src/proposals.ts）
import { useState } from 'react';
import { state } from '../state.ts';
import { getSupa } from '../supa.ts';
import { currentRows, loadRemote } from '../sync.ts';
import { toast } from '../ui.ts';
import { describeProposal, decideProblem } from '../proposals.ts';
import { createStore } from '../store.ts';
import { useStore } from '../react/store.ts';
import { useAppState } from '../react/use-app-state.ts';
import { BottomSheet, Icon, cssVars, type IconName } from '../react/parts.tsx';

export type Proposal = Record<string, unknown> & { id: string };
const pendingStore = createStore<Proposal[]>([]);
const sheetStore = createStore<{ open: boolean; opener: HTMLElement | null }>({ open: false, opener: null });
const closeSheet = (): void => sheetStore.set(s => (s.open ? { open: false, opener: s.opener } : s));
let busy = false;

/** 承認待ちの提案のシートを開く（設定の「Claude の提案」・棒人間のふきだしから。D51） */
export function openProposalSheet(opener?: HTMLElement | null): void { sheetStore.set({ open: true, opener: opener ?? null }); }
/** 承認待ちの数（設定の行の右に出す） */
export function usePendingCount(): number { return useStore(pendingStore).length; }
/** 承認待ち（棒人間の知らせ・週1回のふりかえりで使う） */
export const proposalsStore = pendingStore;

/** 承認待ちを読み直す。読めなくても（オフラインなど）止めない */
export async function refreshProposals(): Promise<void> {
  if (!state.currentUser) return;
  try {
    const { data, error } = await getSupa().from('proposals').select('id, source, client_name, kind, payload, note, created_at')
      .eq('status', 'pending').order('created_at').limit(50);
    if (error) return;
    pendingStore.set((data || []) as Proposal[]);
  } catch { return; }
}

/** 承認・却下する。mode は「明細で置き換え」の承認のしかた（replace＝置き換える・add＝別に追加。D52）。うまくいけば true */
async function decide(p: Proposal, approve: boolean, mode?: 'replace' | 'add'): Promise<boolean> {
  if (busy) return false;
  busy = true;
  try {
    const { data, error } = await getSupa().rpc('decide_proposal', mode ? { p_id: p.id, p_approve: approve, p_mode: mode } : { p_id: p.id, p_approve: approve });
    const problem = error ? `保存できませんでした: ${error.message}` : decideProblem(data);
    if (problem) { toast(problem, { ms: 7000 }); return false; }
    toast(approve ? `承認しました（${describeProposal(p, currentRows()).title}）` : '却下しました');
    if (approve) await loadRemote(); // 保存された予定・タスク・実額を、この端末にも読み込む
    return true;
  } catch {
    toast('通信できませんでした。つながってから、もう一度お願いします', { ms: 7000 });
    return false;
  } finally {
    busy = false;
  }
}

/** 提案の種類ごとの絵と色（見本の PK） */
type Kind = { label: string; icon: IconName; color: string; ok: string; done: string };
const KIND: Record<string, Kind> = {
  task: { label: 'タスク', icon: 'task', color: '#FF9500', ok: '追加する', done: '追加しました' },
  plan: { label: '予定', icon: 'calplus', color: '#E7729B', ok: '追加する', done: '追加しました' },
  card_bill_actual: { label: 'カードの引き落とし額', icon: 'card', color: '#FF9F0A', ok: '確定する', done: '確定しました' },
  salary_actual: { label: '給料の実績', icon: 'coin', color: '#34C759', ok: '確定する', done: '確定しました' },
  ledger_entry: { label: '家計簿', icon: 'ledger', color: '#0A84FF', ok: '追加する', done: '追加しました' },
  ledger_replace: { label: '家計簿', icon: 'ledger', color: '#5856D6', ok: '置き換える', done: '置き換えました' },
};
const kindOf = (k: unknown): Kind => KIND[String(k)] ?? { label: '提案', icon: 'spark', color: '#8E8E93', ok: '承認する', done: '承認しました' };

/** 提案のカード。承認なら「追加しました」を少し見せてから、却下なら縮めてから、一覧から外す */
export function ProposalCard({ p }: { p: Proposal }) {
  const [st, setSt] = useState<'ok' | 'add' | 'no' | null>(null);
  const v = describeProposal(p, currentRows()), k = kindOf(p.kind);
  const replace = p.kind === 'ledger_replace';
  const act = async (approve: boolean, mode?: 'replace' | 'add'): Promise<void> => {
    if (st) return;
    if (!await decide(p, approve, mode)) return;
    setSt(!approve ? 'no' : mode === 'add' ? 'add' : 'ok');
    const reduced = matchMedia('(prefers-reduced-motion: reduce)').matches;
    setTimeout(() => { void refreshProposals(); }, approve ? 1200 : (reduced ? 0 : 260));
  };
  const [main, ...rest] = v.lines;
  return (
    <div className="group prop proposal-item" data-prop={p.id} data-st={st ?? undefined}>
      <div className="row prop-r">
        <span className="ico" style={cssVars({ '--c': k.color })}><Icon name={k.icon} /></span>
        <span className="grow"><small className="proposal-kind">{`${v.title}・${v.from} から`}</small><b className="proposal-main">{main}</b>{rest.map((l, i) => <small key={i} className="proposal-line">{l}</small>)}</span>
      </div>
      {v.note && <p className="prop-note proposal-note"><b>{`${v.from} のメモ`}</b>{v.note}</p>}
      <div className={'prop-acts' + (replace ? ' three' : '')}>
        <button type="button" className="btn prop-ok" disabled={!!st} onClick={() => { void act(true, replace ? 'replace' : undefined); }}><Icon name="check" />{k.ok}</button>
        {replace && <button type="button" className="btn prop-add" disabled={!!st} onClick={() => { void act(true, 'add'); }}>別に追加</button>}
        <button type="button" className="btn prop-no" disabled={!!st} onClick={() => { void act(false); }}>いらない</button>
      </div>
      <p className="prop-done" aria-live="polite">{st === 'ok' && <><Icon name="check" />{k.done}</>}{st === 'add' && <><Icon name="check" />別の記録として追加しました</>}</p>
    </div>
  );
}

/** 承認待ちの提案を並べる（ふりかえりのシートと、提案のシートで使う） */
export function ProposalList() {
  useAppState();
  const pending = useStore(pendingStore);
  return <div className="prop-list proposal-list" id="proposal-list">{pending.map(p => <ProposalCard key={p.id} p={p} />)}</div>;
}

/** 提案のシート（D46・D51） */
export function ProposalSheet() {
  const s = useStore(sheetStore);
  const n = useStore(pendingStore).length;
  return (
    <BottomSheet open={s.open} onClose={closeSheet} title="Claude の提案" id="proposal-sheet" labelId="proposal-sheet-title">
      <div className="sh-body wk">
        <h3 className="wk-h">承認待ち<span>{n ? `${n}件` : 'ぜんぶ見ました'}</span></h3>
        <ProposalList />
        {!n && <p className="foot">いま、承認待ちの提案はありません。</p>}
        <p className="foot">提案は「追加する」「確定する」を押すまで保存されません。「いらない」を押すと、何も保存されません。</p>
      </div>
    </BottomSheet>
  );
}
