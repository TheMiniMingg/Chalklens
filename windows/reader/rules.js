'use strict';
// Reader rules: a port of Mac overlay/Reader.swift (unchanged from 1.14.1
// build 26 to 1.14.4 a1c2ffa). They read the round, the hint shown while no
// cards are read, the payout terms, the "PICK n PLAYERS" top-of-board proof
// and the countdown clock from OCR boxes ({t, x, y, w, h}, fractions of the
// phone screen, y from the top).
//
// Started from the audited 1.14.1 JS port (audits/1141-card-reading/scripts/
// swiftport3.cjs), checked line by line against the Swift. One known
// difference stays: Swift Regex and ICU use Unicode word boundaries for \b,
// JavaScript ASCII ones. No pattern here puts \b next to a non-ASCII letter
// on any Chalkboard text the recordings show.
//
// Positions: the Mac reads the Chalkboard window with its title bar, so a
// rule with a fixed position (the clock's top-right region) saw the phone
// screen pushed down by the title. The Windows reader crops to the phone
// screen; see README.md "Positions on a crop" for the check of each rule.

const texts = (boxes) => boxes.map((b) => (b && typeof b.t === 'string' ? b.t : null)).filter((t) => t !== null);
const str = (b) => (b && typeof b.t === 'string' ? b.t : '');
const nfkcLower = (s) => String(s).normalize('NFKC').toLowerCase();
// Swift trimmingCharacters(in: .whitespacesAndNewlines)
const trim = (s) => s.replace(/^[\s\u0085]+|[\s\u0085]+$/gu, '');

// ---------- round ----------
// {state:'known', number} | {state:'missing'} | {state:'ambiguous'}
function round(boxes) {
  const text = texts(boxes).join(' ').toLowerCase();
  const matches = [...text.matchAll(/\bround\s*([1-8])\b(?![.,]\d)/g)];
  const labels = [...text.matchAll(/\bround(?=\b|\d)/g)];
  if (!labels.length) return { state: 'missing' };
  const numbers = new Set(matches.map((m) => Number(m[1])));
  if (matches.length !== labels.length || numbers.size !== 1) return { state: 'ambiguous' };
  return { state: 'known', number: [...numbers][0] };
}
const sameRound = (a, b) => a.state === b.state && (a.state !== 'known' || a.number === b.number);
const roundNumber = (boxes) => {
  const r = round(boxes);
  return r.state === 'known' ? r.number : 0;
};

// ---------- top ----------
// The round and line stay pinned while the board scrolls. Only the
// "PICK 1 PLAYER" heading above the first row scrolls away with it.
function top(boxes) {
  return boxes.some((b) => /^pick\s+(?:1|2|one|two)\s+players?$/.test(trim(str(b)).toLowerCase()));
}

// ---------- geometry ----------
// CGRect as CoreGraphics keeps it: origin and size; max and mid are computed
// from them (maxX = x + width, midX = x + width / 2), as the Swift reads them.
function bounds(b) {
  if (!b) return null;
  const { x, y, w, h } = b;
  if (![x, y, w, h].every((v) => typeof v === 'number' && Number.isFinite(v))) return null;
  if (!(x >= 0 && y >= 0 && w > 0 && h > 0 && x + w <= 1 && y + h <= 1)) return null;
  return { x, y, width: w, height: h };
}
const maxX = (r) => r.x + r.width, maxY = (r) => r.y + r.height;
const midX = (r) => r.x + r.width / 2, midY = (r) => r.y + r.height / 2;
// CGRect.union
function union(a, b) {
  const x = Math.min(a.x, b.x), y = Math.min(a.y, b.y);
  return { x, y, width: Math.max(maxX(a), maxX(b)) - x, height: Math.max(maxY(a), maxY(b)) - y };
}
// CGRect.insetBy(dx:, dy:)
const inset = (r, dx, dy) => ({ x: r.x + dx, y: r.y + dy, width: r.width - 2 * dx, height: r.height - 2 * dy });
// CGRect.intersects: a shared edge does not count.
const intersects = (a, b) => a.x < maxX(b) && b.x < maxX(a) && a.y < maxY(b) && b.y < maxY(a);
const plain = (r) => ({ x: r.x, y: r.y, w: r.width, h: r.height });

// ---------- clock ----------
// The countdown in the top-right corner, read as one "M:SS" box or split at
// the colon. {rect:{x,y,w,h}, indices:[start, end]} or null.
function clockMatch(boxes) {
  let match = null;
  const text = boxes.map((b) => trim(str(b)));
  for (let i = 0; i < boxes.length; i++) {
    let rect = bounds(boxes[i]);
    if (!/^[0-9]{1,2}(?:\s*:\s*(?:[0-5][0-9])?)?$/.test(text[i]) || !rect || !(rect.x >= 0.68 && maxY(rect) <= 0.18)) continue;
    let token = text[i];
    for (let j = i; j < Math.min(i + 3, boxes.length); j++) {
      if (j > i) {
        const next = bounds(boxes[j]);
        if (!next || !(next.x >= maxX(rect) - 0.002) || !(next.x - maxX(rect) <= rect.height * 0.55) ||
            !(Math.abs(midY(next) - midY(rect)) <= rect.height * 0.30)) break;
        rect = union(rect, next);
        token += ' ' + text[j];
      }
      if (!(rect.width <= 0.22 && rect.height <= 0.09 && maxY(rect) <= 0.18)) break;
      if (/^[0-9]{1,2}\s*:\s*[0-5][0-9]$/.test(token)) {
        if (match) return null;
        match = { rect, start: i, end: j + 1 };
        break;
      }
    }
  }
  if (!match) return null;
  // Two samples of antialiasing margin (of the 216 x 360 thumbnail). Never
  // cover a second OCR field, even at the edge of the clock.
  const padded = inset(match.rect, -2.0 / 216, -2.0 / 360);
  for (let i = 0; i < boxes.length; i++) {
    if (i >= match.start && i < match.end) continue;
    const other = bounds(boxes[i]);
    if (other && intersects(padded, other)) return null;
  }
  return match;
}
function clock(boxes) {
  const m = clockMatch(boxes);
  return m ? { rect: plain(m.rect), indices: [m.start, m.end] } : null;
}

// A small red countdown may be missing from the full read. The Mac reads the
// top-right corner again, enlarged. These give the crop and merge its boxes.
function clockRegion(width, height) {
  const x = Math.ceil(width * 0.68);
  return { x, y: 0, w: width - x, h: Math.floor(height * 0.18) };
}
function clockEvidence(whole, crop, width, height) {
  if (!(width > 0 && height > 0) || !crop.length || crop.length > 3 || clockMatch(whole) !== null) return null;
  const rect = clockRegion(width, height);
  const evidence = whole.slice();
  for (const entry of crop) {
    const r = bounds(entry);
    if (!r || typeof entry.t !== 'string') return null;
    evidence.push({
      t: entry.t,
      x: (rect.x + r.x * rect.w) / width,
      y: (r.y * rect.h) / height,
      w: (r.width * rect.w) / width,
      h: (r.height * rect.h) / height,
    });
  }
  const candidate = clockMatch(evidence);
  if (!candidate || candidate.start !== whole.length || candidate.end !== evidence.length) return null;
  return evidence;
}

// ---------- instruction text ----------
// Text every board shows around its instructions. "How to play" and the
// arrow beside it say nothing about the picks. "Make 1 pick", the "PICK 1
// PLAYER" heading and the "SELECT 2 PLAYERS" button are instructions alone
// on their line, so each becomes a sentence of its own.
function screenText(boxes, words) {
  const rects = boxes.map(bounds);
  const besides = (i) => {
    const r = rects[i];
    if (!r) return [];
    const out = [];
    for (let j = 0; j < boxes.length; j++) {
      const o = rects[j];
      if (j !== i && words[j] !== '' && o && Math.abs(midY(o) - midY(r)) < Math.max(o.height, r.height) / 2) out.push(j);
    }
    return out;
  };
  const help = [];
  for (let i = 0; i < boxes.length; i++) if (/^(?:v\s+)?(?:[1i]\s+)?how\s+to\s+play$/.test(words[i])) help.push(i);
  for (const i of help) {
    for (const j of besides(i)) if (words[j] === 'v') words[j] = '';
    words[i] = '';
  }
  for (let i = 0; i < boxes.length; i++) {
    if (!rects[i] || !/^(?:make\s+(?:1|2|one|two)\s+picks?|(?:pick|select)\s+(?:a|1|2|one|two)\s+players?|select\s+(?:1|one)\s+more)$/.test(words[i])) continue;
    if (!besides(i).every((j) => /^(?:line\s+to\s+beat|next\s+payout|cash\s*out\s+\d+(?:\.\d+)?\s*[x×хХ])$/.test(words[j]))) continue;
    words[i] = '\x1f' + words[i] + '\x1f';
  }
}

// Recognition order need not match screen order. A clock or the decimal in
// a labelled card average can land right after "Make 1 pick".
function instructionText(boxes) {
  const words = boxes.map((b) => trim(str(b).toLowerCase()));
  const timer = clockMatch(boxes);
  if (timer) for (let i = timer.start; i < timer.end; i++) words[i] = '';
  for (let i = 0; i < boxes.length; i++) {
    const r = bounds(boxes[i]);
    if (!r || !(r.y >= 0.18)) continue;
    if (/^[0-5]?[0-9][.,][0-9]\s+avg\.?\s*ppg$/.test(words[i])) {
      words[i] = '';
    } else if (/^[0-5]?[0-9][.,][0-9]$/.test(words[i]) && i + 1 < words.length && /^avg\.?\s*ppg$/.test(words[i + 1])) {
      const label = bounds(boxes[i + 1]);
      if (label && label.y >= midY(r) && label.y - maxY(r) <= r.height && label.x <= midX(r) && midX(r) <= maxX(label)) {
        words[i] = '';
        words[i + 1] = '';
      }
    }
  }
  screenText(boxes, words);
  return words.join(' ');
}

// ---------- pick evidence ----------
const FIELDS = /\b(?:round\s+1\s+1\.25\s*[x×хХ](?=\s+make\s+2\s+picks\b)|round\s*[1-8](?:\s+for\s+\d+(?:\.\d+)?\s*[x×хХ])?|(?:cash\s*out|next\s+payout)\s*[:=]?\s*\d+(?:\.\d+)?\s*[x×хХ]|line(?:\s+to\s+beat)?\s*[:=]?\s*\d+(?:[.,]\d+)?(?:\s*pts)?|[0-9]{2}:[0-5]\d|(?:19|20)\d{2}\s*[-–—]\s*(?:\d{2}|\d{4})|avg\.?\s*ppg)(?!\w)/g;
const CUE = /\b(?:p\s*ick(?:s|ing)?|selections?|select|choose|choices?|make|take|lock\s+in|players?|cards?)\b/;
const VALID = '\\b(?:(?:(?:make|select|choose|pick|take|lock\\s+in|requires?)\\s+(?:exactly\\s+)?)?(a|one|1|two|2)\\s+(?:picks?|selections?|choices?|players?|cards?)(?:\\s+required)?|(?:pick|select|choose)\\s+(?:exactly\\s+)?(one|1|two|2)|(?:picks?|selections?|players?|cards?)\\s+(?:required\\s+)?(one|1|two|2))\\b';

// Reject unconsumed quantities or conditions even when the read splits them
// across adjacent boxes. -1 marks an unclear or conflicting instruction.
function pickEvidence(raw, entry) {
  const text = nfkcLower(raw);
  const counts = [], remaining = [];
  for (let part of text.replace(FIELDS, '\x1f').split('\x1f')) {
    if (!CUE.test(part)) {
      if (/\b(?:required|needed|mandatory|remaining|more|additional)\b/.test(part)) counts.push(-1);
      continue;
    }
    if (entry) {
      const progress = /\b(?:pick|select|choose)\s+(?:one|1)\s+more\b/;
      let m;
      while ((m = progress.exec(part))) {
        remaining.push(1);
        part = part.slice(0, m.index) + ' ' + part.slice(m.index + m[0].length);
      }
    }
    part = part.replace(/[:=]/g, ' ');
    const start = counts.length;
    for (const m of part.matchAll(new RegExp(VALID, 'g'))) {
      for (let i = 1; i < m.length; i++) if (m[i] !== undefined) counts.push(m[i] === 'two' || m[i] === '2' ? 2 : 1);
    }
    const rest = part.replace(new RegExp(VALID, 'g'), ' ');
    if (/[^\s,•·.!]/.test(rest)) {
      if (!rest.includes('•')) counts.length = start;
      counts.push(-1);
    }
  }
  return { picks: counts, remaining };
}

// ---------- terms ----------
// Only labelled numbers count. An unreadable cash or next-payout label is a
// conflict (-1), never an implied guide match. Keys: now, next, picks, remaining.
function terms(boxes) {
  const text = texts(boxes).join(' ').toLowerCase();
  const out = {};
  const add = (k, v) => { (out[k] = out[k] || []).push(v); };
  for (const m of text.matchAll(/\b(cash\s*out|next\s+payout)\b(?:\s*[:=]?\s*(\d+(?:\.\d+)?)\s*[x×хХ])?/g)) {
    const v = m[2] !== undefined ? Number(m[2]) : -1;
    add(m[1].startsWith('cash') ? 'now' : 'next', Number.isFinite(v) ? v : -1);
  }
  for (const m of text.matchAll(/\bround\s*[1-8]\s+(?:for\s+)?(\d+(?:\.\d+)?)\s*[x×хХ]/g)) {
    const v = Number(m[1]);
    add('next', Number.isFinite(v) ? v : -1);
  }
  const r = round(boxes);
  const evidence = pickEvidence(instructionText(boxes), r.state === 'known' && r.number === 1);
  if (evidence.picks.length) out.picks = evidence.picks;
  if (evidence.remaining.length) out.remaining = evidence.remaining;
  const prior = boxes.length ? boxes[boxes.length - 1] && boxes[boxes.length - 1].priorTerms : null;
  if (prior) for (const [k, v] of Object.entries(prior)) (out[k] = out[k] || []).push(...v);
  return out;
}

// ---------- hint ----------
const RESULTS = /round\s*\d+\s*(cleared|winners)|\b(results|winners)\b|current payout|players cleared|just missed|game over|play again|game in progress|skip to 4th quarter|scored \d+ points|fg\s+3pt\s+ft/;
function hint(boxes) {
  const text = texts(boxes).join(' ').toLowerCase();
  if (!text) return 'No text detected';
  if (RESULTS.test(text)) return 'Results · waiting for next board';
  if (text.includes('line to beat')) return 'Show names, years and all hints';
  return 'Waiting for line and cards';
}
const isResults = (boxes) => hint(boxes).startsWith('Results');

// ---------- retry evidence ----------
// A retry reads the same pixels again. Never join the two reads into one
// sentence, or drop a contradiction from the first.
function retryEvidence(first, retry) {
  const prior = round(first), current = round(retry);
  const evidence = retry.slice();
  if (prior.state === 'ambiguous' || (prior.state !== 'missing' && !sameRound(prior, current))) evidence.push({ t: 'Round ?' });
  evidence.push({ priorTerms: terms(first) });
  return evidence;
}

module.exports = {
  round, roundNumber, top, clock, clockRegion, clockEvidence, terms, hint, isResults, retryEvidence,
  // exposed for tests and parity checks
  _internal: { bounds, clockMatch, instructionText, screenText, pickEvidence },
};
