// 見た目を作るときに、ローカルの Supabase と架空のデータ（tests/screens/seed.sql）で画面を開いて写真を撮る（D51）。
// 画面比較（npm run test:screens）と同じ「今」（2026-11-12 10:00）・同じデータで開く。本番のデータには触らない。
//
// 使い方（ローカルの Supabase を立ててから。docs/db/LOCAL.md）:
//   1. 開発用のサーバーを立てる:  node scripts/local-supabase.mjs npx vite --port 8781
//   2. 写真を撮る:              node scripts/local-supabase.mjs node scripts/shots.mjs --port 8781 --email shots-a@example.test --out shots
//      --tabs home,cal（撮るタブ。省くと全部）・--dark（暗い表示も撮る）・--motion（動きを止めない）
//   同じ PC で何人かが同時に使うときは、--port と --email を人ごとに変える（ユーザーは毎回作り直すので、同じだと消し合う）
//
// ほかのスクリプトから使うとき: import { openApp, seedUser } from './shots.mjs'
//   await seedUser(email)                       // テスト用のユーザーを作り直し、架空のデータを入れる
//   const page = await openApp(browser, { port, email, scheme: 'light', motion: false })  // ログインして、読み終えるまで待つ
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { readFileSync, mkdirSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { chromium } from 'playwright';

export const PASSWORD = 'screens-local-password';
export const NOW = new Date('2026-11-12T10:00:00+09:00');
const HOLIDAYS = { items: [{ start: { date: '2026-11-03' }, summary: '文化の日' }, { start: { date: '2026-11-23' }, summary: '勤労感謝の日' }] };

/** テスト用のユーザーを作り直し、架空のデータを入れる（tests/screens/global-setup.mjs と同じやり方） */
export async function seedUser(email) {
  const url = process.env.MANEY_LOCAL_API_URL, service = process.env.MANEY_LOCAL_SERVICE_ROLE_KEY;
  if (!url || !service) throw new Error('node scripts/local-supabase.mjs から動かす（ローカルの Supabase の接続先が要る）');
  const admin = { apikey: service, Authorization: `Bearer ${service}`, 'Content-Type': 'application/json' };
  const list = await fetch(`${url}/auth/v1/admin/users?page=1&per_page=1000`, { headers: admin }).then(r => r.json());
  for (const u of list.users || []) if (u.email === email) await fetch(`${url}/auth/v1/admin/users/${u.id}`, { method: 'DELETE', headers: admin });
  const created = await fetch(`${url}/auth/v1/admin/users`, { method: 'POST', headers: admin, body: JSON.stringify({ email, password: PASSWORD, email_confirm: true }) }).then(r => r.json());
  if (!created.id) throw new Error('ユーザーを作れませんでした: ' + JSON.stringify(created));
  // seed.sql の id はすべて c0000000- で始まる。ユーザーごとに頭を変えて、何人分入れても id がぶつからないようにする
  const head = createHash('sha256').update(email).digest('hex').slice(0, 8);
  const sql = readFileSync(new URL('../tests/screens/seed.sql', import.meta.url), 'utf8').replaceAll("'c0000000-", `'${head}-`);
  const r = spawnSync('docker', ['exec', '-i', 'supabase_db_maney-app', 'psql', '-U', 'postgres', '-q', '-v', `uid=${created.id}`], { input: sql, encoding: 'utf8' });
  if (r.status !== 0) throw new Error('データを入れられませんでした:\n' + (r.stderr || r.stdout));
}

/** アプリを開いてログインし、読み終えるまで待つ。週1回のふりかえりと「今日のタスク」は、出さないようにしておく（weekly: true で出す） */
export async function openApp(browser, { port, email, scheme = 'light', motion = false, weekly = false, startup = false, now = NOW, width = 390, height = 844 }) {
  const ctx = await browser.newContext({ viewport: { width, height }, deviceScaleFactor: 2, colorScheme: scheme, locale: 'ja-JP', timezoneId: 'Asia/Tokyo', serviceWorkers: 'block', hasTouch: true, reducedMotion: motion ? 'no-preference' : 'reduce' });
  const page = await ctx.newPage();
  page.on('pageerror', e => console.error('pageerror:', e.message));
  page.on('console', m => { if (m.type() === 'error') console.error('console:', m.text()); });
  await page.addInitScript(({ weekly, startup }) => {
    const get = Storage.prototype.getItem;
    Storage.prototype.getItem = function (key) {
      const k = String(key);
      if (!weekly && k.endsWith(':weeklyReviewSeen')) return '9999-12-31';
      if (!startup && k.endsWith(':tasksHideDay')) return '2026-11-12';
      return get.call(this, key);
    };
  }, { weekly, startup });
  await page.clock.setFixedTime(now);
  await page.route('https://www.googleapis.com/**', route => route.fulfill({ json: HOLIDAYS }));
  await page.goto(`http://127.0.0.1:${port}/`);
  const form = page.locator('[data-maney-local-login]');
  await form.locator('input[name=email]').fill(email);
  await form.locator('input[name=password]').fill(PASSWORD);
  await form.locator('button[value=signin]').click();
  await page.waitForFunction(() => {
    const login = document.getElementById('login-screen');
    return !!login && getComputedStyle(login).display === 'none';
  });
  await page.waitForLoadState('networkidle');
  await page.waitForTimeout(400);
  return page;
}

/** タブを開いて、ページ全体（スクロールの中も）を撮る */
export async function shootTab(page, tab, path) {
  if (tab === 'set') await page.locator('#settings-btn').click();
  else await page.locator(`#nav-${tab}`).click();
  await page.waitForTimeout(700);
  const sel = tab === 'set' ? '#sec-set .scroll' : `#sec-${tab} .scroll`;
  const h = await page.evaluate(s => { const el = document.querySelector(s); return el ? el.scrollHeight : 844; }, sel);
  const vp = page.viewportSize();
  await page.setViewportSize({ width: vp.width, height: Math.min(Math.max(844, h), 4000) });
  await page.waitForTimeout(300);
  await page.screenshot({ path });
  await page.setViewportSize(vp);
}

// コマンドとして動かしたとき
if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  const arg = (k, d) => { const i = process.argv.indexOf('--' + k); return i > 0 ? process.argv[i + 1] : d; };
  const has = k => process.argv.includes('--' + k);
  const port = Number(arg('port', '8765')), email = arg('email', 'shots@example.test'), out = arg('out', 'shots');
  const tabs = arg('tabs', 'home,cal,ledger,shift,task,set').split(',');
  mkdirSync(out, { recursive: true });
  await seedUser(email);
  const browser = await chromium.launch();
  for (const scheme of has('dark') ? ['light', 'dark'] : ['light']) {
    const page = await openApp(browser, { port, email, scheme, motion: has('motion') });
    for (const t of tabs) { await shootTab(page, t, `${out}/${t}-${scheme}.png`); console.log(`${out}/${t}-${scheme}.png`); }
    await page.context().close();
  }
  await browser.close();
}
