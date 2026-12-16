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
    stage: { scrollTop, scrollTo: (o) => calls.push(['scrollTo', o]) },
    $: () => ({ getBoundingClientRect: () => ({ bottom: headerBottom }) }),
    REDUCED_MOTION: { matches: reduced },
    scrollDown: () => calls.push(['scrollDown']),
  };
  const landOn = new Function(...Object.keys(scope), `${landOnSource}; return { landOn, get stick() { return stickToBottom; } };`)(...Object.values(scope));
  return { calls, run: () => landOn.landOn({ getBoundingClientRect: () => ({ top: entryTop }) }), state: landOn };
}

test('landOn: an answer whose start has scrolled above the header comes back to sit 12px under it', () => {
  assert.ok(landOnSource, 'app.js has landOn');
  const r = rig({ entryTop: -500, headerBottom: 60, scrollTop: 900 });
  r.run();
  assert.deepEqual(r.calls, [['scrollTo', { top: 900 + (-500 - 72), behavior: 'smooth' }]]);
  assert.equal(r.state.stick, false, 'stops following the bottom, so a late image load does not pull it away');
  const still = rig({ entryTop: -500, reduced: true });
  still.run();
  assert.equal(still.calls[0][1].behavior, 'auto', 'reduced motion jumps instead of gliding');
});

test('landOn: a turn whose start is already on screen just stays pinned to the bottom, as before', () => {
  const r = rig({ entryTop: 200, headerBottom: 60 });
  r.run();
  assert.deepEqual(r.calls, [['scrollDown']]);
});

test('wiring: only a whole answer, in the thread on screen, while the stage was following, lands', () => {
  assert.match(APP, /\n {4}if \(!e\.error && !e\.group && thread && thread === S\.thread\) landing\.add\(e\);\n {4}repaint\(e\);\n/);
  assert.match(APP, /\n {4}if \(!e\.pending && landing\.delete\(e\) && li && stickToBottom\) landOn\(li\);\n {4}else if \(stickToBottom\) scrollDown\(\);\n/,
    'the final paint lands; a reader who scrolled away (stickToBottom false) is left where they are');
});
