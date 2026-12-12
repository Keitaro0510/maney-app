// 記録したときのお祝いの順番待ち（D41）。家計簿に記録を足したとき（src/screens/ledger.tsx）に queueCelebration を呼ぶと、
// ホームの棒人間（src/screens/home-land.tsx）が、次に見えたときに takeCelebration で受け取って、コインを跳ねさせて万歳をする。
// 棒人間の動きそのものは、D51 で src/screens/home-land.tsx（丘をぶらぶらする棒人間）に移した
let pendingAt = 0; // 記録した時刻（お祝いを待っているとき。0なら待っていない）
const PENDING_MS = 120000; // 記録してから、この時間（2分）をすぎたら、お祝いはしない

/** 家計簿に記録を足したとき（新しい記録だけ。直したり消したりは数えない）に呼ぶ */
export function queueCelebration(): void { pendingAt = Date.now(); }

/** お祝いを待っていて、まだ新しければ true（受け取ったら、待ちを消す） */
export function takeCelebration(now = Date.now()): boolean {
  if (!pendingAt) return false;
  const fresh = now - pendingAt <= PENDING_MS;
  pendingAt = 0;
  return fresh;
}
