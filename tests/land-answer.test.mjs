// v148: a finished answer taller than the screen brings its start back into view instead of leaving the reader at its
// end. The wiring is pinned from public/app.js's text; landOn itself is lifted out and run against stubs.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const APP = readFileSync(new URL('../public/app.js', import.meta.url), 'utf8').replace(/\r\n/g, '\n');
const landOnSource = /\nfunction landOn\(li\) \{\n[\s\S]*?\n\}\n/.exec(APP)?.[0];

function rig({ entryTop, headerBottom = 60, scrollTop = 900, reduced = false }) {
  const calls = [];
  const scope = {
    stickToBottom: true,
    parked: false,
    stage: { scrollTop, scrollTo: (o) => calls.push(['scrollTo', o]) },
    $: () => ({ getBoundingClientRect: () => ({ bottom: headerBottom }) }),
    REDUCED_MOTION: { matches: reduced },
    scrollDown: () => calls.push(['scrollDown']),
  };
  const landOn = new Function(...Object.keys(scope), `${landOnSource}; return { landOn, get stick() { return stickToBottom; }, get parked() { return parked; } };`)(...Object.values(scope));
  return { calls, run: () => landOn.landOn({ getBoundingClientRect: () => ({ top: entryTop }) }), state: landOn };
}

test('landOn: an answer whose start has scrolled above the header comes back to sit 12px under it', () => {
  assert.ok(landOnSource, 'app.js has landOn');
  const r = rig({ entryTop: -500, headerBottom: 60, scrollTop: 900 });
  r.run();
  assert.deepEqual(r.calls, [['scrollTo', { top: 900 + (-500 - 72), behavior: 'smooth' }]]);
  assert.equal(r.state.stick, false, 'stops following the bottom, so a late image load does not pull it away');
  assert.equal(r.state.parked, true, 'parked (v150): the glide up can no longer be read as following again');
  const still = rig({ entryTop: -500, reduced: true });
  still.run();
  assert.equal(still.calls[0][1].behavior, 'auto', 'reduced motion jumps instead of gliding');
});

test('landOn: a turn whose start is already on screen just stays pinned to the bottom, as before', () => {
  const r = rig({ entryTop: 200, headerBottom: 60 });
  r.run();
  assert.deepEqual(r.calls, [['scrollDown']]);
  assert.equal(r.state.parked, false, 'nothing moved, so nothing is parked');
});

// v150: on a phone the landing was undone. While the glide up was still near the bottom, the scroll listener set
// stickToBottom back to true, and the next stage resize (keyboard, composer, a late image) scrolled to the end again.
test('park: the scroll listener leaves stickToBottom alone until the reader touches the stage or sends again', () => {
  assert.match(APP, /\nstage\.addEventListener\('scroll', \(\) => \{\n {2}if \(parked\) return;\n {2}stickToBottom = /);
  assert.match(APP, /for \(const type of \['pointerdown', 'touchstart', 'wheel', 'keydown'\]\) stage\.addEventListener\(type, \(\) => \{ parked = false; \}, \{ passive: true \}\);/);
  assert.match(APP, /function scrollDown\(force, instant\) \{ if \(force\) \{ stickToBottom = true; parked = false; \}/, 'a new send follows its answer again');
});

test('Settings shows the build this device runs, so an update that has not reached it yet is visible', () => {
  const INDEX = readFileSync(new URL('../public/index.html', import.meta.url), 'utf8');
  assert.match(INDEX, /<div class="accent-row" id="accentSeg"[\s\S]*?<\/div>\s*<p class="hint" id="buildLabel"><\/p>/);
  assert.match(APP, /\$\('#buildLabel'\)\.textContent = `Atelier v\$\{APP_BUILD\}`;/);
});

test('wiring: only a whole answer, in the thread on screen, while the stage was following, lands', () => {
  assert.match(APP, /\n {4}if \(!e\.error && !e\.group && thread && thread === S\.thread\) landing\.add\(e\);\n {4}repaint\(e\);\n/);
  assert.match(APP, /\n {4}if \(!e\.pending && landing\.delete\(e\) && li && stickToBottom\) landOn\(li\);\n {4}else if \(stickToBottom\) scrollDown\(\);\n/,
    'the final paint lands; a reader who scrolled away (stickToBottom false) is left where they are');
});

test('v151: sending on a touch screen drops the keyboard (the box loses focus); a desktop keeps typing', () => {
  assert.match(APP, /\n {2}setComposerOpen\(false\); \/\/ sending:[^\n]*\n {2}if \(COARSE\.matches && document\.activeElement === input\) input\.blur\(\);/);
});

test('v152: an Atelier Assist send (hold to talk) never starts reading its answer by itself; Talk and the mic still can', () => {
  assert.match(APP, /\n {2}if \(said && extra\.via !== 'assist'\) armSpoken\(e\.id\);/);
});
