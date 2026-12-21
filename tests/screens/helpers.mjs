// 画面比較（D20 の 0・D51）の共通の手順。ログイン・描き終わるのを待つ・入力画面を閉じる・DOM の写し・写真・データの入れ直し
import { expect } from '@playwright/test';
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { EMAIL, PASSWORD, NOW, HOLIDAYS, ID_HEAD } from './constants.mjs';

// テストのユーザーの行の id の頭（各ファイルが helpers から読む）
export { ID_HEAD };

/**
 * テスト用のユーザーを作り直し、架空のデータ（seed.sql）を入れる。ユーザーを消すと、その人の行もすべて消える（on delete cascade）。
 * 各ファイルの最初に動かす（test.beforeAll(reseed)）。ほかのファイルのテストが変えたデータに左右されない
 */
export async function reseed() {
  const url = process.env.MANEY_LOCAL_API_URL, service = process.env.MANEY_LOCAL_SERVICE_ROLE_KEY;
  const admin = { apikey: service, Authorization: `Bearer ${service}`, 'Content-Type': 'application/json' };
  const list = await fetch(`${url}/auth/v1/admin/users?page=1&per_page=1000`, { headers: admin }).then(r => r.json());
  for (const u of list.users || []) {
    if (u.email !== EMAIL) continue;
    const res = await fetch(`${url}/auth/v1/admin/users/${u.id}`, { method: 'DELETE', headers: admin });
    if (!res.ok) throw new Error(`テスト用のユーザーを消せませんでした: ${res.status}`);
  }
  const created = await fetch(`${url}/auth/v1/admin/users`, {
    method: 'POST', headers: admin, body: JSON.stringify({ email: EMAIL, password: PASSWORD, email_confirm: true }),
  }).then(r => r.json());
  if (!created.id) throw new Error('テスト用のユーザーを作れませんでした: ' + JSON.stringify(created));
  const sql = readFileSync(new URL('./seed.sql', import.meta.url), 'utf8').replaceAll("'c0000000-", `'${ID_HEAD}-`);
  runSql(sql, created.id);
  return created.id;
}

/** ローカルの DB に、テスト用のユーザー（:'uid'）のデータを直接入れる */
export function runSql(sql, uid) {
  const r = spawnSync('docker', ['exec', '-i', 'supabase_db_maney-app', 'psql', '-U', 'postgres', '-q', '-v', 'ON_ERROR_STOP=1', '-v', `uid=${uid}`], { input: sql, encoding: 'utf8' });
  if (r.status !== 0) throw new Error('架空のデータを入れられませんでした:\n' + (r.stderr || r.stdout || r.error));
}

// 時刻を固定し、祝日の取得を固定の答えにして、テスト用のユーザーでログインする。
// 棒人間（D42）は動くので、写真と DOM の写しが毎回変わらないように、ふだんは「動きを減らす設定」で開く（止まった姿勢になる）。動きを確かめるテストだけ motion: true
export async function open(page, path = '/', { anyScreen = false, now = NOW, motion = false, weeklyReview = false } = {}) {
  await page.emulateMedia({ reducedMotion: motion ? 'no-preference' : 'reduce' });
  // 週1回のふりかえり（D49）は、ふだんは「もう閉じた」ことにして出さない（ほかの画面のテストのじゃまにならないように）。確かめるテストだけ weeklyReview: true
  if (!weeklyReview) await page.addInitScript(() => {
    const get = Storage.prototype.getItem;
    Storage.prototype.getItem = function (key) { return String(key).endsWith(':weeklyReviewSeen') ? '9999-12-31' : get.call(this, key); };
  });
  await page.clock.setFixedTime(now);
  await page.route('https://www.googleapis.com/**', route => route.fulfill({ json: HOLIDAYS }));
  await page.goto(path);
  const form = page.locator('[data-maney-local-login]');
  await form.locator('input[name=email]').fill(EMAIL);
  await form.locator('input[name=password]').fill(PASSWORD);
  await form.locator('button[value=signin]').click();
  // ログインできたら読み込み直して起動する。サーバーから読み終えるまで待つ
  // ホーム以外の画面を最初に開いたとき（通知から開いた場合など）は、ホームは描き直されないので、使えるお金は待たない
  await page.waitForFunction(anyScreen => {
    const login = document.getElementById('login-screen');
    const spendable = document.getElementById('home-spendable');
    return !!login && !!spendable && getComputedStyle(login).display === 'none' && (anyScreen || spendable.textContent !== '¥0');
  }, anyScreen);
  await settle(page);
}

// 描き終わるのを待つ（祝日の取得・フォント）
export async function settle(page) {
  await page.waitForLoadState('networkidle');
  await page.evaluate(() => document.fonts.ready);
}

// 開いている入力画面・シートを閉じる
export async function closeAll(page) {
  await page.evaluate(() => {
    document.querySelectorAll('.mbg.open').forEach(m => m.classList.remove('open'));
    document.querySelectorAll('dialog[open]').forEach(d => d.close());
  });
  // 下から出るシート（Base UI の Drawer。D51）は、Esc で閉じる。閉じる動きが終わるまで待つ
  for (let i = 0; i < 5 && await page.locator('.sheet[data-open]').count(); i++) {
    await page.keyboard.press('Escape');
    await page.waitForTimeout(60);
  }
  await page.waitForFunction(() => !document.querySelector('.sheet-backdrop'), null, { timeout: 3000 }).catch(() => {});
}

// 要素の DOM の写し。canvas（グラフ）の大きさなどは描くたびに変わるので外す。差分を読みやすいように、タグごとに改行する。
// style 属性は、ブラウザの書き方（cssText）にそろえ、空なら消す（写真を撮ると、Playwright が入力欄の style を書き直すため）
export async function dom(page, selector) {
  return page.locator(selector).evaluate((el, head) => {
    const copy = el.cloneNode(true);
    copy.querySelectorAll('canvas').forEach(c => { for (const a of [...c.attributes]) if (a.name !== 'id') c.removeAttribute(a.name); });
    for (const e of [copy, ...copy.querySelectorAll('[style]')]) {
      if (!e.hasAttribute('style')) continue;
      // Base UI の Drawer が書く値（--drawer-frontmost-height など）は、字の幅で OS ごとに変わるので外す
      for (const name of [...e.style]) if (name.startsWith('--drawer-')) e.style.removeProperty(name);
      const css = e.style.cssText;
      if (css) e.setAttribute('style', css); else e.removeAttribute('style');
    }
    // ホームの棒人間のふきだしの位置は、ふきだしの大きさ（OS の書体）で変わるので外す
    copy.querySelectorAll('.wd-say').forEach(e => e.removeAttribute('style'));
    // 出る・消える動きの途中の印（Base UI の data-starting-style など）は、撮る時刻で変わるので外す
    for (const e of [copy, ...copy.querySelectorAll('[data-starting-style],[data-ending-style]')]) { e.removeAttribute('data-starting-style'); e.removeAttribute('data-ending-style'); }
    // 共有コード（D39）は毎回変わるので、固定の文字にそろえる。行の id の頭は c0000000 にそろえる（constants.mjs の ID_HEAD）。
    // Base UI が React の useId で付ける id（base-ui-_r_4_ など）は、ほかの部品の数で変わるので、決まった文字にする
    return copy.outerHTML.replace(/base-ui-_r_[0-9a-z]+_/g, 'base-ui-id').replace(/>\s*</g, '>\n<').replace(/\b[0-9a-f]{4}(?:-[0-9a-f]{4}){3}\b/g, 'xxxx-xxxx-xxxx-xxxx').replaceAll(`${head}-`, 'c0000000-') + '\n';
  }, ID_HEAD);
}

export const shot = (page, name, options = {}) =>
  expect.soft(page).toHaveScreenshot(name, { fullPage: true, mask: [page.locator('canvas')], ...options });
