'use strict';
// The Database window's rules (Mac DatabaseWindow.swift): size, which links
// leave the app, which pages may load, the CSV file name.
const test = require('node:test');
const assert = require('node:assert/strict');
const { bounds, helpLink, samePage, csvName, TITLE } = require('../../app/database');

test('Mac size: min(1250, 92%) x min(900, 89%), centered on the work area', () => {
  assert.deepEqual(bounds({ x: 0, y: 0, width: 1920, height: 1040 }), { x: 335, y: 70, width: 1250, height: 900 });
  assert.deepEqual(bounds({ x: 1920, y: 0, width: 1280, height: 680 }), { x: 1971, y: 38, width: 1178, height: 605 });
  assert.equal(TITLE, 'Chalkboard · Database');
});

test('only https help links on helps.chalkboard.io open in the browser', () => {
  assert.equal(helpLink('https://helps.chalkboard.io/en/articles/1'), true);
  assert.equal(helpLink('http://helps.chalkboard.io/en/articles/1'), false);
  assert.equal(helpLink('https://helps.chalkboard.io.evil.com/'), false);
  assert.equal(helpLink('https://example.com/'), false);
  assert.equal(helpLink('file:///C:/Windows/'), false);
  assert.equal(helpLink('not a url'), false);
});

test('only the page itself may load (any #anchor of it)', () => {
  const page = 'file:///C:/Program%20Files/Chalk%20Lens/resources/app.asar/panel/build/Chalkboard.html';
  assert.equal(samePage(page, page), true);
  assert.equal(samePage(page + '#players', page), true);
  assert.equal(samePage('file:///C:/Users/x/secret.html', page), false);
  assert.equal(samePage('https://example.com/', page), false);
});

test('CSV names keep the page name without folders or reserved characters', () => {
  assert.equal(csvName('2744-2010.csv'), '2744-2010.csv');
  assert.equal(csvName('..\\..\\evil.csv'), 'evil.csv');
  assert.equal(csvName('a:b*c?.csv'), 'a_b_c_.csv');
  assert.equal(csvName(''), 'chalkboard.csv');
});
