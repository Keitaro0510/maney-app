// Muse などからの提案を、アプリで承認・却下する（Issue #238・D46）。
// - 承認待ちがあるときだけ、ホームに付箋を出す。押すとシートで1件ずつ見て、承認・却下する
// - 承認は、DB の decide_proposal（アプリのログインだけが呼べる）。保存はアプリと同じ apply_op で、提案を「承認済み」にするのと同じ取引
// - 中身は、提案のメモではなく、保存される項目（payload）から言葉にする（src/proposals.ts）
import { state } from '../state.ts';
import { getSupa } from '../supa.ts';
import { currentRows, loadRemote } from '../sync.ts';
import * as ui from '../ui.ts';
import { describeProposal, decideProblem } from '../proposals.ts';

type Proposal = Record<string, unknown> & { id: string };
let pending: Proposal[] = [];
let closeSheet: (() => void) | null = null;
let busy = false;

/** 承認待ちを読み直して、ホームの付箋とシートを描き直す。読めなくても（オフラインなど）止めない */
export async function refreshProposals(): Promise<void> {
  if (!state.currentUser) return;
  try {
    const { data, error } = await getSupa().from('proposals').select('id, source, client_name, kind, payload, note, created_at')
      .eq('status', 'pending').order('created_at').limit(50);
    if (error) return;
    pending = (data || []) as Proposal[];
  } catch { return; }
  render();
}

function render(): void {
  const box = ui.elementById('home-proposals');
  box.hidden = pending.length === 0;
  const from = [...new Set(pending.map(p => describeProposal(p, currentRows()).from))].join('・') || 'Muse';
  ui.elementById('home-proposals-title').textContent = `${from} からの提案`;
  ui.elementById('home-proposals-text').textContent = `承認待ちが ${pending.length} 件あります`;
  renderList();
  if (!pending.length && closeSheet) { closeSheet(); closeSheet = null; }
}

function renderList(): void {
  const rows = currentRows();
  ui.elementById('proposal-list').replaceChildren(...pending.map(p => {
    const v = describeProposal(p, rows);
    const approve = ui.el('button', { type: 'button', className: 'btn primary sm', textContent: '承認' });
    const reject = ui.el('button', { type: 'button', className: 'btn sm', textContent: '却下' });
    approve.addEventListener('click', () => { void decide(p, true); });
    reject.addEventListener('click', () => { void decide(p, false); });
    return ui.el('li', { className: 'proposal-item' }, [
      ui.el('div', { className: 'proposal-kind', textContent: `${v.title}・${v.from} から` }),
      ...v.lines.map((line, i) => ui.el('div', { className: i === 0 ? 'proposal-main' : 'proposal-line', textContent: line })),
      ...(v.note ? [ui.el('div', { className: 'proposal-note', textContent: `${v.from} のメモ: ${v.note}` })] : []),
      ui.el('div', { className: 'proposal-actions' }, [reject, approve]),
    ]);
  }));
}

async function decide(p: Proposal, approve: boolean): Promise<void> {
  if (busy) return;
  busy = true;
  try {
    const { data, error } = await getSupa().rpc('decide_proposal', { p_id: p.id, p_approve: approve });
    const problem = error ? `保存できませんでした: ${error.message}` : decideProblem(data);
    if (problem) { ui.toast(problem, { ms: 7000 }); return; }
    ui.toast(approve ? `承認しました（${describeProposal(p, currentRows()).title}）` : '却下しました');
    if (approve) await loadRemote(); // 保存された予定・タスク・実額を、この端末にも読み込む
    await refreshProposals();
  } catch {
    ui.toast('通信できませんでした。つながってから、もう一度お願いします', { ms: 7000 });
  } finally {
    busy = false;
  }
}

/** ホームの付箋とシートのボタンを登録する（起動時に1回） */
export function bindProposalControls(): void {
  const open = ui.elementById('home-proposals-open');
  open.addEventListener('click', () => {
    renderList();
    closeSheet = ui.openSheet(ui.dialogById('proposal-sheet'), open);
  });
  ui.elementById('proposal-sheet-close').addEventListener('click', () => { if (closeSheet) { closeSheet(); closeSheet = null; } });
}
