import assert from 'node:assert/strict';
import { copyFileSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import test from 'node:test';

test('plugin uses the active route credential and refuses mismatched inference endpoints', async t => {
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
  let discover;
  let reads = 0;
  let requests = 0;
  const profile = { baseURL: 'https://dashscope.aliyuncs.com/compatible-mode/v1', apiKeyEnv: 'CUSTOM_BAILIAN_KEY' };
  const ctx = {
    fiber: { entry: { options: { id: 'bailian-catalog' } } },
    llm: {
      listConfigurableProviders: () => [{ provider: 'dashscope', settingsNs: 'custom-row', settingsPath: [] }],
      registerModelDiscovery: (ns, handler) => { assert.equal(ns, 'bailian-catalog'); discover = handler; },
    },
    settings: { describe: () => [{ ns: 'custom-row', value: profile }] },
    credentials: { resolve: async ref => { assert.equal(ref, 'CUSTOM_BAILIAN_KEY'); reads++; return { value: 'sk-private-test' }; } },
  };
  plugin.apply(ctx, { workspaceId: { get: () => 'llm-test' } });
  const originalFetch = globalThis.fetch;
  t.after(() => { globalThis.fetch = originalFetch; });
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
  assert.equal(reads, 2, 'unsupported targets must not read credentials');
  assert.equal(requests, 2, 'unsupported targets must not make requests');
  profile.baseURL = 'https://dashscope.aliyuncs.com/compatible-mode/v1';
  ctx.credentials.resolve = async () => { throw new Error('sk-private-test'); };
  await assert.rejects(discover({ provider: 'dashscope' }), error => !error.message.includes('sk-private-test'));
  delete profile.apiKeyEnv;
  await assert.rejects(discover({ provider: 'dashscope' }), /API Key/);
});
