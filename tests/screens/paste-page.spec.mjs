// 会社の PC で開くページ（paste.html。D55 の2つ目）。アプリで番号を出し、別のブラウザ（ログインしていない）で貼る
import { test, expect } from '@playwright/test';
import { open, settle, closeAll, dom, shot, reseed, runSql, ID_HEAD } from './helpers.mjs';

const B = `${ID_HEAD}-0000-4000-8000-000000000b02`;
let uid, pc, page;

test.beforeEach(async ({ browser, baseURL }) => {
  uid = await reseed();
  runSql(`insert into public.calendars (id, user_id, name, color, store_level, ai_level, position) values ('${B}', :'uid', '仕事B', 'purple', 'busy', 'busy', 0);`, uid);
  pc = await browser.newContext({ baseURL, viewport: { width: 1200, height: 820 } });
  page = await pc.newPage();
});
test.afterEach(async () => { await pc.close(); });

// 次の月曜から n 日あと（ページの時刻は固定しないので、今日から作る）
const at = n => { const d = new Date(); d.setHours(12, 0, 0, 0); d.setDate(d.getDate() + ((8 - d.getDay()) % 7 || 7) + n); return d; };
const md = n => `${at(n).getMonth() + 1}/${at(n).getDate()}`;
const label = n => `${md(n)}(${'日月火水木金土'[at(n).getDay()]})`;
const text = page => page.locator('#pp-text');
const go = page => page.locator('#pp-go');
const status = page => page.locator('#pp-code-status');

/** アプリで番号を出す */
async function issue(app) {
  await open(app); await closeAll(app);
  await app.locator('#settings-btn').click(); await app.locator('#set-go-work').click();
  await app.locator(`[data-paste-id="${B}"]`).click();
  await expect(app.locator('#paste-code')).toHaveText(/^[0-9A-Z]{8}$/);
  return app.locator('#paste-code').textContent();
}

test('番号を出す → PC で貼る → アプリにも結果が出る。名前は送らず、PC には何も残さない', async ({ page: app }) => {
  const code = await issue(app);
  const other = [];
  page.on('request', r => { const u = new URL(r.url()); if (!['127.0.0.1', 'localhost'].includes(u.hostname)) other.push(r.url()); });
  const errors = [];
  page.on('console', m => { if (m.type() === 'error') errors.push(m.text()); });
  page.on('pageerror', e => errors.push(String(e)));
  await page.goto('/paste.html');
  await expect(go(page)).toBeDisabled();
  await text(page).fill(`${md(0)} 10:00-11:00 見せない名前\n${md(1)} なし\n${md(2)} 終日`);
  await expect(page.locator('.pl')).toContainText('見せない名前'); // 番号が通るまでは、どのカレンダーか分からない
  await expect(page.locator('#pp-why')).toContainText('iPhone の番号を入れてください');
  await expect(go(page)).toBeDisabled();
  await page.locator('#pp-code').fill(code.toLowerCase());
  await expect(page.locator('#pp-code')).toHaveValue(`${code.slice(0, 4)}-${code.slice(4)}`);
  await expect(status(page)).toHaveText('仕事B に入れます。名前は送りません');
  await expect(page.locator('.pl')).not.toContainText('見せない名前');
  await expect(page.locator('.pl')).toContainText('予定あり');
  await expect(page.locator('#pp-why')).toHaveText(`${label(0)}〜${label(2)} を、この2件に入れ替えます。`);

  const bodies = [];
  page.on('request', r => { if (r.url().includes('/rpc/')) bodies.push(r.postData()); });
  await go(page).dblclick(); // 続けて2回押しても、送るのは1回
  await expect(page.locator('main')).toContainText(`${label(0)}〜${label(2)} を入れ替えました`);
  await expect(page.locator('main')).toContainText('仕事B・2件');
  expect(bodies).toHaveLength(1);
  expect(bodies[0]).not.toContain('見せない名前');
  await expect(text(page)).toHaveValue('');
  await expect(page.locator('#pp-again')).toBeFocused();

  expect(await page.evaluate(async () => ({
    local: localStorage.length, session: sessionStorage.length, cookie: document.cookie,
    idb: (await indexedDB.databases()).length, caches: (await caches.keys()).length, sw: (await navigator.serviceWorker.getRegistrations()).length,
  }))).toEqual({ local: 0, session: 0, cookie: '', idb: 0, caches: 0, sw: 0 });
  expect(await pc.cookies()).toEqual([]);
  expect(other).toEqual([]);
  expect(errors).toEqual([]);

  await expect(app.locator('#paste-sheet')).toContainText(`${label(0)}〜${label(2)} を入れ替えました`, { timeout: 9000 }); // 5秒ごとに確かめる
  await page.locator('#pp-again').click();
  await expect(text(page)).toBeFocused();
  await expect(page.locator('#pp-code')).toHaveValue('');
  // 使い終わった番号は、もう通らない
  await page.locator('#pp-code').fill(code);
  await expect(status(page)).toHaveText('番号が違うか、時間が切れています。iPhone で新しい番号を出してください');
});

test('答えだけが届かないとき: 入ったか分からないと知らせ、文は残す。アプリには結果が出る', async ({ page: app }) => {
  const code = await issue(app);
  await page.goto('/paste.html');
  await text(page).fill(`${md(0)} 10:00-11:00`);
  await page.locator('#pp-code').fill(code);
  await expect(go(page)).toBeEnabled();
  await page.route('**/rpc/paste_calendar_events', async r => { await r.fetch(); await r.abort(); });
  await go(page).click();
  const lost = '入ったかどうか分かりません。iPhone の画面で確かめてください';
  await expect(page.locator('#pp-error')).toHaveText(lost);
  await expect(text(page)).toHaveValue(`${md(0)} 10:00-11:00`);
  await expect(app.locator('#paste-sheet')).toContainText('を入れ替えました', { timeout: 9000 });
  // もう一度押しても2回は入らない。番号の誤りではなく、同じことを知らせる（入っているので）
  await page.unroute('**/rpc/paste_calendar_events');
  await go(page).click();
  await expect(go(page)).toBeDisabled();
  await expect(page.locator('#pp-error')).toHaveText(lost);
});

test('答えだけが届かなかったあと、文を直して押しても: 番号の誤りではなく、入ったか分からないと知らせる', async ({ page: app }) => {
  const code = await issue(app);
  await page.goto('/paste.html');
  await text(page).fill(`${md(0)} 10:00-11:00`);
  await page.locator('#pp-code').fill(code);
  await expect(go(page)).toBeEnabled();
  await page.route('**/rpc/paste_calendar_events', async r => { await r.fetch(); await r.abort(); });
  await go(page).click();
  const lost = '入ったかどうか分かりません。iPhone の画面で確かめてください';
  await expect(page.locator('#pp-error')).toHaveText(lost);
  await page.unroute('**/rpc/paste_calendar_events');
  await text(page).fill(`${md(0)} 10:00-12:00`); // 直してから押す
  await expect(go(page)).toBeEnabled();
  await go(page).click();
  await expect(page.locator('#pp-error')).toHaveText(lost);
  await expect(status(page)).not.toHaveText(/番号が違う/);
  await expect(go(page)).toBeDisabled();
  // iPhone で新しい番号を出して打ちなおせば、もう一度送れる
  await expect(app.locator('#paste-sheet')).toContainText('を入れ替えました', { timeout: 9000 });
  await app.locator('#paste-sheet .btn.p-wide', { hasText: '閉じる' }).click();
  await expect(app.locator('#paste-sheet')).toHaveCount(0);
  await app.locator(`[data-paste-id="${B}"]`).click();
  await expect(app.locator('#paste-code')).toHaveText(/^[0-9A-Z]{8}$/);
  const next = await app.locator('#paste-code').textContent();
  await page.locator('#pp-code').fill(next);
  await expect(status(page)).toHaveText('仕事B に入れます。名前は送りません');
  await expect(page.locator('#pp-error')).toHaveCount(0);
  await go(page).click();
  await expect(page.locator('main')).toContainText('を入れ替えました');
});

test('違う番号・つながらないとき。どちらも貼った文は残り、番号を入れ直せる', async () => {
  await page.goto('/paste.html');
  await text(page).fill(`${md(0)} 10:00-11:00`);
  await page.locator('#pp-code').fill('0000 0000');
  await expect(status(page)).toHaveText('番号が違うか、時間が切れています。iPhone で新しい番号を出してください');
  await expect(go(page)).toBeDisabled();
  await page.route('**/rpc/open_paste_code', r => r.abort());
  await page.locator('#pp-code').fill('0000 0001');
  await expect(status(page)).toHaveText('この PC からは maney につながりません。iPhone の「ここに貼る」を使ってください');
  await page.locator('#pp-code').fill('0000');
  await expect(status(page)).toHaveText('');
  await expect(text(page)).toHaveValue(`${md(0)} 10:00-11:00`);
});

test('番号を、日本語入力がオンのまま打っても、別の番号にならない', async () => {
  const asked = [];
  await page.route('**/rpc/open_paste_code', r => { asked.push(r.request().postDataJSON().p_code); return r.fulfill({ json: { calendar: '仕事B', store_level: 'busy', seconds_left: 500 } }); });
  await page.goto('/paste.html');
  await page.locator('#pp-code').focus();
  const ime = await pc.newCDPSession(page), typed = '７ｋｑ４ｍ２ｘｐ';
  for (let n = 1; n <= typed.length; n++) await ime.send('Input.imeSetComposition', { text: typed.slice(0, n), selectionStart: n, selectionEnd: n });
  await expect(page.locator('#pp-code')).toHaveValue(typed); // 変換の途中は、打った字のまま
  await ime.send('Input.insertText', { text: typed });
  await expect(page.locator('#pp-code')).toHaveValue('7KQ4-M2XP');
  await expect(status(page)).toContainText('仕事B に入れます');
  expect(asked).toEqual(['7KQ4M2XP']);
});

test('期間を変えたあとで、別の週に貼りかえたとき: 前の期間を残さない（前の週の予定が消えないように）', async () => {
  await page.goto('/paste.html');
  const week = n => `${md(n)} 10:00-11:00\n${md(n + 2)} なし`, ds = n => at(n).toLocaleDateString('sv-SE');
  await text(page).fill(week(0));
  await page.locator('#pp-to').fill(ds(4));
  await text(page).fill(week(0) + `\n${md(1)} 終日`); // 書き足しただけなら、変えた期間のまま
  await expect(page.locator('#pp-to')).toHaveValue(ds(4));
  await text(page).fill(week(7));
  await expect(page.locator('#pp-from')).toHaveValue(ds(7));
  await expect(page.locator('#pp-to')).toHaveValue(ds(9));
});

test('番号を打ちかえたとき: 前の番号の答えがあとから届いても、使わない', async () => {
  let free;
  const held = new Promise(r => { free = r; });
  await page.route('**/rpc/open_paste_code', async r => {
    const first = r.request().postDataJSON().p_code === '11111111';
    if (first) await held;
    await r.fulfill({ json: { calendar: first ? '前の番号' : '仕事B', store_level: 'busy', seconds_left: 500 } });
  });
  await page.goto('/paste.html');
  await page.locator('#pp-code').fill('11111111');
  await expect(status(page)).toHaveText('確かめています…');
  await page.locator('#pp-code').fill('22222222');
  await expect(status(page)).toContainText('仕事B に入れます');
  const late = page.waitForResponse(r => r.request().postData()?.includes('11111111'));
  free(); await late; await page.waitForTimeout(100);
  await expect(status(page)).toContainText('仕事B に入れます');
});

test('お願い文: 時刻だけ・短い名前も。コピーできる', async () => {
  await pc.grantPermissions(['clipboard-read', 'clipboard-write']);
  await page.goto('/paste.html');
  await expect(page.locator('#pp-ask')).toContainText('・会議の名前・参加者・場所・資料は書かない');
  await page.getByRole('radio', { name: '短い名前も' }).click();
  await expect(page.locator('#pp-ask')).toContainText('名前は10文字までの短い言い方にする');
  await page.locator('#pp-copy').click();
  await expect(page.locator('#pp-copy')).toHaveText('コピーしました');
  expect((await page.evaluate(() => navigator.clipboard.readText())).replaceAll('\r\n', '\n')).toBe(await page.locator('#pp-ask').textContent());
});

test('ページの中身（写し）と、守り', async () => {
  await page.clock.setFixedTime(new Date('2026-11-12T10:00:00+09:00'));
  await page.route('**/rpc/open_paste_code', r => r.fulfill({ json: { calendar: '仕事B', store_level: 'title', seconds_left: 500 } }));
  await page.goto('/paste.html');
  await expect(page.locator('meta[name=robots]')).toHaveAttribute('content', 'noindex');
  await expect(page.locator('meta[name=referrer]')).toHaveAttribute('content', 'no-referrer');
  const csp = await page.locator('meta[http-equiv="Content-Security-Policy"]').getAttribute('content');
  expect(csp).toMatch(/default-src 'none'; script-src 'self';/);
  expect(csp).toMatch(/connect-src http:\/\/127\.0\.0\.1:\d+;/);
  await text(page).fill('11/16 10:00-11:00 定例\n11/16 13:00-14:30 進みぐあい\n11/17 なし\n11/19 午後3時〜4時 打ち合わせ\n11/20 終日 研修');
  await page.locator('#pp-code').fill('7KQ4M2XP');
  await expect(status(page)).toHaveText('仕事B に入れます。名前も送ります');
  await settle(page);
  expect.soft(await dom(page, 'main')).toMatchSnapshot('paste-page.html');
  await shot(page, 'paste-page.png');
  // 「直す」は欄の中のその行を選ぶ
  await page.getByRole('button', { name: '直す' }).click();
  await page.keyboard.insertText('11/19 15:00-16:00 打ち合わせ');
  await expect(page.locator('.pb')).toHaveCount(0);
  await expect(page.locator('#pp-why')).toHaveText('11/16(月)〜11/20(金) を、この4件に入れ替えます。行のない日: 11/18(水)。この日の予定はなくなります。');
  // 狭い画面でも、横にはみ出さず、縦に送れる
  await page.setViewportSize({ width: 360, height: 640 });
  expect(await page.evaluate(() => [document.documentElement.scrollWidth, document.documentElement.scrollHeight > 640])).toEqual([360, true]);
  await go(page).scrollIntoViewIfNeeded();
  await expect(go(page)).toBeInViewport();
});
