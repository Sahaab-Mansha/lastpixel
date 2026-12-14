// Open World client scene: a persistent Rival room for up to 10 players.
// Everything else comes from RivalScene; this adds the full world sync on
// join, players arriving and leaving mid-game ('roster' messages), owner
// colours (offline players' ground is grey), the room / global leaderboards
// and the room code + head count in the HUD. There is no timer and no end.

import { MAP_W, ZONE_RADIUS } from '../config.js';
import { bus, EV } from '../core/Events.js';
import { RivalScene } from './RivalScene.js';
import { NetAvatar } from '../entities/NetAvatar.js';
import { TEAM_COLORS, OPENWORLD } from '../net/sim/shared.js';

const OFFLINE = 0x59607e; // ground of owners who are not in the room right now
const NEUTRAL_CORE = 0x59607e;
const css = (c) => '#' + c.toString(16).padStart(6, '0');
const decode = (s) => Uint8Array.from(atob(s), (ch) => ch.charCodeAt(0));

export class OpenWorldScene extends RivalScene {
  constructor() {
    super('OpenWorld');
  }

  create() {
    const start = this.startMsg;
    this.roomInfo = start.room;
    this.ownerSlot = new Map(start.owners || []); // oid -> colour slot (online owners)
    this.ownerCount = new Map(); // oid -> tiles
    this.board = [];
    super.create();
    this.myOid = start.players.find((p) => p.id === this.myId)?.oid ?? 0;

    // Full world sync: tile states, ownership and loose pixels
    const tiles = decode(start.tiles);
    const owner = decode(start.owner);
    const corrupted = [];
    for (let i = 0; i < this.map.count; i++) {
      if (tiles[i] === 1 && this.recon.state[i] !== 1) this.recon.restoreTile(i, false);
      else if (tiles[i] === 2) corrupted.push(i);
    }
    this.recon.applyCorrupted(corrupted);
    this.recon.checkMilestones();
    // RivalScene painted plazas by colour slot; start over from the server's owners
    this.owner.fill(0);
    this.ownerCount.clear();
    this.ownerCtx.clearRect(0, 0, this.map.w, this.map.h);
    for (let i = 0; i < this.map.count; i++) if (owner[i]) this.paintOwner(i, owner[i]);
    for (const [id, x, y, c] of start.pixels || []) this.addPixel(id, x, y, c);
    this.prism = start.prism ? { x: start.prism[0], y: start.prism[1], carrier: start.prism[2] } : null;
    this.colorCores();

    this.onRoster = (m) => this.applyRoster(m);
    this.onBoard = (m) => {
      if (m.room) this.board = m.room;
      if (m.global) bus.emit('ow-global', m);
    };
    this.onRoom = (m) => {
      if (m.mode === 'openworld') this.roomInfo = { ...this.roomInfo, players: m.players.length, held: m.held };
    };
    this.net.on('roster', this.onRoster);
    this.net.on('lb', this.onBoard);
    this.net.on('room', this.onRoom);
    this.events.once('shutdown', () => {
      this.net.off('roster', this.onRoster);
      this.net.off('lb', this.onBoard);
      this.net.off('room', this.onRoom);
    });
  }

  introBanner() {
    const slot = this.startMsg.players.find((p) => p.id === this.net.id)?.slot ?? 0;
    const r = this.startMsg.room;
    bus.emit(EV.BANNER, { title: 'OPEN WORLD', sub: `Room ${r.code} · your ground stays yours when you leave · one hit and you are out`, color: css(TEAM_COLORS[slot]), small: true });
  }

  ownerColor(o) {
    const slot = this.ownerSlot?.get(o);
    return slot === undefined ? OFFLINE : TEAM_COLORS[slot];
  }

  paintOwner(i, o) {
    const prev = this.owner[i];
    if (prev && this.ownerCount) this.ownerCount.set(prev, (this.ownerCount.get(prev) || 1) - 1);
    if (o && this.ownerCount) this.ownerCount.set(o, (this.ownerCount.get(o) || 0) + 1);
    super.paintOwner(i, o);
  }

  // Redraw every owned tile (owners went on or offline, so colours changed)
  repaintOwners() {
    this.ownerCtx.clearRect(0, 0, this.map.w, this.map.h);
    for (let i = 0; i < this.map.count; i++) {
      const o = this.owner[i];
      if (!o) continue;
      this.ownerCtx.fillStyle = css(this.ownerColor(o));
      this.ownerCtx.fillRect(i % MAP_W, Math.floor(i / MAP_W), 1, 1);
    }
    this.ownerDirty = true;
    this.borderT = 0;
  }

  colorCores() {
    this.stations.forEach((st, c) => {
      const slot = this.coreSlot.get(c);
      const col = slot === undefined ? NEUTRAL_CORE : TEAM_COLORS[slot];
      [st.ringLit, st.aura, st.coreGlow, st.core].forEach((o) => o.setTint(col));
    });
  }

  // Players arrived or left: avatars, core colours and owner colours follow
  applyRoster(m) {
    const ids = new Set(m.players.map((p) => p.id));
    for (const p of m.players) {
      if (this.avatars.has(p.id)) continue;
      this.avatars.set(p.id, new NetAvatar(this, p, p.id === this.myId, this.avatarOpts()));
      if (p.id !== this.myId) bus.emit(EV.TOAST, { title: `${p.name} JOINED`, text: `Core ${p.core + 1} · ${m.players.length}/${OPENWORLD.maxPlayers} in the room`, color: css(TEAM_COLORS[p.slot]) });
    }
    for (const [id, av] of this.avatars) {
      if (ids.has(id)) continue;
      bus.emit(EV.TOAST, { title: `${av.name} LEFT`, text: 'Their ground stays (grey) and is cheaper to take', color: '#8a93b8' });
      av.destroy();
      this.avatars.delete(id);
    }
    this.startMsg.players = m.players;
    this.coreSlot = new Map(m.players.map((p) => [p.core, p.slot]));
    this.slotName = new Map(m.players.map((p) => [p.slot, p.id === this.net.id ? 'YOU' : p.name]));
    this.ownerSlot = new Map(m.owners);
    this.roomInfo = { ...this.roomInfo, players: m.players.length };
    this.colorCores();
    this.repaintOwners();
  }

  get myCore() {
    return this.startMsg.players.find((p) => p.id === this.net.id)?.core ?? 0;
  }

  // Never ends (the server never sends 'end' for Open World)
  handleEnd() {}

  handleEvent(ev, players) {
    if (ev[0] === 'join' || ev[0] === 'left') return; // shown from the roster instead
    super.handleEvent(ev, players);
  }

  update(time, delta) {
    // Territory per colour slot, for the core glow and the stacked bar
    const t = new Array(TEAM_COLORS.length).fill(0);
    for (const [oid, slot] of this.ownerSlot) t[slot] = this.ownerCount.get(oid) || 0;
    this.territory = t;
    super.update(time, delta);
  }

  hudExtra(s) {
    const base = super.hudExtra(s);
    const total = this.map.count;
    const mine = this.ownerCount.get(this.myOid) || 0;
    const r = this.roomInfo || {};
    const rank = this.board.findIndex((e) => e.oid === this.myOid) + 1;
    const home = this.stations[this.myCore];
    return {
      ...base,
      percent: mine / total,
      barLabel: `ROOM ${r.code} · ${r.players ?? this.avatars.size}/${OPENWORLD.maxPlayers} · YOUR GROUND${rank ? ` #${rank}` : ''}`,
      score: mine,
      scoreLabel: 'TILES',
      safe: !!home && !this.me.down && Math.hypot(home.x - this.pred.x, home.y - this.pred.y) < ZONE_RADIUS,
      // Room leaderboard: top owners, online or offline
      team: this.board.slice(0, 8).map((e) => ({
        id: e.oid,
        name: e.name,
        slot: Math.max(0, e.slot),
        color: e.online ? css(TEAM_COLORS[e.slot]) : css(OFFLINE),
        hp: 0,
        down: false,
        offline: !e.online,
        me: e.oid === this.myOid,
        state: `${Math.round((e.tiles / total) * 100)}%${e.online ? '' : ' · AWAY'}`,
      })),
    };
  }

  minimapData() {
    const d = super.minimapData();
    d.stations = this.stations.map((s, c) => {
      const slot = this.coreSlot.get(c);
      return { x: s.x, y: s.y, color: css(slot === undefined ? NEUTRAL_CORE : TEAM_COLORS[slot]) };
    });
    return d;
  }
}
