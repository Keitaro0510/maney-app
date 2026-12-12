// ホームの景色（D51「景色」）: 丘と、丘をぶらぶらする棒人間。動きの計算は ../mascot-wander.ts と ../mascot-rig.ts（どちらもテストあり）。
// - 手前の丘の形は、これから90日の口座の残高。いちばん低い日に旗を立てる
// - 棒人間は、歩く・走る・スケボー・自転車・原付・車・気球で、丘の上をゆっくり行き来する。止まって休み、ときどき小ワザをする
// - 押すと止まってしゃべる（ふきだし）。週1回のふりかえり・Claude の提案があるときは、それを知らせ、「見る」でシートを開く
// - 夜（21時〜5時）は座って眠る（Zzz）。記録が7日続くと王冠。家計簿に記録を足すと、コインを跳ねさせて万歳
// - 動きを減らす設定では、動かさない（立ったまま。ふきだしは出したまま）。ホームが見えていないあいだは止める
// 毎フレームの動きは React で描き直さず、要素の属性を直接書き換える（なめらかに、電池を使いすぎないように）
import { memo, useEffect, useLayoutEffect, useRef } from 'react';
import type { Mood } from '../mascot.ts';
import { basePose, clipPose, blendPose, figureOf, linesPath, f, clamp01, EASE, CLIPS, NIGHT_CLIPS, type Pose, type Clip } from '../mascot-rig.ts';
import { isNight, hasCrown, CROWN_SVG, coinBurst, celebrateLine, sleepyLine, pickTrick } from '../mascot-play.ts';
import {
  SPEED, pickMode, pickTarget, nextSpeed, approach, turn, faceScale, gaitPose, strideOf, skatePose, pedalLegs, wheelDeg,
  balloonAlt, groundAt, hillPoints, curve, isVehicle, tilts, type WanderMode,
} from '../mascot-wander.ts';
import { takeCelebration } from '../mascot-motion.ts';
import { navStore } from '../navigation.ts';

/** 丘の高さ（px）・今日の地面の高さ・今日の位置 */
const LAND_H = 150, FY = 104, LX = 43;

/** 棒人間が知らせること。fresh なら自分から言う（key が変わったときに1回）。そうでなければ、押したときだけ言う */
export type Announce = { key: string; fresh: boolean; text: string; onSee: (opener: HTMLElement | null) => void };
export type LandProps = {
  /** これから90日の口座の残高（1日ずつ） */
  series: number[];
  /** いちばん低い日（旗の字。「1/10」） */
  lowLabel: string;
  /** ふだんのひとこと（src/mascot.ts の mascotView）と、押したときに順に出すひとこと */
  line: string; lines: string[];
  mood: Mood; hour: number; streak: number;
  /** 週1回のふりかえり・Claude の提案の知らせ（あれば） */
  announce: Announce | null;
};

type Mode = 'stand' | WanderMode;
const reducedQuery = typeof matchMedia === 'function' ? matchMedia('(prefers-reduced-motion: reduce)') : null;
const reduced = (): boolean => !!reducedQuery?.matches;
const homeVisible = (): boolean =>
  document.visibilityState === 'visible' && navStore.get().tab === 'home' && !!document.getElementById('sec-home')?.classList.contains('active');

/** 乗り物の絵（見本の RIG から。1 は画面の 0.72px） */
const VEHICLES = `
<g class="m m-skate"><path class="board" d="M15 62.6H49Q51 62.6 51.6 60.8M15 62.6Q13 62.6 12.4 60.8"/><circle class="wheel" cx="20" cy="65" r="1.9"/><circle class="wheel" cx="44" cy="65" r="1.9"/></g>
<g class="m m-bike"><ellipse class="sh" cx="32" cy="66.8" rx="23" ry="2.2"/><circle class="bk" cx="14" cy="58" r="8"/><circle class="bk" cx="50" cy="58" r="8"/><path class="bk thin" data-sp="b0" d="M14 51.5V64.5M7.5 58H20.5"/><path class="bk thin" data-sp="b1" d="M50 51.5V64.5M43.5 58H56.5"/><path class="bk" d="M14 58H30L25.5 43.5ZM25.5 43.5H44.5L30 58M44.5 43.5L50 58M44.5 43.5L43 38L47.5 37"/><path class="l" d="M22.5 42.2H29"/><path class="l" data-pedal d=""/><path class="l" d="M26.5 41L35 26.6L40.5 32L45.5 37.4"/><circle class="l" cx="38.6" cy="19.6" r="6.2"/></g>
<g class="m m-scooter"><g transform="matrix(-1 0 0 1 64 0)"><ellipse class="sh" cx="32" cy="66.8" rx="24" ry="2.2"/><path class="moto" d="M19 58.5H37L41 50.5H52.5C55.5 50.5 57 52.5 56 55L54.5 58.5"/><path class="moto-seat" d="M38.5 47.5H51.5"/><path class="moto" d="M19 58.5L16.5 36.5M13 35.5H20.5"/><circle class="tire" cx="15" cy="61" r="5"/><circle class="tire" cx="50" cy="61" r="5"/><path class="spk" data-sp="s0" d="M15 58V64M12 61H18"/><path class="spk" data-sp="s1" d="M50 58V64M47 61H53"/><path class="l" d="M44 46.5L39.5 30.5M40.4 33.5L30 38L19.5 36M44 46.5L31.5 50L26.5 57.5"/><circle class="l" cx="38.4" cy="24.2" r="6.2"/><path class="helmet" d="M32.2 23.4A6.3 6.3 0 0 1 44.6 23.4Z"/></g></g>
<g class="m m-car"><ellipse class="sh" cx="32" cy="66.8" rx="27" ry="2.4"/><circle class="l" cx="29.5" cy="33" r="5.8"/><path class="l" d="M29.5 39V48M30 41.6L36.5 45.4L40.2 42.2"/><path class="car" d="M5 60.5V53.5C5 50.5 7 48.7 10 48.4L41 47.5L44.6 40.4L47.4 41.4L45.4 47.6L54 48.2C57.5 48.5 59 50.5 59 53.5V60.5Z"/><circle class="tire" cx="17" cy="60.5" r="5.5"/><circle class="tire" cx="47" cy="60.5" r="5.5"/><path class="spk" data-sp="c0" d="M17 57.5V63.5M14 60.5H20"/><path class="spk" data-sp="c1" d="M47 57.5V63.5M44 60.5H50"/></g>
<g class="m m-balloon"><ellipse class="sh" data-bsh cx="32" cy="66.8" rx="12" ry="2.2"/><g data-bal><path class="env" d="M32 -22C46 -22 52 -11 52 -1C52 10 41 18 37 26H27C23 18 12 10 12 -1C12 -11 18 -22 32 -22Z"/><path class="env-s" d="M32 -22C25 -14 24 8 29 26M32 -22C39 -14 40 8 35 26"/><path class="rope" d="M27 26L25.5 52M37 26L38.5 52"/><circle class="l" cx="32" cy="46" r="4.8"/><path class="l" data-wave d="M35 49.5L39.5 44"/><rect class="basket" x="24" y="51" width="16" height="14.5" rx="2"/></g></g>`;

export const Land = memo(function Land(props: LandProps) {
  const p = useRef(props);
  p.current = props;
  const landRef = useRef<HTMLDivElement>(null), hillsRef = useRef<SVGSVGElement>(null), flagRef = useRef<HTMLSpanElement>(null);
  const wdRef = useRef<HTMLButtonElement>(null), sayRef = useRef<HTMLDivElement>(null), lineRef = useRef<HTMLSpanElement>(null), seeRef = useRef<HTMLButtonElement>(null);
  const eng = useRef<Engine | null>(null);

  // 動きを1回だけ用意する（ホームを開き直しても、同じ棒人間のまま）
  useEffect(() => {
    const e = new Engine({ land: landRef.current!, wd: wdRef.current!, say: sayRef.current!, line: lineRef.current!, see: seeRef.current! }, () => p.current);
    eng.current = e;
    e.start();
    return () => e.stop();
  }, []);

  // 丘を描く（残高と幅が変わったら描き直す）
  useLayoutEffect(() => {
    const land = landRef.current, svg = hillsRef.current, flag = flagRef.current;
    if (!land || !svg || !flag) return;
    const draw = (): void => {
      if (!land.offsetWidth) return;
      const pad = 16, W = land.offsetWidth + pad * 2;
      svg.setAttribute('viewBox', `0 0 ${W} ${LAND_H}`);
      svg.style.height = LAND_H + 'px';
      const { pts, low } = hillPoints(props.series.length ? props.series : [0], W, LX, FY);
      const wave = (base: number, a1: number, f1: number, a2: number, f2: number, ph: number): string => {
        const q: [number, number][] = [];
        for (let x = 0; x <= W + 24; x += 24) q.push([x, base + a1 * Math.sin(x / f1 + ph) + a2 * Math.sin(x / f2 + ph * 1.7)]);
        return `M0 ${q[0][1].toFixed(1)}` + curve(q) + `V${LAND_H}H0Z`;
      };
      const [vx, vy] = low;
      svg.innerHTML = `<path class="l-h1" d="${wave(FY - 44, 9, 64, 5, 29, 0.6)}"/><path class="l-h2" d="${wave(FY - 20, 7, 47, 4, 23, 2.1)}"/>`
        + `<path class="l-h3" d="M${pts[0][0]} ${pts[0][1].toFixed(1)}${curve(pts)}V${LAND_H}H0Z"/>`
        + `<path class="l-pole" d="M${vx.toFixed(1)} ${vy.toFixed(1)}V${(vy - 20).toFixed(1)}"/><path class="l-flagc" d="M${vx.toFixed(1)} ${(vy - 20).toFixed(1)}l11 4l-11 4z"/>`;
      flag.style.left = (vx - pad + 14).toFixed(1) + 'px';
      flag.style.top = (vy - 22).toFixed(1) + 'px';
      eng.current?.measure(svg.querySelector('.l-h3') as SVGPathElement, land.offsetWidth);
    };
    draw();
    const ro = new ResizeObserver(draw);
    ro.observe(land);
    return () => ro.disconnect();
  }, [props.series]);

  // 飾り（王冠・夜）と、知らせ・お祝い
  useEffect(() => { eng.current?.update(); });

  return (
    <div className="l-land" ref={landRef} data-land>
      <svg className="l-hills" ref={hillsRef} aria-hidden="true" />
      <button ref={wdRef} type="button" className="mascot-btn wd" id="home-mascot-btn" data-mode="stand" aria-label="棒人間に話しかける" onClick={() => eng.current?.tap()}>
        <svg className="fig rig" viewBox="0 0 64 70" aria-hidden="true" focusable="false">
          <g className="m m-fig">
            <ellipse className="sh" data-sh cx="32" cy="66.8" rx="11" ry="2.2" />
            <g className="body"><path className="l" data-lines /><circle className="l" data-head r="6.5" /><g data-crown /></g>
          </g>
          <g dangerouslySetInnerHTML={{ __html: VEHICLES }} />
        </svg>
        <span className="wd-zzz" aria-hidden="true"><i>z</i><i>z</i><i>Z</i></span>
        <span className="wd-coins" aria-hidden="true" />
      </button>
      <div className="wd-say" ref={sayRef} id="home-mascot-say">
        <p className="bubble" role="status" id="home-mascot-text"><span ref={lineRef} data-line /><button ref={seeRef} type="button" className="bub-btn" id="home-mascot-see" hidden>見る</button></p>
      </div>
      <span className="l-flag" ref={flagRef} aria-hidden="true">{props.lowLabel}</span>
    </div>
  );
});

type Els = { land: HTMLDivElement; wd: HTMLButtonElement; say: HTMLDivElement; line: HTMLSpanElement; see: HTMLButtonElement };

/** 棒人間の動き（1つだけ）。React の外で、毎フレーム要素を書き換える */
class Engine {
  private x = LX - 16; private v = 0; private dir: 1 | -1 = 1; private face = 1;
  private mode: Mode = 'stand'; private last: WanderMode | undefined; private tx = 0; private from = 0; private until = 0;
  private dist = 0; private phase = 0; private ang = 0; private alt = 0; private kick = 0; private kickPh = 0; private amt = 0;
  private talking = false; private talkTimer: ReturnType<typeof setTimeout> | undefined; private tapIx = -1;
  private raf = 0; private lastTs = 0; private lut: number[] | null = null; private W = 300;
  private clip: { def: Clip; start: number } | null = null; private blend: { pose: Pose; start: number } | null = null; private lastPose: Pose | null = null;
  private announced = ''; private greeted = false; private unsub: (() => void) | null = null;
  private readonly lines: SVGPathElement; private readonly head: SVGCircleElement; private readonly sh: SVGEllipseElement; private readonly crown: SVGGElement;

  private readonly el: Els; private readonly props: () => LandProps;
  constructor(el: Els, props: () => LandProps) {
    this.el = el; this.props = props;
    const q = <T extends Element>(s: string): T => el.wd.querySelector(s) as T;
    this.lines = q('[data-lines]'); this.head = q('[data-head]'); this.sh = q('[data-sh]'); this.crown = q('[data-crown]');
    this.crown.innerHTML = CROWN_SVG;
    el.see.addEventListener('click', ev => { ev.stopPropagation(); const a = this.props().announce; this.hideSay(); a?.onSee(el.wd); });
  }

  start(): void {
    this.until = performance.now() + 1800;
    // タブを変えたとき、画面（React）が描き終わってから確かめる
    const kick = (): void => { setTimeout(() => this.ensure(), 40); };
    document.addEventListener('visibilitychange', kick);
    this.unsub = navStore.subscribe(kick);
    reducedQuery?.addEventListener('change', kick);
    this.stopFns.push(() => { document.removeEventListener('visibilitychange', kick); reducedQuery?.removeEventListener('change', kick); });
    this.drawStatic();
  }
  private stopFns: (() => void)[] = [];
  stop(): void { cancelAnimationFrame(this.raf); this.raf = 0; this.unsub?.(); this.stopFns.forEach(fn => fn()); clearTimeout(this.talkTimer); }

  /** 丘の形が決まったら、地面の高さの表を作る（4px ごと） */
  measure(path: SVGPathElement, width: number): void {
    const L = path.getTotalLength(), pts: [number, number][] = [];
    let mx = -1;
    for (let i = 0; i <= 600; i++) { const q = path.getPointAtLength(L * i / 600); if (q.x < mx - 0.5) break; if (q.x > mx) { pts.push([q.x, q.y]); mx = q.x; } }
    const out: number[] = [];
    let j = 0;
    for (let x = 0; x <= width + 4; x += 4) {
      const sx = x + 16;
      while (j < pts.length - 2 && pts[j + 1][0] < sx) j++;
      const [x0, y0] = pts[j], [x1, y1] = pts[j + 1] || pts[j];
      out.push(y0 + (y1 - y0) * Math.max(0, Math.min(1, (sx - x0) / ((x1 - x0) || 1))));
    }
    this.lut = out; this.W = width;
    this.x = Math.max(18, Math.min(width - 30, this.x));
    // 動きを減らす設定では、いつも同じ立ち姿（時刻で息づかいを変えない）
    if (reduced()) this.drawStatic(); else { this.place(); this.drawFrame(performance.now()); }
    if (!this.greeted) { this.greeted = true; this.update(); if (!this.talking) this.say(this.props().line, 5000); }
  }

  /** データが変わったとき（描き直したとき）に呼ぶ。王冠・夜・知らせ・お祝い */
  update(): void {
    const pr = this.props();
    this.el.wd.classList.toggle('night', isNight(pr.hour));
    this.crown.toggleAttribute('hidden', !hasCrown(pr.streak));
    if (!this.lut || !homeVisible()) return;
    if (takeCelebration()) { this.celebrate(); return; }
    if (pr.announce && pr.announce.fresh && pr.announce.key !== this.announced) { this.announced = pr.announce.key; this.say(pr.announce.text, 10000, true); return; }
    if (!this.talking && reduced()) this.say(pr.line, 0); // 動きを減らす設定では、ふだんのひとことを出したままにする
    this.ensure();
  }

  // ---- しゃべる ----
  private say(text: string, ms: number, btn = false): void {
    this.el.line.textContent = text;
    this.el.see.hidden = !btn;
    this.talking = true;
    this.el.wd.dataset.talk = '';
    this.el.say.classList.add('on');
    this.bubble();
    this.hop();
    clearTimeout(this.talkTimer);
    if (ms > 0 && !(reduced() && !btn)) this.talkTimer = setTimeout(() => this.hideSay(), ms);
    this.ensure();
  }
  private hideSay(): void {
    clearTimeout(this.talkTimer);
    this.el.say.classList.remove('on');
    delete this.el.wd.dataset.talk;
    this.talking = false;
    if (this.mode === 'stand') this.until = Math.max(this.until, performance.now() + 1200);
    if (reduced()) { const pr = this.props(); this.el.line.textContent = pr.line; this.el.see.hidden = true; this.el.say.classList.add('on'); this.talking = true; this.bubble(); }
    this.ensure();
  }
  /** 押したとき: 知らせがあれば先に知らせ、なければ、ひとことを順に出す。夜は眠そうに返す */
  tap(): void {
    const pr = this.props();
    // 夜は眠そうに返す。知らせがあれば、起きて知らせる
    if (isNight(pr.hour)) { if (pr.announce) this.say(pr.announce.text, 10000, true); else this.say(sleepyLine(Math.random()), 3500); this.play('nod'); return; }
    const list = [...new Set([pr.line, ...pr.lines].filter(Boolean))];
    const k = list.length + (pr.announce ? 1 : 0);
    this.tapIx = (this.tapIx + 1) % Math.max(1, k);
    if (pr.announce && this.tapIx === 0) this.say(pr.announce.text, 10000, true);
    else this.say(list[pr.announce ? this.tapIx - 1 : this.tapIx] ?? pr.line, 4500);
  }
  private hop(): void { const b = this.el.wd; b.classList.remove('hop'); void b.offsetWidth; b.classList.add('hop'); }
  private bubble(): void {
    const s = this.el.say, W = this.el.land.offsetWidth;
    if (!W) return;
    s.style.maxWidth = Math.min(260, W - 8) + 'px';
    const w = s.offsetWidth, h = s.offsetHeight, { y } = groundAt(this.lut, this.x, FY);
    // 頭の少し上に出す。気球のときは、気球の上に
    const left = Math.max(4, Math.min(W - w - 4, this.x - w / 2)), top = Math.max(-44, y - h - 42 - this.alt - (this.mode === 'balloon' ? 20 : 0));
    s.style.left = left.toFixed(1) + 'px'; s.style.top = top.toFixed(1) + 'px';
    s.style.setProperty('--tx', Math.max(18, Math.min(w - 18, this.x - left)).toFixed(1) + 'px');
  }

  // ---- お祝い・小ワザ ----
  private celebrate(): void {
    this.say(celebrateLine(Math.random()), 4500);
    if (!isVehicle(this.mode as WanderMode)) this.play('banzai');
    if (reduced()) return;
    const box = this.el.wd.querySelector('.wd-coins') as HTMLElement;
    for (const c of coinBurst(6, Math.random)) {
      const el = document.createElement('span');
      el.className = 'wd-coin';
      el.style.setProperty('--dx', `${c.dx}px`); el.style.setProperty('--rise', `${c.rise}px`);
      el.style.setProperty('--spin', `${c.spin}deg`); el.style.setProperty('--d', `${c.delay}ms`);
      el.addEventListener('animationend', () => el.remove());
      box.appendChild(el);
    }
  }
  private play(name: string): void {
    if (reduced()) return;
    const night = isNight(this.props().hour);
    const def = night ? NIGHT_CLIPS.nod as Clip : (CLIPS as Record<string, Clip>)[name];
    if (!def) return;
    const now = performance.now();
    if (this.lastPose) this.blend = { pose: this.lastPose, start: now };
    this.clip = { def, start: now };
    this.ensure();
  }

  // ---- 毎フレーム ----
  private ensure(): void {
    if (reduced()) { cancelAnimationFrame(this.raf); this.raf = 0; this.drawStatic(); return; }
    if (!this.raf && homeVisible() && this.lut) { this.lastTs = performance.now(); this.raf = requestAnimationFrame(this.tick); }
  }
  private readonly tick = (now: number): void => {
    this.raf = 0;
    if (!homeVisible() || reduced()) return;
    const dt = Math.min(0.05, Math.max(0, (now - this.lastTs) / 1000));
    this.lastTs = now;
    this.step(now, dt);
    this.place();
    this.drawFrame(now);
    if (this.talking) this.bubble();
    this.raf = requestAnimationFrame(this.tick);
  };

  private step(now: number, dt: number): void {
    const pr = this.props(), night = isNight(pr.hour);
    if (night) { this.v = 0; if (this.mode !== 'stand') this.setMode('stand'); this.ang = approach(this.ang, 0, 10, dt); this.alt = approach(this.alt, 0, 3, dt); return; }
    if (this.mode === 'stand') {
      if (!this.talking && !this.clip && now > this.until) {
        // ときどき（3回に1回）立ったまま小ワザをしてから、次へ行く
        if (Math.random() < 0.3) { this.play(pickTrick(Math.random(), false)); this.until = now + 2600; return; }
        const m = pickMode(Math.random(), this.last);
        this.last = m;
        this.from = this.x;
        this.tx = pickTarget(this.x, this.W, m, Math.random);
        this.dir = this.tx >= this.x ? 1 : -1;
        this.setMode(m);
      }
    } else {
      const m = this.mode, rem = this.tx - this.x;
      // しゃべっているあいだは止まる（乗ったまま）。話し終えたら、同じ行き先へ続ける
      this.v = this.talking ? Math.max(0, this.v - 90 * dt) : nextSpeed(this.v, rem, m, dt);
      const stepLen = Math.min(Math.abs(rem), this.v * dt);
      this.x += Math.sign(rem) * stepLen;
      this.dist += stepLen;
      if (m === 'walk' || m === 'run') {
        this.amt = approach(this.amt, clamp01(this.v / (SPEED[m] * 0.55)), 9, dt);
        this.phase += stepLen / strideOf(m, Math.max(0.35, this.amt)) * Math.PI * 2;
      }
      if (m === 'skate') {
        const push = !this.talking && this.v < SPEED.skate * 0.75 && Math.abs(rem) > 60;
        this.kick = approach(this.kick, push ? 1 : 0, 6, dt);
        if (this.kick > 0.02) this.kickPh += dt * Math.PI * 2 * 1.4;
      }
      if (m === 'balloon') this.alt = approach(this.alt, balloonAlt(Math.abs(this.x - this.from), Math.abs(rem)), 2.2, dt);
      if (Math.abs(this.tx - this.x) < 0.3 && this.v < 0.6 && (m !== 'balloon' || this.alt < 0.6)) {
        this.x = this.tx; this.v = 0; this.alt = 0;
        this.setMode('stand');
        this.until = now + 2200 + Math.random() * 3800;
      }
    }
    this.face = turn(this.face, this.dir, dt);
    const { a } = groundAt(this.lut, this.x, FY);
    this.ang = approach(this.ang, this.mode !== 'stand' && tilts(this.mode) ? Math.max(-0.3, Math.min(0.3, a)) : 0, 10, dt);
  }

  private setMode(m: Mode): void {
    if (this.mode === m) return;
    if (this.lastPose) this.blend = { pose: this.lastPose, start: performance.now() };
    this.mode = m;
    this.el.wd.dataset.mode = m;
    if (m === 'walk' || m === 'run') this.amt = 0;
  }

  private place(): void {
    const { y } = groundAt(this.lut, this.x, FY);
    const bob = this.mode === 'balloon' ? Math.sin(performance.now() / 900) * 1.6 * clamp01(this.alt / 20) : 0;
    this.el.wd.style.transform = `translate(${(this.x - 23).toFixed(1)}px,${(y - 47.4 - this.alt + bob).toFixed(1)}px) rotate(${(this.ang * 57.2958).toFixed(2)}deg) scaleX(${faceScale(this.face).toFixed(3)})`;
  }

  /** 棒人間（乗り物に乗っていないとき）の姿勢 */
  private poseAt(now: number): Pose {
    const pr = this.props(), night = isNight(pr.hour);
    let pose: Pose;
    const m = this.mode;
    if (m === 'walk' || m === 'run') pose = gaitPose(this.phase, this.amt, m);
    else if (m === 'skate') pose = skatePose(this.kick, this.kickPh);
    else pose = basePose(pr.mood, night, now);
    if (this.clip) {
      const t = now - this.clip.start;
      if (t >= this.clip.def.duration) this.clip = null; else pose = clipPose(this.clip.def, t, pose);
    }
    if (this.blend) {
      const k = clamp01((now - this.blend.start) / 220);
      if (k >= 1) this.blend = null; else pose = blendPose(this.blend.pose, pose, EASE.out(k));
    }
    pose.flip = 1;
    return pose;
  }

  private drawFrame(now: number): void {
    const m = this.mode;
    if (!isVehicle(m as WanderMode)) {
      const pose = this.poseAt(now);
      this.lastPose = pose;
      const g = figureOf(pose);
      this.lines.setAttribute('d', linesPath(g));
      this.head.setAttribute('cx', f(g.head.x)); this.head.setAttribute('cy', f(g.head.y));
      this.crown.setAttribute('transform', `translate(${f(g.head.x)} ${f(g.head.y)}) rotate(${f(g.headAngle)})`);
      const up = Math.min(1, g.lift / 18);
      this.sh.setAttribute('cx', f(g.pelvis.x)); this.sh.setAttribute('rx', f(11 - 5 * up));
      return;
    }
    const wd = this.el.wd, d = this.dist;
    const rot = (sel: string, cx: number, cy: number, r: number): void => { wd.querySelector(`[data-sp="${sel}"]`)?.setAttribute('transform', `rotate(${wheelDeg(d, r).toFixed(1)} ${cx} ${cy})`); };
    if (m === 'bike') { wd.querySelector('[data-pedal]')?.setAttribute('d', pedalLegs(d / (8 * 0.72) * 0.55)); rot('b0', 14, 58, 8); rot('b1', 50, 58, 8); }
    else if (m === 'scooter') { rot('s0', 15, 61, 5); rot('s1', 50, 61, 5); }
    else if (m === 'car') { rot('c0', 17, 60.5, 5.5); rot('c1', 47, 60.5, 5.5); }
    else if (m === 'balloon') {
      // 影は地面に残し、高く飛ぶほど小さく薄く。乗っている人は、ときどき手を振る
      const sh = wd.querySelector('[data-bsh]') as SVGEllipseElement | null;
      const k = clamp01(this.alt / 62);
      if (sh) { sh.setAttribute('transform', `translate(0 ${(this.alt / 0.72).toFixed(1)})`); sh.setAttribute('rx', f(12 - 6 * k)); sh.style.opacity = String(0.16 - 0.1 * k); }
      const wv = Math.sin(now / 260) * 0.5 + 0.5;
      wd.querySelector('[data-wave]')?.setAttribute('d', `M35 49.5L${f(38 + 2.5 * wv)} ${f(43.5 - 1.5 * wv)}`);
    }
  }

  private drawStatic(): void {
    this.mode = 'stand'; this.el.wd.dataset.mode = 'stand'; this.v = 0; this.alt = 0; this.clip = null; this.blend = null; this.ang = 0;
    if (!this.lut) return;
    this.x = Math.max(18, Math.min(this.W - 30, LX - 16));
    this.place();
    this.drawFrame(0);
  }
}
