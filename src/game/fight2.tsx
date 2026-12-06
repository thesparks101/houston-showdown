import { useEffect, useRef, useState } from "react";

const W = 960;
const H = 540;
const GROUND = 492;
const GRAVITY = 2200;

type Phase = "title" | "intro" | "fight" | "ko" | "match" | "clear";

type FState = "idle" | "punch" | "kick" | "block" | "hurt" | "ko";

type ImgSet = { idle: HTMLImageElement; punch: HTMLImageElement };

type F = {
  name: string;
  x: number;
  y: number;
  vx: number;
  vy: number;
  hp: number;
  facing: 1 | -1;
  state: FState;
  t: number;
  cd: number;
  power: number;
  ai: boolean;
  imgs: ImgSet;
  flash: number;
  wins: number;
};

const ROSTER = [
  { key: "BECKY", name: "BECKY", idle: "/game/nova-idle.png", punch: "/game/nova-punch.png" },
  { key: "DANIEL", name: "DANIEL", idle: "/game/long-idle.png", punch: "/game/long-punch.png" },
  { key: "JACOB", name: "JACOB", idle: "/game/cap-idle.png", punch: "/game/cap-punch.png" },
] as const;

function loadImg(src: string) {
  const img = new Image();
  img.src = src;
  return img;
}

function beep(ctx: AudioContext | null, freq: number, dur: number, type: OscillatorType, gain = 0.08) {
  if (!ctx) return;
  const o = ctx.createOscillator();
  const g = ctx.createGain();
  o.type = type;
  o.frequency.value = freq;
  g.gain.value = gain;
  g.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + dur);
  o.connect(g);
  g.connect(ctx.destination);
  o.start();
  o.stop(ctx.currentTime + dur);
}

export function FightGame() {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [hud, setHud] = useState({
    phase: "title" as Phase,
    pHp: 100,
    eHp: 100,
    pPow: 0,
    eName: "BECKY",
    round: 1,
    timer: 60,
    pWins: 0,
    eWins: 0,
    banner: "",
    rank: 1,
    best: 0,
  });
  const held = useRef({ left: false, right: false, down: false, punch: false, kick: false, special: false });

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx2 = canvas.getContext("2d");
    if (!ctx2) return;
    const g = ctx2;

    const stage = loadImg("/game/stage.jpg");
    const tex: ImgSet = { idle: loadImg("/game/tex-idle.png"), punch: loadImg("/game/tex-punch.png") };
    const foes = ROSTER.map((r) => ({
      ...r,
      imgs: { idle: loadImg(r.idle), punch: loadImg(r.punch) } as ImgSet,
    }));

    let audio: AudioContext | null = null;
    const unlock = () => {
      if (!audio) audio = new AudioContext();
      if (audio.state === "suspended") void audio.resume();
    };

    const best0 = Number(localStorage.getItem("houston-showdown-best") || "0") || 0;

    const sim = {
      phase: "title" as Phase,
      phaseT: 0,
      timer: 60,
      rank: 0,
      round: 1,
      banner: "HOUSTON SHOWDOWN",
      shake: 0,
      hitStop: 0,
      p: null as F | null,
      e: null as F | null,
      best: best0,
      particles: [] as { x: number; y: number; vx: number; vy: number; life: number; c: string }[],
    };

    function makeF(name: string, x: number, facing: 1 | -1, imgs: ImgSet, ai: boolean): F {
      return {
        name,
        x,
        y: 0,
        vx: 0,
        vy: 0,
        hp: 100,
        facing,
        state: "idle",
        t: 0,
        cd: 0.4,
        power: 0,
        ai,
        imgs,
        flash: 0,
        wins: 0,
      };
    }

    function spawnMatch(keepWins = false) {
      const foe = foes[sim.rank % foes.length];
      const pw = keepWins && sim.p ? sim.p.wins : 0;
      const ew = keepWins && sim.e ? sim.e.wins : 0;
      sim.p = makeF("TEX", 250, 1, tex, false);
      sim.e = makeF(foe.name, 710, -1, foe.imgs, true);
      sim.p.wins = pw;
      sim.e.wins = ew;
      sim.timer = 60;
      sim.phase = "intro";
      sim.phaseT = 1.6;
      sim.banner = `ROUND ${sim.round}`;
    }

    function body(f: F) {
      return { l: f.x - 42, r: f.x + 42, t: GROUND - f.y - 250, b: GROUND - f.y };
    }

    function attackBox(f: F) {
      if (f.state !== "punch" && f.state !== "kick") return null;
      const wind = f.state === "kick" ? f.t > 0.1 && f.t < 0.28 : f.t > 0.08 && f.t < 0.24;
      if (!wind) return null;
      const reach = f.state === "kick" ? 118 : 96;
      const top = f.state === "kick" ? GROUND - f.y - 90 : GROUND - f.y - 190;
      const h = f.state === "kick" ? 70 : 56;
      const l = f.facing === 1 ? f.x + 20 : f.x - 20 - reach;
      return { l, r: l + reach, t: top, b: top + h, dmg: f.state === "kick" ? 11 : 8, kb: f.state === "kick" ? 260 : 190 };
    }

    function hurt(victim: F, attacker: F, dmg: number, kb: number, blocked: boolean) {
      if (victim.state === "ko") return;
      const real = blocked ? Math.max(1, Math.round(dmg * 0.2)) : dmg;
      victim.hp = Math.max(0, victim.hp - real);
      victim.flash = 0.12;
      victim.vx = attacker.facing * (blocked ? 80 : kb);
      if (!blocked) {
        victim.state = victim.hp <= 0 ? "ko" : "hurt";
        victim.t = 0;
        if (victim.hp > 0) victim.vy = 180;
      }
      attacker.power = Math.min(100, Math.max(0, attacker.power) + (blocked ? 6 : 14));
      sim.shake = blocked ? 4 : 10;
      sim.hitStop = blocked ? 0.03 : 0.06;
      const col = blocked ? "#9ad7ff" : "#ffd24a";
      for (let i = 0; i < 10; i++) {
        sim.particles.push({
          x: (body(victim).l + body(victim).r) / 2,
          y: GROUND - 160,
          vx: (Math.random() - 0.5) * 280,
          vy: -80 - Math.random() * 220,
          life: 0.35 + Math.random() * 0.25,
          c: col,
        });
      }
      beep(audio, blocked ? 220 : 140, 0.08, "square", 0.07);
      beep(audio, blocked ? 440 : 90, 0.12, "sawtooth", 0.04);
      if (victim.hp <= 0) {
        victim.state = "ko";
        victim.vy = 260;
        beep(audio, 80, 0.4, "square", 0.1);
      }
    }

    function tryAttack(f: F, kind: "punch" | "kick" | "super") {
      if (f.state === "hurt" || f.state === "ko" || f.state === "punch" || f.state === "kick") return;
      if (f.cd > 0 && kind !== "super") return;
      if (kind === "super") {
        if (f.power < 100) return;
        f.power = -1;
        f.state = "punch";
        f.t = 0;
        f.cd = 0.7;
        beep(audio, 520, 0.18, "square", 0.08);
        return;
      }
      f.state = kind;
      f.t = 0;
      f.cd = kind === "kick" ? 0.48 : 0.36;
      beep(audio, kind === "kick" ? 180 : 240, 0.05, "square", 0.04);
    }

    function stepFighter(f: F, other: F, dt: number, input: { left: boolean; right: boolean; down: boolean }) {
      f.t += dt;
      f.cd = Math.max(0, f.cd - dt);
      f.flash = Math.max(0, f.flash - dt);
      if (f.power < 0 && f.state !== "punch") f.power = 0;

      const grounded = f.y <= 0.01;
      if (!grounded || f.vy > 0) {
        f.vy -= GRAVITY * dt;
        f.y += f.vy * dt;
        if (f.y <= 0) {
          f.y = 0;
          f.vy = 0;
        }
      }

      if (f.state === "hurt" && f.t > 0.32 && f.hp > 0 && f.y <= 0) f.state = "idle";
      if ((f.state === "punch" || f.state === "kick") && f.t > (f.state === "kick" ? 0.42 : 0.34)) {
        if (f.power < 0) f.power = 0;
        f.state = "idle";
      }
      if (f.state === "ko") {
        f.vx *= Math.max(0, 1 - dt * 2);
      }

      let move = 0;
      if (f.state !== "hurt" && f.state !== "ko" && f.state !== "punch" && f.state !== "kick") {
        if (input.down && grounded) f.state = "block";
        else if (f.state === "block") f.state = "idle";
        if (input.left) move -= 1;
        if (input.right) move += 1;
        if (move !== 0 && f.state !== "block") f.vx = move * 250;
        else f.vx *= Math.max(0, 1 - dt * 10);
      } else {
        f.vx *= Math.max(0, 1 - dt * 4);
      }

      f.x += f.vx * dt;
      f.x = Math.max(70, Math.min(W - 70, f.x));

      if (other.state !== "ko" && f.state !== "ko") {
        if (f.x < other.x) f.facing = 1;
        else if (f.x > other.x) f.facing = -1;
      }

      const A = body(f);
      const B = body(other);
      const overlap = Math.min(A.r, B.r) - Math.max(A.l, B.l);
      if (overlap > 0 && Math.abs((A.t + A.b) / 2 - (B.t + B.b) / 2) < 200) {
        const push = overlap / 2 + 1;
        if (f.x < other.x) {
          f.x -= push;
          other.x += push;
        } else {
          f.x += push;
          other.x -= push;
        }
      }
    }

    function aiInput(e: F, p: F) {
      const dist = p.x - e.x;
      const ad = Math.abs(dist);
      const wantLeft = dist < -30;
      const wantRight = dist > 30;
      let punch = false;
      let kick = false;
      let down = false;
      if (e.cd <= 0 && e.state === "idle" && p.state !== "ko") {
        if (e.power >= 100 && ad < 170 && Math.random() < 0.4) {
          tryAttack(e, "super");
        } else if (ad < 130 && Math.random() < 0.08) {
          if (Math.random() < 0.45) kick = true;
          else punch = true;
        } else if (p.state === "punch" || p.state === "kick") {
          if (ad < 160 && Math.random() < 0.55) down = true;
        }
      }
      const approach = ad > 120;
      return {
        left: approach ? wantLeft : false,
        right: approach ? wantRight : false,
        down,
        punch,
        kick,
      };
    }

    function resolveHits() {
      const p = sim.p;
      const e = sim.e;
      if (!p || !e) return;
      const pairs: [F, F][] = [
        [p, e],
        [e, p],
      ];
      for (const [a, b] of pairs) {
        const box = attackBox(a);
        if (!box) continue;
        const bb = body(b);
        const hit = box.r > bb.l && box.l < bb.r && box.b > bb.t && box.t < bb.b;
        if (!hit) continue;
        if (b.state === "hurt" || b.state === "ko") continue;
        // one hit per swing
        if (a.t < (a.state === "kick" ? 0.12 : 0.1)) continue;
        const blocked = b.state === "block" && b.facing === -a.facing;
        let dmg = box.dmg;
        let kb = box.kb;
        if (a.power < 0) {
          dmg = 24;
          kb = 420;
          sim.shake = 16;
        }
        hurt(b, a, dmg, kb, blocked && a.power >= 0);
        a.t = a.state === "kick" ? 0.3 : 0.26;
      }
    }

    function checkRound() {
      const p = sim.p;
      const e = sim.e;
      if (!p || !e || sim.phase !== "fight") return;
      const timeout = sim.timer <= 0;
      const pk = p.hp <= 0;
      const ek = e.hp <= 0;
      if (!pk && !ek && !timeout) return;
      if (timeout && p.hp === e.hp) {
        // sudden: chip both, favor attacker with more power
        if (p.power >= e.power) e.hp = 0;
        else p.hp = 0;
      }
      const playerWon = e.hp <= 0 && p.hp > 0 ? true : p.hp <= 0 && e.hp > 0 ? false : p.hp > e.hp;
      if (playerWon) p.wins += 1;
      else e.wins += 1;
      sim.phase = "ko";
      sim.phaseT = 2.1;
      sim.banner = playerWon ? "K.O." : "YOU LOSE";
      if (!playerWon && timeout && p.hp > 0 && e.hp > 0) sim.banner = "TIME UP";
    }

    function afterKo() {
      const p = sim.p;
      const e = sim.e;
      if (!p || !e) return;
      if (p.wins >= 2) {
        sim.rank += 1;
        sim.best = Math.max(sim.best, sim.rank);
        localStorage.setItem("houston-showdown-best", String(sim.best));
        if (sim.rank >= foes.length) {
          sim.phase = "clear";
          sim.banner = "HOUSTON CHAMP";
          return;
        }
        sim.phase = "match";
        sim.phaseT = 1.8;
        sim.banner = "YOU WIN";
        sim.round = 1;
        return;
      }
      if (e.wins >= 2) {
        sim.phase = "title";
        sim.banner = "CONTINUE?";
        return;
      }
      sim.round += 1;
      const pw = p.wins;
      const ew = e.wins;
      const foe = foes[sim.rank];
      sim.p = makeF("TEX", 250, 1, tex, false);
      sim.e = makeF(foe.name, 710, -1, foe.imgs, true);
      sim.p.wins = pw;
      sim.e.wins = ew;
      sim.timer = 60;
      sim.phase = "intro";
      sim.phaseT = 1.4;
      sim.banner = `ROUND ${sim.round}`;
    }

    let last = performance.now();
    let acc = 0;
    let hudAcc = 0;
    let raf = 0;

    function frame(now: number) {
      raf = requestAnimationFrame(frame);
      let delta = (now - last) / 1000;
      last = now;
      if (delta > 0.1) delta = 0.1;
      if (sim.hitStop > 0) {
        sim.hitStop -= delta;
        draw();
        return;
      }
      acc += delta;
      const step = 1 / 60;
      while (acc >= step) {
        tick(step);
        acc -= step;
      }
      hudAcc += delta;
      if (hudAcc > 0.1) {
        hudAcc = 0;
        pushHud();
      }
      draw();
    }

    function tick(dt: number) {
      sim.phaseT -= dt;
      sim.shake = Math.max(0, sim.shake - dt * 28);
      for (const q of sim.particles) {
        q.life -= dt;
        q.x += q.vx * dt;
        q.y += q.vy * dt;
        q.vy += 500 * dt;
      }
      sim.particles = sim.particles.filter((q) => q.life > 0);

      if (sim.phase === "intro") {
        if (sim.phaseT < 0.7 && sim.banner.startsWith("ROUND")) sim.banner = "FIGHT!";
        if (sim.phaseT <= 0) {
          sim.phase = "fight";
          sim.banner = "";
          beep(audio, 660, 0.12, "square", 0.07);
        }
        return;
      }
      if (sim.phase === "ko") {
        if (sim.p && sim.e) {
          stepFighter(sim.p, sim.e, dt, { left: false, right: false, down: false });
          stepFighter(sim.e, sim.p, dt, { left: false, right: false, down: false });
        }
        if (sim.phaseT <= 0) afterKo();
        return;
      }
      if (sim.phase === "match") {
        if (sim.phaseT <= 0) spawnMatch(false);
        return;
      }
      if (sim.phase !== "fight" || !sim.p || !sim.e) return;

      sim.timer = Math.max(0, sim.timer - dt);
      const h = held.current;
      if (h.punch) {
        tryAttack(sim.p, "punch");
        h.punch = false;
      }
      if (h.kick) {
        tryAttack(sim.p, "kick");
        h.kick = false;
      }
      if (h.special) {
        tryAttack(sim.p, "super");
        h.special = false;
      }
      const ai = aiInput(sim.e, sim.p);
      if (ai.punch) tryAttack(sim.e, "punch");
      if (ai.kick) tryAttack(sim.e, "kick");

      stepFighter(sim.p, sim.e, dt, { left: h.left, right: h.right, down: h.down });
      stepFighter(sim.e, sim.p, dt, { left: ai.left, right: ai.right, down: ai.down });
      resolveHits();
      checkRound();
    }

    function drawF(f: F) {
      const punching = f.state === "punch" || (f.state === "kick" && f.t < 0.32);
      const sprite = punching ? f.imgs.punch : f.imgs.idle;
      const dh = 400;
      const aspect = sprite.naturalWidth && sprite.naturalHeight ? sprite.naturalWidth / sprite.naturalHeight : 0.45;
      const dw = dh * aspect;
      const lean = f.state === "block" ? 10 : 0;
      const bob = f.state === "idle" ? Math.sin(performance.now() / 180) * 3 : 0;
      g.save();
      g.translate(f.x, GROUND - f.y + bob);
      const face = f.facing;
      // sprites: tex faces right (+), enemies authored facing left
      const authored = f.ai ? -1 : 1;
      // Flip only BECKY's idle pose; her attack sprite keeps its normal direction.
      const flipBeckyIdle = f.name === "BECKY" && f.state === "idle";
      const directionScale = face === authored ? 1 : -1;
      const idleScale = flipBeckyIdle ? -1 : 1;
      g.scale(directionScale * idleScale * (f.state === "block" ? 0.94 : 1), f.state === "block" ? 0.92 : 1);
      if (f.flash > 0) g.filter = "brightness(2.4)";
      if (sprite.complete && sprite.naturalWidth) {
        g.drawImage(sprite, -dw / 2 - lean * face, -dh + 8, dw, dh);
      }
      g.restore();
    }

    function draw() {
      const sx = (Math.random() - 0.5) * sim.shake;
      const sy = (Math.random() - 0.5) * sim.shake;
      g.setTransform(1, 0, 0, 1, 0, 0);
      g.clearRect(0, 0, W, H);
      g.save();
      g.translate(sx, sy);
      if (stage.complete && stage.naturalWidth) g.drawImage(stage, 0, 0, W, H);
      else {
        g.fillStyle = "#140c30";
        g.fillRect(0, 0, W, H);
      }
      // floor shadow
      if (sim.p) {
        g.fillStyle = "rgba(0,0,0,0.35)";
        g.beginPath();
        g.ellipse(sim.p.x, GROUND + 4, 48, 10, 0, 0, Math.PI * 2);
        g.fill();
      }
      if (sim.e) {
        g.fillStyle = "rgba(0,0,0,0.35)";
        g.beginPath();
        g.ellipse(sim.e.x, GROUND + 4, 48, 10, 0, 0, Math.PI * 2);
        g.fill();
      }
      if (sim.p) drawF(sim.p);
      if (sim.e) drawF(sim.e);
      for (const q of sim.particles) {
        g.globalAlpha = Math.max(0, q.life * 2);
        g.fillStyle = q.c;
        g.fillRect(q.x, q.y, 6, 6);
      }
      g.globalAlpha = 1;
      if (sim.banner && sim.phase !== "title" && sim.phase !== "clear") {
        g.textAlign = "center";
        g.font = "800 72px Impact, sans-serif";
        g.fillStyle = "#ffcc33";
        g.strokeStyle = "#2a0a12";
        g.lineWidth = 8;
        g.strokeText(sim.banner, W / 2, 250);
        g.fillText(sim.banner, W / 2, 250);
      }
      g.restore();
    }

    function pushHud() {
      setHud({
        phase: sim.phase,
        pHp: sim.p?.hp ?? 100,
        eHp: sim.e?.hp ?? 100,
        pPow: Math.max(0, sim.p?.power ?? 0),
        eName: sim.e?.name ?? "NOVA",
        round: sim.round,
        timer: Math.ceil(sim.timer),
        pWins: sim.p?.wins ?? 0,
        eWins: sim.e?.wins ?? 0,
        banner: sim.banner,
        rank: sim.rank + 1,
        best: sim.best,
      });
    }

    function start() {
      unlock();
      sim.rank = 0;
      sim.round = 1;
      sim.best = Math.max(sim.best, Number(localStorage.getItem("houston-showdown-best") || "0") || 0);
      spawnMatch(false);
      pushHud();
      beep(audio, 330, 0.08, "square", 0.06);
    }

    const onKey = (e: KeyboardEvent, down: boolean) => {
      const k = e.key.toLowerCase();
      if (["arrowleft", "arrowright", "arrowdown", " ", "a", "d", "s", "j", "k", "z", "x", "l"].includes(k) || e.code === "Space") {
        e.preventDefault();
      }
      if (k === "arrowleft" || k === "a") held.current.left = down;
      if (k === "arrowright" || k === "d") held.current.right = down;
      if (k === "arrowdown" || k === "s") held.current.down = down;
      if (down && (k === "j" || k === "z")) held.current.punch = true;
      if (down && (k === "k" || k === "x")) held.current.kick = true;
      if (down && (k === "l" || e.code === "Space")) held.current.special = true;
      if (down && (k === "enter" || e.code === "Space") && (sim.phase === "title" || sim.phase === "clear")) start();
    };
    const kd = (e: KeyboardEvent) => onKey(e, true);
    const ku = (e: KeyboardEvent) => onKey(e, false);
    window.addEventListener("keydown", kd);
    window.addEventListener("keyup", ku);

    const api = {
      hold(btn: "left" | "right" | "down", v: boolean) {
        held.current[btn] = v;
      },
      tap(btn: "punch" | "kick" | "special") {
        unlock();
        held.current[btn] = true;
      },
      start() {
        if (sim.phase === "title" || sim.phase === "clear" || sim.phase === "match") {
          if (sim.phase !== "match") start();
        }
      },
      phase: () => sim.phase,
    };
    (window as unknown as { __fight?: typeof api }).__fight = api;

    raf = requestAnimationFrame(frame);
    pushHud();
    return () => {
      cancelAnimationFrame(raf);
      window.removeEventListener("keydown", kd);
      window.removeEventListener("keyup", ku);
    };
  }, []);

  const startFromUi = () => {
    const api = (window as unknown as { __fight?: { start: () => void; tap: (b: "punch" | "kick" | "special") => void; hold: (b: "left" | "right" | "down", v: boolean) => void } }).__fight;
    api?.start();
  };

  return (
    <div className="relative h-[100dvh] w-full overflow-hidden bg-[#070414]">
      <div className="mx-auto flex h-full max-w-[1100px] flex-col">
        <header className="flex items-end justify-between gap-3 px-3 pt-2 sm:px-4">
          <Meter label="TEX" hp={hud.pHp} wins={hud.pWins} align="left" power={hud.pPow} />
          <div className="pb-1 text-center">
            <div className="text-[10px] tracking-[0.25em] text-amber-200/80">TIME</div>
            <div className="font-[Impact] text-4xl leading-none text-red-500 sm:text-5xl">{hud.phase === "title" ? "99" : hud.timer}</div>
            <div className="text-[10px] tracking-widest text-amber-100/70">
              {hud.phase === "title" ? "LADDER" : `FIGHT ${hud.rank}/3`}
            </div>
          </div>
          <Meter label={hud.eName} hp={hud.eHp} wins={hud.eWins} align="right" power={0} />
        </header>

        <div className="relative min-h-0 flex-1">
          <canvas
            ref={canvasRef}
            width={W}
            height={H}
            className="absolute inset-0 h-full w-full object-contain"
          />
          {(hud.phase === "title" || hud.phase === "clear") && (
            <div className="absolute inset-0 flex flex-col items-center justify-center gap-3 bg-black/45 px-6 text-center">
              <p className="font-[Impact] text-5xl tracking-wide text-amber-300 drop-shadow-[0_4px_0_#4a1808] sm:text-7xl">
                {hud.phase === "clear" ? "HOUSTON CHAMP" : "HOUSTON SHOWDOWN"}
              </p>
              <p className="max-w-md text-sm text-amber-50/90">
                You are Tex, the Texans-shirt fighter. Clear three rivals. First to two rounds.
              </p>
              <button
                type="button"
                onClick={startFromUi}
                className="mt-2 border-2 border-amber-300 bg-red-700 px-8 py-3 font-[Impact] text-2xl tracking-widest text-amber-100"
              >
                {hud.phase === "clear" ? "PLAY AGAIN" : "FIGHT"}
              </button>
              <p className="text-xs text-amber-100/70">Best ladder: {hud.best} · A/D move · J punch · K kick · S block · Space super</p>
            </div>
          )}
        </div>

        <div className="grid grid-cols-6 gap-2 px-3 pb-[max(12px,env(safe-area-inset-bottom))] pt-2 sm:hidden">
          <Touch label="◀" onDown={() => hold("left", true)} onUp={() => hold("left", false)} />
          <Touch label="▶" onDown={() => hold("right", true)} onUp={() => hold("right", false)} />
          <Touch label="BLK" onDown={() => hold("down", true)} onUp={() => hold("down", false)} />
          <Touch label="P" onDown={() => tap("punch")} onUp={() => undefined} />
          <Touch label="K" onDown={() => tap("kick")} onUp={() => undefined} />
          <Touch label="SUP" onDown={() => tap("special")} onUp={() => undefined} />
        </div>
        <div className="hidden justify-between px-4 py-2 text-xs tracking-widest text-amber-100/60 sm:flex">
          <span>A / D MOVE</span>
          <span>S BLOCK</span>
          <span>J PUNCH</span>
          <span>K KICK</span>
          <span>SPACE SUPER</span>
        </div>
      </div>
    </div>
  );
}

function hold(btn: "left" | "right" | "down", v: boolean) {
  (window as unknown as { __fight?: { hold: (b: "left" | "right" | "down", v: boolean) => void } }).__fight?.hold(btn, v);
}
function tap(btn: "punch" | "kick" | "special") {
  (window as unknown as { __fight?: { tap: (b: "punch" | "kick" | "special") => void } }).__fight?.tap(btn);
}

function Meter({
  label,
  hp,
  wins,
  align,
  power,
}: {
  label: string;
  hp: number;
  wins: number;
  align: "left" | "right";
  power: number;
}) {
  return (
    <div className={`w-[38%] ${align === "right" ? "text-right" : ""}`}>
      <div className="flex items-center justify-between text-xs tracking-[0.2em] text-amber-200">
        <span>{align === "left" ? label : ""}</span>
        <span className="flex gap-1">
          {[0, 1].map((i) => (
            <i key={i} className={`inline-block h-2 w-2 ${i < wins ? "bg-amber-300" : "bg-white/20"}`} />
          ))}
        </span>
        <span>{align === "right" ? label : ""}</span>
      </div>
      <div className={`mt-1 h-4 border-2 border-amber-100/90 bg-black/60 ${align === "right" ? "ml-auto" : ""}`}>
        <div
          className="h-full bg-gradient-to-b from-amber-200 to-red-600"
          style={{
            width: `${Math.max(0, Math.min(100, hp))}%`,
            marginLeft: align === "right" ? "auto" : undefined,
          }}
        />
      </div>
      {align === "left" && (
        <div className="mt-1 h-2 border border-amber-200/50 bg-black/50">
          <div className="h-full bg-cyan-400" style={{ width: `${power}%` }} />
        </div>
      )}
    </div>
  );
}

function Touch({ label, onDown, onUp }: { label: string; onDown: () => void; onUp: () => void }) {
  return (
    <button
      type="button"
      className="h-14 select-none border-2 border-amber-200/80 bg-red-900/80 font-[Impact] text-xl text-amber-100"
      onPointerDown={(e) => {
        e.preventDefault();
        onDown();
      }}
      onPointerUp={onUp}
      onPointerLeave={onUp}
      onPointerCancel={onUp}
    >
      {label}
    </button>
  );
}
