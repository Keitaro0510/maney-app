// ホームの棒人間の動き（D41・D42）。呼吸・シートで選んだ動き・ときどき小ワザ・記録したらコインのお祝い・夜は座って眠る・朝はのび・王冠。
// 何をいつ出すかの決め事は src/mascot-play.ts、骨組みと動きの計算は src/mascot-rig.ts（どちらもテストあり）。ここは、画面の要素を動かすだけ。
// 棒人間を押すと開く、動きを選ぶシートは src/react/mascot-sheet.tsx（D42 の追記）。選んだ動きは playAction で出す。
// 動きを減らす設定（prefers-reduced-motion）のときは、動かさない（止まった姿勢・王冠・Zzz の表示だけ出す。選んだ動きは、決めの姿勢でしばらく止める）
import type { Mood } from './mascot.ts';
import {
  pickTrick, nextIdleDelayMs, isNight, isMorning, hasCrown, sleepyLine, celebrateLine, coinBurst, nightClip, CROWN_SVG,
  type PlayName, type ActionName,
} from './mascot-play.ts';
import {
  basePose, clipPose, keyPose, blendPose, figureOf, linesPath, flipTransform, f, clamp01, EASE, CLIPS, NIGHT_CLIPS,
  type Pose, type Clip,
} from './mascot-rig.ts';
import { elementById, svgById } from './ui.ts';

type Deps = {
  /** 吹き出しのセリフを入れ替える（1文字ずつ出す動きつき。src/screens/home.ts の setMascotLine） */
  setLine(text: string): void;
};

let deps: Deps | null = null;
let baseLine = '';
let baseMood: Mood = 'normal'; // いまの状況の表情（姿勢）
let shownMood: Mood = 'normal'; // 表示している表情（お祝いのあいだだけ、うれしい）
let night = false;
let crown = false;
let lineTimer: ReturnType<typeof setTimeout> | undefined;
let lineHeld = false;
let moodTimer: ReturnType<typeof setTimeout> | undefined;
let moodHold = false; // お祝いの表情を出しているあいだ
let idleTimer: ReturnType<typeof setTimeout> | undefined;
let morningDone = false; // 朝ののびは、アプリを開いてから1回だけ
let pendingAt = 0; // 記録した時刻（お祝いを待っているとき。0なら待っていない）
const PENDING_MS = 120000; // 記録してから、この時間（2分）をすぎたら、お祝いはしない

const reducedQuery = typeof matchMedia === 'function' ? matchMedia('(prefers-reduced-motion: reduce)') : null;
const reduced = (): boolean => !!reducedQuery?.matches;
const button = (): HTMLElement => elementById('home-mascot-btn');
const homeActive = (): boolean => elementById('sec-home').classList.contains('active') && !elementById('home-mascot').hidden;
const svgEl = svgById;

// ---- 描く ----
type Playing = { name: PlayName; def: Clip; start: number };
let playing: Playing | null = null;
let blendFrom: { pose: Pose; start: number } | null = null; // 動きの途中で別の動きに替わったとき、なめらかにつなぐ
let lastPose: Pose = basePose('normal', false, 0);
let raf = 0;
let lastDrawAt = 0;
const BLEND_MS = 170;
const IDLE_FRAME_MS = 40; // 動きのないあいだの描き直しの間隔（25fps。電池を使いすぎない）

/** いまの姿勢（動いていなければ呼吸、動きの最中ならその動き） */
function poseAt(ts: number): Pose {
  const base = basePose(shownMood, night, ts);
  let pose = playing ? clipPose(playing.def, ts - playing.start, base) : base;
  if (blendFrom) {
    const k = clamp01((ts - blendFrom.start) / BLEND_MS);
    if (k >= 1) blendFrom = null; else pose = blendPose(blendFrom.pose, pose, EASE.out(k));
  }
  return pose;
}

/** 姿勢を、画面の要素に反映する */
function draw(pose: Pose): void {
  lastPose = pose;
  const g = figureOf(pose);
  svgEl('mf-lines').setAttribute('d', linesPath(g));
  const head = svgEl('mf-head');
  head.setAttribute('cx', f(g.head.x)); head.setAttribute('cy', f(g.head.y));
  svgEl('mf-body').setAttribute('transform', flipTransform(g));
  svgEl('mf-head-grp').setAttribute('transform', `translate(${f(g.head.x)} ${f(g.head.y)}) rotate(${f(g.headAngle)})`);
  // 影（跳んでいるあいだは小さく薄く）
  const sh = svgEl('mf-shadow');
  const up = Math.min(1, g.lift / 18);
  sh.setAttribute('cx', f(g.pelvis.x)); sh.setAttribute('rx', f(11 - 5 * up)); sh.style.opacity = String(0.14 - 0.08 * up);
}

function drawStatic(): void { clearTimeout(stillTimer); draw(basePose(shownMood, night, 0)); }

// 動きを減らす設定のとき、選んだ動きの「決めの姿勢」を、しばらく止めて見せる（動かさずに、何をしたかだけ伝える）
let stillTimer: ReturnType<typeof setTimeout> | undefined;
const STILL_MS = 1600;
function showStill(def: Clip): void {
  const base = basePose(shownMood, night, 0);
  draw(keyPose(def, base));
  clearTimeout(stillTimer);
  stillTimer = setTimeout(() => draw(basePose(shownMood, night, 0)), STILL_MS);
}

const shouldAnimate = (): boolean => !reduced() && document.visibilityState === 'visible' && homeActive();

function frame(ts: number): void {
  raf = 0;
  if (!shouldAnimate()) return; // 見えていないあいだは止める。見えたら ensureLoop で再開する
  if (playing || ts - lastDrawAt >= IDLE_FRAME_MS) {
    lastDrawAt = ts;
    draw(poseAt(ts));
    if (playing && ts - playing.start >= playing.def.duration) endPlay();
  }
  raf = requestAnimationFrame(frame);
}

/** 描く動きを（まだ動いていなければ）始める。動かせないとき（動きを減らす設定など）は、止まった姿勢を描く */
function ensureLoop(): void {
  if (reduced()) { drawStatic(); return; }
  if (!raf && shouldAnimate()) raf = requestAnimationFrame(frame);
}

function endPlay(): void {
  playing = null;
  button().classList.remove(...[...button().classList].filter(c => c.startsWith('play-')));
}

const clipOf = (name: PlayName): Clip => (night ? NIGHT_CLIPS[nightClip(name)] : name === 'nod' ? CLIPS.tilt : CLIPS[name]);

/** 動きを1つ出す。いまの動きが残っていれば、いまの姿勢から、なめらかにつなぐ。夜は、座ったままの動きに置き換える */
function play(name: PlayName): void {
  if (reduced()) return;
  const ts = performance.now();
  if (playing) blendFrom = { pose: lastPose, start: ts };
  const def = clipOf(name);
  playing = { name, def, start: ts };
  const b = button();
  b.classList.remove(...[...b.classList].filter(c => c.startsWith('play-')));
  b.classList.add(`play-${name}`);
  ensureLoop();
}

// ---- 吹き出し・表情 ----
/** 吹き出しに、ひとこと出す。しばらくしたら、ふだんのセリフに戻す */
function showLine(text: string, ms = 4500): void {
  if (!deps) return;
  deps.setLine(text);
  lineHeld = true;
  clearTimeout(lineTimer);
  lineTimer = setTimeout(() => { lineHeld = false; deps?.setLine(baseLine); }, ms);
}

/** ひとこと（お祝い・眠そうな返事）を出している最中か。そのあいだは、画面を描き直しても、ふだんのセリフで上書きしない */
export const mascotLineHeld = (): boolean => lineHeld;

/** しばらく別の表情（姿勢）にする（お祝いのとき）。しばらくしたら、ふだんに戻す */
function showMood(mood: Mood, ms: number): void {
  shownMood = mood;
  clearTimeout(moodTimer);
  moodHold = true;
  moodTimer = setTimeout(() => { moodHold = false; shownMood = baseMood; ensureLoop(); }, ms);
}

function spawnCoins(n: number): void {
  if (reduced()) return;
  const box = elementById('home-mascot-coins');
  for (const c of coinBurst(n, Math.random)) {
    const el = document.createElement('span');
    el.className = 'mascot-coin';
    el.style.setProperty('--dx', `${c.dx}px`);
    el.style.setProperty('--rise', `${c.rise}px`);
    el.style.setProperty('--spin', `${c.spin}deg`);
    el.style.setProperty('--d', `${c.delay}ms`);
    el.addEventListener('animationend', () => el.remove());
    box.appendChild(el);
  }
}

function celebrate(): void {
  showMood('happy', 2800);
  showLine(celebrateLine(Math.random()));
  play('banzai');
  spawnCoins(6);
}

/** 家計簿に記録を足したとき（新しい記録だけ。直したり消したりは数えない）に呼ぶ。棒人間が見えているときに、お祝いをする（見えていなければ、ホームに戻ったとき） */
export function queueCelebration(): void { pendingAt = Date.now(); }

/** 表情・セリフが決まったあとに呼ぶ（renderMascot）。夜・王冠の飾りと、朝ののび・お祝いの順番待ちを見る */
export function decorateMascot(i: { hour: number; streak: number; mood: Mood; line: string }): void {
  const hour = i.hour; baseMood = i.mood; baseLine = i.line;
  if (!moodHold) shownMood = baseMood;
  const nowNight = isNight(hour);
  if (nowNight !== night) { night = nowNight; if (playing) endPlay(); }
  crown = hasCrown(i.streak);
  elementById('home-mascot').classList.toggle('night', night);
  elementById('home-mascot-zzz').hidden = !night;
  svgEl('home-mascot-crown').toggleAttribute('hidden', !crown);
  ensureLoop();
  if (!homeActive()) return;
  if (pendingAt) {
    const fresh = Date.now() - pendingAt <= PENDING_MS;
    pendingAt = 0;
    if (fresh) { celebrate(); return; }
  }
  if (!morningDone && isMorning(hour)) { morningDone = true; setTimeout(() => play('stretch'), 700); }
}

const canIdle = (): boolean =>
  !reduced() && document.visibilityState === 'visible' && homeActive() && !document.querySelector('.mbg.open, dialog.mascot-sheet[open]');

let lastTrick: string | undefined;
function scheduleIdle(): void {
  clearTimeout(idleTimer);
  idleTimer = setTimeout(() => {
    if (canIdle() && !playing) { const t = pickTrick(Math.random(), night, lastTrick); lastTrick = t; play(t); }
    ensureLoop();
    scheduleIdle();
  }, nextIdleDelayMs(Math.random()));
}

/** シートで選んだ動きを出す。夜は座って眠っているので、起きてのびをして、眠そうなひとことを返す。動きを減らす設定では、決めの姿勢でしばらく止める */
export function playAction(name: ActionName): void {
  if (night) showLine(sleepyLine(Math.random()));
  if (reduced()) showStill(clipOf(name)); else play(name);
  scheduleIdle(); // 選んだ直後に、勝手な小ワザを重ねない
}

/** 夜（座って眠っている）か。シートの説明の文を変える */
export const isMascotNight = (): boolean => night;

/** 起動時に一度だけ登録する。棒人間を押したときに開くシートは、呼ぶ側（src/screens/home.ts）が登録する */
export function initMascotMotion(d: Deps): void {
  deps = d;
  document.addEventListener('visibilitychange', ensureLoop);
  reducedQuery?.addEventListener('change', () => { if (reduced()) { if (playing) endPlay(); drawStatic(); } else ensureLoop(); });
  svgEl('home-mascot-crown').innerHTML = CROWN_SVG;
  drawStatic();
  scheduleIdle();
}
