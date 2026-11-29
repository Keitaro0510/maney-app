// 棒人間の動きの決め事（src/mascot-play.ts）。D41・D42。実行: node --test "tests/*.test.mjs"
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  TRICKS, NIGHT_TRICKS, ACTIONS, pickTrick, nightClip, nextIdleDelayMs, isNight, isMorning, hasCrown, CROWN_STREAK, CROWN_SVG,
  sleepyLine, celebrateLine, coinBurst,
} from '../src/mascot-play.ts'; // Node が型を消して読む（D17）
import { CLIPS, NIGHT_CLIPS } from '../src/mascot-rig.ts';

test('pickTrick: 乱数の範囲に応じて昼の小ワザを選ぶ（端でも範囲を出ない）。どれも、動きの定義がある', () => {
  assert.equal(pickTrick(0), TRICKS[0]);
  assert.equal(pickTrick(0.999999), TRICKS[TRICKS.length - 1]);
  assert.equal(pickTrick(1), TRICKS[TRICKS.length - 1]); // 1 が来ても落ちない
  for (const t of TRICKS) assert.ok(t in CLIPS, t);
});

test('pickTrick: 直前と同じ小ワザは続けて選ばない。夜は座ったままの小ワザだけ', () => {
  for (let i = 0; i < 100; i++) assert.notEqual(pickTrick(i / 100, false, 'dance'), 'dance');
  for (const last of TRICKS) for (const r of [0, 0.3, 0.7, 1]) assert.notEqual(pickTrick(r, false, last), last);
  for (let i = 0; i <= 10; i++) assert.ok(NIGHT_TRICKS.includes(pickTrick(i / 10, true)));
});

test('nightClip: 夜は座ったままの動きに置き換える（お祝い → 座って万歳、くるくる → 座って回る、シートで選んだ動き → 起きてのび）。どれも定義がある', () => {
  assert.equal(nightClip('banzai'), 'cheer');
  assert.equal(nightClip('spin'), 'spin');
  assert.equal(nightClip('nod'), 'nod');
  for (const name of [...TRICKS, 'banzai', 'spin', 'scratch', 'nod']) assert.ok(nightClip(name) in NIGHT_CLIPS, name);
  assert.equal(nightClip('wave'), 'wake');
});

test('nextIdleDelayMs: 7〜16秒', () => {
  assert.equal(nextIdleDelayMs(0), 7000);
  assert.equal(nextIdleDelayMs(1), 16000);
  assert.ok(nextIdleDelayMs(0.5) > 7000 && nextIdleDelayMs(0.5) < 16000);
});

test('isNight・isMorning: 夜は21〜4時台、朝は5〜9時台', () => {
  for (const h of [21, 22, 23, 0, 3, 4]) assert.equal(isNight(h), true, `${h}時`);
  for (const h of [5, 12, 20]) assert.equal(isNight(h), false, `${h}時`);
  for (const h of [5, 7, 9]) assert.equal(isMorning(h), true, `${h}時`);
  for (const h of [4, 10, 15, 23]) assert.equal(isMorning(h), false, `${h}時`);
});

test('hasCrown: 記録の連続が7日以上で王冠', () => {
  assert.equal(CROWN_STREAK, 7);
  assert.equal(hasCrown(6), false);
  assert.equal(hasCrown(7), true);
  assert.equal(hasCrown(100), true);
});

test('ACTIONS: シートの動きは、どれも昼の動きの定義があり、夜の置き換え先もある。名前も文字も重ならない', () => {
  assert.ok(ACTIONS.length >= 7);
  for (const a of ACTIONS) {
    assert.ok(a.name in CLIPS, a.name);
    assert.ok(nightClip(a.name) in NIGHT_CLIPS, a.name);
    assert.ok(a.label.length > 0 && a.label.length <= 5, a.label); // ボタンに収まる長さ
  }
  assert.equal(new Set(ACTIONS.map(a => a.name)).size, ACTIONS.length);
  assert.equal(new Set(ACTIONS.map(a => a.label)).size, ACTIONS.length);
  // イシュー #217 で挙げた動きは、全部ある
  for (const name of ['wave', 'hop', 'dance', 'exercise', 'clap', 'banzai', 'stretch']) assert.ok(ACTIONS.some(a => a.name === name), name);
});

test('sleepyLine: 夜のひとこと。乱数の端でも落ちない', () => {
  assert.match(sleepyLine(0), /ふあぁ/);
  assert.ok(sleepyLine(1).length > 0);
});

test('CROWN_SVG: 王冠の絵は SVG の断片', () => {
  assert.match(CROWN_SVG, /^<g /);
});

test('セリフは短く、お金で責めない（円・足りない・使いすぎ などを含まない）', () => {
  const lines = [];
  for (let i = 0; i < 20; i++) lines.push(sleepyLine(i / 20), celebrateLine(i / 20));
  for (const l of lines) {
    assert.ok(l.length <= 20, l);
    assert.ok(!/円|¥|足りな|使いすぎ|ダメ|だめ|無駄/.test(l), l);
  }
});

test('celebrateLine: 範囲の端でも落ちない', () => {
  assert.ok(celebrateLine(0).length > 0);
  assert.ok(celebrateLine(1).length > 0);
});

test('coinBurst: 個数どおり。向き・高さは範囲内、1つずつ遅れて出る', () => {
  let seed = 0;
  const rand = () => { seed = (seed * 9301 + 49297) % 233280; return seed / 233280; };
  const coins = coinBurst(6, rand);
  assert.equal(coins.length, 6);
  coins.forEach((c, i) => {
    assert.ok(c.dx >= -45 && c.dx <= 45, `dx ${c.dx}`);
    assert.ok(c.rise >= 40 && c.rise <= 72, `rise ${c.rise}`);
    assert.ok(c.spin >= -360 && c.spin <= 360, `spin ${c.spin}`);
    assert.equal(c.delay, i * 70);
  });
  assert.deepEqual(coinBurst(0, rand), []);
});
