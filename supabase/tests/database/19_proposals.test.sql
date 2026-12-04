-- 提案と承認・作成元（Issue #238・D46）のテスト:
-- Muse は提案だけ足せる・承認はアプリだけ・承認で apply_op により保存（作成元 muse）・二重に承認されない・却下・上限・Claude の作成元
-- 実行: npx supabase test db
begin;
create extension if not exists pgtap with schema extensions;
select plan(30);

insert into auth.users (id, email) values ('a0000000-0000-4000-8000-000000000001', 'a@example.com');
insert into auth.oauth_clients (id, registration_type, redirect_uris, grant_types, client_name, client_type, token_endpoint_auth_method) values
  ('c1000000-0000-4000-8000-000000000001', 'dynamic', 'https://claude.ai/api/mcp/auth_callback', 'authorization_code', 'Claude', 'public', 'none'),
  ('c2000000-0000-4000-8000-000000000001', 'dynamic', 'https://keitaro0510.github.io/maney-app/oauth-code.html', 'authorization_code', 'Muse', 'public', 'none');
insert into public.cards (id, user_id, name, close_day, bill_day, position) values
  ('d0000000-0000-4000-8000-000000000001', 'a0000000-0000-4000-8000-000000000001', 'PayPayカード', 31, 27, 0);
insert into public.jobs (id, user_id, name, color, wage, position) values
  ('e0000000-0000-4000-8000-000000000001', 'a0000000-0000-4000-8000-000000000001', 'カフェ', 'blue', 1200, 0);
insert into public.card_bill_actuals (id, user_id, card_id, bill_month, actual_amount, estimated_amount, position) values
  ('f0000000-0000-4000-8000-000000000001', 'a0000000-0000-4000-8000-000000000001', 'd0000000-0000-4000-8000-000000000001', '2026-11-01', 1000, 900, 0);

-- ============================================================
-- 構造（4）
-- ============================================================
select has_table('public', 'proposals', 'proposals がある');
select ok((select relrowsecurity from pg_class where oid = 'public.proposals'::regclass), 'RLS が有効');
select ok(
  not has_table_privilege('authenticated', 'public.proposals', 'insert, delete')
  and has_table_privilege('authenticated', 'public.proposals', 'select'),
  'ログインした人は、直接は足せない・消せない（足すのは propose だけ）');
select is(
  (select count(*)::int from information_schema.columns where table_schema = 'public' and column_name = 'created_via'
     and table_name in ('plans', 'tasks', 'shifts', 'card_bill_actuals', 'salary_actuals')),
  5, '予定・タスク・シフト・引き落とし額・給料の実額に created_via がある');

-- ============================================================
-- Muse は提案だけ（6）
-- ============================================================
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"a0000000-0000-4000-8000-000000000001","role":"authenticated","client_id":"c2000000-0000-4000-8000-000000000001"}', true);
select lives_ok(
  $$ select public.propose('plan', '{"title":"サッカー観戦","start_date":"2026-12-12","start_time":"19:00","end_time":"21:00"}', '試合があります') $$,
  'Muse は予定を提案できる');
select is((select source || ':' || client_name || ':' || status from public.proposals), 'muse:Muse:pending', '出どころは muse、承認待ち');
select throws_ok($$ select public.propose('ledger', '{}') $$, '22023', null, '決まった種類のほかは提案できない（家計簿の記録は対象外）');
select throws_ok($$ select public.decide_proposal((select id from public.proposals limit 1), true) $$, '42501', null, 'Muse は承認できない');
select throws_ok($$ update public.proposals set status = 'approved' $$, '42501', null, 'Muse は提案の状態を直接変えられない');
select throws_ok($$ insert into public.plans (user_id, title, start_date, end_date) values ('a0000000-0000-4000-8000-000000000001', 'x', '2026-12-12', '2026-12-12') $$,
  '42501', null, 'Muse は予定を直接は足せない（今まで通り）');

-- ============================================================
-- Claude も承認はできない（1）
-- ============================================================
select set_config('request.jwt.claims', '{"sub":"a0000000-0000-4000-8000-000000000001","role":"authenticated","client_id":"c1000000-0000-4000-8000-000000000001"}', true);
select throws_ok($$ select public.decide_proposal((select id from public.proposals limit 1), true) $$, '42501', null, 'Claude も承認できない（承認はアプリだけ）');

-- ============================================================
-- アプリで承認する（5）
-- ============================================================
select set_config('request.jwt.claims', '{"sub":"a0000000-0000-4000-8000-000000000001","role":"authenticated"}', true);
select is(public.decide_proposal((select id from public.proposals where kind = 'plan'), true) ->> 'status', 'applied', 'アプリで承認すると保存される');
select is(
  (select title || ' ' || start_date || ' ' || start_time || ' ' || created_via || ' ' || color from public.plans),
  'サッカー観戦 2026-12-12 19:00:00 muse pink', '予定が入り、作成元は muse');
select is((select status from public.proposals where kind = 'plan'), 'approved', '提案は承認済みになる');
select is(public.decide_proposal((select id from public.proposals where kind = 'plan'), true) ->> 'status', 'already', 'もう一度承認しても、二重には入らない');
select is((select count(*)::int from public.plans), 1, '予定は1つだけ');

-- ============================================================
-- 引き落とし額・給料の実額（4）
-- ============================================================
select set_config('request.jwt.claims', '{"sub":"a0000000-0000-4000-8000-000000000001","role":"authenticated","client_id":"c2000000-0000-4000-8000-000000000001"}', true);
select public.propose('card_bill_actual', '{"card_id":"d0000000-0000-4000-8000-000000000001","bill_month":"2026-11-01","actual_amount":1234,"estimated_amount":900}');
select public.propose('salary_actual', '{"job_id":"e0000000-0000-4000-8000-000000000001","pay_month":"2026-12-01","actual_amount":45678,"estimated_amount":45600,"paid_on":"2026-12-25"}');
select public.propose('task', '{"title":"チケットを取る","due_date":"2026-12-10"}');
select set_config('request.jwt.claims', '{"sub":"a0000000-0000-4000-8000-000000000001","role":"authenticated"}', true);
select is(public.decide_proposal((select id from public.proposals where kind = 'card_bill_actual'), true) ->> 'status', 'applied', '引き落とし額の確定を承認できる');
select is((select actual_amount from public.card_bill_actuals where bill_month = '2026-11-01'), 1234, 'すでにある月は、実額を書き換える');
select is((select coalesce(created_via, 'app') || ' ' || updated_via from public.card_bill_actuals where bill_month = '2026-11-01'), 'app muse',
  '上書きでは、作成元（アプリ）は残し、最後に変えたのは muse になる');
select is(public.decide_proposal((select id from public.proposals where kind = 'salary_actual'), true) ->> 'status', 'applied', '給料の実額を承認できる');
select is((select actual_amount || ' ' || paid_on || ' ' || created_via from public.salary_actuals), '45678 2026-12-25 muse', '給料の実額が入り、作成元は muse');

-- ============================================================
-- 却下・作成元・上限（4）
-- ============================================================
select is(public.decide_proposal((select id from public.proposals where kind = 'task'), false) ->> 'status', 'rejected', '却下できる');
select is((select count(*)::int from public.tasks), 0, '却下したタスクは入らない');
select set_config('request.jwt.claims', '{"sub":"a0000000-0000-4000-8000-000000000001","role":"authenticated","client_id":"c1000000-0000-4000-8000-000000000001"}', true);
select is(
  public.apply_op($j${"id": "0e000000-0000-4000-8000-000000001901", "epoch": 1, "changes": [
    {"table": "tasks", "action": "insert", "id": "a0000000-0000-4000-8000-000000001911", "row": {"title": "Claude のタスク", "created_via": "muse"}}]}$j$) ->> 'status',
  'applied', 'Claude はタスクを足せる');
select is((select created_via from public.tasks), 'claude', 'Claude が足したものは、送ってきた値にかかわらず claude');

-- 同じ値で承認しても、確定額で確かめた印（updated_via = muse）を付ける。アプリで変えると、印は消える（5）
select set_config('request.jwt.claims', '{"sub":"a0000000-0000-4000-8000-000000000001","role":"authenticated"}', true);
update public.card_bill_actuals set actual_amount = 1234 where bill_month = '2026-11-01';
select is((select updated_via from public.card_bill_actuals where bill_month = '2026-11-01'), null, 'アプリで変えると、最後に変えたのはアプリ（null）');
select set_config('request.jwt.claims', '{"sub":"a0000000-0000-4000-8000-000000000001","role":"authenticated","client_id":"c2000000-0000-4000-8000-000000000001"}', true);
select public.propose('card_bill_actual', '{"card_id":"d0000000-0000-4000-8000-000000000001","bill_month":"2026-11-01","actual_amount":1234,"estimated_amount":900}');
select set_config('request.jwt.claims', '{"sub":"a0000000-0000-4000-8000-000000000001","role":"authenticated"}', true);
select is(public.decide_proposal((select id from public.proposals where kind = 'card_bill_actual' and status = 'pending'), true) ->> 'status', 'applied', '同じ値でも承認できる');
select is((select actual_amount || ' ' || updated_via from public.card_bill_actuals where bill_month = '2026-11-01'), '1234 muse', '同じ値で承認しても、muse の印が付く');
select is((select created_via || ' ' || updated_via from public.salary_actuals), 'muse muse', '承認で入れたものは、作成元も最後に変えたのも muse');
select set_config('request.jwt.claims', '{"sub":"a0000000-0000-4000-8000-000000000001","role":"authenticated","client_id":"c1000000-0000-4000-8000-000000000001"}', true);
update public.tasks set title = 'Claude が変えた' where title = 'Claude のタスク';
select is((select created_via || ' ' || updated_via from public.tasks), 'claude claude', 'Claude が変えると、最後に変えたのは claude');

select * from finish();
rollback;
