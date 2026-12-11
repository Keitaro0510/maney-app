-- シフトごとに「交通費が出るか」を持つ（D51。2026-12-12 にユーザーが列を足すことを許可）。
-- 今までは、バイト先の交通費（jobs.transport。片道の円）を、すべてのシフトで往復分（×2）足していた。
-- 在宅の日・送ってもらった日など、交通費の出ない日があるので、シフト1件ごとに持てるようにする。
--
-- 設計（正規化）:
-- - 「その日に交通費が出るか」は、シフトの id だけで決まる事実（関数従属）なので、shifts の列にする。3NF のまま
-- - 金額はバイト先の属性なので、今までどおり jobs.transport だけに持つ。シフトには金額を写さない（同じ事実を2か所に置かない）。
--   1回のシフトの交通費 = commute が true なら jobs.transport × 2、false なら 0（アプリの src/money.ts の shiftIncome。MCP も同じものを読む）
-- - not null・既定 true。「わからない（空）」を作らない。今までの行はすべて true になり、今までの数え方のまま変わらない。
--   既定値が定数なので、表を書き直さずに列を足せる。行のトリガーは動かないので、updated_at も行の履歴も変わらず、端末の保存は競合しない
-- - 名前は、金額の jobs.transport（整数）とまぎれないように commute（通勤の交通費が出る日か）にした
--
-- 関数は変えない。apply_op・行の履歴・写し（take_snapshot）・復元（put_row・restore_snapshot・restore_row・undo_op）・
-- ファイルの読み込み（import_backup）は、列を DB から読むので、この列もそのまま保存・復元される。
-- - この列を送らない保存（今のアプリ・今の MCP）は、追加なら true、変更なら今の値のまま
-- - 列のない古い写し・書き出したファイルから戻すと、true になる（列のなかったころは、すべての日に交通費を足していた）
-- - RLS・権限・つなぎ先ごとの書き込みの制限（guard_client_write）・作成元（set_created_via）は、表・行ごとに効くので変わらない
-- - 旧版のアプリへ戻す変換（private.export_to_user_data）には入れない（旧版のアプリには、この考えがない）
-- - カレンダーの共有（shared_calendar）は、お金にかかわる列を返さないので、この列も返さない
--
-- 本番に出す順番: このマイグレーション → MCP の関数（mcp）のデプロイ → アプリの公開。
-- 逆にすると、新しいアプリ・MCP が送る commute を、apply_op が「列がない」で断り、シフトの保存が止まる。

alter table public.shifts
  add column commute boolean not null default true;

comment on column public.shifts.commute is
  'この日に交通費が出るか。true ならバイト先の交通費（jobs.transport）の往復分を給料の見込みに足す。false は在宅・送ってもらった日など、交通費の出ない日（D51）';

comment on column public.jobs.transport is
  '片道の交通費（円）。shifts.commute が true のシフトに、往復分（×2）を給料の見込みに足す';
