-- Muse などからの「提案」と、アプリでの承認（Issue #238・D46）。だれが作ったか（作成元）の記録も足す。
-- 提案:
-- - Muse（読むだけのつなぎ先）は、データを書けない（guard_client_write）。代わりに propose() で「提案」を足せる
-- - 提案できるのは、予定・タスクの追加と、カードの引き落とし額・給料の実額の確定だけ（ユーザーが決めた）
-- - 承認は、アプリ（client_id のないログイン）だけ。decide_proposal() が、提案の中身から変更を作り、アプリと同じ apply_op で保存する。
--   提案を「承認済み」にするのも同じ取引の中なので、二重には保存されない。保存できなければ、承認待ちのまま理由を返す
-- - 提案の中身（payload）は、決まった項目だけを読む。アプリは、Muse が書いたメモ（note）ではなく、payload から画面を作る
-- 作成元: plans・tasks・shifts・card_bill_actuals・salary_actuals に created_via（null＝アプリ、'claude'、'muse'）。
--   入れるときにトリガーが決め、あとから変えられない

-- ============================================================
-- 作成元
-- ============================================================
do $$
declare t text;
begin
  foreach t in array array['plans', 'tasks', 'shifts', 'card_bill_actuals', 'salary_actuals'] loop
    execute format('alter table public.%I add column created_via text check (created_via in (''claude'', ''muse''))', t);
    execute format('comment on column public.%I.created_via is %L', t, '作成元（null＝アプリ・claude＝Claude・muse＝Muse の提案を承認したもの）。D46');
  end loop;
end;
$$;

create or replace function private.set_created_via()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare via text := nullif(current_setting('maney.created_via', true), '');
begin
  if tg_op = 'UPDATE' then
    new.created_via := old.created_via; -- あとから変えない
    return new;
  end if;
  if private.request_client_kind() = 'claude' then
    new.created_via := 'claude';
  elsif via in ('claude', 'muse') then
    new.created_via := via; -- 提案の承認（decide_proposal）が決める
  elsif new.created_via is not null and private.request_client_kind() <> 'app' then
    new.created_via := null;
  end if;
  -- アプリ（client_id なし）が送ってきた値は、そのまま残す（写しからの読み込みで、作成元が消えないように）
  return new;
end;
$$;
revoke all on function private.set_created_via() from public;

do $$
declare t text;
begin
  foreach t in array array['plans', 'tasks', 'shifts', 'card_bill_actuals', 'salary_actuals'] loop
    execute format('create trigger set_created_via before insert or update on public.%I for each row execute function private.set_created_via()', t);
  end loop;
end;
$$;

-- ============================================================
-- 提案
-- ============================================================
create table public.proposals (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  source text not null check (source in ('muse', 'claude', 'other')),
  client_name text,
  kind text not null check (kind in ('plan', 'task', 'card_bill_actual', 'salary_actual')),
  payload jsonb not null check (jsonb_typeof(payload) = 'object' and pg_column_size(payload) <= 4000),
  note text not null default '' check (char_length(note) <= 1000),
  status text not null default 'pending' check (status in ('pending', 'approved', 'rejected')),
  result jsonb,
  created_at timestamptz not null default now(),
  decided_at timestamptz
);
comment on table public.proposals is 'Muse などからの提案（承認待ち・承認済み・却下）。承認はアプリだけ（D46）';
create index proposals_user_pending_idx on public.proposals (user_id, created_at) where status = 'pending';

alter table public.proposals enable row level security;
create policy "本人の行だけ読める" on public.proposals for select to authenticated using (user_id = (select auth.uid()));
revoke all on table public.proposals from anon, authenticated;
grant select on table public.proposals to authenticated;

-- 提案の表は、関数だけが書く。念のため、Claude 以外のつなぎ先が直接書くのも止める（関数の中の書き込みは、関数が確かめる）
create or replace function private.guard_proposal_write()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if current_setting('maney.proposal_write', true) is distinct from 'on' and private.request_client_kind() = 'other' then
    raise exception 'このつなぎ先は読むだけです（D46）' using errcode = '42501';
  end if;
  return null;
end;
$$;
revoke all on function private.guard_proposal_write() from public;
create trigger guard_client_write before insert or update or delete or truncate on public.proposals
  for each statement execute function private.guard_proposal_write();

-- 提案の出どころ（client_id の OAuth クライアント）
create or replace function private.proposal_source()
returns table (source text, client_name text)
language plpgsql
stable
security definer
set search_path = ''
as $$
declare cid text := nullif(auth.jwt() ->> 'client_id', ''); n text;
begin
  if private.request_client_kind() = 'claude' then return query select 'claude'::text, 'Claude'::text; return; end if;
  if cid is not null and cid ~ '^[0-9a-fA-F-]{36}$' then
    select c.client_name into n from auth.oauth_clients c where c.id = cid::uuid;
  end if;
  return query select (case when n ilike 'muse%' then 'muse' else 'other' end)::text, n;
end;
$$;
revoke all on function private.proposal_source() from public;

-- 承認待ちの上限（貯まりすぎないように）
create or replace function public.propose(p_kind text, p_payload jsonb, p_note text default '')
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_id uuid;
  v_src record;
begin
  if v_uid is null then raise exception 'ログインしていません' using errcode = '42501'; end if;
  if p_kind is null or p_kind not in ('plan', 'task', 'card_bill_actual', 'salary_actual') then
    raise exception '提案できるのは、予定・タスク・カードの引き落とし額・給料の実額だけです' using errcode = '22023';
  end if;
  if jsonb_typeof(p_payload) is distinct from 'object' then raise exception '提案の中身が正しくありません' using errcode = '22023'; end if;
  if (select count(*) from public.proposals where user_id = v_uid and status = 'pending') >= 50 then
    raise exception '承認待ちの提案が50件あります。アプリで承認・却下してから、もう一度お願いします' using errcode = '54000';
  end if;
  select * into v_src from private.proposal_source();
  perform set_config('maney.proposal_write', 'on', true);
  insert into public.proposals (user_id, source, client_name, kind, payload, note)
  values (v_uid, v_src.source, v_src.client_name, p_kind, p_payload, left(coalesce(p_note, ''), 1000))
  returning id into v_id;
  perform set_config('maney.proposal_write', '', true);
  return v_id;
end;
$$;
revoke all on function public.propose(text, jsonb, text) from public, anon;
grant execute on function public.propose(text, jsonb, text) to authenticated;

-- 承認・却下（アプリだけ）。承認なら、payload の決まった項目から変更を作って apply_op で保存し、同じ取引で「承認済み」にする。
-- 呼んだ人の権限で動く（apply_op にも RLS が効く）。保存できなければ、承認待ちのまま、apply_op の結果を返す
create or replace function public.decide_proposal(p_id uuid, p_approve boolean)
returns jsonb
language plpgsql
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  p public.proposals;
  v jsonb;
  v_changes jsonb;
  v_row jsonb;
  v_existing record;
  v_res jsonb;
  v_epoch integer;
  v_pos integer;
begin
  if v_uid is null then raise exception 'ログインしていません' using errcode = '42501'; end if;
  if public.request_client_kind() <> 'app' then
    raise exception '承認・却下は、アプリからだけできます' using errcode = '42501';
  end if;
  select * into p from public.proposals where id = p_id and user_id = v_uid for update;
  if p.id is null then raise exception 'その提案は見つかりません' using errcode = 'P0002'; end if;
  if p.status <> 'pending' then return jsonb_build_object('status', 'already', 'proposal_status', p.status); end if;

  perform set_config('maney.proposal_write', 'on', true);
  if not p_approve then
    update public.proposals set status = 'rejected', decided_at = now() where id = p.id;
    return jsonb_build_object('status', 'rejected');
  end if;

  v := p.payload;
  if p.kind = 'plan' then
    select coalesce(max(position), -1) + 1 into v_pos from public.plans;
    v_row := jsonb_build_object(
      'title', v ->> 'title', 'start_date', v ->> 'start_date', 'end_date', coalesce(v ->> 'end_date', v ->> 'start_date'),
      'start_time', v ->> 'start_time', 'end_time', case when v ->> 'start_time' is null then null else v ->> 'end_time' end,
      'budget', coalesce((v ->> 'budget')::integer, 0), 'card_id', v ->> 'card_id', 'memo', coalesce(v ->> 'memo', ''),
      'color', 'pink', 'done', false, 'position', v_pos);
    v_changes := jsonb_build_array(jsonb_build_object('table', 'plans', 'action', 'insert', 'id', gen_random_uuid(), 'row', v_row));
  elsif p.kind = 'task' then
    select coalesce(max(position), -1) + 1 into v_pos from public.tasks;
    v_row := jsonb_build_object(
      'title', v ->> 'title', 'due_date', v ->> 'due_date', 'memo', coalesce(v ->> 'memo', ''),
      'tags', coalesce(v -> 'tags', '[]'::jsonb), 'plan_id', v ->> 'plan_id', 'completed_at', null, 'position', v_pos);
    v_changes := jsonb_build_array(jsonb_build_object('table', 'tasks', 'action', 'insert', 'id', gen_random_uuid(), 'row', v_row));
  elsif p.kind = 'card_bill_actual' then
    select a.id, a.updated_at into v_existing from public.card_bill_actuals a
      where a.card_id = (v ->> 'card_id')::uuid and a.bill_month = (v ->> 'bill_month')::date;
    v_row := jsonb_build_object('actual_amount', (v ->> 'actual_amount')::integer, 'estimated_amount', coalesce((v ->> 'estimated_amount')::integer, 0));
    if v_existing.id is not null then
      v_changes := jsonb_build_array(jsonb_build_object('table', 'card_bill_actuals', 'action', 'update', 'id', v_existing.id, 'base', v_existing.updated_at, 'row', v_row));
    else
      select coalesce(max(position), -1) + 1 into v_pos from (select position from public.card_bill_actuals union all select position from public.salary_actuals) x;
      v_changes := jsonb_build_array(jsonb_build_object('table', 'card_bill_actuals', 'action', 'insert', 'id', gen_random_uuid(),
        'row', v_row || jsonb_build_object('card_id', v ->> 'card_id', 'bill_month', v ->> 'bill_month', 'position', v_pos)));
    end if;
  elsif p.kind = 'salary_actual' then
    select a.id, a.updated_at into v_existing from public.salary_actuals a
      where a.job_id = (v ->> 'job_id')::uuid and a.pay_month = (v ->> 'pay_month')::date;
    v_row := jsonb_build_object('actual_amount', (v ->> 'actual_amount')::integer, 'estimated_amount', coalesce((v ->> 'estimated_amount')::integer, 0), 'paid_on', v ->> 'paid_on');
    if v_existing.id is not null then
      v_changes := jsonb_build_array(jsonb_build_object('table', 'salary_actuals', 'action', 'update', 'id', v_existing.id, 'base', v_existing.updated_at, 'row', v_row));
    else
      select coalesce(max(position), -1) + 1 into v_pos from (select position from public.card_bill_actuals union all select position from public.salary_actuals) x;
      v_changes := jsonb_build_array(jsonb_build_object('table', 'salary_actuals', 'action', 'insert', 'id', gen_random_uuid(),
        'row', v_row || jsonb_build_object('job_id', v ->> 'job_id', 'pay_month', v ->> 'pay_month', 'position', v_pos)));
    end if;
  end if;

  v_epoch := coalesce((select s.epoch from public.sync_state s where s.user_id = v_uid), 1);
  perform set_config('maney.created_via', p.source, true);
  v_res := public.apply_op(jsonb_build_object('id', gen_random_uuid(), 'epoch', v_epoch, 'changes', v_changes));
  perform set_config('maney.created_via', '', true);
  if v_res ->> 'status' = 'applied' then
    update public.proposals set status = 'approved', decided_at = now(), result = v_res where id = p.id;
  end if;
  return v_res;
end;
$$;
revoke all on function public.decide_proposal(uuid, boolean) from public, anon;
grant execute on function public.decide_proposal(uuid, boolean) to authenticated;
-- 呼んだ人の権限で、提案の状態を書き換えるため（関数の外からは、トリガーとこの列の権限で止まる）
grant update (status, decided_at, result) on table public.proposals to authenticated;
create policy "本人の行だけ（承認・却下）" on public.proposals for update to authenticated
  using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));

-- 毎日の写し・読み込み・行の履歴には入れない（提案は一時的なもの）
