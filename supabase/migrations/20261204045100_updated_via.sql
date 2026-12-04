-- 最後に変えたのはだれか（updated_via）を足す（Issue #238・D46）。
-- 作成元（created_via）は「最初に作ったのはだれか」で、あとから変えない。そのため、すでにある引き落とし額を Muse の提案で上書きしても、
-- 印が付かなかった。変えた側は updated_via に残す（null＝アプリ・claude・muse）。
-- - 入れるとき: updated_via は created_via と同じ
-- - 変えるとき: Claude なら claude、提案の承認なら muse（decide_proposal が maney.created_via に入れる）、アプリなら null
-- - 同じ値で承認したとき（確定額が今の実額と同じ）も、変えたのと同じに扱う（確定額で確かめた記録として残す）

do $$
declare t text;
begin
  foreach t in array array['plans', 'tasks', 'shifts', 'card_bill_actuals', 'salary_actuals'] loop
    execute format('alter table public.%I add column updated_via text check (updated_via in (''claude'', ''muse''))', t);
    execute format('comment on column public.%I.updated_via is %L', t, '最後に変えたのはだれか（null＝アプリ・claude・muse＝Muse の提案を承認）。D46');
  end loop;
end;
$$;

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
  -- 今の書き込みの出どころ（Claude・提案の承認・それ以外は null）
  who := case when kind = 'claude' then 'claude' when via in ('claude', 'muse') then via else null end;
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

-- すでに承認した、引き落とし額・給料の実額の提案に、さかのぼって印を付ける
select set_config('maney.created_via', 'muse', true);
update public.card_bill_actuals a set updated_via = 'muse'
  from public.proposals p
  where p.status = 'approved' and p.kind = 'card_bill_actual' and p.source = 'muse' and p.user_id = a.user_id
    and a.card_id = (p.payload ->> 'card_id')::uuid and a.bill_month = (p.payload ->> 'bill_month')::date;
update public.salary_actuals a set updated_via = 'muse'
  from public.proposals p
  where p.status = 'approved' and p.kind = 'salary_actual' and p.source = 'muse' and p.user_id = a.user_id
    and a.job_id = (p.payload ->> 'job_id')::uuid and a.pay_month = (p.payload ->> 'pay_month')::date;
select set_config('maney.created_via', '', true);
