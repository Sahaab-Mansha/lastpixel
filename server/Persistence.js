// File-based persistence for Open World rooms (Node built-ins only).
// One JSON file per room in <dir>/rooms/<roomId>.json, written atomically
// (temp file + rename) so a crash mid-write never corrupts a saved room.
// Rooms decide when to save (dirty tracking + a periodic timer); this module
// only reads and writes.

import fs from 'node:fs';
import path from 'node:path';

const ROOM_ID = /^[0-9a-f-]{36}$/;
export const SAVE_FORMAT = 1;

export class Persistence {
  constructor(dir) {
    this.dir = dir;
    this.roomsDir = path.join(dir, 'rooms');
    fs.mkdirSync(this.roomsDir, { recursive: true });
  }

  roomFile(id) {
    if (!ROOM_ID.test(id)) throw new Error(`bad room id ${id}`);
    return path.join(this.roomsDir, `${id}.json`);
  }

  // Every saved room: [{ format, id, code, isPublic, created, settings, sim }]
  loadRooms() {
    const out = [];
    for (const name of fs.readdirSync(this.roomsDir)) {
      if (!name.endsWith('.json')) continue;
      const id = name.slice(0, -5);
      if (!ROOM_ID.test(id)) continue;
      try {
        const rec = JSON.parse(fs.readFileSync(path.join(this.roomsDir, name), 'utf8'));
        if (rec && rec.format === SAVE_FORMAT && rec.id === id && rec.sim) out.push(rec);
        else console.warn(`[persist] skipping ${name}: unknown format`);
      } catch (err) {
        console.warn(`[persist] skipping ${name}: ${err.message}`);
      }
    }
    return out;
  }

  saveRoom(rec) {
    const file = this.roomFile(rec.id);
    const tmp = `${file}.${process.pid}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify({ format: SAVE_FORMAT, ...rec }));
    fs.renameSync(tmp, file);
  }
}
