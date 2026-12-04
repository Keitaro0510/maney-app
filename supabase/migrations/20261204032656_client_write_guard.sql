-- Muse など、Claude 以外の MCP クライアントのトークンでは、データを書き換えられないようにする（Issue #238・D46）。
-- OAuth（Supabase Auth の OAuth 2.1 サーバー。D37）で発行されるトークンは、ふつうのログインと同じ JWT に client_id が付いたもの。
-- そのトークンでも、REST の API を直接呼べば、RLS（本人の行だけ）を通ってテーブルに書ける。MCP の側でツールを絞るだけでは守れないので、DB で止める。
-- - アプリのログイン（client_id なし）・Claude（戻り先が claude.ai だけのクライアント）・サーバーの処理（service_role・pg_cron）は、今まで通り書ける
-- - それ以外のクライアント（Muse など）は、読むだけ。書こうとすると、どの経路（直接・apply_op・定義者権限の関数）でもエラーになる
-- 止め方は、文ごとのトリガー（行ごとではない）。定義者権限の関数（RLS を通らない）の中の書き込みも止まる。

-- 今の呼び出しが、どこからか。'app'（アプリ・サーバー）／'claude'／'other'
create or replace function private.request_client_kind()
returns text
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  cid text := nullif(auth.jwt() ->> 'client_id', '');
  uris text;
begin
  if cid is null then return 'app'; end if;
  if cid !~ '^[0-9a-fA-F-]{36}$' then return 'other'; end if;
  select c.redirect_uris into uris from auth.oauth_clients c where c.id = cid::uuid and c.deleted_at is null;
  -- 戻り先が全部 claude.ai のクライアントだけを Claude とみなす（戻り先が claude.ai なら、許可の結果は Claude にしか届かない）
  if uris is not null and btrim(uris) <> '' and not exists (
    select 1 from regexp_split_to_table(btrim(uris), '[\s,]+') as u(uri)
    where u.uri <> '' and u.uri not like 'https://claude.ai/%'
  ) then
    return 'claude';
  end if;
  return 'other';
end;
$$;
revoke all on function private.request_client_kind() from public;
comment on function private.request_client_kind() is '今の呼び出しの出どころ（app・claude・other）。other は読むだけ（D46）';

-- MCP の関数が、出すツールを決めるために読む
create or replace function public.request_client_kind()
returns text
language sql
stable
security definer
set search_path = ''
as $$ select private.request_client_kind() $$;
revoke all on function public.request_client_kind() from public, anon;
grant execute on function public.request_client_kind() to authenticated, service_role;

-- 書き込みの前に呼ぶトリガー
create or replace function private.guard_client_write()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if private.request_client_kind() = 'other' then
    raise exception 'このつなぎ先は読むだけです（書き込みは、アプリで承認したものだけ。D46）'
      using errcode = '42501';
  end if;
  return null;
end;
$$;
revoke all on function private.guard_client_write() from public;

-- public の全テーブルと、定義者権限の関数が書く private のテーブル（カレンダーの共有）に付ける
do $$
declare t regclass;
begin
  for t in
    select c.oid::regclass from pg_class c join pg_namespace n on n.oid = c.relnamespace
    where c.relkind = 'r' and (n.nspname = 'public' or (n.nspname = 'private' and c.relname in ('calendar_shares', 'share_codes')))
  loop
    execute format('create trigger guard_client_write before insert or update or delete or truncate on %s for each statement execute function private.guard_client_write()', t);
  end loop;
end;
$$;
