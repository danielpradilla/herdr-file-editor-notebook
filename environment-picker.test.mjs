import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import vm from 'node:vm';

const source = readFileSync(new URL('./main.js', import.meta.url), 'utf8')
  .replace(/^import .*;\n/gm, '')
  .replace('export default class Notebook', 'globalThis.Notebook = class Notebook');

function fixture({ startupError } = {}) {
  const local = { id: 'local', root: '/project/notebooks', label: 'Notebook .venv' };
  const parent = { id: 'parent', root: '/project', label: 'Project .venv' };
  const actions = [], tasks = [];
  const kernel = { execute: async () => 'request', async shutdown() { actions.push('shutdown'); } };
  const context = {
    View: class {}, home: () => '/home/user', environmentsFor: async () => [local, parent],
    async serverFor(project) {
      actions.push(['server', project.id]);
      if (startupError) throw new Error(startupError);
      return {};
    },
    release(project) { actions.push(['release', project.id]); return false; },
    Kernel: { async start(_server, inside) { actions.push(['kernel', inside]); return kernel; } },
  };
  vm.runInNewContext(source, context);
  const cx = {
    notify() {}, stop_propagation() {},
    spawn(fn) { tasks.push(Promise.resolve(fn(cx))); },
  };
  const cell = { type: 'code', source: 'print(1)', count: 7, outputs: [{ text: 'prior result' }] };
  const view = new context.Notebook();
  Object.assign(view, {
    file: { path: '/project/notebooks/Example.ipynb' }, handle: { focus() {} },
    environmentScroll: { scroll_to_item() {} }, cells: [cell], runs: new Map(),
    environmentPromise: null, environment: null, environments: [], version: 0, editor: null,
    kernelState: 'off', kernelPromise: null, listen() {},
  });
  return { local, parent, actions, tasks, view, cx, cell };
}

test('the first discovered environment runs and choosing another stops the idle kernel', async () => {
  const { local, parent, actions, tasks, view, cx } = fixture();
  assert.equal(await view.discoverEnvironments(cx), local);
  await view.startKernel(cx);
  assert.deepEqual(actions, [['server', 'local'], ['kernel', '']]);
  view.toggleEnvironments(cx);
  view.key({ keystroke: 'down' }, cx);
  view.key({ keystroke: 'enter' }, cx);
  assert.equal(view.environment, parent);
  assert.equal(view.kernelState, 'switching');
  await Promise.all(tasks);
  assert.deepEqual(actions.slice(2), [['release', 'local'], 'shutdown']);
  await view.startKernel(cx);
  assert.deepEqual(actions.slice(4), [['server', 'parent'], ['kernel', 'notebooks']]);
});

test('arrow keys scroll to and select an environment beyond the first ten', () => {
  const { view, cx } = fixture();
  const scrolled = [];
  view.environmentScroll.scroll_to_item = (index) => scrolled.push(index);
  view.environments = Array.from({ length: 13 }, (_, id) => ({ id, root: '/project' }));
  view.environment = view.environments[0];
  view.toggleEnvironments(cx);
  for (let i = 0; i < 13; i++) view.key({ keystroke: 'down' }, cx);
  assert.equal(scrolled.at(-1), 12);
  view.key({ keystroke: 'enter' }, cx);
  assert.equal(view.environment, view.environments[12]);
});
 
test('a busy kernel cannot switch environments', async () => {
  const { local, parent, view, cell, cx, actions } = fixture();
  await view.discoverEnvironments(cx);
  cell.running = 'queued';
  view.selectEnvironment(parent, cx);
  assert.equal(view.environment, local);
  assert.deepEqual(actions, []);
});

test('a failed environment start does not delete saved outputs', async () => {
  const { view, cell, cx, tasks } = fixture({ startupError: 'ipykernel is missing' });
  view.runCells([cell], cx);
  await Promise.all(tasks);
  assert.equal(view.notice, 'ipykernel is missing');
  assert.equal(cell.running, null);
  assert.equal(cell.count, 7);
  assert.deepEqual(cell.outputs, [{ text: 'prior result' }]);
  assert.equal(view.version, 0);
});

test('reader and editor tabs for the same notebook reuse their own modes', () => {
  const path = '/project/Example.ipynb';
  const file = { path }, reader = { path, reader: true };
  const actions = [];
  let entries = {};
  const tabs = [
    { id: 'reader', name: 'Example.ipynb (reader)' },
    { id: 'editor', name: 'Example.ipynb' },
  ];
  const openSource = readFileSync(new URL('./open.js', import.meta.url), 'utf8')
    .replace(/^import .*;\n/gm, '')
    .replace(/^export /gm, '');
  const context = {
    panes: () => tabs.map(({ id }) => ({ mod: 'notebook', tab: id })),
    spaces: () => [{ tabs }],
    shared: () => entries,
    setShared: (_key, next) => { entries = next; },
    run: (action, args) => actions.push([action, args.id]),
  };
  vm.runInNewContext(`${openSource}\nObject.assign(globalThis, { claimTab, openNotebook });`, context);
  context.claimTab(file);
  context.claimTab(reader);
  context.openNotebook(reader, 'space');
  context.openNotebook(file, 'space');
  assert.deepEqual(actions, [['tab.select', 'reader'], ['tab.select', 'editor']]);
});

test('a reader cannot run or edit notebook cells', () => {
  const { view, cell, cx, actions, tasks } = fixture();
  view.file.reader = true;
  assert.equal(view.readonly, true);
  view.runCells([cell], cx);
  view.edit(0, cx);
  assert.deepEqual(actions, []);
  assert.deepEqual(tasks, []);
  assert.equal(cell.running, undefined);
  assert.equal(view.editor, null);
});
