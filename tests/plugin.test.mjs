import assert from 'node:assert/strict';
import { copyFileSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import test from 'node:test';

async function loadPlugin(t) {
  const originalFetch = globalThis.fetch;
  t.after(() => { globalThis.fetch = originalFetch; });
  globalThis.fetch = async () => assert.fail('unexpected request');
  const root = mkdtempSync(join(tmpdir(), 'bailian-plugin-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  for (const file of ['index.mjs', 'catalog.mjs']) copyFileSync(new URL(`../${file}`, import.meta.url), join(root, file));
  // Only the host's schema constructor is stubbed; exercise the shipped plugin and fetch code.
  const schema = join(root, 'node_modules', '@deepseek-ai', 'schemastery');
  mkdirSync(schema, { recursive: true });
  writeFileSync(join(schema, 'package.json'), JSON.stringify({ type: 'module', exports: './index.js' }));
  writeFileSync(join(schema, 'index.js'), `
    const field = { default() { return this }, description() { return this }, volatile() { return this } };
    export default { object: value => value, string: () => field };
  `);
  const plugin = await import(pathToFileURL(join(root, 'index.mjs')));
  const handlers = new Map();
  const state = { workspaceId: 'llm-test', reads: 0 };
  const profile = { baseURL: 'https://dashscope.aliyuncs.com/compatible-mode/v1', apiKeyEnv: 'CUSTOM_BAILIAN_KEY' };
  const ctx = {
    fiber: { entry: { options: { id: 'bailian-catalog' } } },
    llm: {
      listConfigurableProviders: () => [{ provider: 'dashscope', settingsNs: 'custom-row', settingsPath: [] }],
      registerModelDiscovery: (ns, handler) => {
        assert.equal(handlers.has(ns), false, `duplicate discovery: ${ns}`);
        handlers.set(ns, handler);
      },
    },
    settings: { describe: () => [{ ns: 'custom-row', value: profile }] },
    credentials: { resolve: async ref => { assert.equal(ref, 'CUSTOM_BAILIAN_KEY'); state.reads++; return { value: 'sk-private-test' }; } },
  };
  plugin.apply(ctx, { workspaceId: { get: () => state.workspaceId } });
  assert.deepEqual([...handlers.keys()].sort(), ['bailian-catalog', 'bailian-catalog-flash-snapshots']);
  return {
    state, ctx, profile,
    discover: handlers.get('bailian-catalog'),
    snapshots: handlers.get('bailian-catalog-flash-snapshots'),
  };
}

test('plugin uses the active route credential and refuses mismatched inference endpoints', async t => {
  const { state, ctx, profile, discover, snapshots } = await loadPlugin(t);
  let requests = 0;
  globalThis.fetch = async (url, options) => {
    requests++;
    assert.equal(new URL(url).hostname, 'llm-test.cn-beijing.maas.aliyuncs.com');
    assert.equal(options.headers.Authorization, 'Bearer sk-private-test');
    return Response.json({ success: true, output: { total: 1, models: [{
      model: 'new-model', features: ['function-calling'],
      inference_metadata: { request_modality: ['Text'], response_modality: ['Text'] },
    }] } });
  };
  assert.equal((await discover({ provider: 'dashscope' }))[0].id, 'new-model');
  assert.deepEqual(await snapshots({ provider: 'dashscope' }), []);
  profile.baseURL = 'https://llm-test.cn-beijing.maas.aliyuncs.com/compatible-mode/v1/';
  await discover({ provider: 'dashscope' });
  assert.equal(requests, 2);
  for (const url of [
    'http://dashscope.aliyuncs.com/compatible-mode/v1',
    'https://dashscope.aliyuncs.com.evil.example/compatible-mode/v1',
    'https://user:pass@dashscope.aliyuncs.com/compatible-mode/v1',
    'https://dashscope.aliyuncs.com/compatible-mode/v1?redirect=evil',
    'https://coding.dashscope.aliyuncs.com/v1',
    'https://dashscope-intl.aliyuncs.com/compatible-mode/v1',
    'https://other-space.cn-beijing.maas.aliyuncs.com/compatible-mode/v1',
  ]) {
    profile.baseURL = url;
    await assert.rejects(discover({ provider: 'dashscope' }), /北京/);
  }
  await assert.rejects(discover({ provider: 'other' }), /百炼模型/);
  assert.equal(state.reads, 2, 'unsupported targets must not read credentials');
  assert.equal(requests, 2, 'unsupported targets must not make requests');
  profile.baseURL = 'https://dashscope.aliyuncs.com/compatible-mode/v1';
  ctx.credentials.resolve = async () => { throw new Error('sk-private-test'); };
  await assert.rejects(discover({ provider: 'dashscope' }), error => !error.message.includes('sk-private-test'));
  delete profile.apiKeyEnv;
  await assert.rejects(discover({ provider: 'dashscope' }), /API Key/);
});

const request = { provider: 'dashscope' };
const flash = 'deepseek-v4.1-flash';
const entry = (model, extra) => ({
  model, inference_provider: 'aliyun-bailian', features: ['function-calling'],
  inference_metadata: { request_modality: ['Text'], response_modality: ['Text'] },
  ...extra,
});

test('a late catalog response cannot overwrite a newer verified snapshot', async t => {
  const { discover, snapshots } = await loadPlugin(t);
  const reply = id => Response.json({ success: true, output: { total: 2, models: [
    entry(flash, { equivalent_snapshot: id }), entry(id, { capabilities: ['Reasoning'] }),
  ] } });
  let started;
  const firstFetch = new Promise(resolve => { started = resolve; });
  globalThis.fetch = () => new Promise(resolve => started(resolve));
  const older = discover(request);
  const finish = await firstFetch;
  globalThis.fetch = async () => reply(`${flash}-0103`);
  await discover(request);
  finish(reply(`${flash}-0102`));
  await assert.rejects(older, /目录已变化/);
  assert.deepEqual(await snapshots(request), [{ id: `${flash}-0103` }]);
});

test('second discovery exposes only verified IDs from the current workspace without further requests', async t => {
  const { state, discover, snapshots } = await loadPlugin(t);
  const snapshot = `${flash}-0102`;
  const pages = [
    [entry(flash, { equivalent_snapshot: snapshot }), entry(`${flash}-0103`, { capabilities: ['Reasoning'] })],
    [entry(snapshot, { capabilities: ['Reasoning'] })],
  ];
  const calls = [];
  let denied = false;
  globalThis.fetch = async url => {
    const page = Number(url.searchParams.get('page_no'));
    calls.push([url.hostname, page]);
    if (page === 2 && denied) return new Response('sk-private-test', { status: 403 });
    const models = pages[page - 1];
    return Response.json({ success: true, output: { total: 3, page_no: page, models } });
  };
  await assert.rejects(snapshots(request), /目录已变化/);
  assert.equal((await discover(request)).length, 3);
  await assert.rejects(snapshots({ provider: 'other' }), /目录已变化/);
  assert.deepEqual(await snapshots(request), [{ id: snapshot }]);
  assert.deepEqual(await snapshots(request), [{ id: snapshot }]);
  state.workspaceId = 'llm-other';
  await assert.rejects(snapshots(request), /目录已变化/);
  assert.equal(state.reads, 1);
  assert.deepEqual(calls, [
    ['llm-test.cn-beijing.maas.aliyuncs.com', 1],
    ['llm-test.cn-beijing.maas.aliyuncs.com', 2],
  ]);

  await discover(request);
  assert.deepEqual(await snapshots(request), [{ id: snapshot }]);
  denied = true;
  await assert.rejects(discover(request), error => /拒绝访问/.test(error.message) && !error.message.includes('sk-private-test'));
  await assert.rejects(snapshots(request), /目录已变化/, 'failed refresh retained stale evidence');
  assert.equal(state.reads, 3);
  assert.equal(calls.length, 6);
  assert.ok(calls.slice(2).every(([host]) => host === 'llm-other.cn-beijing.maas.aliyuncs.com'));
});
