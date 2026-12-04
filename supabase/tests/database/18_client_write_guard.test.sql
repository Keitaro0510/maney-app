-- Claude 以外の MCP クライアント（Muse など）は読むだけ（Issue #238・D46）のテスト:
-- トリガーが全テーブルに付いている・出どころの見分け・other は直接も apply_op も定義者権限の関数も書けない・読むのはできる
-- 実行: npx supabase test db
begin;
create extension if not exists pgtap with schema extensions;
select plan(17);

insert into auth.users (id, email) values ('a0000000-0000-4000-8000-000000000001', 'a@example.com');
-- 戻り先が claude.ai のクライアント・アプリの「コードを表示するページ」のクライアント（Muse）・消したクライアント
insert into auth.oauth_clients (id, registration_type, redirect_uris, grant_types, client_name, client_type, token_endpoint_auth_method) values
  ('c1000000-0000-4000-8000-000000000001', 'dynamic', 'https://claude.ai/api/mcp/auth_callback', 'authorization_code,refresh_token', 'Claude', 'public', 'none'),
  ('c2000000-0000-4000-8000-000000000001', 'dynamic', 'https://keitaro0510.github.io/maney-app/oauth-code.html', 'authorization_code,refresh_token', 'Muse', 'public', 'none'),
  ('c3000000-0000-4000-8000-000000000001', 'dynamic', 'https://claude.ai/api/mcp/auth_callback,https://evil.example/cb', 'authorization_code', 'Claude?', 'public', 'none');
insert into auth.oauth_clients (id, registration_type, redirect_uris, grant_types, client_name, client_type, token_endpoint_auth_method, deleted_at) values
  ('c4000000-0000-4000-8000-000000000001', 'dynamic', 'https://claude.ai/api/mcp/auth_callback', 'authorization_code', 'Claude（消した）', 'public', 'none', now());

-- ============================================================
-- 付いているか（2）
-- ============================================================
select is(
  (select count(*)::int from pg_class c join pg_namespace n on n.oid = c.relnamespace
   where n.nspname = 'public' and c.relkind = 'r'
     and not exists (select 1 from pg_trigger t where t.tgrelid = c.oid and t.tgname = 'guard_client_write')),
  0, 'public のすべてのテーブルに guard_client_write が付いている（新しいテーブルにも付けること）');
select is(
  (select count(*)::int from pg_trigger where tgname = 'guard_client_write'
     and tgrelid in ('private.calendar_shares'::regclass, 'private.share_codes'::regclass)),
  2, 'カレンダーの共有の表（定義者権限の関数が書く）にも付いている');

-- ============================================================
-- 出どころの見分け（6）
-- ============================================================
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"a0000000-0000-4000-8000-000000000001","role":"authenticated"}', true);
select is(public.request_client_kind(), 'app', 'client_id がない（アプリのログイン）→ app');
select set_config('request.jwt.claims', '{"sub":"a0000000-0000-4000-8000-000000000001","role":"authenticated","client_id":"c1000000-0000-4000-8000-000000000001"}', true);
select is(public.request_client_kind(), 'claude', '戻り先が claude.ai だけ → claude');
select set_config('request.jwt.claims', '{"sub":"a0000000-0000-4000-8000-000000000001","role":"authenticated","client_id":"c3000000-0000-4000-8000-000000000001"}', true);
select is(public.request_client_kind(), 'other', '戻り先に claude.ai 以外が混ざる → other');
select set_config('request.jwt.claims', '{"sub":"a0000000-0000-4000-8000-000000000001","role":"authenticated","client_id":"c4000000-0000-4000-8000-000000000001"}', true);
select is(public.request_client_kind(), 'other', '消したクライアント → other');
select set_config('request.jwt.claims', '{"sub":"a0000000-0000-4000-8000-000000000001","role":"authenticated","client_id":"not-a-uuid"}', true);
select is(public.request_client_kind(), 'other', '形の違う client_id → other');
select set_config('request.jwt.claims', '{"sub":"a0000000-0000-4000-8000-000000000001","role":"authenticated","client_id":"c2000000-0000-4000-8000-000000000001"}', true);
select is(public.request_client_kind(), 'other', 'Muse（戻り先がアプリのページ）→ other');

-- ============================================================
-- other（Muse）は読むだけ（6）
-- ============================================================
select throws_ok(
  $$ insert into public.tasks (user_id, title) values ('a0000000-0000-4000-8000-000000000001', 'Muse が直接') $$,
  '42501', null, 'other は表に直接書けない');
select throws_ok(
  $$ select public.apply_op($j${"id": "0e000000-0000-4000-8000-000000001801", "epoch": 1, "changes": [
       {"table": "plans", "action": "insert", "id": "a0000000-0000-4000-8000-000000001811",
        "row": {"title": "Muse の予定", "start_date": "2026-12-10", "end_date": "2026-12-10"}}]}$j$) $$,
  '42501', null, 'other は apply_op でも書けない');
select throws_ok($$ select public.set_my_share_name('Muse') $$, '42501', null, 'other は定義者権限の関数（共有の名前）でも書けない');
select throws_ok($$ delete from public.tasks $$, '42501', null, 'other は消せない（0件でも止める）');
select lives_ok($$ select count(*) from public.plans $$, 'other は読める');
select is((select count(*)::int from public.tasks), 0, '書けなかったので、タスクはない');

-- ============================================================
-- Claude とアプリは、今まで通り書ける（3）
-- ============================================================
select set_config('request.jwt.claims', '{"sub":"a0000000-0000-4000-8000-000000000001","role":"authenticated","client_id":"c1000000-0000-4000-8000-000000000001"}', true);
select is(
  public.apply_op($j${"id": "0e000000-0000-4000-8000-000000001802", "epoch": 1, "changes": [
    {"table": "tasks", "action": "insert", "id": "a0000000-0000-4000-8000-000000001821", "row": {"title": "Claude のタスク"}}]}$j$) ->> 'status',
  'applied', 'Claude は apply_op で書ける');
select set_config('request.jwt.claims', '{"sub":"a0000000-0000-4000-8000-000000000001","role":"authenticated"}', true);
select is(
  public.apply_op($j${"id": "0e000000-0000-4000-8000-000000001803", "epoch": 1, "changes": [
    {"table": "tasks", "action": "insert", "id": "a0000000-0000-4000-8000-000000001822", "row": {"title": "アプリのタスク"}}]}$j$) ->> 'status',
  'applied', 'アプリは apply_op で書ける');
select is((select count(*)::int from public.tasks), 2, 'Claude とアプリのタスクが入った');

select * from finish();
rollback;
