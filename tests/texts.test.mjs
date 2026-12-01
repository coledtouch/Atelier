// v143: texts on the owner's phone (both lines) through his Google Messages bridge (src/tools.js texts). The bridge is
// an MCP server (stateless Streamable HTTP, JSON answers): each tool is one POST of tools/call with the bearer token.
import { test, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';

// tools.js imports `cloudflare:workers`; stub it so the module loads in Node (see gmail.test.mjs).
registerHooks({
  resolve(specifier, context, next) {
    if (specifier === 'cloudflare:workers') return { url: 'data:text/javascript,export class DurableObject {} export const waitUntil = () => {};', shortCircuit: true };
    return next(specifier, context);
  },
});
const { runTool, toolList, recipientMatches } = await import('../src/tools.js');

const URL_ = 'https://sms.example/mcp', TOKEN = 't'.repeat(43);
const env = (extra = {}) => ({ GMESSAGES_URL: URL_, GMESSAGES_TOKEN: TOKEN, ...extra });
const SCOTT = { conversation_id: 'c1', name: 'Scott Bell', participants: [{ name: 'Scott Bell', number: '+1 (617) 555-0142' }, { name: 'Me', is_me: true, number: '+16178204791' }], sends_from_line: { label: 'Work (Coen)', number: '(617) 820-4791' } };
const LINES = [{ label: 'Work (Coen)', number: '(617) 820-4791' }, { label: 'Personal', number: '(508) 688-5824' }];

const realFetch = globalThis.fetch;
afterEach(() => { globalThis.fetch = realFetch; });
// The bridge as it answers: structuredContent for a result, isError with text for a refusal.
function bridge(answers) {
  const calls = [];
  globalThis.fetch = async (url, init = {}) => {
    const body = JSON.parse(init.body);
    calls.push({ url, auth: new Headers(init.headers).get('authorization'), accept: new Headers(init.headers).get('accept'), method: body.method, name: body.params?.name, args: body.params?.arguments });
    const a = answers[body.params?.name];
    if (typeof a === 'function') return a(body.params.arguments);
    if (a === undefined) throw new Error(`unmocked ${body.params?.name}`);
    return Response.json({ jsonrpc: '2.0', id: body.id, result: { content: [{ type: 'text', text: JSON.stringify(a) }], structuredContent: a } });
  };
  return calls;
}
const refusal = (text) => () => Response.json({ jsonrpc: '2.0', id: 1, result: { isError: true, content: [{ type: 'text', text }] } });

test('texts is off without both the bridge address and its token', async () => {
  for (const e of [{}, { GMESSAGES_URL: URL_ }, { GMESSAGES_TOKEN: TOKEN }]) {
    const r = await runTool(e, 'texts_recent', {}, false);
    assert.deepEqual(r, { ok: false, error: 'texts is not connected.' });
  }
});

test('a read is one tools/call with the bearer token; the structured result comes back', async () => {
  const calls = bridge({ gmessages_list_conversations: { conversations: [SCOTT] } });
  const r = await runTool(env(), 'texts_recent', { query: 'scott', line: 'Work' }, false);
  assert.deepEqual(r, { ok: true, result: { conversations: [SCOTT] } });
  assert.deepEqual(calls, [{ url: URL_, auth: `Bearer ${TOKEN}`, accept: 'application/json, text/event-stream', method: 'tools/call', name: 'gmessages_list_conversations', args: { query: 'scott', line: 'Work' } }]);
});

test('a refusal, a rejected token and an unreachable bridge each say so plainly', async () => {
  bridge({ gmessages_get_messages: refusal('the phone is not answering the bridge') });
  assert.deepEqual(await runTool(env(), 'texts_read', { conversation_id: 'c1' }, false), { ok: false, error: 'the phone is not answering the bridge' });
  globalThis.fetch = async () => new Response('no', { status: 401 });
  assert.match((await runTool(env(), 'texts_status', {}, false)).error, /refused Atelier’s token/);
  globalThis.fetch = async () => { throw new TypeError('fetch failed'); };
  assert.match((await runTool(env(), 'texts_status', {}, false)).error, /^Couldn’t reach the Messages bridge/);
});

test('an attachment gives only its expiring links, never the bridge’s own file paths', async () => {
  bridge({ gmessages_download_media: { files: ['/data/media/a.jpg'], download_links: ['https://sms.example/media/x/a.jpg'], download_links_expire: '2026-11-30T20:15:00Z' } });
  const r = await runTool(env(), 'texts_attachment', { conversation_id: 'c1', message_id: 'm1' }, false);
  assert.deepEqual(r.result, { links: ['https://sms.example/media/x/a.jpg'], expires: '2026-11-30T20:15:00Z', note: undefined });
});

test('texts_send needs the approval flag; nothing reaches the bridge without it', async () => {
  const calls = bridge({});
  for (const approved of [undefined, false, 'true', 1]) {
    const r = await runTool(env(), 'texts_send', { conversation_id: 'c1', recipient: 'Scott', from_line: 'Work (Coen)', text: 'on my way' }, approved);
    assert.equal(r.ok, false);
  }
  assert.deepEqual(calls, []);
});

test('a send into a conversation is checked against who it is with, then goes without the check’s own field', async () => {
  const calls = bridge({ gmessages_get_messages: { conversation: SCOTT, messages: [] }, gmessages_send_message: { conversation_id: 'c1', sent_from_line: LINES[0] } });
  const ok = await runTool(env(), 'texts_send', { conversation_id: 'c1', recipient: 'Scott', from_line: 'Work (Coen)', text: 'on my way' }, true);
  assert.equal(ok.ok, true);
  assert.deepEqual(calls.map((c) => c.name), ['gmessages_get_messages', 'gmessages_send_message']);
  assert.deepEqual(calls[0].args, { conversation_id: 'c1', limit: 1 });
  assert.deepEqual(calls[1].args, { conversation_id: 'c1', from_line: 'Work (Coen)', text: 'on my way' });
  calls.length = 0;
  const wrong = await runTool(env(), 'texts_send', { conversation_id: 'c1', recipient: 'Mom', from_line: 'Work (Coen)', text: 'on my way' }, true);
  assert.deepEqual(wrong, { ok: false, error: 'That conversation is with Scott Bell. It doesn’t match “Mom”, so nothing was sent.' });
  assert.deepEqual(calls.map((c) => c.name), ['gmessages_get_messages'], 'nothing was sent');
});

test('a send names its line, one target, and something to send; the bridge’s own line refusal passes through', async () => {
  const calls = bridge({ gmessages_send_message: refusal('WRONG LINE: this conversation sends from Work (Coen); nothing was sent') });
  const bad = [
    [{ conversation_id: 'c1', recipient: 'Scott', text: 'hi' }, /which line/],
    [{ conversation_id: 'c1', to: ['+15085550100'], recipient: 'Scott', from_line: 'Personal', text: 'hi' }, /only one of them/],
    [{ from_line: 'Personal', text: 'hi' }, /only one of them/],
    [{ conversation_id: 'c1', from_line: 'Personal', text: 'hi' }, /who the conversation is with/],
    [{ to: ['+15085550100'], from_line: 'Personal', text: '  ' }, /nothing to send/],
  ];
  for (const [args, re] of bad) assert.match((await runTool(env(), 'texts_send', args, true)).error, re, JSON.stringify(args));
  assert.deepEqual(calls, [], 'none of those reached the bridge');
  const r = await runTool(env(), 'texts_send', { to: ['+15085550100'], from_line: 'Personal', text: 'hi' }, true);
  assert.match(r.error, /^WRONG LINE/);
  assert.deepEqual(calls[0].args, { to: ['+15085550100'], from_line: 'Personal', text: 'hi' });
});

test('recipientMatches: whole words of the name either way round, or the number’s last 10 digits', () => {
  for (const who of ['Scott', 'scott bell', 'Scott Bell (work)', '617-555-0142', '+1 617 555 0142']) assert.equal(recipientMatches(SCOTT, who), true, who);
  for (const who of ['Sco', 'Bellamy', 'Mom', '', '555-0142', '+1 617 820 4791']) assert.equal(recipientMatches(SCOTT, who), false, who);
});

test('the tool list carries the phone’s lines, and texts_send is the only write', async () => {
  bridge({ gmessages_status: { paired: true, connected: true, phone_reachable: true, lines: LINES } });
  const kv = { get: async () => null, put: async () => {}, delete: async () => {} }; // no other account connected
  const { services, list } = await toolList(env({ ATELIER_KV: kv }));
  assert.equal(services.texts, true);
  assert.deepEqual(services.textsLines, LINES);
  const texts = list.filter((t) => t['x-service'] === 'texts');
  assert.deepEqual(texts.map((t) => t.function.name), ['texts_status', 'texts_recent', 'texts_read', 'texts_contacts', 'texts_attachment', 'texts_mark_read', 'texts_send']);
  assert.deepEqual(texts.filter((t) => t['x-write']).map((t) => t.function.name), ['texts_send']);
  for (const t of texts) assert.match(t.function.description, /The phone's lines: Work \(Coen\) \(617\) 820-4791; Personal \(508\) 688-5824\. Never mix them up\./);
  assert.match(texts.at(-1).function.description, /No leading recipient name \("Scott, \.\.\."\), greeting or sign-off/);
});
