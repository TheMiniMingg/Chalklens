'use strict';
// On-demand player eras from the bundled league archive (league.zip), for the
// cards whose player is not built into overlay-data.json.
//
// A line-for-line port of Mac Lens 1.14.4 overlay/history.py lookup(), so the
// same keys give the same games in the same order. Inputs are numeric keys
// only; the index supplies names and expected totals. Any inconsistency fails
// the whole lookup, exactly as the Python helper exits non-zero (the caller
// then scores without those players, as the Mac does).
const fs = require('fs');
const zlib = require('zlib');
const crypto = require('crypto');

const ARCHIVE_SHA256 = 'eeb2dd30b7cd2d4129b27037dd8d7524d1061a9c85fdd65d807c5267bd926d41';
const GRADES = [['Slow', 'Med', 'Fast'], ['Elite', 'Avg', 'Weak'], ['Low', 'Med', 'High']];

// Minimal reader for the archive's central directory: stored or deflated
// entries, no encryption, no ZIP64 (the archive is 4 MB with 25 entries).
function readZip(buffer) {
  const min = Math.max(0, buffer.length - 65557);
  let end = -1;
  for (let i = buffer.length - 22; i >= min; i--) {
    if (buffer.readUInt32LE(i) === 0x06054b50) { end = i; break; }
  }
  if (end < 0) throw new Error('Not a zip archive');
  const count = buffer.readUInt16LE(end + 10);
  let at = buffer.readUInt32LE(end + 16);
  const entries = new Map();
  for (let k = 0; k < count; k++) {
    if (buffer.readUInt32LE(at) !== 0x02014b50) throw new Error('Bad central directory');
    const method = buffer.readUInt16LE(at + 10);
    const size = buffer.readUInt32LE(at + 20);
    const raw = buffer.readUInt32LE(at + 24);
    const nameLength = buffer.readUInt16LE(at + 28);
    const extraLength = buffer.readUInt16LE(at + 30);
    const commentLength = buffer.readUInt16LE(at + 32);
    const local = buffer.readUInt32LE(at + 42);
    const name = buffer.toString('utf8', at + 46, at + 46 + nameLength);
    entries.set(name, { method, size, raw, local });
    at += 46 + nameLength + extraLength + commentLength;
  }
  return {
    read(name) {
      const e = entries.get(name);
      if (!e) throw new Error('Missing ' + name);
      if (buffer.readUInt32LE(e.local) !== 0x04034b50) throw new Error('Bad local header');
      const start = e.local + 30 + buffer.readUInt16LE(e.local + 26) + buffer.readUInt16LE(e.local + 28);
      const body = buffer.subarray(start, start + e.size);
      if (e.method === 0) return Buffer.from(body);
      if (e.method === 8) return zlib.inflateRawSync(body);
      throw new Error('Unsupported compression');
    },
    names: () => [...entries.keys()],
  };
}

function openLeague(zipPath, index) {
  const buffer = fs.readFileSync(zipPath);
  if (crypto.createHash('sha256').update(buffer).digest('hex') !== ARCHIVE_SHA256) {
    throw new Error('Unexpected league archive');
  }
  const zip = readZip(buffer);
  const seasons = new Map();
  function archive(year) {
    if (!seasons.has(year)) {
      const data = JSON.parse(zlib.gunzipSync(zip.read(year + '.json.gz')).toString('utf8'));
      if (data.year !== year) throw new Error('Unexpected season');
      seasons.set(year, data);
    }
    return seasons.get(year);
  }
  const byId = new Map(index.players.map(p => [p.id + '/' + p.era, p]));
  const reviews = new Map(index.reviews.map(r => [parseInt(r.player_id, 10) + '/' + r.date, r.status]));

  // history.py lookup(None, index, keys)
  function lookup(keys) {
    if (!Array.isArray(keys) || keys.length < 1 || keys.length > 10) throw new Error('Expected one board');
    const selected = new Map();
    for (const key of keys) {
      if (!Array.isArray(key) || key.length !== 2) throw new Error('Unknown player or era');
      const [pid, era] = key;
      if (!Number.isInteger(pid) || !Number.isInteger(era) || !byId.has(pid + '/' + era)) {
        throw new Error('Unknown player or era');
      }
      selected.set(pid + '/' + era, { id: pid, era, name: byId.get(pid + '/' + era).name, games: [] });
    }
    const eras = [...new Set([...selected.values()].map(p => p.era))].sort((a, b) => a - b);
    for (const era of eras) {
      const cut = index.thresholds[String(era)];
      const bounds = [[cut.pace_med, cut.pace_fast], [cut.def_avg, cut.def_weak], [cut.min_med, cut.min_high]];
      for (let year = era + 1; year < era + 6; year++) {
        for (const [gid, date, home, away, , pace, , , h, a] of archive(year).games) {
          const phase = { 2: 'RS', 4: 'PO' }[gid[2]];
          if (phase === undefined) throw new Error('Unexpected game id');
          for (const [team, opp, site, lines] of [[home, away, 'H', h], [away, home, 'A', a]]) {
            const defense = index.defense[String(year)][opp];
            if (defense === undefined) throw new Error('Unknown opponent');
            for (const [pid, points, secs, end] of lines) {
              const player = selected.get(pid + '/' + era);
              if (!player) continue;
              const values = [pace, defense, secs / 60];
              const grades = GRADES.map((labels, i) =>
                labels[Number(values[i] >= bounds[i][0]) + Number(values[i] >= bounds[i][1])]);
              const status = reviews.get(pid + '/' + date) ?? (end ? 'closing_lineup' : 'unverified');
              const allowed = secs > 0 && status !== 'injury_exit' && status !== 'other_exit';
              const closes = allowed && (status === 'confirmed_complete' || status === 'closing_lineup');
              player.games.push([date, team, opp, site, points, secs, pace, defense, ...grades,
                phase, year, Number(allowed), Number(closes), Number(phase === 'RS' && secs >= 360)]);
            }
          }
        }
      }
    }
    for (const [key, player] of selected) {
      const expected = byId.get(key);
      // Python's sort(reverse=True) is stable: equal dates keep their order.
      player.games.sort((x, y) => (x[0] < y[0] ? 1 : x[0] > y[0] ? -1 : 0));
      const scores = player.games.filter(g => g[11] === 'RS').map(g => g[4]);
      const total = scores.reduce((s, v) => s + v, 0);
      if (!scores.length || scores.length !== expected.n || Math.abs(total / scores.length - expected.ppg) > .000051) {
        throw new Error('Incomplete or inconsistent season archive');
      }
    }
    return [...selected.values()];
  }
  return { lookup, archive };
}

module.exports = { openLeague, readZip, ARCHIVE_SHA256 };
