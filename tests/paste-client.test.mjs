// 会社の PC のページから DB の関数を呼ぶ所（src/paste-client.ts。D55 の2つ目）を、偽の fetch で確かめる
import { test } from 'node:test';
import assert from 'node:assert/strict';

// 接続先は、ふだんはビルドのときに入る（src/env.ts）
Object.assign(globalThis, { __MANEY_TARGET__: 'local', __MANEY_SUPA_URL__: 'https://db.example.test', __MANEY_SUPA_KEY__: 'sb_publishable_test' });
const { formatCode, openCode, sendEvents } = await import('../src/paste-client.ts');

const answer = (status, body) => async () => new Response(typeof body === 'string' ? body : JSON.stringify(body), { status });
const dead = async () => { throw new TypeError('Failed to fetch'); };
const EVENTS = [{ date: '2026-12-21', start_time: '10:00', end_time: '11:00', title: null }];
const send = f => sendEvents('7KQ4M2XP', '2026-12-21', '2026-12-22', EVENTS, f);

test('番号: 4文字ずつに分け、小文字・空白・全角・まぎらわしい字を直し、8文字で止める', () => {
  assert.equal(formatCode('7kq4 m2xpz'), '7KQ4-M2XP');
  assert.equal(formatCode('oIl-7'), '0117');
  assert.equal(formatCode('７ＫＱ４'), '7KQ4');
  assert.equal(formatCode('7KQ4M'), '7KQ4-M');
  assert.equal(formatCode('7KQ4-'), '7KQ4');
  assert.equal(formatCode('u!?予定'), '');
});

test('呼び方: ログインの印も cookie も付けず、決まった見出しだけで送る', async () => {
  const calls = [];
  const f = async (url, init) => { calls.push([url, init]); return new Response(JSON.stringify(calls.length === 1 ? { calendar: '仕事B', store_level: 'busy', seconds_left: 500 } : { deleted: 3, inserted: 1 })); };
  assert.deepEqual(await openCode('7KQ4-M2XP', f), { calendar: '仕事B', level: 'busy' });
  assert.deepEqual(await sendEvents('7KQ4-M2XP', '2026-12-21', '2026-12-22', EVENTS, f), { deleted: 3, inserted: 1 });
  assert.deepEqual(calls.map(c => c[0]), ['https://db.example.test/rest/v1/rpc/open_paste_code', 'https://db.example.test/rest/v1/rpc/paste_calendar_events']);
  for (const [, init] of calls) {
    assert.equal(init.method, 'POST');
    assert.equal(init.credentials, 'omit');
    assert.equal(init.referrerPolicy, 'no-referrer');
    assert.equal(init.cache, 'no-store');
    assert.deepEqual(init.headers, { apikey: 'sb_publishable_test', 'Content-Type': 'application/json' });
  }
  assert.deepEqual(JSON.parse(calls[0][1].body), { p_code: '7KQ4M2XP' });
  assert.deepEqual(JSON.parse(calls[1][1].body), { p_code: '7KQ4M2XP', p_from: '2026-12-21', p_to: '2026-12-22', p_events: EVENTS });
});

test('番号が違う・切れた・使った（MP001）', async () => {
  const f = answer(400, { code: 'MP001', message: '番号が違うか、時間が切れています' });
  assert.deepEqual(await openCode('7KQ4M2XP', f), { error: 'code' });
  assert.deepEqual(await send(f), { error: 'code' });
});

test('番号を確かめるとき: つながらない・サーバーの誤り・会社のしくみが返した別のページは、どれも「つながらない」', async () => {
  for (const f of [dead, answer(503, 'x'), answer(200, '<html>止めました</html>'), answer(403, '<html>止めました</html>'), answer(200, { hello: 1 })]) {
    assert.deepEqual(await openCode('7KQ4M2XP', f), { error: 'offline' });
  }
  assert.deepEqual(await openCode('7KQ4M2XP', answer(400, { code: '22023' })), { error: 'refused' });
});

test('送ったあと: 答えが返らないときは「分からない」。はっきり断られたときだけ「入らなかった」', async () => {
  for (const f of [dead, answer(500, 'x'), answer(504, 'x'), answer(408, 'x'), answer(200, '<html>')]) assert.deepEqual(await send(f), { error: 'unknown' });
  for (const f of [answer(400, { code: '22023' }), answer(403, '<html>'), answer(413, 'x')]) assert.deepEqual(await send(f), { error: 'refused' });
});
