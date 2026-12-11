// 丘をぶらぶらする棒人間の動きの計算（src/mascot-wander.ts）。D51。実行: node --test "tests/*.test.mjs"
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  WANDER_MODES, SPEED, pickMode, pickTarget, nextSpeed, approach, turn, faceScale, gaitPose, strideOf, skatePose, pedalLegs,
  balloonAlt, groundAt, hillPoints, curve, isVehicle,
} from '../src/mascot-wander.ts'; // Node が型を消して読む（D17）
import { STAND, figureOf, FLOOR } from '../src/mascot-rig.ts';

test('動き方は7つ（歩く・走る・スケボー・自転車・原付・車・気球）。どれも選ばれうる。同じ乗り物は2回続けない', () => {
  assert.deepEqual([...WANDER_MODES], ['walk', 'run', 'skate', 'bike', 'scooter', 'car', 'balloon']);
  const seen = new Set();
  for (let i = 0; i < 1000; i++) seen.add(pickMode(i / 1000));
  assert.deepEqual([...seen].sort(), [...WANDER_MODES].sort());
  for (let i = 0; i < 1000; i++) {
    const m = pickMode(i / 1000, 'car');
    assert.notEqual(m, 'car');
  }
  assert.equal(pickMode(0.0, 'walk'), 'walk'); // 歩くは続いてよい
  assert.ok(isVehicle('balloon') && !isVehicle('skate') && !isVehicle('run'));
});

test('行き先は丘の中で、乗り物なら遠くへ行く', () => {
  let r = 0;
  const rand = () => { r = (r * 9301 + 49297) % 233280; return r / 233280; };
  for (const mode of WANDER_MODES) {
    for (let i = 0; i < 50; i++) {
      const x = 18 + rand() * 300, tx = pickTarget(x, 358, mode, rand);
      assert.ok(tx >= 18 && tx <= 328, `${mode} ${tx}`);
    }
  }
  const far = pickTarget(40, 358, 'car', () => 0.95);
  assert.ok(far - 40 >= 358 * 0.4 - 1);
});

test('速さ: 加速は上限まで、目的地に着くときはぴたりと 0 になる（行き過ぎない）', () => {
  for (const mode of WANDER_MODES) {
    let x = 0, v = 0, t = 0, over = false, maxV = 0;
    const target = 200, dt = 1 / 60;
    while (t < 60 && Math.abs(target - x) > 0.01) {
      v = nextSpeed(v, target - x, mode, dt);
      maxV = Math.max(maxV, v);
      x += Math.min(target - x, v * dt);
      if (x > target + 1e-9) over = true;
      t += dt;
    }
    assert.equal(over, false, mode);
    assert.ok(Math.abs(target - x) <= 0.01, `${mode} は着かなかった（${x}）`);
    assert.ok(maxV <= SPEED[mode] + 1e-9, mode);
    assert.ok(maxV >= SPEED[mode] * 0.5, `${mode} は速さが出ていない`);
  }
  // 1フレームで速さが急に変わらない
  const v1 = nextSpeed(0, 100, 'car', 1 / 60);
  assert.ok(v1 > 0 && v1 < 2);
});

test('向きを変えるとき: 0.1秒ほどかけて回る。絵が消えないように、細くなりすぎない', () => {
  let f = 1;
  const steps = [];
  for (let i = 0; i < 20; i++) { f = turn(f, -1, 1 / 60); steps.push(f); }
  assert.equal(f, -1);
  assert.ok(steps[0] > 0.5, '1フレームで裏返らない');
  assert.ok(Math.abs(faceScale(0)) >= 0.06);
  assert.equal(faceScale(1), 1);
  assert.ok(Math.abs(approach(0, 10, 8, 1 / 60) - 10 * (1 - Math.exp(-8 / 60))) < 1e-9);
});

test('歩く・走る: 振れ幅 0 なら立つ姿勢。足は床に着き、振れ幅が大きいほど1歩が長い', () => {
  const g0 = gaitPose(1.2, 0, 'walk');
  for (const k of ['hL', 'hR', 'kL', 'kR', 'aL', 'aR', 'eL', 'eR', 'lean', 'lift']) assert.ok(Math.abs(g0[k] - STAND[k]) < 1e-9, k);
  for (let i = 0; i < 32; i++) {
    const ph = i / 32 * Math.PI * 2;
    for (const kind of ['walk', 'run']) {
      const g = figureOf(gaitPose(ph, 1, kind));
      const low = Math.max(g.footL.y, g.footR.y, g.kneeL.y, g.kneeR.y);
      assert.ok(low <= FLOOR + 1e-6 && low >= FLOOR - 2.3, `${kind} ${ph} ${low}`);
    }
  }
  assert.ok(strideOf('run', 1) > strideOf('walk', 1));
  assert.ok(strideOf('walk', 0.3) < strideOf('walk', 1));
  // 前へ振っている脚（左は位相 0 のとき前へ動く）は、ひざを曲げる。後ろへ蹴る脚は伸ばす
  const p = gaitPose(0, 1, 'walk');
  assert.ok(p.kL > p.kR);
});

test('スケボー: 板の上に立ち、蹴るときは後ろの足が動く。自転車のペダルの脚は、骨の長さを保つ', () => {
  const still = skatePose(0, 0), kick = skatePose(1, Math.PI / 2);
  assert.equal(still.lift, 3);
  assert.notEqual(still.hR, kick.hR);
  for (let i = 0; i < 12; i++) {
    const d = pedalLegs(i / 12 * Math.PI * 2);
    const nums = d.match(/-?\d+(\.\d+)?/g).map(Number);
    // M 腰 L ひざ L 足: 太もも 11・すね 12.4
    const [hx, hy, kx, ky, fx, fy] = nums;
    assert.ok(Math.abs(Math.hypot(kx - hx, ky - hy) - 11) < 0.15);
    assert.ok(Math.abs(Math.hypot(fx - kx, fy - ky) - 12.4) < 0.15);
  }
});

test('気球: 出発と到着の近くでは低く、あいだは高い（上限 62px）', () => {
  assert.equal(balloonAlt(0, 200), 0);
  assert.equal(balloonAlt(200, 0), 0);
  assert.equal(balloonAlt(150, 150), 62);
  assert.ok(balloonAlt(20, 200) < balloonAlt(40, 200));
});

test('丘: 残高の幅が大きくても、高さは 46px までにおさまる。いちばん低い日に旗を立てる', () => {
  const series = Array.from({ length: 90 }, (_, i) => 500000 - i * 20000 + (i > 60 ? (i - 60) * 30000 : 0));
  const { pts, low, lowIndex } = hillPoints(series, 390, 43, 104);
  const ys = pts.slice(2).map(p => p[1]);
  assert.ok(Math.max(...ys) - Math.min(...ys) <= 46.5);
  assert.equal(lowIndex, series.indexOf(Math.min(...series)));
  assert.ok(low[0] > 43 && low[0] < 390);
  assert.match(curve(pts), /^C/);
  // 地面の表: 間を補う
  const lut = [100, 104, 108];
  assert.equal(groundAt(lut, 2, 0).y, 102);
  assert.equal(groundAt(null, 2, 99).y, 99);
});
