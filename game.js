(() => {
  "use strict";

  const LOGICAL_WIDTH = 1280;
  const LOGICAL_HEIGHT = 720;
  const HORIZON_Y = 560;
  const SEXTANT_X = 640;
  const SEXTANT_Y = HORIZON_Y - 12;

  const canvas = document.getElementById("gameCanvas");
  const ctx = canvas.getContext("2d");

  // Ensure logical resolution is 1280x720
  canvas.width = LOGICAL_WIDTH;
  canvas.height = LOGICAL_HEIGHT;

  // Game state
  const STATE = {
    TITLE: "title",
    PLAYING: "playing",
    GAME_OVER: "gameover",
  };

  let gameState = STATE.TITLE;
  let lastTime = 0;
  let elapsedTime = 0;

  // Player / Sextant state
  let armAngle = -Math.PI / 2; // Straight up
  const MIN_ANGLE = -Math.PI + 0.18;
  const MAX_ANGLE = -0.18;
  const KEY_ROTATE_SPEED = 1.85; // radians per second

  // Input state
  const keys = {
    left: false,
    right: false,
  };

  // Gameplay metrics
  let score = 0;
  let combo = 0;
  let bestScore = 0;
  let timeRemaining = 60;
  let flashAlpha = 0;
  let beamPulse = 0;

  // Background stars & targets
  const bgStars = [];
  const targets = [];
  const particles = [];

  function initBgStars() {
    bgStars.length = 0;
    for (let i = 0; i < 140; i++) {
      bgStars.push({
        x: Math.random() * LOGICAL_WIDTH,
        y: Math.random() * (HORIZON_Y - 30),
        r: Math.random() * 1.6 + 0.4,
        phase: Math.random() * Math.PI * 2,
        speed: Math.random() * 2 + 1,
      });
    }
  }

  function spawnTarget() {
    const angle = MIN_ANGLE + 0.15 + Math.random() * (MAX_ANGLE - MIN_ANGLE - 0.3);
    const dist = 210 + Math.random() * 240;
    const x = SEXTANT_X + Math.cos(angle) * dist;
    const y = SEXTANT_Y + Math.sin(angle) * dist;

    // Keep within sky bounds
    if (y < 60 || y > HORIZON_Y - 70 || x < 80 || x > LOGICAL_WIDTH - 80) {
      return spawnTarget();
    }

    targets.push({
      x,
      y,
      angle,
      dist,
      radius: 14,
      life: 7.5,
      maxLife: 7.5,
      pulse: Math.random() * Math.PI * 2,
    });
  }

  function spawnParticles(x, y, color, count = 18) {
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

  function resetGame() {
    score = 0;
    combo = 0;
    timeRemaining = 60;
    armAngle = -Math.PI / 2;
    targets.length = 0;
    particles.length = 0;
    flashAlpha = 0;
    beamPulse = 0;

    for (let i = 0; i < 3; i++) {
      spawnTarget();
    }
    gameState = STATE.PLAYING;
  }

  function fireSextantPulse() {
    if (gameState !== STATE.PLAYING) return;

    beamPulse = 1.0;
    const tolerance = 0.085; // ~4.8 degrees
    let hitIndex = -1;

    for (let i = 0; i < targets.length; i++) {
      const t = targets[i];
      const diff = Math.abs(armAngle - t.angle);
      if (diff <= tolerance) {
        hitIndex = i;
        break;
      }
    }

    if (hitIndex !== -1) {
      const hit = targets[hitIndex];
      combo += 1;
      const points = 100 * combo;
      score += points;
      if (score > bestScore) bestScore = score;
      timeRemaining = Math.min(60, timeRemaining + 1.5);
      flashAlpha = 0.25;
      spawnParticles(hit.x, hit.y, "#ffd86b", 24);
      targets.splice(hitIndex, 1);
      spawnTarget();
    } else {
      combo = 0;
    }
  }

  // Convert client pointer coordinates to logical 1280x720 canvas coordinates
  function getCanvasCoords(clientX, clientY) {
    const rect = canvas.getBoundingClientRect();
    const scaleX = LOGICAL_WIDTH / rect.width;
    const scaleY = LOGICAL_HEIGHT / rect.height;
    return {
      x: (clientX - rect.left) * scaleX,
      y: (clientY - rect.top) * scaleY,
    };
  }

  // Event Listeners
  canvas.addEventListener("mousemove", (e) => {
    if (gameState !== STATE.PLAYING) return;
    const pos = getCanvasCoords(e.clientX, e.clientY);
    const dx = pos.x - SEXTANT_X;
    const dy = pos.y - SEXTANT_Y;
    if (dy < -10) {
      const angle = Math.atan2(dy, dx);
      armAngle = Math.max(MIN_ANGLE, Math.min(MAX_ANGLE, angle));
    }
  });

  canvas.addEventListener("mousedown", () => {
    if (gameState === STATE.TITLE || gameState === STATE.GAME_OVER) {
      resetGame();
    } else if (gameState === STATE.PLAYING) {
      fireSextantPulse();
    }
  });

  window.addEventListener("keydown", (e) => {
    if (e.code === "ArrowLeft" || e.code === "KeyA") {
      keys.left = true;
    } else if (e.code === "ArrowRight" || e.code === "KeyD") {
      keys.right = true;
    } else if (e.code === "Space" || e.code === "Enter") {
      e.preventDefault();
      if (gameState === STATE.TITLE || gameState === STATE.GAME_OVER) {
        resetGame();
      } else if (gameState === STATE.PLAYING) {
        fireSextantPulse();
      }
    }
  });

  window.addEventListener("keyup", (e) => {
    if (e.code === "ArrowLeft" || e.code === "KeyA") {
      keys.left = false;
    } else if (e.code === "ArrowRight" || e.code === "KeyD") {
      keys.right = false;
    }
  });

  // Update loop
  function update(dt) {
    elapsedTime += dt;

    if (flashAlpha > 0) {
      flashAlpha = Math.max(0, flashAlpha - dt * 1.2);
    }
    if (beamPulse > 0) {
      beamPulse = Math.max(0, beamPulse - dt * 3.5);
    }

    // Update particles
    for (let i = particles.length - 1; i >= 0; i--) {
      const p = particles[i];
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      p.life -= dt;
      if (p.life <= 0) {
        particles.splice(i, 1);
      }
    }

    if (gameState !== STATE.PLAYING) return;

    // Keyboard rotation
    if (keys.left) {
      armAngle = Math.max(MIN_ANGLE, armAngle - KEY_ROTATE_SPEED * dt);
    }
    if (keys.right) {
      armAngle = Math.min(MAX_ANGLE, armAngle + KEY_ROTATE_SPEED * dt);
    }

    // Timer
    timeRemaining -= dt;
    if (timeRemaining <= 0) {
      timeRemaining = 0;
      gameState = STATE.GAME_OVER;
      return;
    }

    // Update targets
    for (let i = targets.length - 1; i >= 0; i--) {
      const t = targets[i];
      t.life -= dt;
      t.pulse += dt * 4;
      if (t.life <= 0) {
        targets.splice(i, 1);
        combo = 0;
        spawnTarget();
      }
    }

    while (targets.length < 3) {
      spawnTarget();
    }
  }

  // Render helpers
  function drawSkyAndOcean() {
    // Night sky gradient
    const skyGrad = ctx.createLinearGradient(0, 0, 0, HORIZON_Y);
    skyGrad.addColorStop(0, "#040814");
    skyGrad.addColorStop(0.6, "#0b1a36");
    skyGrad.addColorStop(1, "#16335b");
    ctx.fillStyle = skyGrad;
    ctx.fillRect(0, 0, LOGICAL_WIDTH, HORIZON_Y);

    // Twinkling background stars
    for (const s of bgStars) {
      const alpha = 0.35 + 0.65 * Math.abs(Math.sin(elapsedTime * s.speed + s.phase));
      ctx.fillStyle = `rgba(220, 235, 255, ${alpha.toFixed(2)})`;
      ctx.beginPath();
      ctx.arc(s.x, s.y, s.r, 0, Math.PI * 2);
      ctx.fill();
    }

    // Ocean gradient
    const seaGrad = ctx.createLinearGradient(0, HORIZON_Y, 0, LOGICAL_HEIGHT);
    seaGrad.addColorStop(0, "#0b223d");
    seaGrad.addColorStop(1, "#030914");
    ctx.fillStyle = seaGrad;
    ctx.fillRect(0, HORIZON_Y, LOGICAL_WIDTH, LOGICAL_HEIGHT - HORIZON_Y);

    // Animated ocean waves
    ctx.strokeStyle = "rgba(120, 190, 255, 0.16)";
    ctx.lineWidth = 2;
    for (let row = 0; row < 4; row++) {
      const baseY = HORIZON_Y + 24 + row * 32;
      ctx.beginPath();
      for (let x = 0; x <= LOGICAL_WIDTH; x += 24) {
        const waveY = baseY + Math.sin(x * 0.015 + elapsedTime * (1.2 + row * 0.3) + row) * 5;
        if (x === 0) ctx.moveTo(x, waveY);
        else ctx.lineTo(x, waveY);
      }
      ctx.stroke();
    }

    // Horizon line
    ctx.strokeStyle = "rgba(160, 210, 255, 0.35)";
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.moveTo(0, HORIZON_Y);
    ctx.lineTo(LOGICAL_WIDTH, HORIZON_Y);
    ctx.stroke();
  }

  function drawSextant() {
    ctx.save();
    ctx.translate(SEXTANT_X, SEXTANT_Y);

    // Brass arc
    ctx.strokeStyle = "#d4af37";
    ctx.lineWidth = 6;
    ctx.beginPath();
    ctx.arc(0, 0, 88, MIN_ANGLE, MAX_ANGLE);
    ctx.stroke();

    // Degree tick marks
    ctx.strokeStyle = "rgba(255, 225, 130, 0.65)";
    ctx.lineWidth = 1.5;
    const steps = 12;
    for (let i = 0; i <= steps; i++) {
      const a = MIN_ANGLE + (i / steps) * (MAX_ANGLE - MIN_ANGLE);
      const r1 = 80;
      const r2 = i % 3 === 0 ? 96 : 90;
      ctx.beginPath();
      ctx.moveTo(Math.cos(a) * r1, Math.sin(a) * r1);
      ctx.lineTo(Math.cos(a) * r2, Math.sin(a) * r2);
      ctx.stroke();
    }

    // Optical Fresnel beam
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

    // Index arm
    ctx.strokeStyle = "#f0c95c";
    ctx.lineWidth = 5;
    ctx.beginPath();
    ctx.moveTo(0, 0);
    ctx.lineTo(Math.cos(armAngle) * 105, Math.sin(armAngle) * 105);
    ctx.stroke();

    // Fresnel lens core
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

      // Outer ring
      ctx.strokeStyle = `rgba(123, 224, 255, ${(0.4 + 0.4 * lifeRatio).toFixed(2)})`;
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.arc(t.x, t.y, glow, 0, Math.PI * 2);
      ctx.stroke();

      // Inner star
      ctx.fillStyle = "#ffe27a";
      ctx.beginPath();
      ctx.arc(t.x, t.y, 6, 0, Math.PI * 2);
      ctx.fill();
    }
  }

  function drawParticles() {
    for (const p of particles) {
      const alpha = Math.max(0, p.life / p.maxLife);
      ctx.globalAlpha = alpha;
      ctx.fillStyle = p.color;
      ctx.beginPath();
      ctx.arc(p.x, p.y, p.r, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.globalAlpha = 1;
  }

  function drawHUD() {
    ctx.fillStyle = "rgba(8, 16, 32, 0.72)";
    ctx.fillRect(20, 20, 240, 84);
    ctx.strokeStyle = "rgba(212, 175, 55, 0.4)";
    ctx.lineWidth = 1.5;
    ctx.strokeRect(20, 20, 240, 84);

    ctx.fillStyle = "#e8eef7";
    ctx.font = "bold 22px system-ui, sans-serif";
    ctx.textAlign = "left";
    ctx.fillText(`SCORE: ${score}`, 36, 52);

    ctx.fillStyle = "#ffd86b";
    ctx.font = "16px system-ui, sans-serif";
    ctx.fillText(`COMBO: x${combo}`, 36, 82);

    // Timer box
    ctx.fillStyle = "rgba(8, 16, 32, 0.72)";
    ctx.fillRect(LOGICAL_WIDTH - 200, 20, 180, 56);
    ctx.strokeStyle = "rgba(212, 175, 55, 0.4)";
    ctx.strokeRect(LOGICAL_WIDTH - 200, 20, 180, 56);

    ctx.fillStyle = timeRemaining <= 10 ? "#ff6b6b" : "#7be0ff";
    ctx.font = "bold 24px system-ui, sans-serif";
    ctx.textAlign = "center";
    ctx.fillText(`${Math.ceil(timeRemaining)}s`, LOGICAL_WIDTH - 110, 56);
  }

  function drawOverlay(title, subtitle, prompt) {
    ctx.fillStyle = "rgba(4, 9, 20, 0.76)";
    ctx.fillRect(0, 0, LOGICAL_WIDTH, LOGICAL_HEIGHT);

    ctx.textAlign = "center";
    ctx.fillStyle = "#ffd86b";
    ctx.font = "bold 56px system-ui, sans-serif";
    ctx.fillText(title, LOGICAL_WIDTH / 2, LOGICAL_HEIGHT / 2 - 50);

    ctx.fillStyle = "#cde0f5";
    ctx.font = "22px system-ui, sans-serif";
    ctx.fillText(subtitle, LOGICAL_WIDTH / 2, LOGICAL_HEIGHT / 2 + 6);

    ctx.fillStyle = "#7be0ff";
    ctx.font = "bold 20px system-ui, sans-serif";
    ctx.fillText(prompt, LOGICAL_WIDTH / 2, LOGICAL_HEIGHT / 2 + 64);
  }

  function render() {
    ctx.clearRect(0, 0, LOGICAL_WIDTH, LOGICAL_HEIGHT);

    drawSkyAndOcean();
    drawTargets();
    drawSextant();
    drawParticles();

    if (flashAlpha > 0) {
      ctx.fillStyle = `rgba(255, 230, 140, ${flashAlpha})`;
      ctx.fillRect(0, 0, LOGICAL_WIDTH, LOGICAL_HEIGHT);
    }

    if (gameState === STATE.PLAYING) {
      drawHUD();
    } else if (gameState === STATE.TITLE) {
      drawOverlay(
        "FRESNEL SEXTANT",
        "Aim with Mouse or A/D • Click or Space to Lock Celestial Fixes",
        "Click or Press Space to Set Sail"
      );
    } else if (gameState === STATE.GAME_OVER) {
      drawOverlay(
        "VOYAGE COMPLETE",
        `Final Score: ${score}   •   Best: ${bestScore}`,
        "Click or Press Space to Sail Again"
      );
    }
  }

  // Smooth requestAnimationFrame game loop
  function gameLoop(timestamp) {
    if (!lastTime) lastTime = timestamp;
    const rawDt = (timestamp - lastTime) / 1000;
    lastTime = timestamp;

    // Clamp delta time to prevent large jumps when tab is inactive
    const dt = Math.min(rawDt, 0.05);

    update(dt);
    render();

    requestAnimationFrame(gameLoop);
  }

  // Initialize and start
  initBgStars();
  requestAnimationFrame(gameLoop);
})();
