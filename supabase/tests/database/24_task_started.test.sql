-- タスクの着手（tasks.started_at。D54）のテスト:
-- 構造・今までの保存（列を送らない）・アプリと MCP の保存・行の履歴・取り消し・写しと復元・古い写し・ファイルの読み込み
-- 実行: npx supabase test db
begin;
create extension if not exists pgtap with schema extensions;
select plan(16);

-- テスト用の1人（A）。架空のデータ
insert into auth.users (id, email) values ('a0000000-0000-4000-8000-000000000001', 'a@example.com');

-- ============================================================
-- 構造（4）
-- ============================================================
select has_column('public', 'tasks', 'started_at', 'タスクに、取りかかった日時の列がある');
select col_type_is('public', 'tasks', 'started_at', 'timestamp with time zone', '取りかかった日時は timestamptz');
select col_is_null('public', 'tasks', 'started_at', '空（未着手）を入れられる');
select isnt(
  col_description('public.tasks'::regclass,
    (select attnum from pg_attribute where attrelid = 'public.tasks'::regclass and attname = 'started_at')),
  null, '列の説明がある');

-- ============================================================
-- 今までの保存のしかた（列を指定しない）（1）
-- ============================================================
insert into public.tasks (id, user_id, title) values
  ('a0000000-0000-4000-8000-0000000024a0', 'a0000000-0000-4000-8000-000000000001', '古いタスク');
select is((select started_at from public.tasks where id = 'a0000000-0000-4000-8000-0000000024a0'), null,
  '列を指定しないタスクは、未着手（空）になる');

-- ============================================================
-- アプリ・MCP の保存（apply_op）（5）
-- ============================================================
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"a0000000-0000-4000-8000-000000000001","role":"authenticated"}', true);

select is(
  public.apply_op($${"id": "0e000000-0000-4000-8000-000000002401", "epoch": 1, "changes": [
    {"table": "tasks", "action": "insert", "id": "a0000000-0000-4000-8000-0000000024a1",
     "row": {"title": "履歴書を書く", "due_date": "2026-12-20", "completed_at": null, "memo": "", "position": 1}},
    {"table": "tasks", "action": "insert", "id": "a0000000-0000-4000-8000-0000000024a2",
     "row": {"title": "宿を予約する", "completed_at": null, "memo": "", "position": 2,
             "started_at": "2026-12-14T10:00:00+09:00"}}
  ]}$$) ->> 'status',
  'applied', '着手中のタスクを、ほかのタスクと1回の保存で入れられる');
select is((select started_at from public.tasks where id = 'a0000000-0000-4000-8000-0000000024a1'), null,
  '列を送らない追加（今のアプリ・今の MCP）は未着手');
select is((select started_at from public.tasks where id = 'a0000000-0000-4000-8000-0000000024a2'), '2026-12-14T10:00:00+09:00'::timestamptz,
  '日時を送ると、着手中になる');

-- 着手にする（MCP の start_task と同じ形）
select is(
  public.apply_op(jsonb_build_object('id', '0e000000-0000-4000-8000-000000002402', 'epoch', 1, 'changes', jsonb_build_array(
    jsonb_build_object('table', 'tasks', 'action', 'update', 'id', 'a0000000-0000-4000-8000-0000000024a1',
      'base', (select updated_at from public.tasks where id = 'a0000000-0000-4000-8000-0000000024a1'),
      'row', jsonb_build_object('started_at', '2026-12-14T11:00:00+09:00'))))) ->> 'status',
  'applied', 'あとから着手中にできる');

-- 列を送らない変更（済みにする）は、取りかかった日時を消さない
select is(
  public.apply_op(jsonb_build_object('id', '0e000000-0000-4000-8000-000000002403', 'epoch', 1, 'changes', jsonb_build_array(
    jsonb_build_object('table', 'tasks', 'action', 'update', 'id', 'a0000000-0000-4000-8000-0000000024a2',
      'base', (select updated_at from public.tasks where id = 'a0000000-0000-4000-8000-0000000024a2'),
      'row', jsonb_build_object('completed_at', '2026-12-14T12:00:00+09:00'))))) ->> 'status',
  'applied', '着手中のタスクを済みにできる');
reset role;

-- ============================================================
-- 行の履歴と、操作の取り消し（2）
-- ============================================================
select is(
  (select array[(old_row ->> 'started_at')::timestamptz, (new_row ->> 'started_at')::timestamptz] from private.row_history
   where row_id = 'a0000000-0000-4000-8000-0000000024a1' and action = 'UPDATE' order by id desc limit 1),
  array[null, '2026-12-14T11:00:00+09:00'::timestamptz], '行の履歴に、着手の前と後の値が残る');

create temp table undone on commit drop as select private.undo_op('0e000000-0000-4000-8000-000000002402') as id;
select is((select started_at from public.tasks where id = 'a0000000-0000-4000-8000-0000000024a1'), null,
  '着手にしたのを取り消すと、未着手に戻る');

-- ============================================================
-- 写しと復元（3）
-- ============================================================
create temp table snap on commit drop as
  select private.take_snapshot('a0000000-0000-4000-8000-000000000001', 'manual') as id;
select is(
  (select (e ->> 'started_at')::timestamptz from private.snapshots s, jsonb_array_elements(s.data -> 'tasks') e
   where s.id = (select id from snap) and e ->> 'id' = 'a0000000-0000-4000-8000-0000000024a2'),
  '2026-12-14T10:00:00+09:00'::timestamptz, '写しに、取りかかった日時が入る');

update public.tasks set started_at = null where id = 'a0000000-0000-4000-8000-0000000024a2';
create temp table restored on commit drop as select private.restore_snapshot((select id from snap)) as id;
select is((select started_at from public.tasks where id = 'a0000000-0000-4000-8000-0000000024a2'), '2026-12-14T10:00:00+09:00'::timestamptz,
  '写しから戻すと、取りかかった日時も戻る');

-- 列を足す前の写し（タスクに started_at がない）から戻すと、すべて未着手になる
create temp table old_snap on commit drop as
  select private.take_snapshot('a0000000-0000-4000-8000-000000000001', 'manual') as id;
update private.snapshots s
set data = jsonb_set(s.data, '{tasks}', (select jsonb_agg(e - 'started_at') from jsonb_array_elements(s.data -> 'tasks') e))
where s.id = (select id from old_snap);
create temp table restored_old on commit drop as select private.restore_snapshot((select id from old_snap)) as id;
select is(
  (select count(*)::int from public.tasks where user_id = 'a0000000-0000-4000-8000-000000000001' and started_at is not null),
  0, '列のない古い写しから戻すと、すべて未着手（空）になる');

-- ============================================================
-- 書き出したファイル（D13）からの読み込み（1）
-- ============================================================
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"a0000000-0000-4000-8000-000000000001","role":"authenticated"}', true);
create temp table imported on commit drop as
  select public.import_backup($${
    "format": "maney-export", "version": 1, "exported_at": "2026-12-14T12:00:00.000Z",
    "tables": {
      "settings": [{"id": "a0000000-0000-4000-8000-0000000024f1", "acct_base": 0, "base_date": "2026-12-01", "budget": 0,
        "other_income": 0, "shift_close_day": 31, "shift_pay_day": 10, "fuyou_limit": "1300000"}],
      "cards": [], "jobs": [], "categories": [], "ledger_entries": [], "shifts": [],
      "plans": [], "fixed_costs": [], "withdrawals": [], "salary_actuals": [], "card_bill_actuals": [],
      "tasks": [
        {"id": "a0000000-0000-4000-8000-0000000024c1", "title": "着手中", "due_date": null, "completed_at": null, "memo": "",
         "position": 0, "tags": [], "started_at": "2026-12-13T09:00:00.000Z"},
        {"id": "a0000000-0000-4000-8000-0000000024c2", "title": "古いファイルの行", "due_date": null, "completed_at": null, "memo": "",
         "position": 1}]
    }
  }$$::jsonb) as r;
select is(
  (select array_agg(started_at order by position) from public.tasks),
  array['2026-12-13T09:00:00.000Z'::timestamptz, null], '読み込むと、取りかかった日時も入る（列のない古いファイルの行は未着手）');
reset role;

select * from finish();
rollback;
