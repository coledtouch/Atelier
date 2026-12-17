// Studio themes and the primary color (Settings → Appearance). The four studio themes (Mainframe, Amber, Neon,
// Midnight) are held to the same contrast as Darkroom and Paper, recomputed from the tokens in app.css; the primary
// color rules, the Settings markup and app.js's lists are checked against each other so a theme or color can't be
// added to one place and missed in another.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const read = (p) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8').replace(/\r\n/g, '\n');
const [APP_CSS, INDEX, APP] = ['public/app.css', 'public/index.html', 'public/app.js'].map(read);

const hexRgb = (h) => { const m = /^#([0-9a-f]{6})$/i.exec(h.trim()); assert.ok(m, `a 6-digit hex colour: ${h}`); return [0, 2, 4].map((i) => parseInt(m[1].slice(i, i + 2), 16)); };
const lum = (c) => { const [r, g, b] = c.map((v) => { v /= 255; return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; }); return 0.2126 * r + 0.7152 * g + 0.0722 * b; };
const ratio = (a, b) => { const x = lum(a), y = lum(b); return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05); };
const blend = (top, under, alpha) => top.map((v, i) => v * alpha + under[i] * (1 - alpha));
const vars = (block) => Object.fromEntries([...block.matchAll(/--([\w-]+):\s*([^;]+);/g)].map((m) => [m[1], m[2].trim()]));
const AA = 4.5;
const MODES = ['ask', 'code', 'image', 'video', 'ideas', 'build'];
const STUDIO = ['mainframe', 'amber', 'neon', 'midnight'];
const block = (name) => {
  const m = new RegExp(`\\n:root\\[data-theme='${name}'\\] \\{([\\s\\S]*?)\\n\\}`).exec(APP_CSS);
  assert.ok(m, `app.css has a block for ${name}`);
  return vars(m[1]);
};
const THEME_BG = Function(`return (${/\nconst THEME_BG = (\{[^}]+\});/.exec(APP)[1]})`)();
const ACCENTS = Function(`return (${/\nconst ACCENTS = (\{[^}]+\});/.exec(APP)[1]})`)();

test('studio themes: every text token reads at 4.5:1 on each surface, on its selected tint, and under a filled button', () => {
  const tint = (sel) => Number(new RegExp(`\\n${sel.replace(/\./g, '\\.')} \\{[^}]*background: color-mix\\(in srgb, var\\(--accent\\) (\\d+)%, transparent\\);`).exec(APP_CSS)?.[1]) / 100;
  const tab = tint('.mode-ink'), chip = tint('.chip.on');
  assert.ok(tab > 0 && chip > 0, 'the selected tints were read from app.css');
  const fails = [];
  for (const name of STUDIO) {
    const t = block(name);
    const surfaces = ['bg', 'bg-2', 'bg-3'].map((k) => [k, hexRgb(t[k])]);
    for (const k of ['ink', 'ink-2', 'ink-3', ...MODES.map((m) => `c-${m}`)]) {
      for (const [s, under] of surfaces) { const r = ratio(hexRgb(t[k]), under); if (r < AA) fails.push(`${name} --${k} on --${s}: ${r.toFixed(2)}:1`); }
    }
    const bg2 = hexRgb(t['bg-2']);
    for (const m of MODES) {
      const c = hexRgb(t[`c-${m}`]);
      for (const a of [tab, chip]) { const r = ratio(c, blend(c, bg2, a)); if (r < AA) fails.push(`${name} --c-${m} on its ${a * 100}% tint: ${r.toFixed(2)}:1`); }
      const r = ratio(hexRgb(t['on-accent']), c); if (r < AA) fails.push(`${name} --on-accent on --c-${m}: ${r.toFixed(2)}:1`);
    }
    assert.equal(t.bg, THEME_BG[name], `${name}: the browser bar (THEME_BG) is the theme's --bg`);
  }
  assert.deepEqual(fails, [], `under ${AA}:1:\n${fails.join('\n')}`);
});

test('the system-light Paper block applies only to Auto, so a studio theme on a light phone stays dark', () => {
  assert.match(APP_CSS, /@media \(prefers-color-scheme: light\) \{\n {2}:root:not\(\[data-theme\]\) \{/);
  assert.doesNotMatch(APP_CSS, /:root:not\(\[data-theme='dark'\]\)/, 'no rule treats "not dark" as light any more');
});

test('primary color: each choice paints every mode its own shade, on body, and :root keeps the swatches’ colours', () => {
  for (const m of MODES) {
    const rule = new RegExp(`\\nhtml\\[data-accent='${m}'\\] body \\{([^}]*)\\}`).exec(APP_CSS);
    assert.ok(rule, `a rule for ${m}`);
    const v = vars(rule[1]);
    for (const o of MODES.filter((o) => o !== m)) assert.equal(v[`c-${o}`], `var(--c-${m})`, `${m}: --c-${o}`);
    assert.equal(v[`c-${m}`], undefined, `${m} never points at itself`);
    assert.equal(v.accent, `var(--c-${m})`, `${m}: the page's own --accent follows`);
  }
  const p = vars(/\n:root \{ (--p-[^}]*)\}/.exec(APP_CSS)[1]);
  for (const m of MODES) assert.equal(p[`p-${m}`], `var(--c-${m})`);
});

test('Settings → Appearance offers exactly the themes and colors app.js knows', () => {
  const themes = [...INDEX.matchAll(/<input type="radio" name="theme" value="([^"]*)"/g)].map((m) => m[1]);
  assert.deepEqual(themes, ['auto', ...Object.keys(THEME_BG)]);
  for (const t of themes) assert.match(APP_CSS, new RegExp(`\\[data-theme-card='${t}'\\] \\.theme-swatch \\{`), `${t} has a preview swatch`);
  const accents = [...INDEX.matchAll(/<input type="radio" name="accent" value="([^"]*)" aria-label="([^"]+)"/g)].map((m) => [m[1], m[2]]);
  assert.deepEqual(Object.fromEntries(accents), ACCENTS);
  // every dot shows the theme's own colour (--p-*), never --c-*, which a chosen color has repainted
  assert.doesNotMatch(INDEX, /--dot:[^"]*--c-/);
  assert.match(INDEX, /<div class="accent-row" id="accentSeg" role="radiogroup" aria-labelledby="accentLabel">/);
  // a theme tried in Settings and not saved goes back when the sheet closes
  assert.match(APP, /\$\('#settings'\)\.addEventListener\('close', \(\) => \{ if \(previewing\) reader\.stop\(\); applyTheme\(\); \}\);/);
  assert.match(APP, /theme: 'auto', accent: '',/);
});

// ── v145: the owner's theme follows the account ──
import { newerLook, lookToSeed, mergeProfile } from '../public/context.js';

test('newerLook: the later choice wins outright; a missing or broken one never beats a real one', () => {
  const phone = { theme: 'mainframe', accent: 'image', at: 200 }, laptop = { theme: 'neon', accent: '', at: 100 };
  assert.deepEqual(newerLook(phone, laptop), phone);
  assert.deepEqual(newerLook(laptop, phone), phone);
  assert.deepEqual(newerLook(undefined, laptop), laptop);
  assert.deepEqual(newerLook({ theme: 'amber', at: 'soon' }, laptop), laptop, 'no usable time: not a choice');
  assert.equal(newerLook(null, [1]), null);
  assert.deepEqual(newerLook({ theme: 42, accent: null, at: 5 }, null), { theme: 'auto', accent: '', at: 5 }, 'names that are not text read as the defaults');
});

test('mergeProfile carries the newer look in both directions, and a look alone counts as a change to send', () => {
  const server = { bio: 'b', memory: [], appearance: { theme: 'neon', accent: '', at: 100 }, updatedAt: 50 };
  const mine = { bio: 'b', appearance: { theme: 'mainframe', accent: 'image', at: 300 }, updatedAt: 40 };
  const up = mergeProfile(server, mine, server, 1000);
  assert.deepEqual(up.profile.appearance, mine.appearance);
  assert.equal(up.changed, true, 'this device picked later: it goes up');
  const down = mergeProfile(server, { bio: 'b', updatedAt: 40 }, server, 1000);
  assert.deepEqual(down.profile.appearance, server.appearance);
  assert.equal(down.changed, false, 'a device with no look takes the server’s and sends nothing');
});

test('lookToSeed: only a device with a real choice seeds, and only a profile that never held one', () => {
  assert.deepEqual(lookToSeed(undefined, { theme: 'amber', accent: 'code' }, 7), { theme: 'amber', accent: 'code', at: 7 });
  assert.deepEqual(lookToSeed(undefined, { theme: 'auto', accent: 'image' }, 7), { theme: 'auto', accent: 'image', at: 7 });
  assert.equal(lookToSeed(undefined, { theme: 'auto', accent: '' }, 7), null, 'the defaults spread nothing');
  assert.equal(lookToSeed({ theme: 'neon', accent: '', at: 1 }, { theme: 'amber' }, 7), null, 'the profile already holds one');
});

test('app.js: Save records an owner’s new look in the profile; a pull and another tab adopt it; testers stay local', () => {
  assert.match(APP, /if \(s\.passcode && !S\.tester && `\$\{s\.theme\}\|\$\{s\.accent\}` !== lookWas\) \{ ME\.appearance = \{ theme: s\.theme, accent: s\.accent, at: Date\.now\(\) \}; saveMe\(\); \}/);
  assert.match(APP, /\n {2}seedApprovals\(\);\n {2}seedLook\(\); adoptLook\(\);\n/, 'pullMe seeds, then adopts');
  assert.match(APP, /ME = \{ \.\.\.ME_DEFAULT, \.\.\.next \};\n {2}if \(!\$\('#youDrawer'\)\.hidden\) renderYou\(\);\n {2}adoptLook\(\);\n\}\);/, 'another tab’s save');
  const adopt = /\nfunction adoptLook\(\) \{\n([\s\S]*?)\n\}\n/.exec(APP)[1];
  assert.match(adopt, /if \(!S\.settings\.passcode \|\| S\.tester\) return;/);
  assert.match(adopt, /const theme = themeOf\(look\.theme\), accent = accentOf\(look\.accent\);/, 'names from the profile are checked before use');
  assert.match(adopt, /if \(!\$\('#settings'\)\.open\) applyTheme\(\);/, 'a theme being tried in Settings is left alone');
});

// ── v152: each studio theme's own look (public/studio.css) ──
const STUDIO_CSS = read('public/studio.css');
const looks = STUDIO_CSS.slice(STUDIO_CSS.indexOf('/* ── Theme looks (v152)'));

test('theme looks: every studio theme is restyled, and only by light, shape and backdrop, never its text tokens', () => {
  assert.ok(looks.length > 200, 'studio.css has the theme looks block');
  for (const t of STUDIO) assert.match(looks, new RegExp(`\\[data-theme='${t}'\\]`), `${t} has a look`);
  assert.doesNotMatch(looks, /--(ink|ink-2|ink-3|bg|bg-2|bg-3|on-accent|c-[a-z]+)\s*:/, 'no text or surface token is redefined (their contrast is tested above)');
  assert.doesNotMatch(looks, /data-theme='(dark|light)'/, 'Darkroom and Paper keep their look');
  // the terminal themes mark a prompt like a shell; Neon lights the headline from the accent (the primary color)
  assert.match(looks, /:root:is\(\[data-theme='mainframe'\], \[data-theme='amber'\]\) \.prompt::before \{ content: '> '; color: var\(--accent\); \}/);
  assert.match(looks, /:root\[data-theme='neon'\] \.prompt \{[^}]*var\(--accent\)[^}]*background-clip: text;/);
  // frosted glass falls back to a plain surface for anyone who asks for less transparency
  assert.match(looks, /@media \(prefers-reduced-transparency: reduce\) \{\n {2}:root\[data-theme='midnight'\] :is\(\.top, \.composer\) \{ -webkit-backdrop-filter: none; backdrop-filter: none; background: var\(--bg-2\); \}/);
});
