-- 銀行・カードの明細の照合（D52。2026-12-12）。
-- Claude が毎朝 Moneytree の明細を読み、家計簿と照合して提案する。アプリで承認したものだけが入る。
-- - 家計簿の記録に「どの明細の行から来たか」（statement_ref）を持たせる。「明細と照合済み」の印で、同じ明細の行は1つの記録にだけ付く
-- - 家計簿の記録にも、作成元・最後に変えた人（created_via・updated_via。D46）を付ける
-- - 提案の種類に「記録の追加」（ledger_entry）と「明細で置き換え」（ledger_replace）を足す
-- - 同じ明細の行は、二度と提案しない（却下したものも含める。提案の表の一意の索引で止める）
-- - 「明細で置き換え」は、承認のときに、置き換えるか（replace）・別の記録として足すか（add）を選ぶ（decide_proposal の p_mode）
--
-- 関数（apply_op・行の履歴・写し・復元・ファイルの読み込み）は、列を DB から読むので、足した列もそのまま保存・復元される。
-- - この列を送らない保存（今のアプリ）は、追加なら空、変更なら今の値のまま（apply_op の変更は、送った列だけを変える）
-- - 列のない古い写し・書き出したファイルから戻すと、空になる（照合済みの印と作成元の印が消えるだけで、記録は同じ）
-- - 旧版のアプリへ戻す変換（private.export_to_user_data）には入れない（旧版のアプリには、この考えがない）
--
-- 本番に出す順番: このマイグレーション → MCP の関数（mcp）のデプロイ → アプリの公開。
-- decide_proposal の引数が増えるが、p_mode は省ける（今のアプリはそのまま承認できる）

-- ============================================================
-- 家計簿の列
-- ============================================================
alter table public.ledger_entries
  add column statement_ref text check (statement_ref is null or char_length(statement_ref) between 1 and 300),
  add column created_via text check (created_via in ('claude', 'muse', 'claude_proposal')),
  add column updated_via text check (updated_via in ('claude', 'muse', 'claude_proposal'));

comment on column public.ledger_entries.statement_ref is
  'どの明細の行から来たか（明細の口座・日付・金額・向き・説明から作る。空＝明細と照合していない）。照合済みの印。D52';
comment on column public.ledger_entries.created_via is
  '作成元（null＝アプリ・claude＝Claude が直接・muse＝Muse の提案を承認・claude_proposal＝Claude の提案を承認）。D46・D52';
comment on column public.ledger_entries.updated_via is
  '最後に変えたのはだれか（null＝アプリ・claude・muse＝Muse の提案を承認・claude_proposal＝Claude の提案を承認）。D46・D52';

-- 同じ明細の行は、1つの記録にだけ付く
create unique index ledger_entries_statement_ref_key on public.ledger_entries (user_id, statement_ref) where statement_ref is not null;

create trigger set_created_via before insert or update on public.ledger_entries
  for each row execute function private.set_created_via();

-- ============================================================
-- 提案の種類と、同じ明細の行の提案は1回だけ
-- ============================================================
alter table public.proposals drop constraint proposals_kind_check;
alter table public.proposals add constraint proposals_kind_check
  check (kind in ('plan', 'task', 'card_bill_actual', 'salary_actual', 'ledger_entry', 'ledger_replace'));

create unique index proposals_statement_ref_key on public.proposals (user_id, (payload ->> 'statement_ref'))
  where payload ? 'statement_ref';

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
  v_ref text := p_payload ->> 'statement_ref';
begin
  if v_uid is null then raise exception 'ログインしていません' using errcode = '42501'; end if;
  if p_kind is null or p_kind not in ('plan', 'task', 'card_bill_actual', 'salary_actual', 'ledger_entry', 'ledger_replace') then
    raise exception '提案できるのは、予定・タスク・カードの引き落とし額・給料の実額・家計簿の記録（追加・明細で置き換え）だけです' using errcode = '22023';
  end if;
  if jsonb_typeof(p_payload) is distinct from 'object' then raise exception '提案の中身が正しくありません' using errcode = '22023'; end if;
  if p_kind = 'ledger_replace' and (v_ref is null or p_payload ->> 'entry_id' is null) then
    raise exception '明細で置き換える提案には、明細の行（statement_ref）と置き換える記録（entry_id）が要ります' using errcode = '22023';
  end if;
  if v_ref is not null and (
    exists (select 1 from public.proposals where user_id = v_uid and payload ->> 'statement_ref' = v_ref)
    or exists (select 1 from public.ledger_entries where user_id = v_uid and statement_ref = v_ref)
  ) then
    raise exception 'この明細の行は、もう提案したか、記録と照合済みです' using errcode = '23505';
  end if;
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

-- ============================================================
-- 承認・却下。p_mode は「明細で置き換え」のときだけ使う: 'replace'（既定。記録を明細で置き換える）・'add'（別の記録として足す）
-- ============================================================
drop function public.decide_proposal(uuid, boolean);
create function public.decide_proposal(p_id uuid, p_approve boolean, p_mode text default null)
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
  v_mode text;
begin
  if v_uid is null then raise exception 'ログインしていません' using errcode = '42501'; end if;
  if public.request_client_kind() <> 'app' then
    raise exception '承認・却下は、アプリからだけできます' using errcode = '42501';
  end if;
  if p_mode is not null and p_mode not in ('replace', 'add') then
    raise exception '承認のしかたは replace（置き換える）か add（別に足す）にしてください' using errcode = '22023';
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
  v_mode := case when p.kind = 'ledger_replace' then coalesce(p_mode, 'replace') when p.kind = 'ledger_entry' then 'add' end;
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
  elsif v_mode = 'replace' then
    -- 明細で置き換える: 名前・カテゴリ・金額を明細から。日付・払い方・カードは照合の条件で同じ。メモは本人のものなので残す
    select l.id, l.updated_at into v_existing from public.ledger_entries l where l.id = (v ->> 'entry_id')::uuid;
    if v_existing.id is null then
      return jsonb_build_object('status', 'missing', 'message', '置き換える記録が見つかりません（消したかもしれません）。「別に追加」なら入れられます');
    end if;
    v_row := jsonb_build_object('name', v ->> 'name', 'category_id', v ->> 'category_id', 'amount', (v ->> 'amount')::integer,
      'statement_ref', v ->> 'statement_ref');
    v_changes := jsonb_build_array(jsonb_build_object('table', 'ledger_entries', 'action', 'update', 'id', v_existing.id, 'base', v_existing.updated_at, 'row', v_row));
  elsif v_mode = 'add' then
    select coalesce(max(position), -1) + 1 into v_pos from public.ledger_entries;
    v_row := jsonb_build_object(
      'date', v ->> 'date', 'kind', v ->> 'kind', 'amount', (v ->> 'amount')::integer, 'name', v ->> 'name',
      'memo', coalesce(v ->> 'memo', ''), 'category_id', v ->> 'category_id', 'payment_method', v ->> 'payment_method',
      'card_id', v ->> 'card_id', 'statement_ref', v ->> 'statement_ref', 'position', v_pos);
    v_changes := jsonb_build_array(jsonb_build_object('table', 'ledger_entries', 'action', 'insert', 'id', gen_random_uuid(), 'row', v_row));
  end if;

  v_epoch := coalesce((select s.epoch from public.sync_state s where s.user_id = v_uid), 1);
  perform set_config('maney.created_via', p.source, true);
  v_res := public.apply_op(jsonb_build_object('id', gen_random_uuid(), 'epoch', v_epoch, 'changes', v_changes));
  perform set_config('maney.created_via', '', true);
  if v_res ->> 'status' = 'applied' then
    update public.proposals set status = 'approved', decided_at = now(),
      result = case when v_mode is null then v_res else v_res || jsonb_build_object('mode', v_mode) end where id = p.id;
  end if;
  return v_res;
end;
$$;
revoke all on function public.decide_proposal(uuid, boolean, text) from public, anon;
grant execute on function public.decide_proposal(uuid, boolean, text) to authenticated;
