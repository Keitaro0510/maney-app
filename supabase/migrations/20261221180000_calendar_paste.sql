-- 会社の予定を、番号だけで貼れる入り口（D55 の2つ目）。設計は docs/superpowers/specs/2026-12-21-calendar-paste-design.md
-- - アプリの本人が番号を出し、会社の PC のページ（ログインなし）が、その番号で1つのカレンダーの期間を1回だけ入れ替える
-- - 番号でできるのは、入れ先の名前を見ることと、入れ替えることだけ。お金・予定・ほかの写しは読めない
-- - どの日まで入れたか（covered）を持ち、入れていない日を「空き」と言い切らないようにする
-- 困ったときの閉じ方: revoke execute on function public.open_paste_code(text), public.paste_calendar_events(text, date, date, jsonb) from anon;

-- ============================================================
-- 入っている期間
-- ============================================================
alter table public.calendars add column covered datemultirange not null default '{}';
comment on column public.calendars.covered is '写しを入れ替えた期間（とびとびでもよい）。予定が1件もない日も含む。90日より前は、写しと一緒に外す';

-- ============================================================
-- 番号（1人に1つ。新しい番号を出すと、前の番号は使えなくなる）
-- ============================================================
create table private.paste_codes (
  user_id uuid primary key references auth.users (id) on delete cascade,
  calendar_id uuid not null,
  code_hash bytea not null unique,
  expires_at timestamptz not null,
  used_at timestamptz,
  result jsonb,
  foreign key (user_id, calendar_id) references public.calendars (user_id, id) on delete cascade
);
create index paste_codes_user_id_calendar_id_idx on private.paste_codes (user_id, calendar_id);
comment on table private.paste_codes is '会社の PC から予定を貼るための番号（D55）。番号そのものは残さず、SHA-256 だけを持つ。10分・1回で切れる';
alter table private.paste_codes enable row level security;
revoke all on table private.paste_codes from public, anon, authenticated;
create trigger guard_client_write before insert or update or delete or truncate on private.paste_codes
  for each statement execute function private.guard_client_write();

-- 打った番号を整えて、比べる形にする（小文字・空白・- を許し、O は 0、I と L は 1 とみなす）。形が違えば null
create function private.paste_code_hash(p_code text)
returns bytea
language sql
immutable
set search_path = ''
as $$
  select case when v ~ '^[0-9A-HJKMNP-TV-Z]{8}$' then sha256(convert_to(v, 'UTF8')) end
  from (select translate(upper(regexp_replace(left(p_code, 40), '[\s-]', '', 'g')), 'OIL', '011') as v) s;
$$;
revoke all on function private.paste_code_hash(text) from public;

-- 組み合わせは 32^8（約1兆）。10分の間に当たる見込みはないので、回数の制限は付けない（付けると、他人が本人を締め出せる）
create function public.create_paste_code(p_calendar_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user uuid := (select auth.uid());
  v_bytes bytea := extensions.gen_random_bytes(8);
  v_code text;
begin
  if v_user is null or private.request_client_kind() <> 'app' then
    raise exception 'この操作は、アプリだけができます' using errcode = '42501';
  end if;
  if not exists (select 1 from public.calendars c where c.user_id = v_user and c.id = p_calendar_id) then
    raise exception 'カレンダーが見つかりません' using errcode = '42501';
  end if;
  select string_agg(substr('0123456789ABCDEFGHJKMNPQRSTVWXYZ', (get_byte(v_bytes, i) & 31) + 1, 1), '' order by i)
    into v_code from generate_series(0, 7) as i;
  insert into private.paste_codes as p (user_id, calendar_id, code_hash, expires_at)
    values (v_user, p_calendar_id, private.paste_code_hash(v_code), now() + interval '10 minutes')
    on conflict (user_id) do update set calendar_id = excluded.calendar_id, code_hash = excluded.code_hash,
      expires_at = excluded.expires_at, used_at = null, result = null;
  return jsonb_build_object('code', v_code, 'seconds_left', 600);
end;
$$;
comment on function public.create_paste_code(uuid) is '会社の PC から予定を貼るための番号を出す（D55）。アプリの本人だけ。前の番号は使えなくなる';

create function public.get_paste_code_status()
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
    when v_row.used_at is not null then jsonb_build_object('state', 'used', 'calendar_id', v_row.calendar_id) || v_row.result
    when v_row.expires_at <= now() then '{"state":"expired"}'::jsonb
    else jsonb_build_object('state', 'waiting', 'calendar_id', v_row.calendar_id, 'seconds_left', ceil(extract(epoch from v_row.expires_at - now()))::int)
  end;
end;
$$;
comment on function public.get_paste_code_status() is '出した番号の様子（D55）。waiting・used（期間と件数）・expired・none。アプリの本人だけ';

-- ============================================================
-- ログインなしの入り口（番号を持っている人だけ）
-- ============================================================
-- 番号が違う・切れた・使った、は区別しない（MP001）
create function public.open_paste_code(p_code text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare v jsonb;
begin
  select jsonb_build_object('calendar', c.name, 'store_level', c.store_level, 'seconds_left', ceil(extract(epoch from p.expires_at - now()))::int)
    into v
    from private.paste_codes p join public.calendars c on c.user_id = p.user_id and c.id = p.calendar_id
    where p.code_hash = private.paste_code_hash(p_code) and p.used_at is null and p.expires_at > now();
  if v is null then
    raise exception '番号が違うか、時間が切れています' using errcode = 'MP001';
  end if;
  return v;
end;
$$;
comment on function public.open_paste_code(text) is '番号の入れ先（カレンダーの名前と、保存する範囲）を返す（D55）。ログインなしで使う。番号は使い切らない';

create function public.paste_calendar_events(p_code text, p_from date, p_to date, p_events jsonb)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_row private.paste_codes;
  v_today date := (now() at time zone 'Asia/Tokyo')::date;
  v_done jsonb;
begin
  -- 先に番号を使い切る。同時に2つ来ても、通るのは1つだけ。このあとで失敗すれば、取引ごと戻って番号は残る
  update private.paste_codes p set used_at = now()
    where p.code_hash = private.paste_code_hash(p_code) and p.used_at is null and p.expires_at > now()
    returning * into v_row;
  if v_row.user_id is null then
    raise exception '番号が違うか、時間が切れています' using errcode = 'MP001';
  end if;
  if p_from is null or p_to is null or p_to - p_from >= 62 or p_from < v_today - 31 or p_to > v_today + 366 then
    raise exception '期間が正しくありません' using errcode = '22023';
  end if;
  begin
    v_done := public.replace_calendar_events(v_row.calendar_id, p_from, p_to, p_events);
  exception when integrity_constraint_violation then
    -- Postgres の誤りには、入れようとした行（利用者の id も）が付く。番号しか知らない人には返さない
    raise exception '予定の形が正しくありません' using errcode = '22023';
  end;
  update private.paste_codes p set result = jsonb_build_object('from', p_from, 'to', p_to) || v_done where p.user_id = v_row.user_id;
  return v_done;
end;
$$;
comment on function public.paste_calendar_events(text, date, date, jsonb) is '番号のカレンダーの写しを、期間ごと1回だけ入れ替える（D55）。ログインなしで使う。62日まで、31日前から366日後まで';

revoke all on function public.create_paste_code(uuid), public.get_paste_code_status(), public.open_paste_code(text),
  public.paste_calendar_events(text, date, date, jsonb) from public, anon, authenticated;
grant execute on function public.create_paste_code(uuid), public.get_paste_code_status() to authenticated;
grant execute on function public.open_paste_code(text), public.paste_calendar_events(text, date, date, jsonb) to anon;

-- ============================================================
-- 入れ替えたら、その期間を「入っている」に足す（ほかは 20261221120000_calendars.sql と同じ）
-- ============================================================
create or replace function public.replace_calendar_events(p_calendar_id uuid, p_from date, p_to date, p_events jsonb)
returns jsonb
language plpgsql
set search_path = ''
as $$
declare
  v_user uuid;
  v_deleted integer;
  v_inserted integer;
begin
  if p_from is null or p_to is null or p_to < p_from then
    raise exception '期間が正しくありません' using errcode = '22023';
  end if;
  if jsonb_typeof(p_events) is distinct from 'array' then
    raise exception '予定の一覧が正しくありません' using errcode = '22023';
  end if;
  if jsonb_array_length(p_events) > 1000 then
    raise exception '一度に入れられるのは1000件までです' using errcode = '22023';
  end if;

  -- 見えないカレンダー（ほかの人・AI から）はここで止まる。同時の入れ替えは、順番に行う
  select c.user_id into v_user from public.calendars c where c.id = p_calendar_id for update;
  if v_user is null then
    raise exception 'カレンダーが見つかりません' using errcode = '42501';
  end if;

  if exists (
    select 1 from jsonb_to_recordset(p_events) as e(date date) where e.date is null or e.date not between p_from and p_to
  ) then
    raise exception '期間の外の予定が混ざっています' using errcode = '22023';
  end if;

  delete from public.calendar_events e
    where e.user_id = v_user and e.calendar_id = p_calendar_id and e.date between p_from and p_to;
  get diagnostics v_deleted = row_count;

  insert into public.calendar_events (user_id, calendar_id, date, start_time, end_time, title)
    select v_user, p_calendar_id, e.date, e.start_time, e.end_time, nullif(btrim(e.title), '')
    from jsonb_to_recordset(p_events) as e(date date, start_time time, end_time time, title text);
  get diagnostics v_inserted = row_count;

  update public.calendars c set covered = c.covered + datemultirange(daterange(p_from, p_to, '[]')) where c.id = p_calendar_id;

  return jsonb_build_object('deleted', v_deleted, 'inserted', v_inserted);
end;
$$;

-- ============================================================
-- AI に、入っていないカレンダーと日（missing）も返す（events・linked_job_ids は、前と同じ）
-- ============================================================
-- 1度も入れていないカレンダーは、まだ使っていないとみなして出さない
create or replace function public.calendar_events_for_ai(p_from date, p_to date)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare v_user uuid := (select auth.uid());
begin
  if p_from is null or p_to is null or p_to < p_from or p_to - p_from > 30 then
    raise exception '期間は31日までです' using errcode = '22023';
  end if;
  return jsonb_build_object(
    'events', coalesce((
      select jsonb_agg(jsonb_build_object(
          'date', e.date,
          'start_time', e.start_time,
          'end_time', e.end_time,
          'title', case when c.ai_level = 'title' then e.title end,
          'calendar', c.name,
          'job_id', c.job_id
        ) order by e.date, e.start_time nulls first, e.end_time, c.position, c.name, e.id)
      from public.calendar_events e
      join public.calendars c on c.user_id = e.user_id and c.id = e.calendar_id
      where e.user_id = v_user and e.date between p_from and p_to
    ), '[]'::jsonb),
    'linked_job_ids', coalesce((
      select jsonb_agg(distinct c.job_id) from public.calendars c where c.user_id = v_user and c.job_id is not null
    ), '[]'::jsonb),
    'missing', coalesce((
      select jsonb_agg(jsonb_build_object('calendar', c.name, 'date', p_from + i) order by i, c.position, c.name)
      from public.calendars c cross join generate_series(0, p_to - p_from) as i
      where c.user_id = v_user and not isempty(c.covered) and not c.covered @> (p_from + i)
    ), '[]'::jsonb)
  );
end;
$$;

-- ============================================================
-- 90日より前の写しを消すとき、その期間も「入っている」から外す
-- ============================================================
create or replace function private.purge_calendar_events()
returns integer
language plpgsql
set search_path = ''
as $$
declare
  v_count integer;
  v_old daterange := daterange(null, current_date - 90);
begin
  delete from public.calendar_events where date < current_date - 90;
  get diagnostics v_count = row_count;
  update public.calendars set covered = covered - datemultirange(v_old) where covered && v_old;
  return v_count;
end;
$$;
