-- 銀行・カードの明細の照合（D52。20261212150000_statement_reconcile.sql）のテスト:
-- 家計簿の列（照合済みの印・作成元）・記録の追加と明細で置き換えの提案・承認のしかた（置き換える・別に足す）・
-- 同じ明細の行は二度と提案できない・承認はアプリだけ
-- 実行: npx supabase test db
begin;
create extension if not exists pgtap with schema extensions;
select plan(26);

insert into auth.users (id, email) values ('a0000000-0000-4000-8000-000000000001', 'a@example.com');
insert into auth.oauth_clients (id, registration_type, redirect_uris, grant_types, client_name, client_type, token_endpoint_auth_method) values
  ('c1000000-0000-4000-8000-000000000001', 'dynamic', 'https://claude.ai/api/mcp/auth_callback', 'authorization_code', 'Claude', 'public', 'none');
insert into public.cards (id, user_id, name, close_day, bill_day, position) values
  ('d0000000-0000-4000-8000-000000000001', 'a0000000-0000-4000-8000-000000000001', '楽天カード', 31, 27, 0);
insert into public.categories (id, user_id, kind, name, position) values
  ('e0000000-0000-4000-8000-000000000001', 'a0000000-0000-4000-8000-000000000001', 'expense', '食費', 0),
  ('e0000000-0000-4000-8000-000000000002', 'a0000000-0000-4000-8000-000000000001', 'expense', '外食', 1);
-- 自分で手で入れた記録（昼ごはん・食費・¥1,500・楽天カード）
insert into public.ledger_entries (id, user_id, date, kind, amount, name, memo, category_id, payment_method, card_id, position) values
  ('f0000000-0000-4000-8000-000000000001', 'a0000000-0000-4000-8000-000000000001', '2026-12-05', 'expense', 1500, '昼ごはん', '友だちと',
   'e0000000-0000-4000-8000-000000000001', 'card', 'd0000000-0000-4000-8000-000000000001', 0);

set local role authenticated;

-- ============================================================
-- 構造（3）
-- ============================================================
select is(
  (select count(*)::int from information_schema.columns where table_schema = 'public' and table_name = 'ledger_entries'
     and column_name in ('statement_ref', 'created_via', 'updated_via')),
  3, '家計簿に、照合済みの印と作成元の列がある');
select is((select statement_ref from public.ledger_entries), null, '今までの記録は、照合していない（空）');
select ok(exists (select 1 from pg_trigger where tgrelid = 'public.ledger_entries'::regclass and tgname = 'set_created_via'),
  '家計簿にも、作成元を決めるトリガーがある');

-- ============================================================
-- Claude が提案する（5）
-- ============================================================
select set_config('request.jwt.claims', '{"sub":"a0000000-0000-4000-8000-000000000001","role":"authenticated","client_id":"c1000000-0000-4000-8000-000000000001"}', true);
select lives_ok($$ select public.propose('ledger_replace', '{
  "entry_id":"f0000000-0000-4000-8000-000000000001","statement_ref":"rakuten_card/楽天カード(Visa)|2026-12-05|1530|expense|スキヤ",
  "date":"2026-12-05","kind":"expense","amount":1530,"name":"すき家","category_id":"e0000000-0000-4000-8000-000000000002",
  "payment_method":"card","card_id":"d0000000-0000-4000-8000-000000000001","statement_text":"スキヤ"}', 'Moneytree の明細') $$,
  'Claude は「明細で置き換え」を提案できる');
select lives_ok($$ select public.propose('ledger_entry', '{
  "statement_ref":"rakuten_card/楽天カード(Visa)|2026-12-06|5608|expense|UBER *EATS",
  "date":"2026-12-06","kind":"expense","amount":5608,"name":"Uber Eats","category_id":"e0000000-0000-4000-8000-000000000002",
  "payment_method":"card","card_id":"d0000000-0000-4000-8000-000000000001","statement_text":"UBER *EATS"}') $$,
  'Claude は「記録の追加」を提案できる');
select throws_ok($$ select public.propose('ledger_entry', '{"statement_ref":"rakuten_card/楽天カード(Visa)|2026-12-06|5608|expense|UBER *EATS","date":"2026-12-06"}') $$,
  '23505', null, '同じ明細の行は、二度と提案できない');
select throws_ok($$ select public.propose('ledger_replace', '{"date":"2026-12-06"}') $$,
  '22023', null, '置き換えには、明細の行と置き換える記録が要る');
select throws_ok($$ select public.decide_proposal((select id from public.proposals where kind = 'ledger_entry'), true) $$,
  '42501', null, 'Claude は承認できない');

-- ============================================================
-- アプリで承認する: 置き換え（7）
-- ============================================================
select set_config('request.jwt.claims', '{"sub":"a0000000-0000-4000-8000-000000000001","role":"authenticated"}', true);
select throws_ok($$ select public.decide_proposal((select id from public.proposals where kind = 'ledger_replace'), true, 'merge') $$,
  '22023', null, '承認のしかたは replace か add だけ');
select is(public.decide_proposal((select id from public.proposals where kind = 'ledger_replace'), true) ->> 'status', 'applied',
  '置き換えを承認すると保存される（しかたを省くと置き換え）');
select is((select name || '|' || amount || '|' || category_id::text || '|' || memo from public.ledger_entries where id = 'f0000000-0000-4000-8000-000000000001'),
  'すき家|1530|e0000000-0000-4000-8000-000000000002|友だちと', '名前・金額・カテゴリが明細のものになり、メモは残る');
select is((select statement_ref from public.ledger_entries where id = 'f0000000-0000-4000-8000-000000000001'),
  'rakuten_card/楽天カード(Visa)|2026-12-05|1530|expense|スキヤ', '照合済みの印が付く');
select is((select coalesce(created_via, 'app') || ' ' || updated_via from public.ledger_entries where id = 'f0000000-0000-4000-8000-000000000001'),
  'app claude_proposal', '作成元はアプリのまま、最後に変えたのは Claude の提案');
select is((select count(*)::int from public.ledger_entries), 1, '置き換えなので、記録は増えない');
select is((select result ->> 'mode' from public.proposals where kind = 'ledger_replace'), 'replace', '提案に、置き換えたことが残る');

-- ============================================================
-- 記録の追加を承認（3）
-- ============================================================
select is(public.decide_proposal((select id from public.proposals where kind = 'ledger_entry'), true) ->> 'status', 'applied', '追加を承認すると保存される');
select is((select name || '|' || amount || '|' || payment_method || '|' || created_via || '|' || statement_ref from public.ledger_entries where name = 'Uber Eats'),
  'Uber Eats|5608|card|claude_proposal|rakuten_card/楽天カード(Visa)|2026-12-06|5608|expense|UBER *EATS', '明細の内容で入り、作成元は Claude の提案');
select is(public.decide_proposal((select id from public.proposals where kind = 'ledger_entry'), true) ->> 'status', 'already', '二重に承認されない');

-- ============================================================
-- 置き換えの提案を「別に追加」で承認（3）
-- ============================================================
insert into public.ledger_entries (id, user_id, date, kind, amount, name, category_id, payment_method, card_id, position) values
  ('f0000000-0000-4000-8000-000000000002', 'a0000000-0000-4000-8000-000000000001', '2026-12-07', 'expense', 700, 'コーヒー',
   'e0000000-0000-4000-8000-000000000001', 'card', 'd0000000-0000-4000-8000-000000000001', 5);
select set_config('request.jwt.claims', '{"sub":"a0000000-0000-4000-8000-000000000001","role":"authenticated","client_id":"c1000000-0000-4000-8000-000000000001"}', true);
select public.propose('ledger_replace', '{
  "entry_id":"f0000000-0000-4000-8000-000000000002","statement_ref":"rakuten_card/楽天カード(Visa)|2026-12-07|698|expense|UBER *ONE",
  "date":"2026-12-07","kind":"expense","amount":698,"name":"Uber One","category_id":"e0000000-0000-4000-8000-000000000001",
  "payment_method":"card","card_id":"d0000000-0000-4000-8000-000000000001"}');
select set_config('request.jwt.claims', '{"sub":"a0000000-0000-4000-8000-000000000001","role":"authenticated"}', true);
select is(public.decide_proposal((select id from public.proposals where payload ->> 'name' = 'Uber One'), true, 'add') ->> 'status', 'applied',
  '置き換えの提案を「別に追加」で承認できる');
select is((select name || '|' || amount || '|' || coalesce(statement_ref, '空') from public.ledger_entries where id = 'f0000000-0000-4000-8000-000000000002'),
  'コーヒー|700|空', '手で入れた記録はそのまま');
select is((select amount from public.ledger_entries where name = 'Uber One'), 698, '明細の行は、別の記録として入る');

-- ============================================================
-- 消した記録の置き換え・却下・アプリの印の値（5）
-- ============================================================
select set_config('request.jwt.claims', '{"sub":"a0000000-0000-4000-8000-000000000001","role":"authenticated","client_id":"c1000000-0000-4000-8000-000000000001"}', true);
select public.propose('ledger_replace', '{
  "entry_id":"f0000000-0000-4000-8000-0000000000ff","statement_ref":"x|2026-12-08|100|expense|消えた",
  "date":"2026-12-08","kind":"expense","amount":100,"name":"消えた","category_id":"e0000000-0000-4000-8000-000000000001",
  "payment_method":"card","card_id":"d0000000-0000-4000-8000-000000000001"}');
select set_config('request.jwt.claims', '{"sub":"a0000000-0000-4000-8000-000000000001","role":"authenticated"}', true);
select is(public.decide_proposal((select id from public.proposals where payload ->> 'name' = '消えた'), true) ->> 'status', 'missing',
  '置き換える記録が見つからなければ、保存せずに知らせる');
select is((select status from public.proposals where payload ->> 'name' = '消えた'), 'pending', '承認待ちのまま（「別に追加」を選び直せる）');
select is(public.decide_proposal((select id from public.proposals where payload ->> 'name' = '消えた'), false) ->> 'status', 'rejected', '却下できる');
select throws_ok($$ select public.propose('ledger_entry', '{"statement_ref":"x|2026-12-08|100|expense|消えた"}') $$,
  '23505', null, '却下した明細の行も、二度と提案できない');
select throws_ok($$ insert into public.ledger_entries (user_id, date, kind, amount, name, category_id, payment_method, created_via)
  values ('a0000000-0000-4000-8000-000000000001', '2026-12-09', 'expense', 1, 'x', 'e0000000-0000-4000-8000-000000000001', 'cash', 'someone') $$,
  '23514', null, '作成元は決まった値のほかは入らない');

select * from finish();
rollback;
