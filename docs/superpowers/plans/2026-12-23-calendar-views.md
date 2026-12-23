# 予定表の日・週の画面 実装計画

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** カレンダーの月の表の下に「一覧｜1日｜3日｜週」を置き、時間の枠で予定・シフト・会社の予定を見て、自分の予定とシフトを長押しで動かせるようにする。

**Architecture:** 位置・列・15分きざみ・動かした結果・知らせの文は、画面も DOM も使わない `src/calendar-layout.ts` に置いて Node で試す。時間の枠は `src/screens/calendar-time.tsx`、表示のオン・オフは `src/screens/calendar-show.tsx`。`src/screens/calendar.tsx` は、切り替え・月の表のたたみ・前へ次への幅を持つ。保存は今の `saveRows`、知らせは今の `toast`（「元に戻す」付き）を使う。DB と MCP は変えない。

**Tech Stack:** TypeScript（strict）、React 19、Vite 8、Node 24 のテスト、Playwright

**Spec:** [docs/superpowers/specs/2026-12-23-calendar-views-design.md](../specs/2026-12-23-calendar-views-design.md)。画面の形は見本 `docs/design/calendar-views-mock.html` の「案B」

## Global Constraints

- 文章・コメント・コミットメッセージは日本語。コミットの最後に `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>` を付ける
- ブランチは `feat/calendar-views`。`main` で作業しない。DB・マイグレーション・MCP（`supabase/`）は変えない
- リポジトリは公開。勤め先の名前・本番のデータ・実在の会議名を、コード・文書・テスト・コミット・PR に書かない。「仕事A」「仕事B」と書く。push の前に、勤め先の名前などが入っていないかを検索する（検索の言葉はリポジトリに書かない）
- 新しいライブラリを入れない。`src/calendar-layout.ts` は `src/plans.ts`・`src/overlap.ts`・`src/dates.ts` のほかを import しない（Node で試すため）
- 15分きざみは「動かした量」に掛ける。始まりは 0:00 より前、終わりは 23:59 より後にしない。長さは15分より短くしない
- 長押しは 0.38秒。長押しの前に 8px より動いたら持ち上げない。持ち上げている間は `transform` を直接書き、離すまで state を変えない。動く物に `@keyframes` を使わない（emil:gestures）
- 押せる所は 44px 以上。hover は `@media (hover: hover) and (pointer: fine)` の中だけ。`prefers-reduced-motion` では拡大・影・払ったあとの動きをやめる
- 会社の写しと相手のカレンダーは動かさない。重なりは、隠したカレンダーも数える
- 時刻は DB に `toDbTime`（'HH:MM:00'）で送る
- 写真の基準: 手元で `*-win32.png` を撮る。`*-linux.png` は、まず win32 の写真を仮に置き、CI の成果物 `screens-results` の写真で差し替える（前例 6b7a154）
- `sw.js` の `CACHE_NAME` は手で変えない

## Review Focus

1. 15分きざみでない予定（10:10〜11:10）や、終わりの時刻がない予定を動かす → 動かした量だけ変わる（10:25〜11:25）。終わりは空のまま（Task 1・6）
2. 週が月・年をまたぐ（2026-12-27〜2027-01-02）→ 日付の列・題・前へ次へ・相手の読み込みが欠けない（Task 1・4・7）
3. 長押しの前に縦に送る・横に払う → 時刻は変わらない（Task 6）
4. 隠したカレンダーの会議と重なる所へ動かす → 知らせに出る（Task 2・6）
5. 持ち上げている間や「元に戻す」の前に、その行が別の端末で消える → 何もしないで、壊れない（Task 6）

## ファイル

| ファイル | 役割 |
|---|---|
| `src/calendar-layout.ts`（新）・`tests/calendar-layout.test.mjs`（新） | 日付の並び・前へ次への幅・列の割り当て・15分きざみ・動かした結果・四角の組み立て・知らせの文 |
| `src/overlap.ts`・`tests/overlap.test.mjs` | `shiftOverlaps` |
| `src/screens/calendar-show.tsx`（新） | 表示のオン・オフ（端末ごと）と、目のボタンのシート |
| `src/screens/calendar.tsx` | 切り替え・月の表のたたみ・前へ次へ・表示の設定の反映・お金の行の取り出し |
| `src/screens/calendar-time.tsx`（新） | 時間の枠・四角・押す・長押し・ドラッグ・払う |
| `src/screens/plans.tsx`・`src/screens/shift.tsx` | `openPlanModal` に時刻、`openShiftEdit` を export |
| `src/styles/screens/calendar.css`（長くなれば `calendar-time.css` を足し、`calendar.css` と同じ所で読み込む） | 見た目 |
| `tests/screens/calendar-views.spec.mjs`（新）・`calendar.spec.mjs`・`work-calendar.spec.mjs` | 画面の試験。月の表の写しは、目のボタンと切り替えが増えるので作り直す |

---

### Task 1: 計算の部品

**Files:** Create `src/calendar-layout.ts`・`tests/calendar-layout.test.mjs`

**Interfaces — Produces:**
```ts
export type CalView = 'list' | '1' | '3' | '7';
export const HOUR_PX: Record<Exclude<CalView, 'list'>, number>;           // { '1': 52, '3': 52, '7': 46 }
export const LAST_MIN = 1439;                                              // 23:59
export function addDay(ds: string, n: number): string;                    // 'YYYY-MM-DD'。UTC で数える
export function viewDays(sel: string, view: CalView): string[];           // list・1 → [sel]、3 → sel から3日、7 → sel の週（日〜土）
export function stepOf(view: CalView): number | 'month';                  // list → 'month'、1・3・7 → 日数
export function rangeTitle(days: string[], today: string): string;        // '11月12日（木）・今日'・'11月8日〜14日'・'11月29日〜12月5日'・'12月27日〜2027年1月2日'
export function packColumns<T extends { from: number; to: number }>(items: readonly T[]): { item: T; col: number; cols: number }[];
export function moveSpan(o: { from: number; to: number }, delta: number): { from: number; to: number };   // delta を15分きざみに丸め、長さを保って 0〜LAST_MIN に収める
export function resizeEnd(o: { from: number; to: number }, delta: number): { from: number; to: number };  // 終わりだけ。from+15〜LAST_MIN
export function slotSpan(min: number): { from: number; to: number };     // 押した所の30分きざみ・1時間。from は 23:00 まで、to は LAST_MIN まで

export interface GridPlan { id: string; title: string; start_date: string; end_date: string; start_time: string | null; end_time: string | null; color: string; done: boolean }
export interface GridShift { id: string; date: string; jobId: string | null; title: string; start_time: string; end_time: string; color: string }
export interface GridCopy { key: string; date: string; start_time: string | null; end_time: string | null; title: string | null; calendar: string; color: string }
export type BlockKind = 'plan' | 'shift' | 'band' | 'copy';
export interface GridBlock { key: string; kind: BlockKind; id: string | null; date: string; from: number; to: number; endKnown: boolean;
  title: string; color: string; movable: boolean; done: boolean; calendar: string | null }
export interface GridDay { blocks: { item: GridBlock; col: number; cols: number }[]; bands: GridBlock[]; allDayPlans: GridPlan[]; allDayCopies: GridCopy[] }
export function gridDay(input: { plans: GridPlan[]; shifts: GridShift[]; copies: GridCopy[]; linkedJobIds: readonly string[]; readOnly: boolean }, ds: string): GridDay;
export function chipLimit(view: CalView): number;                         // 7 → 3、ほか → 4
export function dropMessage(m: { date: string; from: number; to: number; resized: boolean; overlaps: string[]; missing: string[] }): string;
```

`gridDay` の決まり（設計書「四角の出し方」）: 1日の時刻ありの予定は `movable`（終わりがない・始まりと同じなら 60 分で `endKnown: false`、終わりが始まりより前なら 24時までで `movable: false`）。何日もある予定は初日が始まり〜1440、最終日が 0〜終わり（`movable: false`）、中日と時刻なしは `allDayPlans`。`linkedJobIds` のバイト先のシフトは `bands`（`readOnly` のときは帯にせず `shift`）。時刻のない写しは `allDayCopies`。`readOnly` ならすべて `movable: false`。`blocks` は `packColumns` 済みで、始まりの早い順。

- [ ] **Step 1: 落ちる試験を書く**
  - `viewDays('2026-11-12','7')` が `2026-11-08`〜`2026-11-14`。`viewDays('2026-12-31','7')` が `2026-12-27`〜`2027-01-02`。`viewDays('2026-11-30','3')` が `11-30・12-01・12-02`
  - `rangeTitle` の4つの例（上の Interfaces のとおり。今日 `2026-11-12`）
  - `packColumns`: 重ならない2つ → どちらも `cols: 1`。10〜11・10:30〜11:30 → `col 0/1`・`cols 2`。10〜11・10:30〜12・11〜12:30 の連鎖 → `cols 2`（3つ目は col 0 に戻る）。端が接するだけ（10〜11・11〜12）は `cols 1`
  - `moveSpan({from:610,to:670}, 7)` → `{610,670}`（7分までは 0 に丸まる）。`delta 8` と `delta 15` → `{625,685}`。`moveSpan({from:1380,to:1439}, 60)` → `{1380,1439}`。`moveSpan({from:30,to:90}, -60)` → `{0,60}`
  - `resizeEnd({from:600,to:660}, -60)` → `{600,615}`。`resizeEnd({from:600,to:1430}, 30)` → `{600,1439}`
  - `slotSpan(611)` → `{600,660}`。`slotSpan(1420)` → `{1380,1439}`
  - `gridDay`: 上の決まりを1つずつ。重なる自分の予定と写しが横に並ぶ。帯は `blocks` に入らない。`readOnly` で帯にしない
  - `dropMessage({date:'2026-11-12',from:810,to:900,resized:false,overlaps:[],missing:[]})` → `11/12(木) 13:30〜15:00 に動かしました`。`resized: true` → `…にしました`。重なり3つ → `…。仕事A の定例・「映画」ほか1件と重なっています`。`missing:['仕事B']` → 最後に `。仕事B は、この日がまだ入っていません`
- [ ] **Step 2: 落ちるのを見る** — `node --test tests/calendar-layout.test.mjs` → `Cannot find module` で落ちる
- [ ] **Step 3: 作る** — 時刻の分は `hm2min`、文の時刻は `hmOf`（`src/overlap.ts`）の先頭の 0 を外したもの（`9:30`）
- [ ] **Step 4: 通るのを見る** — `node --test tests/calendar-layout.test.mjs && npm run typecheck` → すべて成功
- [ ] **Step 5: コミット** — 設計書・計画・見本・D55 の追記もいっしょに入れる。`feat: 時間の枠の計算の部品（D55 の3つ目）`

---

### Task 2: シフトの重なり

**Files:** Modify `src/overlap.ts`・`tests/overlap.test.mjs`

**Interfaces — Produces:** `export function shiftOverlaps(src: OverlapSource, shift: OverlapShift & { id?: string }, excludeShiftId?: string): Block[]` — その日の埋まり（`dayBlocks`）のうち、動かしたシフトと重なるもの（早い順）。`excludeShiftId` のシフトは数えない。比べるのは `overlaps`（結び付けた会議は数えない・端が接するだけなら重ならない）。

- [ ] **Step 1: 落ちる試験を書く** — 既存の `SRC` を使う。カフェのシフト 11:30〜14:30 は、仕事A の定例（11〜12）・仕事B（14〜15）・仕事A のシフト（10〜19）と重なる。仕事A のシフト自身を 10〜19 で比べると、仕事A の定例は数えず（結び付け）、仕事B は数える。19〜20 は何とも重ならない（端が接するだけ）。`excludeShiftId` に渡した元のシフトは数えない
- [ ] **Step 2: 落ちるのを見る** — `node --test tests/overlap.test.mjs` → `shiftOverlaps is not a function`
- [ ] **Step 3: 作る**
- [ ] **Step 4: 通るのを見る** — `npm test && npm run typecheck` → すべて成功
- [ ] **Step 5: コミット** — `feat: 動かしたシフトの重なりを数える（D55 の3つ目）`

---

### Task 3: 表示のオン・オフ

**Files:** Create `src/screens/calendar-show.tsx`。Modify `src/screens/calendar.tsx`（月の表の点・凡例・一覧）、`src/app.tsx`（シートを置く）、`tests/screens/calendar-views.spec.mjs`（新）

**Interfaces — Produces:**
```ts
export type ShowKey = 'plan' | 'shift' | 'money' | 'task';
export const showStore: Store<Record<ShowKey, boolean>>;      // 端末ごと（userKey('cal-show')）。はじめはすべて true
export function setShow(key: ShowKey, on: boolean): void;
export function openShowSheet(opener?: HTMLElement | null): void;
export function ShowSheet(): JSX.Element;                     // id="cal-show-sheet"。行は role="switch"、data-show="plan" か data-calendar-id
```
- 会社のカレンダーの行は `saveCalendar({ visible }, id)`。失敗したら `toast` で知らせ、スイッチを元に戻す
- シートの下に「切ったものも、予定を動かす・足すときの重なりの知らせには入ります」
- 予定・シフト・タスクを切ると、月の表の点（タスクは件数の印）・凡例・一覧の行から消える。お金を切ると、お金の点と一覧のお金の行（給料・締め日・引き落とし・毎月のお金・ATM）が消える。家計簿の記録は残す

- [ ] **Step 1: 落ちる画面の試験を書く**（`calendar-views.spec.mjs`。会社のカレンダーの種は `work-calendar.spec.mjs` の `SEED` と同じ形で、このファイルに持つ）
  - 目のボタン `#cal-show` → シートに予定・シフト・お金・タスク・仕事A・仕事B の6行
  - 予定を切る → 11/12 の点から予定が消え、一覧に「飲み会」が出ない。読み込み直しても切れたまま。入れると戻る
  - 仕事A を切る → 凡例と一覧から仕事A が消える。設定の会社のカレンダーでも「出さない」になっている
  - 相手のカレンダーを見ているときは `#cal-show` がない
- [ ] **Step 2: 落ちるのを見る** — `npm run test:screens -- calendar-views` → `#cal-show` が見つからず落ちる
- [ ] **Step 3: 作る** — 見た目は見本の `openVis`（スイッチは iOS の形）
- [ ] **Step 4: 通るのを見る** — `npm run test:screens -- calendar-views && npm run typecheck` → 成功
- [ ] **Step 5: コミット** — `feat: カレンダーの表示のオン・オフ（D55 の3つ目）`

---

### Task 4: 切り替え・月の表のたたみ・前へ次へ

**Files:** Modify `src/screens/calendar.tsx`・`src/styles/screens/calendar.css`・`tests/screens/calendar-views.spec.mjs`

**Interfaces — Consumes:** Task 1 の `CalView`・`viewDays`・`stepOf`・`addDay`。**Produces:** `CalState` に `view: CalView`（端末ごとに覚える。`userKey('cal-view')`、はじめは `'list'`）と `fold: number`（0 たたむ〜1 広げる）。`#cal-view`（`Seg`。一覧・1日・3日・週）、つまみ `#cal-fold`（`<button>`。aria-label は「月の表をたたむ」「月の表を広げる」）。

- 表示を変えたら `fold` を既定（list は 1、ほかは 0）にし、`--ease` 0.45秒で動かす。つまみは指に 1:1（`.cal-fold` の高さと、表の `translateY` を直接書く）。離したら、速さ（0.35px/ms より速ければその向き）か半分を超えたかで決める。押すだけなら切り替える
- たたんだ表は、選んだ日の行だけを見せる（月の外の日は空きのまま）。たたんだ表を横に払うと7日、広げた表は今までどおり1か月
- 前へ次への `#cal-prev`・`#cal-next` は `stepOf(view)` だけ動く。aria-label は「前の月・前の日・前の3日・前の週」（次も同じ）。1日・3日・週で選んだ日が月をまたいだら、`y`・`m` を選んだ日の月にする
- 予定・シフト・支出のボタン `#cal-add-row` と一覧 `#day-detail` は、一覧のときだけ出す。時間の枠のときは `#cal-grid`（Task 5 で中身を作る。ここでは空の `section`）

- [ ] **Step 1: 落ちる画面の試験を書く**
  - はじめは一覧で、今までと同じ（`#cal-add-row` と `#day-detail` がある）
  - 1日 → 表がたたまれ、11/12 の行だけ見える。`#cal-add-row` がない。読み込み直しても1日のまま
  - つまみを押す → 広がる。一覧に戻すと広がったまま、1日に戻すとたたまれる
  - 週で `#cal-next` → 11/15〜11/21。`2026-11-29` を選んで週の `#cal-next` → 題が「12月」。1日の `#cal-next` は1日、一覧は1か月
  - たたんだ表を左へ払う → 選んだ日が7日進む
- [ ] **Step 2: 落ちるのを見る** — `npm run test:screens -- calendar-views` → `#cal-view` が見つからず落ちる
- [ ] **Step 3: 作る**
- [ ] **Step 4: 通るのを見る** — `npm run test:screens -- calendar-views calendar work-calendar && npm run typecheck`。`cal-month.html` などの写しの違いが、目のボタンと切り替えが増えた分だけなのを見て、`--update-snapshots` で作り直す
- [ ] **Step 5: コミット** — `feat: カレンダーの表示の切り替えと、月の表のたたみ（D55 の3つ目）`

---

### Task 5: 時間の枠（見る・押す）

**Files:** Create `src/screens/calendar-time.tsx`。Modify `src/screens/calendar.tsx`（`moneyOnDay` を取り出す）、`src/screens/plans.tsx`、`src/screens/shift.tsx`、`src/styles/screens/calendar.css`、`tests/screens/calendar-views.spec.mjs`

**Interfaces — Consumes:** Task 1 の `gridDay`・`viewDays`・`rangeTitle`・`HOUR_PX`・`chipLimit`・`slotSpan`、Task 3 の `showStore`、`notImported`・`copiesOf`・`calendarStore`。**Produces:**
```ts
export function TimeGrid(p: { view: Exclude<CalView, 'list'>; sel: string; partner: SharedCalendar | null; onPick: (ds: string) => void; onList: (ds: string) => void }): JSX.Element;   // id="cal-grid"
export function openPlanModal(ds?: string, time?: { start: string; end: string }): void;   // plans.tsx。time があれば時刻を入れて開く
export function openShiftEdit(id: string): void;                                          // shift.tsx（export するだけ）
export interface MoneyItem { title: string; sub: string; amount: number | null; income: boolean; chip: boolean }
function moneyOnDay(ds: string): MoneyItem[];   // calendar.tsx。今の buildDay のお金の部分を取り出したもの。一覧も、これで描く。chip は給料の入金・カードの引き落とし・毎月のお金
```
- 終わりの時刻がない予定は下の端をぼかし、済みの予定は薄くする
- 四角は `<button data-block="plan|shift|copy" data-id>`、帯の札は `<button data-band>`、終日の段の札は `data-chip`。aria-label は「予定・映画・11月12日 18:30〜20:00。長押しで動かせます」のように、何か・名前・日時・動かせるか
- 押す: 予定 → `openPlanEdit`、シフトと帯の札 → `openShiftEdit`、写しと相手 → 見るだけのシート `#cal-peek`（名前・時刻・カレンダー・「直すのは会社のカレンダーのほう」）、終日の段の予定 → `openPlanEdit`、タスク → `openTaskSheet`、お金と「ほか N」→ `onList(ds)`
- 空いた所: 1回目で `.cal-slot`（「＋ 新しい予定」）、2回目で `openPlanModal(ds, slotSpan の時刻)`。ほかを押すと消える
- 見出しの「＋」`#cal-grid-add` → 予定・シフト・支出の3つのボタンのシート `#cal-add-sheet`
- 0〜24時、はじめは 7:30 が上。表示ごとの送った位置は、開いている間だけ覚える。今の時刻の線は 1 分ごと（`getNow`）
- 会社の写しは `visible` のカレンダーだけ。貼っていない日の知らせは `notImported`（見えている日・画面に出しているカレンダー）

- [ ] **Step 1: 落ちる画面の試験を書く**（今日は 11/12。種: 11/12 に「飲み会」19:00〜21:30、11/14 にカフェ 9〜13時、仕事A の定例 11/14 10〜11時、仕事B 11/14 12〜13時。仕事A をカフェに結び付けない種と、結び付ける種の2つ）
  - 1日: 「飲み会」の四角が 19 時の位置。終日の段に「家賃の振込」のタスク
  - 11/14 の1日: 定例（薄い色）・仕事B「予定あり」・カフェの四角が横に並ぶ。結び付けた種では、カフェが帯になり、定例は押しのけられない
  - 「飲み会」を押す → 予定を直すシート。カフェを押す → シフトを直すシート。定例を押す → `#cal-peek`
  - 空いた所（15時）を2回押す → 予定のシートが 11/12・15:00〜16:00 で開く
  - `#cal-grid-add` → 3つのボタン。「シフト」→ 11/12 でシフトのシート
  - 週: 7列・日付の列・`11月8日〜14日`。11/16〜11/19 を含む週で「仕事B は … まだ入っていません」（貼った期間を種で持つ）
  - 写真: `cal-day.png`・`cal-week.png`
- [ ] **Step 2: 落ちるのを見る** — `npm run test:screens -- calendar-views` → `#cal-grid` の中身がなく落ちる
- [ ] **Step 3: 作る** — 見た目は見本の `grid`・`colItems`・`evHtml`。色は `planColor(p.color).dot`・`jobColorById(id, jobs).dot`・`calendarTone(c.color)` を `GridPlan.color` などに入れて渡す
- [ ] **Step 4: 通るのを見る** — `npm run test:screens -- calendar-views calendar work-calendar && npm test && npm run typecheck` → 成功
- [ ] **Step 5: コミット** — `feat: カレンダーの時間の枠（D55 の3つ目）`

---

### Task 6: 長押しで動かす・長さを変える・払う

**Files:** Modify `src/screens/calendar-time.tsx`・`src/styles/screens/calendar.css`・`tests/screens/calendar-views.spec.mjs`

**Interfaces — Consumes:** Task 1 の `moveSpan`・`resizeEnd`・`dropMessage`、Task 2 の `shiftOverlaps`、`planOverlaps`・`labelOf`、`updatePlan`・`shiftContent`・`toDbTime`・`saveRows`・`toast`。

- 指の状態は ref に持つ（`press` → `drag` か `scroll` か `swipe`）。持ち上げたら、元の四角を薄くし、同じ形の影の四角を `transform` で動かす。縦は `moveSpan`／`resizeEnd`、横（3日・週）は指のある列
- 持ち上げている間は、時間の枠の `touch-action: none` と、`document` の `touchmove`（`passive: false`）の `preventDefault`。上下の端 44px で枠を自動で送る
- 離したら、元と同じなら何もしない。違えば保存し、`dropMessage` で知らせる（重なりは、予定なら `planOverlaps`、シフトなら `shiftOverlaps` を `labelOf` にして2つまで。`missing` は `notImported`）。「元に戻す」は、その行がまだあるときだけ前の値で保存する
- 選んだ四角（`.sel`）は長押しなしで動かせ、下に丸 `.cal-hdl`（44×22px 以上）を出す。ほかを押すか日を変えると外れる
- 写しを長押し →「会社の予定は、ここでは動かせません（見るだけ）」。相手 →「相手の予定は見るだけです」。何日もある予定 →「何日もある予定は、直すシートで変えてください」
- 横に払うと `stepOf(view)` だけ動く（指に合わせて動き、離したら幅の22%か 0.5px/ms で決める。足りなければ戻る）
- 持ち上げている間に行が消えたら（`rowsOf` にない）、持ち上げをやめる

- [ ] **Step 1: 落ちる画面の試験を書く**（マウスで: 押す → 450ms 待つ → 少しずつ動かす → 離す）
  - 1日: 「飲み会」を 1 時間ぶん下へ → 知らせ「11/12(木) 20:00〜22:30 に動かしました」。一覧でも 20:00。読み込み直しても 20:00。「元に戻す」で 19:00 に戻る
  - 長押しせずに縦へ送る → 時刻は変わらない（Review Focus 3）
  - 選んだ「飲み会」の丸を 30 分ぶん下へ → `…19:00〜22:00 にしました`
  - 週: カフェ（11/14）を右へ1列 → 11/15 に動き、シフトの一覧も 11/15
  - 仕事A を目のボタンで隠してから、予定を定例の時刻へ動かす → 知らせに「仕事A の定例」（Review Focus 4）
  - 定例を長押し → 見るだけの知らせ。定例は動かない
  - 10:10〜11:10 の予定（種で足す）を 15 分ぶん下へ → 10:25〜11:25（Review Focus 1）
  - 時間の枠を左へ払う → 次の日
  - 写真: `cal-drag.png`（持ち上げている途中）
- [ ] **Step 2: 落ちるのを見る** — `npm run test:screens -- calendar-views` → 知らせが出ず落ちる
- [ ] **Step 3: 作る** — 見本の `down`・`move`・`up`・`startDrag`・`update`・`commit`・`swipeEnd` を React の ref と pointer の出来事で書く
- [ ] **Step 4: 通るのを見る** — `npm run test:screens -- calendar-views && npm test && npm run typecheck` → 成功
- [ ] **Step 5: コミット** — `feat: 予定とシフトを長押しで動かす（D55 の3つ目）`

---

### Task 7: 相手のカレンダー・仕上げ・文書

**Files:** Modify `src/screens/calendar.tsx`（相手を読む範囲）、`tests/screens/calendar-views.spec.mjs`、`docs/ROADMAP.md`、`docs/DECISIONS.md`（D55 の「作り（3つ目）」）、`.claude/skills/maney-design/SKILL.md`（部品の表に「時間の枠」）、写真の基準

- 相手を読む範囲を「見ている月の1日〜末日」と「`viewDays` の日」を合わせた範囲にする（`loadPartner` の `from`・`to` と `key`）
- [ ] **Step 1: 落ちる画面の試験を書く** — 相手のカレンダー（`calendar.spec.mjs` の共有の種と同じ形）を週で見る: 相手の予定が出る。押すと `#cal-peek`、長押しで「相手の予定は見るだけです」。11/29 の週で 12/1 の相手の予定も出る（Review Focus 2）
- [ ] **Step 2: 落ちるのを見る** — 12/1 の予定が出ず落ちる
- [ ] **Step 3: 作る** — 範囲を広げる。文書を書く（D55 に作りの要点、ROADMAP の 277 行目「3. 日・週・月の画面」にチェック、スキルに時間の枠の決まり）
- [ ] **Step 4: 全部を通す** — `npm test`・`npm run typecheck`・`MANEY_TARGET=prod bash scripts/build-pages.sh <スクラッチ>/_site`・画面の全部（g0〜g4 に分けて同時に流す）。新しい写真の `*-linux.png` は win32 の写真を仮に置く
- [ ] **Step 5: コミット** — `feat: 相手のカレンダーも時間の枠で見る・文書（D55 の3つ目）`

---

## 最後に

- 別の AI がブランチ全体を1回点検する（`superpowers:executing-plans` の Final Review）。直したものは、落ちる試験を先に書く
- PR を作る。CI の成果物の Linux の写真で、仮の写真を差し替える。CI が通ったらマージする（Claude がしてよい）
- 公開のあと、本番のページで新しい版が届いたことを確かめる。iPhone での手ざわりは、ユーザーに確かめてもらう
