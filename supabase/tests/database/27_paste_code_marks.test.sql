-- 出した番号の印と、使われてからの時間（20261223120000_paste_code_marks.sql。D55 の2つ目の後回しの直し）
-- 2台で番号を出したとき、先の画面が「別の端末で出した」と分かる。アプリを開き直したとき、少し前の結果を先に見せられる
begin;
create extension if not exists pgtap with schema extensions;
select plan(9);

insert into auth.users (id, email) values ('a0000000-0000-4000-8000-000000000001', 'a@example.com');
insert into public.calendars (id, user_id, name, color, store_level, position) values
  ('ca000000-0000-4000-8000-000000000002', 'a0000000-0000-4000-8000-000000000001', '仕事B', 'green', 'busy', 0);
select set_config('t.app', '{"sub":"a0000000-0000-4000-8000-000000000001","role":"authenticated"}', true),
  set_config('t.today', ((now() at time zone 'Asia/Tokyo')::date)::text, true);

set local role authenticated;
select set_config('request.jwt.claims', current_setting('t.app'), true);
select set_config('t.made', public.create_paste_code('ca000000-0000-4000-8000-000000000002')::text, true);
select matches(current_setting('t.made')::jsonb ->> 'issue_id', '^[0-9a-f-]{36}$', '番号を出すと、その番号の印も返る');
select is(public.get_paste_code_status() ->> 'issue_id', current_setting('t.made')::jsonb ->> 'issue_id', '使うまでの様子に、同じ印が付く');
-- 別の端末で、もう1つ出した
select set_config('t.next', public.create_paste_code('ca000000-0000-4000-8000-000000000002')::text, true);
select isnt(current_setting('t.next')::jsonb ->> 'issue_id', current_setting('t.made')::jsonb ->> 'issue_id', '新しく出すと、印が変わる');
select is(public.get_paste_code_status() ->> 'issue_id', current_setting('t.next')::jsonb ->> 'issue_id', '様子の印は、新しい番号のもの');
select ok(current_setting('t.made')::jsonb ->> 'issue_id' not like '%' || (current_setting('t.made')::jsonb ->> 'code') || '%', '印から番号は分からない');

-- 使われたあと
set local role anon;
select lives_ok(format($$ select public.paste_calendar_events(%L, %L, %L, '[]') $$, current_setting('t.next')::jsonb ->> 'code', current_setting('t.today'), current_setting('t.today')), '新しい番号で入れ替える');
set local role authenticated;
select is(public.get_paste_code_status() ->> 'issue_id', current_setting('t.next')::jsonb ->> 'issue_id', '使ったあとも、どの番号だったか分かる');
select is((public.get_paste_code_status() -> 'used_seconds_ago')::int, 0, '使われてからの秒数が返る');
reset role;
update private.paste_codes set used_at = now() - interval '40 minutes' where user_id = 'a0000000-0000-4000-8000-000000000001';
set local role authenticated;
select is((public.get_paste_code_status() -> 'used_seconds_ago')::int, 2400, '40分前に使われたら 2400');

select * from finish();
rollback;
