import { LINES, LINE_BY_ID, UPGRADES, GAME_CONFIG } from './config.js';

const uid = (() => {
  let n = 1;
  return () => n++;
})();

function clamp(v, min, max) {
  return Math.max(min, Math.min(max, v));
}

function lerp(a, b, t) {
  return a + (b - a) * t;
}

function dist(x1, y1, x2, y2) {
  return Math.hypot(x2 - x1, y2 - y1);
}

function roundRectPath(ctx, x, y, w, h, r) {
  const rad = Math.min(r, w * 0.5, h * 0.5);
  ctx.beginPath();
  ctx.moveTo(x + rad, y);
  ctx.arcTo(x + w, y, x + w, y + h, rad);
  ctx.arcTo(x + w, y + h, x, y + h, rad);
  ctx.arcTo(x, y + h, x, y, rad);
  ctx.arcTo(x, y, x + w, y, rad);
  ctx.closePath();
}

export class StationGame {
  constructor(canvas, sound, callbacks = {}) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d');
    this.sound = sound;
    this.onStateChange = callbacks.onStateChange || (() => {});
    this.onBanner = callbacks.onBanner || (() => {});
    this.onGameOver = callbacks.onGameOver || (() => {});

    this.width = 390;
    this.height = 700;
    this.dpr = Math.min(window.devicePixelRatio || 1, 2);
    this.isLandscape = false;
    this.layout = {};

    this.state = 'menu'; // 'menu' | 'playing' | 'paused' | 'gameover'
    this.bestScore = this._loadBest();

    // Pointer / Drag interaction
    this.pointer = {
      active: false,
      id: null,
      startX: 0,
      startY: 0,
      x: 0,
      y: 0,
      dragging: false,
      dragLineId: null,
      dragPassengerIds: [],
      swipedTicket: false,
    };

    this.shakeTime = 0;
    this.shakeIntensity = 0;
    this.lastFrameTime = 0;
    this.rafId = null;

    this.reset();
  }

  _loadBest() {
    try {
      const val = parseInt(localStorage.getItem(GAME_CONFIG.storageKeyBest) || '0', 10);
      return Number.isFinite(val) ? val : 0;
    } catch {
      return 0;
    }
  }

  _saveBest(score) {
    if (score > this.bestScore) {
      this.bestScore = score;
      try {
        localStorage.setItem(GAME_CONFIG.storageKeyBest, String(score));
      } catch {
        // ignore storage quota
      }
    }
  }

  reset() {
    this.money = 0;
    this.score = 0;
    this.lives = GAME_CONFIG.maxLives;
    this.combo = 1;
    this.maxCombo = 1;
    this.trainsDispatched = 0;
    this.fullTrainsCount = 0;
    this.passengersBoarded = 0;

    this.elapsed = 0;
    this.wave = 1;
    this.rushHourTimer = 0;
    this.nextRushCooldown = 58;
    this.clockMinutes = 7 * 60; // 07:00

    this.upgrades = {
      platform4: 0,
      dedicatedTracks: 0,
      autoTicket: 0,
      capacity: 0,
      cafe: 0,
      announcements: 0,
    };

    this.platforms = [];
    this.incomingQueue = [];
    this.passengers = [];
    this.particles = [];
    this.popups = [];
    this.scanPulses = [];

    this.passengerSpawnTimer = 0.6;
    this.trainSpawnTimer = 0.4;
    this.autoTicketTimer = 3.0;
    this.incidentCooldown = 36;
    this.hudSyncTimer = 0;
    this.tutorialHintTimer = 0;

    this._initPlatforms(3);
    this.computeLayout();

    // Seed initial incoming queue
    this.incomingQueue.push(this._makeQueuedTrain('A'));
    this.incomingQueue.push(this._makeQueuedTrain('B'));
    this.incomingQueue.push(this._makeQueuedTrain('A'));

    // Spawn 4 friendly starter passengers so the hall looks alive immediately
    for (let i = 0; i < 4; i++) {
      this._spawnPassenger({
        lineId: i % 2 === 0 ? 'A' : 'B',
        forceValidated: i < 3,
        forceNoVip: true,
        forceSolo: true,
      });
    }

    this._emitHud(true);
  }

  _initPlatforms(count) {
    const existing = this.platforms || [];
    const next = [];
    for (let i = 0; i < count; i++) {
      if (existing[i]) {
        next.push(existing[i]);
      } else {
        next.push({
          index: i,
          label: `Q${i + 1}`,
          lockedLineId: null, // null = Auto, or 'A'|'B'|'C'|'D'
          train: null,
          incident: null, // { tapsLeft, maxTaps, pulse }
          rect: { x: 0, y: 0, w: 0, h: 0 },
          trackRect: { x: 0, y: 0, w: 0, h: 0 },
          lockBtn: { x: 0, y: 0, w: 0, h: 0 },
          departBtn: { x: 0, y: 0, w: 0, h: 0 },
          doorPoint: { x: 0, y: 0 },
          highlight: 0,
          errorFlash: 0,
        });
      }
    }
    this.platforms = next;
  }

  getActiveLineIds() {
    if (this.wave >= 3) return ['A', 'B', 'C', 'D'];
    if (this.wave >= 2) return ['A', 'B', 'C'];
    return ['A', 'B'];
  }

  getMaxLockedPlatforms() {
    return this.upgrades.dedicatedTracks || 0;
  }

  getLockedPlatformCount() {
    return this.platforms.filter((p) => p.lockedLineId !== null).length;
  }

  cyclePlatformLock(platformIndex) {
    const platform = this.platforms[platformIndex];
    if (!platform) return false;

    const maxLocks = this.getMaxLockedPlatforms();
    if (maxLocks <= 0) {
      this.sound.playError();
      return false;
    }

    const active = this.getActiveLineIds();
    const cycle = [null, ...active];
    const currentIdx = cycle.indexOf(platform.lockedLineId);
    const nextLineId = cycle[(currentIdx + 1) % cycle.length];

    // Enforce lock slot limit when locking an unlocked platform
    if (platform.lockedLineId === null && nextLineId !== null) {
      const currentLocked = this.getLockedPlatformCount();
      if (currentLocked >= maxLocks) {
        this.sound.playError();
        this._addPopup(
          platform.rect.x + platform.rect.w * 0.45,
          platform.rect.y + platform.rect.h * 0.5,
          `Limite ${currentLocked}/${maxLocks} — Améliorez Aiguillage`,
          '#F59E0B',
          false
        );
        return false;
      }
    }

    platform.lockedLineId = nextLineId;
    platform.highlight = 1;
    this.sound.playTicketPunch();

    const cx = platform.rect.x + platform.rect.w * 0.45;
    const cy = platform.rect.y + platform.rect.h * 0.45;
    if (nextLineId === null) {
      this._addPopup(cx, cy, `${platform.label} : mode Auto`, '#CBD5E1', false);
    } else {
      const line = LINE_BY_ID[nextLineId];
      const hasOtherTrain = platform.train && platform.train.lineId !== nextLineId;
      this._addPopup(
        cx,
        cy,
        hasOtherTrain ? `${platform.label} → ${line.name} (suivant)` : `${platform.label} dédié : ${line.name}`,
        line.color,
        false
      );
      if (!platform.train && !platform.incident) {
        this.trainSpawnTimer = Math.min(this.trainSpawnTimer, 0.35);
      }
    }

    this.computeLayout();
    this._emitHud(true);
    return true;
  }

  getUpgradeCost(upgradeId) {
    const def = UPGRADES.find((u) => u.id === upgradeId);
    if (!def) return Infinity;
    const lvl = this.upgrades[upgradeId] || 0;
    if (lvl >= def.maxLevel) return Infinity;
    return def.baseCost + lvl * (def.costStep || 0);
  }

  canAffordAnyUpgrade() {
    return UPGRADES.some((u) => {
      const lvl = this.upgrades[u.id] || 0;
      return lvl < u.maxLevel && this.money >= this.getUpgradeCost(u.id);
    });
  }

  buyUpgrade(upgradeId) {
    const def = UPGRADES.find((u) => u.id === upgradeId);
    if (!def) return false;
    const lvl = this.upgrades[upgradeId] || 0;
    if (lvl >= def.maxLevel) return false;
    const cost = this.getUpgradeCost(upgradeId);
    if (this.money < cost) {
      this.sound.playError();
      return false;
    }

    this.money -= cost;
    this.upgrades[upgradeId] = lvl + 1;
    this.sound.playUpgrade();

    if (upgradeId === 'platform4') {
      this._initPlatforms(4);
      this.computeLayout();
      const q4 = this.platforms[3];
      if (q4) this._spawnConfetti(q4.rect.x + q4.rect.w * 0.5, q4.rect.y + q4.rect.h * 0.5, '#E7BA61', 16);
      this.onBanner('Quai 4 ouvert !', 'Une nouvelle voie est opérationnelle.', 'gold');
    } else if (upgradeId === 'dedicatedTracks') {
      this.computeLayout();
      for (const p of this.platforms) {
        this._spawnSparks(p.trackRect.x + 14, p.trackRect.y + 14, '#E7BA61', 6);
      }
      const count = this.upgrades.dedicatedTracks;
      this.onBanner(
        count === 1 ? 'Aiguillage Fixe débloqué !' : `Aiguillage Fixe (niv. ${count})`,
        count === 1
          ? 'Tapez Q1–Q4 sur un quai (ou dans la boutique) pour fixer une ligne.'
          : `Vous pouvez maintenant verrouiller jusqu’à ${count} quais sur des lignes fixes.`,
        'gold'
      );
    } else if (upgradeId === 'autoTicket') {
      const k = this.layout.kioskRect;
      if (k) this._spawnConfetti(k.x + k.w / 2, k.y + k.h / 2, '#38BDF8', 14);
      this.onBanner('Borne Express installée', 'Nouvelle borne automatique active dans le hall.', 'gold');
    } else if (upgradeId === 'capacity') {
      this.onBanner('Rames longues', 'Les prochaines rames sont articulées (+2 places et +15 % recettes).', 'gold');
    } else if (upgradeId === 'cafe') {
      const c = this.layout.cafeRect;
      if (c) this._spawnConfetti(c.x + c.w / 2, c.y + c.h / 2, '#D97706', 14);
      this.onBanner('Café du Hall agrandi', 'Le coin café apaise les voyageurs (+25 % patience).', 'gold');
    } else if (upgradeId === 'announcements') {
      const h = this.layout.hallArea;
      if (h) this._spawnConfetti(h.x + h.w / 2, h.y + 28, '#E7BA61', 14);
      this.onBanner('Haut-parleurs installés', 'Annonces sonores actives : embarquement accéléré.', 'gold');
    }

    this._emitHud(true);
    return true;
  }

  resize(width, height) {
    this.width = Math.max(280, Math.floor(width));
    this.height = Math.max(320, Math.floor(height));
    this.dpr = Math.min(window.devicePixelRatio || 1, 2);
    this.canvas.width = Math.floor(this.width * this.dpr);
    this.canvas.height = Math.floor(this.height * this.dpr);
    this.canvas.style.width = `${this.width}px`;
    this.canvas.style.height = `${this.height}px`;
    this.computeLayout();
  }

  computeLayout() {
    const w = this.width;
    const h = this.height;
    const signalH = Math.round(clamp(h * 0.06, 36, 44));
    this.isLandscape = w > h * 1.08 && w >= 560;

    const pad = Math.round(clamp(Math.min(w, h) * 0.022, 8, 16));
    const count = this.platforms.length;

    let platformsArea;
    let hallArea;

    if (this.isLandscape) {
      const splitX = Math.round(w * 0.58);
      platformsArea = {
        x: pad,
        y: signalH + pad,
        w: splitX - pad * 1.5,
        h: h - signalH - pad * 2,
      };
      hallArea = {
        x: splitX + pad * 0.5,
        y: signalH + pad,
        w: w - splitX - pad * 1.5,
        h: h - signalH - pad * 2,
      };
    } else {
      const usableH = h - signalH - pad * 2;
      const platH = Math.round(usableH * (count === 4 ? 0.56 : 0.52));
      platformsArea = {
        x: pad,
        y: signalH + pad,
        w: w - pad * 2,
        h: platH,
      };
      hallArea = {
        x: pad,
        y: signalH + pad + platH + pad * 0.85,
        w: w - pad * 2,
        h: usableH - platH - pad * 0.85,
      };
    }

    const gap = Math.round(clamp(platformsArea.h * 0.028, 6, 12));
    const slotH = (platformsArea.h - gap * (count - 1)) / count;

    for (let i = 0; i < count; i++) {
      const p = this.platforms[i];
      const py = platformsArea.y + i * (slotH + gap);
      p.rect = { x: platformsArea.x, y: py, w: platformsArea.w, h: slotH };

      const trackH = Math.round(slotH * 0.62);
      p.trackRect = { x: p.rect.x, y: p.rect.y, w: p.rect.w, h: trackH };

      const apronY = p.rect.y + trackH + 3;
      const apronH = Math.max(24, slotH - trackH - 3);
      const lockUnlocked = this.upgrades.dedicatedTracks > 0;
      const lockW = p.lockedLineId ? 48 : lockUnlocked ? 38 : 30;
      const lockH = Math.min(24, Math.max(20, apronH - 6));
      p.lockBtn = {
        x: p.rect.x + 6,
        y: apronY + Math.max(2, (apronH - lockH) / 2),
        w: lockW,
        h: lockH,
      };

      const btnW = Math.round(clamp(p.rect.w * 0.25, 76, 108));
      const btnH = Math.round(clamp(slotH - trackH - 6, 24, 34));
      p.departBtn = {
        x: p.rect.x + p.rect.w - btnW - 6,
        y: p.rect.y + trackH + Math.max(3, (slotH - trackH - btnH) / 2),
        w: btnW,
        h: btnH,
      };

      // Boarding target door point (middle of platform apron)
      p.doorPoint = {
        x: this.isLandscape ? p.rect.x + p.rect.w - 14 : p.rect.x + p.rect.w * 0.45,
        y: p.rect.y + trackH + (slotH - trackH) * 0.45,
      };
    }

    // Ticket booth / entrance centered at bottom of hall, flanked by Café (left) and Bornes Express (right)
    const boothW = Math.round(clamp(hallArea.w * 0.30, 94, 134));
    const boothH = Math.round(clamp(hallArea.h * 0.12, 28, 36));
    const boothRect = {
      x: hallArea.x + (hallArea.w - boothW) / 2,
      y: hallArea.y + hallArea.h - boothH - 6,
      w: boothW,
      h: boothH,
    };

    const amenityH = Math.round(clamp(hallArea.h * 0.17, 42, 54));
    const sidePad = 8;
    const sideGap = 6;
    const cafeW = Math.max(64, Math.floor(boothRect.x - hallArea.x - sidePad - sideGap));
    const cafeRect = {
      x: hallArea.x + sidePad,
      y: hallArea.y + hallArea.h - amenityH - 6,
      w: cafeW,
      h: amenityH,
    };

    const kioskX = boothRect.x + boothRect.w + sideGap;
    const kioskW = Math.max(64, Math.floor(hallArea.x + hallArea.w - kioskX - sidePad));
    const kioskRect = {
      x: kioskX,
      y: hallArea.y + hallArea.h - amenityH - 6,
      w: kioskW,
      h: amenityH,
    };

    const topClearance = 38;
    const bottomClearance = amenityH + 18;
    const waitBounds = {
      x: hallArea.x + 22,
      y: hallArea.y + topClearance,
      w: Math.max(60, hallArea.w - 44),
      h: Math.max(46, hallArea.h - topClearance - bottomClearance),
    };

    const prevBounds = this.layout.waitBounds;

    this.layout = {
      signalH,
      platformsArea,
      hallArea,
      boothRect,
      cafeRect,
      kioskRect,
      waitBounds,
    };

    // Remap waiting passengers proportionally inside updated hall bounds after resize/rotation
    for (const pax of this.passengers) {
      if (pax.state === 'waiting') {
        if (prevBounds && prevBounds.w > 10 && prevBounds.h > 10) {
          const uTarget = clamp((pax.targetX - prevBounds.x) / prevBounds.w, 0.04, 0.96);
          const vTarget = clamp((pax.targetY - prevBounds.y) / prevBounds.h, 0.04, 0.96);
          const uPos = clamp((pax.x - prevBounds.x) / prevBounds.w, 0.02, 0.98);
          const vPos = clamp((pax.y - prevBounds.y) / prevBounds.h, 0.02, 0.98);
          pax.targetX = waitBounds.x + uTarget * waitBounds.w;
          pax.targetY = waitBounds.y + vTarget * waitBounds.h;
          pax.x = waitBounds.x + uPos * waitBounds.w;
          pax.y = waitBounds.y + vPos * waitBounds.h;
        } else {
          pax.targetX = clamp(pax.targetX, waitBounds.x, waitBounds.x + waitBounds.w);
          pax.targetY = clamp(pax.targetY, waitBounds.y, waitBounds.y + waitBounds.h);
          pax.x = clamp(pax.x, waitBounds.x, waitBounds.x + waitBounds.w);
          pax.y = clamp(pax.y, waitBounds.y, waitBounds.y + waitBounds.h);
        }
      }
    }
  }

  start() {
    this.sound.unlock();
    this.reset();
    this.state = 'playing';
    this.sound.playStationChime();
    this.onBanner('Service ouvert — 07:00', 'Tapez un train pour embarquer ou validez les billets (?)', 'brass');
    this._emitHud(true);
    this._ensureLoop();
  }

  togglePause() {
    if (this.state === 'playing') {
      this.state = 'paused';
      this._emitHud(true);
    } else if (this.state === 'paused') {
      this.state = 'playing';
      this.lastFrameTime = performance.now();
      this._emitHud(true);
    }
  }

  setPaused(paused) {
    if (paused && this.state === 'playing') {
      this.state = 'paused';
      this._emitHud(true);
    } else if (!paused && this.state === 'paused') {
      this.state = 'playing';
      this.lastFrameTime = performance.now();
      this._emitHud(true);
    }
  }

  _ensureLoop() {
    if (this.rafId) return;
    this.lastFrameTime = performance.now();
    const tick = (now) => {
      const dt = Math.min(0.05, Math.max(0.001, (now - this.lastFrameTime) / 1000));
      this.lastFrameTime = now;
      if (this.state === 'playing') {
        this.update(dt);
      } else {
        this._updateAmbient(dt);
      }
      this.render();
      this.rafId = requestAnimationFrame(tick);
    };
    this.rafId = requestAnimationFrame(tick);
  }

  startRenderLoop() {
    this._ensureLoop();
  }

  _updateAmbient(dt) {
    // Keep subtle particles alive on menu/gameover
    for (let i = this.particles.length - 1; i >= 0; i--) {
      const p = this.particles[i];
      p.life -= dt;
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      if (p.life <= 0) this.particles.splice(i, 1);
    }
  }

  // -------------------- SIMULATION --------------------

  update(dt) {
    this.elapsed += dt;
    this.clockMinutes += dt * 1.8;

    // Wave progression every 42 seconds
    const targetWave = 1 + Math.floor(this.elapsed / 42);
    if (targetWave > this.wave) {
      this.wave = targetWave;
      this.sound.playStationChime();
      if (this.wave === 2) {
        this.onBanner('Vague 2 — Ligne C (Liège)', 'Voyageurs VIP (×3) et incidents techniques actifs\u00A0!', 'green');
      } else if (this.wave === 3) {
        this.onBanner('Vague 3 — Ligne D (Anvers)', 'Toutes les lignes ouvertes + groupes familiaux\u00A0!', 'amber');
      } else {
        this.onBanner(`Vague ${this.wave} — Trafic intensifié`, 'Gardez les quais fluides et visez les trains complets\u00A0!', 'brass');
      }
    }

    // Rush Hour cycle starting wave 2+
    if (this.rushHourTimer > 0) {
      this.rushHourTimer = Math.max(0, this.rushHourTimer - dt);
      if (this.rushHourTimer === 0) {
        this.onBanner('Fin de l’heure de pointe', 'Retour au trafic normal.', 'brass');
      }
    } else if (this.wave >= 2) {
      this.nextRushCooldown -= dt;
      if (this.nextRushCooldown <= 0) {
        this.rushHourTimer = 18;
        this.nextRushCooldown = Math.max(38, 56 - this.wave * 2);
        this.sound.playStationChime();
        this.onBanner('HEURE DE POINTE !', 'Affluence maximale — Recettes ×1,5 pendant 18s !', 'rush');
      }
    }

    // Screen shake decay
    if (this.shakeTime > 0) {
      this.shakeTime = Math.max(0, this.shakeTime - dt);
    }

    // Spawners
    this._updateTrainDirector(dt);
    this._updatePassengerSpawner(dt);
    this._updateAutoTicket(dt);
    this._updateIncidents(dt);

    // Entities
    this._updatePlatformsAndTrains(dt);
    this._updatePassengers(dt);
    this._updateParticlesAndPopups(dt);

    // Periodic HUD sync
    this.hudSyncTimer += dt;
    if (this.hudSyncTimer >= 0.14) {
      this.hudSyncTimer = 0;
      this._emitHud(false);
    }
  }

  _makeQueuedTrain(forcedLineId = null) {
    const active = this.getActiveLineIds();
    let lineId = forcedLineId;

    if (!lineId) {
      // Smart weighting: prefer lines that have waiting passengers without a docked train!
      const demand = {};
      for (const id of active) demand[id] = 1;
      for (const pax of this.passengers) {
        if (pax.state === 'waiting') {
          const urgency = pax.patience < 14 ? 6 : 0;
          demand[pax.lineId] = (demand[pax.lineId] || 1) + (pax.needsTicket ? 2 : 3.5) + urgency;
        }
      }
      // Reduce weight if line already has a train docked/arriving or a dedicated platform
      for (const plat of this.platforms) {
        if (plat.train && plat.train.state !== 'departing') {
          demand[plat.train.lineId] = Math.max(0.35, (demand[plat.train.lineId] || 1) * 0.3);
        }
        if (plat.lockedLineId && demand[plat.lockedLineId] !== undefined) {
          demand[plat.lockedLineId] = Math.max(0.35, demand[plat.lockedLineId] * 0.45);
        }
      }
      const total = active.reduce((acc, id) => acc + demand[id], 0);
      let r = Math.random() * total;
      lineId = active[0];
      for (const id of active) {
        r -= demand[id];
        if (r <= 0) {
          lineId = id;
          break;
        }
      }
    }

    const baseCap = GAME_CONFIG.baseTrainCapacity + this.upgrades.capacity * 2;
    const isExpress = this.wave >= 2 && Math.random() < 0.25;
    const capacity = isExpress ? baseCap + 2 : baseCap;
    const extraSeats = Math.max(0, capacity - GAME_CONFIG.baseTrainCapacity);
    const wavePenalty = Math.min(3.5, (this.wave - 1) * 0.65);
    const dwell = Math.max(
      14,
      GAME_CONFIG.baseTrainDwellSeconds - wavePenalty + extraSeats * 1.9 + (isExpress ? -0.8 : 0)
    );

    return {
      id: uid(),
      lineId,
      capacity,
      dwellMax: dwell,
      isExpress,
    };
  }

  getMaxWaitingPassengers() {
    return GAME_CONFIG.maxWaitingPassengers + this.upgrades.capacity * 4 + this.upgrades.platform4 * 4;
  }

  _updateTrainDirector(dt) {
    // Keep 3 upcoming trains visible in approach queue
    while (this.incomingQueue.length < 3) {
      this.incomingQueue.push(this._makeQueuedTrain());
    }

    this.trainSpawnTimer -= dt;
    if (this.trainSpawnTimer > 0) return;

    const freePlatforms = this.platforms.filter((p) => !p.train && !p.incident);
    if (freePlatforms.length === 0) {
      this.trainSpawnTimer = 0.6;
      return;
    }

    // Prioritize a free locked platform that has waiting passengers, otherwise first free platform
    let chosenPlatform = freePlatforms[0];
    const urgentLocked = freePlatforms.find(
      (p) =>
        p.lockedLineId &&
        this.passengers.some((pax) => pax.state === 'waiting' && pax.lineId === p.lockedLineId)
    );
    if (urgentLocked) {
      chosenPlatform = urgentLocked;
    }

    let nextSpec = null;
    if (chosenPlatform.lockedLineId) {
      // Pull a matching train from incomingQueue if available, otherwise dispatch a dedicated train directly
      const matchIdx = this.incomingQueue.findIndex((spec) => spec.lineId === chosenPlatform.lockedLineId);
      if (matchIdx !== -1) {
        nextSpec = this.incomingQueue.splice(matchIdx, 1)[0];
      } else {
        nextSpec = this._makeQueuedTrain(chosenPlatform.lockedLineId);
      }
    } else {
      nextSpec = this.incomingQueue.shift();
    }

    if (!nextSpec) return;

    this._dockTrainOnPlatform(chosenPlatform, nextSpec);

    // Cadence speeds up gradually with waves & rush hour
    const rushFactor = this.rushHourTimer > 0 ? 0.72 : 1;
    const baseInterval = Math.max(1.8, 3.8 - this.wave * 0.28);
    this.trainSpawnTimer = baseInterval * rushFactor;
  }

  _dockTrainOnPlatform(platform, spec) {
    platform.train = {
      id: spec.id,
      lineId: spec.lineId,
      capacity: spec.capacity,
      isExpress: spec.isExpress,
      boarded: 0,
      incoming: 0,
      vipCount: 0,
      dwellMax: spec.dwellMax,
      dwellLeft: spec.dwellMax,
      state: 'arriving', // 'arriving' | 'docked' | 'departing'
      progress: -1.15, // -1.15 -> 0 (docked) -> 1.25 (departed)
      autoDepartDelay: null,
      fullCelebrated: false,
      doorOpen: 0,
      revenueEarned: 0,
      pulse: 0,
    };
    this.sound.playArrive();
  }

  _updatePassengerSpawner(dt) {
    this.passengerSpawnTimer -= dt;
    if (this.passengerSpawnTimer > 0) return;

    const maxWaiting = this.getMaxWaitingPassengers();
    const waitingCount = this.passengers.filter((p) => p.state === 'waiting').length;
    if (waitingCount >= maxWaiting) {
      this.passengerSpawnTimer = 0.75;
      return;
    }

    this._spawnPassenger();

    // Scale passenger footfall with station capacity (Rames Longues & Quai 4) and open seats on docked trains
    const openSeats = this.platforms.reduce((sum, p) => {
      if (!p.train || p.train.state === 'departing') return sum;
      return sum + Math.max(0, p.train.capacity - (p.train.boarded + p.train.incoming));
    }, 0);

    const stationFlowBoost = 1 + this.upgrades.capacity * 0.42 + this.upgrades.platform4 * 0.22;
    const demandBoost = waitingCount < openSeats * 0.9 ? 0.62 : 1.0;
    const rushFactor = this.rushHourTimer > 0 ? 0.65 : 1.0;
    const baseDelay = Math.max(1.0, 2.2 - this.wave * 0.16) / stationFlowBoost;
    const minDelay = this.rushHourTimer > 0 ? 0.28 : 0.36;
    this.passengerSpawnTimer = Math.max(minDelay, (baseDelay + Math.random() * 0.38) * demandBoost * rushFactor);
  }

  _spawnPassenger(opts = {}) {
    const active = this.getActiveLineIds();
    let lineId = opts.lineId;
    let maxMissingForLine = 99;
    if (!lineId) {
      // Weight arrivals toward docked/arriving trains that still need seats (prioritizing trains closest to full!)
      const needWeights = {};
      const missingByLine = {};
      let totalNeed = 0;
      for (const p of this.platforms) {
        if (!p.train || p.train.state === 'departing') continue;
        const missing = Math.max(0, p.train.capacity - (p.train.boarded + p.train.incoming));
        if (missing > 0) {
          const fillBonus = 1 + (p.train.boarded / p.train.capacity) * 1.4;
          const weight = missing * fillBonus;
          needWeights[p.train.lineId] = (needWeights[p.train.lineId] || 0) + weight;
          missingByLine[p.train.lineId] = Math.max(missingByLine[p.train.lineId] || 0, missing);
          totalNeed += weight;
        }
      }

      if (totalNeed > 0 && Math.random() < 0.78) {
        let r = Math.random() * totalNeed;
        for (const [id, weight] of Object.entries(needWeights)) {
          r -= weight;
          if (r <= 0) {
            lineId = id;
            maxMissingForLine = missingByLine[id] || 1;
            break;
          }
        }
      }
      if (!lineId) {
        lineId = active[Math.floor(Math.random() * active.length)];
      }
    }

    const isVip = !opts.forceNoVip && this.wave >= 2 && Math.random() < 0.14;
    const groupChance = (this.wave >= 3 ? 0.16 : 0) + this.upgrades.capacity * 0.14;
    const canSpawnGroup = maxMissingForLine >= 2;
    const isGroup =
      !opts.forceSolo && !isVip && canSpawnGroup && groupChance > 0 && Math.random() < Math.min(0.48, groupChance);
    const groupSize = isGroup ? (maxMissingForLine >= 3 && Math.random() < 0.45 ? 3 : 2) : 1;
    const needsTicket = opts.forceValidated ? false : Math.random() < (this.wave === 1 ? 0.24 : 0.34);

    const { boothRect, waitBounds } = this.layout;
    const spawnX = boothRect ? boothRect.x + boothRect.w * (0.25 + Math.random() * 0.5) : this.width * 0.5;
    const spawnY = boothRect ? boothRect.y - 6 : this.height * 0.85;

    // Pick uncluttered waiting spot
    const spot = this._findFreeWaitingSpot(waitBounds);
    const cafeBoost = 1 + this.upgrades.cafe * 0.25;
    const patienceMax =
      GAME_CONFIG.basePassengerPatience *
      cafeBoost *
      (isVip ? GAME_CONFIG.vipPatienceFactor : 1) *
      (this.wave >= 4 ? 0.92 : 1);

    this.passengers.push({
      id: uid(),
      lineId,
      isVip,
      size: groupSize, // 1 for solo, 2-3 for family group
      needsTicket,
      state: 'waiting', // 'waiting' | 'boarding'
      x: spawnX,
      y: spawnY,
      targetX: spot.x,
      targetY: spot.y,
      targetPlatformIndex: -1,
      patienceMax,
      patience: patienceMax,
      bobPhase: Math.random() * Math.PI * 2,
      spawnPop: 0,
    });
  }

  _findFreeWaitingSpot(bounds) {
    if (!bounds) return { x: this.width * 0.5, y: this.height * 0.75 };
    let best = {
      x: bounds.x + Math.random() * bounds.w,
      y: bounds.y + Math.random() * bounds.h,
    };
    let bestMinDist = -1;

    for (let tries = 0; tries < 14; tries++) {
      const cx = bounds.x + Math.random() * bounds.w;
      const cy = bounds.y + Math.random() * bounds.h;
      let minD = 999;
      for (const pax of this.passengers) {
        if (pax.state !== 'waiting') continue;
        const d = dist(cx, cy, pax.targetX, pax.targetY);
        if (d < minD) minD = d;
      }
      if (minD > bestMinDist) {
        bestMinDist = minD;
        best = { x: cx, y: cy };
      }
    }
    return best;
  }

  _updateAutoTicket(dt) {
    if (this.upgrades.autoTicket <= 0) return;
    this.autoTicketTimer -= dt;
    if (this.autoTicketTimer > 0) return;

    const intervals = [0, 5.2, 3.4, 2.0];
    this.autoTicketTimer = intervals[this.upgrades.autoTicket] || 2.0;

    // Validate most urgent unvalidated passenger
    const target = this.passengers
      .filter((p) => p.state === 'waiting' && p.needsTicket)
      .sort((a, b) => a.patience / a.patienceMax - b.patience / b.patienceMax)[0];

    if (target) {
      this._validatePassengerTicket(target, true);
    }
  }

  _updateIncidents(dt) {
    if (this.wave < 2) return;
    const activeIncidents = this.platforms.filter((p) => p.incident).length;
    if (activeIncidents >= 1) return;

    this.incidentCooldown -= dt;
    if (this.incidentCooldown > 0) return;

    const emptyPlats = this.platforms.filter((p) => !p.train && !p.incident);
    if (emptyPlats.length === 0) {
      this.incidentCooldown = 5;
      return;
    }

    const chosen = emptyPlats[Math.floor(Math.random() * emptyPlats.length)];
    chosen.incident = {
      tapsLeft: GAME_CONFIG.incidentRepairTaps,
      maxTaps: GAME_CONFIG.incidentRepairTaps,
      pulse: 0,
    };
    this.incidentCooldown = Math.max(24, 42 - this.wave * 2.5);
    this.sound.playError();
    this.onBanner(`Incident sur ${chosen.label} !`, 'Tapez 3 fois sur le quai pour réparer la voie.', 'rush');
  }

  _updatePlatformsAndTrains(dt) {
    for (const p of this.platforms) {
      if (p.highlight > 0) p.highlight = Math.max(0, p.highlight - dt * 3);
      if (p.errorFlash > 0) p.errorFlash = Math.max(0, p.errorFlash - dt * 3.5);
      if (p.incident) {
        p.incident.pulse += dt * 4.5;
      }

      const tr = p.train;
      if (!tr) continue;

      if (tr.pulse > 0) tr.pulse = Math.max(0, tr.pulse - dt * 3);

      if (tr.state === 'arriving') {
        // Smooth deceleration into station
        const speed = Math.max(0.45, Math.abs(tr.progress) * 2.3);
        tr.progress += speed * dt;
        if (Math.random() < 0.25) {
          this._spawnSmoke(p.trackRect.x + (1 + tr.progress) * p.trackRect.w * 0.35, p.trackRect.y + p.trackRect.h * 0.7);
        }
        if (tr.progress >= 0) {
          tr.progress = 0;
          tr.state = 'docked';
        }
      } else if (tr.state === 'docked') {
        tr.doorOpen = Math.min(1, tr.doorOpen + dt * 4);
        tr.dwellLeft -= dt;

        // If full and all walking passengers arrived, auto-depart after a short celebratory beat
        if (tr.boarded >= tr.capacity && tr.incoming === 0) {
          if (tr.autoDepartDelay === null) {
            tr.autoDepartDelay = 1.1;
          } else {
            tr.autoDepartDelay -= dt;
            if (tr.autoDepartDelay <= 0) {
              this._dispatchTrain(p, true);
              continue;
            }
          }
        }

        if (tr.dwellLeft <= 0) {
          if (tr.incoming > 0 && (tr.doorHoldUsed || 0) < 1.8) {
            tr.doorHoldUsed = (tr.doorHoldUsed || 0) + dt;
            tr.dwellLeft = 0.05;
          } else {
            this._dispatchTrain(p, false);
          }
        }
      } else if (tr.state === 'departing') {
        tr.doorOpen = Math.max(0, tr.doorOpen - dt * 6);
        const accel = 0.55 + tr.progress * 2.6;
        tr.progress += accel * dt;
        if (Math.random() < 0.35) {
          this._spawnSmoke(p.trackRect.x + tr.progress * p.trackRect.w + 10, p.trackRect.y + p.trackRect.h * 0.55);
        }
        if (tr.progress >= 1.28) {
          p.train = null;
        }
      }
    }
  }

  _dispatchTrain(platform, isEarlyOrFull = false) {
    const tr = platform.train;
    if (!tr || tr.state !== 'docked') return;

    // Return any passengers still walking to this train back to waiting safely
    for (const pax of this.passengers) {
      if (pax.state === 'boarding' && pax.targetPlatformIndex === platform.index) {
        pax.state = 'waiting';
        pax.targetPlatformIndex = -1;
        const spot = this._findFreeWaitingSpot(this.layout.waitBounds);
        pax.targetX = spot.x;
        pax.targetY = spot.y;
      }
    }
    tr.incoming = 0;

    const wasFull = tr.boarded >= tr.capacity;
    const fillRatio = tr.boarded / tr.capacity;
    const rushMult = this.rushHourTimer > 0 ? 1.5 : 1;

    tr.state = 'departing';
    this.trainsDispatched += 1;
    this.sound.playDepart(wasFull);

    const cx = platform.rect.x + platform.rect.w * 0.5;
    const cy = platform.rect.y + platform.rect.h * 0.45;

    if (wasFull) {
      this.fullTrainsCount += 1;
      this.combo = Math.min(8, this.combo + 1);
      this.maxCombo = Math.max(this.maxCombo, this.combo);
      const bonus = Math.round(GAME_CONFIG.fullTrainBonus * (1 + (this.combo - 1) * 0.2) * rushMult);
      this.money += bonus;
      this.score += bonus * 2;
      this._addPopup(cx, cy, `TRAIN COMPLET ! +${bonus} €`, '#F59E0B', true);
      this._spawnConfetti(cx, cy, LINE_BY_ID[tr.lineId].color, 18);
    } else if (tr.boarded === 0) {
      // Check if ready matching passengers were waiting in the hall
      const waitingMatching = this.passengers.filter(
        (p) => p.state === 'waiting' && !p.needsTicket && p.lineId === tr.lineId
      ).length;
      this.combo = 1;
      if (waitingMatching >= 2 && !isEarlyOrFull) {
        this._loseLife(cx, cy, 'Train parti à vide !');
      } else {
        this._addPopup(cx, cy, 'Départ à vide', '#94A3B8', false);
      }
    } else if (fillRatio >= 0.6) {
      const tip = Math.round(15 * rushMult);
      this.money += tip;
      this.score += tip;
      this._addPopup(cx, cy, `À l'heure ! +${tip} €`, '#34D399', false);
    } else {
      this.combo = Math.max(1, this.combo - 1);
      this._addPopup(cx, cy, `Départ (${tr.boarded}/${tr.capacity})`, '#E2E8F0', false);
    }

    this._emitHud(true);
  }

  _updatePassengers(dt) {
    const walkSpeed = (this.isLandscape ? 195 : 175) * (1 + this.upgrades.announcements * 0.35);

    // Light separation between waiting passengers so touch targets remain clean
    for (let i = 0; i < this.passengers.length; i++) {
      const a = this.passengers[i];
      if (a.state !== 'waiting') continue;
      for (let j = i + 1; j < this.passengers.length; j++) {
        const b = this.passengers[j];
        if (b.state !== 'waiting') continue;
        const dx = b.targetX - a.targetX;
        const dy = b.targetY - a.targetY;
        const d = Math.hypot(dx, dy);
        const minSep = 36;
        if (d > 0.1 && d < minSep) {
          const push = (minSep - d) * 0.45 * dt;
          const nx = dx / d;
          const ny = dy / d;
          a.targetX -= nx * push;
          a.targetY -= ny * push;
          b.targetX += nx * push;
          b.targetY += ny * push;
        }
      }
      if (this.layout.waitBounds) {
        const wb = this.layout.waitBounds;
        a.targetX = clamp(a.targetX, wb.x, wb.x + wb.w);
        a.targetY = clamp(a.targetY, wb.y, wb.y + wb.h);
      }
    }

    for (let i = this.passengers.length - 1; i >= 0; i--) {
      const pax = this.passengers[i];
      pax.bobPhase += dt * 4.2;
      pax.spawnPop = Math.min(1, pax.spawnPop + dt * 5);

      if (pax.state === 'waiting') {
        // Move toward assigned waiting position
        const dx = pax.targetX - pax.x;
        const dy = pax.targetY - pax.y;
        const d = Math.hypot(dx, dy);
        if (d > 1.5) {
          const step = Math.min(d, 130 * dt);
          pax.x += (dx / d) * step;
          pax.y += (dy / d) * step;
        }

        // Patience ticks down (slightly slower when train of their line is currently docking)
        const hasTrain = this.platforms.some(
          (p) => p.train && p.train.lineId === pax.lineId && p.train.state === 'docked'
        );
        const drain = hasTrain ? 0.75 : 1.0;
        pax.patience -= dt * drain;

        if (pax.patience <= 0) {
          this.passengers.splice(i, 1);
          this._loseLife(pax.x, pax.y, pax.isVip ? 'VIP mécontent !' : 'Voyageur parti !');
          continue;
        }
      } else if (pax.state === 'boarding') {
        const platform = this.platforms[pax.targetPlatformIndex];
        const tr = platform ? platform.train : null;
        if (!tr || tr.state !== 'docked') {
          // Train left before arrival — gracefully go back to hall
          pax.state = 'waiting';
          pax.targetPlatformIndex = -1;
          const spot = this._findFreeWaitingSpot(this.layout.waitBounds);
          pax.targetX = spot.x;
          pax.targetY = spot.y;
          continue;
        }

        const tx = platform.doorPoint.x;
        const ty = platform.doorPoint.y;
        const dx = tx - pax.x;
        const dy = ty - pax.y;
        const d = Math.hypot(dx, dy);

        if (d <= 12) {
          // Board the train!
          this._completeBoarding(pax, platform, i);
        } else {
          const step = Math.min(d, walkSpeed * dt);
          pax.x += (dx / d) * step;
          pax.y += (dy / d) * step;
        }
      }
    }
  }

  _completeBoarding(pax, platform, index) {
    const tr = platform.train;
    this.passengers.splice(index, 1);
    if (!tr) return;

    const seatsTaken = Math.min(pax.size, tr.capacity - tr.boarded);
    tr.incoming = Math.max(0, tr.incoming - pax.size);
    tr.boarded = Math.min(tr.capacity, tr.boarded + seatsTaken);
    tr.pulse = 1;
    if (tr.state === 'docked' && tr.boarded < tr.capacity) {
      tr.dwellLeft = Math.min(tr.dwellMax, tr.dwellLeft + seatsTaken * 1.15);
    }
    if (pax.isVip) tr.vipCount += 1;

    const capBonus = 1 + this.upgrades.capacity * 0.15;
    const rushMult = this.rushHourTimer > 0 ? 1.5 : 1;
    const vipMult = pax.isVip ? GAME_CONFIG.vipMultiplier : 1;
    const groupBonus = pax.size > 1 ? 1.2 : 1;
    const fare = Math.round(
      GAME_CONFIG.baseTicketValue * seatsTaken * vipMult * groupBonus * capBonus * rushMult
    );

    this.money += fare;
    this.score += fare * this.combo;
    this.passengersBoarded += seatsTaken;
    tr.revenueEarned += fare;

    const fillRatio = tr.boarded / tr.capacity;
    this.sound.playBoard(fillRatio, pax.isVip);

    const label = pax.isVip
      ? `VIP +${fare} €`
      : pax.size > 1
        ? `×${seatsTaken} +${fare} €`
        : `+${fare} €`;
    this._addPopup(platform.doorPoint.x, platform.doorPoint.y - 8, label, pax.isVip ? '#F59E0B' : '#FFFFFF', pax.isVip);
    this._spawnSparks(platform.doorPoint.x, platform.doorPoint.y, LINE_BY_ID[tr.lineId].color, 7);

    if (tr.boarded >= tr.capacity && !tr.fullCelebrated) {
      tr.fullCelebrated = true;
      this.sound.playTrainFull();
      this._spawnConfetti(platform.rect.x + platform.rect.w * 0.5, platform.rect.y + platform.rect.h * 0.4, '#F59E0B', 14);
    }

    this._emitHud(true);
  }

  _loseLife(x, y, message) {
    this.lives = Math.max(0, this.lives - 1);
    this.combo = 1;
    this.shakeTime = 0.28;
    this.shakeIntensity = 6;
    this.sound.playLifeLost();
    this._addPopup(x, y, message, '#EF4444', true);
    this._emitHud(true);

    if (this.lives <= 0) {
      this.state = 'gameover';
      this._saveBest(this.score);
      this.onGameOver({
        score: this.score,
        bestScore: this.bestScore,
        money: this.money,
        trainsDispatched: this.trainsDispatched,
        fullTrainsCount: this.fullTrainsCount,
        passengersBoarded: this.passengersBoarded,
        maxCombo: this.maxCombo,
        wave: this.wave,
        timeFormatted: this.getFormattedClock(),
      });
    }
  }

  _updateParticlesAndPopups(dt) {
    for (let i = this.particles.length - 1; i >= 0; i--) {
      const pt = this.particles[i];
      pt.life -= dt;
      pt.x += pt.vx * dt;
      pt.y += pt.vy * dt;
      if (pt.gravity) pt.vy += pt.gravity * dt;
      if (pt.life <= 0) this.particles.splice(i, 1);
    }

    for (let i = this.popups.length - 1; i >= 0; i--) {
      const pop = this.popups[i];
      pop.life -= dt;
      pop.y -= 28 * dt;
      if (pop.life <= 0) this.popups.splice(i, 1);
    }

    for (let i = this.scanPulses.length - 1; i >= 0; i--) {
      const sp = this.scanPulses[i];
      sp.life -= dt;
      if (sp.life <= 0) this.scanPulses.splice(i, 1);
    }
  }

  _spawnSmoke(x, y) {
    this.particles.push({
      x,
      y,
      vx: -18 - Math.random() * 20,
      vy: -12 - Math.random() * 16,
      r: 3 + Math.random() * 4,
      color: 'rgba(226, 232, 240, 0.45)',
      life: 0.45 + Math.random() * 0.25,
      maxLife: 0.7,
      gravity: -10,
    });
  }

  _spawnSparks(x, y, color, count = 8) {
    for (let i = 0; i < count; i++) {
      const angle = (Math.PI * 2 * i) / count + Math.random() * 0.4;
      const spd = 45 + Math.random() * 75;
      this.particles.push({
        x,
        y,
        vx: Math.cos(angle) * spd,
        vy: Math.sin(angle) * spd,
        r: 2.5 + Math.random() * 2,
        color,
        life: 0.35 + Math.random() * 0.2,
        maxLife: 0.55,
        gravity: 90,
      });
    }
  }

  _spawnConfetti(x, y, accentColor, count = 16) {
    const colors = [accentColor, '#F59E0B', '#F2EDE4', '#34D399'];
    for (let i = 0; i < count; i++) {
      const angle = Math.random() * Math.PI * 2;
      const spd = 55 + Math.random() * 120;
      this.particles.push({
        x,
        y,
        vx: Math.cos(angle) * spd,
        vy: Math.sin(angle) * spd - 35,
        r: 3 + Math.random() * 2.5,
        color: colors[i % colors.length],
        life: 0.55 + Math.random() * 0.35,
        maxLife: 0.9,
        gravity: 190,
      });
    }
  }

  _addPopup(x, y, text, color = '#FFFFFF', big = false) {
    this.popups.push({
      x: clamp(x, 60, this.width - 60),
      y: clamp(y, 50, this.height - 30),
      text,
      color,
      big,
      life: big ? 1.15 : 0.85,
      maxLife: big ? 1.15 : 0.85,
    });
  }

  // -------------------- ACTIONS & INPUT --------------------

  _validatePassengerTicket(pax, isAuto = false) {
    if (!pax || !pax.needsTicket) return false;
    pax.needsTicket = false;
    // Slight patience refresh for good service!
    pax.patience = Math.min(pax.patienceMax, pax.patience + 4);

    const reward = GAME_CONFIG.ticketValidationReward;
    this.money += reward;
    this.score += reward;
    this.sound.playTicketPunch();
    this._addPopup(pax.x, pax.y - 16, isAuto ? `Auto +${reward} €` : `Billet OK +${reward} €`, '#38BDF8', false);
    this._spawnSparks(pax.x, pax.y, '#38BDF8', 7);

    if (isAuto && (this.layout.kioskRect || this.layout.boothRect)) {
      const origin = this.layout.kioskRect || this.layout.boothRect;
      this.scanPulses.push({
        x1: origin.x + origin.w / 2,
        y1: origin.y + 8,
        x2: pax.x,
        y2: pax.y,
        life: 0.4,
        maxLife: 0.4,
      });
    }

    this._emitHud(true);
    return true;
  }

  _sendPassengerToPlatform(pax, platform) {
    const tr = platform.train;
    if (!tr || tr.state !== 'docked') return false;
    if (pax.state !== 'waiting' || pax.needsTicket) return false;
    if (tr.lineId !== pax.lineId) return false;

    const freeSeats = tr.capacity - (tr.boarded + tr.incoming);
    if (freeSeats < pax.size) return false;

    pax.state = 'boarding';
    pax.targetPlatformIndex = platform.index;
    tr.incoming += pax.size;
    platform.highlight = 1;
    return true;
  }

  _boardMatchingOnPlatform(platform, maxGroups = 3) {
    const tr = platform.train;
    if (!tr || tr.state !== 'docked') return 0;

    // Sort waiting ready passengers of matching line: VIPs first, then lowest patience
    const candidates = this.passengers
      .filter((p) => p.state === 'waiting' && !p.needsTicket && p.lineId === tr.lineId)
      .sort((a, b) => {
        if (a.isVip !== b.isVip) return a.isVip ? -1 : 1;
        return a.patience / a.patienceMax - b.patience / b.patienceMax;
      });

    let sent = 0;
    for (const pax of candidates) {
      if (sent >= maxGroups) break;
      if (this._sendPassengerToPlatform(pax, platform)) {
        sent++;
      }
    }

    if (sent > 0) {
      this.sound.playTap();
    } else {
      // Check if there are unvalidated tickets waiting for this line
      const unvalidated = this.passengers.filter(
        (p) => p.state === 'waiting' && p.needsTicket && p.lineId === tr.lineId
      );
      if (unvalidated.length > 0) {
        this._addPopup(
          platform.rect.x + platform.rect.w * 0.5,
          platform.rect.y + platform.rect.h * 0.5,
          'Validez les billets (?)',
          '#38BDF8',
          false
        );
      } else if (tr.boarded >= tr.capacity) {
        this._dispatchTrain(platform, true);
      }
    }
    return sent;
  }

  _findPassengerAt(x, y, radius = 26) {
    let best = null;
    let bestD = radius;
    for (const pax of this.passengers) {
      if (pax.state !== 'waiting') continue;
      const d = dist(x, y, pax.x, pax.y);
      if (d < bestD) {
        bestD = d;
        best = pax;
      }
    }
    return best;
  }

  _findPlatformAt(x, y) {
    for (const p of this.platforms) {
      const r = p.rect;
      if (x >= r.x && x <= r.x + r.w && y >= r.y && y <= r.y + r.h) {
        return p;
      }
    }
    return null;
  }

  _isInsideRect(x, y, r, pad = 6) {
    return x >= r.x - pad && x <= r.x + r.w + pad && y >= r.y - pad && y <= r.y + r.h + pad;
  }

  handlePointerDown(x, y, pointerId) {
    if (this.state !== 'playing') return;
    this.sound.unlock();

    if (this.pointer.active) return;
    this.pointer.active = true;
    this.pointer.id = pointerId;
    this.pointer.startX = x;
    this.pointer.startY = y;
    this.pointer.x = x;
    this.pointer.y = y;
    this.pointer.dragging = false;
    this.pointer.dragLineId = null;
    this.pointer.dragPassengerIds = [];
    this.pointer.swipedTicket = false;

    // 1. Check platform interactions first (Lock badge, Incident repair, Depart button, or Platform tap)
    const plat = this._findPlatformAt(x, y);
    if (plat) {
      if (this.upgrades.dedicatedTracks > 0 && this._isInsideRect(x, y, plat.lockBtn, 8)) {
        this.cyclePlatformLock(plat.index);
        this.pointer.active = false;
        return;
      }

      if (plat.incident) {
        plat.incident.tapsLeft -= 1;
        this._spawnSparks(x, y, '#F59E0B', 8);
        if (plat.incident.tapsLeft <= 0) {
          plat.incident = null;
          this.money += 25;
          this.score += 40;
          this.sound.playRepair(true);
          this._addPopup(
            plat.rect.x + plat.rect.w * 0.5,
            plat.rect.y + plat.rect.h * 0.5,
            'Voie réparée ! +25 €',
            '#34D399',
            true
          );
          this._emitHud(true);
        } else {
          this.sound.playRepair(false);
        }
        this.pointer.active = false;
        return;
      }

      if (plat.train && plat.train.state === 'docked') {
        if (plat.train.boarded > 0 && this._isInsideRect(x, y, plat.departBtn, 8)) {
          this._dispatchTrain(plat, true);
          this.pointer.active = false;
          return;
        }
        // Tap on train/platform calls matching waiting passengers!
        this._boardMatchingOnPlatform(plat, 3 + this.upgrades.capacity);
        this.pointer.active = false;
        return;
      }
    }

    // 2. Check passenger hit
    const pax = this._findPassengerAt(x, y, 28);
    if (pax) {
      if (pax.needsTicket) {
        this._validatePassengerTicket(pax, false);
        this.pointer.swipedTicket = true;
        return;
      }
      // Prepare possible drag or tap-to-board
      this.pointer.dragLineId = pax.lineId;
      this.pointer.dragPassengerIds = [pax.id];
    }
  }

  handlePointerMove(x, y, pointerId) {
    if (!this.pointer.active || this.pointer.id !== pointerId) return;
    this.pointer.x = x;
    this.pointer.y = y;

    const moved = dist(this.pointer.startX, this.pointer.startY, x, y);

    // Swipe-validate tickets!
    if (this.pointer.swipedTicket || !this.pointer.dragLineId) {
      const hitTicket = this._findPassengerAt(x, y, 28);
      if (hitTicket && hitTicket.needsTicket) {
        this._validatePassengerTicket(hitTicket, false);
        this.pointer.swipedTicket = true;
      }
      return;
    }

    if (moved > 12) {
      this.pointer.dragging = true;
      // Scoop up nearby matching ready passengers as user drags!
      const hit = this._findPassengerAt(x, y, 30);
      if (
        hit &&
        !hit.needsTicket &&
        hit.lineId === this.pointer.dragLineId &&
        !this.pointer.dragPassengerIds.includes(hit.id)
      ) {
        this.pointer.dragPassengerIds.push(hit.id);
        this.sound.playTap();
      }
    }
  }

  handlePointerUp(x, y, pointerId) {
    if (!this.pointer.active || this.pointer.id !== pointerId) return;

    if (this.pointer.dragLineId && this.pointer.dragPassengerIds.length > 0) {
      const selected = this.pointer.dragPassengerIds
        .map((id) => this.passengers.find((p) => p.id === id && p.state === 'waiting' && !p.needsTicket))
        .filter(Boolean);

      if (this.pointer.dragging) {
        // Dropped onto a platform?
        const plat = this._findPlatformAt(x, y);
        if (plat && plat.train && plat.train.state === 'docked') {
          if (plat.train.lineId === this.pointer.dragLineId) {
            let sent = 0;
            for (const pax of selected) {
              if (this._sendPassengerToPlatform(pax, plat)) sent++;
            }
            if (sent > 0) {
              this.sound.playTap();
            } else {
              this.sound.playError();
              plat.errorFlash = 1;
              this._addPopup(x, y - 10, 'Train complet !', '#F59E0B', false);
            }
          } else {
            this.sound.playError();
            plat.errorFlash = 1;
            this._addPopup(x, y - 10, `Mauvaise ligne !`, '#EF4444', false);
          }
        }
      } else if (selected.length > 0) {
        // Quick tap on a valid passenger -> auto-send to best docked train of their line!
        const pax = selected[0];
        const matchingPlats = this.platforms
          .filter(
            (p) =>
              p.train &&
              p.train.state === 'docked' &&
              p.train.lineId === pax.lineId &&
              p.train.capacity - (p.train.boarded + p.train.incoming) >= pax.size
          )
          .sort((a, b) => a.train.dwellLeft - b.train.dwellLeft);

        if (matchingPlats.length > 0) {
          this._sendPassengerToPlatform(pax, matchingPlats[0]);
          this.sound.playTap();
        } else {
          const line = LINE_BY_ID[pax.lineId];
          this._addPopup(pax.x, pax.y - 18, `Ligne ${line.id} en attente`, line.color, false);
        }
      }
    }

    this.pointer.active = false;
    this.pointer.id = null;
    this.pointer.dragging = false;
    this.pointer.dragLineId = null;
    this.pointer.dragPassengerIds = [];
    this.pointer.swipedTicket = false;
  }

  getFormattedClock() {
    const mins = Math.floor(this.clockMinutes) % (24 * 60);
    const hh = String(Math.floor(mins / 60)).padStart(2, '0');
    const mm = String(mins % 60).padStart(2, '0');
    return `${hh}:${mm}`;
  }

  _emitHud(force = false) {
    this.onStateChange({
      state: this.state,
      money: this.money,
      score: this.score,
      bestScore: this.bestScore,
      lives: this.lives,
      maxLives: GAME_CONFIG.maxLives,
      combo: this.combo,
      wave: this.wave,
      rushHour: this.rushHourTimer > 0,
      rushLeft: Math.ceil(this.rushHourTimer),
      clock: this.getFormattedClock(),
      canAffordUpgrade: this.canAffordAnyUpgrade(),
      upgrades: { ...this.upgrades },
      force,
    });
  }

  // -------------------- RENDERING --------------------

  render() {
    const ctx = this.ctx;
    ctx.save();
    ctx.scale(this.dpr, this.dpr);

    // Subtle screen shake
    if (this.shakeTime > 0) {
      const mag = this.shakeIntensity * (this.shakeTime / 0.28);
      ctx.translate((Math.random() - 0.5) * mag, (Math.random() - 0.5) * mag);
    }

    // Station architectural limestone background
    ctx.fillStyle = '#EAE4D8';
    ctx.fillRect(0, 0, this.width, this.height);

    this._renderSignalBar(ctx);
    this._renderHall(ctx);
    this._renderPlatforms(ctx);
    this._renderScanPulses(ctx);
    this._renderPassengers(ctx);
    this._renderDragTether(ctx);
    this._renderParticles(ctx);
    this._renderPopups(ctx);

    ctx.restore();
  }

  _renderSignalBar(ctx) {
    const { signalH } = this.layout;
    if (!signalH) return;

    // Solari dark charcoal bar
    ctx.fillStyle = this.rushHourTimer > 0 ? '#3B1818' : '#17191E';
    ctx.fillRect(0, 0, this.width, signalH);

    // Warm brass bottom trim
    ctx.fillStyle = this.rushHourTimer > 0 ? '#EF4444' : '#C8922E';
    ctx.fillRect(0, signalH - 2, this.width, 2);

    ctx.font = '700 10px ui-monospace, SFMono-Regular, Menlo, monospace';
    ctx.textBaseline = 'middle';
    ctx.textAlign = 'left';
    ctx.fillStyle = this.rushHourTimer > 0 ? '#FCA5A5' : '#A89F91';
    const title = this.rushHourTimer > 0 ? `POINTE ×1.5 (${Math.ceil(this.rushHourTimer)}s)` : 'APPROCHE';
    ctx.fillText(title, 12, signalH / 2);

    // Upcoming train pills
    const startX = this.rushHourTimer > 0 ? 132 : 82;
    const pillH = 22;
    const pillW = Math.min(76, (this.width - startX - 18) / 3 - 6);

    this.incomingQueue.slice(0, 3).forEach((spec, idx) => {
      const line = LINE_BY_ID[spec.lineId];
      const px = startX + idx * (pillW + 7);
      const py = (signalH - pillH) / 2;

      ctx.globalAlpha = idx === 0 ? 1 : 0.72 - idx * 0.14;
      roundRectPath(ctx, px, py, pillW, pillH, 6);
      ctx.fillStyle = '#252932';
      ctx.fill();
      ctx.strokeStyle = line.color;
      ctx.lineWidth = idx === 0 ? 1.8 : 1;
      ctx.stroke();

      // Badge dot
      this._drawLineBadge(ctx, px + 13, py + pillH / 2, 8.5, line);

      ctx.font = '700 10px ui-monospace, SFMono-Regular, Menlo, monospace';
      ctx.fillStyle = '#F8FAFC';
      ctx.textAlign = 'left';
      ctx.fillText(spec.isExpress ? `${line.short}⚡` : line.short, px + 26, py + pillH / 2 + 0.5);
      ctx.globalAlpha = 1;
    });
  }

  _renderHall(ctx) {
    const { hallArea, boothRect } = this.layout;
    if (!hallArea) return;

    // Hall slab with subtle inset shadow
    roundRectPath(ctx, hallArea.x, hallArea.y, hallArea.w, hallArea.h, 14);
    ctx.fillStyle = '#F5F0E6';
    ctx.fill();
    ctx.strokeStyle = '#D6CEBF';
    ctx.lineWidth = 1.5;
    ctx.stroke();

    // Subtle terrazzo floor tiles
    ctx.save();
    roundRectPath(ctx, hallArea.x, hallArea.y, hallArea.w, hallArea.h, 14);
    ctx.clip();

    ctx.strokeStyle = 'rgba(180, 170, 152, 0.22)';
    ctx.lineWidth = 1;
    const tile = 32;
    for (let x = hallArea.x + tile; x < hallArea.x + hallArea.w; x += tile) {
      ctx.beginPath();
      ctx.moveTo(x, hallArea.y);
      ctx.lineTo(x, hallArea.y + hallArea.h);
      ctx.stroke();
    }
    for (let y = hallArea.y + tile; y < hallArea.y + hallArea.h; y += tile) {
      ctx.beginPath();
      ctx.moveTo(hallArea.x, y);
      ctx.lineTo(hallArea.x + hallArea.w, y);
      ctx.stroke();
    }

    // Header label inside hall
    const maxWaiting = this.getMaxWaitingPassengers();
    const waitingCount = this.passengers.filter((p) => p.state === 'waiting').length;
    ctx.font = '700 10px system-ui, -apple-system, sans-serif';
    ctx.fillStyle = '#8C8170';
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    ctx.fillText('HALL DES VOYAGEURS', hallArea.x + 12, hallArea.y + 15);

    ctx.textAlign = 'right';
    ctx.fillStyle = waitingCount >= maxWaiting - 4 ? '#DC2626' : '#8C8170';
    ctx.fillText(
      `${waitingCount}/${maxWaiting}`,
      hallArea.x + hallArea.w - 12,
      hallArea.y + 15
    );

    // Ticket booth / entrance kiosk (center bottom)
    if (boothRect) {
      roundRectPath(ctx, boothRect.x, boothRect.y, boothRect.w, boothRect.h, 8);
      ctx.fillStyle = '#23272F';
      ctx.fill();
      ctx.strokeStyle = '#C8922E';
      ctx.lineWidth = 1.6;
      ctx.stroke();

      ctx.font = '700 9.5px ui-monospace, SFMono-Regular, Menlo, monospace';
      ctx.fillStyle = '#E7BA61';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText('GUICHET / ENTRÉE', boothRect.x + boothRect.w / 2, boothRect.y + boothRect.h / 2 + 0.5);
    }

    // Visual station upgrades inside the Hall
    if (this.upgrades.cafe > 0) {
      this._renderCafe(ctx);
    }
    if (this.upgrades.autoTicket > 0) {
      this._renderKiosks(ctx);
    }
    if (this.upgrades.announcements > 0) {
      this._renderSpeakers(ctx);
    }

    ctx.restore();
  }

  _renderCafe(ctx) {
    const r = this.layout.cafeRect;
    if (!r) return;
    const lvl = this.upgrades.cafe;

    ctx.save();
    // Warm cozy floor rug / glow
    roundRectPath(ctx, r.x, r.y, r.w, r.h, 9);
    ctx.fillStyle = 'rgba(217, 119, 6, 0.12)';
    ctx.fill();
    ctx.strokeStyle = 'rgba(180, 83, 9, 0.35)';
    ctx.lineWidth = 1.2;
    ctx.stroke();

    // Bistro tables (1 to 3) along the upper half of cafe area
    const tableCount = Math.min(3, lvl);
    const tableY = r.y + 13;
    const spacing = r.w / (tableCount + 1);
    for (let i = 0; i < tableCount; i++) {
      const tx = r.x + spacing * (i + 1);

      // Tiny chairs flanking table
      ctx.fillStyle = '#8B5A2B';
      ctx.beginPath();
      ctx.arc(tx - 9, tableY, 2.6, 0, Math.PI * 2);
      ctx.arc(tx + 9, tableY, 2.6, 0, Math.PI * 2);
      ctx.fill();

      // Round cream marble bistro table
      ctx.fillStyle = '#FFFDF9';
      ctx.strokeStyle = '#B45309';
      ctx.lineWidth = 1.3;
      ctx.beginPath();
      ctx.arc(tx, tableY, 6.2, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();

      // Tiny coffee cup on table
      ctx.fillStyle = '#451A03';
      ctx.beginPath();
      ctx.arc(tx + 1, tableY, 2.1, 0, Math.PI * 2);
      ctx.fill();

      // Rising warm steam wisp
      const phase = (this.elapsed * 1.6 + i * 0.7) % 1;
      const sy = tableY - 5 - phase * 9;
      const sx = tx + Math.sin(this.elapsed * 4 + i * 2) * 2;
      ctx.strokeStyle = `rgba(180, 120, 60, ${0.55 * (1 - phase)})`;
      ctx.lineWidth = 1.2;
      ctx.beginPath();
      ctx.moveTo(sx, sy + 3);
      ctx.quadraticCurveTo(sx + 2.5, sy, sx, sy - 3);
      ctx.stroke();
    }

    // Espresso counter & striped terracotta-cream French awning at bottom
    const counterH = 18;
    const counterY = r.y + r.h - counterH - 2;
    roundRectPath(ctx, r.x + 3, counterY, r.w - 6, counterH, 5);
    ctx.fillStyle = '#4A2511';
    ctx.fill();

    // Striped awning along top of counter
    const awningH = 6;
    const stripes = Math.max(4, Math.floor((r.w - 8) / 8));
    const sw = (r.w - 8) / stripes;
    for (let s = 0; s < stripes; s++) {
      ctx.fillStyle = s % 2 === 0 ? '#C84B31' : '#FAF3E6';
      ctx.fillRect(r.x + 4 + s * sw, counterY, sw + 0.5, awningH);
    }

    // Brass café label
    ctx.font = '800 8.5px ui-monospace, SFMono-Regular, Menlo, monospace';
    ctx.fillStyle = '#FDE68A';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(`CAFÉ ${'★'.repeat(lvl)}`, r.x + r.w / 2, counterY + awningH + (counterH - awningH) / 2 + 0.5);

    ctx.restore();
  }

  _renderKiosks(ctx) {
    const r = this.layout.kioskRect;
    if (!r) return;
    const lvl = this.upgrades.autoTicket;

    ctx.save();
    // Cool cyan tech floor pad
    roundRectPath(ctx, r.x, r.y, r.w, r.h, 9);
    ctx.fillStyle = 'rgba(14, 165, 233, 0.1)';
    ctx.fill();
    ctx.strokeStyle = 'rgba(2, 132, 199, 0.35)';
    ctx.lineWidth = 1.2;
    ctx.stroke();

    // 1 to 3 sleek automated e-ticket kiosks
    const count = Math.min(3, lvl);
    const kW = Math.min(24, Math.floor((r.w - 10 - (count - 1) * 5) / count));
    const kH = Math.min(28, r.h - 14);
    const totalW = count * kW + (count - 1) * 5;
    const startX = r.x + (r.w - totalW) / 2;
    const kY = r.y + 4;

    for (let i = 0; i < count; i++) {
      const kx = startX + i * (kW + 5);

      // Kiosk metallic chassis
      roundRectPath(ctx, kx, kY, kW, kH, 4);
      ctx.fillStyle = '#1E293B';
      ctx.fill();
      ctx.strokeStyle = '#38BDF8';
      ctx.lineWidth = 1.2;
      ctx.stroke();

      // Glowing cyan screen
      const scrX = kx + 3;
      const scrY = kY + 5;
      const scrW = kW - 6;
      const scrH = Math.max(8, kH - 13);
      roundRectPath(ctx, scrX, scrY, scrW, scrH, 2);
      ctx.fillStyle = '#0284C7';
      ctx.fill();

      // Animated scanner bar moving inside screen
      const scanPos = (this.elapsed * 1.4 + i * 0.33) % 1;
      ctx.fillStyle = '#BAE6FD';
      ctx.fillRect(scrX + 1, scrY + scanPos * (scrH - 2), scrW - 2, 2);

      // Pulsing status LED on top
      const blink = 0.55 + 0.45 * Math.sin(this.elapsed * 5 + i * 1.8);
      ctx.fillStyle = `rgba(52, 211, 153, ${blink})`;
      ctx.beginPath();
      ctx.arc(kx + kW / 2, kY + 2.5, 1.5, 0, Math.PI * 2);
      ctx.fill();

      // Ticket slot at bottom of kiosk
      ctx.fillStyle = '#94A3B8';
      ctx.fillRect(kx + 4, kY + kH - 4.5, kW - 8, 2);
    }

    // Micro label at bottom
    ctx.font = '800 8px ui-monospace, SFMono-Regular, Menlo, monospace';
    ctx.fillStyle = '#0369A1';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(`BORNES ×${lvl}`, r.x + r.w / 2, r.y + r.h - 5.5);

    ctx.restore();
  }

  _renderSpeakers(ctx) {
    const h = this.layout.hallArea;
    if (!h) return;
    const lvl = this.upgrades.announcements;
    const anyBoarding = this.passengers.some((p) => p.state === 'boarding');
    const waveSpeed = anyBoarding ? 3.2 : 1.4;

    // Position speakers cleanly along the upper hall cornice (clear of title text)
    const positions = [];
    if (lvl >= 1) {
      positions.push({ x: h.x + 14, y: h.y + 30, angle: 0.45 });
      positions.push({ x: h.x + h.w - 14, y: h.y + 30, angle: Math.PI - 0.45 });
    }
    if (lvl >= 2) {
      positions.push({ x: h.x + h.w * 0.5, y: h.y + 24, angle: Math.PI / 2 });
    }
    if (lvl >= 3) {
      positions.push({ x: h.x + h.w * 0.3, y: h.y + 26, angle: Math.PI / 2 + 0.15 });
      positions.push({ x: h.x + h.w * 0.7, y: h.y + 26, angle: Math.PI / 2 - 0.15 });
    }

    ctx.save();
    for (let i = 0; i < positions.length; i++) {
      const sp = positions[i];
      ctx.save();
      ctx.translate(sp.x, sp.y);
      ctx.rotate(sp.angle);

      // Animated golden sound waves
      const rings = lvl >= 3 ? 3 : 2;
      for (let rIdx = 0; rIdx < rings; rIdx++) {
        const phase = (this.elapsed * waveSpeed + rIdx / rings + i * 0.2) % 1;
        const radius = 8 + phase * (anyBoarding ? 18 : 11);
        const alpha = (1 - phase) * (anyBoarding ? 0.65 : 0.3);
        ctx.strokeStyle = `rgba(200, 146, 46, ${alpha})`;
        ctx.lineWidth = anyBoarding ? 1.8 : 1.2;
        ctx.beginPath();
        ctx.arc(5, 0, radius, -0.58, 0.58);
        ctx.stroke();
      }

      // Speaker bracket & acoustic horn silhouette
      ctx.fillStyle = '#23272F';
      roundRectPath(ctx, -6, -4, 7, 8, 2);
      ctx.fill();

      ctx.fillStyle = '#C8922E';
      ctx.beginPath();
      ctx.moveTo(0, -3.5);
      ctx.lineTo(7, -6.5);
      ctx.lineTo(7, 6.5);
      ctx.lineTo(0, 3.5);
      ctx.closePath();
      ctx.fill();

      ctx.strokeStyle = '#1E232B';
      ctx.lineWidth = 1;
      ctx.stroke();

      ctx.restore();
    }
    ctx.restore();
  }

  _renderPlatforms(ctx) {
    for (const p of this.platforms) {
      const { rect, trackRect, departBtn } = p;
      const tr = p.train;

      // Platform container shadow + concrete deck
      roundRectPath(ctx, rect.x, rect.y, rect.w, rect.h, 12);
      ctx.fillStyle = '#DFD8CB';
      ctx.fill();

      // Highlight border when compatible drag hovers or receives passenger
      const isDragCompatible =
        this.pointer.dragging &&
        tr &&
        tr.state === 'docked' &&
        tr.lineId === this.pointer.dragLineId &&
        tr.boarded + tr.incoming < tr.capacity;

      if (p.errorFlash > 0) {
        ctx.strokeStyle = `rgba(239, 68, 68, ${p.errorFlash})`;
        ctx.lineWidth = 3;
        ctx.stroke();
      } else if (isDragCompatible || p.highlight > 0) {
        ctx.strokeStyle = isDragCompatible ? '#22C55E' : '#C8922E';
        ctx.lineWidth = 2.5;
        ctx.stroke();
      } else {
        ctx.strokeStyle = '#C9C0B0';
        ctx.lineWidth = 1.2;
        ctx.stroke();
      }

      // Clip interior for track bed and train animation
      ctx.save();
      roundRectPath(ctx, rect.x, rect.y, rect.w, rect.h, 12);
      ctx.clip();

      // Track gravel bed
      ctx.fillStyle = '#22262E';
      ctx.fillRect(trackRect.x, trackRect.y, trackRect.w, trackRect.h);

      // Wooden railway sleepers
      ctx.fillStyle = '#333844';
      const tieStep = 14;
      for (let tx = trackRect.x + 6; tx < trackRect.x + trackRect.w; tx += tieStep) {
        ctx.fillRect(tx, trackRect.y + 6, 4, trackRect.h - 12);
      }

      // Steel rails
      ctx.fillStyle = '#6B7485';
      ctx.fillRect(trackRect.x, trackRect.y + Math.round(trackRect.h * 0.25), trackRect.w, 2.2);
      ctx.fillRect(trackRect.x, trackRect.y + Math.round(trackRect.h * 0.72), trackRect.w, 2.2);

      // Physical railway signal post & switch-box when Aiguillage Fixe is unlocked
      if (this.upgrades.dedicatedTracks > 0) {
        this._renderTrackSignal(ctx, p);
      }

      // Yellow safety stripe along platform edge
      ctx.fillStyle = '#EAB308';
      ctx.fillRect(rect.x, trackRect.y + trackRect.h, rect.w, 3);

      // Quai number / lock badge on left of apron
      const apronY = trackRect.y + trackRect.h + 3;
      const apronH = rect.h - trackRect.h - 3;
      const lb = p.lockBtn;
      const lockedLine = p.lockedLineId ? LINE_BY_ID[p.lockedLineId] : null;
      const canLock = this.upgrades.dedicatedTracks > 0;

      // Dedicated line left accent bar along platform
      if (lockedLine) {
        ctx.fillStyle = lockedLine.color;
        ctx.fillRect(rect.x, rect.y, 5, rect.h);
      }

      roundRectPath(ctx, lb.x, lb.y, lb.w, lb.h, 6);
      if (lockedLine) {
        ctx.fillStyle = lockedLine.color;
        ctx.fill();
        ctx.strokeStyle = '#FFFFFF';
        ctx.lineWidth = 1.5;
        ctx.stroke();
      } else {
        ctx.fillStyle = '#1E232B';
        ctx.fill();
        if (canLock) {
          ctx.strokeStyle = '#E7BA61';
          ctx.lineWidth = 1.4;
          ctx.stroke();
        }
      }

      ctx.font = '800 10.5px ui-monospace, SFMono-Regular, Menlo, monospace';
      ctx.fillStyle = lockedLine ? '#FFFFFF' : '#E7BA61';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      const badgeLabel = lockedLine ? `${p.label}·${lockedLine.id}` : canLock ? `${p.label}▾` : p.label;
      ctx.fillText(badgeLabel, lb.x + lb.w / 2, lb.y + lb.h / 2 + 0.5);

      // Incident overlay OR Train rendering
      if (p.incident) {
        this._renderIncident(ctx, p);
      } else if (tr) {
        this._renderTrain(ctx, p, tr);
        this._renderPlatformInfo(ctx, p, tr, apronY, apronH, departBtn);
      } else {
        ctx.font = '600 11px system-ui, -apple-system, sans-serif';
        ctx.fillStyle = lockedLine ? lockedLine.dark : '#827868';
        ctx.textAlign = 'left';
        ctx.textBaseline = 'middle';
        const idleText = lockedLine
          ? `Voie dédiée : ${lockedLine.name} (${lockedLine.id})`
          : 'Voie libre — En attente d’un train';
        ctx.fillText(idleText, lb.x + lb.w + 8, apronY + apronH / 2);
      }

      ctx.restore();
    }
  }

  _renderTrackSignal(ctx, platform) {
    const { trackRect, lockedLineId, train } = platform;
    const lockedLine = lockedLineId ? LINE_BY_ID[lockedLineId] : null;
    const sx = trackRect.x + 10;
    const sy = trackRect.y + Math.max(4, (trackRect.h - 22) / 2);

    ctx.save();
    // Subtle diagonal switch-point blades on ballast when locked
    if (lockedLine) {
      ctx.strokeStyle = lockedLine.color;
      ctx.globalAlpha = 0.55;
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.moveTo(trackRect.x + 18, trackRect.y + trackRect.h * 0.25);
      ctx.lineTo(trackRect.x + 34, trackRect.y + trackRect.h * 0.72);
      ctx.stroke();
      ctx.globalAlpha = 1;
    }

    // Signal housing (SNCB/SNCF style dark target with white border)
    roundRectPath(ctx, sx, sy, 10, 22, 5);
    ctx.fillStyle = '#0F1115';
    ctx.fill();
    ctx.strokeStyle = '#E2E8F0';
    ctx.lineWidth = 1.1;
    ctx.stroke();

    // Top lamp: locked line color or auto green/amber
    const topColor = lockedLine
      ? lockedLine.color
      : train && train.state !== 'departing'
        ? '#F59E0B'
        : '#22C55E';

    // Soft glow halo
    ctx.fillStyle = topColor;
    ctx.globalAlpha = 0.35;
    ctx.beginPath();
    ctx.arc(sx + 5, sy + 6.5, 5.5, 0, Math.PI * 2);
    ctx.fill();
    ctx.globalAlpha = 1;

    ctx.fillStyle = topColor;
    ctx.beginPath();
    ctx.arc(sx + 5, sy + 6.5, 2.6, 0, Math.PI * 2);
    ctx.fill();

    // Bottom lamp: crisp white lock indicator when locked, dim slate when auto
    ctx.fillStyle = lockedLine ? '#F8FAFC' : '#334155';
    ctx.beginPath();
    ctx.arc(sx + 5, sy + 15.5, 2.2, 0, Math.PI * 2);
    ctx.fill();

    ctx.restore();
  }

  _renderIncident(ctx, platform) {
    const { rect, trackRect, incident } = platform;
    const pulse = 0.5 + 0.5 * Math.sin(incident.pulse);

    // Hazard tint on track
    ctx.fillStyle = `rgba(217, 119, 6, ${0.22 + pulse * 0.14})`;
    ctx.fillRect(trackRect.x, trackRect.y, trackRect.w, trackRect.h);

    // Diagonal hazard bars
    ctx.strokeStyle = 'rgba(245, 158, 11, 0.45)';
    ctx.lineWidth = 6;
    for (let x = trackRect.x - 20; x < trackRect.x + trackRect.w + 20; x += 26) {
      ctx.beginPath();
      ctx.moveTo(x, trackRect.y);
      ctx.lineTo(x + 18, trackRect.y + trackRect.h);
      ctx.stroke();
    }

    // Center repair button pill
    const pillW = Math.min(200, rect.w - 30);
    const pillH = 28;
    const px = rect.x + (rect.w - pillW) / 2;
    const py = trackRect.y + (trackRect.h - pillH) / 2;

    roundRectPath(ctx, px, py, pillW, pillH, 14);
    ctx.fillStyle = '#17191E';
    ctx.fill();
    ctx.strokeStyle = '#F59E0B';
    ctx.lineWidth = 2;
    ctx.stroke();

    ctx.font = '800 11px system-ui, -apple-system, sans-serif';
    ctx.fillStyle = '#FDE68A';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(`🔧 INCIDENT — Tapez ×${incident.tapsLeft}`, px + pillW / 2, py + pillH / 2 + 0.5);
  }

  _renderTrain(ctx, platform, tr) {
    const { trackRect } = platform;
    const line = LINE_BY_ID[tr.lineId];

    // Visual length & coach upgrades scale with Rames Longues / train capacity
    const trainTier = clamp(
      Math.max(this.upgrades.capacity, Math.floor((tr.capacity - GAME_CONFIG.baseTrainCapacity) / 2)),
      0,
      3
    );
    const widthRatios = [0.80, 0.85, 0.89, 0.92];
    const trainW = trackRect.w * widthRatios[trainTier];
    const trainH = Math.min(54, Math.max(30, trackRect.h - 14));
    const cornerR = Math.min(18, trainH * 0.36);
    const baseLeft = trackRect.x + (trackRect.w - trainW) / 2 + (this.upgrades.dedicatedTracks > 0 ? 6 : 0);
    const tx = baseLeft + tr.progress * (trackRect.w + 30);
    const ty = trackRect.y + (trackRect.h - trainH) / 2;

    // Subtle boarding pulse scale
    const bounce = tr.pulse > 0 ? Math.sin(tr.pulse * Math.PI) * 2 : 0;

    ctx.save();
    ctx.translate(0, -bounce);

    // Shadow under train
    roundRectPath(ctx, tx + 2, ty + 4, trainW, trainH, cornerR);
    ctx.fillStyle = 'rgba(0, 0, 0, 0.38)';
    ctx.fill();

    // Train body (modern European brushed silver-cream hull)
    roundRectPath(ctx, tx, ty, trainW, trainH, cornerR);
    ctx.fillStyle = '#F4F1EA';
    ctx.fill();

    // Line color aerodynamic stripe along lower body
    ctx.save();
    roundRectPath(ctx, tx, ty, trainW, trainH, cornerR);
    ctx.clip();

    ctx.fillStyle = line.color;
    ctx.fillRect(tx, ty + trainH * 0.64, trainW, trainH * 0.36);

    // Express or upgraded First-Class brass roof accent
    if (tr.isExpress || trainTier >= 2) {
      ctx.fillStyle = tr.isExpress ? '#F59E0B' : '#C8922E';
      ctx.fillRect(tx, ty, trainW, tr.isExpress ? 3.5 : 2.5);
    }

    // Articulated carriage coupling bellows for upgraded Rames Longues (tier 1..3)
    if (trainTier >= 1) {
      const jointCount = Math.min(2, trainTier);
      for (let j = 1; j <= jointCount; j++) {
        const jx = tx + 34 + ((trainW - 62) * j) / (jointCount + 1);
        ctx.fillStyle = '#2B313C';
        ctx.fillRect(jx - 2.5, ty, 5, trainH);
        ctx.fillStyle = '#475569';
        ctx.fillRect(jx - 0.8, ty + 2, 1.6, trainH - 4);
      }
    }

    // Front aerodynamic cockpit (right side, facing departure direction)
    ctx.fillStyle = '#1E232B';
    ctx.beginPath();
    ctx.moveTo(tx + trainW - 22, ty + 4);
    ctx.lineTo(tx + trainW - 4, ty + trainH * 0.32);
    ctx.lineTo(tx + trainW - 4, ty + trainH * 0.68);
    ctx.lineTo(tx + trainW - 22, ty + trainH - 4);
    ctx.closePath();
    ctx.fill();

    // Headlights
    ctx.fillStyle = '#FEF08A';
    ctx.beginPath();
    ctx.arc(tx + trainW - 5, ty + trainH * 0.34, 2.2, 0, Math.PI * 2);
    ctx.arc(tx + trainW - 5, ty + trainH * 0.66, 2.2, 0, Math.PI * 2);
    ctx.fill();

    ctx.restore();

    // Outer subtle contour
    roundRectPath(ctx, tx, ty, trainW, trainH, cornerR);
    ctx.strokeStyle = tr.boarded >= tr.capacity ? '#F59E0B' : 'rgba(23, 25, 30, 0.35)';
    ctx.lineWidth = tr.boarded >= tr.capacity ? 2.2 : 1.2;
    ctx.stroke();

    // Overhead diamond roof pantograph(s) for upgraded Rames Longues
    if (trainTier >= 1) {
      const pantoPositions = trainTier >= 2 ? [0.28, 0.68] : [0.48];
      ctx.save();
      ctx.strokeStyle = '#94A3B8';
      ctx.lineWidth = 1.4;
      for (const ratio of pantoPositions) {
        const px = tx + trainW * ratio;
        const py = ty + 2;
        ctx.beginPath();
        ctx.moveTo(px - 6, py);
        ctx.lineTo(px, py - 5);
        ctx.lineTo(px + 6, py);
        ctx.stroke();
        ctx.strokeStyle = '#E7BA61';
        ctx.beginPath();
        ctx.moveTo(px - 5, py - 5);
        ctx.lineTo(px + 5, py - 5);
        ctx.stroke();
        ctx.strokeStyle = '#94A3B8';
      }
      ctx.restore();
    }

    // Line badge on tail/left side of train
    this._drawLineBadge(ctx, tx + 18, ty + trainH / 2, Math.min(11, trainH * 0.36), line);

    // Seat windows (visually light up warm gold/line tint as passengers board!)
    const seatAreaLeft = tx + 36;
    const seatAreaW = Math.max(40, trainW - 68);
    const gap = 4;
    const slotW = Math.min(18, (seatAreaW - gap * (tr.capacity - 1)) / tr.capacity);
    const totalW = tr.capacity * slotW + (tr.capacity - 1) * gap;
    const startX = seatAreaLeft + (seatAreaW - totalW) / 2;
    const winH = Math.max(9, trainH * 0.38);
    const winY = ty + trainH * 0.16;

    for (let s = 0; s < tr.capacity; s++) {
      const sx = startX + s * (slotW + gap);
      const isFilled = s < tr.boarded;
      const isIncoming = !isFilled && s < tr.boarded + tr.incoming;
      roundRectPath(ctx, sx, winY, slotW, winH, 3);
      if (isFilled) {
        ctx.fillStyle = '#FBBF24';
      } else if (isIncoming) {
        ctx.fillStyle = 'rgba(251, 191, 36, 0.38)';
      } else {
        ctx.fillStyle = '#2B313C';
      }
      ctx.fill();
    }

    // Open door indicator glow along bottom edge
    if (tr.doorOpen > 0.1) {
      ctx.fillStyle = `rgba(254, 240, 138, ${0.45 * tr.doorOpen})`;
      ctx.fillRect(tx + trainW * 0.32, ty + trainH - 3, trainW * 0.34, 3.5);
    }

    ctx.restore();
  }

  _renderPlatformInfo(ctx, platform, tr, apronY, apronH, departBtn) {
    const line = LINE_BY_ID[tr.lineId];
    const infoLeft = platform.lockBtn.x + platform.lockBtn.w + 8;
    const midY = apronY + apronH / 2;

    // Destination text & seat counter
    ctx.font = '700 11px system-ui, -apple-system, sans-serif';
    ctx.fillStyle = '#1E232B';
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    const destLabel = `${line.name} ${tr.boarded}/${tr.capacity}`;
    ctx.fillText(destLabel, infoLeft, midY - 4);

    // Departure countdown bar under destination text
    const barW = Math.max(48, departBtn.x - infoLeft - 12);
    const barH = 4.5;
    const barY = midY + 7;
    const ratio = clamp(tr.dwellLeft / tr.dwellMax, 0, 1);

    roundRectPath(ctx, infoLeft, barY, barW, barH, 3);
    ctx.fillStyle = '#C4BAA8';
    ctx.fill();

    if (ratio > 0 && tr.state === 'docked') {
      roundRectPath(ctx, infoLeft, barY, Math.max(4, barW * ratio), barH, 3);
      ctx.fillStyle = ratio < 0.25 ? '#DC2626' : ratio < 0.5 ? '#D97706' : line.color;
      ctx.fill();
    }

    // Tactile "DÉPART" button when docked
    if (tr.state === 'docked') {
      const isFull = tr.boarded >= tr.capacity;
      const canDepart = tr.boarded > 0;
      const pulse = isFull ? 0.5 + 0.5 * Math.sin(this.elapsed * 9) : 0;

      roundRectPath(ctx, departBtn.x, departBtn.y, departBtn.w, departBtn.h, 7);
      if (isFull) {
        ctx.fillStyle = pulse > 0.5 ? '#D97706' : '#B45309';
      } else if (canDepart) {
        ctx.fillStyle = '#1E232B';
      } else {
        ctx.fillStyle = '#C6BCAE';
      }
      ctx.fill();

      ctx.font = '800 10.5px system-ui, -apple-system, sans-serif';
      ctx.fillStyle = canDepart ? '#FFFBEB' : '#7D7364';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      const btnText = isFull ? 'COMPLET ▶' : 'DÉPART ▶';
      ctx.fillText(btnText, departBtn.x + departBtn.w / 2, departBtn.y + departBtn.h / 2 + 0.5);
    }
  }

  _renderScanPulses(ctx) {
    for (const sp of this.scanPulses) {
      const alpha = sp.life / sp.maxLife;
      ctx.save();
      ctx.strokeStyle = `rgba(56, 189, 248, ${alpha})`;
      ctx.lineWidth = 2.5;
      ctx.setLineDash([6, 4]);
      ctx.beginPath();
      ctx.moveTo(sp.x1, sp.y1);
      ctx.lineTo(sp.x2, sp.y2);
      ctx.stroke();
      ctx.restore();
    }
  }

  _renderPassengers(ctx) {
    // Draw waiting first, boarding on top
    const ordered = [...this.passengers].sort((a, b) => (a.state === 'boarding' ? 1 : 0) - (b.state === 'boarding' ? 1 : 0));

    for (const pax of ordered) {
      const line = LINE_BY_ID[pax.lineId];
      const isSelected = this.pointer.dragPassengerIds.includes(pax.id);
      const bob = pax.state === 'waiting' ? Math.sin(pax.bobPhase) * 1.6 : Math.sin(pax.bobPhase * 2.5) * 2.5;
      const scale = pax.spawnPop * (isSelected ? 1.15 : 1);
      const px = pax.x;
      const py = pax.y + bob;
      const r = pax.size > 1 ? 16 : 14;

      ctx.save();
      ctx.translate(px, py);
      ctx.scale(scale, scale);

      // Patience ring (for waiting passengers)
      if (pax.state === 'waiting') {
        const ratio = clamp(pax.patience / pax.patienceMax, 0, 1);
        const ringColor = ratio > 0.5 ? '#16A34A' : ratio > 0.25 ? '#D97706' : '#DC2626';

        // Urgent pulsing halo when almost angry
        if (ratio < 0.28) {
          const pulse = 0.5 + 0.5 * Math.sin(this.elapsed * 12);
          ctx.beginPath();
          ctx.arc(0, 0, r + 6 + pulse * 3, 0, Math.PI * 2);
          ctx.fillStyle = `rgba(220, 38, 38, ${0.22 * pulse})`;
          ctx.fill();
        }

        ctx.beginPath();
        ctx.arc(0, 0, r + 3.5, 0, Math.PI * 2);
        ctx.strokeStyle = 'rgba(0,0,0,0.1)';
        ctx.lineWidth = 3;
        ctx.stroke();

        ctx.beginPath();
        ctx.arc(0, 0, r + 3.5, -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * ratio);
        ctx.strokeStyle = ringColor;
        ctx.lineWidth = 3;
        ctx.lineCap = 'round';
        ctx.stroke();
      }

      // Selection ring
      if (isSelected) {
        ctx.beginPath();
        ctx.arc(0, 0, r + 7, 0, Math.PI * 2);
        ctx.strokeStyle = '#C8922E';
        ctx.lineWidth = 2.2;
        ctx.stroke();
      }

      // Soft ground shadow
      ctx.beginPath();
      ctx.ellipse(0, r * 0.72, r * 0.78, 4.5, 0, 0, Math.PI * 2);
      ctx.fillStyle = 'rgba(23, 25, 30, 0.18)';
      ctx.fill();

      // Main colored passenger badge token
      this._drawLineBadge(ctx, 0, 0, r, line, pax.isVip);

      // VIP golden crown accent
      if (pax.isVip) {
        ctx.fillStyle = '#F59E0B';
        ctx.strokeStyle = '#1E232B';
        ctx.lineWidth = 1.2;
        ctx.beginPath();
        ctx.moveTo(-7, -r + 1);
        ctx.lineTo(-9, -r - 7);
        ctx.lineTo(-3, -r - 3);
        ctx.lineTo(0, -r - 9);
        ctx.lineTo(3, -r - 3);
        ctx.lineTo(9, -r - 7);
        ctx.lineTo(7, -r + 1);
        ctx.closePath();
        ctx.fill();
        ctx.stroke();
      }

      // Group size pill (×2 / ×3)
      if (pax.size > 1) {
        roundRectPath(ctx, 5, 5, 18, 13, 6);
        ctx.fillStyle = '#17191E';
        ctx.fill();
        ctx.font = '800 9px ui-monospace, SFMono-Regular, Menlo, monospace';
        ctx.fillStyle = '#FFFBEB';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(`×${pax.size}`, 14, 12);
      }

      // Unvalidated ticket bubble (?)
      if (pax.needsTicket) {
        const floatY = -r - 8 + Math.sin(this.elapsed * 7 + pax.id) * 2;
        roundRectPath(ctx, 4, floatY - 9, 19, 17, 6);
        ctx.fillStyle = '#0284C7';
        ctx.fill();
        ctx.strokeStyle = '#FFFFFF';
        ctx.lineWidth = 1.5;
        ctx.stroke();

        ctx.font = '900 11px system-ui, -apple-system, sans-serif';
        ctx.fillStyle = '#FFFFFF';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText('?', 13.5, floatY);
      }

      ctx.restore();
    }
  }

  _drawLineBadge(ctx, x, y, r, line, isVip = false) {
    ctx.save();
    ctx.translate(x, y);

    ctx.fillStyle = line.color;
    ctx.strokeStyle = isVip ? '#FBBF24' : '#FFFFFF';
    ctx.lineWidth = isVip ? 2.6 : 1.8;

    ctx.beginPath();
    if (line.shape === 'circle') {
      ctx.arc(0, 0, r, 0, Math.PI * 2);
    } else if (line.shape === 'square') {
      roundRectPath(ctx, -r * 0.92, -r * 0.92, r * 1.84, r * 1.84, r * 0.38);
    } else if (line.shape === 'diamond') {
      ctx.moveTo(0, -r * 1.08);
      ctx.lineTo(r * 1.08, 0);
      ctx.lineTo(0, r * 1.08);
      ctx.lineTo(-r * 1.08, 0);
      ctx.closePath();
    } else {
      // triangle-rounded shield
      ctx.moveTo(0, -r * 1.08);
      ctx.lineTo(r * 1.04, r * 0.85);
      ctx.lineTo(-r * 1.04, r * 0.85);
      ctx.closePath();
    }
    ctx.fill();
    ctx.stroke();

    ctx.font = `800 ${Math.round(r * 0.98)}px system-ui, -apple-system, sans-serif`;
    ctx.fillStyle = '#FFFFFF';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(line.id, 0, line.shape === 'triangle' ? r * 0.22 : 0.8);

    ctx.restore();
  }

  _renderDragTether(ctx) {
    if (!this.pointer.dragging || this.pointer.dragPassengerIds.length === 0) return;
    const line = LINE_BY_ID[this.pointer.dragLineId];
    if (!line) return;

    ctx.save();
    ctx.strokeStyle = line.color;
    ctx.lineWidth = 3.5;
    ctx.lineCap = 'round';
    ctx.setLineDash([8, 6]);

    for (const id of this.pointer.dragPassengerIds) {
      const pax = this.passengers.find((p) => p.id === id);
      if (!pax) continue;
      ctx.beginPath();
      ctx.moveTo(pax.x, pax.y);
      const midX = (pax.x + this.pointer.x) / 2;
      const midY = (pax.y + this.pointer.y) / 2 - 22;
      ctx.quadraticCurveTo(midX, midY, this.pointer.x, this.pointer.y);
      ctx.stroke();
    }

    // Finger target reticle
    ctx.setLineDash([]);
    ctx.beginPath();
    ctx.arc(this.pointer.x, this.pointer.y, 14, 0, Math.PI * 2);
    ctx.fillStyle = 'rgba(255,255,255,0.22)';
    ctx.fill();
    ctx.strokeStyle = line.color;
    ctx.lineWidth = 2.5;
    ctx.stroke();
    ctx.restore();
  }

  _renderParticles(ctx) {
    for (const pt of this.particles) {
      const alpha = clamp(pt.life / pt.maxLife, 0, 1);
      ctx.save();
      ctx.globalAlpha = alpha;
      ctx.fillStyle = pt.color;
      ctx.beginPath();
      ctx.arc(pt.x, pt.y, pt.r, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    }
  }

  _renderPopups(ctx) {
    for (const pop of this.popups) {
      const alpha = clamp(pop.life / (pop.maxLife * 0.65), 0, 1);
      ctx.save();
      ctx.globalAlpha = alpha;
      ctx.font = pop.big
        ? '800 14px system-ui, -apple-system, sans-serif'
        : '700 12px system-ui, -apple-system, sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';

      // Crisp dark outline for guaranteed readability on both light hall & dark tracks
      ctx.lineWidth = 3.5;
      ctx.strokeStyle = 'rgba(23, 25, 30, 0.85)';
      ctx.strokeText(pop.text, pop.x, pop.y);
      ctx.fillStyle = pop.color;
      ctx.fillText(pop.text, pop.x, pop.y);
      ctx.restore();
    }
  }
}
