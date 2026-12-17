import test from 'node:test';
import assert from 'node:assert/strict';

// a fake chrome.debugger: events go to the agent's listeners, commands are recorded
const on = {};
const ev = (name) => ({ addListener: (f) => { on[name] = f; }, removeListener() {} });
const calls = [];
let failCommands = false;
globalThis.chrome = {
  debugger: {
    onDetach: ev('detach'), onEvent: ev('event'),
    sendCommand: async (target, method, params) => {
      calls.push({ tabId: target.tabId, method, params });
      if (failCommands) throw new Error('No dialog is showing');
    },
  },
  tabs: { onCreated: ev('created') },
};
const { Agent } = await import('../../src/agent/loop.js');

const tick = () => new Promise((r) => setTimeout(r, 0));
function setup() {
  calls.length = 0;
  failCommands = false;
  const events = [];
  const agent = new Agent({ settings: { safety: 'ask' }, emit: (type, data) => events.push({ type, data }) });
  agent.running = true;
  agent.browser.attached.add(7);
  const open = (p) => on.event({ tabId: 7 }, 'Page.javascriptDialogOpening', { url: 'https://shop.test/cart', message: 'Remove all items?', type: 'confirm', ...p });
  const closed = (result) => on.event({ tabId: 7 }, 'Page.javascriptDialogClosed', { result, userInput: '' });
  return { agent, events, open, closed };
}
const answers = () => calls.filter((c) => c.method === 'Page.handleJavaScriptDialog');

test('dialog: the user approves the card → OK is sent and noted', async () => {
  const { agent, events, open, closed } = setup();
  open();
  await tick();
  assert.equal(events.filter((e) => e.type === 'confirm').length, 1);
  agent.resolveConfirm('once');
  await tick();
  assert.deepEqual(answers().map((c) => c.params.accept), [true]);
  closed(true);
  await tick();
  assert.match(agent.dialogNotes.join('\n'), /OK was pressed/);
});

test('dialog: answered in Chrome\'s own dialog while the card waits → card closes, the real answer is noted', async () => {
  const { agent, events, open, closed } = setup();
  open();
  await tick();
  closed(false); // the user pressed Cancel in the page's dialog
  await tick();
  assert.equal(agent.pendingConfirm, null, 'the card no longer waits');
  assert.deepEqual(events.filter((e) => e.type === 'confirmGone').map((e) => e.data.ok), [false]);
  assert.equal(answers().length, 0, 'nothing is sent to a dialog that is already closed');
  assert.match(agent.dialogNotes.join('\n'), /dismissed \(Cancel\)/);
  assert.doesNotMatch(agent.dialogNotes.join('\n'), /OK was pressed/);
});

test('dialog: OK pressed in Chrome\'s own dialog is noted as OK', async () => {
  const { agent, events, open, closed } = setup();
  open();
  await tick();
  closed(true);
  await tick();
  assert.deepEqual(events.filter((e) => e.type === 'confirmGone').map((e) => e.data.ok), [true]);
  assert.match(agent.dialogNotes.join('\n'), /OK was pressed/);
});

test('dialog: our answer fails (the dialog is gone) → the note does not claim OK', async () => {
  const { agent, open } = setup();
  failCommands = true;
  open();
  await tick();
  agent.resolveConfirm('once');
  await new Promise((r) => setTimeout(r, 600)); // no close event comes
  assert.equal(answers().length, 1);
  assert.match(agent.dialogNotes.join('\n'), /confirm dialog "Remove all items\?": it was closed\./);
});

test('dialog: our answer fails and the close event comes after it → the real answer is still noted', async () => {
  const { agent, open, closed } = setup();
  failCommands = true;
  open();
  await tick();
  agent.resolveConfirm('once');
  await tick(); // our command has failed; the close event is late
  closed(true);
  await new Promise((r) => setTimeout(r, 20));
  assert.match(agent.dialogNotes.join('\n'), /OK was pressed/);
});

test('dialog: an alert is accepted without a card', async () => {
  const { agent, events, open } = setup();
  open({ type: 'alert', message: 'Done' });
  await tick();
  assert.equal(events.filter((e) => e.type === 'confirm').length, 0);
  assert.deepEqual(answers().map((c) => c.params.accept), [true]);
  assert.match(agent.dialogNotes.join('\n'), /alert dialog "Done": OK was pressed/);
});
