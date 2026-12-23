-- 会社のカレンダーと、予定の写し（20261221120000_calendars.sql。D55）
-- 名前を残さない設定では残らない・AI は関数で絞った分だけ・期間ごとに丸ごと入れ替え・履歴とバックアップに入らない
begin;
create extension if not exists pgtap with schema extensions;
select plan(51);

insert into auth.users (id, email) values
  ('a0000000-0000-4000-8000-000000000001', 'a@example.com'),
  ('b0000000-0000-4000-8000-000000000001', 'b@example.com');
insert into auth.oauth_clients (id, registration_type, redirect_uris, grant_types, client_name, client_type, token_endpoint_auth_method) values
  ('c1000000-0000-4000-8000-000000000001', 'dynamic', 'https://claude.ai/api/mcp/auth_callback', 'authorization_code,refresh_token', 'Claude', 'public', 'none'),
  ('c2000000-0000-4000-8000-000000000001', 'dynamic', 'https://keitaro0510.github.io/maney-app/oauth-code.html', 'authorization_code,refresh_token', 'Muse', 'public', 'none');
insert into public.settings (user_id, base_date) values ('a0000000-0000-4000-8000-000000000001', '2026-12-01');
insert into public.jobs (id, user_id, name, color, wage) values
  ('b1000000-0000-4000-8000-000000000001', 'a0000000-0000-4000-8000-000000000001', '仕事A', 'blue', 1500);
-- b は a のカレンダーを見る許可をもらっている（D39）
insert into private.calendar_shares (owner_id, viewer_id, status, nickname) values
  ('a0000000-0000-4000-8000-000000000001', 'b0000000-0000-4000-8000-000000000001', 'approved', '相手');

-- ============================================================
-- アプリ: カレンダーを作る（6）
-- ============================================================
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"a0000000-0000-4000-8000-000000000001","role":"authenticated"}', true);
select lives_ok($$ insert into public.calendars (id, name, color, store_level, ai_level, job_id) values
  ('ca000000-0000-4000-8000-000000000001', '仕事A', 'blue', 'title', 'title', 'b1000000-0000-4000-8000-000000000001') $$, 'アプリは作れる');
select lives_ok($$ insert into public.calendars (id, name, color) values ('ca000000-0000-4000-8000-000000000002', '仕事B', 'green') $$, '範囲を省いて作れる');
select is((select store_level || '/' || ai_level from public.calendars where name = '仕事B'), 'busy/busy', '既定は予定ありだけ');
select throws_ok($$ insert into public.calendars (name, color, ai_level) values ('だめ', 'blue', 'title') $$, '23514', null, '保存しない名前を AI に見せる設定はできない');
select throws_ok($$ insert into public.calendars (name, color) values ('仕事A', 'blue') $$, '23505', null, '同じ名前は作れない');
select throws_ok($$ insert into public.calendars (name, color) values ('123456789012345678901', 'blue') $$, '23514', null, 'カレンダーの名前は20文字まで');

-- ============================================================
-- 写しの入れ替え（12）
-- ============================================================
select is(public.replace_calendar_events('ca000000-0000-4000-8000-000000000001', '2026-12-21', '2026-12-27',
  '[{"date":"2026-12-22","start_time":"11:00","end_time":"12:00","title":"定例"},{"date":"2026-12-22","start_time":"23:00","end_time":"24:00","title":"夜間"},{"date":"2026-12-23","title":"出張"}]'),
  '{"deleted":0,"inserted":3}'::jsonb, '入れられる（24時まで・終日も）');
select is((select end_time::text from public.calendar_events where title = '夜間'), '24:00:00', '24時に終わる予定は、24時のまま残る');
select is(public.replace_calendar_events('ca000000-0000-4000-8000-000000000002', '2026-12-21', '2026-12-27',
  '[{"date":"2026-12-22","start_time":"14:00","end_time":"15:00","title":"見せない名前"}]'), '{"deleted":0,"inserted":1}'::jsonb, '仕事Bに入れる');
select is((select title from public.calendar_events where calendar_id = 'ca000000-0000-4000-8000-000000000002'), null, '予定ありだけのカレンダーには、名前が残らない');
select throws_ok($$ select public.replace_calendar_events('ca000000-0000-4000-8000-000000000001', '2026-12-21', '2026-12-27',
  '[{"date":"2026-12-24","start_time":"10:00","end_time":"11:00","title":"中"},{"date":"2026-12-28","title":"外"}]') $$, '22023', null, '期間の外が混ざれば断る');
select is((select count(*)::int from public.calendar_events where calendar_id = 'ca000000-0000-4000-8000-000000000001'), 3, '断ったら元のまま');
select throws_ok($$ select public.replace_calendar_events('ca000000-0000-4000-8000-000000000001', '2026-12-21', '2026-12-27',
  '[{"date":"2026-12-24","start_time":"10:00","title":"終わりなし"}]') $$, '23514', null, '片方だけの時刻は断る');
select throws_ok($$ select public.replace_calendar_events('ca000000-0000-4000-8000-000000000001', '2026-12-21', '2026-12-27',
  '[{"date":"2026-12-24","start_time":"11:00","end_time":"10:00","title":"逆"}]') $$, '23514', null, '終わりが始まりより前なら断る');
select throws_ok($$ select public.replace_calendar_events('ca000000-0000-4000-8000-000000000001', '2026-12-21', '2026-12-27',
  jsonb_build_array(jsonb_build_object('date', '2026-12-24', 'title', repeat('あ', 41)))) $$, '23514', null, '名前は40文字まで');
select throws_ok($$ select public.replace_calendar_events('ca000000-0000-4000-8000-000000000001', '2026-12-21', '2026-12-27',
  (select jsonb_agg('{"date":"2026-12-24","title":"多い"}'::jsonb) from generate_series(1, 1001))) $$, '22023', null, '1回に1000件まで');
select throws_ok($$ select public.replace_calendar_events('ca000000-0000-4000-8000-000000000001', '2026-12-27', '2026-12-21', '[]') $$, '22023', null, '終わりの日が前なら断る');
select is((select count(*)::int from public.calendar_events), 4, '断ったものは、どれも残っていない');

-- ============================================================
-- Claude（10）
-- ============================================================
select set_config('request.jwt.claims', '{"sub":"a0000000-0000-4000-8000-000000000001","role":"authenticated","client_id":"c1000000-0000-4000-8000-000000000001"}', true);
select is((select count(*)::int from public.calendars), 0, 'Claude はカレンダーの表を直接読めない');
select is((select count(*)::int from public.calendar_events), 0, 'Claude は写しの表を直接読めない');
select throws_ok($$ insert into public.calendars (name, color) values ('Claude', 'blue') $$, '42501', null, 'Claude はカレンダーを作れない');
update public.calendars set store_level = 'title', ai_level = 'title';
select throws_ok($$ select public.replace_calendar_events('ca000000-0000-4000-8000-000000000001', '2026-12-21', '2026-12-27', '[]') $$, '42501', null, 'Claude は写しを入れ替えられない');
create temp table ai as select public.calendar_events_for_ai('2026-12-22', '2026-12-22') as v;
select is((select jsonb_array_length(v -> 'events') from ai), 3, 'その日の写しが、関数から返る');
select is((select jsonb_agg(e ->> 'title' order by e ->> 'start_time') from ai, jsonb_array_elements(v -> 'events') e where e ->> 'calendar' = '仕事A'),
  '["定例","夜間"]'::jsonb, '名前までのカレンダーは、名前も返る');
select is((select e -> 'title' from ai, jsonb_array_elements(v -> 'events') e where e ->> 'calendar' = '仕事B'), 'null'::jsonb, '予定ありだけのカレンダーは、名前が返らない');
select is((select v -> 'linked_job_ids' from ai), '["b1000000-0000-4000-8000-000000000001"]'::jsonb, '結び付けたバイト先が返る');
select is(public.calendar_events_for_ai('2026-12-25', '2026-12-25'),
  '{"events":[],"linked_job_ids":["b1000000-0000-4000-8000-000000000001"],"missing":[]}'::jsonb, '会議のない日でも、結び付けたバイト先は返る');
select throws_ok($$ select public.calendar_events_for_ai('2026-12-01', '2027-01-01') $$, '22023', null, '期間は31日まで');

-- ============================================================
-- Muse（3）
-- ============================================================
select set_config('request.jwt.claims', '{"sub":"a0000000-0000-4000-8000-000000000001","role":"authenticated","client_id":"c2000000-0000-4000-8000-000000000001"}', true);
select is((select count(*)::int from public.calendars) + (select count(*)::int from public.calendar_events), 0, 'Muse はどちらの表も直接読めない');
select is(jsonb_array_length(public.calendar_events_for_ai('2026-12-22', '2026-12-22') -> 'events'), 3, 'Muse にも、同じ関数で絞った分が返る');
select throws_ok($$ delete from public.calendar_events $$, '42501', null, 'Muse は消せない');

-- ============================================================
-- ほかの人（5）
-- ============================================================
select set_config('request.jwt.claims', '{"sub":"b0000000-0000-4000-8000-000000000001","role":"authenticated"}', true);
select is((select count(*)::int from public.calendars) + (select count(*)::int from public.calendar_events), 0, 'ほかの人には見えない');
select throws_ok($$ select public.replace_calendar_events('ca000000-0000-4000-8000-000000000001', '2026-12-21', '2026-12-27', '[]') $$, '42501', null, 'ほかの人のカレンダーは入れ替えられない');
select is(public.calendar_events_for_ai('2026-12-22', '2026-12-22'), '{"events":[],"linked_job_ids":[],"missing":[]}'::jsonb, 'ほかの人の写しは、関数からも返らない');
select is(public.shared_calendar('a0000000-0000-4000-8000-000000000001', '2026-12-01', '2026-12-31'), '{"plans":[],"shifts":[]}'::jsonb, '共有の相手に、会社の予定は出ない');
select ok(not has_table_privilege('anon', 'public.calendars', 'select') and not has_table_privilege('anon', 'public.calendar_events', 'select')
  and not has_function_privilege('anon', 'public.calendar_events_for_ai(date, date)', 'execute')
  and not has_function_privilege('anon', 'public.replace_calendar_events(uuid, date, date, jsonb)', 'execute'), 'ログインしていない人は、何も使えない');

-- ============================================================
-- 範囲を変える・空で入れ替える（6）
-- ============================================================
select set_config('request.jwt.claims', '{"sub":"a0000000-0000-4000-8000-000000000001","role":"authenticated"}', true);
select is((select store_level || '/' || ai_level from public.calendars where name = '仕事B'), 'busy/busy', 'Claude が変えようとした範囲は、変わっていない');
update public.calendars set ai_level = 'busy' where name = '仕事A';
select is((select count(*)::int from public.calendar_events where title is not null), 2 + 1, 'AI に見せる範囲だけを狭めると、アプリには名前が残る');
select is((select count(*)::int from jsonb_array_elements(public.calendar_events_for_ai('2026-12-21', '2026-12-27') -> 'events') e where e ->> 'title' is not null),
  0, '名前を保存していても、予定ありだけなら AI には返らない');
update public.calendars set store_level = 'busy' where name = '仕事A';
select is((select count(*)::int from public.calendar_events where title is not null), 0, '予定ありだけに変えると、入っている名前も消える');
select is(public.replace_calendar_events('ca000000-0000-4000-8000-000000000001', '2026-12-21', '2026-12-27', '[]'), '{"deleted":3,"inserted":0}'::jsonb, '空で入れ替えると、その期間の写しが消える');
select is((select count(*)::int from public.calendar_events), 1, 'ほかのカレンダーの写しは残る');

-- ============================================================
-- 履歴・バックアップ・片づけ（9）
-- ============================================================
reset role;
select is((select count(*)::int from private.row_history where table_name in ('calendars', 'calendar_events')), 0, '行の履歴に残らない');
select ok(not (private.snapshot_tables() && array['calendars', 'calendar_events']), '毎日の写しに入らない');
select ok(not (private.import_tables() && array['calendars', 'calendar_events']), '書き出しと読み込みに入らない');
create temp table snap as select private.take_snapshot('a0000000-0000-4000-8000-000000000001') as id;
select private.restore_snapshot((select id from snap));
select is((select count(*)::int from public.calendars where user_id = 'a0000000-0000-4000-8000-000000000001'), 2, '写しから全体を戻しても、カレンダーは残る');
select is((select count(*)::int from public.calendar_events where user_id = 'a0000000-0000-4000-8000-000000000001'), 1, '写しから全体を戻しても、会社の予定は残る');
select is((select count(*)::int from public.calendars where user_id = 'a0000000-0000-4000-8000-000000000001' and job_id is not null), 0, '戻したあと、バイト先の結び付けは空になる（RESTORE.md に書く）');
insert into public.calendar_events (user_id, calendar_id, date) values
  ('a0000000-0000-4000-8000-000000000001', 'ca000000-0000-4000-8000-000000000001', current_date - 90),
  ('a0000000-0000-4000-8000-000000000001', 'ca000000-0000-4000-8000-000000000001', current_date - 91);
select private.purge_calendar_events();
select is((select array_agg(date) from public.calendar_events where user_id = 'a0000000-0000-4000-8000-000000000001' and date <= current_date - 90), array[current_date - 90], '90日より前の写しだけを消す');
select is((select count(*)::int from cron.job where jobname = 'purge-calendar-events'), 1, '片づけが毎日動く');
delete from public.calendars where user_id = 'a0000000-0000-4000-8000-000000000001';
select is((select count(*)::int from public.calendar_events where user_id = 'a0000000-0000-4000-8000-000000000001'), 0, 'カレンダーを消すと、写しも消える');

select * from finish();
rollback;
