-- 予定にひもづく準備のタスク（Issue #216・Phase 6・D2・D44）: tasks に plan_id を足す。
-- アプリは端末にデータの写しを持っている（送信待ちで同期）。予定を消すときは、アプリと MCP が、同じ1回の保存（apply_op）で
-- ひもづいたタスクも直す（一緒に消す・ひもづけを外す）。ここでの外部キーの on delete set null は、それをすり抜けたときの安全網。
-- apply_op・写し・読み込みは、テーブルの列を DB から読むので、列を足すだけで plan_id も保存・復元される（関数は変えない）。

-- 予定の (user_id, id) を参照できるようにする（ほかの人の予定には、ひもづけられない。cards・jobs と同じ作り）
alter table public.plans add constraint plans_user_id_id_key unique (user_id, id);

alter table public.tasks add column plan_id uuid;
comment on column public.tasks.plan_id is '準備のタスクがひもづく予定（なくてもよい）。何日もある予定は初日の予定にひもづける（D44）';

-- 予定が消えたら、ひもづけだけを外す（user_id は残す。Postgres 15 からの列の指定）
alter table public.tasks
  add constraint tasks_plan_fkey foreign key (user_id, plan_id)
  references public.plans (user_id, id) on delete set null (plan_id);

-- 予定を消すときに、ひもづいたタスクを探す（外部キーの set null と、アプリの読み込みは user_id で絞る）
create index tasks_user_plan_idx on public.tasks (user_id, plan_id) where plan_id is not null;
