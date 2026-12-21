-- 週1回のふりかえりの、Claude が書いた文（20261207090000_weekly_reviews.sql。D49 の段階2）
-- 書けるのは Claude だけ。アプリと Muse は読むだけ。本人の行だけ読める。1週に1行で、書き直しは上書き
begin;
create extension if not exists pgtap with schema extensions;
select plan(12);

insert into auth.users (id, email) values
  ('a0000000-0000-4000-8000-000000000001', 'a@example.com'),
  ('b0000000-0000-4000-8000-000000000001', 'b@example.com');
insert into auth.oauth_clients (id, registration_type, redirect_uris, grant_types, client_name, client_type, token_endpoint_auth_method) values
  ('c1000000-0000-4000-8000-000000000001', 'dynamic', 'https://claude.ai/api/mcp/auth_callback', 'authorization_code,refresh_token', 'Claude', 'public', 'none'),
  ('c2000000-0000-4000-8000-000000000001', 'dynamic', 'https://keitaro0510.github.io/maney-app/oauth-code.html', 'authorization_code,refresh_token', 'Muse', 'public', 'none');

set local role authenticated;

-- Claude は書ける・書き直せる（4）
select set_config('request.jwt.claims', '{"sub":"a0000000-0000-4000-8000-000000000001","role":"authenticated","client_id":"c1000000-0000-4000-8000-000000000001"}', true);
select lives_ok($$ insert into public.weekly_reviews (week_start, body) values ('2026-11-30', '先週は週末が多めでした') $$, 'Claude は入れられる');
select lives_ok(
  $$ insert into public.weekly_reviews (week_start, body) values ('2026-11-30', '書き直した文')
     on conflict (user_id, week_start) do update set body = excluded.body $$,
  'Claude は同じ週を書き直せる（上書き）');
select is((select body from public.weekly_reviews where week_start = '2026-11-30'), '書き直した文', '1週に1行で、上書きされた');
select is((select user_id from public.weekly_reviews where week_start = '2026-11-30'), 'a0000000-0000-4000-8000-000000000001'::uuid, '自分の行として入る');

-- 形の決まり（2）
select throws_ok($$ insert into public.weekly_reviews (week_start, body) values ('2026-12-01', '火曜') $$, '23514', null, '週の始まりは月曜だけ');
select throws_ok($$ insert into public.weekly_reviews (week_start, body) values ('2026-12-07', '   ') $$, '23514', null, '空の文は入れられない');

-- アプリは読むだけ（3）
select set_config('request.jwt.claims', '{"sub":"a0000000-0000-4000-8000-000000000001","role":"authenticated"}', true);
select is((select count(*)::int from public.weekly_reviews), 1, 'アプリは読める');
select throws_ok($$ insert into public.weekly_reviews (week_start, body) values ('2026-12-07', 'アプリ') $$, '42501', null, 'アプリは入れられない');
update public.weekly_reviews set body = 'アプリが変えた';
select is((select body from public.weekly_reviews), '書き直した文', 'アプリは書き直せない（行が見えても変わらない）');

-- Muse は読むだけ（1）
select set_config('request.jwt.claims', '{"sub":"a0000000-0000-4000-8000-000000000001","role":"authenticated","client_id":"c2000000-0000-4000-8000-000000000001"}', true);
select throws_ok($$ insert into public.weekly_reviews (week_start, body) values ('2026-12-07', 'Muse') $$, '42501', null, 'Muse は入れられない');

-- ほかの人の行は見えない・書き直せない（2）
select set_config('request.jwt.claims', '{"sub":"b0000000-0000-4000-8000-000000000001","role":"authenticated","client_id":"c1000000-0000-4000-8000-000000000001"}', true);
select is((select count(*)::int from public.weekly_reviews), 0, 'ほかの人の行は見えない');
update public.weekly_reviews set body = 'ほかの人が変えた';
reset role;
select is((select body from public.weekly_reviews where user_id = 'a0000000-0000-4000-8000-000000000001'), '書き直した文', 'ほかの人は書き直せない');

select * from finish();
rollback;
