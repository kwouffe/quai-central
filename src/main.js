import { UPGRADES, GAME_CONFIG, LINE_BY_ID } from './config.js';
import { SoundEngine } from './audio.js';
import { StationGame } from './game.js';

const stage = document.getElementById('stage');
const canvas = document.getElementById('game-canvas');

// HUD elements
const hudClock = document.getElementById('hud-clock');
const hudMoney = document.getElementById('hud-money');
const hudScore = document.getElementById('hud-score');
const hudComboWrap = document.getElementById('hud-combo-wrap');
const hudCombo = document.getElementById('hud-combo');
const hudLives = document.getElementById('hud-lives');
const btnShop = document.getElementById('btn-shop');
const shopDot = document.getElementById('shop-dot');
const btnMute = document.getElementById('btn-mute');
const iconSoundOn = document.getElementById('icon-sound-on');
const iconSoundOff = document.getElementById('icon-sound-off');
const btnPause = document.getElementById('btn-pause');
const iconPause = document.getElementById('icon-pause');
const iconPlay = document.getElementById('icon-play');
const btnFullscreen = document.getElementById('btn-fullscreen');
const iconFsEnter = document.getElementById('icon-fs-enter');
const iconFsExit = document.getElementById('icon-fs-exit');

// Overlays
const overlayMenu = document.getElementById('overlay-menu');
const overlayPause = document.getElementById('overlay-pause');
const overlayShop = document.getElementById('overlay-shop');
const overlayGameOver = document.getElementById('overlay-gameover');
const banner = document.getElementById('announcement-banner');
const bannerTitle = document.getElementById('banner-title');
const bannerSub = document.getElementById('banner-sub');

const menuBest = document.getElementById('menu-best');
const menuBestVal = document.getElementById('menu-best-val');
const shopWallet = document.getElementById('shop-wallet');
const upgradeList = document.getElementById('upgrade-list');

const sound = new SoundEngine();
let bannerTimer = null;
let shopOpen = false;
let immersiveFallback = false;

// Build heart icons once
const heartSvg = (filled) => `
  <svg class="heart-icon ${filled ? '' : 'lost'}" viewBox="0 0 24 24" fill="${filled ? '#EF4444' : '#64748B'}" aria-hidden="true">
    <path d="M12 21.35l-1.45-1.32C5.4 15.36 2 12.28 2 8.5 2 5.42 4.42 3 7.5 3c1.74 0 3.41.81 4.5 2.09C13.09 3.81 14.76 3 16.5 3 19.58 3 22 5.42 22 8.5c0 3.78-3.4 6.86-8.55 11.54L12 21.35z"/>
  </svg>
`;

function renderLives(lives, maxLives) {
  let html = '';
  for (let i = 0; i < maxLives; i++) {
    html += heartSvg(i < lives);
  }
  hudLives.innerHTML = html;
}

function showBanner(title, sub = '', tone = 'brass', durationMs = 3400) {
  bannerTitle.textContent = title;
  bannerSub.textContent = sub;
  banner.dataset.tone = tone;
  banner.hidden = false;
  clearTimeout(bannerTimer);
  bannerTimer = setTimeout(() => {
    banner.hidden = true;
  }, durationMs);
}

const game = new StationGame(canvas, sound, {
  onStateChange(snap) {
    hudClock.textContent = snap.clock;
    hudMoney.textContent = `${snap.money} €`;
    hudScore.textContent = snap.score.toLocaleString('fr-FR');

    if (snap.combo > 1) {
      hudComboWrap.hidden = false;
      hudCombo.textContent = `×${snap.combo}`;
    } else {
      hudComboWrap.hidden = true;
    }

    renderLives(snap.lives, snap.maxLives);

    const canBuy = snap.canAffordUpgrade && snap.state === 'playing';
    shopDot.hidden = !canBuy;
    btnShop.classList.toggle('affordable', canBuy);

    const isPaused = snap.state === 'paused';
    iconPause.hidden = isPaused;
    iconPlay.hidden = !isPaused;

    if (shopOpen) {
      renderShop();
    }
  },
  onBanner(title, sub, tone) {
    showBanner(title, sub, tone);
  },
  onGameOver(report) {
    shopOpen = false;
    overlayShop.hidden = true;
    overlayPause.hidden = true;
    document.getElementById('go-score').textContent = report.score.toLocaleString('fr-FR');
    document.getElementById('go-best').textContent = report.bestScore.toLocaleString('fr-FR');
    document.getElementById('go-pax').textContent = String(report.passengersBoarded);
    document.getElementById('go-full').textContent = `${report.fullTrainsCount} / ${report.trainsDispatched}`;
    document.getElementById('go-combo').textContent = `×${report.maxCombo}`;
    document.getElementById('go-clock').textContent = report.timeFormatted;
    overlayGameOver.hidden = false;
    updateMenuBest();
  },
});

function updateMenuBest() {
  if (game.bestScore > 0) {
    menuBest.hidden = false;
    menuBestVal.textContent = game.bestScore.toLocaleString('fr-FR');
  }
}

// -------------------- SHOP UI --------------------

function renderShop() {
  shopWallet.textContent = `${game.money} €`;
  upgradeList.innerHTML = '';

  for (const upg of UPGRADES) {
    const lvl = game.upgrades[upg.id] || 0;
    const isMaxed = lvl >= upg.maxLevel;
    const cost = game.getUpgradeCost(upg.id);
    const canAfford = !isMaxed && game.money >= cost;

    const item = document.createElement('div');
    item.className = 'upgrade-item';
    item.innerHTML = `
      <div class="upgrade-main-row">
        <div class="upgrade-icon" aria-hidden="true">${upg.icon}</div>
        <div class="upgrade-info">
          <div class="upgrade-title-row">
            <span class="upgrade-title">${upg.title}</span>
            <span class="upgrade-lvl">Niv. ${lvl}/${upg.maxLevel}</span>
          </div>
          <p class="upgrade-desc">${upg.desc}</p>
        </div>
        <button type="button" class="upgrade-buy-btn ${isMaxed ? 'maxed' : ''}" ${!canAfford ? 'disabled' : ''}>
          ${isMaxed ? 'MAX' : `${cost} €`}
        </button>
      </div>
    `;

    const buyBtn = item.querySelector('.upgrade-buy-btn');
    if (buyBtn && !isMaxed) {
      buyBtn.addEventListener('click', () => {
        if (game.buyUpgrade(upg.id)) {
          renderShop();
        }
      });
    }

    // Platform assignment bar right inside Aiguillage Fixe once unlocked
    if (upg.id === 'dedicatedTracks' && lvl > 0) {
      const lockedCount = game.getLockedPlatformCount();
      const maxLocks = game.getMaxLockedPlatforms();
      const locksBar = document.createElement('div');
      locksBar.className = 'platform-locks-bar';

      const header = document.createElement('div');
      header.className = 'platform-locks-header';
      header.textContent = `Affectation des quais (${lockedCount}/${maxLocks} verrouillés) :`;
      locksBar.appendChild(header);

      const chipRow = document.createElement('div');
      chipRow.className = 'platform-lock-chips';

      for (const plat of game.platforms) {
        const line = plat.lockedLineId ? LINE_BY_ID[plat.lockedLineId] : null;
        const chip = document.createElement('button');
        chip.type = 'button';
        chip.className = `platform-lock-chip ${line ? 'is-locked' : ''}`;
        if (line) {
          chip.style.setProperty('--chip-color', line.color);
        }
        chip.textContent = line ? `${plat.label} · ${line.id} ${line.short}` : `${plat.label} · Auto`;
        chip.addEventListener('click', () => {
          game.cyclePlatformLock(plat.index);
          renderShop();
        });
        chipRow.appendChild(chip);
      }

      locksBar.appendChild(chipRow);
      item.appendChild(locksBar);
    }

    upgradeList.appendChild(item);
  }
}

function openShop() {
  if (game.state !== 'playing' && game.state !== 'paused') return;
  sound.unlock();
  sound.playTap();
  shopOpen = true;
  game.setPaused(true);
  overlayPause.hidden = true;
  renderShop();
  overlayShop.hidden = false;
}

function closeShop() {
  if (!shopOpen) return;
  sound.playTap();
  shopOpen = false;
  overlayShop.hidden = true;
  game.setPaused(false);
}

// -------------------- FULLSCREEN CONTROLLER --------------------

function isNativeFullscreen() {
  return Boolean(
    document.fullscreenElement ||
      document.webkitFullscreenElement ||
      document.msFullscreenElement
  );
}

function canUseNativeFullscreen() {
  const el = document.documentElement;
  return Boolean(
    (el.requestFullscreen || el.webkitRequestFullscreen || el.msRequestFullscreen) &&
      document.fullscreenEnabled !== false
  );
}

function updateFullscreenUI() {
  const active = isNativeFullscreen() || immersiveFallback;
  iconFsEnter.hidden = active;
  iconFsExit.hidden = !active;
  btnFullscreen.classList.toggle('is-active', active);
  btnFullscreen.setAttribute('aria-pressed', String(active));
}

async function toggleFullscreen(forceEnter = false) {
  sound.unlock();
  const el = document.documentElement;
  const active = isNativeFullscreen();

  if (active && !forceEnter) {
    try {
      if (document.exitFullscreen) await document.exitFullscreen();
      else if (document.webkitExitFullscreen) await document.webkitExitFullscreen();
      else if (document.msExitFullscreen) await document.msExitFullscreen();
    } catch {
      // ignore exit error
    }
    immersiveFallback = false;
    updateFullscreenUI();
    return;
  }

  if (!active && canUseNativeFullscreen()) {
    try {
      const req = el.requestFullscreen || el.webkitRequestFullscreen || el.msRequestFullscreen;
      const promise = req.call(el, { navigationUI: 'hide' });
      if (promise && typeof promise.then === 'function') {
        await Promise.race([
          promise,
          new Promise((resolve) => setTimeout(resolve, 250)),
        ]);
      }
      if (isNativeFullscreen()) {
        immersiveFallback = false;
        updateFullscreenUI();
        return;
      }
    } catch {
      // Fallback below (e.g., iOS Safari or blocked gesture)
    }
  }

  // Fallback for iOS Safari where native Fullscreen API is unavailable
  immersiveFallback = forceEnter ? true : !immersiveFallback;
  window.scrollTo(0, 1);
  updateFullscreenUI();
  if (immersiveFallback) {
    showBanner(
      'Mode immersif activé',
      'Sur iPhone : Partager → « Sur l’écran d’accueil » pour un vrai plein écran.',
      'brass',
      4200
    );
  }
}

document.addEventListener('fullscreenchange', () => {
  updateFullscreenUI();
  syncCanvasSize();
});
document.addEventListener('webkitfullscreenchange', () => {
  updateFullscreenUI();
  syncCanvasSize();
});

// -------------------- RESIZE & POINTER BINDINGS --------------------

function syncCanvasSize() {
  const rect = stage.getBoundingClientRect();
  if (rect.width > 0 && rect.height > 0) {
    game.resize(rect.width, rect.height);
  }
}

const resizeObserver = new ResizeObserver(() => syncCanvasSize());
resizeObserver.observe(stage);
window.addEventListener('orientationchange', () => {
  setTimeout(syncCanvasSize, 120);
});

function getCanvasCoords(e) {
  const rect = canvas.getBoundingClientRect();
  return {
    x: e.clientX - rect.left,
    y: e.clientY - rect.top,
  };
}

canvas.addEventListener('pointerdown', (e) => {
  e.preventDefault();
  canvas.setPointerCapture?.(e.pointerId);
  const { x, y } = getCanvasCoords(e);
  game.handlePointerDown(x, y, e.pointerId);
});

canvas.addEventListener('pointermove', (e) => {
  if (!game.pointer.active) return;
  e.preventDefault();
  const { x, y } = getCanvasCoords(e);
  game.handlePointerMove(x, y, e.pointerId);
});

const endPointer = (e) => {
  if (!game.pointer.active) return;
  const { x, y } = getCanvasCoords(e);
  game.handlePointerUp(x, y, e.pointerId);
};

canvas.addEventListener('pointerup', endPointer);
canvas.addEventListener('pointercancel', endPointer);

// -------------------- UI BUTTON EVENTS --------------------

function startNewGame(enterFullscreen = false) {
  overlayMenu.hidden = true;
  overlayPause.hidden = true;
  overlayGameOver.hidden = true;
  overlayShop.hidden = true;
  shopOpen = false;
  if (enterFullscreen) {
    toggleFullscreen(true);
  }
  game.start();
}

document.getElementById('btn-start').addEventListener('click', () => startNewGame(false));
document.getElementById('btn-start-fs').addEventListener('click', () => startNewGame(true));
document.getElementById('btn-retry').addEventListener('click', () => startNewGame(false));

document.getElementById('btn-resume').addEventListener('click', () => {
  overlayPause.hidden = true;
  game.setPaused(false);
});

document.getElementById('btn-restart-pause').addEventListener('click', () => startNewGame(false));

btnPause.addEventListener('click', () => {
  if (game.state === 'menu' || game.state === 'gameover') return;
  if (shopOpen) {
    closeShop();
    return;
  }
  game.togglePause();
  overlayPause.hidden = game.state !== 'paused';
});

btnShop.addEventListener('click', () => {
  if (shopOpen) closeShop();
  else openShop();
});

document.getElementById('btn-close-shop').addEventListener('click', closeShop);

btnMute.addEventListener('click', () => {
  const muted = sound.toggleMute();
  iconSoundOn.hidden = muted;
  iconSoundOff.hidden = !muted;
});

btnFullscreen.addEventListener('click', () => toggleFullscreen(false));

// Keyboard shortcuts for desktop convenience
window.addEventListener('keydown', (e) => {
  if (e.repeat) return;
  if (e.code === 'Space' && (game.state === 'playing' || game.state === 'paused')) {
    e.preventDefault();
    if (shopOpen) closeShop();
    else {
      game.togglePause();
      overlayPause.hidden = game.state !== 'paused';
    }
  } else if (e.key === 'f' || e.key === 'F') {
    toggleFullscreen(false);
  } else if (e.key === 'm' || e.key === 'M') {
    const muted = sound.toggleMute();
    iconSoundOn.hidden = muted;
    iconSoundOff.hidden = !muted;
  } else if ((e.key === 'u' || e.key === 'U') && (game.state === 'playing' || shopOpen)) {
    if (shopOpen) closeShop();
    else openShop();
  }
});

// Auto-pause when tab goes hidden so mobile users don't lose lives on incoming calls
document.addEventListener('visibilitychange', () => {
  if (document.hidden && game.state === 'playing') {
    game.setPaused(true);
    overlayPause.hidden = false;
  }
});

// Boot
renderLives(GAME_CONFIG.maxLives, GAME_CONFIG.maxLives);
updateMenuBest();
syncCanvasSize();
updateFullscreenUI();
game.startRenderLoop();
