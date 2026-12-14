-- タスクに「着手中」の段階を持つ（D54。2026-12-14 にユーザーが列を足すことを決めた）。
-- タスクは Claude（Duet）とのチャットで進めることが多い。取りかかったか（着手中）を maney に残し、アプリから見えるようにする。
--
-- 設計:
-- - 「取りかかった日時」は、タスクの id だけで決まる事実なので、tasks の列にする（completed_at と同じ考え方）
-- - 段階は列の組み合わせで決まる。別に status の列は持たない（同じ事実を2か所に置かない）
--     未着手: started_at が空・completed_at が空
--     着手中: started_at あり・completed_at が空
--     済み:   completed_at あり（started_at はあってもなくてもよい。着手を飛ばして済みにしてもよい）
-- - 空を許す・既定値なし。今までの行は、すべて未着手（空）のまま。行のトリガーは動かないので、updated_at も行の履歴も変わらない
-- - started_at と completed_at の前後は検査しない（端末ごとの時計のずれで、保存が止まらないように）
--
-- 関数は変えない。apply_op・行の履歴・写し（take_snapshot）・復元（put_row・restore_snapshot・restore_row・undo_op）・
-- ファイルの読み込み（import_backup）は、列を DB から読むので、この列もそのまま保存・復元される。
-- - この列を送らない保存（今のアプリ・今の MCP）は、追加なら空（未着手）、変更なら今の値のまま
-- - 列のない古い写し・書き出したファイルから戻すと、空（未着手）になる
-- - 提案の承認（decide_proposal）で作るタスクは、列を送らないので未着手
-- - RLS・権限・つなぎ先ごとの書き込みの制限（guard_client_write）・作成元（set_created_via）は、表・行ごとに効くので変わらない
-- - 旧版のアプリへ戻す変換（private.export_to_user_data）には入れない（旧版のアプリには、この考えがない）
--
-- 本番に出す順番: このマイグレーション → MCP の関数（mcp）のデプロイ → アプリの公開。
-- 逆にすると、新しいアプリ・MCP が送る started_at を、apply_op が「列がない」で断り、タスクの保存が止まる。

alter table public.tasks
  add column started_at timestamptz;

comment on column public.tasks.started_at is
  '取りかかった日時（空なら未着手）。completed_at が空のあいだは「着手中」。済みにしても消さない（D54）';
