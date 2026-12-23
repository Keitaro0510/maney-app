// ローカルの Supabase で、MCP のツール（予定・タスク・シフト・毎月のお金の追加・変更・削除）を、OAuth のトークンで実際に呼んで確かめる（Issue #190・D37）。
// 実行: node scripts/check-mcp-tools.mjs   （準備は docs/MCP.md。ローカル専用で、本番には向けない）
// テストユーザー mcp-spike@example.com（docs/MCP.md の手順で作る）の、ローカルの DB だけに書く。終わりに、作ったものを片付ける。
import { createClient } from '@supabase/supabase-js';
import { createHash, randomBytes } from 'node:crypto';
import assert from 'node:assert/strict';

const API = 'http://127.0.0.1:54321';
const KEY = 'sb_publishable_ACJWlzQHlZjBrEguHvfOxg_3BJgxAaH';
// 戻り先が claude.ai のクライアントだけが書き込める（D46）。このスクリプトは戻り先へは移らず、返ってきた URL からコードを読むだけ
const REDIRECT = 'https://claude.ai/api/mcp/auth_callback';
// 読むだけのつなぎ先（Muse など）の戻り先: アプリのコードのページ
const CODE_PAGE = 'https://keitaro0510.github.io/maney-app/oauth-code.html';
const b64url = buf => Buffer.from(buf).toString('base64url');

// ---- OAuth でトークンを取る（scripts/check-mcp-oauth.mjs と同じ流れ。同意画面の代わりに承認） ----
const supa = createClient(API, KEY, { auth: { persistSession: false } });
const { error: loginErr } = await supa.auth.signInWithPassword({ email: 'mcp-spike@example.com', password: 'spike-password-123' });
if (loginErr) throw loginErr;
/** クライアントを登録し、承認して、トークンを取る */
async function tokenFor(clientName, redirect) {
const reg = await (await fetch(`${API}/auth/v1/oauth/clients/register`, {
  method: 'POST', headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify({ client_name: clientName, redirect_uris: [redirect], grant_types: ['authorization_code', 'refresh_token'], response_types: ['code'], token_endpoint_auth_method: 'none' }),
})).json();
const verifier = b64url(randomBytes(32));
const authRes = await fetch(`${API}/auth/v1/oauth/authorize?` + new URLSearchParams({
  response_type: 'code', client_id: reg.client_id, redirect_uri: redirect, scope: 'openid email', state: 's',
  code_challenge: b64url(createHash('sha256').update(verifier).digest()), code_challenge_method: 'S256',
}), { redirect: 'manual' });
const authorizationId = new URL(authRes.headers.get('location')).searchParams.get('authorization_id');
await supa.auth.oauth.getAuthorizationDetails(authorizationId); // 同意画面が最初にやること（これを呼ばないと、承認が「not found」になる）
const { data: approved } = await supa.auth.oauth.approveAuthorization(authorizationId);
const tok = await (await fetch(`${API}/auth/v1/oauth/token`, {
  method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
  body: new URLSearchParams({ grant_type: 'authorization_code', code: new URL(approved.redirect_url).searchParams.get('code'), redirect_uri: redirect, client_id: reg.client_id, code_verifier: verifier }),
})).json();
assert.ok(tok.access_token, 'トークンが取れません');
return tok.access_token;
}
const tok = { access_token: await tokenFor('check-mcp-tools', REDIRECT) };
console.log('OAuth のトークンを取りました\n');

// ---- MCP のツールを呼ぶ ----
let nextId = 1;
async function rpc(method, params, token = tok.access_token) {
  const r = await fetch(`${API}/functions/v1/mcp`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json; charset=utf-8', Accept: 'application/json, text/event-stream', Authorization: `Bearer ${token}` },
    body: Buffer.from(JSON.stringify({ jsonrpc: '2.0', id: nextId++, method, params }), 'utf8'),
  });
  const body = await r.text();
  const line = body.split('\n').find(l => l.startsWith('data:'));
  return { status: r.status, json: line ? JSON.parse(line.slice(5)) : null, raw: body };
}
async function call(name, args = {}) {
  const { json, status, raw } = await rpc('tools/call', { name, arguments: args });
  if (!json) throw new Error(`${name}: 応答が読めません（${status}）${raw.slice(0, 200)}`);
  if (json.error) return { error: true, text: JSON.stringify(json.error) };
  const text = json.result.content.map(c => c.text).join('\n');
  return { error: !!json.result.isError, text };
}
const idOf = text => (text.match(/"id": "([0-9a-f-]{36})"/) || [])[1];
const step = (title, r) => console.log(`■ ${title}\n  ${r.error ? '【エラー】' : ''}${r.text.replace(/\n/g, '\n  ')}\n`);

const created = { plans: [], tasks: [], shifts: [], jobs: [], fixed_costs: [], cards: [], calendars: [] };
try {
  const tools = await rpc('tools/list', {});
  console.log('ツール:', tools.json.result.tools.map(t => t.name).join('、'), '\n');

  // 準備: カードを1枚（アプリと同じ apply_op で）
  const { data: card } = await supa.from('cards').select('id,name').is('deleted_at', null).limit(1);
  let cardName = card?.[0]?.name;
  if (!cardName) {
    const { data, error } = await supa.rpc('apply_op', { op: { id: crypto.randomUUID(), epoch: 1, changes: [{ table: 'cards', action: 'insert', id: crypto.randomUUID(), row: { name: '検証カード', close_day: 15, bill_day: 10, position: 0 } }] } });
    assert.equal(error, null); assert.equal(data.status, 'applied');
    cardName = '検証カード';
    created.card = data.rows[0].id;
  }
  step('list_cards', await call('list_cards'));

  // ---- シフト（読むだけ）。アプリと同じ apply_op で、バイト先とシフトを作ってから、読めるか確かめる ----
  const jobId = crypto.randomUUID(), job2Id = crypto.randomUUID(), shiftId = crypto.randomUUID(), nightId = crypto.randomUUID();
  const jobName = `検証カフェ${Date.now() % 10000}`, job2Name = `検証居酒屋${Date.now() % 10000}`;
  const mk = await supa.rpc('apply_op', { op: { id: crypto.randomUUID(), epoch: 1, changes: [
    { table: 'jobs', action: 'insert', id: jobId, row: { name: jobName, color: 'blue', wage: 1200, position: 0 } },
    { table: 'jobs', action: 'insert', id: job2Id, row: { name: job2Name, color: 'green', wage: 1500, position: 1 } },
    { table: 'shifts', action: 'insert', id: shiftId, row: { date: '2026-12-15', job_id: jobId, start_time: '17:00', end_time: '22:00', wage: 1200, rest_minutes: 30, position: 0 } },
    { table: 'shifts', action: 'insert', id: nightId, row: { date: '2026-12-16', job_id: jobId, start_time: '22:00', end_time: '05:00', wage: 1200, rest_minutes: 0, position: 1 } },
  ] } });
  assert.equal(mk.data?.status, 'applied', JSON.stringify(mk));
  created.jobs.push(jobId, job2Id); created.shifts.push(shiftId, nightId);
  const shifts = await call('list_shifts', { from: '2026-12-15', to: '2026-12-16' });
  step('list_shifts（日をまたぐシフトも・時給は出ない）', shifts);
  assert.match(shifts.text, /実働4.5時間/);
  assert.match(shifts.text, /"overnight": true/);
  assert.doesNotMatch(shifts.text, /1200|wage/);

  // ---- シフトの追加・変更・削除 ----
  const jobs = await call('list_jobs');
  step('list_jobs（時給は出ない）', jobs);
  assert.match(jobs.text, new RegExp(jobName)); assert.doesNotMatch(jobs.text, /1200|1500|wage/);
  const sadd = await call('add_shift', { job: jobName.slice(0, 6), date: '2026-12-18', start_time: '09:00', end_time: '13:00', rest_minutes: 30 });
  step('add_shift（バイト先は名前の一部）', sadd);
  assert.ok(!sadd.error, sadd.text);
  const newShiftId = idOf(sadd.text); created.shifts.push(newShiftId);
  const { data: srow } = await supa.from('shifts').select('*').eq('id', newShiftId).single();
  assert.equal(srow.wage, 1200); assert.equal(srow.rest_minutes, 30); assert.equal(srow.start_time, '09:00:00'); // 時給は、バイト先の時給のコピー
  assert.equal(srow.commute, true); // 交通費が出るか（D51）。省くと出る日
  step('add_shift（同じシフト → 入れずに知らせる）', await call('add_shift', { job: jobName, date: '2026-12-18', start_time: '09:00', end_time: '13:00' }));
  const overnight = await call('add_shift', { job: jobName, date: '2026-12-19', start_time: '22:00', end_time: '05:00' });
  step('add_shift（日をまたぐ → 誤り）', overnight);
  assert.ok(overnight.error); assert.match(overnight.text, /出勤より後/);
  step('add_shift（バイト先がない → 誤り）', await call('add_shift', { job: 'ないバイト先', date: '2026-12-19', start_time: '09:00', end_time: '13:00' }));
  step('add_shift（休憩が長い → 誤り）', await call('add_shift', { job: jobName, date: '2026-12-19', start_time: '09:00', end_time: '10:00', rest_minutes: 60 }));
  step('update_shift（時間と休憩を変える）', await call('update_shift', { id: newShiftId, start_time: '10:00', end_time: '14:00', rest_minutes: 0 }));
  const { data: srow2 } = await supa.from('shifts').select('start_time,end_time,rest_minutes,wage').eq('id', newShiftId).single();
  assert.deepEqual([srow2.start_time, srow2.end_time, srow2.rest_minutes, srow2.wage], ['10:00:00', '14:00:00', 0, 1200]);
  step('update_shift（バイト先を変える → 時給も変わる）', await call('update_shift', { id: newShiftId, job: job2Name }));
  const { data: srow3 } = await supa.from('shifts').select('job_id,wage').eq('id', newShiftId).single();
  assert.deepEqual([srow3.job_id, srow3.wage], [job2Id, 1500]);
  step('update_shift（日付を変える）', await call('update_shift', { id: newShiftId, date: '2026-12-21' }));
  const noCommute = await call('update_shift', { id: newShiftId, commute: false });
  step('update_shift（交通費の出ない日にする → 確認の文に「交通費なし」）', noCommute);
  assert.match(noCommute.text, /交通費なし/);
  const { data: srow4 } = await supa.from('shifts').select('commute,start_time').eq('id', newShiftId).single();
  assert.deepEqual([srow4.commute, srow4.start_time], [false, '10:00:00']);
  step('update_shift（ほかを変えても、交通費の出ない日のまま）', await call('update_shift', { id: newShiftId, rest_minutes: 15 }));
  assert.equal((await supa.from('shifts').select('commute').eq('id', newShiftId).single()).data.commute, false);
  step('update_shift（終わりを開始より前に → 誤り）', await call('update_shift', { id: newShiftId, end_time: '09:00' }));
  step('delete_shift', await call('delete_shift', { id: newShiftId }));
  created.shifts = created.shifts.filter(x => x !== newShiftId);
  step('delete_shift（もう無い）', await call('delete_shift', { id: newShiftId }));

  // ---- 予定 ----
  const title = `検証の飲み会 ${Date.now() % 100000}`;
  const add = await call('add_plan', { title, start_date: '2026-12-20', start_time: '19:00', end_time: '21:00', budget: 4000, payment: 'card', card: cardName.slice(0, 2) });
  step('add_plan（カード払い・名前の一部）', add);
  assert.ok(!add.error, add.text);
  const planId = idOf(add.text); created.plans.push(planId);

  const dup = await call('add_plan', { title, start_date: '2026-12-20' });
  step('add_plan（同じ予定 → 入れずに知らせる）', dup);
  assert.match(dup.text, /すでにあるので、入れませんでした/);

  step('add_plan（カード名が違う → 誤り）', await call('add_plan', { title: '誤り', start_date: '2026-12-21', payment: 'card', card: 'ないカード' }));
  step('add_plan（実在しない日付 → 誤り）', await call('add_plan', { title: '誤り', start_date: '2026-02-30' }));

  const moved = await call('update_plan', { id: planId, start_date: '2026-12-22' });
  step('update_plan（日付を変える）', moved);
  assert.match(moved.text, /2026-12-22/);
  step('update_plan（現金にする・時間を消す）', await call('update_plan', { id: planId, payment: 'cash', start_time: null }));
  step('update_plan（済みにする）', await call('update_plan', { id: planId, done: true }));
  const listed = await call('list_plans', { from: '2026-12-01', to: '2026-12-31', query: '検証の飲み会' });
  step('list_plans', listed);
  assert.match(listed.text, /"done": true/);
  assert.match(listed.text, /"start_date": "2026-12-22"/);

  // ---- タスク ----
  const ttitle = `検証のレポート ${Date.now() % 100000}`;
  const tadd = await call('add_task', { title: ttitle, due_date: '2026-12-25', tags: ['検証'] });
  step('add_task', tadd);
  const taskId = idOf(tadd.text); created.tasks.push(taskId);
  step('add_task（同じタスク）', await call('add_task', { title: ttitle, due_date: '2026-12-25' }));
  step('update_task（期限を変える）', await call('update_task', { id: taskId, due_date: '2026-12-28' }));
  step('update_task（期限を消す）', await call('update_task', { id: taskId, due_date: null }));
  step('start_task（着手中にする）', await call('start_task', { id: taskId }));
  step('start_task（もう一度 → すでに着手中）', await call('start_task', { id: taskId }));
  step('list_tasks（着手中だけ）', await call('list_tasks', { status: 'doing', query: '検証のレポート' }));
  step('complete_task（済み）', await call('complete_task', { id: taskId }));
  step('start_task（済みのタスク → 変えない）', await call('start_task', { id: taskId }));
  step('complete_task（もう一度 → すでに済み）', await call('complete_task', { id: taskId }));
  step('list_tasks（済みも）', await call('list_tasks', { include_done: true, query: '検証のレポート' }));
  step('complete_task（未完了に戻す）', await call('complete_task', { id: taskId, done: false }));

  // ---- 予定にひもづく準備のタスク（D44） ----
  const prep = await call('add_task', { title: `検証の準備 ${Date.now() % 100000}`, plan_id: planId });
  step('add_task（予定にひもづける）', prep);
  const prepId = idOf(prep.text); created.tasks.push(prepId);
  assert.match(prep.text, /の準備/);
  const { data: prepRow } = await supa.from('tasks').select('plan_id').eq('id', prepId).single();
  assert.equal(prepRow.plan_id, planId);
  step('list_tasks（予定の準備のタスク）', await call('list_tasks', { plan_id: planId }));

  // ---- アプリから見える形か（直接 DB を読む。アプリは同じ行を読む） ----
  const { data: planRow } = await supa.from('plans').select('*').eq('id', planId).single();
  assert.equal(planRow.start_date, '2026-12-22'); assert.equal(planRow.done, true); assert.equal(planRow.card_id, null); assert.equal(planRow.start_time, null);
  assert.equal(planRow.color, 'pink');
  const { data: taskRow } = await supa.from('tasks').select('*').eq('id', taskId).single();
  assert.equal(taskRow.due_date, null); assert.equal(taskRow.completed_at, null); assert.deepEqual(taskRow.tags, ['検証']);
  console.log('■ DB の行は、アプリが読む形（色 pink・位置・タグ・時刻）になっている\n');

  // ---- 別の端末（アプリ）が先に変えた → 競合 ----
  // MCP が読んだあとに、アプリが変えた場面を作る: update_plan の中で base を使うので、先に別の更新を入れて、古い updated_at を狙うのは難しい。
  // ここでは、アプリ側（apply_op）で先に変えたあとの update_plan が、最新の行を読んで成功することを確かめる。
  const { data: r } = await supa.rpc('apply_op', { op: { id: crypto.randomUUID(), epoch: 1, changes: [{ table: 'plans', action: 'update', id: planId, base: planRow.updated_at, row: { memo: 'アプリで書いたメモ' } }] } });
  assert.equal(r.status, 'applied');
  const after = await call('update_plan', { id: planId, budget: 5000 });
  step('update_plan（アプリが先に変えたあと）', after);
  assert.ok(!after.error, after.text);
  const { data: planRow2 } = await supa.from('plans').select('memo,budget').eq('id', planId).single();
  assert.equal(planRow2.memo, 'アプリで書いたメモ'); assert.equal(planRow2.budget, 5000); // 互いの変更が消えていない

  // ---- 削除 ----
  const ask = await call('delete_plan', { id: planId });
  step('delete_plan（準備のタスクがある → 消さずに聞く）', ask);
  assert.match(ask.text, /準備のタスクが 1 件/);
  step('delete_plan（タスクは残す）', await call('delete_plan', { id: planId, prep_tasks: 'keep' }));
  const { data: keptPrep } = await supa.from('tasks').select('plan_id').eq('id', prepId).single();
  assert.equal(keptPrep.plan_id, null); // 予定を消しても、タスクは残り、ひもづけだけ外れる
  created.plans = [];
  step('delete_plan（もう無い）', await call('delete_plan', { id: planId }));
  step('delete_task', await call('delete_task', { id: taskId }));
  created.tasks = created.tasks.filter(id => id !== taskId); // 準備のタスクは、終わりの片付けで消す
  const { data: gone } = await supa.from('plans').select('id').eq('id', planId);
  assert.equal(gone.length, 0);
  // 履歴に残っている（戻せる）
  const { data: hist } = await supa.rpc('apply_op', { op: { id: crypto.randomUUID(), epoch: 1, changes: [{ table: 'plans', action: 'delete', id: planId, base: '2000-01-01T00:00:00Z' }] } });
  assert.equal(hist.status, 'applied'); // すでに消えた行を消すのは成功

  // ---- 毎月のお金（固定費。D48）。依頼の受け入れのシナリオ: Claude を Pro から Max 5x に変えた（2026-12 から、毎月6日に 16,500 円） ----
  // ほかのデータが混ざらないよう、月末締め・27日引き落としの検証用のカードを作る
  const fcCardId = crypto.randomUUID(), fcCardName = `検証楽天${Date.now() % 10000}`;
  const mkCard = await supa.rpc('apply_op', { op: { id: crypto.randomUUID(), epoch: 1, changes: [{ table: 'cards', action: 'insert', id: fcCardId, row: { name: fcCardName, close_day: 31, bill_day: 27, position: 9 } }] } });
  assert.equal(mkCard.data?.status, 'applied', JSON.stringify(mkCard)); created.cards.push(fcCardId);
  const fcName = `検証Claude${Date.now() % 10000}`;
  const fcAdd = await call('add_fixed_cost', { name: fcName, kind: 'expense', amount: 3306, day: 18, card: fcCardName });
  step('add_fixed_cost（カード払い）', fcAdd);
  assert.ok(!fcAdd.error, fcAdd.text);
  created.fixed_costs.push(idOf(fcAdd.text));
  const fcDup = await call('add_fixed_cost', { name: fcName, kind: 'expense', amount: 3306, day: 18, card: fcCardName });
  step('add_fixed_cost（同じ名前で期間が重なる → 入れずに知らせる）', fcDup);
  assert.match(fcDup.text, /入れませんでした/);
  for (const [title, args, pattern] of [
    ['カードがない', { name: '誤り', kind: 'expense', amount: 1, day: 1, card: 'ないカード' }, /見つかりません/],
    ['払い方がない', { name: '誤り', kind: 'expense', amount: 1, day: 1 }, /payment/],
    ['いつまでが前', { name: '誤り', kind: 'expense', amount: 1, day: 1, payment: 'bank', from_month: '2026-12', until_month: '2026-11' }, /より前/],
    ['収入にカード', { name: '誤り', kind: 'income', amount: 1, day: 1, card: fcCardName }, /収入/],
  ]) {
    const r = await call('add_fixed_cost', args);
    step(`add_fixed_cost（${title} → 誤り）`, r);
    assert.ok(r.error); assert.match(r.text, pattern);
  }
  const billsOf = async () => JSON.parse((await call('list_card_bills')).text.replace(/^[^\n]*\n/, '')).find(c => c.card === fcCardName);
  const billsBefore = await billsOf();
  // 1. list_fixed_costs で id を取る
  const fcList = await call('list_fixed_costs');
  step('list_fixed_costs（id つき）', fcList);
  const listedFc = JSON.parse(fcList.text.replace(/^[^\n]*\n/, '')).find(x => x.name === fcName);
  assert.deepEqual([listedFc.amount, listedFc.day, listedFc.card, listedFc.from_month, listedFc.until_month], [3306, 18, fcCardName, null, null]);
  // 2. switch_fixed_cost
  const sw = await call('switch_fixed_cost', { id: listedFc.id, from_month: '2026-12', name: `${fcName} Max`, amount: 16500, day: 6 });
  step('switch_fixed_cost（2026-12 から Max・16,500円・6日）', sw);
  assert.ok(!sw.error, sw.text);
  const swOut = JSON.parse(sw.text.slice(sw.text.indexOf('{')));
  created.fixed_costs.push(swOut.created.id);
  // 3. 確かめ: 元は 2026-11 まで。新しいほうは 2026-12 から、16,500 円・6日・同じカード
  const { data: oldRow } = await supa.from('fixed_costs').select('*').eq('id', listedFc.id).single();
  const { data: newRow } = await supa.from('fixed_costs').select('*').eq('id', swOut.created.id).single();
  assert.deepEqual([oldRow.end_month, oldRow.amount, oldRow.day], ['2026-11-01', 3306, 18]);
  assert.deepEqual([newRow.name, newRow.start_month, newRow.end_month, newRow.amount, newRow.day, newRow.card_id], [`${fcName} Max`, '2026-12-01', null, 16500, 6, fcCardId]);
  assert.deepEqual([swOut.ended.until_month, swOut.created.from_month, swOut.created.card], ['2026-11', '2026-12', fcCardName]);
  const billsAfter = await billsOf();
  console.log(`■ list_card_bills（${fcCardName}）\n  前: ${billsBefore.next_bill.bill_date} ¥${billsBefore.next_bill.amount}・${billsBefore.following_bill.bill_date} ¥${billsBefore.following_bill.amount}\n  後: ${billsAfter.next_bill.bill_date} ¥${billsAfter.next_bill.amount}・${billsAfter.following_bill.bill_date} ¥${billsAfter.following_bill.amount}\n`);
  assert.deepEqual([billsAfter.next_bill.bill_date, billsAfter.next_bill.amount], ['2026-12-27', billsBefore.next_bill.amount], '2026-12-27 の分（11月の利用）は変わらない');
  assert.equal(billsAfter.next_bill.amount, 3306);
  assert.equal(billsAfter.following_bill.bill_date, '2027-01-27');
  assert.equal(billsAfter.following_bill.amount - billsBefore.following_bill.amount, 16500 - 3306, '2027-01-27 の分（12月の利用）は 13,194 円増える');
  const sched = JSON.parse((await call('list_money_schedule', { from: '2027-02-01', to: '2027-03-31' })).text.replace(/^[^\n]*\n/, ''));
  const febBills = sched.money_moves.filter(m => m.name === fcCardName).map(m => [m.date, m.amount]);
  step('list_money_schedule（2027-02〜03 の引き落とし）', { error: false, text: JSON.stringify(febBills) });
  assert.deepEqual(febBills, [['2027-02-27', -16500], ['2027-03-27', -16500]], '2027-02-27 以降にも 16,500 円');
  // 終わったものは、省くと出さない。include_ended で出す
  assert.ok(!(await call('list_fixed_costs')).text.includes(listedFc.id), '終わったものが出ている');
  assert.ok((await call('list_fixed_costs', { include_ended: true })).text.includes(listedFc.id));
  // switch の誤り: 始まりの月と同じか前 → update_fixed_cost を案内
  const swBad = await call('switch_fixed_cost', { id: swOut.created.id, from_month: '2026-12', amount: 1 });
  step('switch_fixed_cost（始まりの月と同じ → 誤り）', swBad);
  assert.ok(swBad.error); assert.match(swBad.text, /update_fixed_cost/);
  // update_fixed_cost: 期間をつける・null で消す
  step('update_fixed_cost（いつまでをつける）', await call('update_fixed_cost', { id: swOut.created.id, until_month: '2027-11' }));
  const up = await call('update_fixed_cost', { id: swOut.created.id, until_month: null, amount: 16000 });
  step('update_fixed_cost（いつまでを null で消し、金額を直す）', up);
  const { data: upRow } = await supa.from('fixed_costs').select('end_month,amount').eq('id', swOut.created.id).single();
  assert.deepEqual([upRow.end_month, upRow.amount], [null, 16000]);
  // 2つの変更は1回の保存: 片方が DB の決まりに合わないと、もう片方も入らない（apply_op は1つの取引）
  const { data: baseRow } = await supa.from('fixed_costs').select('updated_at').eq('id', swOut.created.id).single();
  const { data: half, error: halfErr } = await supa.rpc('apply_op', { op: { id: crypto.randomUUID(), epoch: 1, changes: [
    { table: 'fixed_costs', action: 'update', id: swOut.created.id, base: baseRow.updated_at, row: { end_month: '2027-01-01' } },
    { table: 'fixed_costs', action: 'insert', id: crypto.randomUUID(), row: { name: '誤り', amount: 1, day: 99, kind: 'expense', payment_method: 'bank', position: 99 } },
  ] } });
  const { data: still } = await supa.from('fixed_costs').select('end_month').eq('id', swOut.created.id).single();
  assert.equal(still.end_month, null, '片方だけ保存された');
  console.log(`■ 2つの変更の片方が誤り → どちらも保存されない（apply_op: ${halfErr ? halfErr.message : half?.status}）
`);
  // delete_fixed_cost
  step('delete_fixed_cost', await call('delete_fixed_cost', { id: swOut.created.id }));
  created.fixed_costs = created.fixed_costs.filter(x => x !== swOut.created.id);
  const delAgain = await call('delete_fixed_cost', { id: swOut.created.id });
  step('delete_fixed_cost（もう無い）', delAgain);
  assert.match(delAgain.text, /見つかりません/);
  // ---- 読むだけのつなぎ先（Muse など。D46）: 書き込みのツールが出ず、トークンで直接書いても DB が止める ----
  const roToken = await tokenFor('check-mcp-tools (読むだけ)', CODE_PAGE);
  const roTools = (await rpc('tools/list', {}, roToken)).json.result.tools.map(x => x.name);
  console.log('読むだけのつなぎ先のツール:', roTools.join('、'));
  assert.ok(roTools.includes('list_plans') && roTools.includes('list_tasks'));
  for (const w of ['add_plan', 'update_plan', 'delete_plan', 'add_task', 'update_task', 'start_task', 'complete_task', 'delete_task', 'add_shift', 'update_shift', 'delete_shift', 'add_fixed_cost', 'update_fixed_cost', 'switch_fixed_cost', 'delete_fixed_cost']) assert.ok(!roTools.includes(w), `${w} が出ている`);
  const ro = createClient(API, KEY, { auth: { persistSession: false }, global: { headers: { Authorization: `Bearer ${roToken}` } } });
  const { data: kind } = await ro.rpc('request_client_kind');
  assert.equal(kind, 'other');
  const { error: direct } = await ro.from('tasks').insert({ title: '読むだけのつなぎ先から直接' });
  assert.ok(direct, '直接の書き込みが通ってしまった');
  const { data: viaOp, error: opErr } = await ro.rpc('apply_op', { op: { id: crypto.randomUUID(), epoch: 1, changes: [{ table: 'tasks', action: 'insert', id: crypto.randomUUID(), row: { title: '読むだけのつなぎ先から apply_op' } }] } });
  assert.ok(opErr || viaOp?.status !== 'applied', 'apply_op の書き込みが通ってしまった');
  const { error: readErr } = await ro.from('plans').select('id').limit(1);
  assert.equal(readErr, null);
  console.log('読むだけのつなぎ先: 書き込みのツールがなく、直接も apply_op も止まり、読めることを確かめました');
  // 家計簿・お金・ジムを読むツール（D46）。Claude にも Muse にも出る
  const claudeTools = (await rpc('tools/list', {})).json.result.tools.map(x => x.name);
  for (const r of ['get_money_summary', 'list_money_schedule', 'list_card_bills', 'list_salaries', 'list_ledger', 'list_fixed_costs', 'list_gym_workouts']) {
    assert.ok(roTools.includes(r), `${r} が読むだけのつなぎ先に出ていない`);
    assert.ok(claudeTools.includes(r), `${r} が Claude に出ていない`);
  }
  assert.ok(claudeTools.includes('get_day_schedule') && roTools.includes('get_day_schedule'));
  const roCall = async (name, args = {}) => {
    const { json } = await rpc('tools/call', { name, arguments: args }, roToken);
    assert.ok(json && !json.error && !json.result.isError, `${name}: ${JSON.stringify(json).slice(0, 300)}`);
    return json.result.content.map(c => c.text).join('\n');
  };
  for (const [name, args] of [['get_money_summary'], ['list_money_schedule', {}], ['list_card_bills', {}], ['list_salaries', {}], ['list_ledger', {}], ['list_fixed_costs'], ['list_gym_workouts', {}], ['get_day_schedule', {}]]) {
    const out = await roCall(name, args ?? {});
    console.log(`■ ${name}（読むだけのつなぎ先）\n  ${out.split('\n').slice(0, 6).join('\n  ')}\n`);
  }
  console.log('読むだけのつなぎ先: 家計簿・お金・ジム・1日の予定のツールが動くことを確かめました');
  // ---- 会社のカレンダー（D55）: 見せる範囲で絞った予定が混ざり、空きと重なりに答える ----
  for (const t of ['get_free_time', 'check_overlap']) assert.ok(roTools.includes(t) && claudeTools.includes(t), `${t} が出ていない`);
  const calDay = '2027-04-06', linkedName = `検証A${Date.now() % 10000}`, busyName = `検証B${Date.now() % 10000}`;
  const { data: cals, error: calErr } = await supa.from('calendars').insert([
    { name: linkedName, color: 'blue', store_level: 'title', ai_level: 'title', job_id: jobId },
    { name: busyName, color: 'green', store_level: 'title', ai_level: 'busy' },
  ]).select('id, name');
  assert.equal(calErr, null, JSON.stringify(calErr));
  created.calendars.push(...cals.map(c => c.id));
  const calId = name => cals.find(c => c.name === name).id;
  const before55 = await call('get_day_schedule', { from: calDay });
  for (const [name, events] of [
    [linkedName, [{ date: calDay, start_time: '11:00', end_time: '12:00', title: '定例' }, { date: calDay, title: '全社の日' }]],
    [busyName, [{ date: calDay, start_time: '14:00', end_time: '15:00', title: 'AIに見せない名前' }]],
  ]) {
    const { data, error } = await supa.rpc('replace_calendar_events', { p_calendar_id: calId(name), p_from: calDay, p_to: calDay, p_events: events });
    assert.equal(error, null, JSON.stringify(error)); assert.equal(data.inserted, events.length);
  }
  const workShift = crypto.randomUUID();
  const ws = await supa.rpc('apply_op', { op: { id: crypto.randomUUID(), epoch: 1, changes: [{ table: 'shifts', action: 'insert', id: workShift, row: { date: calDay, job_id: jobId, start_time: '10:00', end_time: '19:00', wage: 1200, rest_minutes: 0, position: 9 } }] } });
  assert.equal(ws.data?.status, 'applied', JSON.stringify(ws)); created.shifts.push(workShift);
  const jsonOf = t => JSON.parse(t.slice(t.search(/[[{]/)));
  assert.deepEqual(jsonOf(before55.text), [{ date: calDay, weekday: '火', all_day: [], busy: [], free: [{ from: '07:00', to: '23:00' }] }]);
  for (const [who, run] of [['Claude', async (n, a) => (await call(n, a)).text], ['読むだけのつなぎ先', roCall]]) {
    const day = await run('get_day_schedule', { from: calDay });
    assert.doesNotMatch(day, /AIに見せない名前/, `${who}: 見せない名前が出た`);
    assert.deepEqual(jsonOf(day)[0].busy.map(b => b.what), [`バイト（${jobName}）`, `予定「定例（${linkedName}）」`, `予定「予定あり（${busyName}）」`]);
    assert.deepEqual(jsonOf(day)[0].all_day, [{ title: `全社の日（${linkedName}）` }]);
    const free = jsonOf(await run('get_free_time', { date: calDay }));
    assert.deepEqual(free.free, [{ from: '07:00', to: '10:00' }, { from: '19:00', to: '23:00' }]);
    assert.deepEqual(free.work_free.map(f => `${f.from}-${f.to}`), ['10:00-11:00', '12:00-14:00', '15:00-19:00']);
    const hit = await run('check_overlap', { date: calDay, start_time: '11:30', end_time: '12:00' });
    assert.equal(jsonOf(hit).overlap, true); assert.equal(jsonOf(hit).overlaps.length, 2);
    assert.equal(jsonOf(await run('check_overlap', { date: calDay, start_time: '19:00' })).overlap, false);
  }
  // まだ入っていない日（D55 の2つ目）: 入れた日には印がなく、次の日には、入れたことのあるカレンダーの名前が出る
  const nextDay = '2027-04-07', mine = names => (names ?? []).filter(n => n === linkedName || n === busyName).sort();
  for (const [who, run] of [['Claude', async (n, a) => (await call(n, a)).text], ['読むだけのつなぎ先', roCall]]) {
    for (const [tool, args] of [['get_free_time', {}], ['check_overlap', { start_time: '11:30' }]]) {
      assert.deepEqual(mine(jsonOf(await run(tool, { date: calDay, ...args })).not_imported), [], `${who} ${tool}: 入れた日に印が付いた`);
      const out = await run(tool, { date: nextDay, ...args });
      assert.deepEqual(mine(jsonOf(out).not_imported), [linkedName, busyName].sort(), `${who} ${tool}: 入れていない日に印がない`);
      assert.match(out.split('\n')[0], /の予定は、この日はまだ入っていません。/);
    }
    assert.doesNotMatch(await run('get_day_schedule', { from: nextDay }), /not_imported|まだ入っていません/, `${who}: get_day_schedule の形が変わった`);
  }
  step('get_free_time（まだ入っていない日）', await call('get_free_time', { date: nextDay }));
  const early = await call('add_plan', { title: '検証の早い予定', start_date: nextDay, start_time: '11:30' });
  created.plans.push(idOf(early.text));
  step('add_plan（まだ入っていない日）', early);
  assert.match(early.text, /の予定は、この日はまだ入っていません）/);
  assert.doesNotMatch((await call('update_plan', { id: idOf(early.text), start_time: null })).text, /まだ入っていません/, '終日にしたのに知らせた');
  step('get_free_time', await call('get_free_time', { date: calDay }));
  step('check_overlap', await call('check_overlap', { date: calDay, start_time: '11:30', end_time: '12:00' }));
  assert.ok((await call('check_overlap', { date: calDay, start_time: '12:00', end_time: '11:00' })).error, '終わりが前でも答えた');
  assert.ok((await call('get_free_time', { date: '2027-02-30' })).error, 'ない日付に答えた');
  const hitPlan = await call('add_plan', { title: '検証の歯医者', start_date: calDay, start_time: '11:30', end_time: '12:00' });
  step('add_plan（重なる → 入れて、重なりを知らせる）', hitPlan);
  created.plans.push(idOf(hitPlan.text));
  assert.match(hitPlan.text, /予定を追加しました.*重なり: バイト/s); assert.match(hitPlan.text, /"overlaps"/);
  const movedPlan = await call('update_plan', { id: idOf(hitPlan.text), start_time: '20:00', end_time: '21:00' });
  step('update_plan（重ならない時間へ）', movedPlan);
  assert.doesNotMatch(movedPlan.text, /重なり/);
  assert.match((await call('update_plan', { id: idOf(hitPlan.text), start_time: '14:30', end_time: '15:30' })).text, /重なり: バイト/);
  assert.doesNotMatch((await call('update_plan', { id: idOf(hitPlan.text), memo: 'メモだけ' })).text, /重なり/, '時刻を変えていないのに調べた');
  // トークンで直接読んでも、表は空
  const cl = createClient(API, KEY, { auth: { persistSession: false }, global: { headers: { Authorization: `Bearer ${tok.access_token}` } } });
  for (const c of [ro, cl]) for (const t of ['calendars', 'calendar_events']) assert.deepEqual((await c.from(t).select('*')).data, [], `${t} を直接読めた`);
  assert.doesNotMatch((await call('list_plans', { from: calDay, to: calDay })).text, /定例|全社の日/);
  console.log('会社のカレンダー: 見せる範囲で絞った予定だけが出て、空きと重なりに答え、表は直接読めないことを確かめました');
  // 提案（D46）: 読むだけのつなぎ先にも Claude にも出る（Claude には 2026-12-10 に足した）。出した提案は承認待ちになり、データはまだ変わらない
  for (const p of ['propose_plan', 'propose_task', 'propose_card_bill', 'propose_salary', 'list_proposals']) {
    assert.ok(roTools.includes(p), `${p} が読むだけのつなぎ先に出ていない`);
    assert.ok(claudeTools.includes(p), `${p} が Claude に出ていない`);
  }
  const before = (await supa.from('plans').select('id')).data.length;
  const proposed = await roCall('propose_plan', { title: '提案の確認', start_date: '2027-03-15', start_time: '19:00', note: '確認' });
  console.log(`■ propose_plan\n  ${proposed.split('\n')[0]}\n`);
  assert.equal((await supa.from('plans').select('id')).data.length, before, '提案だけで予定が増えた');
  const pid = (proposed.match(/"id": "([0-9a-f-]{36})"/) || [])[1];
  assert.ok(pid, '提案の id が返らない');
  const pendingList = await roCall('list_proposals', { status: 'pending' });
  assert.match(pendingList, /承認待ち/);
  // アプリ（このスクリプトのふつうのログイン）で却下して片付ける
  const { data: decided, error: decideErr } = await supa.rpc('decide_proposal', { p_id: pid, p_approve: false });
  assert.equal(decideErr, null); assert.equal(decided.status, 'rejected');
  console.log('提案: Muse の形のつなぎ先から提案でき、データは変わらず、アプリで却下できることを確かめました');
  // Claude からの提案: 承認待ちになり、出どころは Claude。アプリで却下して片付ける
  const claudeProposed = await call('propose_task', { title: 'Claude の提案の確認', note: '確認' });
  assert.ok(!claudeProposed.error, claudeProposed.text);
  const cpid = idOf(claudeProposed.text);
  assert.ok(cpid, 'Claude の提案の id が返らない');
  const { data: cp } = await supa.from('proposals').select('source, status').eq('id', cpid).single();
  assert.equal(`${cp.source}:${cp.status}`, 'claude:pending');
  const { data: cdecided } = await supa.rpc('decide_proposal', { p_id: cpid, p_approve: false });
  assert.equal(cdecided.status, 'rejected');
  console.log('提案: Claude からも提案でき、出どころは claude、アプリで却下できることを確かめました');

  // ---- 週1回のふりかえり（D49 の段階2）: だれでも数字を読める。文を入れられるのは Claude だけ ----
  // 入れた文の行は、テストユーザーのローカルの DB に残る（アプリも Claude も消せない表。次に動かすと上書きされる）
  const got = await call('get_weekly_review');
  assert.ok(!got.error, got.text);
  const week = JSON.parse(got.text.slice(got.text.indexOf('{'))).week_start;
  console.log(`■ get_weekly_review\n  ${got.text.split('\n')[0]}（週 ${week}）\n`);
  assert.match(got.text, /"sections"/);
  const saved = await call('save_weekly_review', { week_start: week, body: '検証の文です。\n\n2段落目です。' });
  assert.ok(!saved.error, saved.text);
  step('save_weekly_review', saved);
  assert.match((await call('get_weekly_review', { week_start: week })).text, /"claude_text": "検証の文です。/);
  const notMonday = await call('save_weekly_review', { week_start: '2026-12-08', body: '火曜' });
  assert.ok(notMonday.error, '月曜でない週を受け付けた');
  assert.ok(claudeTools.includes('save_weekly_review') && claudeTools.includes('get_weekly_review'), 'Claude にふりかえりのツールが出ていない');
  assert.ok(roTools.includes('get_weekly_review') && !roTools.includes('save_weekly_review'), 'Muse の形のつなぎ先に、ふりかえりを入れるツールが出ている');
  assert.match(await roCall('get_weekly_review', { week_start: week }), /ふりかえりの数字です/);
  const { error: roWrite } = await createClient(API, KEY, { auth: { persistSession: false }, global: { headers: { Authorization: `Bearer ${roToken}` } } })
    .from('weekly_reviews').upsert({ week_start: week, body: 'Muse が直接' }, { onConflict: 'user_id,week_start' });
  assert.ok(roWrite, 'Muse の形のトークンで、ふりかえりの文を直接書けてしまった');
  const { error: appWrite } = await supa.from('weekly_reviews').upsert({ week_start: week, body: 'アプリが直接' }, { onConflict: 'user_id,week_start' });
  assert.ok(appWrite, 'アプリのログインで、ふりかえりの文を書けてしまった');
  console.log('ふりかえり: Claude は数字を読んで文を入れられ、Muse の形のつなぎ先とアプリは読むだけなことを確かめました');

  // ---- 明細の照合（D52）: 手で入れた記録と合う行は「明細で置き換え」、ない行は「記録の追加」。同じ行は二度と提案しない ----
  const op = changes => supa.rpc('apply_op', { op: { id: crypto.randomUUID(), epoch: 1, changes } });
  const catName = `検証の外食 ${Date.now() % 100000}`;
  const catId = crypto.randomUUID();
  assert.equal((await op([{ table: 'categories', action: 'insert', id: catId, row: { kind: 'expense', name: catName, position: 99 } }])).data.status, 'applied');
  created.categories = [catId];
  const { data: cardRow } = await supa.from('cards').select('id').eq('name', cardName).single();
  const manualId = crypto.randomUUID();
  assert.equal((await op([{ table: 'ledger_entries', action: 'insert', id: manualId, row: {
    date: '2027-01-05', kind: 'expense', amount: 1500, name: '検証の昼ごはん', memo: '手で入れた', category_id: catId, payment_method: 'card', card_id: cardRow.id, position: 999 } }])).data.status, 'applied');
  created.ledger = [manualId];
  assert.match((await call('list_categories')).text, new RegExp(catName));
  const tag = `検証 ${Date.now() % 100000}`;
  const lines = [
    { source: 'check/検証カード', date: '2027-01-05', amount: 1530, direction: 'expense', description: `スキヤ ${tag}`, name: 'すき家', category: catName, card: cardName },
    { source: 'check/検証カード', date: '2027-01-06', amount: 700, direction: 'expense', description: `UBER ${tag}`, name: 'Uber Eats', category: catName, card: cardName },
  ];
  const dry = await call('reconcile_statement', { lines, dry_run: true });
  step('reconcile_statement（dry_run）', dry);
  assert.ok(!dry.error, dry.text);
  assert.match(dry.text, /記録の追加 1・明細で置き換え 1/);
  assert.equal((await supa.from('proposals').select('id').eq('status', 'pending').contains('payload', { statement_text: `スキヤ ${tag}` })).data.length, 0, 'dry_run で提案された');
  const real = await call('reconcile_statement', { lines, note: '検証の明細' });
  step('reconcile_statement', real);
  assert.match(real.text, /2 件を提案しました/);
  const again = await call('reconcile_statement', { lines });
  assert.match(again.text, /0 件を提案しました.*照合済みか提案済み 2/s, '同じ行をもう一度提案した');
  const { data: lp } = await supa.from('proposals').select('id, kind, payload').eq('status', 'pending').in('kind', ['ledger_entry', 'ledger_replace']);
  const rep = lp.find(p => p.payload.statement_text === `スキヤ ${tag}`), addP = lp.find(p => p.payload.statement_text === `UBER ${tag}`);
  assert.equal(rep.kind, 'ledger_replace'); assert.equal(rep.payload.entry_id, manualId);
  assert.equal(addP.kind, 'ledger_entry');
  // アプリで承認する（置き換え・追加）
  assert.equal((await supa.rpc('decide_proposal', { p_id: rep.id, p_approve: true, p_mode: 'replace' })).data.status, 'applied');
  assert.equal((await supa.rpc('decide_proposal', { p_id: addP.id, p_approve: true })).data.status, 'applied');
  const { data: replaced } = await supa.from('ledger_entries').select('name, amount, memo, statement_ref, updated_via').eq('id', manualId).single();
  assert.deepEqual([replaced.name, replaced.amount, replaced.memo, replaced.updated_via], ['すき家', 1530, '手で入れた', 'claude_proposal']);
  assert.ok(replaced.statement_ref.includes(`スキヤ ${tag}`));
  const { data: addedRows } = await supa.from('ledger_entries').select('id, name, created_via').like('statement_ref', `%UBER ${tag}`);
  assert.deepEqual(addedRows.map(r => `${r.name}:${r.created_via}`), ['Uber Eats:claude_proposal']);
  created.ledger.push(addedRows[0].id);
  assert.ok(roTools.includes('reconcile_statement') && claudeTools.includes('reconcile_statement') && claudeTools.includes('list_categories'));
  console.log('明細の照合: 置き換え・追加を提案し、同じ行は二度と提案せず、アプリで承認すると記録が明細のものになることを確かめました');
  console.log('すべて確かめました');
} finally {
  // 片付け（途中で止まったときも）
  for (const id of created.plans) await supa.from('plans').delete().eq('id', id);
  for (const id of created.calendars) await supa.from('calendars').delete().eq('id', id);
  for (const id of created.tasks) await supa.from('tasks').delete().eq('id', id);
  for (const id of created.shifts) await supa.from('shifts').delete().eq('id', id);
  for (const id of created.jobs) await supa.from('jobs').delete().eq('id', id);
  for (const id of created.fixed_costs) await supa.from('fixed_costs').delete().eq('id', id);
  for (const id of created.cards) await supa.from('cards').delete().eq('id', id);
  for (const id of created.ledger ?? []) await supa.from('ledger_entries').delete().eq('id', id);
  for (const id of created.categories ?? []) await supa.from('categories').delete().eq('id', id);
  if (created.card) await supa.from('cards').delete().eq('id', created.card);
}
