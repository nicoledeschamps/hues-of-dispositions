const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const { FLASH_FX, AUDIO_FLASH, presetFlashes } = require('../hod-flash.js');

const core = fs.readFileSync(path.join(__dirname, '..', 'hod-core.js'), 'utf8');
const cats = core.slice(core.indexOf('const FX_CATEGORIES = {'), core.indexOf('const FX_CAT_COLORS'));

test('every flash-warned effect is a real effect', () => {
  for (const id of Object.keys(FLASH_FX)) assert.match(cats, new RegExp(`\\b${id}:'`), id);
});

test('the beat FLASH sync target is warned', () => {
  assert.ok(AUDIO_FLASH.flash);
  assert.match(fs.readFileSync(path.join(__dirname, '..', 'index.html'), 'utf8'), /data-value="flash"/);
});

test('presets are warned when any of their effects can flash', () => {
  assert.deepStrictEqual(presetFlashes({ effects: { glitch: {}, bloom: {} } }), ['glitch']);
  assert.deepStrictEqual(presetFlashes({ effects: { bloom: {} } }), []);
  assert.deepStrictEqual(presetFlashes(null), []);
});

test('every warned control is on the page', () => {
  const { CONTROLS } = require('../hod-flash.js');
  const html = fs.readFileSync(path.join(__dirname, '..', 'index.html'), 'utf8');
  const hooks = { '#tl-btn-sync': 'id="tl-btn-sync"', 'option[value="direct"]': 'value="direct"' };
  for (const [sel] of CONTROLS) {
    const m = sel.match(/(?:value|rfx)="([^"]+)"|#(rfx-[a-z]+)/);
    const needle = hooks[sel] || (m && (m[1] ? `"${m[1]}"` : `id="${m[2]}"`));
    assert.ok(needle && html.includes(needle), sel);
  }
});
