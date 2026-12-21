# 会社のカレンダーの土台 実装計画

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 会社の予定の写しを安全に持つ DB、重なりと空きの計算、MCP の道具、設定の画面を作る。

**Architecture:** 写しは `plans` と別の2つの表に置き、AI への範囲は DB の関数で絞る。重なりと空きは、画面も DB も使わない `src/overlap.ts` に置き、アプリと MCP の両方が読む。本番へは DB → MCP → アプリの順に出す。

**Tech Stack:** PostgreSQL（Supabase、pgTAP）、TypeScript、Deno の Edge Function、React 19、Node 24 のテスト、Playwright

**Spec:** [docs/superpowers/specs/2026-12-21-calendar-foundation-design.md](../specs/2026-12-21-calendar-foundation-design.md)

## Global Constraints

- 文章・コメント・コミットメッセージは日本語。コミットの最後に `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>` を付ける
- `main` で作業しない。本番の DB と MCP を変える前に、毎回ユーザーに確かめる
- `get_day_schedule` の形と入力、`add_plan` などの入力は変えない
- 2つの表は、`apply_op`・行の履歴・毎日の写し・書き出しと読み込みに入れない
- 参加者・場所・説明・資料・URL の列を作らない
- 既定は `store_level`・`ai_level` とも `busy`。名前は40文字まで、カレンダーの名前は1〜20文字
- `supabase/functions/` から読む `src/` のファイルは、`npm:`・`jsr:`・React を import しない
- 新しい部品やライブラリを入れない
- テストに本番のデータや実在の会議名を使わない。勤め先の名前も、コード・文書・コミット・PR に書かない（リポジトリは公開）。「仕事A」（自動で取り込みたい方）と「仕事B」（会社支給の PC の方）と書く

## Review Focus

1. 会議が1件もない勤務日 → シフトの時間がまるごと `work_free` に出る（Task 1・2）
2. 24:00 に終わる会議 → 保存でき、`24:00` のまま返る（Task 1・2）
3. 会議がすべてなくなった週 → 空の一覧で入れ替えると、前の写しが消える（Task 1）
4. 写しを読めなかった → 「重なりなし」と言わない（Task 3 は誤り、Task 5 は時点を出す）
5. 写しから全体を戻した → カレンダーと写しは残り、バイト先の結び付けだけ空になる（Task 1）

## ファイル

| ファイル | 役割 |
|---|---|
| `supabase/migrations/20261221120000_calendars.sql`（新） | 表・RLS・トリガー・関数・90日の片づけ |
| `supabase/tests/database/25_calendars.test.sql`（新） | 上のテスト |
| `src/overlap.ts`（新）・`tests/overlap.test.mjs`（新） | 重なりと空きの計算 |
| `supabase/functions/mcp/schedule-logic.ts`（新）・`tests/mcp-schedule.test.mjs`（新） | 新しい2つの道具の返す形 |
| `supabase/functions/mcp/money-view.ts`・`index.ts` | `get_day_schedule` に写しを混ぜる。道具を足す |
| `src/calendars.ts`（新）・`tests/calendars.test.mjs`（新） | アプリの読み書きと、端末の写し |
| `src/screens/calendar-settings.tsx`（新） | 設定の「会社のカレンダー」 |
| `src/screens/plans.tsx`・`calendar.tsx`・`settings.tsx` | 重なりの知らせ、写しの表示、設定の行 |

---

### Task 1: DB の表と関数

**Files:** Create `supabase/migrations/20261221120000_calendars.sql`・`supabase/tests/database/25_calendars.test.sql`。Modify `docs/db/SCHEMA.md`・`docs/db/RESTORE.md`・`docs/DECISIONS.md`・`docs/ROADMAP.md`

**Interfaces — Produces:**
- `public.calendars (id, user_id, name, color, visible, store_level, ai_level, job_id, position, created_at, updated_at)`
- `public.calendar_events (id, user_id, calendar_id, date, start_time, end_time, title, created_at)`
- `public.replace_calendar_events(p_calendar_id uuid, p_from date, p_to date, p_events jsonb) returns jsonb` → `{"deleted": n, "inserted": n}`。`p_events` は `[{"date","start_time","end_time","title"}]`
- `public.calendar_events_for_ai(p_from date, p_to date) returns jsonb` → `{"events": [{"date","start_time","end_time","title","calendar","job_id"}], "linked_job_ids": [uuid]}`
- `private.purge_calendar_events() returns integer`

- [ ] **Step 1: 作業ブランチを切る** — `git switch -c feat/calendar-foundation`（設計書のブランチから。設計書と計画も同じ PR に入れる）

- [ ] **Step 2: 失敗するテストを書く**。準備は `20_weekly_reviews.test.sql` と同じ形（利用者 a・b、Claude と Muse の OAuth クライアント）。a のバイト先 `仕事A` を1つ作る。確かめること:

```sql
-- アプリとして
select lives_ok($$ insert into public.calendars (id, name, color, store_level, ai_level, job_id) values
  ('ca000000-0000-4000-8000-000000000001', '仕事A', 'blue', 'title', 'title', 'b1000000-0000-4000-8000-000000000001') $$, 'アプリは作れる');
select lives_ok($$ insert into public.calendars (id, name, color) values ('ca000000-0000-4000-8000-000000000002', '仕事B', 'green') $$, '範囲を省いて作れる');
select is((select store_level || '/' || ai_level from public.calendars where name = '仕事B'), 'busy/busy', '既定は予定ありだけ');
select throws_ok($$ insert into public.calendars (name, color, ai_level) values ('だめ', 'blue', 'title') $$, '23514', null, '保存しない名前を AI に見せる設定はできない');
select throws_ok($$ insert into public.calendars (name, color) values ('仕事A', 'blue') $$, '23505', null, '同じ名前は作れない');
-- 入れ替え
select is(public.replace_calendar_events('ca000000-0000-4000-8000-000000000001', '2026-12-21', '2026-12-27',
  '[{"date":"2026-12-22","start_time":"11:00","end_time":"12:00","title":"定例"},{"date":"2026-12-22","start_time":"23:00","end_time":"24:00","title":"夜間"},{"date":"2026-12-23","title":"出張"}]'),
  '{"deleted":0,"inserted":3}'::jsonb, '入れられる（24時まで・終日も）');
select is(public.replace_calendar_events('ca000000-0000-4000-8000-000000000002', '2026-12-21', '2026-12-27',
  '[{"date":"2026-12-22","start_time":"14:00","end_time":"15:00","title":"見せない名前"}]'), '{"deleted":0,"inserted":1}'::jsonb, '仕事Bに入れる');
select is((select title from public.calendar_events where calendar_id = 'ca000000-0000-4000-8000-000000000002'), null, 'busy では名前が残らない');
select throws_ok($$ select public.replace_calendar_events('ca000000-0000-4000-8000-000000000001', '2026-12-21', '2026-12-27',
  '[{"date":"2026-12-24","start_time":"10:00","end_time":"11:00","title":"中"},{"date":"2026-12-28","title":"外"}]') $$, '22023', null, '期間の外が混ざれば断る');
select is((select count(*)::int from public.calendar_events where calendar_id = 'ca000000-0000-4000-8000-000000000001'), 3, '断ったら元のまま');
```

  同じ書き方で、次も1つずつ書く:
  - 片方だけの時刻・終わりが始まりより前・41文字の名前は `23514`、1001件は `22023`
  - Claude と Muse: `calendars`・`calendar_events` の件数はどちらも0。Claude の `update public.calendars set ai_level = 'title'` のあとも値は変わらない。Claude の `insert` は `42501`
  - Claude の `calendar_events_for_ai('2026-12-22', '2026-12-22')`: `events` は3件。仕事A は `title` が `定例`・`夜間`、仕事Bは `title` が null。`linked_job_ids` は 仕事A の1件
  - 会議のない日 `('2026-12-25', '2026-12-25')` でも `linked_job_ids` に 仕事A が入る
  - 32日の期間は `22023`
  - b として: どちらの表も0件、a のカレンダーへの `replace_calendar_events` は `42501`、`calendar_events_for_ai` の `events` は空
  - `仕事A` を `store_level = 'busy', ai_level = 'busy'` に変えると、名前がすべて null
  - `replace_calendar_events(..., '[]')` は `{"deleted":3,"inserted":0}`
  - `private.row_history` に2つの表の行がない。`private.snapshot_tables()`・`private.import_tables()` に名前がない
  - `private.take_snapshot` → `private.restore_snapshot` のあと、カレンダーと写しの件数は同じで、`job_id` だけ null
  - 91日前の写しは `private.purge_calendar_events()` で消え、90日前は残る
  - 承認済みの共有相手の `shared_calendar` に、`定例` が出ない
  - カレンダーを消すと、その写しも0件

- [ ] **Step 3: 失敗を確かめる** — `bash scripts/db-test-docker.sh 25_calendars`（Docker Desktop が要る）。期待: `relation "public.calendars" does not exist`

- [ ] **Step 4: マイグレーションを書く**。シグネチャは上のとおり。テストだけでは決まらない点:
  - `user_id` の既定は `auth.uid()`。外部キーは `(user_id, job_id) → jobs (user_id, id) on delete set null (job_id)`、`(user_id, calendar_id) → calendars (user_id, id) on delete cascade`
  - RLS の条件は `user_id = (select auth.uid()) and (select public.request_client_kind()) = 'app'`（読み書きすべて）。`anon` からは権限を外す
  - `replace_calendar_events` は `security invoker`。見えないカレンダーは `42501`。カレンダーの行を `for update` で押さえてから消して入れる
  - `calendar_events_for_ai` は `security definer`・`set search_path = ''`。`auth.uid()` の行だけ。`title` は `case when ai_level = 'title' then title end`
  - 名前を空にするのは2つのトリガー: `calendar_events` の追加・変更の前と、`calendars.store_level` が `busy` に変わったあと
  - 両方の表に `guard_client_write`。`calendars` には `private.set_row_timestamps`
  - 片づけは `cron.schedule('purge-calendar-events', '40 18 * * *', ...)`

- [ ] **Step 5: 通ることを確かめる** — `bash scripts/db-test-docker.sh`（全部。`18_client_write_guard` が付け忘れを見つける）。期待: 失敗0

- [ ] **Step 6: 文書を書く** — `SCHEMA.md`（2つの表、関数、履歴に入れない理由）、`RESTORE.md`（戻したあと、カレンダーのバイト先を確かめる）、`DECISIONS.md` の D55（設計書の「決めたこと」と理由）、`ROADMAP.md`（4つの部分と、この計画の Task）

- [ ] **Step 7: コミット** — `feat: 会社のカレンダーの表と関数を足す（D55）`

### Task 2: 重なりと空きの計算

**Files:** Create `src/overlap.ts`・`tests/overlap.test.mjs`

**Interfaces — Consumes:** `planTimeOnDay`・`hm2min`（`src/plans.ts`）
**Produces:**

```ts
export interface CopyEvent { date: string; start_time: string | null; end_time: string | null; title: string | null; calendar: string; job_id: string | null }
export interface OverlapSource { plans: OverlapPlan[]; shifts: OverlapShift[]; jobs: { id: string; name: string }[]; copies: CopyEvent[] }
export interface Block { from: number; to: number; kind: 'plan' | 'shift' | 'copy'; title: string; calendar: string | null; jobId: string | null; endKnown: boolean }
export interface DayBlocks { timed: Block[]; allDay: Block[] }   // timed は from の順
export interface Span { from: string; to: string }               // 'HH:MM'（24:00 まで）
export function dayBlocks(src: OverlapSource, ds: string, excludePlanId?: string): DayBlocks
export function overlaps(a: Block, b: Block): boolean
export function planOverlaps(src: OverlapSource, plan: OverlapPlan, excludePlanId?: string): { date: string; block: Block }[]
export function freeTimes(day: DayBlocks, dayStart: number, dayEnd: number, linkedJobIds: readonly string[]): { free: Span[]; workFree: (Span & { job: string })[] }
export function whatOf(b: Block): string    // MCP 用: 予定「定例（仕事A）」／予定「予定あり（仕事B）」／予定「歯医者」／バイト（仕事A）
export function labelOf(b: Block): string   // アプリ用: 仕事A の定例／「歯医者」／仕事A のシフト
```

`OverlapPlan` は `id, title, start_date, end_date, start_time, end_time, done`、`OverlapShift` は `date, job_id, start_time, end_time` だけを持つ型（MCP の行も渡せるように）。

- [ ] **Step 1: 失敗するテストを書く**。設計書の例の日（仕事A のシフト 10〜19時、仕事A の定例 11〜12時、仕事B 14〜15時）を `SRC` とする:

```js
test('空き: 勤務の外と、勤務中で会議なしを分ける', () => {
  assert.deepEqual(freeTimes(dayBlocks(SRC, D), 420, 1380, ['job-a']), {
    free: [{ from: '07:00', to: '10:00' }, { from: '19:00', to: '23:00' }],
    workFree: [{ from: '10:00', to: '11:00', job: '仕事A' }, { from: '12:00', to: '14:00', job: '仕事A' }, { from: '15:00', to: '19:00', job: '仕事A' }],
  });
});
test('空き: 会議のない勤務日は、シフトがまるごと workFree', () => {
  assert.deepEqual(freeTimes(dayBlocks({ ...SRC, copies: [] }, D), 420, 1380, ['job-a']).workFree, [{ from: '10:00', to: '19:00', job: '仕事A' }]);
});
test('空き: 結び付けていないバイト先は workFree に出ない', () => {
  assert.deepEqual(freeTimes(dayBlocks(SRC, D), 420, 1380, []).workFree, []);
});
test('重なり: 結び付けた写しとシフトは数えず、ほかのカレンダーとは数える', () => {
  const [shift, linked, other] = dayBlocks(SRC, D).timed;
  assert.equal(overlaps(shift, linked), false);
  assert.equal(overlaps(shift, other), true);
});
test('重なり: 予定は、シフトとも会議とも重なる。端が接するだけなら重ならない', () => {
  assert.deepEqual(planOverlaps(SRC, plan('11:30', '12:00')).map(o => labelOf(o.block)), ['仕事A のシフト', '仕事A の定例']);
  assert.deepEqual(planOverlaps(SRC, plan('19:00', '20:00')), []);
});
```

  同じ書き方で: 終日の予定と写しは `allDay` に入り、`planOverlaps` に出ない。終わりのない予定は60分で `endKnown: false`（23:30 開始は24:00 まで）。済みの予定は数えない。何日もある予定は、初日が開始〜24:00、最終日が0:00〜終わり、間の日が `allDay`。日をまたぐシフトはその日の24:00 まで。24:00 に終わる写しの `Span` は `24:00`。`excludePlanId` の予定は出ない。`whatOf` と `labelOf` の各4通り

- [ ] **Step 2: 失敗を確かめる** — `node --test tests/overlap.test.mjs`。期待: `ERR_MODULE_NOT_FOUND`
- [ ] **Step 3: `src/overlap.ts` を書く**。`planOverlaps` が調べるのは初日と最終日だけ（間の日は終日の扱いなので）
- [ ] **Step 4: 通ることを確かめる** — `node --test tests/overlap.test.mjs` と `npm run typecheck` を同時に。期待: 失敗0・誤り0
- [ ] **Step 5: コミット** — `feat: 重なりと空きを数える（D55）`

### Task 3: MCP

**Files:** Create `supabase/functions/mcp/schedule-logic.ts`・`tests/mcp-schedule.test.mjs`。Modify `supabase/functions/mcp/money-view.ts`（`daySchedule`）・`index.ts`・`scripts/check-mcp-tools.mjs`・`tests/mcp-money-view.test.mjs`・`docs/MCP.md`

**Interfaces — Consumes:** Task 1 の `calendar_events_for_ai`、Task 2 のすべて
**Produces:**
- `DayOptions` に `copies?: CopyEvent[]` を足す（`daySchedule` の引数の並びは変えない）
- `freeTimeView(src: OverlapSource, ds: string, opts: { dayStart?: string; dayEnd?: string; linkedJobIds: string[] }): Row` → 設計書の `get_free_time` の形
- `overlapView(src: OverlapSource, ds: string, start: string, end?: string): Row` → 設計書の `check_overlap` の形。`end` を省くと60分
- `overlapNote(found: { date: string; block: Block }[]): string` → `（重なり: バイト（仕事A）10:00〜19:00、予定「定例（仕事A）」11:00〜12:00）`。なければ空

- [ ] **Step 1: 失敗するテストを書く**

```js
test('daySchedule: 写しがなければ、今と1文字も変わらない', () => {
  const args = [ROWS.plans, ROWS.shifts, ROWS.jobs, '2026-12-05', '2026-12-07'];
  assert.equal(JSON.stringify(daySchedule(...args, { copies: [] })), JSON.stringify(daySchedule(...args)));
});
test('daySchedule: 写しは what の「」の中にカレンダーの名前が付き、列は増えない', () => {
  const [d] = daySchedule([], [], [], '2026-12-22', '2026-12-22', { copies: COPIES });
  assert.deepEqual(d.busy, [
    { from: '10:00', to: '11:00', what: '予定「定例（仕事A）」', end_known: true },
    { from: '13:00', to: '14:00', what: '予定「予定あり（仕事B）」', end_known: true },
  ]);
  assert.deepEqual(d.all_day, [{ title: '出張（仕事A）' }]);
  assert.deepEqual(Object.keys(d), ['date', 'weekday', 'all_day', 'busy', 'free']);
});
```

  `freeTimeView`・`overlapView` は、設計書の JSON の例をそのまま `deepEqual` で比べる（`free` の例は `work_free` を3つとも入れる）。`overlapView` の `end` の省略、重ならないとき `overlap: false`・`overlaps: []`、終日の予定が `all_day` に出ることも書く

- [ ] **Step 2: 失敗を確かめる** — `node --test tests/mcp-schedule.test.mjs tests/mcp-money-view.test.mjs`
- [ ] **Step 3: 計算の部分を書く**（`daySchedule` と `schedule-logic.ts`）→ 同じコマンドで失敗0
- [ ] **Step 4: `index.ts` につなぐ**
  - `copiesOf(db, from, to): Promise<{ copies: CopyEvent[]; linkedJobIds: string[] }>`。`calendar_events_for_ai` が誤りなら投げる（空にしない）
  - `get_day_schedule` は写しも読む。足す道具 `get_free_time`・`check_overlap` は `readOnlyHint: true` で、つなぎ先を問わず出す
  - `add_plan` は保存のあと、`update_plan` は日付か時刻を変えたときだけ、`planOverlaps` を呼ぶ。文に `overlapNote`、データに `overlaps` を足す。調べるのに失敗したら、保存は成功のまま `（重なりは確かめられませんでした）` と書く
  - `list_plans` の説明に「会社のカレンダーの予定は含まない。それは `get_day_schedule`」と足す
- [ ] **Step 5: `check-mcp-tools.mjs` に足す** — 両方のつなぎ先に2つの道具が出る。読むだけのつなぎ先と Claude のトークンで `from('calendars').select()` が0件。重なる `add_plan` の結果に `重なり` が入る
- [ ] **Step 6: 確かめる** — 同時に `npm test`・`npm run typecheck`。続けてローカルの Supabase で `node scripts/check-mcp-tools.mjs`（`docs/MCP.md` の手順。`config.toml` は終わったら戻す）
- [ ] **Step 7: `docs/MCP.md` に道具を足し、コミット** — `feat: 空き時間と重なりを調べる MCP の道具を足す（D55）`

### Task 4: DB と MCP を本番に出す

- [ ] **Step 1:** push して PR を作り、CI がすべて通るのを確かめてマージする
- [ ] **Step 2:** ユーザーに確かめてから、本番の DB にマイグレーションを当てる。記録の `version` をファイル名の数字に直し、Advisors に新しい指摘がないことを見る
- [ ] **Step 3:** ユーザーに確かめてから、`npx supabase functions deploy mcp --project-ref sgvyjolyfuqchugltvls --yes` で出す
- [ ] **Step 4:** 認証なしで `401`。コネクタの `get_day_schedule` の形が、出す前と同じであることを見比べる。`docs/MCP.md` の「その後の更新」に書く

### Task 5: アプリの読み書き

**Files:** Create `src/calendars.ts`・`tests/calendars.test.mjs`。Modify `src/rows.ts`・`src/auth.ts:67`・`src/bootstrap.ts`・`tests/auth.test.mjs`

**Interfaces — Consumes:** `createStore`・`store`・`loadStored`・`getSupa`、Task 2 の `CopyEvent`
**Produces:**

```ts
// src/rows.ts（DbRows には入れない）
export type CalendarLevel = 'title' | 'busy';
export type CalendarRow = Listed & { name: string; color: string; visible: boolean; store_level: CalendarLevel; ai_level: CalendarLevel; job_id: string | null };
export type CalendarEventRow = { id: string; calendar_id: string; date: string; start_time: string | null; end_time: string | null; title: string | null };
// src/calendars.ts
export interface CalendarData { calendars: CalendarRow[]; events: CalendarEventRow[]; loadedAt: string }
export const calendarStore: Store<{ data: CalendarData | null; stale: boolean }>
export function restoreCalendars(): void                 // 端末の写しを出す（stale: true）
export async function loadCalendars(): Promise<void>
export type CalendarInput = Pick<CalendarRow, 'name' | 'color' | 'visible' | 'store_level' | 'ai_level' | 'job_id'>
export function calendarProblem(i: CalendarInput, others: CalendarRow[]): string | null
export async function saveCalendar(i: CalendarInput, id: string | null): Promise<string | null>   // 誤りの文。成功なら null
export async function deleteCalendar(id: string): Promise<string | null>
export function copiesOf(d: CalendarData | null): CopyEvent[]
```

写しを入れる側（`replace_calendar_events` を呼び、送る前に名前を捨てる処理）は、使う画面ができる「2. 仕事Bの貼り付け」の計画で作る。

- [ ] **Step 1: 失敗するテストを書く**（偽の Supabase を渡す。`tests/auth.test.mjs` の `setup` と同じやり方）
  - 1200件の写しをすべて読む（500件ずつ）
  - 読めなかったとき、前の `data` は残り `stale` が `true`。次に読めたら `false`
  - `restoreCalendars` は端末の写しを `stale: true` で出す
  - `copiesOf` は、カレンダーの名前と `job_id` を付ける。非表示のカレンダーも含める
  - `calendarProblem`: 空の名前・21文字・同じ名前・`busy` で保存して AI に名前を見せる、のそれぞれに文が返る。正しければ null
  - `saveCalendar` は、通信の誤りなら文を返し、`data` を変えない
  - `reallyLogout` のあと、端末に `v2:calendars` のキーが残らない（`tests/auth.test.mjs`）
- [ ] **Step 2:** `node --test tests/calendars.test.mjs tests/auth.test.mjs` で失敗を確かめる
- [ ] **Step 3:** 書く。`loadCalendars` は、起動のとき（`loadData` のあと）と、アプリに戻ったとき（`resyncRemote` のあと）に呼ぶ
- [ ] **Step 4:** `npm test` と `npm run typecheck` を同時に流し、失敗0
- [ ] **Step 5:** コミット — `feat: アプリで会社のカレンダーを読み書きする（D55）`

### Task 6: 見本を作り、ユーザーが決める

**Files:** Modify `docs/design/ios-mock.html`

- [ ] **Step 1:** スキル `maney-design` と emil の `mobile-native` を読む
- [ ] **Step 2:** 見本に足す: 設定の「会社のカレンダー」（一覧、足す・直す・消すシート）、予定のシートの重なりの知らせ、月の表と選んだ日の中身に出る写し。設定のシートには「AI に見せる範囲は、Claude・JARVIS などすべての AI に効きます」「カレンダーの名前は AI にも渡ります」の2文を入れる
- [ ] **Step 3:** アーティファクトにして、ユーザーに iPhone で触ってもらう。**OK が出るまで Task 7 に進まない**
- [ ] **Step 4:** 決まった形を D55 に書き、コミット — `docs: 会社のカレンダーの画面の見本（D55）`

### Task 7: アプリの画面

**Files:** Create `src/screens/calendar-settings.tsx`。Modify `src/screens/settings.tsx`・`plans.tsx`・`calendar.tsx`・`src/styles/screens/settings.css`・`calendar.css`・`tests/screens/seed.sql`・`settings.spec.mjs`・`calendar.spec.mjs`

**Interfaces — Consumes:** Task 2 の `planOverlaps`・`labelOf`、Task 5 のすべて
**Produces:** `CalendarSettings`（設定の `Sub` に `cals` を足して出す）

- [ ] **Step 1: 失敗する画面テストを書く**。`seed.sql` に、カフェに結び付けたカレンダー「仕事A」（名前まで）と、「仕事B」（予定ありだけ）を足し、11/14（シフト 9〜13時の日）に「定例」10〜11時と、予定あり 12〜13時を入れる
  - 設定でカレンダーを足す → 一覧に出る。保存する範囲を「予定ありだけ」にすると、AI の範囲は「予定ありだけ」に固定される
  - 消すときに「写しも消え、戻せません」が出て、押すと一覧から消える
  - 11/14 の中身に「定例」と「予定あり」が出て、押しても直すシートが開かない
  - 11/14 に 10:30〜11:30 の予定を足すと、`カフェ のシフト 09:00〜13:00` と `仕事A の定例 10:00〜11:00` が出て、それでも保存できる
  - 11日を選んで重なるとき、3件と「ほか○件」が出る
  - 仕事A を非表示にすると日の中身から消えるが、重なりの知らせには出る
  - `calendars` の読み込みを失敗させると「会社の予定は ○/○ ○:○ 時点」が出る
- [ ] **Step 2:** `npm run test:screens -- settings calendar` で失敗を確かめる
- [ ] **Step 3:** Task 6 で決まった形どおりに画面を書く
- [ ] **Step 4:** `npm run test:screens` をすべて流す。わざと変えた写真だけ基準を作り直し、差分を見る。`npm test`・`npm run typecheck` は同時に流してよい
- [ ] **Step 5:** コミット — `feat: 会社のカレンダーの設定と、重なりの知らせ（D55）`

### Task 8: アプリを本番に出し、引き継ぐ

- [ ] **Step 1:** PR を作り、全画面の写真を付ける。CI が通ったらマージし、公開が終わるのを確かめる
- [ ] **Step 2:** ユーザーに iPhone で確かめてもらう: カレンダーを1つ作る → 予定を足して重なりを見る → Claude に「明日空いてる？」と聞く
- [ ] **Step 3:** `ROADMAP.md` のチェックを付け、設計書の「JARVIS の担当に渡すこと」を今の実装に合わせて直し、ユーザーに箇条書きで渡す
