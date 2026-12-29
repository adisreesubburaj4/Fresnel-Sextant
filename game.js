(() => {
  "use strict";

  const LOGICAL_WIDTH = 1280;
  const LOGICAL_HEIGHT = 720;
  const HORIZON_Y = 560;
  const SEXTANT_X = 640;
  const SEXTANT_Y = HORIZON_Y - 12;

  const canvas = document.getElementById("gameCanvas");
  const ctx = canvas.getContext("2d");

  canvas.width = LOGICAL_WIDTH;
  canvas.height = LOGICAL_HEIGHT;

  // Centralized game states
  const STATE = {
    MENU: "menu",
    INSTRUCTIONS: "instructions",
    LEVELS: "levels",
    PLAYING: "playing",
    PAUSED: "paused",
    LEVEL_COMPLETE: "level_complete",
    GAME_OVER: "gameover",
  };

  // Level definitions
  const LEVELS = [
    {
      id: 0,
      name: "Calm Harbor",
      desc: "Gentle skies • Wide tolerance • 60s",
      duration: 60,
      tolerance: 0.1,
      targetLife: 8.5,
      maxTargets: 3,
    },
    {
      id: 1,
      name: "Starlit Reef",
      desc: "Faster stars • Standard tolerance • 55s",
      duration: 55,
      tolerance: 0.08,
      targetLife: 6.5,
      maxTargets: 4,
    },
    {
      id: 2,
      name: "Tempest Cape",
      desc: "Stormy pace • Precision optics • 50s",
      duration: 50,
      tolerance: 0.06,
      targetLife: 5.0,
      maxTargets: 4,
    },
  ];

  let gameState = STATE.MENU;
  let selectedLevel = 0;
  let unlockedLevel = 0;
  let soundEnabled = true;
  let lastTime = 0;
  let elapsedTime = 0;

  // Smooth screen transition state
  let transitionAlpha = 0;
  let transitionPhase = "idle"; // "idle" | "out" | "in"
  let pendingState = null;

  function changeState(nextState, immediate = false) {
    if (immediate) {
      gameState = nextState;
      transitionAlpha = 0;
      transitionPhase = "idle";
      pendingState = null;
      return;
    }
    pendingState = nextState;
    transitionPhase = "out";
  }

  // Pointer state
  const pointer = { x: 0, y: 0 };

  // Player / Sextant state
  let armAngle = -Math.PI / 2;
  const MIN_ANGLE = -Math.PI + 0.18;
  const MAX_ANGLE = -0.18;
  const KEY_ROTATE_SPEED = 1.9;

  const keys = {
    m1Left: false,
    m1Right: false,
    m2Left: false,
    m2Right: false,
  };

  // Gameplay metrics
  let score = 0;
  let combo = 0;
  let bestScore = 0;
  let timeRemaining = 60;
  let lives = 3;
  let routeFixes = 0;
  let routeGoal = 10;
  let fogIntensity = 0.15;
  let flashAlpha = 0;
  let beamPulse = 0;
  let lighthouseAngle = 0;
  let lighthouseFast = false;
  let lighthouseFlash = 0;

  // Two interactive horizon mirrors connected to the lighthouse beacon system
  const horizonMirrors = [
    { id: 1, x: 410, y: HORIZON_Y - 22, angle: -0.45, radius: 28 },
    { id: 2, x: 870, y: HORIZON_Y - 22, angle: -2.65, radius: 28 },
  ];
  const DESTINATION = { x: 1140, y: HORIZON_Y - 22 };
  let draggingMirror = null;
  let seaLaneAligned = false;
  let seaLaneCooldown = 0;

  // Interactive tutorial state (active on Level 1 unless skipped)
  let tutorialActive = false;
  let tutorialStep = 0; // 0: lighthouse beam, 1: mirror 1, 2: mirror 2 / safe lane

  const bgStars = [];
  const targets = [];
  const particles = [];
  const shoals = [];

  function initShoals() {
    shoals.length = 0;
    const count = selectedLevel === 0 ? 2 : 3;
    for (let i = 0; i < count; i++) {
      shoals.push({
        x: 520 + i * 240,
        y: HORIZON_Y + 38 + (i % 2) * 32,
        vx: (i % 2 === 0 ? 1 : -1) * (28 + selectedLevel * 14),
        rx: 38,
        ry: 12,
        phase: Math.random() * Math.PI * 2,
      });
    }
  }

  // Web Audio API synthesizer (no external assets needed)
  let audioCtx = null;

  function ensureAudio() {
    if (!soundEnabled) return null;
    if (!audioCtx) {
      const AudioContext = window.AudioContext || window.webkitAudioContext;
      if (AudioContext) {
        audioCtx = new AudioContext();
      }
    }
    if (audioCtx && audioCtx.state === "suspended") {
      audioCtx.resume().catch(() => {});
    }
    return audioCtx;
  }

  function playTone(freq, duration, type = "sine", volume = 0.12) {
    const ac = ensureAudio();
    if (!ac) return;
    const osc = ac.createOscillator();
    const gain = ac.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(freq, ac.currentTime);
    gain.gain.setValueAtTime(volume, ac.currentTime);
    gain.gain.exponentialRampToValueAtTime(0.001, ac.currentTime + duration);
    osc.connect(gain);
    gain.connect(ac.destination);
    osc.start();
    osc.stop(ac.currentTime + duration);
  }

  function playClick() {
    playTone(520, 0.08, "triangle", 0.1);
  }

  function playPulse() {
    playTone(320, 0.12, "sine", 0.08);
  }

  function playHit(currentCombo) {
    const base = 440 + Math.min(currentCombo, 8) * 55;
    playTone(base, 0.18, "sine", 0.14);
    setTimeout(() => playTone(base * 1.5, 0.2, "triangle", 0.1), 60);
  }

  function playMiss() {
    playTone(180, 0.18, "sawtooth", 0.06);
  }

  function normalizeAngleDiff(a, b) {
    let d = a - b;
    while (d > Math.PI) d -= Math.PI * 2;
    while (d < -Math.PI) d += Math.PI * 2;
    return Math.abs(d);
  }

  function getSeaLaneStatus() {
    const m1 = horizonMirrors[0];
    const m2 = horizonMirrors[1];
    const targetM1 = Math.atan2(m2.y - m1.y, m2.x - m1.x);
    const targetM2 = Math.atan2(DESTINATION.y - m2.y, DESTINATION.x - m2.x);
    const tol = 0.16;
    const m1Ok = normalizeAngleDiff(m1.angle, targetM1) <= tol;
    const m2Ok = normalizeAngleDiff(m2.angle, targetM2) <= tol;
    return { m1Ok, m2Ok, valid: m1Ok && m2Ok };
  }
  function initBgStars() {
    for (let i = 0; i < 150; i++) {
      bgStars.push({
        x: Math.random() * LOGICAL_WIDTH,
        y: Math.random() * (HORIZON_Y - 35),
        r: Math.random() * 1.7 + 0.4,
        phase: Math.random() * Math.PI * 2,
        speed: Math.random() * 2.2 + 0.8,
      });
    }
  }

  function spawnTarget() {
    if (seaLaneCooldown > 0) seaLaneCooldown = Math.max(0, seaLaneCooldown - dt);

    // Check safe sea-lane alignment
    const lane = getSeaLaneStatus();
    if (tutorialActive) {
      if (tutorialStep === 1 && lane.m1Ok) {
        tutorialStep = 2;
      } else if (tutorialStep === 2 && lane.valid) {
        tutorialActive = false;
      }
    }
    if (lane.valid && !seaLaneAligned && seaLaneCooldown <= 0) {
      seaLaneAligned = true;
      seaLaneCooldown = 2.0;
      routeFixes += 1;
      score += 250;
      if (score > bestScore) bestScore = score;
      spawnParticles(DESTINATION.x, DESTINATION.y, "#5cffb0", 26);
      playHit(combo + 2);
      if (routeFixes >= routeGoal) {
        if (selectedLevel + 1 < LEVELS.length && unlockedLevel < selectedLevel + 1) {
          unlockedLevel = selectedLevel + 1;
        }
        changeState(STATE.LEVEL_COMPLETE);
        return;
      }
    } else if (!lane.valid) {
      seaLaneAligned = false;
    }

    const lvl = LEVELS[selectedLevel];
    const angle = MIN_ANGLE + 0.15 + Math.random() * (MAX_ANGLE - MIN_ANGLE - 0.3);
    const dist = 210 + Math.random() * 240;
    const x = SEXTANT_X + Math.cos(angle) * dist;
    const y = SEXTANT_Y + Math.sin(angle) * dist;

    if (y < 70 || y > HORIZON_Y - 75 || x < 90 || x > LOGICAL_WIDTH - 90) {
      return spawnTarget();
    }

    targets.push({
      x,
      y,
      angle,
      dist,
      life: lvl.targetLife,
      maxLife: lvl.targetLife,
      pulse: Math.random() * Math.PI * 2,
    });
  }

  function spawnParticles(x, y, color, count = 20) {
    for (let i = 0; i < count; i++) {
      const a = Math.random() * Math.PI * 2;
      const spd = 60 + Math.random() * 180;
      particles.push({
        x,
        y,
        vx: Math.cos(a) * spd,
        vy: Math.sin(a) * spd,
        life: 0.6 + Math.random() * 0.4,
        maxLife: 1.0,
        r: 2 + Math.random() * 3,
        color,
      });
    }
  }

  function startGame() {
    if (seaLaneCooldown > 0) seaLaneCooldown = Math.max(0, seaLaneCooldown - dt);

    // Check safe sea-lane alignment
    const lane = getSeaLaneStatus();
    if (tutorialActive) {
      if (tutorialStep === 1 && lane.m1Ok) {
        tutorialStep = 2;
      } else if (tutorialStep === 2 && lane.valid) {
        tutorialActive = false;
      }
    }
    if (lane.valid && !seaLaneAligned && seaLaneCooldown <= 0) {
      seaLaneAligned = true;
      seaLaneCooldown = 2.0;
      routeFixes += 1;
      score += 250;
      if (score > bestScore) bestScore = score;
      spawnParticles(DESTINATION.x, DESTINATION.y, "#5cffb0", 26);
      playHit(combo + 2);
      if (routeFixes >= routeGoal) {
        if (selectedLevel + 1 < LEVELS.length && unlockedLevel < selectedLevel + 1) {
          unlockedLevel = selectedLevel + 1;
        }
        changeState(STATE.LEVEL_COMPLETE);
        return;
      }
    } else if (!lane.valid) {
      seaLaneAligned = false;
    }

    const lvl = LEVELS[selectedLevel];
    score = 0;
    combo = 0;
    timeRemaining = lvl.duration;
    lives = 3;
    routeFixes = 0;
    routeGoal = selectedLevel === 0 ? 5 : 8 + selectedLevel * 4;
    fogIntensity = selectedLevel === 0 ? 0 : 0.12 + selectedLevel * 0.12;
    armAngle = -Math.PI / 2;
    targets.length = 0;
    particles.length = 0;
    initShoals();
    tutorialActive = selectedLevel === 0;
    tutorialStep = 0;
    flashAlpha = 0;
    beamPulse = 0;

    for (let i = 0; i < lvl.maxTargets; i++) {
      spawnTarget();
    }
    gameState = STATE.PLAYING;
  }

  function fireSextantPulse() {
    if (gameState !== STATE.PLAYING) return;

    if (seaLaneCooldown > 0) seaLaneCooldown = Math.max(0, seaLaneCooldown - dt);

    // Check safe sea-lane alignment
    const lane = getSeaLaneStatus();
    if (tutorialActive) {
      if (tutorialStep === 1 && lane.m1Ok) {
        tutorialStep = 2;
      } else if (tutorialStep === 2 && lane.valid) {
        tutorialActive = false;
      }
    }
    if (lane.valid && !seaLaneAligned && seaLaneCooldown <= 0) {
      seaLaneAligned = true;
      seaLaneCooldown = 2.0;
      routeFixes += 1;
      score += 250;
      if (score > bestScore) bestScore = score;
      spawnParticles(DESTINATION.x, DESTINATION.y, "#5cffb0", 26);
      playHit(combo + 2);
      if (routeFixes >= routeGoal) {
        if (selectedLevel + 1 < LEVELS.length && unlockedLevel < selectedLevel + 1) {
          unlockedLevel = selectedLevel + 1;
        }
        changeState(STATE.LEVEL_COMPLETE);
        return;
      }
    } else if (!lane.valid) {
      seaLaneAligned = false;
    }

    const lvl = LEVELS[selectedLevel];
    beamPulse = 1.0;
    let hitIndex = -1;

    for (let i = 0; i < targets.length; i++) {
      const t = targets[i];
      if (Math.abs(armAngle - t.angle) <= lvl.tolerance) {
        hitIndex = i;
        break;
      }
    }

    if (hitIndex !== -1) {
      const hit = targets[hitIndex];
      combo += 1;
      routeFixes += 1;
      score += 100 * combo;
      if (score > bestScore) bestScore = score;
      timeRemaining = Math.min(lvl.duration, timeRemaining + 1.5);
      fogIntensity = Math.max(0.08, fogIntensity - 0.03);
      flashAlpha = 0.22;
      spawnParticles(hit.x, hit.y, "#ffd86b", 24);
      playHit(combo);
      targets.splice(hitIndex, 1);
      spawnTarget();

      if (routeFixes >= routeGoal) {
        if (selectedLevel + 1 < LEVELS.length && unlockedLevel < selectedLevel + 1) {
          unlockedLevel = selectedLevel + 1;
        }
        changeState(STATE.LEVEL_COMPLETE);
      }
    } else {
      combo = 0;
      playPulse();
    }
  }

  // UI Button definitions per state
  function getMenuButtons() {
    const cx = LOGICAL_WIDTH / 2;
    const w = 300;
    const h = 54;
    return [
      { id: "play", label: "PLAY", x: cx - w / 2, y: 290, w, h, primary: true },
      { id: "levels", label: `LEVEL: ${LEVELS[selectedLevel].name.toUpperCase()}`, x: cx - w / 2, y: 360, w, h },
      { id: "instructions", label: "INSTRUCTIONS", x: cx - w / 2, y: 430, w, h },
      { id: "sound", label: `SOUND: ${soundEnabled ? "ON" : "OFF"}`, x: cx - w / 2, y: 500, w, h },
    ];
  }

  function getBackButton() {
    return { id: "back", label: "BACK TO MENU", x: LOGICAL_WIDTH / 2 - 140, y: 560, w: 280, h: 52, primary: true };
  }

  function getLevelButtons() {
    const btns = [];
    const w = 520;
    const h = 76;
    const x = LOGICAL_WIDTH / 2 - w / 2;
    LEVELS.forEach((lvl, idx) => {
      btns.push({
        id: `level_${idx}`,
        levelIndex: idx,
        label: `${idx + 1}. ${lvl.name.toUpperCase()}`,
        sub: lvl.desc,
        x,
        y: 230 + idx * 96,
        w,
        h,
        selected: selectedLevel === idx,
      });
    });
    btns.push(getBackButton());
    return btns;
  }

  function getHudButtons() {
    const btns = [
      { id: "pause", label: "PAUSE", x: LOGICAL_WIDTH - 220, y: 18, w: 94, h: 36 },
      { id: "restart", label: "RESTART", x: LOGICAL_WIDTH - 116, y: 18, w: 98, h: 36 },
    ];
    if (tutorialActive) {
      btns.push({ id: "skip_tutorial", label: "SKIP TUTORIAL", x: LOGICAL_WIDTH / 2 - 80, y: 148, w: 160, h: 30 });
    }
    return btns;
  }

  function getPausedButtons() {
    const cx = LOGICAL_WIDTH / 2;
    return [
      { id: "resume", label: "RESUME", x: cx - 130, y: 310, w: 260, h: 52, primary: true },
      { id: "restart", label: "RESTART VOYAGE", x: cx - 130, y: 378, w: 260, h: 52 },
      { id: "menu", label: "MAIN MENU", x: cx - 130, y: 446, w: 260, h: 52 },
    ];
  }

  function getLevelCompleteButtons() {
    const cx = LOGICAL_WIDTH / 2;
    const btns = [];
    if (selectedLevel + 1 < LEVELS.length) {
      btns.push({ id: "next_level", label: "NEXT VOYAGE", x: cx - 140, y: 380, w: 280, h: 52, primary: true });
      btns.push({ id: "retry", label: "REPLAY", x: cx - 220, y: 450, w: 200, h: 50 });
      btns.push({ id: "menu", label: "MAIN MENU", x: cx + 20, y: 450, w: 200, h: 50 });
    } else {
      btns.push({ id: "retry", label: "SAIL AGAIN", x: cx - 220, y: 420, w: 200, h: 52, primary: true });
      btns.push({ id: "menu", label: "MAIN MENU", x: cx + 20, y: 420, w: 200, h: 52 });
    }
    return btns;
  }

  function getGameOverButtons() {
    const cx = LOGICAL_WIDTH / 2;
    return [
      { id: "retry", label: "SAIL AGAIN", x: cx - 230, y: 450, w: 210, h: 52, primary: true },
      { id: "menu", label: "MAIN MENU", x: cx + 20, y: 450, w: 210, h: 52 },
    ];
  }

  function getActiveButtons() {
    if (gameState === STATE.MENU) return getMenuButtons();
    if (gameState === STATE.INSTRUCTIONS) return [getBackButton()];
    if (gameState === STATE.LEVELS) return getLevelButtons();
    if (gameState === STATE.PLAYING) return getHudButtons();
    if (gameState === STATE.PAUSED) return getPausedButtons();
    if (gameState === STATE.LEVEL_COMPLETE) return getLevelCompleteButtons();
    if (gameState === STATE.GAME_OVER) return getGameOverButtons();
    return [];
  }

  function isPointInRect(px, py, r) {
    return px >= r.x && px <= r.x + r.w && py >= r.y && py <= r.y + r.h;
  }

  function getCanvasCoords(clientX, clientY) {
    const rect = canvas.getBoundingClientRect();
    return {
      x: (clientX - rect.left) * (LOGICAL_WIDTH / rect.width),
      y: (clientY - rect.top) * (LOGICAL_HEIGHT / rect.height),
    };
  }

  // Event Listeners
  canvas.addEventListener("mousemove", (e) => {
    const pos = getCanvasCoords(e.clientX, e.clientY);
    pointer.x = pos.x;
    pointer.y = pos.y;

    for (const m of horizonMirrors) {
      if (Math.hypot(pos.x - m.x, pos.y - m.y) <= m.radius + 22) {
        draggingMirror = m;
        playClick();
        return;
      }
    }

    const lhRect = { x: 140, y: 265, w: 50, h: 55 };
    if (isPointInRect(pos.x, pos.y, lhRect)) {
      lighthouseFast = !lighthouseFast;
      lighthouseFlash = 1.0;
      if (tutorialActive && tutorialStep === 0) {
        tutorialStep = 1;
      }
      playClick();
      return;
    }

    if (draggingMirror) {
      draggingMirror.angle = Math.atan2(pos.y - draggingMirror.y, pos.x - draggingMirror.x);
      canvas.style.cursor = "grabbing";
      return;
    }

    const overMirror = horizonMirrors.some(
      (m) => Math.hypot(pos.x - m.x, pos.y - m.y) <= m.radius + 22
    );

    if (gameState === STATE.PLAYING) {
      const hoveredHud = getHudButtons().some((b) => isPointInRect(pos.x, pos.y, b));
      if (!hoveredHud && !overMirror) {
        const dx = pos.x - SEXTANT_X;
        const dy = pos.y - SEXTANT_Y;
        if (dy < -10) {
          const angle = Math.atan2(dy, dx);
          armAngle = Math.max(MIN_ANGLE, Math.min(MAX_ANGLE, angle));
        }
      }
      canvas.style.cursor = hoveredHud ? "pointer" : overMirror ? "grab" : "crosshair";
    } else {
      const hovered = getActiveButtons().some((b) => isPointInRect(pos.x, pos.y, b));
      canvas.style.cursor = hovered || overMirror ? "pointer" : "default";
    }
  });

  canvas.addEventListener("mousedown", (e) => {
    const pos = getCanvasCoords(e.clientX, e.clientY);
    pointer.x = pos.x;
    pointer.y = pos.y;

    for (const m of horizonMirrors) {
      if (Math.hypot(pos.x - m.x, pos.y - m.y) <= m.radius + 22) {
        draggingMirror = m;
        playClick();
        return;
      }
    }

    const lhRect = { x: 140, y: 265, w: 50, h: 55 };
    if (isPointInRect(pos.x, pos.y, lhRect)) {
      lighthouseFast = !lighthouseFast;
      lighthouseFlash = 1.0;
      if (tutorialActive && tutorialStep === 0) {
        tutorialStep = 1;
      }
      playClick();
      return;
    }

    if (gameState === STATE.PLAYING) {
      for (const b of getHudButtons()) {
        if (isPointInRect(pos.x, pos.y, b)) {
          handleButtonAction(b);
          return;
        }
      }
      fireSextantPulse();
      return;
    }

    const buttons = getActiveButtons();
    for (const b of buttons) {
      if (isPointInRect(pos.x, pos.y, b)) {
        handleButtonAction(b);
        break;
      }
    }
  });

  window.addEventListener("mouseup", () => {
    draggingMirror = null;
  });

  function handleButtonAction(btn) {
    if (btn.id === "sound") {
      soundEnabled = !soundEnabled;
      if (soundEnabled) playClick();
      return;
    }

    playClick();

    if (btn.id === "play" || btn.id === "retry" || btn.id === "restart") {
      startGame();
    } else if (btn.id === "skip_tutorial") {
      tutorialActive = false;
    } else if (btn.id === "next_level") {
      selectedLevel = Math.min(LEVELS.length - 1, selectedLevel + 1);
      startGame();
    } else if (btn.id === "pause") {
      changeState(STATE.PAUSED, true);
    } else if (btn.id === "resume") {
      changeState(STATE.PLAYING, true);
    } else if (btn.id === "instructions") {
      changeState(STATE.INSTRUCTIONS);
    } else if (btn.id === "levels") {
      changeState(STATE.LEVELS);
    } else if (btn.id === "back" || btn.id === "menu") {
      changeState(STATE.MENU);
    } else if (btn.id.startsWith("level_")) {
      selectedLevel = btn.levelIndex;
    }
  }

  window.addEventListener("keydown", (e) => {
    if (e.code === "KeyA") {
      keys.m1Left = true;
    } else if (e.code === "KeyD") {
      keys.m1Right = true;
    } else if (e.code === "ArrowLeft") {
      keys.m2Left = true;
    } else if (e.code === "ArrowRight") {
      keys.m2Right = true;
    } else if (e.code === "Space" || e.code === "Enter") {
      e.preventDefault();
      for (const m of horizonMirrors) {
      if (Math.hypot(pos.x - m.x, pos.y - m.y) <= m.radius + 22) {
        draggingMirror = m;
        playClick();
        return;
      }
    }

    const lhRect = { x: 140, y: 265, w: 50, h: 55 };
    if (isPointInRect(pos.x, pos.y, lhRect)) {
      lighthouseFast = !lighthouseFast;
      lighthouseFlash = 1.0;
      if (tutorialActive && tutorialStep === 0) {
        tutorialStep = 1;
      }
      playClick();
      return;
    }

    if (gameState === STATE.PLAYING) {
        fireSextantPulse();
      } else if (gameState === STATE.MENU) {
        playClick();
        startGame();
      } else if (gameState === STATE.GAME_OVER) {
        playClick();
        startGame();
      }
    } else if (e.code === "Escape") {
      if (gameState === STATE.INSTRUCTIONS || gameState === STATE.LEVELS || gameState === STATE.GAME_OVER) {
        playClick();
        gameState = STATE.MENU;
      }
    }
  });

  window.addEventListener("keyup", (e) => {
    if (e.code === "KeyA") {
      keys.m1Left = false;
    } else if (e.code === "KeyD") {
      keys.m1Right = false;
    } else if (e.code === "ArrowLeft") {
      keys.m2Left = false;
    } else if (e.code === "ArrowRight") {
      keys.m2Right = false;
    }
  });

  // Update loop
  function update(dt) {
    elapsedTime += dt;

    // Smooth screen transition update
    if (transitionPhase === "out") {
      transitionAlpha = Math.min(1, transitionAlpha + dt * 5.5);
      if (transitionAlpha >= 1) {
        gameState = pendingState;
        pendingState = null;
        transitionPhase = "in";
      }
    } else if (transitionPhase === "in") {
      transitionAlpha = Math.max(0, transitionAlpha - dt * 5.5);
      if (transitionAlpha <= 0) {
        transitionPhase = "idle";
      }
    }

    if (flashAlpha > 0) flashAlpha = Math.max(0, flashAlpha - dt * 1.2);
    if (beamPulse > 0) beamPulse = Math.max(0, beamPulse - dt * 3.5);
    if (lighthouseFlash > 0) lighthouseFlash = Math.max(0, lighthouseFlash - dt * 2.5);
    lighthouseAngle += dt * (lighthouseFast ? 1.55 : 0.65);

    for (let i = particles.length - 1; i >= 0; i--) {
      const p = particles[i];
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      p.life -= dt;
      if (p.life <= 0) particles.splice(i, 1);
    }

    // Smooth keyboard rotation for Mirror 1 (A/D) and Mirror 2 (Left/Right)
    if (keys.m1Left) horizonMirrors[0].angle -= KEY_ROTATE_SPEED * dt;
    if (keys.m1Right) horizonMirrors[0].angle += KEY_ROTATE_SPEED * dt;
    if (keys.m2Left) horizonMirrors[1].angle -= KEY_ROTATE_SPEED * dt;
    if (keys.m2Right) horizonMirrors[1].angle += KEY_ROTATE_SPEED * dt;

    if (gameState !== STATE.PLAYING) return;

    timeRemaining -= dt;
    if (timeRemaining <= 0) {
      timeRemaining = 0;
      playMiss();
      gameState = STATE.GAME_OVER;
      return;
    }

    if (seaLaneCooldown > 0) seaLaneCooldown = Math.max(0, seaLaneCooldown - dt);

    // Check safe sea-lane alignment
    const lane = getSeaLaneStatus();
    if (tutorialActive) {
      if (tutorialStep === 1 && lane.m1Ok) {
        tutorialStep = 2;
      } else if (tutorialStep === 2 && lane.valid) {
        tutorialActive = false;
      }
    }
    if (lane.valid && !seaLaneAligned && seaLaneCooldown <= 0) {
      seaLaneAligned = true;
      seaLaneCooldown = 2.0;
      routeFixes += 1;
      score += 250;
      if (score > bestScore) bestScore = score;
      spawnParticles(DESTINATION.x, DESTINATION.y, "#5cffb0", 26);
      playHit(combo + 2);
      if (routeFixes >= routeGoal) {
        if (selectedLevel + 1 < LEVELS.length && unlockedLevel < selectedLevel + 1) {
          unlockedLevel = selectedLevel + 1;
        }
        changeState(STATE.LEVEL_COMPLETE);
        return;
      }
    } else if (!lane.valid) {
      seaLaneAligned = false;
    }

    const lvl = LEVELS[selectedLevel];
    if (selectedLevel > 0) {
      fogIntensity = Math.min(0.75, fogIntensity + dt * 0.006);
    }

    // Update moving shoals
    for (const sh of shoals) {
      sh.x += sh.vx * dt;
      sh.phase += dt * 2.5;
      if (sh.x < 340 || sh.x > 1060) {
        sh.vx *= -1;
        sh.x = Math.max(340, Math.min(1060, sh.x));
      }
    }

    for (let i = targets.length - 1; i >= 0; i--) {
      const t = targets[i];
      t.life -= dt;
      t.pulse += dt * 4;
      if (t.life <= 0) {
        targets.splice(i, 1);
        combo = 0;
        lives -= 1;
        playMiss();
        if (lives <= 0) {
          lives = 0;
          gameState = STATE.GAME_OVER;
          return;
        }
        spawnTarget();
      }
    }

    while (targets.length < lvl.maxTargets) {
      spawnTarget();
    }
  }

  // Background: Coastal Lighthouse, Moonlight, Distant Islands, Rocky Shores & Ocean
  function drawCoastalBackground() {
    // Atmospheric night sky
    const skyGrad = ctx.createLinearGradient(0, 0, 0, HORIZON_Y);
    skyGrad.addColorStop(0, "#020611");
    skyGrad.addColorStop(0.5, "#081733");
    skyGrad.addColorStop(0.85, "#13315c");
    skyGrad.addColorStop(1, "#1e4473");
    ctx.fillStyle = skyGrad;
    ctx.fillRect(0, 0, LOGICAL_WIDTH, HORIZON_Y);

    // Twinkling stars
    for (const s of bgStars) {
      const alpha = 0.28 + 0.72 * Math.abs(Math.sin(elapsedTime * s.speed + s.phase));
      ctx.fillStyle = `rgba(225, 240, 255, ${alpha.toFixed(2)})`;
      ctx.beginPath();
      ctx.arc(s.x, s.y, s.r, 0, Math.PI * 2);
      ctx.fill();
    }

    // Moon & atmospheric halo
    const moonX = 1040;
    const moonY = 125;
    const moonHalo = ctx.createRadialGradient(moonX, moonY, 18, moonX, moonY, 170);
    moonHalo.addColorStop(0, "rgba(220, 238, 255, 0.35)");
    moonHalo.addColorStop(0.4, "rgba(140, 190, 245, 0.12)");
    moonHalo.addColorStop(1, "rgba(20, 50, 95, 0)");
    ctx.fillStyle = moonHalo;
    ctx.beginPath();
    ctx.arc(moonX, moonY, 170, 0, Math.PI * 2);
    ctx.fill();

    ctx.fillStyle = "#eef6ff";
    ctx.beginPath();
    ctx.arc(moonX, moonY, 32, 0, Math.PI * 2);
    ctx.fill();

    // Subtle horizon mist
    const mistGrad = ctx.createLinearGradient(0, HORIZON_Y - 70, 0, HORIZON_Y);
    mistGrad.addColorStop(0, "rgba(30, 68, 115, 0)");
    mistGrad.addColorStop(1, "rgba(110, 165, 220, 0.16)");
    ctx.fillStyle = mistGrad;
    ctx.fillRect(0, HORIZON_Y - 70, LOGICAL_WIDTH, 70);

    // Distant islands silhouette
    ctx.fillStyle = "#0b1e38";
    ctx.beginPath();
    ctx.moveTo(420, HORIZON_Y);
    ctx.quadraticCurveTo(510, HORIZON_Y - 38, 610, HORIZON_Y - 12);
    ctx.quadraticCurveTo(680, HORIZON_Y - 26, 750, HORIZON_Y);
    ctx.closePath();
    ctx.fill();

    ctx.fillStyle = "#08172e";
    ctx.beginPath();
    ctx.moveTo(890, HORIZON_Y);
    ctx.quadraticCurveTo(985, HORIZON_Y - 46, 1085, HORIZON_Y - 16);
    ctx.quadraticCurveTo(1165, HORIZON_Y - 30, 1235, HORIZON_Y);
    ctx.closePath();
    ctx.fill();

    // Lighthouse coordinates (left coastal cliff)
    const lhX = 165;
    const lhTopY = 290;

    // Animated rotating Fresnel lighthouse beams (additive volumetric gradients)
    ctx.save();
    ctx.translate(lhX, lhTopY);
    ctx.globalCompositeOperation = "lighter";
    const sweep = Math.sin(lighthouseAngle) * 0.62;
    for (const dir of [sweep, sweep + Math.PI]) {
      const beamLen = 1220;
      const spread = 0.13 + lighthouseFlash * 0.04;
      const grad = ctx.createRadialGradient(0, 0, 8, 0, 0, beamLen);
      grad.addColorStop(0, `rgba(255, 240, 175, ${(0.45 + lighthouseFlash * 0.25).toFixed(2)})`);
      grad.addColorStop(0.35, "rgba(255, 220, 120, 0.14)");
      grad.addColorStop(0.75, "rgba(130, 200, 255, 0.04)");
      grad.addColorStop(1, "rgba(120, 200, 255, 0)");

      ctx.fillStyle = grad;
      ctx.beginPath();
      ctx.moveTo(0, 0);
      ctx.arc(0, 0, beamLen, dir - spread, dir + spread);
      ctx.closePath();
      ctx.fill();
    }
    ctx.restore();

    // Rocky coastal cliff (left)
    ctx.fillStyle = "#081220";
    ctx.beginPath();
    ctx.moveTo(0, HORIZON_Y + 6);
    ctx.lineTo(0, HORIZON_Y - 82);
    ctx.lineTo(65, HORIZON_Y - 102);
    ctx.lineTo(135, HORIZON_Y - 94);
    ctx.lineTo(225, HORIZON_Y - 84);
    ctx.lineTo(310, HORIZON_Y + 6);
    ctx.closePath();
    ctx.fill();

    // Secondary rocky shore outcrop (right)
    ctx.fillStyle = "#07101d";
    ctx.beginPath();
    ctx.moveTo(1090, HORIZON_Y + 8);
    ctx.lineTo(1165, HORIZON_Y - 26);
    ctx.lineTo(1235, HORIZON_Y - 38);
    ctx.lineTo(1280, HORIZON_Y - 22);
    ctx.lineTo(1280, HORIZON_Y + 8);
    ctx.closePath();
    ctx.fill();

    // Lighthouse tower
    ctx.fillStyle = "#dbe4ee";
    ctx.beginPath();
    ctx.moveTo(lhX - 22, HORIZON_Y - 88);
    ctx.lineTo(lhX - 14, lhTopY + 22);
    ctx.lineTo(lhX + 14, lhTopY + 22);
    ctx.lineTo(lhX + 22, HORIZON_Y - 88);
    ctx.closePath();
    ctx.fill();

    // Red maritime stripe
    ctx.fillStyle = "#c93b3b";
    ctx.beginPath();
    ctx.moveTo(lhX - 18, lhTopY + 95);
    ctx.lineTo(lhX - 16, lhTopY + 55);
    ctx.lineTo(lhX + 16, lhTopY + 55);
    ctx.lineTo(lhX + 18, lhTopY + 95);
    ctx.closePath();
    ctx.fill();

    // Gallery deck & lantern room with rotating beacon-prism
    ctx.fillStyle = "#1b2838";
    ctx.fillRect(lhX - 19, lhTopY + 14, 38, 9);
    ctx.fillStyle = "#ffe58f";
    ctx.fillRect(lhX - 11, lhTopY - 6, 22, 20);

    // Beacon-prism core glow
    const prismGlow = ctx.createRadialGradient(lhX, lhTopY + 4, 2, lhX, lhTopY + 4, 36);
    prismGlow.addColorStop(0, "rgba(255, 250, 210, 0.95)");
    prismGlow.addColorStop(0.4, "rgba(255, 215, 110, 0.4)");
    prismGlow.addColorStop(1, "rgba(255, 215, 110, 0)");
    ctx.fillStyle = prismGlow;
    ctx.beginPath();
    ctx.arc(lhX, lhTopY + 4, 36, 0, Math.PI * 2);
    ctx.fill();

    // Lighthouse cap
    ctx.fillStyle = "#1b2838";
    ctx.beginPath();
    ctx.moveTo(lhX - 16, lhTopY - 6);
    ctx.lineTo(lhX, lhTopY - 25);
    ctx.lineTo(lhX + 16, lhTopY - 6);
    ctx.closePath();
    ctx.fill();

    // Deep blue ocean gradient
    const seaGrad = ctx.createLinearGradient(0, HORIZON_Y, 0, LOGICAL_HEIGHT);
    seaGrad.addColorStop(0, "#0b2748");
    seaGrad.addColorStop(0.5, "#06172e");
    seaGrad.addColorStop(1, "#020812");
    ctx.fillStyle = seaGrad;
    ctx.fillRect(0, HORIZON_Y, LOGICAL_WIDTH, LOGICAL_HEIGHT - HORIZON_Y);

    // Spotlight illumination on the ocean surface from lighthouse beam
    const beamOceanX = lhX + 360 + Math.sin(lighthouseAngle) * 320;
    const spotGrad = ctx.createRadialGradient(beamOceanX, HORIZON_Y + 45, 10, beamOceanX, HORIZON_Y + 45, 240);
    spotGrad.addColorStop(0, "rgba(255, 230, 145, 0.22)");
    spotGrad.addColorStop(0.5, "rgba(140, 205, 255, 0.08)");
    spotGrad.addColorStop(1, "rgba(10, 30, 60, 0)");
    ctx.fillStyle = spotGrad;
    ctx.fillRect(0, HORIZON_Y, LOGICAL_WIDTH, LOGICAL_HEIGHT - HORIZON_Y);

    // Shimmering moonlight reflection on water
    for (let i = 0; i < 8; i++) {
      const ry = HORIZON_Y + 14 + i * 18;
      const rw = 90 - i * 6 + Math.sin(elapsedTime * 2 + i) * 14;
      const rx = moonX - rw / 2 + Math.sin(elapsedTime * 1.4 + i * 0.8) * 10;
      ctx.fillStyle = `rgba(220, 240, 255, ${(0.22 - i * 0.022).toFixed(3)})`;
      ctx.fillRect(rx, ry, rw, 3);
    }

    // Animated ocean waves
    for (let row = 0; row < 5; row++) {
      const baseY = HORIZON_Y + 20 + row * 28;
      ctx.strokeStyle = `rgba(135, 205, 255, ${(0.24 - row * 0.03).toFixed(2)})`;
      ctx.lineWidth = 2;
      ctx.beginPath();
      for (let x = 0; x <= LOGICAL_WIDTH; x += 24) {
        const waveY = baseY + Math.sin(x * 0.015 + elapsedTime * (1.1 + row * 0.25) + row) * 5;
        if (x === 0) ctx.moveTo(x, waveY);
        else ctx.lineTo(x, waveY);
      }
      ctx.stroke();
    }

    // Horizon line
    ctx.strokeStyle = "rgba(170, 215, 255, 0.35)";
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.moveTo(0, HORIZON_Y);
    ctx.lineTo(LOGICAL_WIDTH, HORIZON_Y);
    ctx.stroke();
  }

  function drawShoals() {
    for (const sh of shoals) {
      const bob = Math.sin(sh.phase) * 2.5;
      ctx.save();
      ctx.translate(sh.x, sh.y + bob);

      // Animated foam ring around shoal
      ctx.strokeStyle = "rgba(180, 230, 255, 0.35)";
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.ellipse(0, 2, sh.rx + 8, sh.ry + 4, 0, 0, Math.PI * 2);
      ctx.stroke();

      // Rocky shoal body
      ctx.fillStyle = "#16293d";
      ctx.strokeStyle = "#d4af37";
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.ellipse(0, 0, sh.rx, sh.ry, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();

      ctx.restore();
    }
  }

  function drawSeaLaneSystem() {
    const lhX = 165;
    const lhTopY = 294;
    const m1 = horizonMirrors[0];
    const m2 = horizonMirrors[1];
    const { m1Ok, m2Ok, valid } = getSeaLaneStatus();

    ctx.save();
    ctx.globalCompositeOperation = "lighter";

    // Segment 1: Lighthouse -> Mirror 1
    ctx.strokeStyle = valid ? "rgba(92, 255, 176, 0.75)" : "rgba(123, 224, 255, 0.45)";
    ctx.lineWidth = valid ? 5 : 3;
    ctx.beginPath();
    ctx.moveTo(lhX, lhTopY);
    ctx.lineTo(m1.x, m1.y);
    ctx.stroke();

    // Segment 2: Mirror 1 -> Mirror 2
    ctx.strokeStyle = m1Ok
      ? valid
        ? "rgba(92, 255, 176, 0.85)"
        : "rgba(255, 216, 107, 0.65)"
      : "rgba(255, 107, 107, 0.3)";
    ctx.lineWidth = m1Ok ? 4 : 2;
    ctx.beginPath();
    ctx.moveTo(m1.x, m1.y);
    ctx.lineTo(m2.x, m2.y);
    ctx.stroke();

    // Segment 3: Mirror 2 -> Destination
    ctx.strokeStyle =
      m1Ok && m2Ok ? "rgba(92, 255, 176, 0.9)" : "rgba(255, 107, 107, 0.3)";
    ctx.lineWidth = m1Ok && m2Ok ? 5 : 2;
    ctx.beginPath();
    ctx.moveTo(m2.x, m2.y);
    ctx.lineTo(DESTINATION.x, DESTINATION.y);
    ctx.stroke();

    ctx.restore();

    // Destination Harbor Beacon
    ctx.save();
    ctx.translate(DESTINATION.x, DESTINATION.y);
    ctx.fillStyle = valid ? "#5cffb0" : "#ff8e72";
    ctx.beginPath();
    ctx.arc(0, 0, 12, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = "#ffd86b";
    ctx.lineWidth = 2;
    ctx.stroke();

    ctx.textAlign = "center";
    ctx.fillStyle = valid ? "#5cffb0" : "#cde0f5";
    ctx.font = "bold 12px system-ui, sans-serif";
    ctx.fillText(valid ? "SAFE LANE" : "HARBOR", 0, -20);
    ctx.restore();
  }

  function drawHorizonMirrors() {
    const lhX = 165;
    const lhTopY = 290;

    for (const m of horizonMirrors) {
      // Optical link from lighthouse beacon to horizon mirror
      ctx.save();
      ctx.strokeStyle = "rgba(123, 224, 255, 0.22)";
      ctx.setLineDash([6, 8]);
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.moveTo(lhX, lhTopY + 4);
      ctx.lineTo(m.x, m.y);
      ctx.stroke();
      ctx.restore();

      // Reflected beacon ray from mirror
      ctx.save();
      ctx.translate(m.x, m.y);
      ctx.globalCompositeOperation = "lighter";
      const rayLen = 280;
      const rx = Math.cos(m.angle) * rayLen;
      const ry = Math.sin(m.angle) * rayLen;
      const rayGrad = ctx.createLinearGradient(0, 0, rx, ry);
      rayGrad.addColorStop(0, "rgba(123, 224, 255, 0.55)");
      rayGrad.addColorStop(1, "rgba(123, 224, 255, 0)");
      ctx.strokeStyle = rayGrad;
      ctx.lineWidth = 4;
      ctx.beginPath();
      ctx.moveTo(0, 0);
      ctx.lineTo(rx, ry);
      ctx.stroke();
      ctx.restore();

      // Mirror housing & futuristic nautical glass
      ctx.save();
      ctx.translate(m.x, m.y);

      // Immediate visual feedback ring when actively rotating
      const isMirrorActive =
        draggingMirror === m ||
        (m.id === 1 && (keys.m1Left || keys.m1Right)) ||
        (m.id === 2 && (keys.m2Left || keys.m2Right));

      ctx.strokeStyle = isMirrorActive ? "#7be0ff" : "rgba(212, 175, 55, 0.45)";
      ctx.lineWidth = isMirrorActive ? 3 : 1.5;
      ctx.beginPath();
      ctx.arc(0, 0, m.radius + 10, 0, Math.PI * 2);
      ctx.stroke();

      // Rotating mirror plate
      ctx.save();
      ctx.rotate(m.angle);
      ctx.fillStyle = "#10243e";
      ctx.strokeStyle = "#d4af37";
      ctx.lineWidth = 3;
      ctx.beginPath();
      ctx.roundRect(-8, -m.radius, 16, m.radius * 2, 6);
      ctx.fill();
      ctx.stroke();

      // Reflective cyan Fresnel surface
      ctx.fillStyle = "#7be0ff";
      ctx.fillRect(3, -m.radius + 4, 4, m.radius * 2 - 8);

      // Rotation handle
      const handleDist = m.radius + 16;
      ctx.strokeStyle = "#ffd86b";
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.moveTo(0, 0);
      ctx.lineTo(handleDist, 0);
      ctx.stroke();

      ctx.fillStyle = draggingMirror === m ? "#ffffff" : "#ffd86b";
      ctx.beginPath();
      ctx.arc(handleDist, 0, 6, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();

      // Angle readout label
      const deg = Math.round((m.angle * 180) / Math.PI);
      ctx.fillStyle = "rgba(6, 14, 28, 0.85)";
      ctx.fillRect(-34, m.radius + 16, 68, 22);
      ctx.strokeStyle = "rgba(123, 224, 255, 0.5)";
      ctx.lineWidth = 1;
      ctx.strokeRect(-34, m.radius + 16, 68, 22);

      ctx.textAlign = "center";
      ctx.fillStyle = "#7be0ff";
      ctx.font = "bold 12px system-ui, sans-serif";
      ctx.fillText(`M${m.id}: ${deg}°`, 0, m.radius + 31);

      ctx.restore();
    }
  }

  function drawSextant() {
    ctx.save();
    ctx.translate(SEXTANT_X, SEXTANT_Y);

    ctx.strokeStyle = "#d4af37";
    ctx.lineWidth = 6;
    ctx.beginPath();
    ctx.arc(0, 0, 88, MIN_ANGLE, MAX_ANGLE);
    ctx.stroke();

    ctx.strokeStyle = "rgba(255, 225, 130, 0.65)";
    ctx.lineWidth = 1.5;
    for (let i = 0; i <= 12; i++) {
      const a = MIN_ANGLE + (i / 12) * (MAX_ANGLE - MIN_ANGLE);
      const r1 = 80;
      const r2 = i % 3 === 0 ? 96 : 90;
      ctx.beginPath();
      ctx.moveTo(Math.cos(a) * r1, Math.sin(a) * r1);
      ctx.lineTo(Math.cos(a) * r2, Math.sin(a) * r2);
      ctx.stroke();
    }

    const beamLen = 680;
    const bx = Math.cos(armAngle) * beamLen;
    const by = Math.sin(armAngle) * beamLen;
    const beamGrad = ctx.createLinearGradient(0, 0, bx, by);
    const baseAlpha = 0.28 + beamPulse * 0.55;
    beamGrad.addColorStop(0, `rgba(255, 224, 120, ${baseAlpha})`);
    beamGrad.addColorStop(1, "rgba(100, 210, 255, 0)");

    ctx.strokeStyle = beamGrad;
    ctx.lineWidth = 3 + beamPulse * 8;
    ctx.beginPath();
    ctx.moveTo(0, 0);
    ctx.lineTo(bx, by);
    ctx.stroke();

    ctx.strokeStyle = "#f0c95c";
    ctx.lineWidth = 5;
    ctx.beginPath();
    ctx.moveTo(0, 0);
    ctx.lineTo(Math.cos(armAngle) * 105, Math.sin(armAngle) * 105);
    ctx.stroke();

    ctx.fillStyle = "#7be0ff";
    ctx.beginPath();
    ctx.arc(0, 0, 12, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = "#d4af37";
    ctx.lineWidth = 3;
    ctx.stroke();

    ctx.restore();
  }

  function drawTargets() {
    for (const t of targets) {
      const lifeRatio = Math.max(0, t.life / t.maxLife);
      const glow = 16 + Math.sin(t.pulse) * 4;
      ctx.strokeStyle = `rgba(123, 224, 255, ${(0.4 + 0.4 * lifeRatio).toFixed(2)})`;
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.arc(t.x, t.y, glow, 0, Math.PI * 2);
      ctx.stroke();

      ctx.fillStyle = "#ffe27a";
      ctx.beginPath();
      ctx.arc(t.x, t.y, 6, 0, Math.PI * 2);
      ctx.fill();
    }
  }

  function drawParticles() {
    for (const p of particles) {
      ctx.globalAlpha = Math.max(0, p.life / p.maxLife);
      ctx.fillStyle = p.color;
      ctx.beginPath();
      ctx.arc(p.x, p.y, p.r, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.globalAlpha = 1;
  }

  function drawButton(btn) {
    const hovered = isPointInRect(pointer.x, pointer.y, btn);
    ctx.save();

    if (btn.selected) {
      ctx.fillStyle = hovered ? "rgba(212, 175, 55, 0.35)" : "rgba(212, 175, 55, 0.22)";
      ctx.strokeStyle = "#ffd86b";
    } else if (btn.primary) {
      ctx.fillStyle = hovered ? "rgba(212, 175, 55, 0.95)" : "rgba(212, 175, 55, 0.82)";
      ctx.strokeStyle = "#ffe999";
    } else {
      ctx.fillStyle = hovered ? "rgba(24, 52, 92, 0.9)" : "rgba(10, 24, 48, 0.78)";
      ctx.strokeStyle = hovered ? "#7be0ff" : "rgba(212, 175, 55, 0.45)";
    }

    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.roundRect(btn.x, btn.y, btn.w, btn.h, 10);
    ctx.fill();
    ctx.stroke();

    ctx.textAlign = "center";
    ctx.fillStyle = btn.primary ? "#071121" : "#e8eef7";
    ctx.font = "bold 20px system-ui, sans-serif";
    const textY = btn.sub ? btn.y + 30 : btn.y + btn.h / 2 + 7;
    ctx.fillText(btn.label, btn.x + btn.w / 2, textY);

    if (btn.sub) {
      ctx.fillStyle = "#a9c7e8";
      ctx.font = "15px system-ui, sans-serif";
      ctx.fillText(btn.sub, btn.x + btn.w / 2, btn.y + 56);
    }

    ctx.restore();
  }

  function drawMainMenu() {
    ctx.textAlign = "center";
    ctx.fillStyle = "#ffd86b";
    ctx.font = "bold 64px system-ui, sans-serif";
    ctx.fillText("FRESNEL SEXTANT", LOGICAL_WIDTH / 2, 185);

    ctx.fillStyle = "#a9c7e8";
    ctx.font = "20px system-ui, sans-serif";
    ctx.fillText("Celestial Optics & Maritime Navigation", LOGICAL_WIDTH / 2, 230);

    for (const btn of getMenuButtons()) {
      drawButton(btn);
    }
  }

  function drawInstructions() {
    ctx.fillStyle = "rgba(6, 14, 28, 0.84)";
    ctx.strokeStyle = "rgba(212, 175, 55, 0.5)";
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.roundRect(260, 140, 760, 380, 14);
    ctx.fill();
    ctx.stroke();

    ctx.textAlign = "center";
    ctx.fillStyle = "#ffd86b";
    ctx.font = "bold 36px system-ui, sans-serif";
    ctx.fillText("INSTRUCTIONS", LOGICAL_WIDTH / 2, 205);

    const lines = [
      "1. Move your Mouse (or press A / D, Left / Right) to aim the Sextant arm.",
      "2. Align the golden Fresnel beam with glowing celestial stars.",
      "3. Click or press Space to lock a celestial fix and build your combo.",
      "4. Each fix adds +1.5s to your voyage timer. Don't let time run out!",
    ];

    ctx.textAlign = "left";
    ctx.fillStyle = "#d9e8f7";
    ctx.font = "20px system-ui, sans-serif";
    lines.forEach((line, i) => {
      ctx.fillText(line, 310, 275 + i * 52);
    });

    drawButton(getBackButton());
  }

  function drawLevelSelection() {
    ctx.textAlign = "center";
    ctx.fillStyle = "#ffd86b";
    ctx.font = "bold 42px system-ui, sans-serif";
    ctx.fillText("SELECT VOYAGE", LOGICAL_WIDTH / 2, 175);

    for (const btn of getLevelButtons()) {
      drawButton(btn);
    }
  }

  function drawHUD() {
    if (seaLaneCooldown > 0) seaLaneCooldown = Math.max(0, seaLaneCooldown - dt);

    // Check safe sea-lane alignment
    const lane = getSeaLaneStatus();
    if (tutorialActive) {
      if (tutorialStep === 1 && lane.m1Ok) {
        tutorialStep = 2;
      } else if (tutorialStep === 2 && lane.valid) {
        tutorialActive = false;
      }
    }
    if (lane.valid && !seaLaneAligned && seaLaneCooldown <= 0) {
      seaLaneAligned = true;
      seaLaneCooldown = 2.0;
      routeFixes += 1;
      score += 250;
      if (score > bestScore) bestScore = score;
      spawnParticles(DESTINATION.x, DESTINATION.y, "#5cffb0", 26);
      playHit(combo + 2);
      if (routeFixes >= routeGoal) {
        if (selectedLevel + 1 < LEVELS.length && unlockedLevel < selectedLevel + 1) {
          unlockedLevel = selectedLevel + 1;
        }
        changeState(STATE.LEVEL_COMPLETE);
        return;
      }
    } else if (!lane.valid) {
      seaLaneAligned = false;
    }

    const lvl = LEVELS[selectedLevel];
    const mirrorDeg = (((armAngle - MIN_ANGLE) / (MAX_ANGLE - MIN_ANGLE)) * 120).toFixed(1);
    const routePct = Math.min(100, Math.round((routeFixes / routeGoal) * 100));
    const fogPct = Math.round(fogIntensity * 100);

    // Left nautical telemetry panel
    ctx.fillStyle = "rgba(6, 14, 28, 0.8)";
    ctx.strokeStyle = "rgba(212, 175, 55, 0.5)";
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.roundRect(18, 16, 330, 108, 10);
    ctx.fill();
    ctx.stroke();

    ctx.textAlign = "left";
    ctx.fillStyle = "#ffd86b";
    ctx.font = "bold 15px system-ui, sans-serif";
    ctx.fillText(`LVL ${selectedLevel + 1}: ${lvl.name.toUpperCase()}`, 32, 40);

    ctx.fillStyle = "#e8eef7";
    ctx.font = "bold 18px system-ui, sans-serif";
    ctx.fillText(`SCORE: ${score}  (x${combo})`, 32, 66);

    ctx.fillStyle = "#7be0ff";
    ctx.font = "15px system-ui, sans-serif";
    ctx.fillText(`MIRROR: ${mirrorDeg}°   •   FOG: ${fogPct}%`, 32, 90);

    // Lives indicator
    ctx.fillStyle = "#ff7b7b";
    ctx.font = "16px system-ui, sans-serif";
    const hearts = "♥ ".repeat(lives) + "♡ ".repeat(Math.max(0, 3 - lives));
    ctx.fillText(`LIVES: ${hearts.trim()}`, 32, 112);

    // Center Safe Route Progress bar
    const barW = 300;
    const barX = LOGICAL_WIDTH / 2 - barW / 2;
    ctx.fillStyle = "rgba(6, 14, 28, 0.8)";
    ctx.strokeStyle = "rgba(212, 175, 55, 0.5)";
    ctx.beginPath();
    ctx.roundRect(barX - 16, 16, barW + 32, 54, 10);
    ctx.fill();
    ctx.stroke();

    ctx.textAlign = "center";
    ctx.fillStyle = "#cde0f5";
    ctx.font = "bold 14px system-ui, sans-serif";
    ctx.fillText(`SAFE ROUTE: ${routeFixes}/${routeGoal} (${routePct}%)`, LOGICAL_WIDTH / 2, 36);

    ctx.fillStyle = "rgba(255, 255, 255, 0.12)";
    ctx.fillRect(barX, 46, barW, 10);
    ctx.fillStyle = "#ffd86b";
    ctx.fillRect(barX, 46, (barW * routePct) / 100, 10);

    // Right panel: Timer + Pause / Restart buttons
    ctx.fillStyle = "rgba(6, 14, 28, 0.8)";
    ctx.strokeStyle = "rgba(212, 175, 55, 0.5)";
    ctx.beginPath();
    ctx.roundRect(LOGICAL_WIDTH - 232, 12, 218, 92, 10);
    ctx.fill();
    ctx.stroke();

    for (const btn of getHudButtons()) {
      const hovered = isPointInRect(pointer.x, pointer.y, btn);
      ctx.fillStyle = hovered ? "rgba(212, 175, 55, 0.35)" : "rgba(18, 40, 74, 0.85)";
      ctx.strokeStyle = hovered ? "#ffd86b" : "rgba(212, 175, 55, 0.45)";
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.roundRect(btn.x, btn.y, btn.w, btn.h, 6);
      ctx.fill();
      ctx.stroke();

      ctx.fillStyle = "#e8eef7";
      ctx.font = "bold 13px system-ui, sans-serif";
      ctx.textAlign = "center";
      ctx.fillText(btn.label, btn.x + btn.w / 2, btn.y + 23);
    }

    ctx.fillStyle = timeRemaining <= 10 ? "#ff6b6b" : "#7be0ff";
    ctx.font = "bold 22px system-ui, sans-serif";
    ctx.textAlign = "center";
    ctx.fillText(`TIME: ${Math.ceil(timeRemaining)}s`, LOGICAL_WIDTH - 123, 88);

    // Interactive tutorial banner
    if (tutorialActive) {
      const steps = [
        "STEP 1/3: Click the Lighthouse lantern room to boost the Fresnel beacon.",
        "STEP 2/3: Rotate Mirror 1 (A/D or drag) until the beam points to Mirror 2.",
        "STEP 3/3: Rotate Mirror 2 (←/→ or drag) to align the green Safe Lane to the Harbor!",
      ];
      ctx.fillStyle = "rgba(8, 22, 44, 0.9)";
      ctx.strokeStyle = "#7be0ff";
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.roundRect(LOGICAL_WIDTH / 2 - 330, 84, 660, 56, 10);
      ctx.fill();
      ctx.stroke();

      ctx.textAlign = "center";
      ctx.fillStyle = "#ffd86b";
      ctx.font = "bold 15px system-ui, sans-serif";
      ctx.fillText(steps[tutorialStep], LOGICAL_WIDTH / 2, 117);
    }

    // Simple introductory hint on Level 1
    if (selectedLevel === 0) {
      ctx.fillStyle = "rgba(6, 14, 28, 0.72)";
      ctx.beginPath();
      ctx.roundRect(LOGICAL_WIDTH / 2 - 310, LOGICAL_HEIGHT - 44, 620, 30, 8);
      ctx.fill();
      ctx.fillStyle = "#cde0f5";
      ctx.font = "14px system-ui, sans-serif";
      ctx.textAlign = "center";
      ctx.fillText(
        "Tip: Rotate M1 (A/D) & M2 (←/→) or drag mirrors to align the Safe Lane to the Harbor",
        LOGICAL_WIDTH / 2,
        LOGICAL_HEIGHT - 24
      );
    }
  }

  function drawPaused() {
    ctx.fillStyle = "rgba(4, 9, 20, 0.78)";
    ctx.fillRect(0, 0, LOGICAL_WIDTH, LOGICAL_HEIGHT);

    ctx.textAlign = "center";
    ctx.fillStyle = "#ffd86b";
    ctx.font = "bold 52px system-ui, sans-serif";
    ctx.fillText("VOYAGE PAUSED", LOGICAL_WIDTH / 2, 250);

    for (const btn of getPausedButtons()) {
      drawButton(btn);
    }
  }

  function drawLevelComplete() {
    ctx.fillStyle = "rgba(4, 9, 20, 0.78)";
    ctx.fillRect(0, 0, LOGICAL_WIDTH, LOGICAL_HEIGHT);

    ctx.textAlign = "center";
    ctx.fillStyle = "#ffd86b";
    ctx.font = "bold 54px system-ui, sans-serif";
    ctx.fillText("SAFE ROUTE CHARTED!", LOGICAL_WIDTH / 2, 250);

    ctx.fillStyle = "#cde0f5";
    ctx.font = "24px system-ui, sans-serif";
    ctx.fillText(
      `${LEVELS[selectedLevel].name} Cleared  •  Score: ${score}`,
      LOGICAL_WIDTH / 2,
      315
    );

    for (const btn of getLevelCompleteButtons()) {
      drawButton(btn);
    }
  }

  function drawGameOver() {
    ctx.fillStyle = "rgba(4, 9, 20, 0.78)";
    ctx.fillRect(0, 0, LOGICAL_WIDTH, LOGICAL_HEIGHT);

    ctx.textAlign = "center";
    ctx.fillStyle = "#ffd86b";
    ctx.font = "bold 54px system-ui, sans-serif";
    ctx.fillText("VOYAGE COMPLETE", LOGICAL_WIDTH / 2, 290);

    ctx.fillStyle = "#cde0f5";
    ctx.font = "24px system-ui, sans-serif";
    ctx.fillText(`Final Score: ${score}   •   Best: ${bestScore}`, LOGICAL_WIDTH / 2, 355);

    for (const btn of getGameOverButtons()) {
      drawButton(btn);
    }
  }

  function render() {
    ctx.clearRect(0, 0, LOGICAL_WIDTH, LOGICAL_HEIGHT);

    drawCoastalBackground();
    drawShoals();
    drawSeaLaneSystem();
    drawHorizonMirrors();

    for (const m of horizonMirrors) {
      if (Math.hypot(pos.x - m.x, pos.y - m.y) <= m.radius + 22) {
        draggingMirror = m;
        playClick();
        return;
      }
    }

    const lhRect = { x: 140, y: 265, w: 50, h: 55 };
    if (isPointInRect(pos.x, pos.y, lhRect)) {
      lighthouseFast = !lighthouseFast;
      lighthouseFlash = 1.0;
      if (tutorialActive && tutorialStep === 0) {
        tutorialStep = 1;
      }
      playClick();
      return;
    }

    if (gameState === STATE.PLAYING) {
      drawTargets();
      drawSextant();
      drawParticles();
      if (fogIntensity > 0) {
        ctx.fillStyle = `rgba(180, 210, 235, ${(fogIntensity * 0.22).toFixed(3)})`;
        ctx.fillRect(0, 0, LOGICAL_WIDTH, LOGICAL_HEIGHT);
      }
      if (flashAlpha > 0) {
        ctx.fillStyle = `rgba(255, 230, 140, ${flashAlpha})`;
        ctx.fillRect(0, 0, LOGICAL_WIDTH, LOGICAL_HEIGHT);
      }
      drawHUD();
    } else if (gameState === STATE.PAUSED) {
      drawTargets();
      drawSextant();
      drawHUD();
      drawPaused();
    } else if (gameState === STATE.MENU) {
      drawMainMenu();
    } else if (gameState === STATE.INSTRUCTIONS) {
      drawInstructions();
    } else if (gameState === STATE.LEVELS) {
      drawLevelSelection();
    } else if (gameState === STATE.LEVEL_COMPLETE) {
      drawLevelComplete();
    } else if (gameState === STATE.GAME_OVER) {
      drawGameOver();
    }

    if (transitionAlpha > 0) {
      ctx.fillStyle = `rgba(2, 6, 17, ${transitionAlpha.toFixed(3)})`;
      ctx.fillRect(0, 0, LOGICAL_WIDTH, LOGICAL_HEIGHT);
    }
  }

  function gameLoop(timestamp) {
    if (!lastTime) lastTime = timestamp;
    const dt = Math.min((timestamp - lastTime) / 1000, 0.05);
    lastTime = timestamp;

    update(dt);
    render();
    requestAnimationFrame(gameLoop);
  }

  initBgStars();
  requestAnimationFrame(gameLoop);
})();
