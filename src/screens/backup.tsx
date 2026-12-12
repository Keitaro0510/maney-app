// データの書き出し・読み込み（D13・D50・D51）。ファイルの形は src/backup.ts。
// 設定の「書き出しと読み込み」のページから使う。
// - 書き出し: 今の行（サーバーの写しに送信待ちを重ねたもの。画面に出ている内容）を JSON のファイルにする
// - 読み込み: 今のデータを全部、ファイルの中身に置き換える（DB の public.import_backup。直前の状態は写しに残る）。置き換える前に、シートで件数を見せて確かめる
import { useRef, useState } from 'react';
import { state } from '../state.ts';
import { currentRows, flushOutbox, loadRemote, TABLE_LABELS } from '../sync.ts';
import { TABLES } from '../data.ts';
import { getSupa } from '../supa.ts';
import { buildExport, parseImport, compareCounts, type ParsedImport } from '../backup.ts';
import { toast, downloadJson } from '../ui.ts';
import { createStore } from '../store.ts';
import { useStore } from '../react/store.ts';
import { BottomSheet, GlassButton, Group, Ico, Icon } from '../react/parts.tsx';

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

/** 確かめのシートに出している、読み込むファイル（parseImport の結果） */
const importStore = createStore<{ open: boolean; seq: number; fileName: string; pending: ParsedImport | null; running: boolean }>(
  { open: false, seq: 0, fileName: '', pending: null, running: false });
const closeImportSheet = (): void => importStore.set(s => (s.open && !s.running ? { ...s, open: false } : s));

/** 設定の「書き出しと読み込み」 */
export function BackupSection() {
  const [err, setErr] = useState('');
  const fileRef = useRef<HTMLInputElement>(null);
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
  // ファイルを選んだ: 中身を確かめてから、確かめのシートを出す（まだ何も書かない）
  const read = async (input: HTMLInputElement): Promise<void> => {
    const f = input.files && input.files[0];
    if (!f) return;
    let pending: ParsedImport;
    try { pending = parseImport(await f.text(), TABLES); } catch (e) { setErr(`読み込めません: ${errorMessage(e)}`); return; }
    setErr('');
    importStore.set(s => ({ open: true, seq: s.seq + 1, fileName: f.name, pending, running: false }));
  };
  return <>
    <Group inset={58} foot="すべてのデータを JSON のファイルに書き出します。何かあったときに、このファイルを読み込むと、書き出したときの状態に戻せます。">
      <button type="button" className="row" id="backup-export-btn" onClick={exportBackup}><Ico name="dl" color="#30B0C7" /><span className="grow">ファイルに書き出す</span></button>
      <button type="button" className="row" id="backup-import-btn" onClick={pick}><Ico name="up" color="#FF9500" /><span className="grow">ファイルから読み込む</span></button>
    </Group>
    <input ref={fileRef} type="file" id="backup-file" accept=".json,application/json" hidden onChange={e => { void read(e.currentTarget); }} />
    <p className="set-err" id="backup-err" role="alert" hidden={!err}>{err}</p>
  </>;
}

/** ファイルから読み込む前の確かめ（ファイルと今の件数を並べる。置き換えている間は閉じない） */
export function ImportSheet() {
  const s = useStore(importStore);
  return (
    <BottomSheet open={s.open} onClose={closeImportSheet} id="import-sheet" title="ファイルから読み込む" dismissible={!s.running}
      left={<GlassButton icon="x" label="閉じる" id="import-close" disabled={s.running} onClick={closeImportSheet} />}>
      <ImportBody key={s.seq} fileName={s.fileName} pending={s.pending} running={s.running} />
    </BottomSheet>
  );
}

function ImportBody({ fileName, pending, running }: { fileName: string; pending: ParsedImport | null; running: boolean }) {
  const [err, setErr] = useState('');
  const setRunning = (running: boolean): void => importStore.set(s => ({ ...s, running }));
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
    <div className="sh-body">
      <div className="group" id="import-file">
        {pending && <div className="row two"><span className="grow import-name">{fileName}<small>{`${backupTimeLabel(pending.exportedAt)} に書き出したファイル`}</small></span></div>}
      </div>
      <p className="import-warn" id="import-warn"><Icon name="alert" /><span>今のデータは、すべてこのファイルの中身に置き換わります。ファイルを書き出したあとに記録した分は消えます。読み込む直前の状態は、サーバーに写しとして90日残ります。</span></p>
      <h3 className="sec-h">件数（ファイルのほうが少ないものは赤）</h3>
      <div className="group">
        <table className="import-counts" id="import-counts">
          {pending && <>
            <thead><tr><th scope="col"><span className="sr-only">データ</span></th><th scope="col">ファイル</th><th scope="col">今</th></tr></thead>
            <tbody>{list.map(x => <tr key={x.table} className={x.file < x.now ? 'less' : ''}><th scope="row">{TABLE_LABELS[x.table] || x.table}</th><td className="num">{`${x.file}件`}</td><td className="num">{`${x.now}件`}</td></tr>)}</tbody>
          </>}
        </table>
      </div>
      <p className="set-err" id="import-err" role="alert" hidden={!err}>{err}</p>
    </div>
    {/* ボタンは、件数をスクロールしても下に見えているようにする */}
    <div className="s-acts two import-acts">
      <button type="button" className="s-btn s-pill" id="import-cancel" disabled={running} onClick={closeImportSheet}>やめる</button>
      <button type="button" className="s-btn set-danger-fill" id="import-run" disabled={running} onClick={() => { void run(); }}>{running ? '読み込んでいます…' : '置き換える'}</button>
    </div>
  </>;
}
