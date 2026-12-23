-- 番号だけで予定を貼る入り口と、入っている期間（20261221180000_calendar_paste.sql。D55 の2つ目）
-- 番号は1回・10分・1人に1つ・失敗したら残る・ログインなしの人に表は見せない・どの日まで入っているかを AI に返す
begin;
create extension if not exists pgtap with schema extensions;
select plan(64);

insert into auth.users (id, email) values
  ('a0000000-0000-4000-8000-000000000001', 'a@example.com'),
  ('b0000000-0000-4000-8000-000000000001', 'b@example.com');
insert into auth.oauth_clients (id, registration_type, redirect_uris, grant_types, client_name, client_type, token_endpoint_auth_method) values
  ('c1000000-0000-4000-8000-000000000001', 'dynamic', 'https://claude.ai/api/mcp/auth_callback', 'authorization_code,refresh_token', 'Claude', 'public', 'none'),
  ('c2000000-0000-4000-8000-000000000001', 'dynamic', 'https://keitaro0510.github.io/maney-app/oauth-code.html', 'authorization_code,refresh_token', 'Muse', 'public', 'none');
insert into public.calendars (id, user_id, name, color, store_level, position) values
  ('ca000000-0000-4000-8000-000000000001', 'a0000000-0000-4000-8000-000000000001', '仕事A', 'blue', 'title', 0),
  ('ca000000-0000-4000-8000-000000000002', 'a0000000-0000-4000-8000-000000000001', '仕事B', 'green', 'busy', 1),
  ('cb000000-0000-4000-8000-000000000001', 'b0000000-0000-4000-8000-000000000001', '相手の仕事', 'pink', 'busy', 0);
-- 使う人。app: アプリの本人、claude・muse: AI、other: ほかの人
select set_config('t.app', '{"sub":"a0000000-0000-4000-8000-000000000001","role":"authenticated"}', true),
  set_config('t.claude', '{"sub":"a0000000-0000-4000-8000-000000000001","role":"authenticated","client_id":"c1000000-0000-4000-8000-000000000001"}', true),
  set_config('t.muse', '{"sub":"a0000000-0000-4000-8000-000000000001","role":"authenticated","client_id":"c2000000-0000-4000-8000-000000000001"}', true),
  set_config('t.other', '{"sub":"b0000000-0000-4000-8000-000000000001","role":"authenticated"}', true),
  set_config('t.anon', '{"role":"anon"}', true),
  set_config('t.today', ((now() at time zone 'Asia/Tokyo')::date)::text, true);

-- ============================================================
-- 番号を出せるのは、アプリの本人だけ（9）
-- ============================================================
set local role authenticated;
select set_config('request.jwt.claims', current_setting('t.app'), true);
select is(public.get_paste_code_status(), '{"state":"none"}'::jsonb, '出していなければ none');
select set_config('t.first', public.create_paste_code('ca000000-0000-4000-8000-000000000002') ->> 'code', true);
select matches(current_setting('t.first'), '^[0-9A-HJKMNP-TV-Z]{8}$', '番号は、まぎらわしい字を除いた8文字');
select set_config('t.made', public.create_paste_code('ca000000-0000-4000-8000-000000000002')::text, true);
select set_config('t.code', current_setting('t.made')::jsonb ->> 'code', true);
select is(current_setting('t.made')::jsonb -> 'seconds_left', '600'::jsonb, '10分使える');
-- 番号の印（issue_id）は 27_paste_code_marks で確かめる
select is(public.get_paste_code_status() - 'issue_id', '{"state":"waiting","calendar_id":"ca000000-0000-4000-8000-000000000002","seconds_left":600}'::jsonb, '使うまでは waiting');
select throws_ok($$ select public.create_paste_code('cb000000-0000-4000-8000-000000000001') $$, '42501', null, 'ほかの人のカレンダーの番号は出せない');
select set_config('request.jwt.claims', current_setting('t.claude'), true);
select throws_ok($$ select public.create_paste_code('ca000000-0000-4000-8000-000000000002') $$, '42501', null, 'Claude は番号を出せない');
select throws_ok($$ select public.get_paste_code_status() $$, '42501', null, 'Claude は番号の様子を見られない');
select set_config('request.jwt.claims', current_setting('t.muse'), true);
select throws_ok($$ select public.create_paste_code('ca000000-0000-4000-8000-000000000002') $$, '42501', null, 'Muse は番号を出せない');
select throws_ok($$ select public.get_paste_code_status() $$, '42501', null, 'Muse は番号の様子を見られない');

-- ============================================================
-- 使える人（12）
-- ============================================================
reset role;
select is((select count(*)::int from private.paste_codes where user_id = 'a0000000-0000-4000-8000-000000000001'), 1, '1人に1つだけ');
select ok(not exists (select 1 from private.paste_codes p where p::text ilike '%' || current_setting('t.code') || '%'
  or encode(p.code_hash, 'escape') = current_setting('t.code')), '番号そのものは残さない');
select ok((select relrowsecurity from pg_class where oid = 'private.paste_codes'::regclass), '番号の表は RLS が有効');
select is((select count(*)::int from pg_policies where schemaname = 'private' and tablename = 'paste_codes'), 0, '番号の表に、読めるようにする決まりはない');
select ok(not has_table_privilege('anon', 'private.paste_codes', 'select, insert, update, delete')
  and not has_table_privilege('authenticated', 'private.paste_codes', 'select, insert, update, delete'), '番号の表は、だれも直接使えない');
select ok(has_function_privilege('anon', 'public.open_paste_code(text)', 'execute')
  and has_function_privilege('anon', 'public.paste_calendar_events(text, date, date, jsonb)', 'execute'), 'ログインなしの人は、番号の2つの関数を使える');
select ok(not has_function_privilege('authenticated', 'public.open_paste_code(text)', 'execute')
  and not has_function_privilege('authenticated', 'public.paste_calendar_events(text, date, date, jsonb)', 'execute'), 'ログインした人（AI も）は、番号の2つの関数を使えない');
select ok(not has_function_privilege('anon', 'public.create_paste_code(uuid)', 'execute')
  and not has_function_privilege('anon', 'public.get_paste_code_status()', 'execute')
  and not has_function_privilege('anon', 'public.replace_calendar_events(uuid, date, date, jsonb)', 'execute')
  and not has_function_privilege('anon', 'public.calendar_events_for_ai(date, date)', 'execute'), 'ログインなしの人は、ほかの関数を使えない');
set local role anon;
select set_config('request.jwt.claims', current_setting('t.anon'), true);
select throws_ok($$ select * from public.calendars $$, '42501', null, 'ログインなしの人は、カレンダーを読めない');
select throws_ok($$ select * from public.calendar_events $$, '42501', null, 'ログインなしの人は、写しを読めない');
select throws_ok($$ select public.replace_calendar_events('ca000000-0000-4000-8000-000000000002', '2026-12-21', '2026-12-27', '[]') $$, '42501', null, 'ログインなしの人は、番号なしでは入れ替えられない');
select throws_ok($$ select public.create_paste_code('ca000000-0000-4000-8000-000000000002') $$, '42501', null, 'ログインなしの人は、番号を出せない');

-- ============================================================
-- 番号を確かめる（8）
-- ============================================================
select is(public.open_paste_code(current_setting('t.code')), '{"calendar":"仕事B","store_level":"busy","seconds_left":600}'::jsonb, '名前・保存する範囲・残りだけが返る');
select is(public.open_paste_code(' ' || lower(left(current_setting('t.code'), 4)) || ' - ' || lower(right(current_setting('t.code'), 4)) || ' ') ->> 'calendar', '仕事B', '小文字・空白・- があってもよい');
select throws_ok(format('select public.open_paste_code(%L)', current_setting('t.first')), 'MP001', '番号が違うか、時間が切れています', '新しい番号を出したら、前の番号は使えない');
select throws_ok($$ select public.open_paste_code('ZZZZZZZZ') $$, 'MP001', '番号が違うか、時間が切れています', '違う番号');
select throws_ok($$ select public.open_paste_code('') $$, 'MP001', '番号が違うか、時間が切れています', '空の番号');
select throws_ok($$ select public.open_paste_code(null) $$, 'MP001', '番号が違うか、時間が切れています', '番号なし');
select throws_ok($$ select public.open_paste_code(repeat('0', 100000)) $$, 'MP001', '番号が違うか、時間が切れています', '長すぎる番号');
reset role;
-- 0 と 1 の入った番号に置きかえて、読みまちがいを確かめる
update private.paste_codes set code_hash = sha256(convert_to('0011ABCD', 'UTF8')) where user_id = 'a0000000-0000-4000-8000-000000000001';
set local role anon;
select is(public.open_paste_code('oOiLabcd') ->> 'calendar', '仕事B', 'O は 0、I と L は 1 とみなす');
reset role;
update private.paste_codes set code_hash = sha256(convert_to(current_setting('t.code'), 'UTF8')) where user_id = 'a0000000-0000-4000-8000-000000000001';

-- ============================================================
-- 失敗したら、番号も写しもそのまま（10）
-- ============================================================
insert into public.calendar_events (user_id, calendar_id, date) values
  ('a0000000-0000-4000-8000-000000000001', 'ca000000-0000-4000-8000-000000000002', current_setting('t.today')::date);
set local role anon;
select throws_ok(format($$ select public.paste_calendar_events('ZZZZZZZZ', %1$L, %1$L, '[]') $$, current_setting('t.today')), 'MP001', '番号が違うか、時間が切れています', '違う番号では入れ替わらない');
select throws_ok(format($$ select public.paste_calendar_events(%L, %L, %L, %L) $$, current_setting('t.code'), current_setting('t.today'), current_setting('t.today'),
  jsonb_build_array(jsonb_build_object('date', current_setting('t.today')::date + 1))), '22023', null, '期間の外が混ざれば断る');
select throws_ok(format($$ select public.paste_calendar_events(%L, %L, %L, '[]') $$, current_setting('t.code'), current_setting('t.today'), current_setting('t.today')::date + 62), '22023', null, '63日分は断る');
select throws_ok(format($$ select public.paste_calendar_events(%L, %L, %L, '[]') $$, current_setting('t.code'), current_setting('t.today')::date - 32, current_setting('t.today')), '22023', null, '32日前からは断る');
select throws_ok(format($$ select public.paste_calendar_events(%L, %L, %L, '[]') $$, current_setting('t.code'), current_setting('t.today')::date + 366, current_setting('t.today')::date + 367), '22023', null, '367日後までは断る');
select throws_ok(format($$ select public.paste_calendar_events(%L, null, null, '[]') $$, current_setting('t.code')), '22023', null, '期間なしは断る');
select throws_ok(format($$ select public.paste_calendar_events(%L, %L, %L, 'null') $$, current_setting('t.code'), current_setting('t.today'), current_setting('t.today')), '22023', null, '一覧でないものは断る');
-- 表の決まりで断られたとき、Postgres の誤りには、入れようとした行（利用者の id も）がそのまま付く。番号しか知らない人に返さない
do $do$
declare v_state text; v_detail text;
begin
  perform public.paste_calendar_events(current_setting('t.code'), current_setting('t.today')::date, current_setting('t.today')::date,
    jsonb_build_array(jsonb_build_object('date', current_setting('t.today'), 'start_time', '11:00', 'end_time', '10:00')));
exception when others then
  get stacked diagnostics v_state = returned_sqlstate, v_detail = pg_exception_detail;
  perform set_config('t.bad_state', v_state, true), set_config('t.bad_detail', coalesce(v_detail, ''), true);
end;
$do$;
select is(current_setting('t.bad_state'), '22023', '終わりが前の予定は断る');
select is(current_setting('t.bad_detail'), '', '断ったときに、行の中身（利用者の id）を返さない');
select is(public.open_paste_code(current_setting('t.code')) ->> 'calendar', '仕事B', '断られたあとも、番号は使える');
reset role;
select is((select count(*)::int from public.calendar_events where user_id = 'a0000000-0000-4000-8000-000000000001'), 1, '断られたら、写しは元のまま');
select is((select covered::text from public.calendars where id = 'ca000000-0000-4000-8000-000000000002'), '{}', '断られたら、入っている期間も元のまま');

-- ============================================================
-- 入れ替える（9）
-- ============================================================
set local role anon;
select is(public.paste_calendar_events(current_setting('t.code'), current_setting('t.today')::date, current_setting('t.today')::date + 6, jsonb_build_array(
  jsonb_build_object('date', current_setting('t.today'), 'start_time', '10:00', 'end_time', '11:00', 'title', '見せない名前'),
  jsonb_build_object('date', current_setting('t.today')::date + 1, 'start_time', '23:00', 'end_time', '24:00'))), '{"deleted":1,"inserted":2}'::jsonb, '入れ替わって、件数が返る');
select throws_ok(format($$ select public.paste_calendar_events(%L, %L, %L, '[]') $$, current_setting('t.code'), current_setting('t.today'), current_setting('t.today')), 'MP001', '番号が違うか、時間が切れています', '2回目は使えない');
select throws_ok(format('select public.open_paste_code(%L)', current_setting('t.code')), 'MP001', '番号が違うか、時間が切れています', '使った番号は、確かめられない');
reset role;
select is((select count(*)::int from public.calendar_events where user_id = 'a0000000-0000-4000-8000-000000000001' and calendar_id = 'ca000000-0000-4000-8000-000000000002'), 2, '2回目では、写しは変わらない');
select is((select count(*)::int from public.calendar_events where user_id = 'a0000000-0000-4000-8000-000000000001' and title is not null), 0, '予定ありだけのカレンダーに、名前は残らない');
set local role authenticated;
select set_config('request.jwt.claims', current_setting('t.app'), true);
select is(public.get_paste_code_status() - array['issue_id', 'used_seconds_ago'], jsonb_build_object('state', 'used', 'calendar_id', 'ca000000-0000-4000-8000-000000000002',
  'from', current_setting('t.today'), 'to', (current_setting('t.today')::date + 6)::text, 'deleted', 1, 'inserted', 2), 'アプリに、期間と件数が返る');
-- 端の日。31日前から366日後まで
select set_config('t.code', public.create_paste_code('ca000000-0000-4000-8000-000000000002') ->> 'code', true);
set local role anon;
select lives_ok(format($$ select public.paste_calendar_events(%L, %L, %L, '[]') $$, current_setting('t.code'), current_setting('t.today')::date - 31, current_setting('t.today')::date + 30), '31日前から62日分はよい');
-- 時間切れ
set local role authenticated;
select set_config('t.code', public.create_paste_code('ca000000-0000-4000-8000-000000000001') ->> 'code', true);
reset role;
update private.paste_codes set expires_at = now() where user_id = 'a0000000-0000-4000-8000-000000000001';
set local role authenticated;
select is(public.get_paste_code_status(), '{"state":"expired"}'::jsonb, '時間が切れたら expired');
set local role anon;
select throws_ok(format($$ select public.paste_calendar_events(%L, %L, %L, '[]') $$, current_setting('t.code'), current_setting('t.today'), current_setting('t.today')), 'MP001', '番号が違うか、時間が切れています', '時間が切れた番号は使えない');

-- ============================================================
-- 名前まで保存するカレンダー・カレンダーを消したとき（3）
-- ============================================================
set local role authenticated;
select set_config('t.code', public.create_paste_code('ca000000-0000-4000-8000-000000000001') ->> 'code', true);
set local role anon;
select is(public.paste_calendar_events(current_setting('t.code'), current_setting('t.today')::date, current_setting('t.today')::date,
  jsonb_build_array(jsonb_build_object('date', current_setting('t.today'), 'title', '研修'))), '{"deleted":0,"inserted":1}'::jsonb, '名前まで保存するカレンダーにも入る');
reset role;
select is((select title from public.calendar_events where calendar_id = 'ca000000-0000-4000-8000-000000000001'), '研修', '名前が残る');
set local role authenticated;
select set_config('t.code', public.create_paste_code('ca000000-0000-4000-8000-000000000001') ->> 'code', true);
delete from public.calendars where id = 'ca000000-0000-4000-8000-000000000001';
set local role anon;
select throws_ok(format('select public.open_paste_code(%L)', current_setting('t.code')), 'MP001', '番号が違うか、時間が切れています', 'カレンダーを消すと、番号も使えない');

-- ============================================================
-- 入っている期間（11）
-- ============================================================
set local role authenticated;
insert into public.calendars (id, name, color, position) values ('ca000000-0000-4000-8000-000000000003', '仕事C', 'teal', 2), ('ca000000-0000-4000-8000-000000000004', '仕事D', 'pink', 3);
select is((select covered::text from public.calendars where name = '仕事C'), '{}', 'はじめは、どこも入っていない');
select public.replace_calendar_events('ca000000-0000-4000-8000-000000000003', '2026-12-21', '2026-12-27', '[{"date":"2026-12-22"}]');
select public.replace_calendar_events('ca000000-0000-4000-8000-000000000003', '2027-01-04', '2027-01-10', '[]');
select is((select covered::text from public.calendars where name = '仕事C'), '{[2026-12-21,2026-12-28),[2027-01-04,2027-01-11)}', '入れ替えた期間が足される（予定が1件もない期間も）');
select public.replace_calendar_events('ca000000-0000-4000-8000-000000000003', '2026-12-25', '2026-12-28', '[]');
select is((select covered::text from public.calendars where name = '仕事C'), '{[2026-12-21,2026-12-29),[2027-01-04,2027-01-11)}', '重なる期間は、1つにつながる');
delete from public.calendars where name = '仕事B';
select set_config('request.jwt.claims', current_setting('t.claude'), true);
select is(public.calendar_events_for_ai('2026-12-28', '2026-12-30') -> 'missing',
  '[{"calendar":"仕事C","date":"2026-12-29"},{"calendar":"仕事C","date":"2026-12-30"}]'::jsonb, '入っていない日が返る（1度も入れていない仕事D は出ない）');
select is(public.calendar_events_for_ai('2026-12-21', '2026-12-28') -> 'missing', '[]'::jsonb, '全部入っていれば空');
select set_config('request.jwt.claims', current_setting('t.other'), true);
select is(public.calendar_events_for_ai('2026-12-28', '2026-12-30') -> 'missing', '[]'::jsonb, 'ほかの人のカレンダーは出ない');
reset role;
update public.calendars set covered = datemultirange(daterange(current_date - 100, current_date - 80), daterange(current_date - 10, current_date)) where user_id = 'a0000000-0000-4000-8000-000000000001' and name = '仕事C';
update public.calendars set covered = datemultirange(daterange(current_date - 100, current_date - 95)) where user_id = 'a0000000-0000-4000-8000-000000000001' and name = '仕事D';
select private.purge_calendar_events();
select is((select covered from public.calendars where user_id = 'a0000000-0000-4000-8000-000000000001' and name = '仕事C'), datemultirange(daterange(current_date - 90, current_date - 80), daterange(current_date - 10, current_date)), '片づけで、90日より前は「入っている」から外れる');
select is((select covered::text from public.calendars where user_id = 'a0000000-0000-4000-8000-000000000001' and name = '仕事D'), '{}', '全部が古ければ、空になる');
select is((select count(*)::int from private.row_history where table_name like 'paste%'), 0, '番号は、行の履歴に残らない');
select ok(not (private.snapshot_tables() && array['paste_codes']), '番号は、毎日の写しに入らない');
select is((select count(*)::int from pg_trigger where tgrelid = 'private.paste_codes'::regclass and tgname = 'guard_client_write'), 1, 'つなぎ先ごとの書き込みの制限が付いている');

select * from finish();
rollback;
