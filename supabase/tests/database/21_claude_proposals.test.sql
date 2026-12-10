-- Claude からの提案（D46 の決め直し。20261210090000_claude_proposals.sql）のテスト:
-- Claude も提案できる・承認はアプリだけ・承認したものの印は claude_proposal（Claude の直接の claude・Muse の muse と分ける）・
-- Claude も Muse も提案の表を直接は書き換えられない
-- 実行: npx supabase test db
begin;
create extension if not exists pgtap with schema extensions;
select plan(13);

insert into auth.users (id, email) values ('a0000000-0000-4000-8000-000000000001', 'a@example.com');
insert into auth.oauth_clients (id, registration_type, redirect_uris, grant_types, client_name, client_type, token_endpoint_auth_method) values
  ('c1000000-0000-4000-8000-000000000001', 'dynamic', 'https://claude.ai/api/mcp/auth_callback', 'authorization_code', 'Claude', 'public', 'none'),
  ('c2000000-0000-4000-8000-000000000001', 'dynamic', 'https://keitaro0510.github.io/maney-app/oauth-code.html', 'authorization_code', 'Muse', 'public', 'none');
insert into public.cards (id, user_id, name, close_day, bill_day, position) values
  ('d0000000-0000-4000-8000-000000000001', 'a0000000-0000-4000-8000-000000000001', 'PayPayカード', 31, 27, 0);
insert into public.card_bill_actuals (id, user_id, card_id, bill_month, actual_amount, estimated_amount, position) values
  ('f0000000-0000-4000-8000-000000000001', 'a0000000-0000-4000-8000-000000000001', 'd0000000-0000-4000-8000-000000000001', '2026-11-01', 1000, 900, 0);

set local role authenticated;

-- ============================================================
-- Claude は提案できるが、承認・状態の書き換えはできない（5）
-- ============================================================
select set_config('request.jwt.claims', '{"sub":"a0000000-0000-4000-8000-000000000001","role":"authenticated","client_id":"c1000000-0000-4000-8000-000000000001"}', true);
select lives_ok(
  $$ select public.propose('card_bill_actual', '{"card_id":"d0000000-0000-4000-8000-000000000001","bill_month":"2026-11-01","actual_amount":38723,"estimated_amount":900}', 'マネーフォワードの請求額') $$,
  'Claude は引き落とし額の確定を提案できる');
select is((select source || ':' || client_name || ':' || status from public.proposals), 'claude:Claude:pending', '出どころは claude、承認待ち');
select is((select actual_amount from public.card_bill_actuals), 1000, '提案だけでは、実額は変わらない');
select throws_ok($$ select public.decide_proposal((select id from public.proposals limit 1), true) $$, '42501', null, 'Claude は承認できない');
select throws_ok($$ update public.proposals set status = 'approved' $$, '42501', null, 'Claude は提案の状態を直接変えられない');

-- ============================================================
-- アプリで承認すると、印は claude_proposal（4）
-- ============================================================
select set_config('request.jwt.claims', '{"sub":"a0000000-0000-4000-8000-000000000001","role":"authenticated"}', true);
select is(public.decide_proposal((select id from public.proposals limit 1), true) ->> 'status', 'applied', 'アプリで承認すると保存される');
select is((select actual_amount || ' ' || coalesce(created_via, 'app') || ' ' || updated_via from public.card_bill_actuals),
  '38723 app claude_proposal', '実額が変わり、最後に変えたのは claude_proposal（作成元のアプリは残る）');

select set_config('request.jwt.claims', '{"sub":"a0000000-0000-4000-8000-000000000001","role":"authenticated","client_id":"c1000000-0000-4000-8000-000000000001"}', true);
select public.propose('plan', '{"title":"Claude の提案の予定","start_date":"2026-12-20"}');
select set_config('request.jwt.claims', '{"sub":"a0000000-0000-4000-8000-000000000001","role":"authenticated"}', true);
select is(public.decide_proposal((select id from public.proposals where kind = 'plan'), true) ->> 'status', 'applied', '予定の提案も承認できる');
select is((select created_via || ' ' || updated_via from public.plans), 'claude_proposal claude_proposal', '承認で入った予定は、作成元も claude_proposal');

-- ============================================================
-- Claude が直接書いたものは今まで通り claude。Muse の提案は今まで通り muse（3）
-- ============================================================
select set_config('request.jwt.claims', '{"sub":"a0000000-0000-4000-8000-000000000001","role":"authenticated","client_id":"c1000000-0000-4000-8000-000000000001"}', true);
update public.plans set title = 'Claude が直接変えた';
select is((select created_via || ' ' || updated_via from public.plans), 'claude_proposal claude', 'Claude が直接変えると claude（作成元は変わらない）');
select set_config('request.jwt.claims', '{"sub":"a0000000-0000-4000-8000-000000000001","role":"authenticated","client_id":"c2000000-0000-4000-8000-000000000001"}', true);
select public.propose('card_bill_actual', '{"card_id":"d0000000-0000-4000-8000-000000000001","bill_month":"2026-11-01","actual_amount":38800,"estimated_amount":900}');
select set_config('request.jwt.claims', '{"sub":"a0000000-0000-4000-8000-000000000001","role":"authenticated"}', true);
select is(public.decide_proposal((select id from public.proposals where source = 'muse'), true) ->> 'status', 'applied', 'Muse の提案も承認できる');
select is((select updated_via from public.card_bill_actuals), 'muse', 'Muse の提案は muse のまま');

-- ============================================================
-- 印の値の制限（1）。アプリでも、決まった値のほかは入らない
-- ============================================================
select throws_ok($$ insert into public.plans (user_id, title, start_date, end_date, color, created_via) values ('a0000000-0000-4000-8000-000000000001', 'x', '2026-12-21', '2026-12-21', 'pink', 'someone') $$,
  '23514', null, '決まった値のほかは入らない');

select * from finish();
rollback;
