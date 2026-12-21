// 画面比較（D20 の 0・D51）: ホーム・週1回のふりかえり・これからのお金・丘をぶらぶらする棒人間・提案
// ATM は設定の画面（settings.spec.mjs）、記録の入力画面はそれぞれの画面のファイルで確かめる
// 共通の手順（ログイン・待つ・写し）は helpers.mjs。このファイルの最初に、テスト用のユーザーのデータを入れ直す（ほかのファイルの操作に左右されない）
import { test, expect } from '@playwright/test';
import { open, settle, closeAll, dom, shot, reseed, ID_HEAD } from './helpers.mjs';
import { EMAIL, PASSWORD, NOW } from './constants.mjs';

test.beforeAll(reseed);

test('ホームと、くわしく', async ({ page }) => {
  await open(page);
  await closeAll(page); // 開いたときの「今日のタスク」（task.spec.mjs で確かめる）
  expect.soft(await dom(page, '#sec-home')).toMatchSnapshot('home.html');
  await shot(page, 'home.png');

  await page.locator('#home-more-btn').click();
  await expect(page.locator('#home-more')).toBeVisible();
  await settle(page);
  expect.soft(await dom(page, '#home-more')).toMatchSnapshot('home-more.html');
  await shot(page, 'home-more.png', { fullPage: false });
});

test('週1回のふりかえり: 棒人間が知らせ、「見る」でシートが出る。閉じたら、その週はもう知らせない（D49・D51）', async ({ page }) => {
  await open(page, '/', { weeklyReview: true });
  await closeAll(page); // 開いたときの「今日のタスク」
  const say = page.locator('#home-mascot-say');
  await expect(say).toHaveClass(/on/);
  await expect(page.locator('#home-mascot-text')).toContainText('先週のふりかえりができたよ'); // 11/12（木）に開いたので
  await expect(page.locator('#weekly-review')).toHaveCount(0); // 勝手には開かない
  await page.locator('#home-mascot-see').click();
  const review = page.locator('#weekly-review');
  await expect(review).toBeVisible();
  await settle(page);
  await expect(page.locator('#weekly-review-range')).toHaveText('11/2（月）〜11/8（日）');
  await expect(page.locator('#weekly-review-title')).toContainText('先週のふりかえり');
  // Claude が書いた文があれば先に出し、アプリが数えた数字は「もとの数字」に畳む（段階2）
  await expect(page.locator('.weekly-review-claude p').first()).toHaveText('先週の支出は ¥7,500 で、日曜の振込が大きめでした。');
  await expect(page.locator('.weekly-review-claude p')).toHaveCount(3); // 2段落と「Claude が数字をもとに書きました」
  await expect(page.locator('details.weekly-review-numbers')).not.toHaveAttribute('open', '');
  await page.locator('details.weekly-review-numbers summary').click();
  await expect(page.locator('.weekly-review-gym li').last()).toHaveText('デッドリフト 62.5kg×6 は、今までの記録でいちばん重い（前は 60kg）');
  await page.locator('details.weekly-review-numbers summary').click();
  await expect(review.locator('.wk-h')).toContainText('ぜんぶ見ました'); // 提案はまだない
  // 使えるお金は、前のテストが変えたデータで毎回変わるので、比べない（DOM は決まった文字に置き換え、写真では隠す）
  const html = (await dom(page, '#weekly-review')).replace(/使えるお金は ¥[\d,]+/, '使えるお金は ¥（比べない）');
  expect.soft(html).toMatchSnapshot('weekly-review.html');
  await shot(page, 'weekly-review.png', { fullPage: false, mask: [page.locator('.weekly-review-next li:last-child')] });
  await review.getByRole('button', { name: '閉じる' }).click();
  await expect(review).toHaveCount(0);
  // 開き直しても、同じ週はもう知らせない
  await page.reload();
  await page.waitForFunction(() => getComputedStyle(document.getElementById('login-screen')).display === 'none');
  await settle(page);
  await closeAll(page);
  await page.waitForTimeout(500);
  await expect(page.locator('#home-mascot-text')).not.toContainText('ふりかえり');
  await expect(page.locator('#home-mascot-see')).toBeHidden();
});

test('ホームの操作ボタン・くわしく・ログアウト', async ({ page }) => {
  await open(page);
  await closeAll(page);
  for (const button of ['#home-add-ledger', '#home-add-plan', '#home-open-atm']) {
    await page.locator(button).click();
    await expect(page.locator('.sheet[data-open], .mbg.open, dialog[open]').first()).toBeVisible();
    await closeAll(page);
  }
  await page.locator('#home-more-btn').click();
  const more = page.locator('#home-more');
  await expect(more).toBeVisible();
  await expect(more.locator('#forecast-content .tl-row').first()).toContainText('口座の残高（推定）');
  await more.getByRole('button', { name: '閉じる' }).click();
  await expect(more).toHaveCount(0);
  await expect(page.locator('#home-more-btn')).toBeFocused(); // 閉じたら、開いたボタンに戻る
  await page.locator('#settings-btn').click();
  // ログアウトは設定のいちばん下。浮かぶタブバーの下に隠れないよう、真ん中まで送ってから押す
  await page.locator('#logout-btn').evaluate(e => e.scrollIntoView({ block: 'center' }));
  await page.locator('#logout-btn').click();
  await expect(page.locator('#login-screen')).toBeVisible();
  // ログアウトは signOut のあとに画面を読み込み直す。ログイン画面が見えた直後は、まだ読み込み直しの途中のことがあり、
  // evaluate が「実行の場所が消えた」で落ちる。読み込み直しが終わるまで、値を取り直して待つ
  await expect.poll(() => page.evaluate(() => 'loginWithGoogle' in window || 'logout' in window).catch(() => null)).toBe(false);
});

test('これからのお金: 予定とグラフを切り替える。グラフは左右の矢印キーで、お金が動く日の残高を読む', async ({ page }) => {
  await open(page);
  await closeAll(page);
  const flow = page.locator('#home-upcoming');
  await expect(flow.locator('.s-say')).toContainText('がいちばん低くなります');
  await expect(flow.locator('.s-col.low')).toHaveCount(1);
  await flow.getByRole('radio', { name: 'グラフ' }).click();
  const chart = page.locator('#balance-chart');
  await expect(chart).toBeVisible();
  await chart.focus();
  await page.keyboard.press('ArrowRight');
  await expect(chart.locator('.c-tip')).toContainText('¥');
  await page.keyboard.press('Escape');
  await expect(chart.locator('.c-tip')).toHaveText('');
  await flow.getByRole('radio', { name: '予定' }).click();
  await expect(flow.locator('.s-strip')).toBeVisible();
});

const figureLines = page => page.locator('#home-mascot-btn [data-lines]').getAttribute('d');
const place = page => page.locator('#home-mascot-btn').evaluate(el => el.style.transform);

test('棒人間: 丘の上をぶらぶら動く。押すと止まってしゃべる', async ({ page }) => {
  await open(page, '/', { motion: true });
  await closeAll(page);
  const btn = page.locator('#home-mascot-btn');
  await expect(page.locator('#home-mascot-say')).toHaveClass(/on/); // 開いたときのひとこと
  const first = await place(page);
  // しゃべり終えて少し休むと、歩く・自転車・気球などで動き出す
  await expect.poll(() => place(page), { timeout: 25000, intervals: [500] }).not.toBe(first);
  // 動いたまま押す。ふつうの click は止まるまで待つので、遠くへゆっくり動く回だと30秒を超えて落ちる（行き先は乱数）
  await btn.click({ force: true });
  await expect(page.locator('#home-mascot-say')).toHaveClass(/on/);
  await expect(page.locator('#home-mascot-text')).not.toHaveText('');
});

test('棒人間: ホームから家計簿を記録すると、コインを跳ねさせて喜ぶ', async ({ page }) => {
  await open(page, '/', { motion: true });
  await closeAll(page);
  await page.locator('#home-add-ledger').click();
  for (const d of '480') await page.locator(`#ldg-mbg .k-key[data-key="${d}"]`).click();
  await page.locator('#ldg-mbg [data-ledger-action="save-add"]').click();
  await expect(page.locator('#ldg-mbg')).toHaveCount(0);
  // シートが閉じてホームに戻ると、コインが跳ね、喜ぶひとことを言う
  await expect(page.locator('#home-mascot-btn .wd-coin').first()).toBeAttached({ timeout: 5000 });
  await expect(page.locator('#home-mascot-text')).toContainText(/記録できたね|コツコツ|ナイス記録|その調子/);
});

test('棒人間: 動きを減らす設定では、動かずに立ったまま。ふきだしは出したまま', async ({ page }) => {
  await open(page); // ふだんの open が、動きを減らす設定
  await closeAll(page);
  const before = await place(page), lines = await figureLines(page);
  await page.waitForTimeout(2500);
  expect(await place(page)).toBe(before);
  expect(await figureLines(page)).toBe(lines);
  await expect(page.locator('#home-mascot-btn')).toHaveAttribute('data-mode', 'stand');
  await expect(page.locator('#home-mascot-say')).toHaveClass(/on/);
});

test('棒人間: 夜は座って眠っていて Zzz が出る。押すと、眠そうなひとことを返す', async ({ page }) => {
  await open(page, '/', { now: new Date('2026-11-12T22:30:00+09:00'), motion: true });
  await closeAll(page);
  const btn = page.locator('#home-mascot-btn');
  await expect(btn).toHaveClass(/night/);
  await expect(btn.locator('.wd-zzz')).toBeVisible();
  await expect.poll(async () => Number(await btn.locator('[data-head]').getAttribute('cy'))).toBeGreaterThan(32); // 座っているので、頭が低い
  await btn.click();
  await expect(page.locator('#home-mascot-text')).toContainText(/ふあぁ|むにゃ|zzz/);
});

test('棒人間: 昼は立っていて、Zzz も王冠も出ない（記録の連続が7日に満たない）', async ({ page }) => {
  await open(page);
  await closeAll(page);
  const btn = page.locator('#home-mascot-btn');
  await expect(btn).not.toHaveClass(/night/);
  await expect(btn.locator('.wd-zzz')).toBeHidden();
  await expect(btn.locator('[data-crown]')).toHaveAttribute('hidden', '');
  expect(Number(await btn.locator('[data-head]').getAttribute('cy'))).toBeLessThan(28); // 立っているので、頭が高い
});

test('提案: 棒人間が知らせ、「見る」のシートで承認・却下できる（D46・D51）', async ({ page }) => {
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
  await expect(page.locator('#home-mascot-text')).toContainText('提案が2つ届いてるよ');
  await page.locator('#home-mascot-see').click();
  const sheet = page.locator('#proposal-sheet');
  await expect(sheet).toBeVisible();
  const plan = sheet.locator('.proposal-item').filter({ hasText: '提案の予定' });
  await expect(plan).toContainText('予定を追加');
  await expect(plan).toContainText('3/15（月）　19:00〜21:00');
  await expect(plan.locator('.prop-note')).toContainText('サッカーの試合があります');
  const bill = sheet.locator('.proposal-item').filter({ hasText: '引き落とし' });
  await expect(bill).toContainText('Aカード・2027年2月の引き落とし');
  await expect(bill).toContainText('見込み ¥1,000 → 実額 ¥1,234');

  await plan.getByRole('button', { name: '追加する' }).click();
  await expect(plan.locator('.prop-done')).toContainText('追加しました');
  await expect(sheet.locator('.proposal-item')).toHaveCount(1);
  await bill.getByRole('button', { name: 'いらない' }).click();
  await expect(sheet.locator('.proposal-item')).toHaveCount(0);
  await expect(sheet.locator('.wk-h')).toContainText('ぜんぶ見ました');
  await closeAll(page);

  // 承認した予定は保存され、却下した引き落とし額は入らない
  const rows = await fetch(`${url}/rest/v1/plans?select=title&title=eq.${encodeURIComponent('提案の予定')}`, { headers: { apikey: key, Authorization: `Bearer ${login.access_token}` } }).then(r => r.json());
  expect(rows).toHaveLength(1);
  const bills = await fetch(`${url}/rest/v1/card_bill_actuals?select=id&bill_month=eq.2027-02-01`, { headers: { apikey: key, Authorization: `Bearer ${login.access_token}` } }).then(r => r.json());
  expect(bills).toHaveLength(0);
});
