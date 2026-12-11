// 画面比較（D20 の 0・D51）: ホーム・今日のタスク・週1回のふりかえり・ATM・棒人間・提案
// 共通の手順（ログイン・待つ・写し）は helpers.mjs。このファイルの最初に、テスト用のユーザーのデータを入れ直す（ほかのファイルの操作に左右されない）
import { test, expect } from '@playwright/test';
import { open, settle, closeAll, dom, shot, reseed, ID_HEAD } from './helpers.mjs';
import { EMAIL, PASSWORD, NOW } from './constants.mjs';

test.beforeAll(reseed);

test('開いたときのタスクと、ホーム', async ({ page }) => {
  await open(page);
  await expect(page.locator('#task-startup')).toBeVisible();
  const notice = await page.locator('#task-startup').boundingBox();
  expect(notice).not.toBeNull();
  if (notice) {
    expect(notice.y).toBeGreaterThan(40);
    expect(notice.y + notice.height).toBeLessThan(804);
  }
  expect.soft(await dom(page, '#task-startup')).toMatchSnapshot('task-startup.html');
  await shot(page, 'task-startup.png', { fullPage: false });
  const longList = await page.locator('#task-startup').evaluate(dialog => {
    const extra = document.createElement('div');
    extra.style.height = '2000px';
    dialog.querySelector('#task-startup-list').append(extra);
    const result = { withinScreen: dialog.getBoundingClientRect().bottom < innerHeight, scrollable: dialog.scrollHeight > dialog.clientHeight };
    extra.remove();
    return result;
  });
  expect(longList).toEqual({ withinScreen: true, scrollable: true });
  await closeAll(page);

  expect.soft(await dom(page, '#sec-home')).toMatchSnapshot('home.html');
  await shot(page, 'home.png');

  await page.locator('#home-more-btn').click();
  await settle(page);
  expect.soft(await dom(page, '#home-more')).toMatchSnapshot('home-more.html');
  await shot(page, 'home-more.png', { fullPage: false });
});

test('週1回のふりかえり: 「今日のタスク」を閉じると出る。×で閉じたら、その週はもう出ない（D49）', async ({ page }) => {
  await open(page, '/', { weeklyReview: true });
  await expect(page.locator('#task-startup')).toBeVisible();
  await expect(page.locator('#weekly-review')).not.toBeVisible();
  await page.locator('#task-startup [data-task-action="close"]').click();
  const review = page.locator('#weekly-review');
  await expect(review).toBeVisible();
  await settle(page);
  await expect(page.locator('#weekly-review-range')).toHaveText('11/2（月）〜11/8（日）');
  await expect(page.locator('#weekly-review-title')).toHaveText('先週のふりかえり'); // 11/12（木）に開いたので
  // Claude が書いた文があれば先に出し、アプリが数えた数字は「もとの数字」に畳む（段階2）
  await expect(page.locator('.weekly-review-claude p').first()).toHaveText('先週の支出は ¥7,500 で、日曜の振込が大きめでした。');
  await expect(page.locator('.weekly-review-claude p')).toHaveCount(3); // 2段落と「Claude が数字をもとに書きました」
  await expect(page.locator('details.weekly-review-numbers')).not.toHaveAttribute('open', '');
  await page.locator('details.weekly-review-numbers summary').click();
  await expect(page.locator('.weekly-review-gym li').last()).toHaveText('デッドリフト 62.5kg×6 は、今までの記録でいちばん重い（前は 60kg）');
  await page.locator('details.weekly-review-numbers summary').click();
  // 使えるお金は、前のテストが変えたデータで毎回変わるので、比べない（DOM は決まった文字に置き換え、写真では隠す）
  const html = (await dom(page, '#weekly-review')).replace(/使えるお金は ¥[\d,]+/, '使えるお金は ¥（比べない）');
  expect.soft(html).toMatchSnapshot('weekly-review.html');
  await shot(page, 'weekly-review.png', { fullPage: false, mask: [page.locator('canvas'), page.locator('.weekly-review-next li:last-child')] });
  await page.locator('#weekly-review-close').click();
  await expect(review).not.toBeVisible();
  // 開き直しても、同じ週はもう出ない
  await page.reload();
  await page.waitForFunction(() => getComputedStyle(document.getElementById('login-screen')).display === 'none');
  await settle(page);
  await closeAll(page);
  await page.waitForTimeout(500);
  await expect(review).not.toBeVisible();
});

test('ホームの操作ボタンとログアウト', async ({ page }) => {
  await open(page);
  await closeAll(page);
  for (const [button, modal] of [
    ['#home-add-ledger', '#ldg-mbg'],
    ['#home-add-plan', '#plan-mbg'],
    ['#home-open-atm', '#wd-mbg'],
  ]) {
    await page.locator(button).click();
    await expect(page.locator(modal)).toHaveClass(/open/);
    await closeAll(page);
  }
  await page.locator('#home-more-btn').click();
  await expect(page.locator('#home-more')).toBeVisible();
  await page.locator('#home-more-close').click();
  await expect(page.locator('#home-more')).not.toBeVisible();
  await page.locator('#settings-btn').click();
  await page.locator('#logout-btn').click();
  await expect(page.locator('#login-screen')).toBeVisible();
  // ログアウトは signOut のあとに画面を読み込み直す。ログイン画面が見えた直後は、まだ読み込み直しの途中のことがあり、
  // evaluate が「実行の場所が消えた」で落ちる。読み込み直しが終わるまで、値を取り直して待つ
  await expect.poll(() => page.evaluate(() => 'loginWithGoogle' in window || 'logout' in window).catch(() => null)).toBe(false);
});

test('ATM の数字キーと引き出し履歴の削除', async ({ page }) => {
  await open(page);
  await closeAll(page);
  await page.locator('#home-open-atm').click();
  await page.locator('#wd-mbg [data-atm-key="1"]').click();
  await page.locator('#wd-mbg [data-atm-action="close"]').click();
  await expect(page.locator('#wd-mbg')).not.toHaveClass(/open/);
  await page.locator('#home-open-atm').click();
  await expect(page.locator('#wd-display')).toHaveText('¥0');
  for (const key of ['1', '2', '3', 'backspace', '000']) {
    await page.locator(`#wd-mbg [data-atm-key="${key}"]`).click();
  }
  await expect(page.locator('#wd-display')).toHaveText('¥12,000');
  await page.locator('#wd-mbg [data-atm-action="withdraw"]').click();
  await expect(page.locator('#wd-mbg')).not.toHaveClass(/open/);
  await page.locator('#settings-btn').click();
  const first = page.locator('#wd-hist .wd-hist-item').first();
  await expect(first).toContainText('-¥12,000');
  await first.locator('[data-atm-id]').click();
  await expect(page.locator('#wd-hist .wd-hist-item').first()).not.toContainText('-¥12,000');
  expect(await page.evaluate(() => 'nk' in window || 'delWd' in window)).toBe(false);
});

const figureLines = page => page.locator('#mf-lines').getAttribute('d');

const sheet = page => page.locator('dialog.mascot-sheet');

test('棒人間: 押すとシートが開き、ボタンを押すとその動きをする。Esc で閉じると、棒人間にフォーカスが戻る', async ({ page }) => {
  await open(page, '/', { motion: true });
  await closeAll(page);
  const btn = page.locator('#home-mascot-btn');
  await btn.click();
  await expect(page.getByRole('dialog', { name: 'なにをしてもらう？' })).toBeVisible();
  await expect(sheet(page).locator('.mascot-act')).toHaveCount(12);
  await sheet(page).getByRole('button', { name: 'ダンス' }).click();
  await expect(btn).toHaveClass(/play-dance/);
  await expect(sheet(page)).toBeVisible(); // 押してもシートは開いたまま（続けて選べる）
  await sheet(page).getByRole('button', { name: 'ジャンプ' }).click();
  await expect(btn).toHaveClass(/play-hop/);
  await page.keyboard.press('Escape');
  await expect(sheet(page)).toHaveCount(0);
  await expect(btn).toBeFocused();
  await expect(btn).not.toHaveClass(/play-/, { timeout: 6000 }); // 動きが終われば、クラスは外れる
});

test('棒人間: 動きの最中は、骨組みが変わる（止まっていない）。シートの外を押すと閉じる', async ({ page }) => {
  await open(page, '/', { motion: true });
  await closeAll(page);
  await page.locator('#home-mascot-btn').click();
  const first = await figureLines(page);
  await sheet(page).getByRole('button', { name: '手を振る' }).click();
  await expect.poll(() => figureLines(page), { timeout: 3000 }).not.toBe(first);
  await page.mouse.click(20, 20); // シートの外（背景）
  await expect(sheet(page)).toHaveCount(0);
});

test('棒人間: 動きを減らす設定では、動かさずに決めの姿勢でしばらく止まり、元の姿勢に戻る。シートは × で閉じる', async ({ page }) => {
  await open(page); // ふだんの open が、動きを減らす設定
  await closeAll(page);
  const btn = page.locator('#home-mascot-btn');
  const still = await figureLines(page);
  await btn.click();
  await sheet(page).getByRole('button', { name: '万歳' }).click();
  expect(await btn.evaluate(el => [...el.classList].filter(c => c.startsWith('play-')))).toEqual([]);
  await expect.poll(() => figureLines(page)).not.toBe(still); // 万歳の姿勢
  await expect.poll(() => figureLines(page), { timeout: 4000 }).toBe(still); // しばらくしたら戻る
  await sheet(page).getByRole('button', { name: '閉じる' }).click();
  await expect(sheet(page)).toHaveCount(0);
});

test('棒人間: 夜は座って眠っていて Zzz が出る。シートで動きを選ぶと、眠そうなひとことを返す', async ({ page }) => {
  await open(page, '/', { now: new Date('2026-11-12T22:30:00+09:00'), motion: true });
  await closeAll(page);
  await expect(page.locator('#home-mascot')).toHaveClass(/night/);
  await expect(page.locator('#home-mascot-zzz')).toBeVisible();
  await expect.poll(async () => Number(await page.locator('#mf-head').getAttribute('cy'))).toBeGreaterThan(32); // 座っているので、頭が低い
  await page.locator('#home-mascot-btn').click();
  await expect(sheet(page)).toContainText('おやすみ中');
  await sheet(page).getByRole('button', { name: '手を振る' }).click();
  await expect(page.locator('#home-mascot-text')).toContainText(/ふあぁ|むにゃ|zzz/);
});

test('棒人間: 昼は立っていて、Zzz も王冠も出ない（記録の連続が7日に満たない）', async ({ page }) => {
  await open(page);
  await closeAll(page);
  await expect(page.locator('#home-mascot')).not.toHaveClass(/night/);
  await expect(page.locator('#home-mascot-zzz')).toBeHidden();
  await expect(page.locator('#home-mascot-crown')).toBeHidden();
  expect(Number(await page.locator('#mf-head').getAttribute('cy'))).toBeLessThan(28); // 立っているので、頭が高い
});

test('棒人間: 記録を足すと、コインが跳ねて万歳でお祝いする（直したり消したりでは出ない）', async ({ page }) => {
  await open(page, '/', { motion: true });
  await closeAll(page);
  await expect(page.locator('#home-mascot-coins .mascot-coin')).toHaveCount(0);
  await page.locator('#home-add-ledger').click();
  await page.locator('#ldg-amount').fill('321');
  await page.locator('#ldg-name').fill('お祝いの確認');
  await page.locator('#ldg-mbg [data-ledger-action="save-add"]').click();
  await expect(page.locator('#ldg-mbg')).not.toHaveClass(/open/);
  await expect(page.locator('#home-mascot-coins .mascot-coin').first()).toBeAttached();
  await expect(page.locator('#home-mascot-text')).toContainText(/記録|ナイス|コツコツ|その調子/);
  await expect(page.locator('#home-mascot-btn')).toHaveClass(/play-banzai/);
  await expect(page.locator('#home-mascot-coins .mascot-coin')).toHaveCount(0, { timeout: 5000 }); // 跳ね終わると消える
});

test('提案: ホームの付箋から、承認・却下できる（D46）', async ({ page }) => {
  const url = process.env.MANEY_LOCAL_API_URL, key = process.env.MANEY_LOCAL_SERVICE_ROLE_KEY;
  const login = await fetch(`${url}/auth/v1/token?grant_type=password`, {
    method: 'POST', headers: { apikey: key, 'Content-Type': 'application/json' }, body: JSON.stringify({ email: EMAIL, password: PASSWORD }),
  }).then(r => r.json());
  const rpc = (name, body) => fetch(`${url}/rest/v1/rpc/${name}`, {
    method: 'POST', headers: { apikey: key, Authorization: `Bearer ${login.access_token}`, 'Content-Type': 'application/json' }, body: JSON.stringify(body),
  });
  // 画面の比較に響かないよう、先の日付で予算なしの予定と、Aカードの引き落とし額
  expect((await rpc('propose', { p_kind: 'plan', p_payload: { title: '提案の予定', start_date: '2027-03-15', end_date: '2027-03-15', start_time: '19:00', end_time: '21:00' }, p_note: 'サッカーの試合があります' })).ok).toBe(true);
  expect((await rpc('propose', { p_kind: 'card_bill_actual', p_payload: { card_id: `${ID_HEAD}-0000-4000-8000-0000000000c1`, bill_month: '2027-02-01', actual_amount: 1234, estimated_amount: 1000 } })).ok).toBe(true);

  await open(page);
  await closeAll(page);
  const note = page.locator('#home-proposals');
  await expect(note).toBeVisible();
  await expect(page.locator('#home-proposals-text')).toHaveText('承認待ちが 2 件あります');
  await page.locator('#home-proposals-open').click();
  const sheet = page.locator('#proposal-sheet');
  await expect(sheet).toBeVisible();
  const plan = sheet.locator('.proposal-item').filter({ hasText: '提案の予定' });
  await expect(plan).toContainText('予定を追加');
  await expect(plan).toContainText('3/15（月）　19:00〜21:00');
  await expect(plan).toContainText('のメモ: サッカーの試合があります');
  const bill = sheet.locator('.proposal-item').filter({ hasText: '引き落とし' });
  await expect(bill).toContainText('Aカード・2027年2月の引き落とし');
  await expect(bill).toContainText('見込み ¥1,000 → 実額 ¥1,234');

  await plan.getByRole('button', { name: '承認' }).click();
  await expect(sheet.locator('.proposal-item')).toHaveCount(1);
  await bill.getByRole('button', { name: '却下' }).click();
  await expect(note).toBeHidden();
  await expect(sheet).not.toBeVisible();

  // 承認した予定は保存され、却下した引き落とし額は入らない
  const rows = await fetch(`${url}/rest/v1/plans?select=title&title=eq.${encodeURIComponent('提案の予定')}`, { headers: { apikey: key, Authorization: `Bearer ${login.access_token}` } }).then(r => r.json());
  expect(rows).toHaveLength(1);
  const bills = await fetch(`${url}/rest/v1/card_bill_actuals?select=id&bill_month=eq.2027-02-01`, { headers: { apikey: key, Authorization: `Bearer ${login.access_token}` } }).then(r => r.json());
  expect(bills).toHaveLength(0);
});

test('入力画面（写し）', async ({ page }) => {
  await open(page);
  await closeAll(page);
  // [名前, 画面の操作, 写す要素, 写真も撮るか]
  const modals = [
    ['ledger-add', async () => { await page.locator('#home-add-ledger').click(); }, '#ldg-mbg', false],
    ['atm', async () => { await page.locator('#nav-home').click(); await page.locator('#home-open-atm').click(); }, '#wd-mbg', false],
  ];
  for (const [name, openIt, selector, withShot] of modals) {
    await openIt();
    await settle(page);
    expect.soft(await dom(page, selector)).toMatchSnapshot(`modal-${name}.html`);
    if (withShot) await shot(page, `modal-${name}.png`, { fullPage: false });
    await closeAll(page);
  }
});
