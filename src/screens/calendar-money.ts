// カレンダーの、その日のお金の行（給料の入金・締め日・カードの締め日と引き落とし・毎月のお金・ATM）。
// 一覧（calendar.tsx）と時間の枠の終日の段（calendar-time.tsx）が、同じものを使う（D55 の3つ目）
import { currentRows, rowsOf } from '../sync.ts';
import { withdrawalsOn } from '../withdrawals.ts';
import { viaOf } from '../proposals.ts';
import { gY, gM, gD, addM, ds2d, monthDay, fmtMD } from '../dates.ts';
import { allJobs, jobPayDay, jobCloseDayNum, getActualSalary, totalShiftIncForJob } from '../shifts.ts';
import { monthlyRowsIn, monthlyPayLabel } from './monthly.tsx';
import { allCards, cardCloseDay, cardCycleForBillMonth, getActualCard } from '../cards.ts';

/** お金の行。amount は金額（締め日は null）。chip は時間の枠の終日の段にも出すもの（給料の入金・カードの引き落とし・毎月のお金） */
export interface MoneyItem { title: string; sub: string; amount: number | null; income: boolean; chip: boolean }

const join = (...xs: (string | false | null | undefined)[]): string => xs.filter(Boolean).join('・');

/** その日のお金の行（一覧の並び） */
export function moneyOnDay(ds: string): MoneyItem[] {
  const d = ds2d(ds), y = d.getFullYear(), m = d.getMonth(), day = d.getDate();
  const rows = currentRows();
  const items: MoneyItem[] = [];
  allJobs().forEach(job => {
    const jPayD = monthDay(y, m, jobPayDay(job)), jShimeD = jobCloseDayNum(job, y, m);
    if (day === jPayD) {
      const sm = addM(y, m, -1);
      const act = getActualSalary(job.id, sm.y, sm.m);
      const si = act ? act.actual_amount : totalShiftIncForJob(job.id, sm.y, sm.m);
      const actVia = act ? viaOf(rows, 'salary_actuals', act.id) : ''; // 実額を Claude・Muse の提案で確定したなど（D46）
      if (si > 0) items.push({ title: job.name, sub: join('給料の入金', act && '実額', actVia), amount: si, income: true, chip: true });
    }
    if (day === jShimeD && day !== jPayD) items.push({ title: job.name, sub: 'バイトの締め日', amount: null, income: false, chip: false });
  });
  allCards().forEach(card => {
    const cl = cardCloseDay(card, y, m), billD = monthDay(y, m, card.bill_day);
    if (!card.deleted_at && day === cl) {
      const billM = addM(y, m, 1);
      const isPending = new Date(y, m, cl) >= new Date(gY(), gM(), gD());
      items.push({ title: card.name, sub: join('カードの締め日', isPending && '集計中', `${billM.m + 1}月${monthDay(billM.y, billM.m, card.bill_day)}日に引き落とし`), amount: null, income: false, chip: false });
    }
    if (day === billD) {
      const actual = getActualCard(card.id, y, m);
      const billCycle = cardCycleForBillMonth(card, y, m);
      const amt = actual ? actual.actual_amount : billCycle.amount;
      if (card.deleted_at && !amt) return; // 削除したカードは、引き落とす分があるときだけ出す
      const isFuture = new Date(y, m, billD) > new Date(gY(), gM(), gD());
      const actualVia = actual ? viaOf(rows, 'card_bill_actuals', actual.id) : ''; // 実額を Muse の提案で入れたなど（D46）
      items.push({ title: card.name, sub: join(isFuture ? 'カードの引き落とし予定日' : 'カードの引き落とし日', actual && '実額', actualVia, `${fmtMD(billCycle.cs)}〜${fmtMD(billCycle.ce)} の利用分`), amount: amt, income: false, chip: true });
    }
  });
  monthlyRowsIn(y, m).filter(fc => monthDay(y, m, fc.day) === day)
    .forEach(fc => items.push({ title: fc.name, sub: `毎月のお金・${monthlyPayLabel(fc)}`, amount: fc.amount, income: fc.kind === 'income', chip: true }));
  withdrawalsOn(rowsOf('withdrawals'), ds).forEach(w => items.push({ title: '現金を引き出し', sub: 'ATM', amount: w.amount, income: false, chip: false }));
  return items;
}
