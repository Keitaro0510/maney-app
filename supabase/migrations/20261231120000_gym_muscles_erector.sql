-- ジムの種目の部位に、脊柱起立筋（erector）を足す（D24 の決定3の続き。gymapp のフォームの画面で光らせ、分析にも数えるため）。
-- 部位の一覧（15）: chest 胸 / delt_front 肩（前部）/ delt_side 肩（中部）/ delt_rear 肩（後部）/ lats 広背筋 /
--   upper_back 僧帽筋・菱形筋 / erector 脊柱起立筋 / biceps 上腕二頭筋 / triceps 上腕三頭筋 / forearm 前腕 / abs 腹 /
--   glutes 臀部 / quads 大腿四頭筋 / hamstrings ハムストリング / calves ふくらはぎ
-- gym_exercises の check 2つ（主・補助）を、同じ名前で作り直すだけ。行は変えない（今ある種目への割り当ては、D24 と同じく、本番に別に書き込む）。
-- - 1つの文で、外して付ける（見張りのない間ができず、行の見直しも1回で済む）
-- - 一覧を増やすだけなので、今ある行は必ず通る。「主の部位を、補助にも入れない」の check は変えない
-- - apply_op・行の履歴・写し・復元・ファイルの読み込みは変えない（どれも列を名前で扱い、部位の一覧を持たない）
--
-- 本番に出す順番: このマイグレーション → gymapp の公開 → 今ある種目への割り当て。
-- 逆にすると、gymapp が erector を送ったときに apply_op が断り（23514）、その端末で、あとに記録したものまで送れなくなる。
-- 14 に戻すときは、先に erector の入った行を直す（残っていると check を付けられず、erector の入った写しからも戻せない）。

alter table public.gym_exercises
  drop constraint gym_exercises_primary_muscle_check,
  drop constraint gym_exercises_secondary_muscles_check,
  add constraint gym_exercises_primary_muscle_check check (
    primary_muscle is null or primary_muscle = any (array[
      'chest', 'delt_front', 'delt_side', 'delt_rear', 'lats', 'upper_back', 'erector', 'biceps', 'triceps',
      'forearm', 'abs', 'glutes', 'quads', 'hamstrings', 'calves']::text[])),
  add constraint gym_exercises_secondary_muscles_check check (
    secondary_muscles <@ array[
      'chest', 'delt_front', 'delt_side', 'delt_rear', 'lats', 'upper_back', 'erector', 'biceps', 'triceps',
      'forearm', 'abs', 'glutes', 'quads', 'hamstrings', 'calves']::text[]);
