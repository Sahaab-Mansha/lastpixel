// DOM interface: menus, HUD, banners, toasts, settings and skins.

import { SKINS, SETUP_OPTIONS, DEFAULT_SETUP, PLAYER } from '../config.js';
import { bus, EV } from '../core/Events.js';
import { store } from '../core/Storage.js';
import { audio } from '../core/Audio.js';
import { drawSkinPreview } from '../gfx/Textures.js';
import { drawPixelText, TitleAnimation } from './PixelFont.js';
import { TeamUpUI } from './TeamUpUI.js';
import { net } from '../net/NetClient.js';
import { TEAM_COLORS } from '../net/sim/shared.js';

const $ = (id) => document.getElementById(id);

// Short description of the chosen setup, e.g. "5 MIN · MANY PIXELS · FEW ENEMIES"
export function setupLabel(setup) {
  const find = (key) => SETUP_OPTIONS[key].find((o) => o.value === setup[key])?.label || '';
  const isDefault = Object.keys(DEFAULT_SETUP).every((k) => setup[k] === DEFAULT_SETUP[k]);
  if (isDefault) return 'Standard game';
  const parts = [];
  parts.push(setup.time ? `${find('time')} LIMIT` : 'NO TIME LIMIT');
  parts.push(`${find('pixels')} PIXELS`);
  parts.push(setup.enemies === 'none' ? 'NO ENEMIES' : `${find('enemies')} ENEMIES`);
  return parts.join(' · ');
}

export const formatTime = (sec) => {
  const s = Math.floor(sec);
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
};

const HEART =
  '<svg viewBox="0 0 7 6" shape-rendering="crispEdges"><path fill="#ff3355" d="M1 0h2v1h1V0h2v1h1v2H6v1H5v1H4v1H3V5H2V4H1V3H0V1h1z"/><path fill="#ff9aae" d="M1 1h1v1H1z"/></svg>';

const SPEAKER_ON =
  '<svg viewBox="0 0 10 10" shape-rendering="crispEdges"><path fill="currentColor" d="M1 3h2l3-2v8L3 7H1z"/><path fill="currentColor" d="M7 3h1v4H7zM8 2h1v6H8z" opacity=".8"/></svg>';
const SPEAKER_OFF =
  '<svg viewBox="0 0 10 10" shape-rendering="crispEdges"><path fill="currentColor" d="M1 3h2l3-2v8L3 7H1z"/><path fill="#ff3355" d="M7 3h1v1H7zM9 3h1v1H9zM8 4h1v2H8zM7 6h1v1H7zM9 6h1v1H9z"/></svg>';

export class UI {
  constructor(actions) {
    this.actions = actions; // { start, resume, restart, menu, pause, skinChanged }
    this.current = 'menu';
    this.stack = [];
    this.hudCache = {};
    this.bannerQueue = [];
    this.bannerBusy = false;

    this.title = new TitleAnimation($('title-canvas'));
    this.title.start();
    window.addEventListener('resize', () => this.current === 'menu' && this.title.resize());

    drawPixelText($('gameover-title'), 'GAME OVER', 8, '#ff3355');
    drawPixelText($('victory-title'), 'WORLD RESTORED', 6, (p) => ['#ffd34f', '#ffe680', '#fff2b0'][p.y % 3]);

    this.teamUp = new TeamUpUI(this);
    this.buildHud();
    this.bindButtons();
    this.bindSettings();
    this.renderRecords();
    this.syncMute();

    bus.on(EV.HUD, (h) => this.updateHud(h));
    bus.on(EV.BANNER, (b) => this.banner(b));
    bus.on(EV.TOAST, (t) => this.toast(t));
    bus.on(EV.DAMAGE, () => this.damageFlash());

    document.addEventListener('keydown', (e) => this.onKey(e));
  }

  // ------------------------------------------------------------- screens

  show(name, push = false) {
    if (push && this.current) this.stack.push(this.current);
    else if (!push) this.stack = [];
    document.querySelectorAll('.screen').forEach((el) => el.classList.add('hidden'));
    this.current = name;
    if (name) {
      const el = $(`screen-${name}`);
      el.classList.remove('hidden');
      const primary = el.querySelector('.btn.primary');
      if (primary && !window.matchMedia('(pointer: coarse)').matches) primary.focus({ preventScroll: true });
    }
    if (name === 'menu') {
      this.renderRecords();
      this.title.resize();
      this.title.start();
    } else this.title.stop();
    if (name === 'skins') this.renderSkins();
    if (name === 'setup') this.renderSetup();
    if (name === 'settings') this.syncSettings();
    if (name === 'mpmenu') this.teamUp.renderMpMenu();
  }

  back() {
    const prev = this.stack.pop();
    this.show(prev || 'menu', false);
    // restore remaining stack (show() cleared it)
  }

  setPlaying(on) {
    $('hud').classList.toggle('hidden', !on);
  }

  bindButtons() {
    document.querySelectorAll('[data-action]').forEach((btn) => {
      btn.addEventListener('mouseenter', () => audio.hover());
      btn.addEventListener('click', (e) => {
        e.preventDefault();
        audio.unlock();
        audio.click();
        this.handleAction(btn.dataset.action);
      });
    });
    $('btn-pause').addEventListener('click', () => {
      audio.click();
      this.actions.pause();
    });
  }

  handleAction(action) {
    switch (action) {
      case 'setup':
      case 'modes':
        this.show(action, true);
        break;
      case 'lobby':
      case 'rival':
      case 'openworld':
        this.teamUp.setMode(action === 'lobby' ? 'teamup' : action);
        this.show('lobby', true);
        this.teamUp.render();
        if (action === 'openworld') this.teamUp.loadBoard();
        break;
      case 'quick':
        this.teamUp.quick();
        break;
      case 'create':
        this.teamUp.create();
        break;
      case 'join':
        this.teamUp.join();
        break;
      case 'mpstart':
        this.teamUp.start();
        break;
      case 'mpleave':
        this.actions.mpLeave();
        break;
      case 'mplobby':
        this.actions.mpLobby();
        break;
      case 'mpresume':
        this.show(null);
        break;
      case 'mpquit':
        this.actions.mpLeave();
        break;
      case 'start':
      case 'restart':
        this.actions.start();
        break;
      case 'resume':
        this.actions.resume();
        break;
      case 'menu':
        this.actions.menu();
        break;
      case 'howto':
      case 'skins':
      case 'settings':
        this.show(action, true);
        break;
      case 'back':
        this.back();
        break;
      case 'mute':
        store.setSetting('muted', !store.settings.muted);
        audio.applySettings();
        this.syncMute();
        break;
      default:
        break;
    }
  }

  onKey(e) {
    const k = e.key;
    if (this.current === null) {
      if (k === 'Escape' || k === 'p' || k === 'P') {
        e.preventDefault();
        this.actions.pause();
      }
      return;
    }
    if (k === 'Escape') {
      e.preventDefault();
      if (this.current === 'pause') this.actions.resume();
      else if (this.current === 'mpmenu') this.show(null);
      else if (['howto', 'skins', 'settings', 'setup', 'modes'].includes(this.current)) this.back();
      else if (this.current === 'lobby' && !net.room) this.back();
    } else if ((k === 'p' || k === 'P') && this.current === 'pause') {
      this.actions.resume();
    } else if (k === 'Enter' && document.activeElement === document.body && this.current !== 'lobby') {
      const primary = $(`screen-${this.current}`)?.querySelector('.btn.primary');
      if (primary) primary.click();
    }
  }

  // -------------------------------------------------------------- records

  renderRecords() {
    const s = store.stats;
    const items = [
      ['HIGH SCORE', s.highScore.toLocaleString()],
      ['BEST TIME', formatTime(s.bestTime)],
      ['FASTEST RESTORE', s.fastestWin ? formatTime(s.fastestWin) : '--:--'],
      ['PIXELS COLLECTED', s.totalPixels.toLocaleString()],
    ];
    $('menu-records').innerHTML = items.map(([l, v]) => `<div class="record"><b>${v}</b><span>${l}</span></div>`).join('');
  }

  renderSummary(el, sum, victory) {
    const r = sum.records || {};
    const items = [
      ['SCORE', sum.score.toLocaleString(), r.highScore],
      [victory ? 'RESTORE TIME' : 'SURVIVED', formatTime(sum.time), victory ? r.fastestWin : r.bestTime],
      ['WORLD RESTORED', `${Math.floor(sum.percent * 100)}%`, false],
      ['PIXELS DEPOSITED', sum.deposited, false],
      ['ENEMIES STUNNED', sum.stuns, false],
      ['TILES REPAIRED', sum.repaired, false],
    ];
    let html = items.map(([l, v, isNew]) => `<div class="record${isNew ? ' new' : ''}"><b>${v}</b><span>${l}</span></div>`).join('');
    html += `<div class="record"><b>${store.stats.highScore.toLocaleString()}</b><span>PERSONAL BEST</span></div>`;
    html += `<div class="record"><b>${formatTime(store.stats.bestTime)}</b><span>BEST SURVIVAL</span></div>`;
    html += `<div class="mode">${setupLabel(store.settings.setup)}</div>`;
    if (sum.unlocked && sum.unlocked.length) {
      html += `<div class="unlocks">NEW SKIN${sum.unlocked.length > 1 ? 'S' : ''}: ${sum.unlocked.map((s) => s.name.toUpperCase()).join(', ')}</div>`;
    }
    el.innerHTML = html;
  }

  showGameOver(sum) {
    this.setPlaying(false);
    drawPixelText($('gameover-title'), sum.reason === 'time' ? 'TIME UP' : 'GAME OVER', 8, sum.reason === 'time' ? '#ffd34f' : '#ff3355');
    $('gameover-sub').textContent = sum.reason === 'time'
      ? 'The clock ran out before the world was whole.'
      : sum.percent >= 0.75 ? 'So close. The world remembers your light.' : 'The corruption consumed the last pixel.';
    this.renderSummary($('gameover-summary'), sum, false);
    this.show('gameover');
  }

  showVictory(sum) {
    this.setPlaying(false);
    this.renderSummary($('victory-summary'), sum, true);
    this.show('victory');
  }

  // ---------------------------------------------------------------- setup

  renderSetup() {
    const setup = store.settings.setup;
    const box = $('setup-options');
    box.innerHTML = '';
    const rows = [
      ['time', 'Time limit', 'Restore the world before the clock runs out'],
      ['pixels', 'Pixels on map', 'How many pixels are scattered at once'],
      ['enemies', 'Enemies', 'How many corrupted pixels hunt you'],
    ];
    rows.forEach(([key, label, hint]) => {
      const row = document.createElement('div');
      row.className = 'option';
      row.innerHTML = `<div class="option-head"><b>${label}</b><small>${hint}</small></div><div class="seg" role="radiogroup" aria-label="${label}"></div>`;
      const seg = row.querySelector('.seg');
      SETUP_OPTIONS[key].forEach((opt) => {
        const b = document.createElement('button');
        b.textContent = opt.label;
        b.setAttribute('role', 'radio');
        const on = setup[key] === opt.value;
        b.className = on ? 'on' : '';
        b.setAttribute('aria-checked', String(on));
        b.addEventListener('mouseenter', () => audio.hover());
        b.addEventListener('click', () => {
          audio.click();
          store.setSetting('setup', { ...store.settings.setup, [key]: opt.value });
          this.renderSetup();
        });
        seg.appendChild(b);
      });
      box.appendChild(row);
    });
    $('setup-summary').textContent = setupLabel(setup);
  }

  // ---------------------------------------------------------------- skins

  renderSkins() {
    const grid = $('skin-grid');
    grid.innerHTML = '';
    SKINS.forEach((skin) => {
      const unlocked = store.isUnlocked(skin.id);
      const btn = document.createElement('button');
      btn.className = `skin${unlocked ? '' : ' locked'}${store.settings.skin === skin.id ? ' selected' : ''}${skin.prism ? ' prism' : ''}`;
      const cv = document.createElement('canvas');
      drawSkinPreview(cv, skin.prism ? { ...skin, color: 0xff6bd5 } : skin, 6);
      btn.appendChild(cv);
      btn.insertAdjacentHTML('beforeend', `<b>${skin.name}</b><small>${unlocked ? (store.settings.skin === skin.id ? 'EQUIPPED' : 'Tap to equip') : skin.hint}</small>`);
      btn.addEventListener('click', () => {
        if (!unlocked) {
          audio.full();
          return;
        }
        audio.click();
        store.setSetting('skin', skin.id);
        this.actions.skinChanged(skin);
        this.renderSkins();
      });
      grid.appendChild(btn);
    });
  }

  // ------------------------------------------------------------- settings

  bindSettings() {
    $('set-sound').addEventListener('click', () => {
      store.setSetting('muted', !store.settings.muted);
      audio.unlock();
      audio.applySettings();
      this.syncSettings();
      this.syncMute();
    });
    $('set-shake').addEventListener('click', () => {
      store.setSetting('shake', !store.settings.shake);
      this.syncSettings();
    });
    $('set-music').addEventListener('input', (e) => {
      store.setSetting('music', e.target.value / 100);
      audio.applySettings();
    });
    $('set-sfx').addEventListener('input', (e) => {
      store.setSetting('sfx', e.target.value / 100);
      audio.applySettings();
    });
    $('set-sfx').addEventListener('change', () => audio.collect(3));
    const reset = $('set-reset');
    reset.addEventListener('click', () => {
      if (!reset.classList.contains('confirm')) {
        reset.classList.add('confirm');
        reset.textContent = 'SURE?';
        clearTimeout(this.resetTimer);
        this.resetTimer = setTimeout(() => {
          reset.classList.remove('confirm');
          reset.textContent = 'RESET';
        }, 3000);
        return;
      }
      clearTimeout(this.resetTimer);
      const st = store.stats;
      Object.keys(st).forEach((k) => (st[k] = 0));
      store.data.unlocked = ['cyan'];
      store.setSetting('skin', 'cyan');
      this.actions.skinChanged(SKINS[0]);
      reset.classList.remove('confirm');
      reset.textContent = 'DONE';
      setTimeout(() => (reset.textContent = 'RESET'), 1500);
    });
  }

  syncSettings() {
    const s = store.settings;
    $('set-sound').classList.toggle('on', !s.muted);
    $('set-sound').setAttribute('aria-checked', String(!s.muted));
    $('set-shake').classList.toggle('on', s.shake);
    $('set-shake').setAttribute('aria-checked', String(s.shake));
    $('set-music').value = Math.round(s.music * 100);
    $('set-sfx').value = Math.round(s.sfx * 100);
  }

  syncMute() {
    document.querySelectorAll('.mute-toggle').forEach((b) => (b.innerHTML = store.settings.muted ? SPEAKER_OFF : SPEAKER_ON));
  }

  // ------------------------------------------------------------------ HUD

  buildHud() {
    const cells = $('carry-cells');
    this.setCells(PLAYER.capacity);
  }

  // One HUD cell per carriable pixel (20 normally, 40 in Rival)
  setCells(n) {
    const cells = $('carry-cells');
    if (this.cells?.length === n) return;
    cells.innerHTML = '<span></span>'.repeat(n);
    cells.classList.toggle('many', n > 20);
    this.cells = Array.from(cells.children);
  }

  set(key, value, fn) {
    if (this.hudCache[key] === value) return;
    this.hudCache[key] = value;
    fn(value);
  }

  updateHud(h) {
    if (h.force) this.hudCache = {};
    this.updateTeam(h);
    this.updatePower(h);
    this.set('score', h.score, (v) => ($('hud-score').textContent = v.toLocaleString()));
    this.set('scoreLabel', h.scoreLabel || 'SCORE', (v) => ($('hud-score-label').textContent = v));
    this.set('barLabel', h.barLabel || 'WORLD RESTORED', (v) => ($('hud-bar-label').textContent = v));
    this.updateRival(h);
    if (h.timeLeft !== null && h.timeLeft !== undefined) {
      this.set('time', `L${Math.ceil(h.timeLeft)}`, () => {
        $('hud-time').textContent = formatTime(Math.ceil(h.timeLeft));
        $('hud-time-label').textContent = 'TIME LEFT';
        $('hud-time').classList.toggle('urgent', h.timeLeft <= 30);
      });
    } else {
      this.set('time', Math.floor(h.time), (v) => {
        $('hud-time').textContent = formatTime(v);
        $('hud-time-label').textContent = 'TIME';
        $('hud-time').classList.remove('urgent');
      });
    }
    const pct = Math.floor(h.percent * 100);
    this.set('pct', pct, (v) => {
      $('hud-percent').textContent = `${v}%`;
    });
    this.set('fill', Math.round(h.percent * 1000), (v) => ($('hud-recon-fill').style.width = `${v / 10}%`));
    this.set('lives', h.lives, (v) => {
      const prev = this.prevLives ?? v;
      $('hud-lives').innerHTML = Array.from({ length: h.maxLives }, (_, i) => HEART.replace('<svg', `<svg class="${i < v ? '' : 'lost'}"`)).join('');
      if (v < prev) {
        $('hud-lives').classList.remove('hit');
        void $('hud-lives').offsetWidth;
        $('hud-lives').classList.add('hit');
      }
      this.prevLives = v;
    });
    const colorsKey = h.colors.join(',');
    this.set('carry', colorsKey, () => {
      this.setCells(h.capacity);
      $('hud-carry').textContent = `${h.carried}/${h.capacity}`;
      $('hud-carry').parentElement.parentElement.classList.toggle('full', h.carried >= h.capacity);
      this.cells.forEach((c, i) => {
        const col = h.colors[i];
        if (col !== undefined) {
          const css = '#' + col.toString(16).padStart(6, '0');
          c.style.background = css;
          c.style.boxShadow = `0 0 6px ${css}`;
        } else {
          c.style.background = '';
          c.style.boxShadow = '';
        }
      });
    });
    this.set('dash', Math.round(h.dash * 40), (v) => {
      const p = v / 40;
      const wrap = $('hud-dash');
      wrap.querySelector('.dash-ring').style.setProperty('--p', p);
      wrap.classList.toggle('ready', p >= 1);
      this.actions.dashCharge?.(p);
    });
    this.set('corrupt', h.corrupted > 0 ? Math.ceil(h.corrupted / 5) * 5 : 0, (v) => {
      const el = $('hud-corrupt');
      el.classList.toggle('hidden', v === 0);
      el.textContent = `⚠ ${h.corrupted} CORRUPTED TILES · WALK OVER TO REPAIR`;
    });
    const arrow = $('home-arrow');
    if (h.homeAngle === null) {
      this.set('arrow', 'off', () => arrow.classList.add('hidden'));
    } else {
      this.hudCache.arrow = 'on';
      arrow.classList.remove('hidden');
      const rx = window.innerWidth / 2 - 60;
      const ry = window.innerHeight / 2 - 90;
      const c = Math.cos(h.homeAngle);
      const s = Math.sin(h.homeAngle);
      const k = Math.min(Math.abs(rx / (c || 1e-6)), Math.abs(ry / (s || 1e-6)));
      arrow.firstElementChild.style.transform = `translate(${c * k}px, ${s * k}px) rotate(${h.homeAngle}rad) translate(-50%, -50%)`;
    }
  }

  // Rival: one stacked bar with every player's share of the map
  updateRival(h) {
    const bar = $('hud-rival');
    if (!h.rival) {
      this.set('rival', '', () => {
        bar.classList.add('hidden');
        $('hud-recon-bar').classList.remove('hidden');
      });
      return;
    }
    const key = h.rival.segments.map((s) => `${s.color}${Math.round(s.share * 400)}`).join('|') + (h.rival.final ? 'F' : '');
    this.set('rival', key, () => {
      bar.classList.remove('hidden');
      bar.classList.toggle('final', h.rival.final);
      $('hud-recon-bar').classList.add('hidden');
      bar.innerHTML = h.rival.segments
        .map((s) => `<i class="${s.me ? 'me' : ''}" style="width:${(s.share * 100).toFixed(2)}%;background:${s.color};--c:${s.color}"></i>`)
        .join('');
    });
  }

  updatePower(h) {
    this.set('safe', h.safe ? 1 : 0, (v) => $('hud-safe').classList.toggle('hidden', !v));
    const tag = $('hud-power');
    if (!h.power) {
      this.set('power', '', () => tag.classList.add('hidden'));
      return;
    }
    const pct = Math.round(h.power.frac * 100);
    this.set('power', `${h.power.label}${pct}`, () => {
      tag.classList.remove('hidden');
      tag.style.setProperty('--c', h.power.css);
      tag.classList.toggle('ending', h.power.frac < 0.2);
      $('hud-power-label').textContent = h.power.label;
      $('hud-power-fill').style.width = `${pct}%`;
    });
  }

  updateTeam(h) {
    const panel = $('team-panel');
    if (!h.team) {
      this.set('team', '', () => panel.classList.add('hidden'));
    } else {
      const key = h.team.map((t) => `${t.id}:${t.name}:${t.hp}:${t.down}:${t.state || ''}:${t.color || ''}`).join('|');
      this.set('team', key, () => {
        panel.classList.remove('hidden');
        panel.innerHTML = h.team
          .map((t) => {
            const c = t.color || '#' + TEAM_COLORS[t.slot].toString(16).padStart(6, '0');
            const state = t.state || (t.down ? 'DOWN' : '♥'.repeat(Math.max(0, t.hp)));
            const name = t.name.replace(/[&<>"']/g, '');
            return `<div class="${t.down ? 'down' : ''}${t.offline ? ' offline' : ''}"><i style="background:${c}"></i>${t.me ? 'YOU' : name}<em class="${t.state ? 'rival-share' : ''}">${state}</em></div>`;
          })
          .join('');
      });
    }
    const bar = $('hud-boss');
    if (!h.boss) this.set('boss', '', () => bar.classList.add('hidden'));
    else
      this.set('boss', `${h.boss.hp}/${h.boss.max}`, () => {
        bar.classList.remove('hidden');
        $('hud-boss-fill').style.width = `${(h.boss.hp / h.boss.max) * 100}%`;
      });
  }

  damageFlash() {
    const el = $('damage-flash');
    el.classList.add('on');
    requestAnimationFrame(() => requestAnimationFrame(() => el.classList.remove('on')));
  }

  // ------------------------------------------------------ banners & toasts

  banner(b) {
    this.bannerQueue.push(b);
    if (!this.bannerBusy) this.nextBanner();
  }

  nextBanner() {
    const b = this.bannerQueue.shift();
    if (!b) {
      this.bannerBusy = false;
      return;
    }
    this.bannerBusy = true;
    const el = $('banner');
    const scale = b.small ? (window.innerWidth < 600 ? 4 : 6) : window.innerWidth < 600 ? 5 : 9;
    drawPixelText($('banner-canvas'), b.title, scale, b.color || '#3ef6ff');
    $('banner-canvas').style.filter = `drop-shadow(0 0 14px ${b.color || '#3ef6ff'})`;
    $('banner-sub').textContent = b.sub || '';
    $('banner-sub').style.color = b.color || '#3ef6ff';
    el.classList.remove('hidden', 'out');
    void el.offsetWidth;
    el.style.animation = 'none';
    void el.offsetWidth;
    el.style.animation = '';
    const hold = b.long ? 4500 : b.small ? 2200 : 2600;
    clearTimeout(this.bannerTimer);
    this.bannerTimer = setTimeout(() => {
      el.classList.add('out');
      this.bannerTimer = setTimeout(() => {
        el.classList.add('hidden');
        this.nextBanner();
      }, 450);
    }, hold);
  }

  clearBanners() {
    clearTimeout(this.bannerTimer);
    this.bannerQueue = [];
    this.bannerBusy = false;
    $('banner').classList.add('hidden');
    $('toasts').innerHTML = '';
  }

  toast(t) {
    const el = document.createElement('div');
    el.className = 'toast';
    if (t.color) el.style.setProperty('--toast-color', t.color);
    el.innerHTML = `<b></b><span></span>`;
    el.querySelector('b').textContent = t.title;
    el.querySelector('span').textContent = t.text;
    $('toasts').appendChild(el);
    setTimeout(() => {
      el.classList.add('out');
      setTimeout(() => el.remove(), 400);
    }, 3400);
  }
}
