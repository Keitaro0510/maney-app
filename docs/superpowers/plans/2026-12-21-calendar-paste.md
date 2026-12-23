# 仕事Bの予定の貼り付け 実装計画

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 会社の予定を行でまとめて貼り、会社の PC（番号で開くページ）と iPhone のどちらからでも、期間ごと入れ替えられるようにする。

**Architecture:** 読み取りは DOM も通信も使わない `src/paste-parse.ts` に置き、アプリと会社の PC のページが同じものを使う。PC のページ（`paste.html`）はアプリとは別の入り口で、ログインせず、1回だけ使える番号で DB の2つの関数だけを呼ぶ。どの日まで入っているかを `calendars.covered` に持ち、アプリと MCP が「まだ入っていない日」を知らせる。

**Tech Stack:** PostgreSQL 17（Supabase、pgTAP）、TypeScript、React 19、Vite 8、Deno の Edge Function、Node 24 のテスト、Playwright

**Spec:** [docs/superpowers/specs/2026-12-21-calendar-paste-design.md](../specs/2026-12-21-calendar-paste-design.md)。画面の形は見本 `docs/design/ios-mock.html`（`pasteBody`・`workPage`）と `docs/design/paste-mock.html`

## Global Constraints

- 文章・コメント・コミットメッセージは日本語。コミットの最後に `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>` を付ける
- `main` で作業しない（ブランチ `feat/calendar-paste`）。本番の DB と MCP を変える前に、毎回ユーザーに確かめる
- リポジトリは公開。勤め先の名前・本番のデータ・実在の会議名を、コード・文書・テスト・コミット・PR に書かない。「仕事A」「仕事B」と書く
- `store_level` が `busy` のカレンダーでは、名前を端末から送らない（DB のトリガーは最後の備え）
- `paste.html` は、localStorage・sessionStorage・IndexedDB・cookie・Service Worker・supabase-js・アプリの起動とログインを使わない
- `anon` に、表の権限を1つも与えない。`anon` が呼べる新しい関数は `open_paste_code` と `paste_calendar_events` の2つだけ
- `get_day_schedule` の形と中身は変えない。全部入っている日は、`get_free_time`・`check_overlap` の答えも1文字も変えない
- 番号は8文字・10分・1回・1人に1つ。貼れるのは62日分・1000件まで。名前は40文字まで
- 本番に出したマイグレーション（`20261221120000_calendars.sql`）は書きかえない。関数は新しいマイグレーションで `create or replace` する
- 新しいライブラリを入れない。`src/paste-parse.ts` は `src/rows.ts` の型のほかを import しない

## Review Focus

1. 表計算や Outlook からの写し（タブ・`U+00A0`・CRLF）→ 半角の空白・改行と同じに読める（Task 1）
2. 1週間まるごと「なし」→ 前の予定が消え、その週は「入っている」になる（Task 1・2）
3. 「入れ替える」を続けて2回押す・2台で同じ番号を使う → 1回だけ入る。あとの方には番号の誤りが出る（Task 2・6）
4. 入れ替わったのに、答えが PC に届かない → 「入ったかどうか分かりません」と出し、iPhone には結果が出る（Task 6）
5. 前の版が端末に残した写し（`covered` がない）で開く → 壊れずに「まだ入っていません」（Task 4）

## ファイル

| ファイル | 役割 |
|---|---|
| `src/paste-parse.ts`（新）・`tests/paste-parse.test.mjs`（新） | 行の読み取り、期間、お願い文 |
| `supabase/migrations/20261221180000_calendar_paste.sql`（新）・`supabase/tests/database/26_calendar_paste.test.sql`（新） | 番号、ログインなしの入り口、`covered`・`missing` |
| `supabase/functions/mcp/schedule-logic.ts`・`index.ts` | 「まだ入っていません」と終日の予定を添える |
| `src/calendars.ts`・`src/rows.ts` | 入れ替え・番号・入っている期間 |
| `src/react/paste-view.tsx`（新）・`src/styles/screens/paste.css`（新） | 読めない行と、日ごとの一覧（アプリとページで共通） |
| `src/screens/calendar-paste.tsx`（新） | アプリの「予定を貼る」のシート |
| `src/screens/calendar-settings.tsx`・`plan-overlap.tsx`・`calendar.tsx` | 一覧の行、知らせ、その日を開く |
| `paste.html`（新）・`src/paste-main.tsx`（新）・`src/paste-client.ts`（新）・`src/styles/paste-page.css`（新） | 会社の PC のページ |
| `vite.config.mjs`・`scripts/build-pages.sh` | 2つ目の入り口、CSP、混ざりものの検査 |

---

### Task 1: 行の読み取り

**Files:** Create `src/paste-parse.ts`・`tests/paste-parse.test.mjs`

**Interfaces — Produces:**
```ts
export interface PasteRow { line: number; date: string; kind: 'none' | 'allday' | 'timed'; start: string | null; end: string | null; title: string | null }
export interface BadLine { line: number; raw: string; why: string }          // line は 0 から
export interface PasteState { empty: boolean; rows: PasteRow[]; bad: BadLine[]; from: string; to: string;
  events: PasteRow[]; outside: PasteRow[]; days: string[]; missing: string[]; problem: string | null }
export interface EventInput { date: string; start_time: string | null; end_time: string | null; title: string | null }
export function pasteState(text: string, today: string, from?: string, to?: string): PasteState
export function toEvents(p: PasteState, level: CalendarLevel): EventInput[]   // busy なら title はすべて null
export function requestText(today: string, names: boolean): string
export function dropLine(text: string, line: number): string
export function lineRange(text: string, line: number): [number, number]       // 欄の中で選ぶ範囲
export function dayLabel(ds: string): string                                  // '12/22(火)'
export function missingText(p: PasteState): string                            // 「行のない日: …この日の予定はなくなります。」なければ空
```

- [ ] **Step 1: 落ちる試験を書く** — 今日は `2026-12-21`（月）。1件ずつ `pasteState(行, 今日)` で確かめる

| 行 | 結果 |
|---|---|
| `12/22 10:00-11:00 定例` | `2026-12-22` `10:00` `11:00` `定例` |
| `- １２／２２（火）　１３時〜１４時半　面談` | `13:00` `14:30` `面談` |
| `12月22日火曜 9:30から24:00` | `09:30` `24:00` 名前なし |
| `12/22\t10:00\u00a0–\u00a011:00\t定例` と、行末の `\r\n` | `10:00` `11:00` `定例` |
| `1/5 10:00-11:00`／今日が `2027-01-03` のときの `12/28 …` | `2027-01-05`／`2026-12-28` |
| `2026-12-23 終日 研修`・`12/24 なし`・`12/24 予定なし` | 終日・なし・なし |
| `2/30 10:00-11:00`・`来週の予定です` | `日付が読めません` |
| `12/22 午後3時〜4時`・`12/22 10:00-11:00 PM`・`12/22 10:00 定例`・`12/22`・`12/22 25:00-26:00`・`12/22 10:70-11:00` | `時刻が読めません` |
| `12/22(月) 10:00-11:00` | `曜日が合いません（12/22 は火曜）` |
| `12/22 23:00-1:00`・`12/22 10:00-10:00` | `終わりが始まりより後になっていません。日をまたぐ予定は、2行に分けてください` |
| 名前が41文字（絵文字を含む） | 40文字で切れる（`[...名前]` で数える） |

ほかに: 空の行と ```` ``` ```` は飛ばす。同じ日の予定と「なし」は、「なし」の行が `同じ日に予定があります`。期間は最初と最後の行の日で、`from`・`to` を渡せば変わり、外の行は `outside` に入る。`missing` は期間の中の行のない日。`2028/2/29` は読め、`2027/2/29` は読めない。「なし」だけの7行は `events` が空で `problem` は `null`。

`problem` の文（上から順に1つだけ）: `読めない行が2件あります。直すか、外してください`・`読める行がありません`・`終わりの日を、始まりの日より後にしてください`・`一度に入れ替えられるのは62日分までです`・`一度に入れられるのは1000件までです`。何も貼っていなければ `empty: true`・`problem: null`。

`toEvents(p, 'busy')` は名前がすべて `null`。`requestText('2026-12-21', false)` は設計書の「お願い文」と1文字も違わない。

- [ ] **Step 2: 落ちるのを見る** — `node --test tests/paste-parse.test.mjs` → `Cannot find module` で落ちる
- [ ] **Step 3: 作る** — 1行を `normalize('NFKC')` してから、日付 → 曜日 → 残り、の順に頭から当てる。残りは `なし`・`終日`・`時刻 つなぎ 時刻` のどれかに**全体が**合うときだけ読む。時刻のあとが `am`・`pm`・`午前`・`午後` で始まれば読まない。動く見本は `docs/design/paste-mock.html` の `pasteRead`
- [ ] **Step 4: 通るのを見る** — `node --test tests/paste-parse.test.mjs && npm run typecheck` → すべて成功
- [ ] **Step 5: コミット** — `feat: 貼った予定の行を読み取る（D55 の2つ目）`

---

### Task 2: 番号と、ログインなしの入り口（DB）

**Files:** Create `supabase/migrations/20261221180000_calendar_paste.sql`・`supabase/tests/database/26_calendar_paste.test.sql`。Modify `docs/db/SCHEMA.md`・`docs/db/RESTORE.md`

**Interfaces — Produces:**
- `public.calendars.covered datemultirange not null default '{}'`（PostgREST では `{[2026-12-21,2026-12-28)}` の文字で届く。終わりは含まない）
- `private.paste_codes (user_id primary key, calendar_id, code_hash bytea unique, expires_at, used_at, result jsonb)`。`(user_id, calendar_id)` は `calendars` への外部キー（`on delete cascade`）。RLS を有効にし、ポリシーは作らない。`guard_client_write` を付ける
- `create_paste_code(p_calendar_id uuid) returns jsonb` → `{"code":"7KQ4M2XP","seconds_left":600}`（`authenticated`）
- `get_paste_code_status() returns jsonb` → `{"state":"waiting","calendar_id":…,"seconds_left":n}`・`{"state":"used","calendar_id":…,"from":…,"to":…,"deleted":n,"inserted":n}`・`{"state":"expired"}`・`{"state":"none"}`（`authenticated`）
- `open_paste_code(p_code text) returns jsonb` → `{"calendar":"仕事B","store_level":"busy","seconds_left":n}`（`anon` だけ）
- `paste_calendar_events(p_code text, p_from date, p_to date, p_events jsonb) returns jsonb` → `{"deleted":n,"inserted":n}`（`anon` だけ）
- 番号が使えないときの誤り: SQLSTATE `MP001`「番号が違うか、時間が切れています」（違う・切れた・使った、を区別しない）。期間や一覧の誤りは `22023`
- `calendar_events_for_ai` の答えに `"missing": [{"calendar":"仕事B","date":"2026-12-28"}]` が増える（`covered` が空のカレンダーは入れない）

- [ ] **Step 1: 落ちる試験を書く**（`25_calendars` と同じ書き方。利用者 a・b、Claude、Muse、`anon`）
  - 番号: 8文字で `^[0-9A-HJKMNP-TV-Z]{8}$`。表に番号そのものがない。2回出すと前の番号は `MP001`
  - `create_paste_code` が断る相手: b のカレンダーの id を渡した a・Claude・Muse・`anon`
  - `open_paste_code`: 小文字・`-`・空白入り、`O`→`0`・`I` と `L`→`1` でも通る。違う・切れた（`expires_at` を過去にする）・使った番号は、どれも同じ `MP001` と同じ文
  - `paste_calendar_events`: 入れ替わり、件数が返る。2回目は `MP001` で中身は変わらない。`busy` に名前つきで送っても `title` は `null`
  - 期間の外が混ざる・63日分・始まりが32日前・終わりが367日後（日本時間の今日から）は `22023`。**そのあとも番号は使え、写しは元のまま**
  - 空の一覧で入れ替えると前の写しが消え、`covered` にその期間が足される
  - カレンダーを消すと、番号は `MP001`
  - `anon` は `calendars`・`calendar_events` を読めず、`replace_calendar_events`・`create_paste_code`・`get_paste_code_status` を呼べない（`42501`）。`authenticated` は `open_paste_code`・`paste_calendar_events` を呼べない
  - `covered`: `12/21〜27` と `1/4〜10` を入れると `{[2026-12-21,2026-12-28),[2027-01-04,2027-01-11)}`。`missing` は、間の日だけ・1度も入れていないカレンダーは出ない
  - 片づけ: 90日より前の期間が `covered` から外れる
- [ ] **Step 2: 落ちるのを見る** — `npx supabase test db supabase/tests/database/26_calendar_paste.test.sql` → `covered` か関数がないと落ちる
- [ ] **Step 3: 作る**
  - 番号は `extensions.gen_random_bytes(8)` の各バイトの下5ビットで、`0123456789ABCDEFGHJKMNPQRSTVWXYZ` から選ぶ。比べるのは、整えた番号の `sha256(convert_to(…, 'UTF8'))`
  - `paste_calendar_events` は、`update … set used_at = now() where code_hash = … and used_at is null and expires_at > now() returning …` で番号を使い切り、同じ取引で `public.replace_calendar_events` を呼び、`result` を書く
  - 4つの関数は `security definer`・`set search_path = ''`。`revoke all … from public, anon, authenticated` してから、要る相手にだけ `grant` する
  - `replace_calendar_events`（`covered` を足す）・`calendar_events_for_ai`（`missing`）・`private.purge_calendar_events`（`covered` を縮める）は、今の中身のまま `create or replace` する
- [ ] **Step 4: 手元に当てて、全部通るのを見る** — `npx supabase migration up --local && npx supabase test db` → 25本すべて成功（`25_calendars` で `calendar_events_for_ai` の答えを丸ごと比べる所には `missing` を足す）
- [ ] **Step 5: 番号の試験が守りになっているかを確かめる** — `used_at is null` を外す・`anon` に表の `select` を与える、の2つで試験が落ちるのを見て、元に戻す
- [ ] **Step 6: 文書とコミット** — `SCHEMA.md` に列・表・関数、`RESTORE.md` に「番号は写しに入れない。入っている期間は `calendars` と同じ」。`feat: 番号だけで予定を貼れる入り口と、入っている期間を DB に足す（D55 の2つ目）`

---

### Task 3: MCP が「まだ入っていません」と言う

**Files:** Modify `supabase/functions/mcp/schedule-logic.ts`・`supabase/functions/mcp/index.ts`・`tests/mcp-schedule.test.mjs`・`tests/mcp-money-view.test.mjs`・`scripts/check-mcp-tools.mjs`・`docs/MCP.md`

**Interfaces:**
- Consumes: Task 2 の `missing`。前の DB では無いので `?? []` で受ける
- Produces:
```ts
export function freeTimeView(src, ds, opts: { dayStart?; dayEnd?; linkedJobIds: string[]; notImported?: string[] }): Row
export function overlapView(src, ds, start, end?, notImported?: string[]): Row   // どちらも、空でないときだけ not_imported を足す
export function notImportedNote(names: readonly string[]): string                // '仕事B の予定は、この日はまだ入っていません。'。空なら ''
export function allDayNote(labels: readonly string[]): string                    // '（この日は終日の予定があります: 出張（仕事A））'。空なら ''
```

- [ ] **Step 1: 落ちる試験を書く** — `notImported` が無い・空なら、`JSON.stringify` した答えが今と同じ。`['仕事B']` なら `not_imported: ['仕事B']` が最後に付く。2つなら `仕事A・仕事B の予定は、…`。`allDayNote` の文
- [ ] **Step 2: 落ちるのを見る** — `node --test tests/mcp-schedule.test.mjs`
- [ ] **Step 3: 作る** — `get_free_time`・`check_overlap` は答えの文の後ろに `notImportedNote`。`add_plan`・`update_plan` は時刻のある予定だけ、`overlapNote` の後ろに `allDayNote` と `notImportedNote`（日が2つなら「まだ入っていない日があります」）。`get_day_schedule` は触らない。`tests/mcp-money-view.test.mjs` の「写しがなければ、今と1文字も変わらない」を、確かめている中身どおり「写しが空なら、渡さないときと同じ」に直す
- [ ] **Step 4: 通るのを見る** — `node --test tests/mcp-*.test.mjs`。続けて、手元の MCP に `scripts/check-mcp-tools.mjs` を流す（やり方は `docs/MCP.md`。`covered` のある日とない日を足す）→ すべて成功
- [ ] **Step 5: コミット** — `feat: 会社の予定がまだ入っていない日を、MCP が知らせる（D55 の2つ目）`

---

### Task 4: アプリの読み書き

**Files:** Modify `src/rows.ts`・`src/calendars.ts`・`tests/calendars.test.mjs`

**Interfaces — Produces:**
```ts
// rows.ts: CalendarRow に covered: string
export function coveredRanges(covered: string | undefined): [string, string][]   // 終わりを含む。形が違えば []
export function coveredLabel(covered: string | undefined, today: string): { text: string; low: boolean }
export function notImported(d: CalendarData | null, days: readonly string[]): { name: string; days: string[] }[]
export async function replaceEvents(id: string, from: string, to: string, events: EventInput[]): Promise<{ deleted: number; inserted: number } | { error: string }>
export async function createPasteCode(id: string): Promise<{ code: string; secondsLeft: number } | { error: string }>
export type PasteCodeStatus = { state: 'waiting'; calendarId: string; secondsLeft: number } | { state: 'used'; calendarId: string; from: string; to: string; deleted: number; inserted: number } | { state: 'expired' } | { state: 'none' }
export async function pasteCodeStatus(): Promise<PasteCodeStatus | null>          // null は、読めなかった
```

- [ ] **Step 1: 落ちる試験を書く**
  - `coveredRanges('{[2026-12-21,2026-12-28),[2027-01-04,2027-01-11)}')` → `[['2026-12-21','2026-12-27'],['2027-01-04','2027-01-10']]`。`'{}'`・`undefined` → `[]`
  - `coveredLabel`（今日 `2026-12-22`）: `12/27(日) まで入っています`・`12/27(日) まで入っています（ほかに 1/4(月)〜1/10(日)）`・`1/4(月)〜1/10(日) だけ入っています`（`low`）・`今日からは、まだ入っていません`（`low`）・`まだ入っていません`
  - `notImported`: 1度も入れていないカレンダーは出ない。非表示のカレンダーは出る
  - `replaceEvents`: 保存する範囲が `busy` のカレンダーに名前つきで渡しても、`rpc` に渡る `title` は `null`。成功したら読み直す。失敗したら `入れ替えられませんでした。通信できるところで、もう一度試してください` を返し、手元は変わらない
  - 直す相手がもうない（`data` が空・`error` なし）→ `このカレンダーは、もうありません。設定を開き直してください`
  - 保存の往復の間に `state.currentUser` が替わったら、手元の中身も端末の写しも変えない
- [ ] **Step 2: 落ちるのを見る** — `node --test tests/calendars.test.mjs`
- [ ] **Step 3: 作る** — `patch()` に、頼んだときの利用者の id を渡して比べる
- [ ] **Step 4: 通るのを見る** — `npm test && npm run typecheck`
- [ ] **Step 5: コミット** — `feat: 予定の入れ替え・番号・入っている期間を、アプリから使えるようにする（D55 の2つ目）`

---

### Task 5: アプリの画面

**Files:** Create `src/react/paste-view.tsx`・`src/styles/screens/paste.css`・`src/screens/calendar-paste.tsx`。Modify `src/screens/calendar-settings.tsx`・`src/screens/plan-overlap.tsx`・`src/screens/plans.tsx`・`src/screens/calendar.tsx`・`src/screens/settings.tsx`・`src/styles/app.css`・`tests/screens/work-calendar.spec.mjs`（写し・写真の基準も）

**Interfaces:**
- Consumes: Task 1 と Task 4 の全部
- Produces:
```tsx
export function PasteBad({ state, onFix, onDrop }: { state: PasteState; onFix(line: number): void; onDrop(line: number): void })
export function PasteDays({ state, hideNames }: { state: PasteState; hideNames: boolean })   // この2つは supabase・状態・同期を import しない（ページも使う）
export function openPasteSheet(calendarId: string): void; export function PasteSheet()
export function showCalendarDay(ds: string): void    // calendar.tsx。自分のカレンダーに戻し、その日を選んで、カレンダーのタブを開く
```

- [ ] **Step 1: 落ちる試験を書く**（`work-calendar.spec.mjs`。アプリの時刻は 2026-11-12 に固定）
  - 一覧の各カレンダーに「予定を貼る」の行（`data-paste-id`）と、入っている期間
  - ここに貼る: 3行のうち1行が読めない → 押せない・理由が出る → 「直す」でその行が選ばれる → 直すと押せる → 入れ替える → `11/16(月)〜11/18(水) を入れ替えました` → 「カレンダーで見る」でその日が開き、写しが出る
  - 送った中身に名前がない（仕事B）。「短い名前まで」の仕事A では名前が入る
  - つながらないとき: 誤りの文が出て、貼った文が残る
  - PC で貼る: 番号が出る → 閉じて開き直しても同じ番号 → DB で使った印を付けると、結果に変わる → 切れた印なら「新しい番号を出す」
  - 予定のシート: 入っていない日に時刻つきの予定を入れると `仕事B の予定は、11/20 はまだ入っていません`。済みの予定を直すときは、重なりも出ない
  - 消す確かめを開くと「キャンセル」に、戻ると「このカレンダーを消す」にフォーカスが移る
- [ ] **Step 2: 落ちるのを見る** — `npm run test:screens -- work-calendar`
- [ ] **Step 3: 作る** — 形・文・色は見本どおり。番号の残り時間は、端末の時計ではなく `seconds_left` から1秒ずつ減らし、5秒ごとの `pasteCodeStatus` で合わせる（シートが開いていて、画面が見えている間だけ）。貼る欄は16px
- [ ] **Step 4: 写しと写真の基準を作る** — ファイルごと `--update-snapshots` で流し、差分が足した所だけなのを見る。360px と、20文字の名前・40件の会議ではみ出さないことも写真で見る
- [ ] **Step 5: 全部通るのを見る** — `npm test && npm run typecheck`、画面の試験を `SCREENS_EMAIL`・`SCREENS_PORT` で分けて同時に全部
- [ ] **Step 6: コミット** — `feat: アプリで会社の予定を貼れるようにする（D55 の2つ目）`

---

### Task 6: 会社の PC のページ

**Files:** Create `paste.html`・`src/paste-main.tsx`・`src/paste-client.ts`・`src/styles/paste-page.css`・`tests/paste-client.test.mjs`・`tests/screens/paste-page.spec.mjs`。Modify `vite.config.mjs`・`scripts/build-pages.sh`

**Interfaces:**
- Consumes: Task 1、Task 2 の `anon` の2つの関数、Task 5 の `PasteBad`・`PasteDays`
- Produces:
```ts
export type PasteError = 'code' | 'offline' | 'unknown' | 'refused'
export function formatCode(raw: string): string            // '7kq4 m2xpz' → '7KQ4-M2XP'（O→0、I と L→1、ほかの文字は捨てる）
export async function openCode(code: string, f?: typeof fetch): Promise<{ calendar: string; level: CalendarLevel } | { error: PasteError }>
export async function sendEvents(code: string, from: string, to: string, events: EventInput[], f?: typeof fetch): Promise<{ deleted: number; inserted: number } | { error: PasteError }>
```

- [ ] **Step 1: 落ちる試験を書く**
  - `paste-client`: 送り先は `/rest/v1/rpc/<関数>`、見出しは `apikey` と `Content-Type` だけ、`credentials: 'omit'`。`MP001` → `code`。`openCode` の通信の失敗 → `offline`、`sendEvents` の通信の失敗と5xx → `unknown`、ほかの4xx → `refused`
  - 画面（時刻は固定しない。日付は、次の月曜から作る）: アプリで番号を出す → 別のブラウザの文脈で `/paste.html` を開く → 貼る・番号を入れる → `仕事B に入れます。名前は送りません` → 入れ替える → ページに結果、欄は空 → アプリのシートも結果に変わる
  - 送った中身に名前がない。終わったあと、localStorage・sessionStorage・cookie・IndexedDB がどれも空
  - 「入れ替える」を続けて2回押しても、送るのは1回
  - 答えだけを切る（DB には届かせる）→ `入ったかどうか分かりません。iPhone の画面で確かめてください`、文は残る、アプリには結果が出る
  - 違う番号の文。maney のサーバーに届かないときの文
- [ ] **Step 2: 落ちるのを見る** — `node --test tests/paste-client.test.mjs`、`npm run test:screens -- paste-page`
- [ ] **Step 3: 作る**
  - `vite.config.mjs` の入力を `index.html` と `paste.html` の2つにする。ビルドのときだけ、`paste.html` に CSP を入れる: `default-src 'none'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; connect-src <接続先>; base-uri 'none'; form-action 'none'`
  - `paste.html` に `noindex`・`no-referrer`。欄は `autocomplete="off"`・`spellcheck="false"`。見た目は `app.css` のトークンを使い、`paste-page.css` で縦に送れるようにする
  - 番号が8文字そろったら `openCode`。答えが `busy` なら一覧の名前も「予定あり」に変え、`toEvents(state, level)` で名前を捨ててから送る
- [ ] **Step 4: 混ざりものの検査** — `scripts/build-pages.sh` で、`paste.html` が読むモジュールをたどり、`signInWithOAuth`・`serviceWorker`・`localStorage`・`sessionStorage`・`cdn.jsdelivr.net` がどれにもなければ通す。`src/paste-main.tsx` に `src/sync.ts` をわざと import して落ちるのを見て、戻す
- [ ] **Step 5: 全部通るのを見る** — `MANEY_TARGET=prod bash scripts/build-pages.sh "$TMP/_site"`、`npm test && npm run typecheck`、画面の試験を分けて同時に全部
- [ ] **Step 6: コミット** — `feat: 会社の PC で、番号だけで予定を貼れるページを足す（D55 の2つ目）`

---

### Task 7: 点検して、本番に出す

- [ ] **Step 1: 文書** — `DECISIONS.md`（作り）・`ROADMAP.md`（①の軽い点6つにチェック、`isLinked` は残す）・`README.md`・`maney-design` のスキル（読めない行の箱・日ごとの一覧・番号）
- [ ] **Step 2: ブランチ全体の点検** — 別の AI に1回。Critical と Important は、落ちる試験を書いてから直す
- [ ] **Step 3: push して PR** — 勤め先の名前の検索が0件なのを見てから。Linux の写真の基準は CI の成果物から取る。CI がすべて成功
- [ ] **Step 4: ユーザーに確かめる** — 本番の DB に足すもの（列1つ・表1つ・関数4つ・関数3つの更新。**ログインなしで呼べる関数が2つ増える**）と、MCP の更新。返事があるまで進まない
- [ ] **Step 5: 本番の DB** — マイグレーションを当てる。`anon` で表が読めないこと、でたらめな番号が `MP001` になること、`get_advisors`（security）に思いがけない指摘がないことを見る
- [ ] **Step 6: 本番の MCP** — 出して、`get_free_time`・`check_overlap`・`get_day_schedule` が前と同じ形なのを見る。`docs/MCP.md` にバージョンを書く
- [ ] **Step 7: 公開** — PR をマージし、本番の `paste.html` が 200 で、CSP と本番の接続先が入っているのを見る
- [ ] **Step 8: 渡す** — iPhone と PC での確かめ方、JARVIS の変更（`not_imported`）、私が決めたこと、残した点を書く
