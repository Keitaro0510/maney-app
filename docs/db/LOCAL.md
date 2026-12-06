# ローカルで DB を動かす

本番の DB（Supabase）を触らずに、PC の中に同じ構成の Supabase を立てて、マイグレーションとテストを試す。
設定は `supabase/config.toml`、マイグレーションは `supabase/migrations/`、テストは `supabase/tests/` にある。

## 準備（1回だけ）

1. WSL を入れる。管理者の PowerShell で次を実行し、PC を再起動する

   ```powershell
   wsl --install --no-distribution
   ```

2. Docker Desktop を起動する（タスクバーにクジラのアイコンが出て、「Engine running」になるまで待つ）

Supabase の CLI は `npx` で動かすので、インストールはいらない。初回の `start` は数GBのダウンロードがあり、時間がかかる。

## 使い方

```bash
# 起動（Docker Desktop が動いている状態で）
npx supabase start

# マイグレーションを最初から流し直す（DB を空にしてから、supabase/migrations/ を順に適用する）
npx supabase db reset

# テストを実行する
npx supabase test db

# 止める
npx supabase stop
```

`start` のあとに表示される `Studio URL`（http://127.0.0.1:54323）をブラウザで開くと、テーブルの中身を見られる。

## CLI が動かないとき（Docker だけで DB のテストを流す）

2026-10-31 に、ある Windows の PC で、アプリケーション制御（スマート アプリ コントロールなど）が `supabase.exe` を止め、`npx supabase start` が `spawn UNKNOWN` で失敗した（PowerShell では「アプリケーション制御ポリシーによってこのファイルがブロックされました」）。2026-11-02 に確かめたところ、`npx supabase start` が動く PC もある（止まるかは PC による）。止まるときは、パソコンのセキュリティの設定は変えずに次のやり方を使う。

```bash
# Docker Desktop が動いている状態で（Git Bash などの bash から）
bash scripts/db-test-docker.sh            # 全部のマイグレーションを流してから、全部のテストを流す
bash scripts/db-test-docker.sh 05_tasks   # 名前に 05_tasks を含むテストだけ
```

- Supabase と同じ Postgres のイメージ（`public.ecr.aws/supabase/postgres`）を Docker で立て、`supabase/migrations/` を古い順に流し、`supabase/tests/database/` のテストを `psql` で流す。終わったらコンテナを消す
- イメージの `auth.uid()` は古い書き方なので、本物の Supabase（認証のサービスが作り直したあと）と同じ形に置き換えてから流す
- DB の中だけを試すので、API（PostgREST・認証）が要る `tests/integration` は流せない

- `supabase/tests/database/*.test.sql` に pgTAP で書く。1つのファイルは `begin;` で始めて `rollback;` で終わるので、テストのデータは残らない
- ログインしたユーザーとして動かすときは、`set local role authenticated;` と `request.jwt.claims` を設定する（`01_tables.test.sql` を参照）
- リポジトリは公開しているので、本番のデータはテストに使わない。架空のデータを作る

## アプリのテスト（Node）

`src/` のデータの層（`data.ts`）・計算（`money.ts`・`ledger.ts`・`settings.ts` など）は、Node だけでテストできる。Node は `.ts` の型を消してそのまま読む（D17）ので、Node.js 24 が要る（22.18 より古いと読めない）。

```bash
node --test "tests/*.test.mjs"
```

このテストは、PR を出したときと main に入ったときに、GitHub Actions でも自動で動く（[`.github/workflows/test.yml`](../../.github/workflows/test.yml)）。ローカルの Supabase が要るテストは、まだ CI では動かさない。

テストのデータ（`tests/fixtures/compat-fixture.json`）は、ローカルの Supabase で作った「テーブルの行」と「DB の逆の変換（`private.export_to_user_data`）の結果」。家計簿の表示（`tests/ledger.test.mjs`）は、この逆の変換の結果と比べる。DB の変換を変えたら、ローカルの Supabase でテストのデータを作り直す（ファイルの名前は、互換層があったころのまま）。

```bash
docker exec -i supabase_db_maney-app psql -U postgres -q -At -v ON_ERROR_STOP=1 < tests/fixtures/compat_fixture.sql > tests/fixtures/compat-fixture.json
```

## 結合テスト（保存を本物の DB に通す）

保存の流れを、ローカルの Supabase で実際に通すテスト（2台の端末の競合など）もある。ローカルの Supabase を起動してから実行する。

```bash
npm run test:integration
```

- 接続先は `scripts/local-supabase.mjs` が `npx supabase status` から読んで入れる。読めなければ（立てていない・Docker が動いていない）失敗する（黙って飛ばさない。D19）
- CI（`.github/workflows/test.yml` の「結合テスト」）でも、PR のたびに空の DB から立てて流す。Supabase CLI の版は `package.json` で固定している

- API（PostgREST・認証）が要るので、`npx supabase start` で立てた Supabase が要る。上の「CLI が動かないとき」の Docker だけのやり方（`scripts/db-test-docker.sh`）では流せない
- `supabase.exe` がアプリケーション制御で止まる PC では、このテストは流せない（上の「CLI が動かないとき」）。止まらない PC では、Docker Desktop を起動して `npx supabase start` すれば流せる（2026-11-02 に Windows で 7 件通った）
- 前に立てた Docker のデータが古いと `Could not find the table` で落ちる。そのときは `npx supabase migration up` で新しいマイグレーションを当ててから流す
- `data`・`compat` を `src/` の TypeScript に移したあと（#92・#93）も通ることを確かめた（2026-11-02）

## 画面をローカルの Supabase につないで確かめる（D19）

本番のデータに書き込まずに、本物の保存の流れをブラウザで確かめる。ローカルの Supabase を立ててから（上の「起動」）:

```bash
npm run preview:local   # 公開と同じ形でビルドし（_site_local）、http://127.0.0.1:8765/ で開く
npm run dev:local       # 手元の開発用（npm run dev のローカル版）
```

- 接続先は環境変数 `MANEY_TARGET`（`prod`・`local`）で決まる。ビルドは指定しないと止まる。`npm run dev` は、指定しなければ今までどおり本番につなぐ
- ローカルにつなぐと、ログイン画面に**メールとパスワードのログイン**が出る（本番のビルドには入らない。公開の手順が確かめる）。テスト用のアカウントは、メール `local-dev@example.test`・パスワード `local-dev-password`（ローカルの Supabase の中だけ）。ないときは「作ってログイン」で作る
- 端末の保存場所は本番と分けてある（`maney:local:`・`money-app-auth-local`）。同じ 127.0.0.1:8765 で開いても、本番のログインや送信待ちと混ざらない
- ローカルにつなぐときは Service Worker を登録しない。前に本番のビルドを開いて登録したままだと、古いビルドが出ることがある。そのときは開発者ツールの Application → Service workers で Unregister し、読み込み直す
- 保存した行は `docker exec supabase_db_maney-app psql -U postgres -c "select * from public.ledger_entries"` などで見られる（Studio でもよい）

## 画面を比べる（D20）

画面を `src/` に移す PR が、表示を変えていないことを確かめる。ローカルの Supabase を立ててから:

```bash
npx playwright install chromium            # 初回だけ（ブラウザを入れる）
npm run test:screens                       # 基準と比べる
npm run test:screens -- --update-snapshots # 表示をわざと変えたときに、基準を作り直す（差分を PR で見る）
```

- テスト用のユーザー（`screens@example.test`）を毎回作り直し、`tests/screens/seed.sql` の架空のデータを入れる。今日は 2026-11-12 10:00 に固定
- 画面の写真の基準は OS ごと（`*-win32.png`・`*-linux.png`）。Linux の写真は CI でしか撮れない。違ったときは、CI の成果物（`screens-results`）に写真と差分が残る
- 違いを見るには `npx playwright show-report`（CI の成果物の `playwright-report` も同じ形）

## 本番に適用する

テストが通ったマイグレーションだけを、本番に適用する。今は Supabase MCP の `apply_migration` を使っている。

- `apply_migration` は、実行した時刻をバージョンとして記録する。適用したら、`supabase_migrations.schema_migrations` の `version` をファイル名の数字に直す（リポジトリと本番の記録を合わせる）
- 本番に適用したマイグレーションのファイルは、あとから書き換えない。直すときは新しいマイグレーションを足す
- 適用したら、Supabase の Advisors（セキュリティ・パフォーマンス）を確かめる
