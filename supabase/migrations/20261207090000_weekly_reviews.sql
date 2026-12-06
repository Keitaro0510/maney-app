-- 週1回のふりかえりの、Claude が書いた文（D49 の段階2）。
-- - ふだんは、アプリが数字を数えて決まった文で出す（段階1）。Claude のスケジュールタスクが動いた週は、MCP の save_weekly_review で、
--   その週（月曜の日付）の文をここに入れる。アプリのポップアップは、この文があれば先に出す
-- - 書けるのは Claude だけ（request_client_kind() = 'claude'）。アプリと Muse は読むだけ（Muse は guard_client_write でも止まる）
-- - 1人・1週に1行。同じ週を書き直したら、上書きする（Claude がやり直したとき）
-- - アプリのデータの読み込み・apply_op・行の履歴・写しには入れない（数字から作り直せる、読むための文）
create table public.weekly_reviews (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  week_start date not null check (extract(isodow from week_start) = 1),
  body text not null check (char_length(btrim(body)) between 1 and 3000),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (user_id, week_start)
);
comment on table public.weekly_reviews is '週1回のふりかえりの、Claude が書いた文（D49）。week_start は月曜。書けるのは Claude だけ';

alter table public.weekly_reviews enable row level security;
create policy "本人の行だけ読める" on public.weekly_reviews for select to authenticated
  using (user_id = (select auth.uid()));
create policy "Claude だけが入れられる" on public.weekly_reviews for insert to authenticated
  with check (user_id = (select auth.uid()) and (select public.request_client_kind()) = 'claude');
create policy "Claude だけが書き直せる" on public.weekly_reviews for update to authenticated
  using (user_id = (select auth.uid()) and (select public.request_client_kind()) = 'claude')
  with check (user_id = (select auth.uid()) and (select public.request_client_kind()) = 'claude');
revoke all on table public.weekly_reviews from anon, authenticated;
grant select, insert, update on table public.weekly_reviews to authenticated;

-- 書き直したら、updated_at を今にする
create or replace function private.touch_weekly_review()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  new.updated_at := now();
  new.user_id := old.user_id;
  new.created_at := old.created_at;
  return new;
end;
$$;
revoke all on function private.touch_weekly_review() from public;
create trigger touch_weekly_review before update on public.weekly_reviews for each row execute function private.touch_weekly_review();

-- Muse など（other）は書けない（D46。public のすべてのテーブルに付ける決まり）
create trigger guard_client_write before insert or update or delete or truncate on public.weekly_reviews
  for each statement execute function private.guard_client_write();
