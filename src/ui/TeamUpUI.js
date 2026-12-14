// Online lobby flow (Team Up and Rival): connect, quick match / private room /
// join by code, room view with the player list, and the end-of-match summary.
// The mode is picked on the mode screen; a room joined by code keeps its own mode.

import { net } from '../net/NetClient.js';
import { store } from '../core/Storage.js';
import { recordOnline } from '../systems/Achievements.js';
import { TEAM_COLORS, TEAM_NAMES, MAX_PLAYERS, MODE_SETTINGS } from '../net/sim/shared.js';

const MODE_TEXT = {
  teamup: { title: 'TEAM UP', sub: 'Co-op: rebuild the world together.' },
  rival: { title: 'RIVAL', sub: 'Versus: claim the most ground before time runs out.' },
  openworld: { title: 'OPEN WORLD', sub: 'A persistent Rival world for up to 10 players. No timer: your ground stays yours when you leave.' },
};
import { audio } from '../core/Audio.js';
import { drawPixelText } from './PixelFont.js';
import { formatTime } from './UI.js';

const $ = (id) => document.getElementById(id);
const css = (c) => '#' + c.toString(16).padStart(6, '0');
const escapeHtml = (s) => String(s).replace(/[&<>"']/g, (ch) => `&#${ch.charCodeAt(0)};`);

export class TeamUpUI {
  constructor(ui) {
    this.ui = ui;
    this.mode = 'teamup';
    const nameInput = $('lobby-name');
    nameInput.value = store.settings.playerName || '';
    nameInput.addEventListener('change', () => store.setSetting('playerName', this.name));
    $('lobby-code').addEventListener('keydown', (e) => {
      if (e.key === 'Enter') this.join();
    });
    net.on('room', () => this.render());
    net.on('error', (m) => this.onError(m));
    net.on('lb', (m) => this.onBoard(m));
    net.on('start', () => this.status(''));
    net.on('disconnect', () => {
      this.render();
      if (this.ui.current === 'lobby') this.status('Disconnected from the server');
    });
  }

  onError(m) {
    // Same browser already in that room in another tab: this tab plays as a guest
    if (m.code === 'dup' && this.lastAction && !this.guestRetried) {
      this.guestRetried = true;
      net.useGuestToken();
      this.status('Already playing in another tab · joining as a guest in this tab…', true);
      this.lastAction();
      return;
    }
    if (m.code === 'full') this.status(`${m.msg} · try PLAY to be matched into another room`);
    else this.status(m.msg);
  }

  // Global leaderboard on the Open World lobby (and the in-game menu)
  async loadBoard() {
    if (net.status !== 'online') {
      try {
        await net.connect(); // no name yet: the player may still be typing it
      } catch {
        this.status('Could not reach the multiplayer server. Is it running? (npm run server)');
        return;
      }
    }
    net.send({ t: 'lbq' });
  }

  onBoard(m) {
    this.lastBoard = { ...(this.lastBoard || {}), ...m };
    if (m.global) this.renderBoard($('lobby-board'), m, false);
    if (this.ui.current === 'mpmenu') this.renderBoard($('mp-board'), this.lastBoard, true);
  }

  renderBoard(el, m, withRoom) {
    const rows = [];
    const row = (rank, name, tiles, extra, me) =>
      `<div class="${me ? 'me' : ''}"><em>#${rank}</em><b>${escapeHtml(name)}</b><span>${tiles}</span><span>${extra}</span></div>`;
    if (withRoom && m.room) {
      rows.push('<h3>THIS ROOM · TILES</h3>');
      m.room.forEach((e, i) => rows.push(row(i + 1, e.name, e.tiles, e.online ? '' : 'AWAY', e.id === net.id)));
    }
    rows.push(`<h3>GLOBAL LEADERBOARD · ${m.players || 0} PLAYERS</h3>`);
    if (!m.global || !m.global.length) rows.push('<p class="empty">Nobody has claimed ground yet. Be the first!</p>');
    else {
      m.global.forEach((e) => rows.push(row(e.rank, e.name, e.tiles, e.room || 'private', m.me && m.me.rank === e.rank)));
      if (m.me && m.me.rank > m.global.length) rows.push(row(m.me.rank, `${m.me.name} (YOU)`, m.me.tiles, m.me.room || 'private', true));
    }
    el.innerHTML = rows.join('');
    el.classList.remove('hidden');
  }

  // In-game menu: room code / head count and the leaderboards (Open World only)
  renderMpMenu() {
    const room = net.room;
    const ow = room && room.mode === 'openworld';
    $('mp-room').classList.toggle('hidden', !ow);
    $('mp-board').classList.toggle('hidden', !ow);
    if (!ow) return;
    $('mp-room').textContent = `ROOM ${room.code} · ${room.players.length}/${room.max} PLAYERS · ${room.public ? 'PUBLIC' : 'PRIVATE: SHARE THE CODE'}`;
    if (this.lastBoard) this.renderBoard($('mp-board'), this.lastBoard, true);
    net.send({ t: 'lbq' });
  }

  setMode(mode) {
    this.mode = MODE_TEXT[mode] ? mode : 'teamup';
  }

  // The room's mode once inside one, otherwise the mode picked on the mode screen
  get shownMode() {
    return net.room?.mode || this.mode;
  }

  get name() {
    const raw = $('lobby-name').value.trim().toUpperCase();
    return raw || `PIXEL${Math.floor(Math.random() * 90 + 10)}`;
  }

  status(text, ok = false) {
    const el = $('lobby-status');
    el.textContent = text || '';
    el.classList.toggle('ok', ok);
  }

  async ensureConnected() {
    store.setSetting('playerName', $('lobby-name').value.trim().toUpperCase());
    if (net.status === 'online') {
      net.name = this.name;
      net.hello();
      return true;
    }
    this.status('Connecting…', true);
    try {
      await net.connect(this.name);
      this.status('');
      return true;
    } catch (err) {
      this.status(`${err.message}. Is the multiplayer server running? (npm run server)`);
      return false;
    }
  }

  // Remembered so a second tab can retry as a guest
  async act(send) {
    this.lastAction = send;
    this.guestRetried = false;
    if (!(await this.ensureConnected())) return;
    if (this.mode === 'openworld') this.status('Joining the world…', true);
    send();
  }

  async quick() {
    const mode = this.mode;
    await this.act(() => net.send({ t: 'quick', mode }));
  }

  async create() {
    const mode = this.mode;
    await this.act(() => net.send({ t: 'create', mode }));
  }

  async join() {
    const code = $('lobby-code').value.trim().toUpperCase();
    if (code.length !== 4) {
      this.status('Enter the 4-letter room code');
      return;
    }
    await this.act(() => net.send({ t: 'join', code }));
  }

  start() {
    net.send({ t: 'start' });
  }

  leave() {
    net.leave();
    this.render();
  }

  render() {
    const room = net.room;
    const text = MODE_TEXT[this.shownMode] || MODE_TEXT.teamup;
    $('lobby-title').textContent = text.title;
    $('lobby-title').classList.toggle('rival', this.shownMode === 'rival');
    $('lobby-title').classList.toggle('openworld', this.shownMode === 'openworld');
    $('lobby-mode-sub').textContent = text.sub;
    const ow = this.shownMode === 'openworld';
    $('lobby-quick').textContent = ow ? 'PLAY' : 'QUICK MATCH';
    $('lobby-join-btn').textContent = ow ? 'JOIN FRIEND' : 'JOIN';
    $('lobby-board').classList.toggle('hidden', !ow || !this.lastBoard);
    $('lobby-join').classList.toggle('hidden', !!room);
    $('lobby-room').classList.toggle('hidden', !room);
    if (!room) return;
    this.status('');
    $('lobby-room-type').textContent = room.public ? 'Public room · others can join with Quick Match' : 'Private room · share this code with friends';
    $('lobby-room-code').textContent = room.code;
    const slots = [];
    for (let s = 0; s < MAX_PLAYERS; s++) {
      const p = room.players.find((x) => x.slot === s);
      if (p) {
        const tag = p.id === room.host ? 'HOST' : p.id === net.id ? 'YOU' : '';
        const you = p.id === net.id && p.id === room.host ? 'HOST · YOU' : tag;
        slots.push(`<div class="team-slot"><i style="background:${css(TEAM_COLORS[s])};box-shadow:0 0 8px ${css(TEAM_COLORS[s])}"></i>${escapeHtml(p.name)}<small>${you}</small></div>`);
      } else {
        slots.push(`<div class="team-slot empty"><i style="background:#1a1f38"></i>${TEAM_NAMES[s]} · waiting…</div>`);
      }
    }
    $('lobby-players').innerHTML = slots.join('');
    this.renderSettings(room);
    const enough = room.players.length >= room.min;
    const startBtn = $('lobby-start');
    startBtn.classList.toggle('hidden', !net.isHost);
    startBtn.disabled = !enough || room.state !== 'lobby';
    $('lobby-hint').textContent =
      room.state === 'playing'
        ? 'Match in progress…'
        : !enough
          ? `Waiting for players (${room.players.length}/${MAX_PLAYERS}) · need at least ${room.min}`
          : net.isHost
            ? `${room.players.length} players ready · start when everyone is here`
            : 'Waiting for the host to start the match… (the host picks the settings)';
    if (room.state === 'lobby' && room.mode !== 'rival' && room.settings?.enemies === 'none') $('lobby-hint').textContent += ' · No enemies: restore 100% to win';
  }

  // Time / pixels / enemies: buttons for the host, read-only for the others
  renderSettings(room) {
    const box = $('lobby-settings');
    const { options, defaults } = MODE_SETTINGS[room.mode] || MODE_SETTINGS.teamup;
    const settings = { ...defaults, ...(room.settings || {}) };
    const editable = net.isHost && room.state === 'lobby';
    box.classList.toggle('locked', !editable);
    const key = JSON.stringify([room.mode, settings, editable]);
    if (box.dataset.key === key) return;
    box.dataset.key = key;
    box.innerHTML = '';
    const rows = [
      ['time', 'TIME'],
      ['pixels', 'PIXELS'],
      ['enemies', 'ENEMIES'],
    ];
    for (const [k, label] of rows) {
      const row = document.createElement('div');
      row.className = 'lrow';
      row.innerHTML = `<span>${label}</span><div class="seg" role="radiogroup" aria-label="${label}"></div>`;
      const seg = row.querySelector('.seg');
      for (const opt of options[k]) {
        const b = document.createElement('button');
        const on = settings[k] === opt.value;
        b.textContent = opt.label;
        b.className = on ? 'on' : '';
        b.setAttribute('role', 'radio');
        b.setAttribute('aria-checked', String(on));
        b.disabled = !editable;
        if (editable) {
          b.addEventListener('mouseenter', () => audio.hover());
          b.addEventListener('click', () => {
            audio.click();
            net.send({ t: 'settings', settings: { [k]: opt.value } });
          });
        }
        seg.appendChild(b);
      }
      box.appendChild(row);
    }
  }

  showEnd(sum) {
    if (sum.mode === 'rival') {
      this.showRivalEnd(sum);
      return;
    }
    drawPixelText($('teamend-title'), sum.won ? 'VICTORY' : 'DEFEAT', 8, sum.won ? '#ffd34f' : '#ff3355');
    $('teamend-sub').textContent = sum.won
      ? sum.reason === 'restored'
        ? 'Every pixel is home. The world is whole again.'
        : 'The Null King fell and the world lives again.'
      : sum.reason === 'time'
        ? 'Time ran out before the world was whole.'
        : 'The whole team went down.';
    const items = [
      ['TEAM SCORE', sum.score.toLocaleString()],
      ['TIME', formatTime(sum.time)],
      ['WORLD RESTORED', `${Math.floor(sum.percent * 100)}%`],
      ['PLAYERS', sum.players.length],
    ];
    $('teamend-summary').innerHTML = items.map(([l, v]) => `<div class="record"><b>${v}</b><span>${l}</span></div>`).join('');
    const rows = ['<div class="head"><b>PLAYER</b><span>DEPOSITED</span><span>REVIVES</span><span>STUNS</span><span>BOSS HITS</span></div>'];
    for (const p of sum.players) {
      rows.push(
        `<div><b style="color:${css(TEAM_COLORS[p.slot])}">${escapeHtml(p.name)}${p.id === net.id ? ' (YOU)' : ''}</b><span>${p.deposited}</span><span>${p.revives}</span><span>${p.stuns}</span><span>${p.bossHits}</span></div>`
      );
    }
    $('teamend-players').innerHTML = rows.join('');
    this.unlockNote(recordOnline({ pixels: sum.players.find((p) => p.id === net.id)?.collected || 0 }));
  }

  showRivalEnd(sum) {
    const me = sum.players.find((p) => p.id === net.id);
    const win = sum.players.find((p) => p.id === sum.winner);
    const title = !win ? 'DRAW' : win.id === net.id ? 'VICTORY' : 'DEFEAT';
    drawPixelText($('teamend-title'), title, 8, !win ? '#ffffff' : win.id === net.id ? '#ffd34f' : '#ff3355');
    const pct = (p) => `${Math.round((p.territory / sum.total) * 100)}%`;
    const how = { domination: 'by domination', forfeit: 'by forfeit', overtime: 'in sudden death', time: 'on territory' }[sum.reason] || '';
    $('teamend-sub').textContent = !win
      ? 'Dead even. Nobody gave an inch.'
      : win.id === net.id
        ? `You held the most ground ${how}.`
        : `${win.name} wins ${how}.`;
    const items = [
      ['YOUR PLACE', me ? `#${me.rank} / ${sum.players.length}` : '-'],
      ['YOUR GROUND', me ? pct(me) : '-'],
      ['TIME', formatTime(sum.time)],
      ['TILES TAKEN', me ? me.taken : 0],
      ['KNOCK-OUTS', me ? me.kills || 0 : 0],
      ['PIXELS TAKEN', me ? me.knocked || 0 : 0],
    ];
    $('teamend-summary').innerHTML = items.map(([l, v]) => `<div class="record"><b>${v}</b><span>${l}</span></div>`).join('');
    const rows = ['<div class="head"><b>PLAYER</b><span>GROUND</span><span>DEPOSITED</span><span>KOS</span><span>PRISMS</span></div>'];
    for (const p of sum.players) {
      rows.push(
        `<div><b style="color:${css(TEAM_COLORS[p.slot])}">#${p.rank} ${escapeHtml(p.name)}${p.id === net.id ? ' (YOU)' : ''}</b><span>${pct(p)}</span><span>${p.deposited}</span><span>${p.kills}</span><span>${p.prisms}</span></div>`
      );
    }
    $('teamend-players').innerHTML = rows.join('');
    this.unlockNote(recordOnline({ pixels: me?.collected || 0, won: !!win && win.id === net.id }));
  }

  // New skins unlocked by an online match
  unlockNote(skins) {
    if (skins.length) $('teamend-sub').textContent += `  New skin unlocked: ${skins.map((s) => s.name).join(', ')}!`;
  }
}
