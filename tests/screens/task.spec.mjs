// 画面比較（D20 の 0・D51）: タスク（タブ・タスクを直すシート・開いたときの「今日のタスク」）
// 共通の手順（ログイン・待つ・写し）は helpers.mjs。このファイルの最初に、テスト用のユーザーのデータを入れ直す（ほかのファイルの操作に左右されない）
import { test, expect } from '@playwright/test';
import { open, settle, dom, shot, reseed } from './helpers.mjs';

test.beforeAll(reseed);

/** 開いている下のシート（Base UI の Drawer）を、上から Esc で閉じる */
async function closeSheets(page) {
  const opened = page.locator('.sheet[data-open]');
  for (let i = 0; i < 5 && await opened.count(); i++) {
    await page.keyboard.press('Escape');
    await expect(opened).toHaveCount(Math.max(0, (await opened.count()) - 1));
  }
}

test('タスクの追加・完了・直す・消すを、ボタンとシートで行う', async ({ page }) => {
  await open(page);
  // 開いたときの「今日のタスク」は × で閉じ、ホームの四角から開き直せる
  const startup = page.locator('#task-startup');
  await startup.getByRole('button', { name: '閉じる' }).click();
  await expect(startup).toBeHidden();
  await page.locator('#home-tasks').click();
  await expect(startup).toBeVisible();
  await expect(startup.getByRole('switch', { name: '今日は表示しない' })).toHaveCount(0); // 自分で開いたときは出さない
  await startup.locator('[data-task-action="all"]').click();
  await expect(page.locator('#sec-task')).toHaveClass(/active/);

  // 書きはじめると、期限とタグのボタンが出る
  const add = page.locator('#task-add-title');
  const due = page.locator('#task-add-due');
  await expect(due).toBeHidden();
  await add.click();
  await expect(due).toBeVisible();
  await due.locator('[data-due="pick"]').click();
  const date = due.locator('input[type="date"]');
  await expect(date).toBeVisible();
  await date.fill('2026-11-15');
  await expect(due.locator('[data-due="pick"]')).toHaveAttribute('aria-checked', 'true');
  await due.locator('[data-due="today"]').click();
  await expect(due.locator('[data-due="today"]')).toHaveAttribute('aria-checked', 'true');
  await expect(date).toHaveCount(0);

  const title = 'イベント登録の確認';
  await add.fill(title);
  await add.press('Enter');
  const row = page.locator('#task-list .tr').filter({ hasText: title });
  await expect(page.locator('#task-list .task-today .tr').filter({ hasText: title })).toBeVisible();
  await expect(add).toHaveValue(''); // 続けて書ける
  await expect(add).toBeFocused();
  await expect(due.locator('[data-due="none"]')).toHaveAttribute('aria-checked', 'true'); // 期限は「なし」に戻る

  // 丸で完了にする・取り消す（横線で、その場に残す。D3）
  const check = row.getByRole('checkbox', { name: `「${title}」を完了にする` });
  await check.click();
  await expect(check).toBeChecked();
  await expect(row).toHaveClass(/done/);
  await check.click();
  await expect(row).not.toHaveClass(/done/);

  // 名前を押すと「タスクを直す」。× で閉じると、押した行にフォーカスが戻る
  const sheet = page.locator('#task-sheet');
  await row.locator('.tr-b').click();
  await expect(sheet).toBeVisible();
  await expect(page.locator('#task-sheet-title')).toHaveText('タスクを直す');
  await expect(sheet.locator('[data-due="today"]')).toHaveAttribute('aria-checked', 'true');
  await sheet.getByRole('button', { name: '閉じる' }).click();
  await expect(sheet).toBeHidden();
  await expect(row.locator('.tr-b')).toBeFocused();

  // 名前が空なら ✓ は押せない。期限を明日にして保存すると、「明日」のまとまりへ移る
  await row.locator('.tr-b').click();
  await page.locator('#task-title').fill('');
  await expect(sheet.getByRole('button', { name: '保存' })).toBeDisabled();
  await page.locator('#task-title').fill(title);
  await sheet.locator('[data-due="tomorrow"]').click();
  await expect(page.locator('#task-due')).toBeHidden();
  await page.locator('#task-memo').fill('受付は10時から\n持ち物: 学生証');
  await sheet.getByRole('button', { name: '保存' }).click();
  await expect(sheet).toBeHidden();
  await expect(page.locator('#task-list .task-tomorrow .tr').filter({ hasText: title })).toBeVisible();
  await expect(row.locator('small')).toHaveText('明日まで・受付は10時から'); // メモは1行目だけ

  // 「日付…」を選ぶと日付の欄が出る
  await row.locator('.tr-b').click();
  await sheet.locator('[data-due="pick"]').click();
  await expect(page.locator('#task-due')).toBeVisible();
  await page.locator('#task-due').fill('2026-11-30');
  await page.locator('#task-title').press('Enter'); // 名前の欄の Enter でも保存できる
  await expect(sheet).toBeHidden();
  await expect(page.locator('#task-list .task-later .tr').filter({ hasText: title })).toBeVisible();

  // 消すと、数秒「元に戻す」を出す
  await row.locator('.tr-b').click();
  await sheet.locator('[data-task-action="delete"]').click();
  await expect(row).toHaveCount(0);
  await page.locator('#ui-toast').getByRole('button', { name: '元に戻す' }).click();
  await expect(row).toBeVisible();
  await row.locator('.tr-b').click();
  await sheet.locator('[data-task-action="delete"]').click();
  await expect(row).toHaveCount(0);
});

test('タグはボタンで付け外しする（文字で打たない）。タグで一覧を絞る', async ({ page }) => {
  await open(page);
  await page.locator('#task-startup [data-task-action="all"]').click();
  const add = page.locator('#task-add-title');
  const tagRow = page.locator('#task-add-tags');
  await add.click();
  // 「＋ 新しいタグ」は、その場で名前の欄になる（Enter で足す・「、」は入らない）
  await tagRow.getByRole('button', { name: '新しいタグ' }).click();
  await tagRow.getByRole('textbox', { name: '新しいタグの名前' }).fill('仕事');
  await page.keyboard.press('Enter');
  await expect(tagRow.getByRole('checkbox', { name: '仕事', exact: true })).toBeChecked();
  await expect(tagRow.getByRole('button', { name: '新しいタグ' })).toBeFocused(); // 続けて足せる
  await page.keyboard.press('Enter');
  await tagRow.getByRole('textbox', { name: '新しいタグの名前' }).fill('就活、');
  await page.keyboard.press('Enter');
  await expect(tagRow.getByRole('checkbox', { name: '就活', exact: true })).toBeChecked();
  // Esc でやめると、何も足さない
  await tagRow.getByRole('button', { name: '新しいタグ' }).click();
  await tagRow.getByRole('textbox', { name: '新しいタグの名前' }).fill('やめる');
  await page.keyboard.press('Escape');
  await expect(tagRow.getByRole('checkbox', { name: 'やめる' })).toHaveCount(0);

  await add.fill('タグの確認');
  await page.locator('#task-add-btn').click();
  const row = page.locator('#task-list .tr').filter({ hasText: 'タグの確認' });
  await expect(row.locator('.task-tag')).toHaveText(['仕事', '就活']);
  await expect(tagRow.getByRole('checkbox', { name: '仕事', exact: true })).not.toBeChecked(); // 足したら外れる

  // 何も書かずに外を押すと、期限とタグのボタンをしまい、絞り込みを出す
  await page.locator('#sec-task h1').click();
  await expect(tagRow).toBeHidden();
  const filter = page.locator('#task-filter');
  await expect(filter.getByRole('radio', { name: 'すべて' })).toBeChecked();
  await filter.getByRole('radio', { name: '就活', exact: true }).click();
  await expect(row).toBeVisible();
  await expect(page.locator('#task-list .tr')).toHaveCount(1);
  await filter.getByRole('radio', { name: '仕事', exact: true }).click();
  await expect(row).toBeVisible();
  // 絞っているときに書きはじめると、そのタグがはじめから付いている
  await add.click();
  await expect(tagRow.getByRole('checkbox', { name: '仕事', exact: true })).toBeChecked();
  await page.locator('#sec-task h1').click();

  // シートでも、同じボタンで付け外しする（外を押しても、書いた名前は足す）
  await row.locator('.tr-b').click();
  const sheetTags = page.locator('#task-tag-chips');
  await expect(sheetTags.getByRole('checkbox', { name: '仕事', exact: true })).toBeChecked();
  await sheetTags.getByRole('checkbox', { name: '仕事', exact: true }).click();
  await expect(sheetTags.getByRole('checkbox', { name: '仕事', exact: true })).not.toBeChecked();
  await sheetTags.getByRole('button', { name: '新しいタグ' }).click();
  await sheetTags.getByRole('textbox', { name: '新しいタグの名前' }).fill('お金');
  await page.locator('#task-memo').click();
  await expect(sheetTags.getByRole('checkbox', { name: 'お金', exact: true })).toBeChecked();
  await sheetTags.getByRole('checkbox', { name: '就活', exact: true }).click();
  await page.locator('#task-sheet').getByRole('button', { name: '保存' }).click();
  // どのタスクにも付いていないタグは、絞り込みから消える（絞っていたら「すべて」に戻る）
  await expect(filter.getByRole('radio', { name: '仕事', exact: true })).toHaveCount(0);
  await expect(filter.getByRole('radio', { name: 'すべて' })).toBeChecked();
  await filter.getByRole('radio', { name: 'お金', exact: true }).click();
  await expect(row).toBeVisible();
  await expect(row.locator('.task-tag')).toHaveText('お金');
  await row.locator('.tr-b').click();
  await page.locator('#task-sheet [data-task-action="delete"]').click();
  await expect(filter).toHaveCount(0); // タグがなくなったら、絞り込みも出さない
});

test('着手中（D54）: シートの段階で着手中にすると、いちばん上にまとまり、途中経過（メモの最後の行）が出る', async ({ page }) => {
  await open(page);
  await page.locator('#task-startup [data-task-action="all"]').click();
  const title = '着手の確認';
  await page.locator('#task-add-title').fill(title);
  await page.locator('#task-add-btn').click();
  await page.locator('#sec-task h1').click();
  const row = page.locator('#task-list .tr').filter({ hasText: title });
  await expect(row).not.toHaveClass(/doing/);

  // 新しく足すシートには段階を出さない。直すシートは「未着手」から
  const sheet = page.locator('#task-sheet');
  await row.locator('.tr-b').click();
  const stage = page.locator('#task-stage');
  await expect(stage.getByRole('radio', { name: '未着手' })).toBeChecked();
  await stage.getByRole('radio', { name: '着手中' }).click();
  await page.locator('#task-memo').fill('受付の場所を調べた\n申込書を書いた。次は提出');
  await sheet.getByRole('button', { name: '保存' }).click();
  await expect(sheet).toBeHidden();

  const doing = page.locator('#task-list .task-doing');
  await expect(doing.locator('.tg-h')).toHaveText(/着手中\s*1件/);
  await expect(doing.locator('.tr').filter({ hasText: title })).toHaveClass(/doing/);
  await expect(row.locator('small')).toContainText('11/12（木）から着手');
  await expect(row.locator('.task-note')).toHaveText('申込書を書いた。次は提出');
  await expect(row.getByRole('checkbox', { name: `「${title}」（着手中）を完了にする` })).toHaveAttribute('data-doing', 'true');

  // ホームの四角に、着手中の件数
  await page.locator('#nav-home').click();
  await expect(page.locator('#home-tasks')).toContainText('着手中 1件');
  await page.locator('#nav-task').click();

  // 丸で済みにすると、着手中から外れる。シートで「着手中」に戻すと、また上にまとまる
  await row.getByRole('checkbox').click();
  await expect(doing).toHaveCount(0);
  await row.locator('.tr-b').click();
  await expect(stage.getByRole('radio', { name: '済み' })).toBeChecked();
  await stage.getByRole('radio', { name: '着手中' }).click();
  await sheet.getByRole('button', { name: '保存' }).click();
  await expect(doing.locator('.tr').filter({ hasText: title })).toBeVisible();

  // 未着手に戻して、消す
  await row.locator('.tr-b').click();
  await stage.getByRole('radio', { name: '未着手' }).click();
  await sheet.getByRole('button', { name: '保存' }).click();
  await expect(doing).toHaveCount(0);
  await row.locator('.tr-b').click();
  await sheet.locator('[data-task-action="delete"]').click();
  await expect(row).toHaveCount(0);
});

test('今日のタスク: 長い一覧でも画面に収まり、中で送れる。「今日は表示しない」を覚える', async ({ page }) => {
  await open(page);
  const startup = page.locator('#task-startup');
  await expect(startup).toBeVisible();
  await expect(page.locator('#task-startup-title')).toContainText('今日のタスク');
  await expect(page.locator('#task-startup-date')).toHaveText('11月12日（木）');
  await expect(startup.locator('.tk-grp h3')).toHaveText([/期限切れ\s*1件/, /今日\s*1件/, /2週間以内\s*1件/]);
  // 3件なら、下に浮かぶシートは画面の下半分ほど（上は空いている）
  const box = await startup.boundingBox();
  expect(box && box.y > 300 && box.y + box.height <= 844).toBe(true);
  // 長い一覧でも、シートは画面の中に収まり、一覧だけが中で送れる
  const longList = await startup.evaluate(sheet => {
    const list = sheet.querySelector('#task-startup-list');
    const extra = document.createElement('div');
    extra.style.height = '2000px';
    list.append(extra);
    const rect = sheet.getBoundingClientRect();
    const result = { withinScreen: rect.top >= 0 && rect.bottom <= innerHeight, scrollable: list.scrollHeight > list.clientHeight };
    extra.remove();
    return result;
  });
  expect(longList).toEqual({ withinScreen: true, scrollable: true });
  // 完了にしても、閉じるまで横線で残す
  const first = startup.locator('.tr').first();
  await first.getByRole('checkbox').click();
  await expect(first).toHaveClass(/done/);
  await first.getByRole('checkbox').click();
  await expect(first).not.toHaveClass(/done/);
  // 自動で出したときだけ「今日は表示しない」。オンにすると、その日を覚える
  const hide = startup.getByRole('switch', { name: '今日は表示しない' });
  await expect(hide).not.toBeChecked();
  await hide.click();
  await expect(hide).toBeChecked();
  const hideDay = () => page.evaluate(() => Object.keys(localStorage).filter(k => k.endsWith(':tasksHideDay')).map(k => localStorage.getItem(k)));
  expect(await hideDay()).toEqual(['2026-11-12']);
  await hide.click();
  expect(await hideDay()).toEqual([]);
});

test('通知から開いたとき: ?tab=task でタスクの画面が開く', async ({ page }) => {
  await open(page, '/?tab=task', { anyScreen: true });
  await expect(page.locator('#sec-task')).toHaveClass(/active/);
  await expect(page.locator('#sec-home')).not.toHaveClass(/active/);
  expect(new URL(page.url()).searchParams.has('tab')).toBe(false);
});

test('タスク（写し）', async ({ page }) => {
  await open(page);
  await closeSheets(page);
  await page.locator('#nav-task').click();
  await settle(page);
  expect.soft(await dom(page, '#sec-task')).toMatchSnapshot('task.html');
  // アプリは画面に固定した枠の中で送るので、写真は画面の大きさで撮る（ページの下に、まだ作り直していない古い入力画面が並ぶため）
  await shot(page, 'task.png', { fullPage: false });
});

test('タスクを直すシート（写し）', async ({ page }) => {
  await open(page);
  await closeSheets(page);
  await page.locator('#nav-task').click();
  await page.locator('#task-list .tr-b').first().click();
  await expect(page.locator('#task-sheet')).toBeVisible();
  await settle(page);
  expect.soft(await dom(page, '#task-sheet')).toMatchSnapshot('modal-task-edit.html');
  await shot(page, 'modal-task-edit.png', { fullPage: false });
});
