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
let uid;
test.beforeEach(async () => { uid = await reseed(); runSql(SEED, uid); });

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
  await expect(page.locator('#wc-delete-no')).toBeFocused(); // 押したボタンが消えても、焦点は確かめの中に移る（消すボタンには合わせない）
  await page.locator('#wc-delete-no').click();
  await expect(page.locator('#wc-delete')).toBeFocused();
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

// ---------- 予定を貼る（D55 の2つ目） ----------
const cover = (id, ranges) => runSql(`update public.calendars set covered = '${ranges}' where id = '${id}';`, uid);
const openPaste = async (page, id, where) => {
  await page.locator(`[data-paste-id="${id}"]`).click();
  await sheetOpened(page, '#paste-sheet');
  if (where) await page.locator('#paste-where').getByRole('radio', { name: where }).click();
};
const paste = page => page.locator('#paste-text');
const go = page => page.locator('#paste-go');
const code = page => page.locator('#paste-code');

test('予定を貼る: 一覧に、カレンダーごとの行と、入っている期間が出る', async ({ page }) => {
  cover(A, '{[2026-11-09,2026-11-23),[2026-12-07,2026-12-14)}');
  await open(page); await closeAll(page); await openWork(page);
  await expect(page.locator(`[data-paste-id="${A}"]`)).toHaveText('予定を貼る11/22(日) まで入っています（ほかに 12/7(月)〜12/13(日)）');
  await expect(page.locator(`[data-paste-id="${B}"]`)).toHaveText('予定を貼るまだ入っていません');
});

test('ここに貼る: 読めない行を直すまで入れ替えない。名前は送らない。終わったらカレンダーで見られる', async ({ page }) => {
  await open(page); await closeAll(page); await openWork(page);
  await openPaste(page, B, 'ここに貼る');
  await expect(go(page)).toBeDisabled();
  await paste(page).fill('11/16 10:00-11:00 見せない名前\n11/17 なし\n11/18 午後3時〜4時 打ち合わせ');
  const sheet = page.locator('#paste-sheet');
  await expect(sheet.locator('.pb li')).toHaveText(['11/18 午後3時〜4時 打ち合わせ3行目・時刻が読めません直す入れない']);
  await expect(go(page)).toBeDisabled();
  await expect(sheet.locator('.pl')).toContainText('予定あり');
  await expect(sheet.locator('.pl')).not.toContainText('見せない名前');
  await expect(sheet).toContainText('読めない行が1件あります。直すか、外してください');
  await settle(page);
  expect.soft(await dom(page, '#paste-sheet')).toMatchSnapshot('work-paste-here.html');
  await shot(page, 'work-paste-here.png', { fullPage: false });
  // 「直す」は、欄の中のその行を選ぶ。そのまま打てば置きかわる
  await sheet.getByRole('button', { name: '直す' }).click();
  await page.keyboard.insertText('11/18 15:00-16:00 打ち合わせ');
  await expect(sheet.locator('.pb')).toHaveCount(0);
  await expect(page.locator('#paste-why')).toHaveText('11/16(月)〜11/18(水) の3件を、この2件に入れ替えます。');
  const sent = page.waitForRequest('**/rpc/replace_calendar_events');
  await go(page).click();
  expect((await sent).postDataJSON()).toEqual({ p_calendar_id: B, p_from: '2026-11-16', p_to: '2026-11-18', p_events: [
    { date: '2026-11-16', start_time: '10:00', end_time: '11:00', title: null }, { date: '2026-11-18', start_time: '15:00', end_time: '16:00', title: null }] });
  await expect(sheet).toContainText('11/16(月)〜11/18(水) を入れ替えました');
  await expect(sheet).toContainText('仕事B・前の3件 → 2件');
  await sheet.getByRole('button', { name: 'カレンダーで見る' }).click();
  await expect(sheet).toHaveCount(0);
  await expect(day(page, '2026-11-16')).toHaveAttribute('aria-pressed', 'true');
  await expect(content(page).locator('.ag-copy')).toHaveText([/予定あり.*10:00〜11:00・仕事B/]);
  // 入れた期間が一覧に出る
  await openWork(page);
  await expect(page.locator(`[data-paste-id="${B}"]`)).toContainText('11/16(月)〜11/18(水) だけ入っています');
});

test('ここに貼る: 期間を変えられ、行のない日と、入れない予定を知らせる。「入れない」でその行が消える', async ({ page }) => {
  await open(page); await closeAll(page); await openWork(page);
  await openPaste(page, A, 'ここに貼る');
  await paste(page).fill('来週の予定です\n11/16 10:00-11:00 定例\n11/18 終日 研修\n11/20 13:00-14:00 面談');
  const sheet = page.locator('#paste-sheet');
  await sheet.getByRole('button', { name: '入れない' }).click();
  await expect(paste(page)).toHaveValue('11/16 10:00-11:00 定例\n11/18 終日 研修\n11/20 13:00-14:00 面談');
  await expect(page.locator('#paste-why')).toHaveText('11/16(月)〜11/20(金) に、この3件を入れます。行のない日: 11/17(火)・11/19(木)。この日の予定はなくなります。');
  await page.locator('#paste-to').fill('2026-11-18');
  await expect(sheet.locator('.pl .out')).toContainText('期間の外なので、入れません');
  await expect(page.locator('#paste-why')).toHaveText('11/16(月)〜11/18(水) に、この2件を入れます。行のない日: 11/17(火)。この日の予定はなくなります。');
  await page.locator('#paste-to').fill('2026-11-15');
  await expect(page.locator('#paste-why')).toHaveText('終わりの日を、始まりの日より後にしてください');
  await expect(go(page)).toBeDisabled();
  await page.locator('#paste-to').fill('2026-11-18');
  const sent = page.waitForRequest('**/rpc/replace_calendar_events');
  await go(page).click();
  expect((await sent).postDataJSON().p_events.map(e => e.title)).toEqual(['定例', '研修']); // 短い名前まで保存するカレンダー
  await expect(sheet).toContainText('仕事A・2件');
});

test('ここに貼る: 期間を変えたあとで別の週に貼りかえたら、前の期間を残さない', async ({ page }) => {
  await open(page); await closeAll(page); await openWork(page);
  await openPaste(page, A, 'ここに貼る');
  await paste(page).fill('11/16 10:00-11:00\n11/18 なし');
  await page.locator('#paste-from').fill('2026-11-17');
  await paste(page).fill('11/23 10:00-11:00\n11/25 なし');
  await expect(page.locator('#paste-from')).toHaveValue('2026-11-23');
  await expect(page.locator('#paste-to')).toHaveValue('2026-11-25');
});

test('ここに貼る: 答えが届かなければ、入ったかどうか分からないと知らせる。断られたら理由を出す。どちらも貼った文を残す', async ({ page }) => {
  await open(page); await closeAll(page); await openWork(page);
  await openPaste(page, B, 'ここに貼る');
  await paste(page).fill('11/16 10:00-11:00');
  // 入ったあとで、答えだけが届かなかった
  await page.route('**/rpc/replace_calendar_events', async r => { await r.fetch(); await r.abort(); });
  await go(page).click();
  await expect(page.locator('#paste-err')).toHaveText('入ったかどうか分かりません。通信できるところで、もう一度押してください（2回押しても、同じ中身になるだけです）');
  await expect(paste(page)).toHaveValue('11/16 10:00-11:00');
  await page.unroute('**/rpc/replace_calendar_events');
  await page.route('**/rpc/replace_calendar_events', r => r.fulfill({ status: 400, json: { code: '22023', message: '期間が正しくありません', details: null, hint: null } }));
  await go(page).click();
  await expect(page.locator('#paste-err')).toHaveText('入れ替えられませんでした（期間が正しくありません）');
  await expect(paste(page)).toHaveValue('11/16 10:00-11:00');
  await page.unroute('**/rpc/replace_calendar_events');
  await go(page).click();
  await expect(page.locator('#paste-sheet')).toContainText('入れ替えました');
});

test('ここに貼る: 31日より前と1年より先の日は入れない。半年より先の日には年を付ける', async ({ page }) => {
  await open(page); await closeAll(page); await openWork(page);
  await openPaste(page, B, 'ここに貼る');
  await paste(page).fill('2025/11/16 10:00-11:00'); // 年を書いた去年の日
  await expect(page.locator('#paste-why')).toHaveText('入れ替えられるのは、31日前から1年後までの日です');
  await expect(go(page)).toBeDisabled();
  await paste(page).fill('2027/9/1 10:00-11:00');
  await expect(page.locator('#paste-sheet .pl dt')).toHaveText(['2027/9/1(水)']);
  await expect(page.locator('#paste-why')).toHaveText('2027/9/1(水)〜2027/9/1(水) に、この1件を入れます。');
  await expect(go(page)).toBeEnabled();
});

test('お願い文とページの場所をコピーできる。お願い文は、保存する範囲に合わせる', async ({ page, context }) => {
  await context.grantPermissions(['clipboard-read', 'clipboard-write']);
  const copied = () => page.evaluate(() => navigator.clipboard.readText());
  await open(page); await closeAll(page); await openWork(page);
  await openPaste(page, B);
  await page.locator('#paste-copy-url').click();
  await expect(page.locator('#paste-copy-url')).toHaveText('コピーしました');
  expect(await copied()).toBe(new URL('paste.html', page.url()).href);
  await page.locator('#paste-where').getByRole('radio', { name: 'ここに貼る' }).click();
  await page.locator('#paste-copy-ask').click();
  await expect(page.locator('#paste-copy-ask')).toHaveText('コピーしました');
  expect(await copied()).toContain('会議の名前・参加者・場所・資料は書かない');
  await page.keyboard.press('Escape');
  await expect(page.locator('#paste-sheet')).toHaveCount(0);
  await openPaste(page, A, 'ここに貼る');
  await page.locator('#paste-copy-ask').click();
  await expect(page.locator('#paste-copy-ask')).toHaveText('コピーしました');
  expect(await copied()).toContain('名前は10文字までの短い言い方にする');
});

test('PC で貼る（写し）', async ({ page }) => {
  await open(page); await closeAll(page); await openWork(page);
  await page.route('**/rpc/create_paste_code', r => r.fulfill({ json: { code: '7KQ4M2XP', seconds_left: 600 } }));
  await page.route('**/rpc/get_paste_code_status', r => r.fulfill({ json: { state: 'waiting', calendar_id: B, seconds_left: 600 } }));
  await openPaste(page, B);
  await expect(code(page)).toHaveText('7KQ4M2XP');
  await expect(page.locator('#paste-left')).toHaveText('あと 10:00・1回だけ使えます');
  await settle(page);
  expect.soft((await dom(page, '#paste-sheet')).replace(/http:\S*paste\.html|127\.0\.0\.1:\d+/g, 'ページの場所')).toMatchSnapshot('work-paste-code.html');
  await shot(page, 'work-paste-code.png', { fullPage: false, mask: [page.locator('#paste-url')] });
});

test('PC で貼る: 開き直しても同じ番号。PC で入れ替わったら、結果に変わる', async ({ page }) => {
  await open(page); await closeAll(page); await openWork(page);
  await openPaste(page, B);
  await expect(code(page)).toHaveText(/^[0-9A-HJKMNP-TV-Z]{8}$/);
  const first = await code(page).textContent();
  await page.keyboard.press('Escape');
  await expect(page.locator('#paste-sheet')).toHaveCount(0);
  await openPaste(page, B);
  await expect(code(page)).toHaveText(first);
  await page.keyboard.press('Escape');
  await expect(page.locator('#paste-sheet')).toHaveCount(0);
  // 閉じている間に、PC で入れ替わった
  runSql(`update private.paste_codes set used_at = now(), result = '{"from":"2026-11-16","to":"2026-11-20","deleted":4,"inserted":1}' where user_id = :'uid';
    delete from public.calendar_events where calendar_id = '${B}' and date between '2026-11-16' and '2026-11-20';
    insert into public.calendar_events (user_id, calendar_id, date, start_time, end_time) values (:'uid', '${B}', '2026-11-16', '09:00', '09:30');`, uid);
  await openPaste(page, B);
  const sheet = page.locator('#paste-sheet');
  await expect(sheet).toContainText('11/16(月)〜11/20(金) を入れ替えました');
  await expect(sheet).toContainText('仕事B・前の4件 → 1件');
  await sheet.getByRole('button', { name: 'カレンダーで見る' }).click();
  await expect(content(page).locator('.ag-copy')).toHaveText([/09:00〜09:30・仕事B/]);
  // 使い終わったあとは、新しい番号になる
  await openWork(page); await openPaste(page, B);
  await expect(code(page)).toHaveText(/^[0-9A-Z]{8}$/);
  expect(await code(page).textContent()).not.toBe(first);
});

test('PC で貼る: 別の端末で新しい番号を出したら、前の番号は使えないと知らせる', async ({ page }) => {
  await open(page); await closeAll(page); await openWork(page);
  await openPaste(page, B);
  await expect(code(page)).toHaveText(/^[0-9A-Z]{8}$/);
  const first = await code(page).textContent();
  // 別の端末で、同じカレンダーの番号を出した
  runSql("update private.paste_codes set issue_id = gen_random_uuid(), code_hash = sha256(uuid_send(gen_random_uuid())), expires_at = now() + interval '10 minutes' where user_id = :'uid';", uid);
  await expect(page.locator('#paste-left')).toHaveText('別の端末で新しい番号を出したので、使えなくなりました', { timeout: 9000 }); // 5秒ごとに確かめる
  await expect(code(page)).toHaveClass(/off/);
  await page.locator('#paste-new').click();
  await expect(page.locator('#paste-left')).toContainText('1回だけ使えます');
  expect(await code(page).textContent()).not.toBe(first);
});

test('PC で貼る: アプリを開き直しても、少し前に PC で入れ替えた結果を先に出す。前の結果なら新しい番号を出す', async ({ page }) => {
  await open(page); await closeAll(page); await openWork(page);
  await openPaste(page, B);
  await expect(code(page)).toHaveText(/^[0-9A-Z]{8}$/);
  const used = ago => runSql(`update private.paste_codes set used_at = now() - interval '${ago}', result = '{"from":"2026-11-16","to":"2026-11-20","deleted":4,"inserted":1}' where user_id = :'uid';`, uid);
  const reopen = async () => {
    await page.reload();
    await page.waitForFunction(() => document.getElementById('home-spendable')?.textContent !== '¥0');
    await settle(page); await closeAll(page); await openWork(page);
  };
  // 番号を出したあとアプリが閉じられ、その間に PC で入れ替わった
  used('3 minutes'); await reopen();
  let asked = 0;
  await page.route('**/rpc/create_paste_code', r => { asked++; return r.continue(); });
  await openPaste(page, B);
  const sheet = page.locator('#paste-sheet');
  await expect(sheet).toContainText('11/16(月)〜11/20(金) を入れ替えました');
  await expect(sheet).toContainText('仕事B・前の4件 → 1件');
  expect(asked).toBe(0); // 結果を消してしまうので、番号は出さない
  // 1度見たら、次は新しい番号
  await page.keyboard.press('Escape');
  await expect(sheet).toHaveCount(0);
  await openPaste(page, B);
  await expect(code(page)).toHaveText(/^[0-9A-Z]{8}$/);
  expect(asked).toBe(1);
  // 前の結果（30分より前）は出さない
  await page.keyboard.press('Escape');
  await expect(sheet).toHaveCount(0);
  used('40 minutes'); await reopen();
  await openPaste(page, B);
  await expect(code(page)).toHaveText(/^[0-9A-Z]{8}$/);
});

test('PC で貼る: 時間が切れたら、新しい番号を出せる。出せないときは知らせる', async ({ page }) => {
  await open(page); await closeAll(page); await openWork(page);
  await openPaste(page, B);
  await expect(code(page)).toHaveText(/^[0-9A-Z]{8}$/);
  const first = await code(page).textContent();
  runSql("update private.paste_codes set expires_at = now() where user_id = :'uid';", uid);
  await expect(page.locator('#paste-left')).toHaveText('時間が切れました', { timeout: 9000 }); // 5秒ごとに確かめる
  await page.route('**/rpc/create_paste_code', r => r.abort());
  await page.locator('#paste-new').click();
  await expect(page.locator('#paste-err')).toHaveText('番号を出せませんでした。通信できるところで、もう一度試してください');
  await page.unroute('**/rpc/create_paste_code');
  await page.locator('#paste-new').click();
  await expect(page.locator('#paste-left')).toContainText('1回だけ使えます');
  expect(await code(page).textContent()).not.toBe(first);
});

test('重なりの知らせ: 会社の予定がまだ入っていない日を知らせる。済みの予定を直すときは、何も知らせない', async ({ page }) => {
  cover(A, '{[2026-11-09,2026-11-30)}'); cover(B, '{[2026-11-09,2026-11-20)}');
  await open(page); await closeAll(page); await openCal(page);
  const box = page.locator('#plan-overlap');
  const add = async (ds, start) => {
    await day(page, ds).click(); await page.locator('#cal-add-plan').click(); await sheetOpened(page, '#plan-sheet');
    await page.locator('#plan-time').getByRole('switch', { name: '終日' }).click();
    await page.locator('#plan-time-start').fill(start);
  };
  await add('2026-11-25', '10:00');
  await expect(box).toHaveText('仕事B の予定は、11/25 はまだ入っていません');
  await expect(box.locator('.ov')).toHaveClass('ov quiet'); // 重なりがなければ、黄色い枠は付けない
  // いくつも選んだら、まとめて書く
  await page.locator('#plan-sheet').getByRole('button', { name: /11月30日/ }).click();
  await expect(box).toContainText('仕事A の予定は、まだ入っていない日があります（11/30）');
  await expect(box).toContainText('仕事B の予定は、まだ入っていない日があります（11/25・11/30）');
  await page.locator('#plan-time').getByRole('switch', { name: '終日' }).click();
  await expect(box).not.toHaveClass(/on/); // 終日なら出ない
  await page.keyboard.press('Escape');
  await expect(page.locator('#plan-sheet')).toHaveCount(0);
  await add('2026-11-19', '15:00');
  await expect(box).toContainText('重なっています'); // 全部入っている日は、重なりだけ
  await expect(box).not.toContainText('まだ入っていません');
  await page.locator('#plan-title').fill('済ませる用事');
  await page.locator('#plan-save').click();
  await expect(page.locator('#plan-sheet')).toHaveCount(0);
  await content(page).getByLabel('「済ませる用事」を済みにする').click();
  await content(page).locator('[data-cal-action="edit-plan"]').click();
  await sheetOpened(page, '#plan-sheet');
  await expect(box).not.toHaveClass(/on/);
});

test('PC で貼る: 番号を出している途中で切り替えても、番号は1つだけ出す', async ({ page }) => {
  await open(page); await closeAll(page); await openWork(page);
  let asked = 0, go2;
  const held = new Promise(r => { go2 = r; });
  await page.route('**/rpc/create_paste_code', async r => { asked++; await held; await r.continue(); });
  await openPaste(page, B, 'ここに貼る');
  await page.locator('#paste-where').getByRole('radio', { name: 'PC で貼る' }).click();
  await expect(page.locator('#paste-left')).toHaveText('番号を出しています…');
  go2();
  await expect(code(page)).toHaveText(/^[0-9A-Z]{8}$/);
  expect(asked).toBe(1);
});

test('予定を貼る: 狭い画面と長い名前でも、題がはみ出さない', async ({ page }) => {
  runSql(`update public.calendars set name = 'とても長い名前のカレンダーでためす二十字' where id = '${B}';`, uid);
  await page.setViewportSize({ width: 360, height: 740 });
  await open(page); await closeAll(page); await openWork(page);
  await openPaste(page, B, 'ここに貼る');
  // 箱ではなく、中の文字の幅で見る（箱が縮んでも、文字は外へ出るため）
  expect(await page.locator('#paste-sheet-title').evaluate(h => h.scrollWidth - h.clientWidth)).toBeLessThanOrEqual(0);
});
