-- 予定にひもづく準備のタスク（tasks.plan_id。Issue #216・D44）のテスト:
-- 構造・ほかの人の予定にはひもづけられない・予定を消すときの1回の保存（一緒に消す／ひもづけを外す）・安全網・取り消し・写し・読み込み
-- 実行: npx supabase test db
begin;
create extension if not exists pgtap with schema extensions;
select plan(20);

-- テスト用の2人（A と B）。架空のデータ
insert into auth.users (id, email) values
  ('a0000000-0000-4000-8000-000000000001', 'a@example.com'),
  ('b0000000-0000-4000-8000-000000000001', 'b@example.com');

-- ============================================================
-- 構造（3）
-- ============================================================
select col_is_null('public', 'tasks', 'plan_id', 'tasks.plan_id は空でもよい');
select is(
  (select confdeltype from pg_constraint where conrelid = 'public.tasks'::regclass and conname = 'tasks_plan_fkey'),
  'n', '予定が消えたら、ひもづけを外す（on delete set null）');
select is(
  (select array_agg(a.attname::text order by a.attname)
   from pg_constraint c join pg_attribute a on a.attrelid = c.conrelid and a.attnum = any (c.confdelsetcols)
   where c.conrelid = 'public.tasks'::regclass and c.conname = 'tasks_plan_fkey'),
  array['plan_id'], '外すのは plan_id だけ（user_id は残す）');

-- ============================================================
-- A が予定と準備のタスクを入れる（3）
-- ============================================================
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"a0000000-0000-4000-8000-000000000001","role":"authenticated"}', true);

select is(
  public.apply_op($${"id": "0e000000-0000-4000-8000-000000001701", "epoch": 1, "changes": [
    {"table": "plans", "action": "insert", "id": "a0000000-0000-4000-8000-000000001711",
     "row": {"title": "旅行", "start_date": "2026-12-01", "end_date": "2026-12-01", "color": "pink"}},
    {"table": "plans", "action": "insert", "id": "a0000000-0000-4000-8000-000000001712",
     "row": {"title": "歯医者", "start_date": "2026-12-05", "end_date": "2026-12-05", "color": "blue"}},
    {"table": "tasks", "action": "insert", "id": "a0000000-0000-4000-8000-0000000017a1",
     "row": {"title": "宿を予約する", "plan_id": "a0000000-0000-4000-8000-000000001711"}},
    {"table": "tasks", "action": "insert", "id": "a0000000-0000-4000-8000-0000000017a2",
     "row": {"title": "切符を買う", "plan_id": "a0000000-0000-4000-8000-000000001711"}},
    {"table": "tasks", "action": "insert", "id": "a0000000-0000-4000-8000-0000000017a3",
     "row": {"title": "保険証を探す", "plan_id": "a0000000-0000-4000-8000-000000001712"}},
    {"table": "tasks", "action": "insert", "id": "a0000000-0000-4000-8000-0000000017a4",
     "row": {"title": "ひもづけなし"}}
  ]}$$) ->> 'status',
  'applied', '予定と、それにひもづくタスクを、1回の保存で入れられる');
select is(
  (select count(*)::int from public.tasks where plan_id = 'a0000000-0000-4000-8000-000000001711'),
  2, '旅行に、準備のタスクが2つひもづく');
select ok(
  (select plan_id is null from public.tasks where id = 'a0000000-0000-4000-8000-0000000017a4'),
  '予定にひもづかないタスクも、今までどおり入る');
reset role;

-- ============================================================
-- B の予定には、A のタスクをひもづけられない（2）
-- ============================================================
insert into public.plans (id, user_id, title, start_date, end_date, color) values
  ('b0000000-0000-4000-8000-000000001711', 'b0000000-0000-4000-8000-000000000001', 'B の予定', '2026-12-01', '2026-12-01', 'pink');

set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"a0000000-0000-4000-8000-000000000001","role":"authenticated"}', true);
select throws_ok($$
  select public.apply_op('{"id": "0e000000-0000-4000-8000-000000001702", "epoch": 1, "changes": [
    {"table": "tasks", "action": "insert", "id": "a0000000-0000-4000-8000-0000000017a9",
     "row": {"title": "B の予定に", "plan_id": "b0000000-0000-4000-8000-000000001711"}}]}')
$$, '23503', null, 'ほかの人の予定には、ひもづけられない');
select throws_ok($$
  select public.apply_op('{"id": "0e000000-0000-4000-8000-000000001703", "epoch": 1, "changes": [
    {"table": "tasks", "action": "insert", "id": "a0000000-0000-4000-8000-0000000017a9",
     "row": {"title": "ない予定に", "plan_id": "a0000000-0000-4000-8000-00000000ffff"}}]}')
$$, '23503', null, 'ない予定には、ひもづけられない');

-- ============================================================
-- 予定を消すとき: タスクは残す（ひもづけだけ外す）を、1回の保存で（3）
-- タスクを先に直し、予定はそのあとに消す（取り消すとき、予定が先に戻る）
-- ============================================================
select is(
  public.apply_op(jsonb_build_object('id', '0e000000-0000-4000-8000-000000001704', 'epoch', 1, 'changes', jsonb_build_array(
    jsonb_build_object('table', 'tasks', 'action', 'update', 'id', 'a0000000-0000-4000-8000-0000000017a3',
      'base', (select updated_at from public.tasks where id = 'a0000000-0000-4000-8000-0000000017a3'),
      'row', jsonb_build_object('plan_id', null)),
    jsonb_build_object('table', 'plans', 'action', 'delete', 'id', 'a0000000-0000-4000-8000-000000001712',
      'base', (select updated_at from public.plans where id = 'a0000000-0000-4000-8000-000000001712'))))) ->> 'status',
  'applied', '予定を消し、準備のタスクのひもづけを外すのを、1回の保存でできる');
select ok(
  (select plan_id is null from public.tasks where id = 'a0000000-0000-4000-8000-0000000017a3'),
  'タスクは残り、ひもづけだけ外れる');
select ok(
  not exists (select 1 from public.plans where id = 'a0000000-0000-4000-8000-000000001712'),
  '予定は消える');

-- ============================================================
-- 予定を消すとき: 一緒に消すを、1回の保存で（2）
-- ============================================================
select is(
  public.apply_op(jsonb_build_object('id', '0e000000-0000-4000-8000-000000001705', 'epoch', 1, 'changes', jsonb_build_array(
    jsonb_build_object('table', 'tasks', 'action', 'delete', 'id', 'a0000000-0000-4000-8000-0000000017a1',
      'base', (select updated_at from public.tasks where id = 'a0000000-0000-4000-8000-0000000017a1')),
    jsonb_build_object('table', 'tasks', 'action', 'delete', 'id', 'a0000000-0000-4000-8000-0000000017a2',
      'base', (select updated_at from public.tasks where id = 'a0000000-0000-4000-8000-0000000017a2')),
    jsonb_build_object('table', 'plans', 'action', 'delete', 'id', 'a0000000-0000-4000-8000-000000001711',
      'base', (select updated_at from public.plans where id = 'a0000000-0000-4000-8000-000000001711'))))) ->> 'status',
  'applied', '予定と準備のタスクを、1回の保存で一緒に消せる');
select is(
  (select count(*)::int from public.tasks where id in ('a0000000-0000-4000-8000-0000000017a1', 'a0000000-0000-4000-8000-0000000017a2')),
  0, '準備のタスクも消える');
reset role;

-- ============================================================
-- 取り消し: 一緒に消したのを戻すと、ひもづけも戻る（2）
-- ============================================================
create temp table undone on commit drop as select private.undo_op('0e000000-0000-4000-8000-000000001705') as id;
select ok(
  exists (select 1 from public.plans where id = 'a0000000-0000-4000-8000-000000001711'),
  '操作の取り消しで、予定が戻る');
select is(
  (select count(*)::int from public.tasks where plan_id = 'a0000000-0000-4000-8000-000000001711'),
  2, '準備のタスクも、ひもづいたまま戻る');

-- ============================================================
-- 安全網: タスクを直さずに予定だけ消しても、タスクは残り、ひもづけが外れる（2）
-- ============================================================
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"a0000000-0000-4000-8000-000000000001","role":"authenticated"}', true);
select is(
  public.apply_op(jsonb_build_object('id', '0e000000-0000-4000-8000-000000001706', 'epoch', 1, 'changes', jsonb_build_array(
    jsonb_build_object('table', 'plans', 'action', 'delete', 'id', 'a0000000-0000-4000-8000-000000001711',
      'base', (select updated_at from public.plans where id = 'a0000000-0000-4000-8000-000000001711'))))) ->> 'status',
  'applied', '予定だけを消す保存も通る');
select is(
  (select count(*)::int from public.tasks
   where id in ('a0000000-0000-4000-8000-0000000017a1', 'a0000000-0000-4000-8000-0000000017a2')
     and plan_id is null and user_id = 'a0000000-0000-4000-8000-000000000001'),
  2, 'タスクは消えず、ひもづけだけが外れる（user_id は残る）');
reset role;

-- ============================================================
-- 写しと復元・読み込み（3）
-- ============================================================
-- 予定を作り直し、タスクをひもづけてから写す
insert into public.plans (id, user_id, title, start_date, end_date, color) values
  ('a0000000-0000-4000-8000-000000001713', 'a0000000-0000-4000-8000-000000000001', '引っ越し', '2026-12-20', '2026-12-20', 'green');
update public.tasks set plan_id = 'a0000000-0000-4000-8000-000000001713' where id = 'a0000000-0000-4000-8000-0000000017a1';
create temp table snap on commit drop as
  select private.take_snapshot('a0000000-0000-4000-8000-000000000001', 'manual') as id;
select is(
  (select t ->> 'plan_id' from private.snapshots s, jsonb_array_elements(s.data -> 'tasks') t
   where s.id = (select id from snap) and t ->> 'id' = 'a0000000-0000-4000-8000-0000000017a1'),
  'a0000000-0000-4000-8000-000000001713', '写しに plan_id が入る');

delete from public.plans where id = 'a0000000-0000-4000-8000-000000001713';
create temp table restored on commit drop as select private.restore_snapshot((select id from snap)) as id;
select is(
  (select plan_id from public.tasks where id = 'a0000000-0000-4000-8000-0000000017a1'),
  'a0000000-0000-4000-8000-000000001713'::uuid, '写しから戻すと、予定とひもづけも戻る（予定が先に入る）');

-- 書き出したファイル（D13）から読み込んでも、ひもづけが戻る。plan_id のない古いファイルも読める（列がなければ空）
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"a0000000-0000-4000-8000-000000000001","role":"authenticated"}', true);
create temp table imported on commit drop as
  select public.import_backup($${
    "format": "maney-export", "version": 1, "exported_at": "2026-11-29T12:00:00.000Z",
    "tables": {
      "settings": [{"id": "a0000000-0000-4000-8000-0000000017f1", "acct_base": 0, "base_date": "2026-11-01", "budget": 0,
        "other_income": 0, "shift_close_day": 31, "shift_pay_day": 10, "fuyou_limit": "1300000"}],
      "cards": [], "jobs": [], "categories": [], "ledger_entries": [], "shifts": [],
      "plans": [{"id": "a0000000-0000-4000-8000-000000001714", "title": "読み込んだ予定",
        "start_date": "2026-12-24", "end_date": "2026-12-24", "color": "pink", "position": 0}],
      "fixed_costs": [], "withdrawals": [], "salary_actuals": [], "card_bill_actuals": [],
      "tasks": [
        {"id": "a0000000-0000-4000-8000-0000000017b1", "title": "プレゼントを買う", "position": 0,
         "plan_id": "a0000000-0000-4000-8000-000000001714"},
        {"id": "a0000000-0000-4000-8000-0000000017b2", "title": "古いファイルのタスク", "position": 1}]
    }
  }$$::jsonb) as r;
select is(
  (select array_agg(coalesce(plan_id::text, '-') order by title) from public.tasks),
  array['a0000000-0000-4000-8000-000000001714', '-'], '読み込むと、ひもづけも入る（plan_id のない行は、ひもづけなし）');
reset role;

select * from finish();
rollback;
