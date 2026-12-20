'use strict';
// GameScreens.tipSpot port: the Mac's own cases (overlay/GameScreensCheck.swift
// and screen-frames.json at 03cbdc3), then the same frames cropped to the phone
// screen as the Windows reader sends them.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { tipSpotOf } = require('../../overlay');

// Mac fixtures copied at the commit in mac/SOURCE.json (scripts/sync-mac.cjs).
const mac = name => path.join(__dirname, 'mac', name);
const r3 = v => Math.round(v * 1000) / 1000;
const spot = boxes => {
  const s = tipSpotOf(boxes);
  return s && [s.area, s.cover].map(r => [r.x, r.y, r.w, r.h].map(r3));
};
const edit = (boxes, text, change) => boxes.map(b => (b.t === text ? { ...b, ...change } : b));

// Real header boxes (Dec 19): Make 1 pick, Line to beat, 19.5 pts, Next payout, 2X.
const header = [
  { t: 'Round 2 for 2x', x: 0.043, y: 0.18, w: 0.252, h: 0.019 },
  { t: 'Make 1 pick', x: 0.043, y: 0.239, w: 0.201, h: 0.023 }, { t: 'Line to beat', x: 0.369, y: 0.24, w: 0.209, h: 0.019 },
  { t: 'Next payout', x: 0.729, y: 0.24, w: 0.212, h: 0.021 }, { t: '19.5 pts', x: 0.369, y: 0.275, w: 0.214, h: 0.047 },
  { t: '2X', x: 0.783, y: 0.275, w: 0.095, h: 0.039 }, { t: 'Weak O', x: 0.797, y: 0.35, w: 0.13, h: 0.018 },
];
const want = [[0.598, 0.23, 0.392, 0.097], [0.729, 0.24, 0.212, 0.074]];

test('Mac GameScreensCheck tip spot cases', () => {
  assert.deepEqual(spot(header), want, 'header spot');
  // The number split from "pts"; "pts" past the label moves the area right of it.
  let split = header.filter(b => b.t !== '19.5 pts').concat([
    { t: '19.5', x: 0.369, y: 0.275, w: 0.14, h: 0.047 }, { t: 'pts', x: 0.52, y: 0.29, w: 0.06, h: 0.03 }]);
  assert.deepEqual(spot(split), [[0.595, 0.23, 0.395, 0.097], want[1]], 'split');
  split = edit(split, 'pts', { w: 0.1 });
  assert.deepEqual(spot(split)[0], [0.635, 0.23, 0.355, 0.097], 'pts past the label');
  // Whatever sits in the pick slot's column, or a card fading over it, does not matter.
  assert.deepEqual(spot(header.concat([{ t: 'Select 1 more', x: 0.05, y: 0.28, w: 0.2, h: 0.02 }])), want, 'text in the pick slot column');
  assert.deepEqual(spot(header.concat([{ t: 'CURRENT PAYOUT: 5.5X', x: 0.092, y: 0.317, w: 0.425, h: 0.028 }])), want, 'a card left of the line');
  // The multiplier as OCR sometimes reads it.
  for (const x of ['3.25ХX', '1.25X', '100X', '2 X', '5.5x']) assert.deepEqual(spot(edit(header, '2X', { t: x })), want, 'multiplier ' + x);
  const none = (boxes, why) => assert.equal(tipSpotOf(boxes), null, why);
  none(header.filter(b => b.t !== 'Line to beat'), 'no label');
  const one = header.filter(b => !['Line to beat', '19.5 pts'].includes(b.t)).concat([{ t: 'Line to beat 19.5 pts', x: 0.369, y: 0.24, w: 0.214, h: 0.082 }]);
  none(one, 'label and number in one box');
  none(header.concat([{ t: 'Line to beat', x: 0.369, y: 0.6, w: 0.209, h: 0.019 }]), 'two labels');
  none(header.filter(b => b.t !== '19.5 pts'), 'no number');
  none(edit(header, '19.5 pts', { t: 'Weak' }), 'not a number');
  none(header.map(b => (['Line to beat', '19.5 pts'].includes(b.t) ? { ...b, y: b.y + 0.3 } : b)), 'low');
  none(header.filter(b => b.t !== 'Next payout'), 'no Next payout');
  none(edit(header, 'Next payout', { x: 0.05, y: 0.18 }), 'Next payout left of the line');
  none(edit(header, 'Next payout', { y: 0.3 }), 'Next payout off the row');
  assert.deepEqual(spot(header.concat([{ t: 'Next payout', x: 0.729, y: 0.6, w: 0.212, h: 0.021 }])), want, 'a second Next payout off the row');
  none(header.concat([{ t: 'Next payout', x: 0.6, y: 0.24, w: 0.1, h: 0.021 }]), 'two Next payouts on the row');
  none(header.filter(b => b.t !== '2X'), 'no multiplier');
  none(edit(header, '2X', { t: 'Weak' }), 'not a multiplier');
  none(header.concat([{ t: '2X', x: 0.783, y: 0.28, w: 0.095, h: 0.039 }]), 'two multipliers');
  none(header.concat([{ t: 'Cash out', x: 0.62, y: 0.29, w: 0.08, h: 0.02 }]), 'text in the area');
  none(header.concat([{ t: 'CURRENT PAYOUT: 5.5X', x: 0.5, y: 0.317, w: 0.425, h: 0.028 }]), 'a card over the area');
  none(header.map(b => (['Line to beat', '19.5 pts'].includes(b.t) ? { ...b, x: 0.51 } : b)), 'payout too close to the line');
});

test('extra robustness: bad boxes are skipped, not trusted', () => {
  const junk = [null, 7, { t: 5 }, { t: 'x', x: NaN, y: 0, w: 0.1, h: 0.1 }, { t: 'zero', x: 0.62, y: 0.29, w: 0, h: 0.02 }];
  assert.deepEqual(spot(header.concat(junk)), want);
  assert.equal(tipSpotOf(null), null);
  assert.equal(tipSpotOf([]), null);
  // NFKC and white space: full-width digits and double spaces read the same.
  assert.deepEqual(spot(edit(header, 'Next payout', { t: 'Next  payout' })), want);
  assert.deepEqual(spot(edit(header, '2X', { t: '２X' })), want);
});

const frames = JSON.parse(fs.readFileSync(mac('screen-frames.json'), 'utf8')).frames;
const withSpot = frames.filter(f => f.expect && 'tipSpot' in f.expect);

test('Mac screen-frames.json: the recorded board headers give the Mac spot', () => {
  assert.ok(withSpot.length >= 3);
  for (const f of withSpot) {
    const s = tipSpotOf(f.boxes), e = f.expect.tipSpot;
    if (e === null) { assert.equal(s, null, f.frame); continue; }
    for (const k of ['area', 'cover']) assert.deepEqual([s[k].x, s[k].y, s[k].w, s[k].h].map(r3), e[k], f.frame + ' ' + k);
  }
  // As in GameScreensCheck, frames without a tipSpot expectation are not compared:
  // some are boards under a fading card, which do give a spot.
});

// The Windows reader crops the mirror to the phone screen: the Mac window's
// title bar (the "Chalkboard" title box at y about 0.02) is gone. Re-normalize
// the Mac boxes to a crop that starts under the title bar.
function crop(boxes, top) {
  const scale = 1 / (1 - top);
  return boxes.filter(b => typeof b.y === 'number' && b.y >= top).map(b => ({ ...b, y: (b.y - top) * scale, h: b.h * scale }));
}

test('on phone-screen crops the spot is the same place on the phone (maxY < 0.4 holds)', () => {
  const cases = JSON.parse(fs.readFileSync(mac('badge-cases.json'), 'utf8'));
  let checked = 0;
  for (const f of [...withSpot, ...cases]) {
    const full = tipSpotOf(f.boxes);
    if (!full) continue;
    const title = f.boxes.find(b => b.t === 'Chalkboard');
    // The title bar ends under the title text (about 5% of the Mac window).
    const top = title ? title.y + title.h + 0.005 : 0.045;
    const cut = tipSpotOf(crop(f.boxes, top));
    assert.ok(cut, (f.frame || f.name) + ': no spot on the crop');
    // The rule's margins (0.01 above, 0.005 below) are fractions of the image,
    // so on a crop they shrink a little: under 0.001 of the window here.
    const back = r => ({ x: r.x, y: r.y * (1 - top) + top, w: r.w, h: r.h * (1 - top) });
    for (const k of ['area', 'cover']) {
      const a = back(cut[k]), b = full[k];
      for (const p of ['x', 'y', 'w', 'h']) assert.ok(Math.abs(a[p] - b[p]) < 0.001, `${f.frame || f.name} ${k}.${p} ${a[p]} vs ${b[p]}`);
    }
    // How much room is left under the 0.4 rule on a crop.
    const label = crop(f.boxes, top).find(b => b.t === 'Line to beat');
    assert.ok(label.y + label.h < 0.32, 'label far under 0.4 on the crop');
    checked++;
  }
  assert.ok(checked >= 12, 'checked ' + checked);
});
