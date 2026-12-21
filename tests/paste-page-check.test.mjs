// 会社の PC のページに、アプリの中身が混ざっていないかの検査（scripts/check-paste-page.mjs。D55 の2つ目）
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { checkPastePage } from '../scripts/check-paste-page.mjs';

const CSP = `<meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'self'; connect-src https://db.example.test; base-uri 'none'">`;
const PAGE = `<head>${CSP}<script type="module" crossorigin src="./assets/paste-1.js"></script></head>`;
async function site(t, { html = PAGE, shared = 'export const a=1;' } = {}) {
  const dir = await mkdtemp(join(tmpdir(), 'maney-paste-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  await mkdir(join(dir, 'assets'));
  await writeFile(join(dir, 'paste.html'), html);
  await writeFile(join(dir, 'assets/paste-1.js'), 'import{a}from"./view-2.js";call("paste_calendar_events",a);');
  await writeFile(join(dir, 'assets/view-2.js'), `export*from'./shared-3.js';`);
  await writeFile(join(dir, 'assets/shared-3.js'), shared);
  await writeFile(join(dir, 'assets/index-4.js'), 'localStorage.setItem("アプリだけが読む","1")');
  return dir;
}

test('混ざっていなければ通り、たどったファイルを返す（アプリだけが読むファイルは見ない）', async t => {
  assert.deepEqual(checkPastePage(await site(t)).map(f => f.replaceAll('\\', '/')).sort(), ['assets/paste-1.js', 'assets/shared-3.js', 'assets/view-2.js']);
});
test('遠くで import したファイルに、ログインや端末への保存があれば止める', async t => {
  for (const word of ['localStorage', 'sessionStorage', 'serviceWorker', 'signInWithOAuth']) {
    const dir = await site(t, { shared: `x.${word}` });
    assert.throws(() => checkPastePage(dir), new RegExp(word), word);
  }
});
test('CSP がない・ほかのスクリプトを読むページは止める', async t => {
  const noCsp = await site(t, { html: PAGE.replace(CSP, '') }), cdn = await site(t, { html: PAGE + '<script src="https://cdn.jsdelivr.net/x.js"></script>' });
  assert.throws(() => checkPastePage(noCsp), /CSP/);
  assert.throws(() => checkPastePage(cdn), /自分のモジュール1つだけ/);
});
