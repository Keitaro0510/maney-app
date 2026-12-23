// カレンダーの表示のオン・オフ（D55 の3つ目。設計 docs/superpowers/specs/2026-12-23-calendar-views-design.md）。
// 右上の目のボタンから出すシート。見た目は見本 docs/design/calendar-views-mock.html の openVis
// - 予定・シフト・お金・タスクは、端末ごとに覚える（DB は変えない）
// - 会社のカレンダーは、今の「カレンダーに出す」（calendars.visible）を切り替える。通信が要り、失敗したら知らせて戻す
// - 切ったものは、月の表・凡例・一覧・時間の枠から消える。重なりの知らせには入る（見えないまま重ねないように）
import { useState } from 'react';
import { userKey } from '../sync.ts';
import { calendarStore, saveCalendar } from '../calendars.ts';
import { calendarTone } from '../palette.ts';
import { toast } from '../ui.ts';
import { createStore } from '../store.ts';
import { useStore } from '../react/store.ts';
import { BottomSheet, GlassButton, Switch, cssVars } from '../react/parts.tsx';

export type ShowKey = 'plan' | 'shift' | 'money' | 'task';
export type ShowPrefs = Record<ShowKey, boolean>;
const ALL: ShowPrefs = { plan: true, shift: true, money: true, task: true };
const NAME = 'cal-show';

/** 表示の設定が変わるたびに1つ上がる（描き直すため）。値は getShow() で読む */
export const showStore = createStore(0);
let cache: { key: string; prefs: ShowPrefs } | null = null;

const keyNow = (): string | null => { try { return userKey(NAME); } catch { return null; } };
function read(key: string): ShowPrefs {
  try {
    const v = JSON.parse(localStorage.getItem(key) || 'null') as Partial<ShowPrefs> | null;
    return { ...ALL, ...(v && typeof v === 'object' ? v : {}) };
  } catch { return { ...ALL }; }
}

/** 今のユーザーの表示の設定（ログインしていなければ、すべて出す） */
export function getShow(): ShowPrefs {
  const key = keyNow();
  if (!key) return ALL;
  if (cache?.key !== key) cache = { key, prefs: read(key) };
  return cache.prefs;
}

/** 表示の設定を変えて、端末に覚える */
export function setShow(k: ShowKey, on: boolean): void {
  const key = keyNow();
  if (!key) return;
  const prefs = { ...getShow(), [k]: on };
  cache = { key, prefs };
  try { localStorage.setItem(key, JSON.stringify(prefs)); } catch { /* 覚えられなくても、開いている間は効く */ }
  showStore.set(n => n + 1);
}

/** 描き直しを受け取って、今の表示の設定を返す */
export function useShow(): ShowPrefs {
  useStore(showStore);
  return getShow();
}

const sheetStore = createStore({ open: false, seq: 0 });
export function openShowSheet(): void { sheetStore.set(s => ({ open: true, seq: s.seq + 1 })); }
const closeShowSheet = (): void => sheetStore.set(s => (s.open ? { ...s, open: false } : s));

const ROWS: { key: ShowKey; name: string; sub: string; color: string }[] = [
  { key: 'plan', name: '予定', sub: '自分の予定', color: 'var(--c-plan)' },
  { key: 'shift', name: 'シフト', sub: 'バイトの勤務', color: 'var(--c-shift)' },
  { key: 'money', name: 'お金', sub: '入金・引き落とし・締め日', color: 'var(--c-money)' },
  { key: 'task', name: 'タスク', sub: '期限の日', color: 'var(--label-3)' },
];

/** 目のボタンのシート（id="cal-show-sheet"） */
export function ShowSheet() {
  const s = useStore(sheetStore);
  const prefs = useShow();
  const work = useStore(calendarStore).data;
  // 会社のカレンダーは、保存が終わるまで押した側に見せておく（失敗したら戻す）
  const [pending, setPending] = useState<Record<string, boolean>>({});
  const flip = (id: string, visible: boolean): void => {
    setPending(p => ({ ...p, [id]: visible }));
    void saveCalendar({ visible }, id).then(err => {
      setPending(p => { const rest = { ...p }; delete rest[id]; return rest; });
      if (err) toast(err);
    });
  };
  return (
    <BottomSheet open={s.open} onClose={closeShowSheet} title="表示するカレンダー" id="cal-show-sheet"
      right={<GlassButton icon="check" tint label="完了" id="cal-show-done" onClick={closeShowSheet} />}>
      <div className="sh-body">
        <div className="group cal-show-list">
          {ROWS.map(r => (
            <div key={r.key} className="row cal-show-row" data-show={r.key}>
              <i className="cal-show-dot" style={cssVars({ '--c': r.color })} aria-hidden="true" />
              <span className="grow"><span>{r.name}</span><small>{r.sub}</small></span>
              <Switch checked={prefs[r.key]} onChange={v => setShow(r.key, v)} label={`${r.name}を出す`} />
            </div>
          ))}
          {work?.calendars.map(c => (
            <div key={c.id} className="row cal-show-row" data-calendar-id={c.id}>
              <i className="cal-show-dot" style={cssVars({ '--c': calendarTone(c.color) })} aria-hidden="true" />
              <span className="grow"><span>{c.name}</span><small>会社のカレンダー（見るだけ）</small></span>
              <Switch checked={pending[c.id] ?? c.visible} onChange={v => flip(c.id, v)} label={`${c.name}を出す`} />
            </div>
          ))}
        </div>
        <p className="foot">切ったものも、予定を動かす・足すときの重なりの知らせには入ります（見えないまま重ねないように）。</p>
      </div>
    </BottomSheet>
  );
}
