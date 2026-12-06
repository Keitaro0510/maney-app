// 設定タブ。カードと ATM の表示はそれぞれの画面モジュールに任せる（D20 の 4）。
// 設定とカテゴリは、互換の st を通さず、settings・categories の行を直接読み書きする（D47 の手順6）
import { renderHome } from './home.ts';
import { saveRows, currentRows } from '../sync.ts';
import { settingsOf, settingsChange } from '../settings.ts';
import { categoryNames, categoryListChanges, type Kind } from '../categories.ts';
import { getToday } from '../dates.ts';
import { inputById, selectById, elementById, escapeHtml, toast } from '../ui.ts';
import { renderCal } from './calendar.ts';
import { renderCardList } from './cards.ts';
import { renderWdHist } from './atm.ts';
import { initShareSection } from './share-settings.ts';
import { initPushSection } from './push-settings.ts';

const changeOptions = () => ({ newId: () => crypto.randomUUID(), now: new Date().toISOString() });
/** カテゴリの一覧を names にして保存する（消したものは削除済みにする。削除済みと同じ名前で足すと、その行を戻す） */
function saveCategoryList(kind: Kind, names: string[]): void {
  const changes = categoryListChanges(currentRows(), kind, names, changeOptions());
  if (changes.length && !saveRows(changes)) return;
  renderCatTags();
}
function addCategory(kind: Kind, inputId: string): void {
  const e = inputById(inputId), v = e.value.trim(), names = categoryNames(currentRows(), kind);
  if (!v || names.includes(v)) return;
  saveCategoryList(kind, [...names, v]);
  e.value = '';
}
/** 最後の1つは消せない（記録で選ぶカテゴリがなくなるため） */
function deleteCategory(kind: Kind, name: string): void {
  const names = categoryNames(currentRows(), kind);
  if (names.length <= 1 || !names.includes(name)) return;
  saveCategoryList(kind, names.filter(n => n !== name));
}
export const addCatExp = (): void => addCategory('expense', 'new-cat-exp');
export const addCatInc = (): void => addCategory('income', 'new-cat-inc');
export const delCatExp = (name: string): void => deleteCategory('expense', name);
export const delCatInc = (name: string): void => deleteCategory('income', name);
export function renderCatTags(): void {
  const e = document.getElementById('cat-exp-tags'), n = document.getElementById('cat-inc-tags'), rows = currentRows();
  const tags = (names: string[]): string => names.map(c => `<span class="cat-tag">${escapeHtml(c)}<button type="button" class="cat-tag-del" aria-label="「${escapeHtml(c)}」を消す" data-cat-name="${escapeHtml(c)}">×</button></span>`).join('');
  if (e) e.innerHTML = tags(categoryNames(rows, 'expense'));
  if (n) n.innerHTML = tags(categoryNames(rows, 'income'));
}
export function initSettingTab(): void {
  const s = settingsOf(currentRows(), getToday());
  inputById('set-bal').value = String(s.acct_base || ''); inputById('set-bal-date').value = s.base_date || getToday();
  selectById('set-close').value = String(s.shift_close_day || 31); inputById('set-pay').value = String(s.shift_pay_day || 10);
  inputById('set-bud').value = String(s.budget || '');
  inputById('set-other-inc').value = String(s.other_income || '');
  updateShiftCyclePreview(); renderWdHist(); renderCatTags(); renderCardList(); initShareSection(); initPushSection();
}
/** 設定の入力とカテゴリ操作を起動時に一度だけ登録する。 */
export function bindSettingsControls(): void {
  elementById('add-cat-exp').addEventListener('click', addCatExp);
  elementById('add-cat-inc').addEventListener('click', addCatInc);
  for (const [id, remove] of [['cat-exp-tags', delCatExp], ['cat-inc-tags', delCatInc]] as const) {
    elementById(id).addEventListener('click', event => {
      if (!(event.target instanceof Element)) return;
      const button = event.target.closest<HTMLElement>('[data-cat-name]');
      if (button && button.dataset.catName !== undefined) remove(button.dataset.catName);
    });
  }
  elementById('set-close').addEventListener('change', () => { updateShiftCyclePreview(); saveSettingFields(); });
  elementById('set-pay').addEventListener('input', updateShiftCyclePreview);
  for (const id of ['set-bal', 'set-bal-date', 'set-pay', 'set-bud', 'set-other-inc']) {
    elementById(id).addEventListener('change', saveSettingFields);
  }
}
export function updateShiftCyclePreview(): void {
  const cd = selectById('set-close').value, pd = inputById('set-pay').value;
  elementById('shift-cycle-preview').textContent = `締め日: ${Number(cd) >= 28 ? '月末' : '毎月' + cd + '日'}　→　翌月${pd}日に口座に入金`;
}
export function saveSettingFields(): void {
  const change = settingsChange(currentRows(), {
    acct_base: parseInt(inputById('set-bal').value) || 0, base_date: inputById('set-bal-date').value || getToday(),
    shift_close_day: parseInt(selectById('set-close').value) || 31, shift_pay_day: parseInt(inputById('set-pay').value) || 10,
    budget: parseInt(inputById('set-bud').value) || 0,
    other_income: parseInt(inputById('set-other-inc').value) || 0,
  }, getToday(), () => crypto.randomUUID());
  if (!change) return; // 変わっていない
  if (!saveRows([change])) return;
  renderHome(); renderCal(); toast('設定を保存しました');
}
