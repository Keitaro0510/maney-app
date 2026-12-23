# Claude から予定・タスクを入れる（MCP）の、ローカルでの確かめ方

Issue #190・D37。Edge Function `mcp`（`supabase/functions/mcp/index.ts`）に MCP サーバーを置き、Supabase Auth を OAuth 2.1 の認可サーバーにして、Claude から呼ぶ。
`mcp` は、予定・タスクを読む・追加・変更・削除する（下の「ツール」）。家計簿の記録・残高・設定は、読めない・書けない。

## ツール（D37。2026-11-17）

| ツール | できること |
|---|---|
| `list_cards` | カードの名前の一覧（払い方でカードを選ぶため） |
| `list_plans` | 予定の一覧（期間・キーワード。省くと今日から60日先）。変える・消す相手の id を調べる |
| `list_tasks` | タスクの一覧（済みを含める・段階 `status`（`todo`・`doing`）・期限・キーワード・`plan_id` でその予定の準備のタスクだけ）。省くと、未完了を期限の近い順に。段階（`status`: 未着手 `todo`・着手中 `doing`・済み `done`）と取りかかった日時（`started_at`）、ひもづく予定のタイトルと日付も返す（D54） |
| `list_shifts` | バイトのシフトの一覧（バイト先の名前・日付・曜日・開始と終了・休憩・実働時間・交通費が出る日か `commute`（D51））。時給は出さない。バイトの予定は「予定」ではなく、シフトのテーブルにある |
| `list_jobs` | バイト先の名前の一覧（シフトを入れるとき、どのバイト先か確かめる）。時給などは返さない |
| `add_shift` | シフトを追加（バイト先の名前・日付・出勤・退勤・休憩・交通費が出るか `commute`）。**時給は指定させず、バイト先の今の時給をコピー**（アプリと同じ）。交通費の額も指定させず、出ない日（在宅・送ってもらう日など）だけ `commute` を false にする（省くと true。D51）。休憩を言っていなければ聞く。同じバイト先・日・時間があれば、入れずに知らせる |
| `update_shift` | シフトを変える（バイト先・日付・出勤・退勤・休憩・交通費が出るか `commute`。省いた項目は今のまま）。バイト先を変えたときだけ、時給も新しいバイト先のものにする |
| `delete_shift` | シフトを削除 |
| `add_plan` | 予定を追加（日付・終わりの日・時間・予算・払い方 cash／card・カード名・メモ）。同じタイトル・同じ日があれば、入れずに知らせる。保存したあと、時間が重なるものがあれば、文と `overlaps` で知らせる（止めない。D55） |
| `update_plan` | 予定を変える（日付・時間・予算・払い方・タイトル・メモ・済み）。はじめの日だけ変えると、期間の長さを保って終わりの日もずれる。`start_time` に null で終日。済みにしたとき、終わっていない準備のタスクがあれば件数を添える（D44）。日付か時刻を変えたときは、重なりも知らせる（D55） |
| `delete_plan` | 予定を削除。準備のタスクがひもづいていれば、`prep_tasks` を省くと**消さずに件数を返す**。Claude がユーザーに「一緒に消す（`delete`）／タスクは残す（`keep`。ひもづけだけ外す）」を聞いてから呼び直す。タスクも同じ1回の保存で直す（D44） |
| `add_task` | タスクを追加（期限・メモ・タグ・`plan_id`）。`plan_id` に予定の id を渡すと、その予定の準備のタスクになる。何日もある予定は、どの日の id でも初日にひもづく（D44）。同じタイトル・同じ期限の未完了があれば、入れずに知らせる |
| `update_task` | タスクを変える（タイトル・期限・メモ・タグ・`plan_id`）。`due_date` に null で期限なし。`plan_id` に null でひもづけを外す。途中経過は、メモの末尾に日付と一言を足して残す（D54。説明に書いてある） |
| `start_task` | 着手中にする（`started: false` で未着手に戻す）。済みのタスクは変えない（D54） |
| `complete_task` | 済みにする（`done: false` で未完了に戻す。取りかかった日時は残るので、着手していたものは着手中に戻る） |
| `delete_task` | タスクを削除 |
| `whoami` | 動作確認。ログイン中のメールを返す |
| `get_day_schedule` | 日ごとの埋まっている時間（時刻のある予定・シフト）と空いている時間（既定 07:00〜23:00。14日まで）。終わりの時刻がない予定は1時間とみなす。終日の予定は別に出す。会社のカレンダーの予定も、「名前（カレンダー名）」の形で混ざる（D55。見せない設定なら「予定あり（カレンダー名）」。出力の列は変えていない）（D46。だれにでも出す） |
| `get_free_time` | 指定した日の空き（`free`）と、勤務中だが会議のない時間（`work_free`。カレンダーに結び付けたバイト先のシフトだけ）。省くと今日の 07:00〜23:00。会社の予定がまだ入っていない日なら、文と `not_imported`（カレンダーの名前）で知らせる（D55。だれにでも出す） |
| `check_overlap` | 指定した時間に重なる予定・シフト・会社の予定（`end_time` を省くと1時間）。予定を入れる前に調べる。終日の予定は `all_day` に添えるだけ。`not_imported` は `get_free_time` と同じ（D55。だれにでも出す） |

**会社のカレンダー（D55。2026-12-21）**: MCP は `calendars`・`calendar_events` を直接読めない。DB の関数 `calendar_events_for_ai` が、カレンダーごとの「AI に見せる範囲」で絞ったものだけを返す。予定・シフト・会社の予定のどれか1つでも読めなければ、`get_day_schedule`・`get_free_time`・`check_overlap` は答えずに誤りを返す（「空いている」と間違えて答えないため）。`add_plan`・`update_plan` は保存したうえで「重なりは確かめられませんでした」と添える。

**まだ入っていない日**（D55 の2つ目）: 1度でも予定を入れたカレンダーに、まだ入っていない日があれば、`get_free_time`・`check_overlap` は「仕事B の予定は、この日はまだ入っていません。」と `not_imported: ["仕事B"]` を足す。全部入っていれば、どちらも付かない（形は変わらない）。`add_plan`・`update_plan` は、時刻のある予定なら、重なりに続けて、終日の予定とまだ入っていないことを文に添える。**`get_day_schedule` は変えていない**（まだ入っていない日も、その印は出ない）。数え方は `src/overlap.ts`（アプリと同じ）、返す形は `schedule-logic.ts`（`tests/mcp-schedule.test.mjs`）。

**家計簿・お金・ジムを読むツール**（D46。2026-12-04。読むだけ。Claude にも Muse にも出す）。数え方はアプリと同じ `src/money.ts`（`supabase/functions/mcp/money-view.ts` が読み込む）:

| ツール | できること |
|---|---|
| `get_money_summary` | 口座の残高（推定）・使えるお金・次の給料日・今月の支出と収入・予算と残り・カードごとの次の引き落とし |
| `list_money_schedule` | 期間（120日まで）の口座の入出金（給料・引き落とし・毎月のお金・家計簿の口座の入出金・ATM・予定の予算）と、その日の終わりの残高。カードとバイトの締め日 |
| `list_card_bills` | カードごとの締め日・引き落とし日、確定と集計中の額（ユーザーの実額か、記録から数えた見込みか）、過去の実額 |
| `list_salaries` | バイト先ごとの給料日と月ごとの額（実額か、シフトからの見込みか。見込みの交通費は、出る日（`commute`）の分だけ） |
| `list_ledger` | 家計簿の記録（期間は366日まで。支出・収入・キーワード） |
| `list_categories` | 家計簿のカテゴリ（支出・収入の名前。明細の照合でカテゴリを選ぶため。D52） |
| `list_fixed_costs` | 毎月のお金（いつから・いつまで）。`id` つき（変えるツールで使う）。省くと、もう終わったもの（`until_month` が先月以前）は出さない。`include_ended: true` で出す |
| `list_gym_workouts` | ジムの記録（種目ごとのセット・時間）と、行った日数・週ごとの回数 |
| `get_weekly_review` | 週1回のふりかえり（月〜日）の数字（D49）。アプリのポップアップと同じ計算（`src/weekly-review.ts`）。`week_start`（月曜）を省くと、今のふりかえりの週（日本時間の日曜21時までは前の週）。8週より前は読めない。Claude の文がもうあれば `claude_text`、書き方の決まり（`writing_guide`）も返す |

**週1回のふりかえりの文を入れるツール**（D49 の段階2。2026-12-07。Claude だけ。DB の `weekly_reviews` も Claude だけが書ける）:

| ツール | できること |
|---|---|
| `save_weekly_review` | その週（`week_start`＝月曜）の文を入れる（同じ週は上書き。3000字まで）。アプリのポップアップは、この文を先に出し、数字は「もとの数字」に畳む。説明文に書き方の決まり（数字は `get_weekly_review` のものだけ・300〜600字・Markdown なし など）を書いた |

**毎月のお金（固定費）を変えるツール**（D48。2026-12-06。Claude だけ）。行の中身の決まりと「ある月から変える」は、アプリと同じ `src/monthly.ts`（`ruleProblem`・`switchFromMonthChanges`。アプリの「来月から金額を変える」も同じ関数を通る）を `supabase/functions/mcp/fixed-cost-logic.ts` が使う。保存はアプリと同じ `apply_op`:

| ツール | できること |
|---|---|
| `add_fixed_cost` | 毎月のお金を追加（名前・`kind` expense／income・金額・日・払い方 card／bank／cash・カード名・`from_month`／`until_month`（YYYY-MM））。金額・日・払い方・カードを言っていなければ聞く。収入は口座に入るものとして、払い方なし（アプリと同じ）。同じ名前で期間が重なるものがあれば、入れずに知らせる（`allow_duplicate`） |
| `update_fixed_cost` | 毎月のお金を変える（変えた項目だけ）。`from_month`／`until_month` に null で制限を消す。**期間内のすべての月（過去も）が数え直される**ので、ある月から変わるときは `switch_fixed_cost` を使うよう説明に書いた |
| `switch_fixed_cost` | ある月（`from_month`）から中身を変える。元を前の月で終わらせ、その月から新しいものを作る（**2つを1回の `apply_op`＝1つの取引**で）。新しいほうの「いつまで」は元を引き継ぐ。`from_month` が元の始まりの月と同じか前なら誤り（`update_fixed_cost` を案内）。終わらせたものと作ったもの（どちらも `id` つき）を返す |
| `delete_fixed_cost` | 毎月のお金を削除（履歴に残り、戻せる。`delete_plan` と同じ）。やめたものは、消すより `until_month` で終わらせるよう説明に書いた（過去の請求の見込みが変わらないため） |

**提案のツール**（D46。2026-12-04。Muse などの書けないつなぎ先と、Claude（2026-12-10 から。本人が見ていないときに、Claude Duet が確定額などを提案するため）に出す）。Claude の提案を承認したものには「Claude の提案で確定」などの印が付き、Muse の提案・Claude が直接書いたものと区別できる。提案は保存されず、アプリの「承認待ち」に入る。ユーザーがアプリ（ホームの付箋 → シート）で承認したときだけ、アプリと同じ `apply_op` で保存される:

| ツール | できること |
|---|---|
| `propose_plan` | 予定の追加を提案（`add_plan` と同じ入力と検査。同じ予定があれば提案しない） |
| `propose_task` | タスクの追加を提案（`add_task` と同じ入力と検査） |
| `propose_card_bill` | カードの引き落とし額の確定を提案（カード名・引き落としの月・請求額。見込みはアプリと同じ数え方で添える） |
| `propose_salary` | 給料の実額の確定を提案（バイト先・振り込まれる月・額・振り込まれた日） |
| `reconcile_statement` | 銀行・カードの明細（Moneytree などで読んだもの。40行まで）を家計簿と照合して提案する（D52）。同じ日・同じ払い方で、額が同じか差が1割以内の記録があれば「明細で置き換え」（名前・金額は明細のもの、カテゴリは今の記録のまま）、なければ「記録の追加」。照合済み・提案済みの行は出さない。`dry_run` で結果だけ見られる。照合は `statement-logic.ts`（`tests/mcp-statement.test.mjs`） |
| `list_proposals` | 出した提案と、その状態（承認待ち・承認済み・却下） |

決まり:
- **足りない情報は、Claude が聞き返す**。`add_plan` の説明に「時間・予算・払い方（カードならどのカード）を、ユーザーが言っていないときは、呼ぶ前に必ず聞く。「なし」と言われたら省く」と書いてある。確実な保証はできない（Claude の判断）。最初から「何時、予算はいくら、カードで」と言えば、聞かずに入る
- 予定の色は、Claude からは指定しない（アプリの新しい予定と同じ `pink`）
- **保存は、アプリと同じ `apply_op`**（履歴・競合の検知・二重保存の防止つき）を、その人の権限で呼ぶ。削除も履歴に残り、戻せる（`docs/db/RESTORE.md`）。更新・削除は、読んだときの `updated_at` を `base` に付けるので、あとからアプリで変えられていたら、上書きせずに「変更されています」と返す
- 書けるのは、`plans`・`tasks`・`shifts`・`fixed_costs`（毎月のお金。D48）だけ。`cards`／`jobs` は名前を読むだけ（`jobs` の時給は、シフトを作るときのコピー元として内部で読むだけで、Claude には返さない）。`sync_state` は移行の番号を読む。家計簿・残高・カードの引き落とし・給料・ジムは、読むツールだけ（D46。書くツールはない）。毎月のお金を変えると、`list_card_bills`・`list_money_schedule`・`get_money_summary` の見込みにもすぐ出る（MCP は毎回 DB から読み、キャッシュを持たない）
- **シフトは、アプリと同じく、退勤が出勤より後のものだけ**（日をまたぐシフトは、アプリの入力が受け付けず、給与の計算も想定していないので、Claude からも入れない。すでにある日をまたぐシフトは、`list_shifts` では読める）。休憩は、働く時間より短く（0〜720分）
- 入力は、zod（形）と `logic.ts`（実在する日付・時刻・予算の範囲・終了時刻だけの指定・カードの名前）で検査する。誤りは、直し方が分かる文面で返す
- DB や MCP に触れない部分は `supabase/functions/mcp/logic.ts`・`fixed-cost-logic.ts` に分け、`tests/mcp-logic.test.mjs`・`tests/mcp-fixed-costs.test.mjs`（依頼の受け入れのシナリオも）で確かめる（Node。CI で動く）。実際の DB に対する確かめは `scripts/check-mcp-tools.mjs`（ローカルの Supabase。下の手順）

ローカルで、ツールを実際に呼んで確かめる:
```bash
# 「ローカルで試す」の手順 1〜5 のあと（signing_keys・config.toml・supabase start・functions serve mcp・テストユーザー）
node scripts/check-mcp-tools.mjs
```
OAuth でトークンを取り、全ツールを順に呼ぶ（追加・重複・誤り・日付変更・時間を消す・済み・予定にひもづく準備のタスク（D44）・アプリが先に変えたあとの更新・準備のタスクがある予定の削除・削除）。作ったものは、終わりに片付ける。同意画面の代わりに、`getAuthorizationDetails` → `approveAuthorization` の順に呼ぶ（`getAuthorizationDetails` を飛ばすと、承認が `oauth_authorization_not_found` になる）

## 仕組み

```
Claude（スマホ）──OAuth──▶ Supabase Auth（認可サーバー）──同意画面──▶ アプリ（/oauth/consent）
        │                         │
        └──トークン付きで──▶ Edge Function mcp（トークンを確かめて、その人として動く。RLS が効く）
```

- 関数は `withOAuthProtectedResource()`（どこで認証するかの案内）と `withSupabase({ auth: 'user' })`（トークンの検証）を通す
- 同意画面は Supabase が持たない。**アプリに作る**（本実装で。D37）
- 発行されるのは、ふつうのログインと同じ種類の JWT（`client_id` が付く）。`auth.uid()` を使う今の RLS が、そのまま効く

## Muse など、Claude 以外からつなぐ（D46。2026-12-04）

- **読むだけ**。書き込みは、DB のトリガー（`guard_client_write`）が止める。MCP も読むツールだけを出す
- 戻り先（redirect_uri）は、アプリの「コードを表示するページ」 `https://keitaro0510.github.io/maney-app/oauth-code.html` にしてもらう（許可リストにあるのは、これと claude.ai だけ）
- つなぎ方: 1. つなぐ相手（Muse）に、上の戻り先でクライアントを登録してもらい、許可の URL を出してもらう 2. その URL を、maney にログインしているブラウザで開く 3. 同意画面（「読むだけです」と出る）で「つなぐ」 4. コードのページに出た URL を、コピーして相手に渡す（相手が PKCE の合言葉と一緒にトークンに換える）
- やめるとき: 本番の DB の `auth.oauth_clients` から、そのクライアントを消す（許可・ログインの記録も一緒に消える）

## ローカルで試す（検証のときだけ、設定を変える）

リポジトリの `supabase/config.toml` は、CI が壊れないよう、MCP の設定を**切った状態**にしてある。試すときだけ変える。**変えたら、コミットしない**。

1. **署名鍵を作る**（ローカルの Supabase は、既定だと古い HS256 で署名する。`withSupabase` は ES256/RS256 だけ受け付ける）
   ```bash
   npx supabase gen signing-key --algorithm ES256
   ```
   出てきた `{"kty":"EC",...}` の1行を、`[` と `]` で囲んで `supabase/signing_keys.json` に保存する（`.gitignore` 済み。コミットしない）。
2. `supabase/config.toml` を変える
   - `[auth]` の `# signing_keys_path = "./signing_keys.json"` のコメントを外す
   - `[auth.oauth_server]` の `enabled = true`・`allow_dynamic_registration = true`
   - `[edge_runtime]` の `enabled = true`
3. Supabase を立て直し、関数を動かす
   ```bash
   npx supabase stop
   npx supabase start
   npx supabase functions serve mcp
   ```
4. 確かめる（別のターミナルで）
   ```bash
   # 認証なし → 401 と、認証サーバーの場所の案内
   curl -si -X POST http://127.0.0.1:54321/functions/v1/mcp -H 'Content-Type: application/json' -H 'Accept: application/json, text/event-stream' -d '{"jsonrpc":"2.0","id":1,"method":"initialize","params":{"protocolVersion":"2025-06-18","capabilities":{},"clientInfo":{"name":"curl","version":"0"}}}' | grep -i '^HTTP\|www-authenticate'
   curl -s http://127.0.0.1:54321/functions/v1/mcp/oauth-protected-resource
   ```
5. テストユーザーを作り、OAuth の一連の流れを通す（`check-mcp-tools.mjs` は、Claude の形の戻り先と、読むだけのつなぎ先の両方を試す）
   ```bash
   curl -s -X POST http://127.0.0.1:54321/auth/v1/signup -H 'apikey: <ローカルの publishable key>' -H 'Content-Type: application/json' -d '{"email":"mcp-spike@example.com","password":"spike-password-123"}'
   node scripts/check-mcp-oauth.mjs
   ```
6. 終わったら、`config.toml` を元に戻す（`git checkout supabase/config.toml`）

## 2026-11-17 の検証の結果（ローカル）

通ったこと:
- 認証なし → `401` と `www-authenticate: Bearer resource_metadata=...`。`/oauth-protected-resource` が `authorization_servers` を返す
- 認可サーバーの案内（`/auth/v1/.well-known/oauth-authorization-server`）に、認可・トークン・登録・JWKS の場所が出る
- 動的なクライアント登録（`/auth/v1/oauth/clients/register`）
- 認可（PKCE）→ 同意画面へのリダイレクト（`<site_url>/oauth/consent?authorization_id=...`）→ `getAuthorizationDetails`・`approveAuthorization` → コード → トークン（有効3600秒・更新トークン付き）
- トークンの中身: `iss`＝Auth の URL、`aud`＝`authenticated`、`role`＝`authenticated`、`client_id`、`scope`
- そのトークンで `tools/list`・`whoami`（ログイン中のメールを返す）が動く。壊れたトークンは `401`
- 更新トークンで新しいトークンが取れる。`revokeGrant({ clientId })` で連携を取り消すと、更新トークンは `400` で拒否される

分かったこと:
- ローカルの署名鍵は、既定が HS256。**ES256 の鍵を作って `signing_keys_path` に入れないと、`withSupabase` が拒否する**
- `revokeGrant` の引数は `{ clientId }`（文字列そのものではない）
- 認可サーバーの案内の場所は、ローカルでは `/auth/v1/.well-known/oauth-authorization-server`。本番では、ルート直下の `/.well-known/oauth-authorization-server/auth/v1` でも返るはず（本番で確かめる）

## 同意画面の設計（2026-11-17）

Auth は、認可の途中で、**`<Site URL><authorization_url_path>?authorization_id=<id>`** へ人を案内する。同意画面は Supabase が持たないので、アプリに作る（`src/oauth-consent.ts`・`src/oauth-consent-ui.ts`・`index.html` の `#oauth-consent`）。

決めたこと:
- **別のページを増やさず、アプリのトップ（`/maney-app/`）で受ける**。`authorization_url_path = "/"`。既存のログインと Supabase のクライアントを、そのまま使える
  - ローカルの Auth で、Site URL とパスの結合を確かめた（`https://…/maney-app/` + `/oauth/consent` → `https://…/maney-app/oauth/consent?authorization_id=…`。スラッシュの重複は Auth が整える。`/` なら `https://…/maney-app/?authorization_id=…`）
- 案内の id は、**端末に一時保存**（10分）してから URL を整える。ログイン（Google）を挟むと、戻り先の許可リストの一致が厳しく、`?authorization_id` が消えるおそれがあるため
- ログインしていなければ、ふつうのログイン画面。ログインして戻ってきたら、保存した id で許可の画面を出す
- **許してよいつなぎ先は、`https://claude.ai` の redirect_uri だけ**（動的登録は、だれでも名前を自由に付けて登録できるため、名前ではなく戻り先で確かめる）。それ以外は、本人に聞かずに拒否し、つなぎ先を画面に出すだけで、そこへは移らない。ローカル（`ENV.target = local`）のときだけ、手元（127.0.0.1・localhost）も許す
  - claude.ai の実際の redirect_uri は、Anthropic の資料では `https://claude.ai/api/mcp/auth_callback`。違っていた場合は、画面に出るつなぎ先を見て、許可リスト（`ALLOWED_REDIRECT_HOSTS`）を直す
- 画面には、つなぎ先の名前と host、できること（予定とタスクの追加。家計簿は読めない・書けない）を出す

## 本番の今の状態

2026-11-17 に、ユーザーの許可を取って、Supabase のダッシュボード（Claude in Chrome で操作）と、Edge Function のデプロイで変えた。

変える前に見つかったこと:
- **Site URL が壊れていた**: `https://keitaro0510.github.io/money-app/ `（古い名前の `money-app`・末尾に空白つき。開くと 404）。今の Google ログインは、戻り先を毎回明示している（`redirectTo: currentUrl()`）ので影響が出ていなかったが、**OAuth の案内は「Site URL ＋ パス」で作られるので、直さないと同意画面に来られない**
- 署名鍵は、すでに ES256（JWKS で確認）。OAuth サーバー機能は無効（`feature_disabled`）。`mcp` は無かった

変えたこと（2026-11-17）:
- [x] **Site URL** を `https://keitaro0510.github.io/maney-app/` に直した（空白もなくした）。Redirect URLs には、正しい `…/maney-app/` と `…/maney-app` が元から入っていた（変更なし）
- [x] **OAuth Server**（ベータ）を有効にした。**Authorization Path** を `/` に、**Allow Dynamic OAuth Apps**（動的登録）を有効にした（確認のダイアログ「誰でもクライアントを登録できる公開の入口ができる」を承認。アプリ側は、claude.ai の戻り先以外を拒否して備えている）
- [x] Edge Function `mcp`（検証用の `hello`・`whoami`。データには触れない）を本番にデプロイした（`verify_jwt = false`。関数が自分でトークンを検証する。バージョン1）

その後の更新:
- [x] 2026-11-29: 予定にひもづく準備のタスク（D44・Issue #216）入りにした（**バージョン6**）。先に本番の DB に `20261129120000_task_plan_link.sql` を当ててから、Supabase の CLI（`npx supabase functions deploy mcp --project-ref sgvyjolyfuqchugltvls`。`config.toml` の `verify_jwt = false` が使われる）でデプロイした。CLI は、別の端末で `npx supabase login` してから使う（Claude Code の `!` の中ではブラウザのログインができない）。Claude から動かすときは、本番への変更の確認が出るので、ユーザーの許可を取ってから `--yes` を付ける。認証なしで `401` と認証サーバーの案内、コネクタの `list_tasks` が `plan_id`・`plan` を返すことを確かめた

- [x] 2026-12-06: 毎月のお金（固定費）を変えるツール（D48・PR #258）入りにした（**バージョン11**）。DB の表は変えていないので、マイグレーションはなし。`npx supabase functions deploy mcp --project-ref sgvyjolyfuqchugltvls --yes` で出した（ユーザーの許可あり）。認証なしで `401` と認証サーバーの案内、コネクタの `list_fixed_costs` が `id` を返し、終わったものの件数の文が出ることを確かめた（データは読んだだけ）。claude.ai 側のツールの一覧（説明・新しいツール）は、すぐには変わらないことがある（D37）

- [x] 2026-12-07: 週1回のふりかえりのツール（`get_weekly_review`・`save_weekly_review`。D49 の段階2・PR #264）入りにした。先に本番の DB に `20261207090000_weekly_reviews.sql` を Supabase MCP の `apply_migration` で当て、記録の `version` をファイル名の数字に直した（RLS・ポリシー3つ・トリガー2つ〈`guard_client_write`・`touch_weekly_review`〉を確かめた）。そのあと `npx supabase functions deploy mcp --project-ref sgvyjolyfuqchugltvls --yes` で出した（ユーザーの許可あり）。認証なしで `401` と認証サーバーの案内を確かめた。claude.ai のコネクタのツールの一覧は、つなぎ直すまで古いまま（D37・D48 と同じ）

- [x] 2026-12-10: 提案のツールを Claude にも出した（D46 の決め直し・PR #267。**バージョン13**）。先に本番の DB に `20261210090000_claude_proposals.sql` を Supabase MCP の `apply_migration` で当て、記録の `version` をファイル名の数字に直した（印の制限10個に `claude_proposal`・トリガー `set_created_via`・`guard_proposal_write` を確かめた）。そのあと、ユーザーが Windows の PowerShell で `npx.cmd supabase functions deploy mcp --project-ref sgvyjolyfuqchugltvls --yes` で出した（PowerShell は `npx.ps1` の実行を止めるので、`npx.cmd` を使う。リポジトリは手元に clone した）。Supabase MCP の `get_edge_function` で、バージョン13・`verify_jwt = false`・新しいコードが入っていることを確かめた
- [x] 2026-12-13: シフトごとの交通費（`shifts.commute`。D51・PR #275）入りにした（**バージョン14**）。先に本番の DB に `20261212130000_shift_commute.sql` を Supabase MCP の `apply_migration` で当て、記録の `version` をファイル名の数字に直した（列は not null・既定 true。本番のシフト161件はすべて true）。Advisors に新しい指摘はなかった。そのあと `npx supabase functions deploy mcp --project-ref sgvyjolyfuqchugltvls --yes` で出した（ユーザーの許可あり）。Supabase MCP の `get_edge_function` でバージョン14・`verify_jwt = false`・`commute` の入ったコードを、認証なしで `401` と認証サーバーの案内を確かめた
- [x] 2026-12-12: 明細の照合（`reconcile_statement`・`list_categories`。D52・PR #277）入りにした（**バージョン15**）。先に本番の DB に `20261212150000_statement_reconcile.sql` を Supabase MCP の `apply_migration` で当て、記録の `version` をファイル名の数字に直した（家計簿の列3つ・トリガー `set_created_via`・提案の種類・一意の索引2つ・`decide_proposal` の新しい引数を確かめた。家計簿 1,157件はそのまま）。Advisors に新しい指摘はなかった。そのあと `npx supabase functions deploy mcp --project-ref sgvyjolyfuqchugltvls --yes` で出した（ユーザーの許可あり）。Supabase MCP の `get_edge_function` でバージョン15・`verify_jwt = false`・`statement-logic.ts` の入ったコードを、認証なしで `401` と認証サーバーの案内を確かめた
- [x] 2026-12-12: 明細で置き換えるとき、カテゴリは今の記録のものを残す（D52・PR #280。**バージョン16**）。DB は変えていない。`npx supabase functions deploy mcp --project-ref sgvyjolyfuqchugltvls --yes` で出した（ユーザーの許可あり）。`get_edge_function` でバージョン16・`verify_jwt = false`・新しいコードを、認証なしで `401` を確かめた。あわせて、その前に出ていた承認待ちの置き換え3件（カテゴリが変わるもの）の `payload.category_id` を、今の記録のカテゴリに直した（ユーザーの許可あり）
- [x] 2026-12-21: 会社のカレンダー（D55・PR #288）入りにした（**バージョン18**）。先に本番の DB に `20261221120000_calendars.sql` を Supabase MCP の `apply_migration` で当て、記録の `version` をファイル名にそろえた。手元の DB と、列・制約・索引・トリガー・規則・権限・関数・定期実行の指紋がすべて一致。Advisors の新しい指摘は、わざとそうしている `calendar_events_for_ai`（AI の入口）と、まだ使われていない索引2つだけ。`npx supabase functions deploy mcp --project-ref sgvyjolyfuqchugltvls --yes` で出したあと、認証なしは `401`、`get_day_schedule`（12/21〜1/3 の14日）の出力は出す前と同じだった。新しい道具（`get_free_time`・`check_overlap`）は、コネクタをつなぎ直すと出る
- [x] 2026-12-23: 会社の予定の貼り付け（D55 の2つ目・PR #291）入りにした（**バージョン19**）。先に本番の DB に `20261221180000_calendar_paste.sql` を Supabase MCP の `apply_migration` で当て（自動の許可の判定に3回断られ、4回目で通った）、記録の `version` をファイル名にそろえた。手元の DB と、変えた表の列・制約・索引・トリガー・規則・表の権限と、8つの関数の定義が一致（1つの関数の権限の並び順だけが違い、中身は同じ）。ログインなしでは、番号の表は読めず（`permission denied for schema private`）、でたらめな番号は `MP001`、`create_paste_code` とカレンダーの表は `permission denied`。Advisors の新しい指摘は、わざと開けた `open_paste_code`・`paste_calendar_events`（ログインなしの入り口）、アプリ用の `create_paste_code`・`get_paste_code_status`、番号の表（`private`）の規則なしだけ。ブランチの最新（535c4ad）を別のフォルダに取り出し、`npx supabase functions deploy mcp --project-ref sgvyjolyfuqchugltvls --workdir <そのフォルダ> --yes` で出した。認証なしは `401`、`get_day_schedule`（12/22〜1/4 の14日）は出す前と同じ（その間に済みにした予定1件が、前からの決まりどおり外れただけ）

読み取りで確かめたこと:
- 認可サーバーの案内が、Claude が探すルート直下（`/.well-known/oauth-authorization-server/auth/v1`）で `200` で返る。動的登録の入口が動く（空の登録は「redirect_uris が必要」と検証の応答）
- `mcp`: 認証なしは `401` と `WWW-Authenticate`、`/oauth-protected-resource` が認可サーバーを案内、壊れたトークンは `401`

ダッシュボードの操作の注意（Claude in Chrome）:
- 上に出るバナーで、画面がずれる。座標ではなく、要素の指定で押し、入力の前に画面で確かめる（座標のクリックが外れて、キー入力がダッシュボードのショートカットに当たったことがあった。移動だけで、設定は変わらなかった）

## claude.ai でつないだ結果（2026-11-17。Claude in Chrome で操作）

**成功。** claude.ai のカスタムコネクタ「maney」から、OAuth を通して本番の `mcp` を呼べた。新しい会話で「maney の whoami を呼んで」と頼むと、ログイン中のメールアドレス（keitaro.takaoki@gmail.com）が返った。

つなぎ方（claude.ai の設定は「プラグイン」に移っている。プラグイン → 追加 → カスタムコネクタを追加）:
- 名前: `maney`／URL: `https://sgvyjolyfuqchugltvls.supabase.co/functions/v1/mcp`
- 認証: 「今すぐサインイン」（検出済み）／OAuth クライアント: **「自動的に登録（DCR）」**（検出済み）。既定の「Claude の公開アイデンティティ（CIMD）」は、Supabase の対応を確かめていないので選ばなかった
- 追加すると、ブラウザでアプリの同意画面（「Claude につなぎますか？」）が開く。つなぎ先は「Claude（claude.ai）」と表示され、許可リストを通った。「つなぐ」を押すと「maneyに接続しました」
- ツールを初めて使うときは、Claude が「1回だけ許可／常に許可」を聞く（Claude 側の確認）

つまずいたことと、直したこと:
- **コネクタの URL を Chrome に入力したとき、`v` が1文字抜けて `/functions/1/mcp` になった**（ツールの文字入力で、`v` だけが落ちる）。Claude は `/functions/1/mcp` に接続しに行き、「サインインサービスに登録できませんでした」と出た。Supabase のログ（`edge_logs`）で、リクエストの URL が `functions/1/mcp` になっているのを見て気づいた。コネクタを削除して作り直し、`v` だけ別に入力して、画面で確かめた
- **同意画面が、「今日のタスク」のダイアログに隠れた**。アプリを開くと、タスクの `<dialog>`（`showModal`。最前面）が先に開き、`z-index` だけでは前に出られなかった。同意画面も `<dialog>` の `showModal` にして、あとから開くものが前に出るようにした。Esc で黙って閉じないようにもした

スマホの Claude アプリで使えるかは、まだ確かめていない（web で追加したコネクタは、同じアカウントのスマホでも使えるはず。ユーザーが確かめる）。

## 本番でツールを確かめた結果（2026-11-17。Claude in Chrome で操作）

`mcp` を、予定・タスクのツール入りに更新（Edge Function バージョン2。`verify_jwt = false`）して、claude.ai で確かめた。
- コネクタの「権限」に、**新しいツールが全部**出た: 読み取り専用4（list_cards・list_plans・list_tasks・whoami）／書き込み・削除5（complete_task・delete_plan・delete_task・update_plan・update_task）／その他2（add_plan・add_task）。**書き込み・削除・追加は、初期状態が「承認が必要」**（変更の前に、毎回 Claude が本人に確認する）。読み取りだけは確認なしに設定できる
- 新しい会話で「今日から2週間の予定とタスクを教えて」と頼むと、`list_plans`・`list_tasks` が呼ばれ、本番の予定7件・タスク3件が、メモ・予算・カード名つきで正しく読めた
- **聞き返し**: 「maney コネクタを使って、12月3日に歯医者の予定を入れて」と頼むと、Claude が、登録する前に「時間・予算・払い方（カードならどのカードか）」を聞いてきた（`add_plan` の説明どおり）。データは変えていない
- ツールの一覧は、Claude の会話ごとの読み込みで、まれに古い状態（hello・whoami だけ）に見えることがあった（言い方を変えた別の会話では、正しく見えた）。「maney コネクタを使って」のように、コネクタ名を入れて頼むと確実
- 確認のために、ユーザーの Claude アカウントに、確認用の会話が数件できた（削除してよい）

## 本番に出す手順（2026-11-17 にすべて済み。スマホの Claude での確認だけ残り）

ダッシュボードの設定（ユーザー）:
1. Authentication → **URL Configuration** → **Site URL** を `https://keitaro0510.github.io/maney-app/` にする（末尾の空白に注意）。**Redirect URLs** に、同じ `https://keitaro0510.github.io/maney-app/` が入っていることを確かめる（今のログインが使っているので、入っているはず）
   - 影響: 今のログインは戻り先を明示しているので変わらない。確認のため、設定後に一度ログアウト→ログインして動くことを確かめる
2. Authentication → **OAuth Server**（ベータ）を有効にする
   - **Allow dynamic OAuth apps**（動的登録）を有効にする
   - **Authorization Path**（同意画面のパス）を `/` にする
   - 影響: クライアントが自由に登録できるようになるが、本人が同意画面で許可しないと何も起きない。同意画面は上のとおり、claude.ai の戻り先以外を拒否する

Claude が行う部分（上の設定が済んでから）:
3. このアプリ（同意画面）を公開する（PR をマージ。`?authorization_id` がないときは、今までと何も変わらない）
4. `mcp`（検証用の `hello`・`whoami`。データに触れない）をデプロイする
5. claude.ai の設定で、カスタムコネクタを追加する（ユーザー。URL: `https://sgvyjolyfuqchugltvls.supabase.co/functions/v1/mcp`）
6. スマホの Claude から呼べるか確かめる

本番の設定を変えるのは、ユーザーの許可を取ってから（CLAUDE.md の「本番アプリとしてのルール」）。
