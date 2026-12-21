// 予定のシートに出す、重なりの知らせ（D55）。知らせるだけで、保存は止めない。計算は src/overlap.ts（MCP と同じもの）
// 見た目は見本 docs/design/ios-mock.html の drawOverlap。CSS は src/styles/screens/calendar.css の .ov
import { useRef, type ReactNode } from 'react';
import { rowsOf } from '../sync.ts';
import { calendarStore, copiesOf, asOf, notImported } from '../calendars.ts';
import { overlapNotice, type OverlapPlan } from '../overlap.ts';
import { calendarTone } from '../palette.ts';
import { useStore } from '../react/store.ts';
import { useAppState } from '../react/use-app-state.ts';
import { Icon, cssVars } from '../react/parts.tsx';

const md = (ds: string): string => `${Number(ds.slice(5, 7))}/${Number(ds.slice(8, 10))}`;

/** drafts: これから入れる予定（選んだ日ごとに1件）。excludeId: 直している予定（自分自身は数えない） */
export function PlanOverlap({ drafts, excludeId }: { drafts: OverlapPlan[]; excludeId?: string }) {
  useAppState();
  const { data, stale } = useStore(calendarStore);
  const n = overlapNotice({ plans: rowsOf('plans'), shifts: rowsOf('shifts'), jobs: rowsOf('jobs'), copies: copiesOf(data) }, drafts, excludeId);
  const timed = drafts.some(d => d.start_time);
  const old = timed && stale && !!data?.calendars.length;
  const unread = timed && !data; // 1度も読めていない。黙っていると「重なりなし」に見える
  // まだ会社の予定を入れていない日（D55 の2つ目）。黙っていると「重なりなし」に見える
  const days = [...new Set(drafts.filter(d => d.start_time).flatMap(d => [d.start_date, d.end_date]))].sort();
  const missing = notImported(data, days).map(m => (days.length > 1
    ? `${m.name} の予定は、まだ入っていない日があります（${m.days.slice(0, 4).map(md).join('・')}${m.days.length > 4 ? ` ほか${m.days.length - 4}日` : ''}）`
    : `${m.name} の予定は、${md(m.days[0])} はまだ入っていません`));
  const strong = n.rows.length > 0 || n.allDay.length > 0 || old || unread, on = strong || missing.length > 0;
  const tone = (kind: string, calendar: string | null): string => (kind === 'copy' ? calendarTone(data?.calendars.find(c => c.name === calendar)?.color) : `var(--c-${kind})`);

  const now: ReactNode = on ? (
    <div className={strong ? 'ov' : 'ov quiet'}>
      {n.rows.length > 0 && <>
        <p className="ov-h"><Icon name="alert" />重なっています</p>
        <ul>{n.rows.map((r, i) => <li key={i}><i style={cssVars({ '--c': tone(r.block.kind, r.block.calendar) })} /><span>{r.label}</span><b>{r.date && `${md(r.date)} `}{r.span}</b></li>)}</ul>
        {n.more > 0 && <p className="ov-n">ほか{n.more}件</p>}
      </>}
      {n.allDay.map(a => <p key={a.date ?? ''} className="ov-n">{a.date ? `${md(a.date)} は` : 'この日は'}、終日の予定があります（{a.labels.join('・')}）</p>)}
      {missing.map(m => <p key={m} className="ov-n">{m}</p>)}
      {n.rows.length > 0 && <p className="ov-n">このまま{excludeId ? '保存' : '追加'}もできます。</p>}
      {old && data && <p className="ov-n">会社の予定は {asOf(data.loadedAt)} 時点</p>}
      {unread && <p className="ov-n">会社の予定を、まだ読めていません。重なりは確かめられていません。</p>}
    </div>
  ) : null;
  // 閉じる動きの間は、最後の中身を出したままにする
  const last = useRef<ReactNode>(null);
  if (now) last.current = now;
  return <div className={'ov-w' + (on ? ' on' : '')} id="plan-overlap" aria-live="polite"><div inert={!on}>{now ?? last.current}</div></div>;
}
