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

const flash = "deepseek-v4.1-flash";
const latest = flash + "-1214";
const levels = { off: null, low: "low", high: "high", max: "max" };
const oldLevels = { off: null, high: "high", max: "max" };
const discoveredRow = id => ({ id, name: id, inputModalities: ["text", "image"] });
const legacyModels = () => [
  { id: flash, name: "Flash", reasoningEfforts: oldLevels, maxTokens: 8000, contextWindow: 1000000, input: ["text", "image"] },
  { id: latest, name: latest },
  { id: flash + "-1017", reasoningEfforts: { low: "custom" }, input: ["text", "image"] },
  { id: "other", reasoningEfforts: false, userOption: true },
];

test("Flash updates fill missing levels and upgrade only the exact previous alias defaults", () => {
  const current = legacyModels();
  const before = plain(current);
  const answer = [discoveredRow(latest), discoveredRow(flash), discoveredRow(flash + "-1017")];
  const updated = plain(client.mergeModels(current, answer));
  assert.deepEqual(updated[0].reasoningEfforts, levels);
  assert.equal(updated[0].maxTokens, 8000);
  assert.deepEqual(updated[1], {
    id: latest, name: latest, reasoningEfforts: levels, contextWindow: 1000000,
    maxTokens: 393216, input: ["text", "image"],
  });
  assert.deepEqual(updated[2].reasoningEfforts, { low: "custom" });
  assert.deepEqual(updated[3], current[3]);
  assert.deepEqual(plain(client.mergeModels(updated, answer)), updated);
  assert.deepEqual(current, before);

  for (const id of [flash, flash + "-1017", latest]) {
    assert.deepEqual(plain(client.mergeModels([], [discoveredRow(id)]))[0].reasoningEfforts, levels);
    for (const custom of [false, { high: "only" }, { ...oldLevels, max: "custom" }, { ...oldLevels, medium: "medium" }]) {
      const prior = { id, reasoningEfforts: custom, compat: { supportsReasoningEffort: false } };
      const row = plain(client.mergeModels([prior], [discoveredRow(id)]))[0];
      assert.deepEqual(row.reasoningEfforts, custom);
      assert.deepEqual(row.compat, prior.compat);
    }
  }
  assert.deepEqual(plain(client.mergeModels(current, [discoveredRow("unrelated")]))[1].reasoningEfforts, levels);
});

function harness(models, { answer, snapshots = [], conflict = false, writable = true } = {}) {
  const writes = [], queries = [];
  const route = { provider: "dashscope", settingsNs: "llm-pi-ai", settingsPath: ["providers", "dashscope"] };
  const profile = { models, api: "openai-completions", baseURL: "https://dashscope.aliyuncs.com/compatible-mode/v1" };
  const entry = { ns: route.settingsNs, revision: 9, value: { providers: { dashscope: profile } } };
  const ctx = { remote: {
    llm: {
      listConfigurableProviders: async () => ({ ok: true, value: [route] }),
      async discoverModels(ns, req) {
        assert.equal(req.provider, "dashscope");
        queries.push(ns);
        if (ns === "bailian-catalog") return { ok: true, value: answer };
        assert.equal(ns, "bailian-catalog-flash-snapshots");
        return snapshots === null ? { ok: false, error: { message: "快照核对失败" } } : { ok: true, value: snapshots };
      },
    },
    settings: {
      describe: async () => ({ ok: true, value: { writable, namespaces: [entry] } }),
      async mutate(ns, ops, revision) {
        assert.equal(ns, entry.ns);
        assert.equal(revision, entry.revision);
        writes.push(plain(ops));
        if (conflict) return { ok: false, error: { code: "settings/conflict" } };
        for (const op of ops) {
          assert.equal(op.op, "set");
          assert.deepEqual(plain(op.path.slice(0, 3)), ["providers", "dashscope", "models"]);
          const parent = op.path.slice(0, -1).reduce((current, key) => current[key], entry.value);
          parent[op.path.at(-1)] = plain(op.value);
        }
        entry.revision++;
        return { ok: true };
      },
    },
  } };
  return { ctx, writes, queries, profile };
}

test("official sync grants levels to verified equivalent snapshots only", async () => {
  const future = flash + "-0218", unknown = flash + "-0219";
  const other = ["third/" + future, future + "-test", "deepseek-v4-pro-0218", "glm-5.3"];
  const answer = [flash, latest, future, unknown, ...other].map(discoveredRow);
  const mock = harness(legacyModels(), { answer, snapshots: [future, ...other].map(id => ({ id })) });
  await client.updateCatalog(mock.ctx);
  const rows = new Map(mock.profile.models.map(row => [row.id, row]));
  for (const id of [flash, latest, future]) assert.deepEqual(rows.get(id).reasoningEfforts, levels);
  for (const id of [unknown, ...other]) assert.equal(rows.get(id).reasoningEfforts, undefined, id);
  assert.equal(mock.writes.length, 1);
  assert.deepEqual(mock.queries, ["bailian-catalog", "bailian-catalog-flash-snapshots"]);
  const failure = harness(legacyModels(), { answer, snapshots: null });
  await assert.rejects(client.updateCatalog(failure.ctx), /快照核对失败/);
  assert.equal(failure.writes.length, 0);
});

test("offline repair upgrades old profiles once without calling catalog or changing custom options", async () => {
  const mock = harness(legacyModels());
  await client.repairFlash(mock.ctx);
  const models = mock.profile.models;
  assert.deepEqual(models[0], { ...legacyModels()[0], reasoningEfforts: levels });
  assert.deepEqual(models[1], { id: latest, name: latest, input: ["text", "image"],
    reasoningEfforts: levels, contextWindow: 1000000, maxTokens: 393216 });
  assert.deepEqual(models.slice(2), legacyModels().slice(2));
  await client.repairFlash(mock.ctx);
  assert.equal(mock.writes.length, 1);
  assert.equal(mock.queries.length, 0);

  const missing = harness([{ id: flash, reasoningEfforts: false }]);
  await client.repairFlash(missing.ctx);
  await client.repairFlash(missing.ctx);
  assert.equal(missing.profile.models[0].reasoningEfforts, false);
  assert.equal(missing.profile.models.length, 2);
  assert.equal(missing.profile.models[1].id, latest);
  assert.deepEqual(missing.profile.models[1].reasoningEfforts, levels);
  assert.equal(missing.writes.length, 1);
  const projected = harness([{ id: latest, input: [] }]);
  await client.repairFlash(projected.ctx);
  assert.deepEqual(projected.profile.models[0].input, ["text", "image"]);
  const readonly = harness([], { writable: false });
  await assert.rejects(client.repairFlash(readonly.ctx), /只读/);
  assert.equal(readonly.writes.length, 0);
  const conflict = harness(legacyModels(), { conflict: true });
  await assert.rejects(client.repairFlash(conflict.ctx), /变化/);
  assert.deepEqual(conflict.profile.models, legacyModels());
  const proxy = harness([]);
  proxy.profile.baseURL = "https://example.org/compatible-mode/v1";
  await assert.rejects(client.repairFlash(proxy.ctx), /北京/);
  assert.equal(proxy.writes.length, 0);
});

test("offline settings button works with an empty workspace and does not submit the online form", async () => {
  const mock = harness(legacyModels());
  const buttons = new Map();
  const React = {
    createElement(component, props, ...children) {
      if (component === "Button") buttons.set(children[0], props);
      return { component, props, children };
    },
    useState(initial) { return [initial, () => {}]; },
    useEffect() {},
  };
  let render;
  mock.ctx.slots = {
    inject: (_, mount) => mount(),
    register: (_, component) => { render = component; },
  };
  runInNewContext(readFileSync(new URL("../client.js", import.meta.url), "utf8"), {
    window: { __ModuleLoader__: { load(module) {
      module.factory(name => name === "react" ? React : { Button: "Button" }).apply(mock.ctx);
    } } },
  });
  render({ form: { state: { status: "ready", writable: true, value: { workspaceId: "" } } } });
  assert.equal(buttons.get("更新模型目录").disabled, true);
  const offline = buttons.get("修复图片与推理等级");
  assert.equal(offline.disabled, false);
  assert.equal(offline.type, "button");
  await offline.onClick({ preventDefault() {} });
  assert.equal(mock.queries.length, 0);
  assert.equal(mock.writes.length, 1);
  assert.deepEqual(mock.profile.models[1].reasoningEfforts, levels);
});

test("offline Flash image repair is independent of customized, disabled or already complete reasoning", async () => {
  const custom = { low: "low", medium: "medium", high: "high" };
  for (const id of [latest, flash, flash + "-1017"]) {
    for (const input of [undefined, [], ["text"]]) {
      for (const reasoningEfforts of [custom, levels, false]) {
        const row = { id, name: "My Flash", reasoningEfforts, ...(input ? { input } : {}) };
        const mock = harness([row, ...(id === latest ? [] : [{ id: latest, reasoningEfforts: levels, input: ["text", "image"] }])]);
        await client.repairFlash(mock.ctx);
        const fixed = mock.profile.models[0];
        assert.deepEqual(fixed.input, ["text", "image"], id);
        assert.deepEqual(fixed.reasoningEfforts, reasoningEfforts);
        assert.equal(fixed.name, "My Flash");
        assert.deepEqual(mock.writes[0].map(op => op.path.at(-1)), ["input"]);
        await client.repairFlash(mock.ctx);
        assert.equal(mock.writes.length, 1);
        assert.equal(mock.queries.length, 0);
      }
    }
  }
});

test("Flash sync keeps confirmed image capability without inferring vision from reasoning", () => {
  const prior = [{ id: latest, name: latest, reasoningEfforts: { high: "my-high" } }];
  const verified = flash + "-0120";
  const unconfirmed = ["deepseek-v4-pro", "third/" + latest, verified, "custom-vision-test"];
  for (const inputModalities of [undefined, [], ["text"]]) {
    const incoming = [latest, flash, flash + "-1017", ...unconfirmed].map(id => ({ id, name: id, inputModalities }));
    const rows = client.mergeModels(prior, incoming, new Set([verified]));
    for (const { id, input } of rows) {
      if (unconfirmed.includes(id)) assert.ok(!input?.includes("image"), id);
      else assert.deepEqual(plain(input), ["text", "image"], id);
    }
    assert.deepEqual(plain(rows[0].reasoningEfforts), prior[0].reasoningEfforts);
  }
  assert.deepEqual(plain(client.mergeModels(prior, [discoveredRow("other")]))[0].input, ["text", "image"]);
  assert.equal(prior[0].input, undefined);
});
