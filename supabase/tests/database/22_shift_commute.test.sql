-- シフトごとの交通費（shifts.commute。D51）のテスト:
-- 構造・今までの保存（列を送らない）・アプリと MCP の保存・行の履歴・取り消し・写しと復元・古い写し・ファイルの読み込み
-- 実行: npx supabase test db
begin;
create extension if not exists pgtap with schema extensions;
select plan(21);

-- テスト用の1人（A）とバイト先。架空のデータ
insert into auth.users (id, email) values ('a0000000-0000-4000-8000-000000000001', 'a@example.com');
insert into public.jobs (id, user_id, name, color, wage, transport) values
  ('a0000000-0000-4000-8000-0000000022b1', 'a0000000-0000-4000-8000-000000000001', 'カフェ', 'blue', 1200, 200);

-- ============================================================
-- 構造（5）
-- ============================================================
select has_column('public', 'shifts', 'commute', 'シフトに、交通費が出るかの列がある');
select col_type_is('public', 'shifts', 'commute', 'boolean', '交通費が出るかは真偽値');
select col_not_null('public', 'shifts', 'commute', '空（わからない）は入らない');
select col_default_is('public', 'shifts', 'commute', 'true', '既定は true（今までどおり交通費を足す）');
select isnt(
  col_description('public.shifts'::regclass,
    (select attnum from pg_attribute where attrelid = 'public.shifts'::regclass and attname = 'commute')),
  null, '列の説明がある');

-- ============================================================
-- 今までの保存のしかた（列を指定しない）（1）
-- ============================================================
insert into public.shifts (id, user_id, date, job_id, start_time, end_time, wage, rest_minutes) values
  ('a0000000-0000-4000-8000-0000000022a0', 'a0000000-0000-4000-8000-000000000001', '2026-12-01',
   'a0000000-0000-4000-8000-0000000022b1', '10:00', '15:00', 1200, 0);
select ok((select commute from public.shifts where id = 'a0000000-0000-4000-8000-0000000022a0'),
  '列を指定しないシフトは、交通費が出る日（true）になる');

-- ============================================================
-- アプリ・MCP の保存（apply_op）（7）
-- ============================================================
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"a0000000-0000-4000-8000-000000000001","role":"authenticated"}', true);

select is(
  public.apply_op($${"id": "0e000000-0000-4000-8000-000000002201", "epoch": 1, "changes": [
    {"table": "shifts", "action": "insert", "id": "a0000000-0000-4000-8000-0000000022a1",
     "row": {"date": "2026-12-02", "job_id": "a0000000-0000-4000-8000-0000000022b1", "start_time": "10:00", "end_time": "15:00", "wage": 1200}},
    {"table": "shifts", "action": "insert", "id": "a0000000-0000-4000-8000-0000000022a2",
     "row": {"date": "2026-12-03", "job_id": "a0000000-0000-4000-8000-0000000022b1", "start_time": "10:00", "end_time": "15:00", "wage": 1200,
             "commute": false}}
  ]}$$) ->> 'status',
  'applied', '交通費の出ない日のシフトを、ほかのシフトと1回の保存で入れられる');
select ok((select commute from public.shifts where id = 'a0000000-0000-4000-8000-0000000022a1'),
  '列を送らない追加（今のアプリ・今の MCP）は true');
select ok((select not commute from public.shifts where id = 'a0000000-0000-4000-8000-0000000022a2'),
  'false を送ると、交通費の出ない日になる');

-- 列を送らない変更は、今の値のまま
select is(
  public.apply_op(jsonb_build_object('id', '0e000000-0000-4000-8000-000000002202', 'epoch', 1, 'changes', jsonb_build_array(
    jsonb_build_object('table', 'shifts', 'action', 'update', 'id', 'a0000000-0000-4000-8000-0000000022a2',
      'base', (select updated_at from public.shifts where id = 'a0000000-0000-4000-8000-0000000022a2'),
      'row', jsonb_build_object('rest_minutes', 30))))) ->> 'status',
  'applied', 'ほかの列だけを変えられる');
select ok((select not commute from public.shifts where id = 'a0000000-0000-4000-8000-0000000022a2'),
  '列を送らない変更（今のアプリ・今の MCP）では、交通費の出ない日のまま');

select is(
  public.apply_op(jsonb_build_object('id', '0e000000-0000-4000-8000-000000002203', 'epoch', 1, 'changes', jsonb_build_array(
    jsonb_build_object('table', 'shifts', 'action', 'update', 'id', 'a0000000-0000-4000-8000-0000000022a1',
      'base', (select updated_at from public.shifts where id = 'a0000000-0000-4000-8000-0000000022a1'),
      'row', jsonb_build_object('commute', false))))) ->> 'status',
  'applied', 'あとから、交通費の出ない日に直せる');

select throws_ok($$
  select public.apply_op('{"id": "0e000000-0000-4000-8000-000000002204", "epoch": 1, "changes": [
    {"table": "shifts", "action": "insert", "id": "a0000000-0000-4000-8000-0000000022a9",
     "row": {"date": "2026-12-04", "job_id": "a0000000-0000-4000-8000-0000000022b1", "start_time": "10:00", "end_time": "15:00", "wage": 1200,
             "commute": null}}]}')
$$, '23502', null, '空（null）は入らない');
reset role;

-- ============================================================
-- 行の履歴と、操作の取り消し（3）
-- ============================================================
select is(
  (select array[old_row ->> 'commute', new_row ->> 'commute'] from private.row_history
   where row_id = 'a0000000-0000-4000-8000-0000000022a1' and action = 'UPDATE' order by id desc limit 1),
  array['true', 'false'], '行の履歴に、変える前と後の値が残る');

set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"a0000000-0000-4000-8000-000000000001","role":"authenticated"}', true);
select is(
  public.apply_op(jsonb_build_object('id', '0e000000-0000-4000-8000-000000002205', 'epoch', 1, 'changes', jsonb_build_array(
    jsonb_build_object('table', 'shifts', 'action', 'delete', 'id', 'a0000000-0000-4000-8000-0000000022a2',
      'base', (select updated_at from public.shifts where id = 'a0000000-0000-4000-8000-0000000022a2'))))) ->> 'status',
  'applied', '交通費の出ない日のシフトを消す');
reset role;

create temp table undone on commit drop as select private.undo_op('0e000000-0000-4000-8000-000000002205') as id;
select ok((select not commute from public.shifts where id = 'a0000000-0000-4000-8000-0000000022a2'),
  '消したのを取り消すと、交通費の出ない日のまま戻る');

-- ============================================================
-- 写しと復元（3）
-- ============================================================
create temp table snap on commit drop as
  select private.take_snapshot('a0000000-0000-4000-8000-000000000001', 'manual') as id;
select is(
  (select e ->> 'commute' from private.snapshots s, jsonb_array_elements(s.data -> 'shifts') e
   where s.id = (select id from snap) and e ->> 'id' = 'a0000000-0000-4000-8000-0000000022a2'),
  'false', '写しに、交通費が出るかが入る');

update public.shifts set commute = true where id = 'a0000000-0000-4000-8000-0000000022a2';
create temp table restored on commit drop as select private.restore_snapshot((select id from snap)) as id;
select ok((select not commute from public.shifts where id = 'a0000000-0000-4000-8000-0000000022a2'),
  '写しから戻すと、交通費の出ない日も戻る');

-- 列を足す前の写し（シフトに commute がない）から戻すと、true になる（そのころは、すべての日に交通費を足していた）
create temp table old_snap on commit drop as
  select private.take_snapshot('a0000000-0000-4000-8000-000000000001', 'manual') as id;
update private.snapshots s
set data = jsonb_set(s.data, '{shifts}', (select jsonb_agg(e - 'commute') from jsonb_array_elements(s.data -> 'shifts') e))
where s.id = (select id from old_snap);
create temp table restored_old on commit drop as select private.restore_snapshot((select id from old_snap)) as id;
select is(
  (select array_agg(commute order by date) from public.shifts where user_id = 'a0000000-0000-4000-8000-000000000001'),
  array[true, true, true], '列のない古い写しから戻すと、すべて交通費が出る日（true）になる');

-- ============================================================
-- 書き出したファイル（D13）からの読み込み（2）
-- ============================================================
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"a0000000-0000-4000-8000-000000000001","role":"authenticated"}', true);
create temp table imported on commit drop as
  select public.import_backup($${
    "format": "maney-export", "version": 1, "exported_at": "2026-12-12T12:00:00.000Z",
    "tables": {
      "settings": [{"id": "a0000000-0000-4000-8000-0000000022f1", "acct_base": 0, "base_date": "2026-12-01", "budget": 0,
        "other_income": 0, "shift_close_day": 31, "shift_pay_day": 10, "fuyou_limit": "1300000"}],
      "cards": [],
      "jobs": [{"id": "a0000000-0000-4000-8000-0000000022b2", "name": "本屋", "color": "green", "wage": 1100, "transport": 300, "position": 0}],
      "categories": [], "ledger_entries": [],
      "shifts": [
        {"id": "a0000000-0000-4000-8000-0000000022c1", "date": "2026-12-10", "job_id": "a0000000-0000-4000-8000-0000000022b2",
         "start_time": "10:00:00", "end_time": "15:00:00", "wage": 1100, "rest_minutes": 0, "position": 0, "commute": false},
        {"id": "a0000000-0000-4000-8000-0000000022c2", "date": "2026-12-11", "job_id": "a0000000-0000-4000-8000-0000000022b2",
         "start_time": "10:00:00", "end_time": "15:00:00", "wage": 1100, "rest_minutes": 0, "position": 1}],
      "plans": [], "fixed_costs": [], "withdrawals": [], "salary_actuals": [], "card_bill_actuals": [], "tasks": []
    }
  }$$::jsonb) as r;
select is(
  (select array_agg(commute order by date) from public.shifts),
  array[false, true], '読み込むと、交通費が出るかも入る（列のない古いファイルの行は true）');

select throws_ok($$
  select public.import_backup('{
    "format": "maney-export", "version": 1, "exported_at": "2026-12-12T12:00:00.000Z",
    "tables": {
      "settings": [{"id": "a0000000-0000-4000-8000-0000000022f1", "acct_base": 0, "base_date": "2026-12-01", "budget": 0,
        "other_income": 0, "shift_close_day": 31, "shift_pay_day": 10, "fuyou_limit": "1300000"}],
      "cards": [],
      "jobs": [{"id": "a0000000-0000-4000-8000-0000000022b2", "name": "本屋", "color": "green", "wage": 1100, "position": 0}],
      "categories": [], "ledger_entries": [],
      "shifts": [
        {"id": "a0000000-0000-4000-8000-0000000022c3", "date": "2026-12-12", "job_id": "a0000000-0000-4000-8000-0000000022b2",
         "start_time": "10:00:00", "end_time": "15:00:00", "wage": 1100, "rest_minutes": 0, "position": 0, "commute": null}],
      "plans": [], "fixed_costs": [], "withdrawals": [], "salary_actuals": [], "card_bill_actuals": [], "tasks": []
    }
  }'::jsonb)
$$, '23502', null, 'ファイルの中で空（null）なら、読み込まずに止める');
reset role;

select * from finish();
rollback;
