-- Claude からも提案できるようにする（D46 の決め直し。2026-12-10）。
-- Claude（Claude Duet の定期の照合など）が、本人が見ていないときに、カードの引き落とし額などの確定を提案する。
-- 承認はこれまでどおりアプリだけ（decide_proposal）。
-- - 提案を承認して入ったものの印を、出どころで分ける: Muse の提案は 'muse'、Claude の提案は 'claude_proposal'
--   （'claude' は、Claude が MCP で直接書いたもの。「Claude が追加」と「Claude の提案で確定」を区別する）
-- - Claude のトークンでも、提案の表を直接は書き換えられないようにする（今までは Muse などだけを止めていた）。
--   Claude が自分の提案を「承認済み」にできると、承認されていないのに承認済みに見えるため

-- ============================================================
-- 作成元・最後に変えた人の印に 'claude_proposal' を足す
-- ============================================================
do $$
declare t text; c text;
begin
  foreach t in array array['plans', 'tasks', 'shifts', 'card_bill_actuals', 'salary_actuals'] loop
    foreach c in array array['created_via', 'updated_via'] loop
      execute format('alter table public.%I drop constraint %I', t, t || '_' || c || '_check');
      execute format('alter table public.%I add constraint %I check (%I in (''claude'', ''muse'', ''claude_proposal''))', t, t || '_' || c || '_check', c);
    end loop;
    execute format('comment on column public.%I.created_via is %L', t,
      '作成元（null＝アプリ・claude＝Claude が直接・muse＝Muse の提案を承認・claude_proposal＝Claude の提案を承認）。D46');
    execute format('comment on column public.%I.updated_via is %L', t,
      '最後に変えたのはだれか（null＝アプリ・claude・muse＝Muse の提案を承認・claude_proposal＝Claude の提案を承認）。D46');
  end loop;
end;
$$;

-- maney.created_via は、decide_proposal が「承認した提案の出どころ」（proposals.source）を入れる。
-- 'claude' の提案を承認したときは 'claude_proposal' にする（Claude が直接書いた 'claude' と分ける）
create or replace function private.set_created_via()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  via text := nullif(current_setting('maney.created_via', true), '');
  kind text := private.request_client_kind();
  who text;
begin
  -- 今の書き込みの出どころ（Claude が直接・提案の承認・それ以外は null）
  who := case
    when kind = 'claude' then 'claude'
    when via = 'claude' then 'claude_proposal'
    when via = 'muse' then 'muse'
    else null end;
  if tg_op = 'UPDATE' then
    new.created_via := old.created_via; -- 作成元は、あとから変えない
    new.updated_via := who;             -- 最後に変えたのはだれか（アプリなら null）
    return new;
  end if;
  if who is not null then
    new.created_via := who;
  elsif new.created_via is not null and kind <> 'app' then
    new.created_via := null;
  end if;
  -- アプリ（client_id なし）が送ってきた値は、そのまま残す（写しからの読み込みで、作成元が消えないように）
  new.updated_via := case when who is not null then who when kind = 'app' then new.updated_via else null end;
  if new.updated_via is null and who is not null then new.updated_via := new.created_via; end if;
  return new;
end;
$$;

-- ============================================================
-- 提案の表は、関数（propose・decide_proposal）のほかからは、アプリのログインしか書けない
-- ============================================================
create or replace function private.guard_proposal_write()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if current_setting('maney.proposal_write', true) is distinct from 'on' and private.request_client_kind() <> 'app' then
    raise exception '提案の状態は、アプリからだけ変えられます（D46）' using errcode = '42501';
  end if;
  return null;
end;
$$;
