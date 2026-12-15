import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { runInNewContext } from "node:vm";

let client;
runInNewContext(readFileSync(new URL("../client.js", import.meta.url), "utf8"), {
  window: { __ModuleLoader__: { load(module) {
    assert.equal(module.id, "dsh-plugin-bailian");
    client = module.factory(name => {
      if (name === "react") return { createElement() {} };
      if (name === "@deepseek-ai/dsh-client-ui-primitives") return { Button() {} };
      assert.fail(`unexpected browser dependency: ${name}`);
    });
  } } },
});
const plain = value => JSON.parse(JSON.stringify(value));

test("settings catalog preserves user options and saves complete discovery against its snapshot revision", async () => {
  const { mergeModels, targetOf, updateCatalog } = client;
  const existing = [
    { id: "qwen-known", name: "Old name", contextWindow: 65536, maxTokens: 8192,
      input: ["text"], reasoningEfforts: ["off", "high"], compat: { enableThinking: true },
      userOption: { untouched: [1, 2] } },
    { id: "keep-old", name: "Keep old", contextWindow: 16000, maxTokens: 2000 },
  ];
  const original = plain(existing);
  const discovered = [
    { id: "qwen-known", name: "Official name", contextWindow: 1000000,
      maxTokens: 131072, inputModalities: ["text", "image"] },
    { id: "unknown-size", name: "Unknown size", inputModalities: ["text"] },
    { id: "small-context", name: "Small context", contextWindow: 1024, inputModalities: ["text"] },
  ];
  const merged = plain(mergeModels(existing, discovered));
  assert.deepEqual(merged, [
    { ...existing[0], name: "Official name", contextWindow: 1000000,
      maxTokens: 131072, input: ["text", "image"] },
    existing[1],
    { id: "unknown-size", name: "Unknown size", contextWindow: 32768,
      maxTokens: 4096, input: ["text"] },
    { id: "small-context", name: "Small context", contextWindow: 1024,
      maxTokens: 1024, input: ["text"] },
  ]);
  assert.deepEqual(plain(mergeModels(existing, [{ id: "qwen-known", name: "Updated", inputModalities: ["text"] }]))[0],
    { ...existing[0], name: "Updated" });
  assert.equal(mergeModels(existing, [{ ...discovered[0], contextWindow: 1024 }])[0].maxTokens, 1024);
  assert.equal(mergeModels(existing, [{ id: "qwen-known", contextWindow: 1024, inputModalities: ["text"] }])[0].maxTokens, 1024);
  assert.deepEqual(existing, original, "merging must not mutate the current settings");

  const route = { provider: "dashscope", settingsNs: "provider-independent-row", settingsPath: [] };
  const entry = { ns: route.settingsNs, revision: 37, value: { models: existing, customProviderOption: true } };
  const directory = [{ provider: "unrelated", settingsNs: "wrong-row", settingsPath: [] }, route];
  const settings = { writable: true, namespaces: [{ ns: "bailian-catalog", value: { workspaceId: "llm-test" } }, entry] };
  const target = targetOf(directory, settings);
  assert.equal(target.entry, entry);
  assert.equal(target.profile, entry.value);
  assert.deepEqual(plain(target.path), ["models"]);
  const nested = targetOf([{ ...route, settingsPath: ["providers", "dashscope"] }], {
    writable: true, namespaces: [{ ...entry, value: { providers: { dashscope: entry.value } } }],
  });
  assert.deepEqual(plain(nested.path), ["providers", "dashscope", "models"]);
  assert.equal(nested.profile, entry.value);
  assert.throws(() => targetOf(directory, { ...settings, writable: false }), /只读/);
  assert.throws(() => targetOf([], settings), /尚未加载/);
  assert.throws(() => targetOf(directory, { ...settings, namespaces: [] }), /尚未加载/);
  assert.throws(() => targetOf(directory, { ...settings, namespaces: [{ ...entry, value: {} }] }), /不完整/);

  function remote({ directoryReply = { ok: true, value: directory }, directoryAfter = directoryReply,
    settingsReply = { ok: true, value: settings },
    answer = { ok: true, value: discovered }, saved = { ok: true } } = {}) {
    const events = [];
    let reads = 0;
    const ctx = { remote: {
      llm: {
        async listConfigurableProviders() { events.push(["directory snapshot"]); return reads++ ? directoryAfter : directoryReply; },
        async discoverModels(...args) { events.push(["official request", ...args]); return answer; },
      },
      settings: {
        async describe() { events.push(["settings snapshot"]); return settingsReply; },
        async mutate(...args) { events.push(["save", ...args]); return saved; },
      },
    } };
    return { ctx, events };
  }

  const success = remote();
  assert.equal(await updateCatalog(success.ctx), "已更新 3 个模型，新增 2 个；当前共 4 个。");
  assert.deepEqual(plain(success.events), [
    ["directory snapshot"], ["settings snapshot"],
    ["official request", "bailian-catalog", { provider: "dashscope" }],
    ["directory snapshot"],
    ["save", entry.ns, [{ op: "set", path: ["models"], value: merged }], 37],
  ]);
  assert.deepEqual(existing, original);
  assert.equal(entry.value.customProviderOption, true);

  for (const [options, error] of [
    [{ answer: { ok: false, error: { message: "官方拒绝请求" } } }, /官方拒绝请求/],
    [{ answer: { ok: true, value: [] } }, /没有返回可导入/],
    [{ directoryReply: { ok: false } }, /读取模型配置失败/],
    [{ settingsReply: { ok: false } }, /读取模型配置失败/],
    [{ settingsReply: { ok: true, value: { ...settings, writable: false } } }, /只读/],
  ]) {
    const failure = remote(options);
    await assert.rejects(updateCatalog(failure.ctx), error);
    assert.equal(failure.events.some(event => event[0] === "save"), false);
    if (!options.answer) assert.equal(failure.events.some(event => event[0] === "official request"), false);
  }
  for (const [code, error] of [["settings/conflict", /配置在更新期间发生了变化/], ["settings/invalid", /未能保存/]]) {
    const failure = remote({ saved: { ok: false, error: { code } } });
    await assert.rejects(updateCatalog(failure.ctx), error);
    assert.equal(failure.events.at(-1)[0], "save");
    assert.equal(failure.events.at(-1)[3], 37);
    assert.deepEqual(existing, original);
  }
  for (const directoryAfter of [
    { ok: false },
    { ok: true, value: [] },
    { ok: true, value: [{ ...route, settingsNs: "moved-provider-row" }] },
    { ok: true, value: [{ ...route, settingsPath: ["moved"] }] },
  ]) {
    const failure = remote({ directoryAfter });
    await assert.rejects(updateCatalog(failure.ctx), /配置在更新期间发生了变化/);
    assert.deepEqual(failure.events.map(event => event[0]),
      ["directory snapshot", "settings snapshot", "official request", "directory snapshot"]);
    assert.deepEqual(existing, original);
  }
});
