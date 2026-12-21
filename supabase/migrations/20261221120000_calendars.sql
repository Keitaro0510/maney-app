-- 会社のカレンダーと、予定の写し（D55）。設計は docs/superpowers/specs/2026-12-21-calendar-foundation-design.md
-- - 会社の会議は plans に入れず、見るだけの写しとして別に持つ（共有の相手・朝の通知・週のふりかえり・分析に、会議の名前を出さない）
-- - 持つのは「時間と短い名前」か「予定あり」だけ。参加者・場所・説明・資料・URL の列は作らない
-- - 直接の読み書きはアプリ（本人）だけ。AI（Claude・Muse）は、カレンダーごとの範囲で絞った関数 calendar_events_for_ai だけを通す
-- - apply_op・行の履歴・毎日の写し・書き出しと読み込みには入れない（名前を消したあとに、履歴やバックアップに残さない）

-- ============================================================
-- カレンダー
-- ============================================================
create table public.calendars (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  name text not null check (name = btrim(name) and char_length(name) between 1 and 20),
  color text not null check (color in ('pink', 'blue', 'green', 'orange', 'purple', 'teal')),
  visible boolean not null default true,
  store_level text not null default 'busy' check (store_level in ('title', 'busy')),
  ai_level text not null default 'busy' check (ai_level in ('title', 'busy')),
  job_id uuid,
  position integer not null default 0,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (user_id, id),
  unique (user_id, name),
  -- 保存していない名前は、AI に見せられない
  check (store_level = 'title' or ai_level = 'busy'),
  foreign key (user_id, job_id) references public.jobs (user_id, id) on delete set null (job_id)
);
create index calendars_user_id_job_id_idx on public.calendars (user_id, job_id);
comment on table public.calendars is '会社のカレンダー（D55）。store_level は保存する範囲、ai_level は AI（Claude・JARVIS・Muse のすべて）に見せる範囲。title＝名前まで・busy＝予定ありだけ';
comment on column public.calendars.job_id is '結び付けたバイト先。そのシフトの中の会議は、重なりに数えない';

-- ============================================================
-- 予定の写し
-- ============================================================
create table public.calendar_events (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  calendar_id uuid not null,
  date date not null,
  start_time time,
  end_time time,
  title text check (title <> '' and char_length(title) <= 40),
  created_at timestamptz not null default now(),
  -- 両方とも空なら終日。片方だけは持たない
  check ((start_time is null) = (end_time is null)),
  check (end_time > start_time),
  foreign key (user_id, calendar_id) references public.calendars (user_id, id) on delete cascade
);
create index calendar_events_user_id_calendar_id_date_idx on public.calendar_events (user_id, calendar_id, date);
comment on table public.calendar_events is '会社の予定の写し（D55）。1行は1日の中だけ。title が空なら「予定あり」。アプリでも直さず、期間ごとに丸ごと入れ替える';

-- ============================================================
-- 権限: 直接の読み書きは、アプリ（本人）だけ
-- ============================================================
do $$
declare t text;
begin
  foreach t in array array['calendars', 'calendar_events'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format(
      'create policy "アプリの本人だけ" on public.%I for all to authenticated '
      'using (user_id = (select auth.uid()) and (select public.request_client_kind()) = ''app'') '
      'with check (user_id = (select auth.uid()) and (select public.request_client_kind()) = ''app'')', t);
    execute format('revoke all on table public.%I from anon, authenticated', t);
    execute format('grant select, insert, update, delete on table public.%I to authenticated', t);
    -- public のすべてのテーブルに付ける決まり（D46）
    execute format(
      'create trigger guard_client_write before insert or update or delete or truncate on public.%I '
      'for each statement execute function private.guard_client_write()', t);
  end loop;
end;
$$;

create trigger set_row_timestamps before insert or update on public.calendars
  for each row execute function private.set_row_timestamps();

-- ============================================================
-- 予定ありだけのカレンダーには、名前を残さない
-- ============================================================
-- 入れるとき: 名前まで残すと確かめられたときだけ残す。範囲を変える操作とすれ違わないよう、カレンダーの行を押さえて読む
create function private.drop_calendar_event_title()
returns trigger
language plpgsql
set search_path = ''
as $$
declare v_level text;
begin
  if new.title is not null then
    select c.store_level into v_level from public.calendars c
      where c.user_id = new.user_id and c.id = new.calendar_id for share;
    if v_level is distinct from 'title' then new.title := null; end if;
  end if;
  return new;
end;
$$;
revoke all on function private.drop_calendar_event_title() from public;
create trigger drop_title before insert or update on public.calendar_events
  for each row execute function private.drop_calendar_event_title();

-- 範囲を変えたとき: もう入っている名前も、同じ取引で消す
create function private.clear_calendar_titles()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  update public.calendar_events e set title = null
    where e.user_id = new.user_id and e.calendar_id = new.id and e.title is not null;
  return null;
end;
$$;
revoke all on function private.clear_calendar_titles() from public;
create trigger clear_titles after update of store_level on public.calendars
  for each row when (new.store_level = 'busy' and old.store_level <> 'busy')
  execute function private.clear_calendar_titles();

-- ============================================================
-- 写しを、期間ごとに丸ごと入れ替える（アプリから。1つの取引）
-- ============================================================
create function public.replace_calendar_events(p_calendar_id uuid, p_from date, p_to date, p_events jsonb)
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

  return jsonb_build_object('deleted', v_deleted, 'inserted', v_inserted);
end;
$$;
revoke all on function public.replace_calendar_events(uuid, date, date, jsonb) from public, anon;
grant execute on function public.replace_calendar_events(uuid, date, date, jsonb) to authenticated;
comment on function public.replace_calendar_events(uuid, date, date, jsonb) is '会社の予定の写しを、期間ごとに丸ごと入れ替える（D55）。アプリだけが使える';

-- ============================================================
-- AI（MCP）が読む入口。カレンダーごとの ai_level で名前を絞る
-- ============================================================
-- linked_job_ids は、会議が1件もない日にも返す（勤務中で会議のない時間を出すため）
create function public.calendar_events_for_ai(p_from date, p_to date)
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
    ), '[]'::jsonb)
  );
end;
$$;
revoke all on function public.calendar_events_for_ai(date, date) from public, anon;
grant execute on function public.calendar_events_for_ai(date, date) to authenticated;
comment on function public.calendar_events_for_ai(date, date) is '会社の予定の写しを、カレンダーごとの ai_level で絞って返す（D55）。AI はこの関数だけを使う';

-- ============================================================
-- 90日より前の写しは、毎日 3:40（日本時間）に消す
-- ============================================================
create function private.purge_calendar_events()
returns integer
language plpgsql
set search_path = ''
as $$
declare v_count integer;
begin
  delete from public.calendar_events where date < current_date - 90;
  get diagnostics v_count = row_count;
  return v_count;
end;
$$;
revoke all on function private.purge_calendar_events() from public;
select cron.schedule('purge-calendar-events', '40 18 * * *', $$select private.purge_calendar_events()$$);
