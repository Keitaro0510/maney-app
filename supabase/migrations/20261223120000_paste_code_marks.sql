-- 出した番号の印と、使われてからの時間を、アプリに返す（D55 の2つ目の、後回しにした点の直し）
-- - issue_id: 番号を出すたびに変わる印（でたらめな値。番号からは作らない）。2台で番号を出したとき、先の画面が「別の端末で出した」と分かる
-- - used_seconds_ago: 使われてからの秒数。アプリを開き直したとき、少し前の結果を、新しい番号より先に見せる
-- 返す中身を足すだけなので、前のアプリはそのまま動く。ほかは 20261221180000_calendar_paste.sql と同じ

alter table private.paste_codes add column issue_id uuid not null default gen_random_uuid();
comment on column private.paste_codes.issue_id is '番号を出すたびに変わる印。アプリが、自分の出した番号かどうかを見分ける';

create or replace function public.create_paste_code(p_calendar_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user uuid := (select auth.uid());
  v_bytes bytea := extensions.gen_random_bytes(8);
  v_code text;
  v_issue uuid := gen_random_uuid();
begin
  if v_user is null or private.request_client_kind() <> 'app' then
    raise exception 'この操作は、アプリだけができます' using errcode = '42501';
  end if;
  if not exists (select 1 from public.calendars c where c.user_id = v_user and c.id = p_calendar_id) then
    raise exception 'カレンダーが見つかりません' using errcode = '42501';
  end if;
  select string_agg(substr('0123456789ABCDEFGHJKMNPQRSTVWXYZ', (get_byte(v_bytes, i) & 31) + 1, 1), '' order by i)
    into v_code from generate_series(0, 7) as i;
  insert into private.paste_codes as p (user_id, calendar_id, code_hash, expires_at, issue_id)
    values (v_user, p_calendar_id, private.paste_code_hash(v_code), now() + interval '10 minutes', v_issue)
    on conflict (user_id) do update set calendar_id = excluded.calendar_id, code_hash = excluded.code_hash,
      expires_at = excluded.expires_at, used_at = null, result = null, issue_id = excluded.issue_id;
  return jsonb_build_object('code', v_code, 'seconds_left', 600, 'issue_id', v_issue);
end;
$$;

create or replace function public.get_paste_code_status()
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare v_row private.paste_codes;
begin
  if (select auth.uid()) is null or private.request_client_kind() <> 'app' then
    raise exception 'この操作は、アプリだけができます' using errcode = '42501';
  end if;
  select * into v_row from private.paste_codes p where p.user_id = (select auth.uid());
  return case
    when v_row.user_id is null then '{"state":"none"}'::jsonb
    when v_row.used_at is not null then jsonb_build_object('state', 'used', 'calendar_id', v_row.calendar_id, 'issue_id', v_row.issue_id,
      'used_seconds_ago', floor(extract(epoch from now() - v_row.used_at))::int) || v_row.result
    when v_row.expires_at <= now() then '{"state":"expired"}'::jsonb
    else jsonb_build_object('state', 'waiting', 'calendar_id', v_row.calendar_id, 'issue_id', v_row.issue_id,
      'seconds_left', ceil(extract(epoch from v_row.expires_at - now()))::int)
  end;
end;
$$;
comment on function public.get_paste_code_status() is '出した番号の様子（D55）。waiting・used（期間と件数・使われてからの秒数）・expired・none。番号の印（issue_id）も返す。アプリの本人だけ';
