// データの書き出し・読み込みの画面（D13・D50）。ファイルの形は src/backup.ts。
// 設定の「データの書き出し・読み込み」から使う。
// - 書き出し: 今の行（サーバーの写しに送信待ちを重ねたもの。画面に出ている内容）を JSON のファイルにする
// - 読み込み: 今のデータを全部、ファイルの中身に置き換える（DB の public.import_backup。直前の状態は写しに残る）
import { useRef, useState } from 'react';
import { state } from '../state.ts';
import { currentRows, flushOutbox, loadRemote, TABLE_LABELS } from '../sync.ts';
import { TABLES } from '../data.ts';
import { getSupa } from '../supa.ts';
import { buildExport, parseImport, compareCounts, type ParsedImport } from '../backup.ts';
import { toast, downloadJson } from '../ui.ts';
import { createStore } from '../store.ts';
import { useStore } from '../react/store.ts';
import { CloseIcon, Sheet } from '../react/parts.tsx';

function errorMessage(e: unknown): string {
  const m = e && typeof e === 'object' ? (e as { message?: unknown }).message : undefined;
  return m ? String(m) : String(e);
}

/** '2026-10-31T12:00:00.000Z' → 「2026年10月31日 21:00」（端末の時刻） */
export function backupTimeLabel(iso: string | null | undefined): string {
  const d = iso ? new Date(iso) : null;
  if (!d || isNaN(d.getTime())) return '日時がわかりません';
  const p = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}年${d.getMonth() + 1}月${d.getDate()}日 ${p(d.getHours())}:${p(d.getMinutes())}`;
}

/** 確かめの画面に出している、読み込むファイル（parseImport の結果） */
const importStore = createStore<{ open: boolean; seq: number; opener: HTMLElement | null; fileName: string; pending: ParsedImport | null }>(
  { open: false, seq: 0, opener: null, fileName: '', pending: null });
const closeImportSheet = (): void => importStore.set(s => (s.open ? { ...s, open: false, pending: null } : s));

/** 設定の「データの書き出し・読み込み」 */
export function BackupSection() {
  const [err, setErr] = useState('');
  const fileRef = useRef<HTMLInputElement>(null);
  const importBtn = useRef<HTMLButtonElement>(null);
  const exportBackup = (): void => {
    let file;
    try { file = buildExport(currentRows(), TABLES, new Date().toISOString()); } catch (e) { setErr(errorMessage(e)); return; }
    setErr('');
    downloadJson('maney-export', JSON.stringify(file, null, 2));
    toast(`書き出しました（家計簿 ${file.tables.ledger_entries.length}件ほか）`);
  };
  const pick = (): void => {
    const input = fileRef.current;
    if (!input) return;
    input.value = ''; // 同じファイルを続けて選んでも、選んだことがわかるように
    input.click();
  };
  // ファイルを選んだ: 中身を確かめてから、確かめの画面を出す（まだ何も書かない）
  const read = async (input: HTMLInputElement): Promise<void> => {
    const f = input.files && input.files[0];
    if (!f) return;
    let pending: ParsedImport;
    try { pending = parseImport(await f.text(), TABLES); } catch (e) { setErr(`読み込めません: ${errorMessage(e)}`); return; }
    setErr('');
    importStore.set(s => ({ open: true, seq: s.seq + 1, opener: importBtn.current, fileName: f.name, pending }));
  };
  return (
    <section className="card set-part"><h2 className="tape-label bleed">データの書き出し・読み込み</h2>
      <p className="backup-note">すべてのデータを JSON のファイルに書き出します。何かあったときに、このファイルを読み込むと、書き出したときの状態に戻せます。</p>
      <div className="backup-actions">
        <button type="button" className="ui-btn" id="backup-export-btn" onClick={exportBackup}>書き出す</button>
        <button ref={importBtn} type="button" className="ui-btn" id="backup-import-btn" onClick={pick}>ファイルから読み込む</button>
      </div>
      <input ref={fileRef} type="file" id="backup-file" accept=".json,application/json" hidden onChange={e => { void read(e.currentTarget); }} />
      <div className="backup-err" id="backup-err" role="alert" hidden={!err}>{err}</div>
    </section>
  );
}

/** ファイルから読み込む前の確かめ */
export function ImportSheet() {
  const s = useStore(importStore);
  return (
    <Sheet open={s.open} opener={s.opener} onClose={closeImportSheet} className="sheet" id="import-sheet" aria-labelledby="import-sheet-title" aria-describedby="import-warn">
      <ImportBody key={s.seq} fileName={s.fileName} pending={s.pending} />
    </Sheet>
  );
}

function ImportBody({ fileName, pending }: { fileName: string; pending: ParsedImport | null }) {
  const [running, setRunning] = useState(false);
  const [err, setErr] = useState('');
  // テーブルごとの件数。ファイルのほうが少ないものは、消える行があるので目立たせる
  const list = pending ? compareCounts(pending.counts, currentRows(), TABLES) : [];
  const run = async (): Promise<void> => {
    if (!pending) return;
    setErr('');
    setRunning(true);
    try {
      // 送れていない変更が残っていると、置き換えたあとには保存できない（移行の番号が上がるため）。先に送っておく
      await flushOutbox();
      if (state.outbox.length) throw new Error(`送れていない変更が${state.outbox.length}件あります。送れてから読み込んでください`);
      const { data, error } = await getSupa().rpc('import_backup', { p_file: pending.file });
      // DB が止めたとき（code がある）は、全部が取り消されている。通信が切れたときは、置き換わったかどうかわからない
      if (error) throw Object.assign(new Error(error.message), { unchanged: !!(error as { code?: string }).code });
      setRunning(false);
      closeImportSheet();
      // 読み込み直す。ほかの読み込みの途中なら、終わるのを待つ（古い内容のまま止まらないように）
      for (let i = 0; (state.loadingRemote || state.sending) && i < 100; i++) await new Promise(r => setTimeout(r, 100));
      await loadRemote();
      toast(`読み込みました。前の状態は、サーバーの写し（#${(data as { snapshot_id: number }).snapshot_id}）に残しています`, { ms: 8000 });
    } catch (e) {
      const unchanged = e && typeof e === 'object' ? (e as { unchanged?: boolean }).unchanged : undefined;
      setErr((unchanged === false
        ? '通信が切れました。置き換わったかどうかは、アプリを開き直して確かめてください。'
        : '読み込めませんでした。今のデータは変わっていません。') + `\n${errorMessage(e)}`);
      setRunning(false);
    }
  };
  return <>
    <div className="sheet-head">
      <h2 id="import-sheet-title">ファイルから読み込む</h2>
      <button type="button" className="icon-btn" id="import-close" aria-label="閉じる" onClick={closeImportSheet}><CloseIcon /></button>
    </div>
    <div className="import-file" id="import-file">
      {pending && <><div>{fileName}</div><div>{`${backupTimeLabel(pending.exportedAt)} に書き出したファイル`}</div></>}
    </div>
    <table className="import-counts" id="import-counts">
      {pending && <>
        <thead><tr><th scope="col"></th><th scope="col">ファイル</th><th scope="col">今</th></tr></thead>
        <tbody>{list.map(x => <tr key={x.table} className={x.file < x.now ? 'less' : ''}><th scope="row">{TABLE_LABELS[x.table] || x.table}</th><td>{`${x.file}件`}</td><td>{`${x.now}件`}</td></tr>)}</tbody>
      </>}
    </table>
    <div className="fusen flat import-warn" id="import-warn">今のデータは、すべてこのファイルの中身に置き換わります。ファイルを書き出したあとに記録した分は消えます。読み込む直前の状態は、サーバーに写しとして90日残ります。</div>
    <div className="backup-err" id="import-err" role="alert" hidden={!err}>{err}</div>
    <div className="import-actions">
      <button type="button" className="ui-btn" id="import-cancel" disabled={running} onClick={closeImportSheet}>やめる</button>
      <button type="button" className="ui-btn danger" id="import-run" disabled={running} onClick={() => { void run(); }}>{running ? '読み込んでいます…' : '置き換える'}</button>
    </div>
  </>;
}
