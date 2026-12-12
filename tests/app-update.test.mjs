// 新しい版が来たら読み込み直す（src/app-update.ts）。実行: node --test "tests/*.test.mjs"
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { updateAction, isInputOpen, watchAppUpdates, QUIET_RELOAD_MS } from '../src/app-update.ts';

test('updateAction: 見えていなければ待つ。入力の途中か、しばらく使っていたら知らせる。それ以外は読み込み直す', () => {
  assert.equal(updateAction({ visible: false, inputOpen: false, msSinceShown: 0 }), 'wait');
  assert.equal(updateAction({ visible: true, inputOpen: false, msSinceShown: 1000 }), 'reload');
  assert.equal(updateAction({ visible: true, inputOpen: true, msSinceShown: 1000 }), 'notify');
  assert.equal(updateAction({ visible: true, inputOpen: false, msSinceShown: QUIET_RELOAD_MS }), 'reload', 'ちょうどまでは黙って');
  assert.equal(updateAction({ visible: true, inputOpen: false, msSinceShown: QUIET_RELOAD_MS + 1 }), 'notify');
});

/** 画面の代わり（シートの有無・フォーカス・見えているか） */
function fakeDoc({ sheet = false, active = null } = {}) {
  const doc = new EventTarget();
  doc.visibilityState = 'visible';
  doc.sheet = sheet;
  doc.activeElement = active;
  doc.querySelector = () => (doc.sheet ? {} : null);
  doc.show = v => { doc.visibilityState = v ? 'visible' : 'hidden'; doc.dispatchEvent(new Event('visibilitychange')); };
  return doc;
}

test('isInputOpen: シートが開いているか、欄に書いているとき', () => {
  assert.equal(isInputOpen(fakeDoc()), false);
  assert.equal(isInputOpen(fakeDoc({ sheet: true })), true);
  assert.equal(isInputOpen(fakeDoc({ active: { tagName: 'INPUT' } })), true);
  assert.equal(isInputOpen(fakeDoc({ active: { tagName: 'TEXTAREA' } })), true);
  assert.equal(isInputOpen(fakeDoc({ active: { tagName: 'DIV', isContentEditable: true } })), true);
  assert.equal(isInputOpen(fakeDoc({ active: { tagName: 'BUTTON' } })), false, 'ボタンを押したあとは入力の途中ではない');
});

/** Service Worker・登録の代わりと、見張りを始めたもの */
function setup({ controller = {}, doc = fakeDoc() } = {}) {
  const container = new EventTarget();
  container.controller = controller;
  let t = 0, reloads = 0, notices = 0, updates = 0, lastReload;
  const registration = { update: async () => { updates++; } };
  watchAppUpdates(registration, {
    container, doc, now: () => t,
    reload: () => { reloads++; },
    notify: reload => { notices++; lastReload = reload; },
  });
  return {
    doc,
    swap: () => container.dispatchEvent(new Event('controllerchange')),
    wait: ms => { t += ms; },
    get reloads() { return reloads; }, get notices() { return notices; }, get updates() { return updates; },
    press: () => lastReload(),
  };
}

test('開いた直後に新しい版に切り替わったら、黙って読み込み直す（1回だけ）', () => {
  const s = setup();
  s.wait(3000);
  s.swap();
  assert.equal(s.reloads, 1);
  assert.equal(s.notices, 0);
  s.swap();
  assert.equal(s.reloads, 1, '二度は読み込み直さない');
});

test('はじめての登録（まだ Service Worker がなかった）では読み込み直さない', () => {
  const s = setup({ controller: null });
  s.swap();
  assert.equal(s.reloads, 0);
  s.swap();
  assert.equal(s.reloads, 1, 'その次の版からは読み込み直す');
});

test('入力の途中なら知らせる。押したら読み込み直す', () => {
  const s = setup({ doc: fakeDoc({ sheet: true }) });
  s.swap();
  assert.equal(s.reloads, 0);
  assert.equal(s.notices, 1);
  s.press();
  assert.equal(s.reloads, 1);
});

test('知らせを押さなければ、次に戻ってきたとき（入力の途中でなければ）読み込み直す', () => {
  const s = setup({ doc: fakeDoc({ sheet: true }) });
  s.swap();
  assert.equal(s.notices, 1);
  s.doc.show(false);
  s.doc.sheet = false;
  s.wait(60_000);
  s.doc.show(true);
  assert.equal(s.reloads, 1);
});

test('しばらく使っている途中なら、黙って読み込み直さずに知らせる', () => {
  const s = setup();
  s.wait(QUIET_RELOAD_MS + 5000);
  s.swap();
  assert.equal(s.reloads, 0);
  assert.equal(s.notices, 1);
});

test('見えていない間に切り替わったら、戻ってきたときに読み込み直す。戻るたびに新しい版を確かめる', () => {
  const s = setup();
  s.doc.show(false);
  s.swap();
  assert.equal(s.reloads, 0);
  s.doc.show(true);
  assert.equal(s.reloads, 1);
  assert.equal(s.updates, 1, '戻ってきたときに registration.update');
});

test('新しい版がなければ、戻ってきても読み込み直さない（確かめるだけ）', () => {
  const s = setup();
  s.doc.show(false);
  s.doc.show(true);
  assert.equal(s.reloads, 0);
  assert.equal(s.updates, 1);
});
