# データの構造

Supabase（PostgreSQL）のリレーショナルデータベース。2026-10-29 に、全データを1行の JSON（`user_data`）に入れていた形から、12のテーブルに分けた形に切り替えた（テーブル分割 #11。経緯と設計は [TABLE_SPLIT.md](TABLE_SPLIT.md)）。2026-10-31 にタスクを足し、同日に固定収入を `fixed_costs` の「収入」へまとめたため、アプリが読む表は12のまま（D1・D3・D14）。

古い `fixed_incomes` 表は、空になったのを確かめて 2026-11-01 に消した（`20261101013510_drop_fixed_incomes.sql`。行の履歴にも写しにも、固定収入の行は残っていなかった）。1行だけ戻す操作（`put_row`）は、`fixed_incomes` の行を渡されたら `fixed_costs` の収入に変える部分を残している。

2026-11-05 に、姉妹アプリ [gymapp](https://github.com/Keitaro0510/gymapp)（筋トレの記録）のためのテーブル `gym_exercises`・`gym_workouts`・`gym_sets` を、同じ Supabase プロジェクトに足した（D23。`20261105140000_gym_tables.sql`）。名前は `gym_` で始める。maney-app の画面は読まない（画面の連携は 2026-11-24 にやめた。D43）。例外は週1回のふりかえり（D49）で、出すときだけ `gym_workouts`・`gym_sets`・`gym_exercises` を読む（書かない。アプリのデータの読み込みには入れない）。

- 定義はすべて [`supabase/migrations/`](../../supabase/migrations/) にある。テストは [`supabase/tests/`](../../supabase/tests/)
- どのテーブルにも `id`（uuid）・`user_id`（`auth.users` を指す）・`created_at`・`updated_at`（サーバーの時刻）がある。一覧のテーブルには並び順の `position` もある（下の図では省いた）
- 本人の行だけを読み書きできる（RLS）。アカウントを消すと、そのユーザーの行も一緒に消える

## テーブルどうしの関係（ER 図）

カード・バイト先・カテゴリが参照される側で、記録はそれを ID で指す（外部キー）。`o|` の側は「空でもよい」（カード払いのときだけ指す）。

```mermaid
erDiagram
  cards |o--o{ ledger_entries : "card_id（カード払いのとき）"
  categories ||--o{ ledger_entries : "category_id"
  cards |o--o{ plans : "card_id（カード払いのとき）"
  plans |o--o{ tasks : "plan_id（準備のタスク。D44）"
  cards |o--o{ fixed_costs : "card_id（カード払いのとき）"
  cards ||--o{ card_bill_actuals : "card_id"
  jobs ||--o{ shifts : "job_id"
  jobs ||--o{ salary_actuals : "job_id"
  jobs |o--o{ calendars : "job_id（結び付けたバイト先。D55）"
  calendars ||--o{ calendar_events : "calendar_id（消すと写しも消える）"
  gym_exercises ||--o{ gym_sets : "exercise_id"
  gym_workouts ||--o{ gym_sets : "workout_id"

  cards {
    uuid id PK
    text name
    smallint close_day "締め日（28以上は月末）"
    smallint bill_day "引き落とし日"
    timestamptz deleted_at "削除済み"
  }
  jobs {
    uuid id PK
    text name
    text color
    integer wage "時給"
    time night_start "深夜の開始"
    integer night_rate "深夜の割増（%）"
    integer transport "片道の交通費（commute の日に往復分）"
    smallint close_day "空なら設定の締め日"
    smallint pay_day "空なら設定の給料日"
    timestamptz deleted_at "削除済み"
  }
  categories {
    uuid id PK
    text kind "expense / income"
    text name
    timestamptz deleted_at "削除済み"
  }
  ledger_entries {
    uuid id PK
    date date
    text kind "expense / income"
    integer amount "0以上"
    text name
    text memo
    uuid category_id FK
    text payment_method "cash / card / bank"
    uuid card_id FK "カード払いのときだけ"
    text statement_ref "照合した明細の行（D52）"
    text created_via "作成元（D46・D52）"
    text updated_via "最後に変えた人"
  }
  shifts {
    uuid id PK
    date date
    uuid job_id FK
    time start_time
    time end_time
    integer wage "その日の時給（計算には使わない）"
    integer rest_minutes "休憩（分）"
    boolean commute "その日に交通費が出るか（既定 true。D51）"
  }
  plans {
    uuid id PK
    text title
    date start_date
    date end_date
    time start_time "空なら終日"
    time end_time
    integer budget
    boolean done
    text memo
    text color
    uuid card_id FK "カード払いのときだけ"
    bigint legacy_id "切り替える前の JSON の id"
  }
  fixed_costs {
    uuid id PK
    text name
    integer amount
    smallint day
    text kind "expense / income"
    text payment_method "bank / cash / card（入金は空）"
    uuid card_id FK "カード払いのときだけ"
    date start_month "いつから（月の1日。空なら前から）"
    date end_month "いつまで（月の1日。空なら続く）"
    bigint legacy_id "切り替える前の JSON の id"
  }
  salary_actuals {
    uuid id PK
    uuid job_id FK
    date pay_month "支払月の1日"
    date paid_on "入金日"
    integer actual_amount
    integer estimated_amount
  }
  card_bill_actuals {
    uuid id PK
    uuid card_id FK
    date bill_month "引き落としの月の1日"
    integer actual_amount
    integer estimated_amount
  }
  settings {
    uuid id PK
    integer acct_base "口座残高"
    date base_date "残高の基準日"
    integer budget
    integer other_income
    smallint shift_close_day
    smallint shift_pay_day
    text fuyou_limit "1030000 / 1300000 / both"
  }
  withdrawals {
    uuid id PK
    date date
    integer amount
  }
  tasks {
    uuid id PK
    text title
    date due_date "期限（空なら期限なし）"
    timestamptz started_at "取りかかった日時（空なら未着手。D54）"
    timestamptz completed_at "終えた日時（空なら未完了）"
    text memo
    text[] tags "用途タグ（複数可。空ならタグなし）"
    uuid plan_id FK "準備のタスクがひもづく予定（空ならなし。D44）"
  }
  gym_exercises {
    uuid id PK
    text name "消していないものの中で一意"
    text primary_muscle "主に使う部位（D24。空は未設定）"
    text[] secondary_muscles "補助の部位（D24。複数）"
    text notes "やり方・フォーム・意識することのメモ（D25）"
    text video_url "解説動画の URL（D25。http か https のみ）"
    timestamptz deleted_at "削除済み"
  }
  gym_workouts {
    uuid id PK
    timestamptz performed_at "記録した日時"
    date date "端末の日付の日"
    text note
    int duration_sec "所要時間（秒）（D26。0〜86400。空は未計測）"
  }
  gym_sets {
    uuid id PK
    uuid workout_id FK
    uuid exercise_id FK
    numeric kg "0以上。小数（62.5 など）"
    smallint reps "1以上"
    numeric rpe "1〜10。空でもよい"
    text note
  }
```

`settings`（1人1行）・`withdrawals`（ATM の引き出し）は、ほかのテーブルとつながらない。

`tasks.plan_id`（D44。2026-11-29）は、準備のタスクがひもづく予定。空でもよい。何日もある予定（D40 で日ごとの予定に分かれたもの）は、**初日の予定**にひもづける（まとまりの見分け方は D44）。外部キーは `(user_id, plan_id)` → `plans (user_id, id)` で、ほかの人の予定にはひもづけられない。
- 予定を消すときは、アプリと MCP が**同じ1回の保存（`apply_op`）**で、ひもづいたタスクも直す（一緒に消す／ひもづけだけ外す。タスクの変更を先に送る）。アプリは端末に写しを持っているので、DB の側だけで変えると写しとずれる
- 外部キーの `on delete set null (plan_id)` は、それをすり抜けたとき（SQL で直接消したなど）の安全網。外すのは `plan_id` だけで、`user_id` は残る
- 写し・復元・読み込み（`import_backup`）は、`plans` のあとに `tasks` を入れるので、ひもづけも戻る。`plan_id` のない古いファイルも読める

`tasks.started_at`（D54。2026-12-14）は、取りかかった日時。段階は列の組み合わせで決まり、別に `status` の列は持たない（同じ事実を2か所に置かない）。
- 未着手: `started_at` が空・`completed_at` が空。着手中: `started_at` あり・`completed_at` が空。済み: `completed_at` あり（`started_at` はあってもなくてもよい）
- 済みにしても `started_at` は消さない。未完了に戻すと、着手していたものは着手中に戻る
- 列を送らない保存（前の版のアプリ・MCP）は、追加なら空、変更なら今の値のまま。列のない古い写し・書き出したファイルから戻すと空（未着手）になる
- 本番に出すときは、マイグレーション → MCP のデプロイ → アプリの公開の順

`shifts.commute`（D51。2026-12-13）は、そのシフトの日に交通費が出るか（not null・既定 true）。在宅の日・送ってもらった日などは false。
- 金額はバイト先の属性として `jobs.transport`（片道）だけに持ち、シフトには写さない（同じ事実を2か所に置かない）。1回のシフトの交通費は、`commute` が true なら `jobs.transport` × 2、false なら 0（アプリの `src/money.ts` の `shiftIncome`。MCP も同じものを読む）
- 列を送らない保存（前の版のアプリ・MCP）は、追加なら true、変更なら今の値のまま。列のない古い写し・書き出したファイルから戻すと true になる（列のなかったころは、すべての日に交通費を足していた）
- 本番に出すときは、マイグレーション → MCP のデプロイ → アプリの公開の順（逆だと、新しいアプリ・MCP が送る列を `apply_op` が「列がない」で断る）

種目の部位（D24）は、`gym_exercises` の2つの列（`primary_muscle`・`secondary_muscles`）。部位は15（`chest` 胸 / `delt_front`・`delt_side`・`delt_rear` 肩の前・中・後 / `lats` 広背筋 / `upper_back` 僧帽筋・菱形筋 / `erector` 脊柱起立筋 / `biceps` / `triceps` / `forearm` / `abs` / `glutes` / `quads` / `hamstrings` / `calves`）。DB は、一覧にない部位と、主の部位を補助にも入れることを見張る。一覧を増やすときは、`check` 2つを作り直すマイグレーション → gymapp の公開の順（逆だと、gymapp が送る新しい部位を `apply_op` が断る）。

種目のメモと動画のリンク（D25）は、`gym_exercises` の2つの列（`notes`・`video_url`）。`video_url` は `http://` か `https://` で始まるものだけ（DB が見張っている）。

トレーニングの所要時間（D26）は、`gym_workouts.duration_sec`（秒。0〜86400。空は未計測）。

ジムの3つ（D23）は、お金・予定・タスクのテーブルとはつながらず、3つの間だけでつながる。トレーニングを消すときは、先にそのセットを消す（`apply_op` の同じ操作の中で、セット → トレーニングの順）。`gym_` のテーブルは、毎日の写しと戻す処理には入るが、JSON の読み込み（`import_backup`。`private.import_tables()`）には入らない（maney-app の読み込みで、ジムの記録を消さないため）。

## DB が見張っていること

| 見張っていること | しくみ |
|---|---|
| 本人の行だけを読み書きできる。ログインしていない人は、どのテーブルにも触れない | RLS（`(select auth.uid()) = user_id`）と権限 |
| 他人のカード・カテゴリ・バイト先を指す記録は入らない | 外部キーを `(user_id, card_id) → cards (user_id, id)` の組で張る |
| 支出の記録に収入のカテゴリを付けられない | `(user_id, category_id, kind) → categories (user_id, id, kind)` |
| カード払いのときだけ `card_id` がある。支出は現金・カード・口座、収入は現金か口座（カード払いは支出だけ。2026-10-31 に支出の口座を足した。D11） | check 制約 |
| 固定費の「いつから」「いつまで」は月の1日で、いつまでは、いつから より前にできない（D14） | check 制約 |
| 金額は0以上、日は1〜31、扶養の上限・色・種類は決まった値だけ | check 制約 |
| 削除済みでないカード・バイト先・カテゴリの名前は重ならない。同じバイト先・同じ支払月の給与の実績は1件だけ | 一意制約（`deleted_at is null` の部分インデックス） |
| `created_at`・`updated_at` はサーバーの時刻。`id` と `user_id` はあとから変えられない | トリガー（`private.set_row_timestamps`） |

カード・バイト先・カテゴリは消さずに `deleted_at` を入れる。選択肢からは消えるが、過去の記録は正しい名前のまま表示し、引き落としなどの計算にも使い続ける。

## 保存と読み込み

アプリの画面と計算は、今の行（サーバーの写しに送信待ちを重ねたもの。`currentRows()`・`rowsOf(テーブル)`）を直接読む。保存は、画面が変えたい行の変更を `saveRows([...])` に渡す。1回の呼び出しが1つの操作になる（[DECISIONS.md の D47](../DECISIONS.md)。前は、切り替える前と同じ形のデータ `st` と互換層 `src/compat.ts` を通していた。D9）。

参照は行の ID で持つ（カード・バイト先・カテゴリを、並びの番号や名前では探さない）。新しいユーザーの最初の保存には、設定の行を先頭に足す（書き出しは設定の行があることを前提にしている）。カテゴリの行は、一覧を変えるときや、家計簿で使うときに作る（それまでは、最初のカテゴリを見せる）。

```mermaid
flowchart LR
  subgraph app["アプリ（端末）"]
    UI["画面と計算<br>今の行を読む<br>saveRows で変更を渡す"]
    D["データの層<br>src/data.ts・src/sync.ts"]
    Q[("送信待ち<br>端末に保存")]
    S[("サーバーの写し<br>端末に保存")]
  end
  subgraph db["Supabase"]
    A["apply_op<br>1つの操作を1つのトランザクションで"]
    T[("12の現行テーブル")]
    H[("行の履歴<br>private.row_history")]
  end
  UI -- "saveRows（変える行だけ）" --> D
  D -- "操作を積む" --> Q
  Q -- "古い順に送る（RPC）" --> A
  A -- "保存（競合なら何もしない）" --> T
  T -- "変更の前と後" --> H
  T -- "500件ずつ読み、件数を確かめる" --> S
  S -- "送信待ちを重ねる（今の行）" --> UI
```

- 1回のユーザーの操作（記録の追加、シフトの一括登録など）を1つの操作にする。`apply_op` は全部保存するか、何も保存しない
- 読み込んだときの `updated_at` と今の値が違えば、別の端末が先に変えたので保存しない。画面で「サーバーの内容にする」か「この端末の内容で上書き」を選ぶ
- 同じ操作が再送されても二重に保存しない（`applied_ops` に結果を残す）
- 通信できない間の操作は送信待ちに残り、通信が戻ったら送る
- 書き出したファイル（JSON）の読み込みだけは `apply_op` を通らない。DB の関数 `import_backup` が、直前の写しを取ってから、全テーブルを1つのトランザクションで置き換える（D13。戻し方は [RESTORE.md](RESTORE.md)）

## 仕組みのためのテーブル

画面には出ない。`private` スキーマのものは、アプリからは読めない（SQL Editor か Supabase MCP で使う）。

| テーブル | 中身 | 使いみち |
|---|---|---|
| `public.sync_state` | 移行の番号と、切り替えた日時 | 移し直す前の古い操作を受け付けない |
| `public.applied_ops` | 保存できた操作の結果（90日） | 再送されても二重に保存しない |
| `private.row_history` | 行の変更の前と後（90日） | 1行だけ戻す・1つの操作を取り消す |
| `private.snapshots` | 全テーブルの写し（毎日・切り替えのとき・全体を戻す直前・ファイルを読み込む直前） | ある時点に全体を戻す |
| `public.user_data` | 切り替える前の JSON（1行）。書き込みは止めている | 旧版のアプリに戻すとき用。片付けの2回目で消す |
| `private.archive_user_data` | 切り替える前の JSON の複製と履歴 | 経緯の記録 |
| `private.share_codes` | 共有コード（1人1つ。16桁）と、共有で見せる名前（1〜20文字） | 相手に渡して、カレンダーの共有を申請してもらう（D39） |
| `private.calendar_shares` | 見せる人・見る人・承認済みか・見る人が付けた呼び名 | 承認された相手にだけ、予定とシフトを返す（D39） |
| `public.push_subscriptions` | 通知（Web Push）の購読情報（端末ごとに1行。送り先・暗号の鍵・端末の名前） | 朝の通知を送る（D36）。端末に結び付く情報なので、**毎日の写し・読み込み・行の履歴には入れない**（バックアップに含めない。戻したら、端末で通知を登録し直す）。登録は関数 `register_push_subscription` だけ（同じ端末を別の人が登録したら付け替える）。アプリは自分の行を読む・消すだけ |
| `public.weekly_reviews` | 週1回のふりかえりの、Claude が書いた文（D49 の段階2）。週の月曜（`week_start`）・文（3000字まで）。1人・1週に1行 | 書けるのは Claude だけ（RLS で `request_client_kind() = 'claude'`。Muse は `guard_client_write` でも止まる）。アプリは読むだけで、ポップアップでこの文を先に出す。数字から作り直せる読むための文なので、**写し・読み込み・行の履歴・`apply_op` には入れない** |
| `public.proposals` | Muse・Claude からの提案（予定・タスクの追加、カードの引き落とし額・給料の実額の確定、家計簿の記録の追加・明細で置き換え〈D52〉）。出どころ・中身（`payload`）・相手のメモ・状態（承認待ち・承認済み・却下）・承認の結果 | Muse の書き込みの代わり（D46）。足すのは関数 `propose` だけ（承認待ちは50件まで）、承認・却下は関数 `decide_proposal` だけ（アプリのログインだけが呼べる）。承認すると、`payload` の決まった項目から変更を作り、アプリと同じ `apply_op` で保存し、同じ取引で「承認済み」にする（二重に保存されない）。一時的なものなので、**毎日の写し・読み込み・行の履歴には入れない**。明細の行（`payload` の `statement_ref`）は1回しか提案できない（却下したものも。一意の索引）。「明細で置き換え」は、承認のときに置き換える（`p_mode` = `replace`）か別に足す（`add`）かを選ぶ（D52） |
| `private.push_cron` | 朝の通知を呼ぶ設定（1行）。送り先の URL（空なら送らない）と、`push` 関数との合言葉 | `pg_cron` の `push-daily`（毎日 23:00 UTC ＝ 日本時間の朝8:00）が、`pg_net` で関数を呼ぶ（D36）。合言葉は DB ごとにランダムで、アプリは読めない |

**会社のカレンダー（D55。2026-12-21）**: 会社の会議は `plans` に入れず、見るだけの写しとして別の表に持つ。

| テーブル | 中身 | 使いみち |
|---|---|---|
| `public.calendars` | 会社のカレンダー。名前（1〜20文字）・色・画面に出すか（`visible`）・保存する範囲（`store_level`）・AI に見せる範囲（`ai_level`）・結び付けたバイト先（`job_id`）。範囲は `title`（短い名前まで）か `busy`（予定ありだけ。既定）。保存しない名前を AI に見せる組み合わせは作れない。`covered`（とびとびの期間）は、写しを入れ替えた日。予定が1件もない日も含み、90日より前は写しと一緒に外す | 直接読み書きできるのはアプリの本人だけ（RLS で `request_client_kind() = 'app'`） |
| `public.calendar_events` | 会社の予定の写し。1行は1日の中だけ（日をまたぐ・何日もある予定は、日ごとに分ける）。日付・始まり・終わり（両方空なら終日。`24:00` まで）・名前（40文字まで。空なら「予定あり」） | 同じ。参加者・場所・説明・URL の列は持たない。90日より前は `pg_cron` の `purge-calendar-events` が毎日消す |
| `private.paste_codes` | 会社の PC から予定を貼るための番号。1人1行（新しい番号を出すと、前の番号は使えない）。入れ先・番号の SHA-256・期限（10分）・使った時刻と結果・番号ごとの印（`issue_id`。出すたびに変わる、でたらめな値。アプリが自分の出した番号かを見分ける） | だれも直接は使えない。下の4つの関数だけが読み書きする。番号そのものは残さない |

- 写しは、関数 `replace_calendar_events` で期間ごとに丸ごと入れ替える（1つの取引。期間の外が1件でも混ざれば、何も変えない）
- AI（Claude・JARVIS・Muse）が読めるのは、関数 `calendar_events_for_ai` が `ai_level` で絞ったものだけ。まだ入っていないカレンダーと日（`missing`。1度でも入れたカレンダーだけ）も一緒に返す
- 会社の PC のページ（ログインなし）は、番号の関数だけを使う。`create_paste_code`・`get_paste_code_status` はアプリの本人だけ（AI は不可）、`open_paste_code`（入れ先の名前と保存する範囲）・`paste_calendar_events`（番号を使い切って、期間を入れ替える。62日まで・31日前から366日後まで）は**ログインなし（`anon`）だけ**。`anon` に表の権限は1つも与えない。番号が違う・切れた・使った、は同じ誤り（`MP001`）にする
- 番号の入り口を閉じるとき: `revoke execute on function public.open_paste_code(text), public.paste_calendar_events(text, date, date, jsonb) from anon;`（アプリの中の貼り付けは残る）
- 予定ありだけのカレンダーの名前は、トリガーが空にする。あとから予定ありだけに変えたときも、入っている名前を同じ取引で消す
- **`apply_op`・行の履歴・毎日の写し・書き出しと読み込みには入れない**。消した会議の名前が履歴やバックアップに残るのと、写しから戻したときに AI への範囲が前の広い設定に戻るのを防ぐため

カレンダーの共有（D39）の2つの表は、アプリが直接は読み書きできず、関数（`get_my_share_code`・`get_my_share_name`・`set_my_share_name`・`request_calendar_share`・`list_calendar_shares`・`respond_calendar_share`・`revoke_calendar_share`・`shared_calendar` など）だけを通す。`shared_calendar` が返すのは、承認済みの相手の予定（id・タイトル・日付・時刻・色）とシフト（id・日付・時刻・バイト先の名前）だけで、予算・カード・メモ・時給などは返さない。

**作成元（D46。2026-12-04）**: `plans`・`tasks`・`shifts`・`card_bill_actuals`・`salary_actuals` に `created_via`（空＝アプリ・`claude`＝Claude・`muse`＝Muse の提案を承認したもの・`claude_proposal`＝Claude の提案を承認したもの（2026-12-10））。入れるときにトリガー `set_created_via` が決め、あとから変えられない（Claude が送ってきた値は使わず `claude` にする。アプリが送ってきた値は、写しからの読み込みで消えないよう、そのまま残す）。あわせて `updated_via`（最後に変えたのはだれか。Claude なら `claude`、提案の承認なら `muse`・`claude_proposal`（提案の出どころで分ける）、アプリなら空）。画面では、最後に変えたのが Claude・Muse ならそちら（「Claude が変更」「Muse の提案で確定」「Claude の提案で確定」など）、そうでなければ作成元（「Claude が追加」「Muse の提案」）を小さく出す。

**つなぎ先ごとの書き込みの制限（D46。2026-12-04）**: `public` の全テーブルと、`private.share_codes`・`private.calendar_shares` に、文ごとのトリガー `guard_client_write` を付けている。トークンの `client_id` から出どころ（`private.request_client_kind()`。`app`＝アプリのログイン・サーバーの処理／`claude`＝戻り先が claude.ai だけの OAuth クライアント／`other`＝それ以外）を見て、`other`（Muse など）の書き込みを止める（直接・`apply_op`・定義者権限の関数のどれでも）。読むのは止めない。**テーブルを足したら、このトリガーも付ける**（`supabase/tests/database/18_client_write_guard.test.sql` が、付け忘れを見つける）。

90日より古い履歴・操作の記録・毎日の写しは、pg_cron が毎日消す。戻し方は [RESTORE.md](RESTORE.md)。
