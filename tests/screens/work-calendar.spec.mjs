// 会社のカレンダー（D55）: 設定（足す・直す・消す）・月の表と日の中身に出る写し・予定のシートの重なりの知らせ
// ほかのファイルの種データ（seed.sql）には入れない。カレンダーがないときの画面が、今と変わらないことは、ほかのファイルの写しで確かめる
import { test, expect } from '@playwright/test';
import { open, settle, closeAll, dom, shot, reseed, runSql, ID_HEAD } from './helpers.mjs';

const CAFE = `${ID_HEAD}-0000-4000-8000-0000000000b1`, A = `${ID_HEAD}-0000-4000-8000-000000000b01`, B = `${ID_HEAD}-0000-4000-8000-000000000b02`;
// 11/14 はカフェのシフト（9〜13時）の日
const SEED = `insert into public.calendars (id, user_id, name, color, store_level, ai_level, job_id, position) values
  ('${A}', :'uid', '仕事A', 'green', 'title', 'title', '${CAFE}', 0), ('${B}', :'uid', '仕事B', 'purple', 'busy', 'busy', null, 1);
insert into public.calendar_events (user_id, calendar_id, date, start_time, end_time, title) values
  (:'uid', '${A}', '2026-11-14', '10:00', '11:00', '定例'), (:'uid', '${B}', '2026-11-14', '12:00', '13:00', null),
  (:'uid', '${B}', '2026-11-20', null, null, null);
insert into public.calendar_events (user_id, calendar_id, date, start_time, end_time) select :'uid', '${B}', d::date, '15:00', '16:00' from generate_series('2026-11-16'::date, '2026-11-19'::date, '1 day') d;`;
test.beforeEach(async () => { runSql(SEED, await reseed()); });

const day = (page, ds) => page.locator(`#cal-body .cal-d[data-day="${ds}"]`);
const content = page => page.locator('#day-detail-content');
const openCal = async page => { await page.locator('#nav-cal').click(); await settle(page); };
const openWork = async page => {
  await page.locator('#settings-btn').click();
  await page.locator('#set-go-work').click();
  await expect(page.locator('#set-work')).toHaveClass(/open/);
  await settle(page);
};
const sheetOpened = async (page, sel) => { await expect(page.locator(sel)).toBeVisible(); await expect(page.locator(sel)).not.toHaveAttribute('data-starting-style'); await settle(page); };
const store = (page, label) => page.locator('#wc-store').getByRole('radio', { name: label });
const ai = (page, label) => page.locator('#wc-ai').getByRole('radio', { name: label });

test('設定の一覧と、直すシート（写し）', async ({ page }) => {
  await open(page); await closeAll(page);
  await page.locator('#settings-btn').click();
  await expect(page.locator('#set-go-work')).toContainText('2件');
  await page.locator('#set-go-work').click();
  await expect(page.locator('#set-work')).toHaveClass(/open/);
  const rows = page.locator('#set-work [data-calendar-id]');
  await expect(rows).toHaveCount(2);
  await expect(rows.nth(0)).toContainText('短い名前まで保存・AI にも名前まで');
  await expect(rows.nth(1)).toContainText('「予定あり」だけ保存・AI には「予定あり」だけ');
  await settle(page);
  expect.soft(await dom(page, '#set-work')).toMatchSnapshot('work-list.html');
  await rows.nth(0).click();
  await sheetOpened(page, '#work-sheet');
  await expect(page.locator('#work-sheet')).toContainText('勤務中で会議のない時間');
  expect.soft(await dom(page, '#work-sheet')).toMatchSnapshot('work-sheet.html');
  await shot(page, 'work-sheet.png', { fullPage: false });
});

test('足す: 名前の誤りを知らせる。予定ありだけなら、AI の範囲も予定ありだけに決まる', async ({ page }) => {
  await open(page); await closeAll(page); await openWork(page);
  await page.locator('#work-add').click();
  await sheetOpened(page, '#work-sheet');
  const save = page.locator('#wc-save');
  await expect(save).toBeDisabled();
  await page.locator('#wc-name').fill('仕事A');
  await expect(page.locator('#wc-err')).toHaveText(/同じ名前/);
  await expect(save).toBeDisabled();
  await page.locator('#wc-name').fill('仕事C');
  await expect(page.locator('#wc-err')).toHaveCount(0);
  // はじめは、どちらも予定ありだけ。名前を保存しないので、AI の「名前まで」は選べない
  await expect(store(page, '「予定あり」だけ')).toHaveAttribute('aria-checked', 'true');
  await expect(ai(page, '名前まで')).toBeDisabled();
  await store(page, '短い名前まで').click();
  await ai(page, '名前まで').click();
  await expect(page.locator('#wc-see')).toContainText('定例（仕事C）');
  await store(page, '「予定あり」だけ').click();
  await expect(ai(page, '「予定あり」だけ')).toHaveAttribute('aria-checked', 'true');
  await expect(page.locator('#wc-see')).toContainText('予定あり（仕事C）');
  await save.click();
  await expect(page.locator('#work-sheet')).toBeHidden();
  await expect(page.locator('#set-work [data-calendar-id]')).toHaveCount(3);
  // 開き直しても残っている（サーバーに入った）
  await page.reload(); await settle(page); await closeAll(page); await openWork(page);
  await expect(page.locator('#set-work [data-calendar-id]').nth(2)).toContainText('仕事C');
});

test('直す: 予定ありだけにすると、入っている名前が消えると知らせ、保存すると日の中身からも消える', async ({ page }) => {
  await open(page); await closeAll(page); await openWork(page);
  await page.locator(`[data-calendar-id="${A}"]`).click();
  await sheetOpened(page, '#work-sheet');
  await expect(page.locator('#wc-warn')).toHaveCount(0);
  await store(page, '「予定あり」だけ').click();
  await expect(page.locator('#wc-warn')).toContainText('名前 1件も消えます');
  await page.locator('#wc-save').click();
  await expect(page.locator('#work-sheet')).toBeHidden();
  await page.locator('#set-work-back').click(); await page.locator('#set-back').click();
  await openCal(page); await day(page, '2026-11-14').click();
  await expect(content(page)).toContainText('予定あり');
  await expect(content(page)).not.toContainText('定例');
});

test('消す: 写しも消えて戻せないと知らせる。やめれば元のまま、消すと一覧からなくなる', async ({ page }) => {
  await open(page); await closeAll(page); await openWork(page);
  await page.locator(`[data-calendar-id="${A}"]`).click();
  await sheetOpened(page, '#work-sheet');
  await page.locator('#wc-name').fill('仕事A2');
  await page.locator('#wc-delete').click();
  await expect(page.locator('#work-sheet')).toContainText('「仕事A」と、入っている会社の予定 1件を消します。元に戻せません。');
  await page.locator('#wc-delete-no').click();
  await expect(page.locator('#wc-name')).toHaveValue('仕事A2');
  await page.locator('#wc-delete').click();
  await page.locator('#wc-delete-yes').click();
  await expect(page.locator('#work-sheet')).toBeHidden();
  await expect(page.locator('#set-work [data-calendar-id]')).toHaveCount(1);
  await expect(page.locator('#set-work')).not.toContainText('仕事A');
});

test('保存できないとき: シートを閉じずに知らせ、書いたものは残る', async ({ page }) => {
  await open(page); await closeAll(page); await openWork(page);
  await page.route('**/rest/v1/calendars**', r => (r.request().method() === 'GET' ? r.continue() : r.abort()));
  await page.locator('#work-add').click();
  await page.locator('#wc-name').fill('仕事C');
  await page.locator('#wc-save').click();
  await expect(page.locator('#wc-err')).toContainText('保存できませんでした');
  await expect(page.locator('#wc-name')).toHaveValue('仕事C');
  await page.unroute('**/rest/v1/calendars**');
  await page.locator('#wc-save').click();
  await expect(page.locator('#set-work [data-calendar-id]')).toHaveCount(3);
});

test('保存の途中でシートを閉じたとき: 保存できなかったら、画面の知らせで伝える', async ({ page }) => {
  await open(page); await closeAll(page); await openWork(page);
  let fail;
  const held = new Promise(r => { fail = r; });
  await page.route('**/rest/v1/calendars**', async r => { if (r.request().method() === 'GET') return r.continue(); await held; await r.abort(); });
  await page.locator('#work-add').click();
  await page.locator('#wc-name').fill('仕事C');
  await page.locator('#wc-save').click();
  await expect(page.locator('#wc-save')).toBeDisabled(); // 2度は押せない
  await page.keyboard.press('Escape');
  await expect(page.locator('#work-sheet')).toBeHidden();
  fail();
  await expect(page.locator('#ui-toast')).toContainText('保存できませんでした');
});

test('保存の途中は、入力を変えられない（見えている設定と、保存される設定がずれないように）', async ({ page }) => {
  await open(page); await closeAll(page); await openWork(page);
  let go;
  const held = new Promise(r => { go = r; });
  await page.route('**/rest/v1/calendars**', async r => { if (r.request().method() !== 'GET') await held; await r.continue(); });
  await page.locator(`[data-calendar-id="${A}"]`).click();
  await sheetOpened(page, '#work-sheet');
  const body = page.locator('#work-sheet .sh-body');
  await page.locator('#wc-name').fill('仕事A2');
  await expect(body).not.toHaveAttribute('inert');
  await page.locator('#wc-save').click();
  await expect(body).toHaveAttribute('inert');
  await expect(page.locator('#work-sheet-title')).toHaveText('保存しています…');
  go();
  await expect(page.locator('#work-sheet')).toBeHidden();
  await expect(page.locator(`[data-calendar-id="${A}"]`)).toContainText('仕事A2');
});

test('別の端末で AI に見せる範囲をせばめたあと、古い画面でほかの所を直しても、範囲を元に戻さない', async ({ page }) => {
  await open(page); await closeAll(page); await openWork(page);
  await page.locator(`[data-calendar-id="${A}"]`).click();
  await sheetOpened(page, '#work-sheet');
  await expect(ai(page, '名前まで')).toHaveAttribute('aria-checked', 'true');
  runSql(`update public.calendars set ai_level = 'busy' where id = '${A}';`, A);
  await page.locator('#work-sheet').getByRole('switch', { name: 'カレンダーに出す' }).click();
  await page.locator('#wc-save').click();
  await expect(page.locator('#work-sheet')).toBeHidden();
  const row = page.locator(`[data-calendar-id="${A}"]`);
  await expect(row).toContainText('非表示');
  await expect(row).toContainText('短い名前まで保存・AI には「予定あり」だけ');
});

test('月の表と日の中身: 写しは見るだけ。非表示にすると出ない', async ({ page }) => {
  await open(page); await closeAll(page); await openCal(page);
  await expect(day(page, '2026-11-14')).toHaveAttribute('aria-label', /シフトと仕事Aと仕事Bあり/);
  await expect(page.locator('.cal-legend')).toContainText('仕事A');
  await day(page, '2026-11-14').click();
  const copies = content(page).locator('.ag-copy');
  await expect(copies).toHaveCount(2);
  await expect(copies.nth(0)).toContainText('定例');
  await expect(copies.nth(0)).toContainText('10:00〜11:00・仕事A');
  await expect(copies.nth(1)).toContainText('予定あり');
  await expect(copies.locator('button')).toHaveCount(0);
  await copies.nth(0).click();
  await expect(page.locator('#plan-sheet')).toHaveCount(0);
  expect.soft(await dom(page, '#sec-cal')).toMatchSnapshot('work-cal-day.html');
  await shot(page, 'work-cal.png', { fullPage: false });

  await page.locator('#settings-btn').click(); await page.locator('#set-go-work').click();
  await page.locator(`[data-calendar-id="${A}"]`).click();
  await page.locator('#work-sheet').getByRole('switch', { name: 'カレンダーに出す' }).click();
  await page.locator('#wc-save').click();
  await expect(page.locator('#work-sheet')).toBeHidden();
  await expect(page.locator(`[data-calendar-id="${A}"]`)).toContainText('非表示');
  await page.locator('#set-work-back').click(); await page.locator('#set-back').click();
  await expect(content(page)).not.toContainText('定例');
  // 非表示でも、重なりは知らせる（10:30〜11:30。カフェのシフトとも重なる）
  await page.locator('#cal-add-plan').click();
  await page.locator('#plan-time').getByRole('switch', { name: '終日' }).click();
  await page.locator('#plan-time-start').fill('10:30'); await page.locator('#plan-time-end').fill('11:30');
  await expect(page.locator('#plan-overlap')).toContainText('仕事A の定例');
});

test('重なりの知らせ: 予定を足すときに出て、それでも保存できる', async ({ page }) => {
  await open(page); await closeAll(page); await openCal(page);
  await day(page, '2026-11-14').click();
  await page.locator('#cal-add-plan').click();
  await sheetOpened(page, '#plan-sheet');
  await page.locator('#plan-title').fill('買い物');
  const box = page.locator('#plan-overlap'), rows = box.locator('li');
  await expect(rows).toHaveCount(0); // 終日のままなら出ない
  await page.locator('#plan-time').getByRole('switch', { name: '終日' }).click();
  await page.locator('#plan-time-start').fill('10:30'); await page.locator('#plan-time-end').fill('11:30');
  await expect(rows).toHaveText(['カフェ のシフト09:00〜13:00', '仕事A の定例10:00〜11:00']);
  await box.scrollIntoViewIfNeeded(); await settle(page);
  expect.soft(await dom(page, '#plan-overlap')).toMatchSnapshot('work-overlap.html');
  await shot(page, 'work-overlap.png', { fullPage: false });
  await expect(box).toContainText('このまま追加もできます。');
  // 端が接するだけなら出ない
  await page.locator('#plan-time-start').fill('13:00'); await page.locator('#plan-time-end').fill('14:00');
  await expect(box).not.toHaveClass(/on/);
  await page.locator('#plan-time-start').fill('10:30'); await page.locator('#plan-time-end').fill('11:30');
  await page.locator('#plan-save').click();
  await expect(page.locator('#plan-sheet')).toBeHidden();
  await expect(content(page)).toContainText('買い物');
  // 直すときは、自分自身を重なりに数えない
  await content(page).locator('[data-cal-action="edit-plan"]').click();
  await expect(rows).toHaveCount(2);
  await expect(box).not.toContainText('買い物');
  await expect(box).toContainText('このまま保存もできます。');
});

test('重なりの知らせ: 日付をいくつも選んだら、3件と「ほか○件」。終日の予定は添える', async ({ page }) => {
  await open(page); await closeAll(page); await openCal(page);
  await day(page, '2026-11-16').click();
  await page.locator('#cal-add-plan').click();
  for (const d of ['17', '18', '19', '20']) await page.locator(`#plan-sheet .dp-d[data-k="2026-11-${d}"]`).click();
  await page.locator('#plan-time').getByRole('switch', { name: '終日' }).click();
  await page.locator('#plan-time-start').fill('15:30');
  const box = page.locator('#plan-overlap');
  await expect(box.locator('li')).toHaveText(['仕事B の予定11/16 15:00〜16:00', '仕事B の予定11/17 15:00〜16:00', '仕事B の予定11/18 15:00〜16:00']);
  await expect(box).toContainText('ほか1件');
  await expect(box).toContainText('11/20 は、終日の予定があります（仕事B の予定）');
});

test('読めなかったとき: 前に読んだ写しで知らせ、いつの時点かを出す', async ({ page }) => {
  await open(page); await closeAll(page); await openCal(page);
  await day(page, '2026-11-14').click();
  await expect(content(page)).toContainText('定例');
  await page.route('**/rest/v1/calendar**', r => r.abort());
  await page.reload(); await settle(page); await closeAll(page); await openCal(page);
  await day(page, '2026-11-14').click();
  await expect(content(page)).toContainText('定例');
  await page.locator('#cal-add-plan').click();
  await page.locator('#plan-time').getByRole('switch', { name: '終日' }).click();
  await page.locator('#plan-time-start').fill('10:30');
  await expect(page.locator('#plan-overlap')).toContainText('会社の予定は 11/12 10:00 時点');
});

test('1度も読めていないとき: 「重なりなし」に見せず、確かめられていないと知らせる', async ({ page }) => {
  await open(page); await closeAll(page);
  await page.route('**/rest/v1/calendar**', r => r.abort());
  await page.evaluate(() => Object.keys(localStorage).filter(k => k.endsWith(':v2:calendars')).forEach(k => localStorage.removeItem(k)));
  await page.reload(); await settle(page); await closeAll(page);
  await openCal(page); await day(page, '2026-11-20').click();
  await page.locator('#cal-add-plan').click();
  const box = page.locator('#plan-overlap');
  await expect(box).not.toHaveClass(/on/); // 終日のままなら、確かめるものがない
  await page.locator('#plan-time').getByRole('switch', { name: '終日' }).click();
  await page.locator('#plan-time-start').fill('10:30');
  await expect(box).toContainText('会社の予定を、まだ読めていません。重なりは確かめられていません。');
  await page.keyboard.press('Escape');
  await expect(page.locator('#plan-sheet')).toBeHidden();
  // 設定では「まだ」（0件）と区別する。読み込みは、何度か試し直してから「読めない」になる（7秒ほど）
  await page.locator('#settings-btn').click();
  await expect(page.locator('#set-go-work')).not.toContainText('まだ');
  await expect(page.locator('#set-go-work')).toContainText('読めません', { timeout: 15000 });
});
