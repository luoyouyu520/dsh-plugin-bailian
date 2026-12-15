import assert from "node:assert/strict";
import test from "node:test";
import { fetchCatalog } from "../catalog.mjs";

const options = { workspaceId: "llm-test-workspace", apiKey: "sk-catalog-test" };
const entry = (model, extra = {}) => ({
  model, name: `Name ${model}`, features: ["function-calling"],
  inference_provider: "aliyun-bailian",
  inference_metadata: { request_modality: ["Text", "Image"], response_modality: ["Text"] },
  model_info: { context_window: 1000000, max_output_tokens: 131072, reasoning_max_output_tokens: 262144 },
  ...extra,
});
const reply = (models, total = models.length, page_no = 1) => Response.json({ success: true, output: { models, total, page_no } });

test("official catalog paginates, maps capabilities, and refuses unsafe or partial results", async () => {
  const calls = [];
  const result = await fetchCatalog(options, async (url, request) => {
    calls.push({ url: new URL(url), request });
    return calls.length === 1
      ? reply([entry("qwen-new"), entry("embedding", { features: [] }), entry("invalid\nmodel")], 7, 1)
      : reply([
        entry("qwen-new"),
        entry("MiniMax/new", { inference_provider: "mini-max", name: "", model_info: { context_window: null, max_output_tokens: 0 } }),
        entry("audio-only", { inference_metadata: { request_modality: ["Audio"], response_modality: ["Text"] } }),
        entry("text-new", { inference_metadata: { request_modality: ["Text"], response_modality: ["Text"] } }),
      ], 7, 2);
  });
  assert.deepEqual(result, [
    { id: "qwen-new", name: "Name qwen-new", contextWindow: 1000000, maxTokens: 131072, inputModalities: ["text", "image"] },
    { id: "MiniMax/new", name: "MiniMax/new", inputModalities: ["text", "image"] },
    { id: "text-new", name: "Name text-new", contextWindow: 1000000, maxTokens: 131072, inputModalities: ["text"] },
  ]);
  assert.equal(calls.length, 2);
  assert.equal(calls[0].url.origin, "https://llm-test-workspace.cn-beijing.maas.aliyuncs.com");
  assert.equal(calls[0].url.pathname, "/api/v1/models");
  assert.equal(calls[0].url.searchParams.get("service_site"), "asia-pacific-china");
  assert.equal(calls[0].url.searchParams.get("inference_providers"), null);
  assert.equal(calls[1].url.searchParams.get("page_no"), "2");
  assert.equal(calls[0].request.redirect, "error");
  assert.equal(calls[0].request.headers.Authorization, `Bearer ${options.apiKey}`);

  for (const invalid of ["", "../escape", "space.id", "x/evil", "-leading", "trailing-", "a".repeat(64)]) {
    await assert.rejects(fetchCatalog({ ...options, workspaceId: invalid }, () => assert.fail("invalid workspace made a request")), /业务空间/);
  }
  for (const apiKey of ["", "sk-test\r\nX-Leak: secret", "sk-sp-test"]) {
    await assert.rejects(fetchCatalog({ ...options, apiKey }, () => assert.fail("invalid key made a request")), /API_KEY|Coding Plan/);
  }
  const failures = [
    () => new Response(options.apiKey, { status: 401 }),
    () => Response.json({ success: false, message: options.apiKey }),
    () => Response.json({ success: true, output: { total: "1", models: [] } }),
    () => new Response("invalid json"),
    () => reply([]),
    () => reply([], 10),
    () => new Response("{}", { headers: { "content-length": String(4 * 1024 * 1024 + 1) } }),
    () => new Response(" ".repeat(4 * 1024 * 1024 + 1)),
    () => { throw new Error(options.apiKey); },
  ];
  for (const fail of failures) {
    await assert.rejects(fetchCatalog(options, fail), error => !error.message.includes(options.apiKey));
  }
  let page = 0;
  await assert.rejects(fetchCatalog(options, () => ++page === 1 ? reply([entry("must-not-return")], 2) : new Response(options.apiKey, { status: 503 })), /HTTP 503/);
  assert.equal(page, 2);
  page = 0;
  await assert.rejects(fetchCatalog(options, () => reply([entry(`model-${++page}`)], 101, page)), /100 页/);
  assert.equal(page, 100);

  const controller = new AbortController();
  controller.abort();
  await assert.rejects(fetchCatalog({ ...options, signal: controller.signal }, () => assert.fail("aborted request was sent")), /取消/);
  const midFlight = new AbortController();
  await assert.rejects(fetchCatalog({ ...options, signal: midFlight.signal }, async () => {
    midFlight.abort();
    return reply([entry("discard")]);
  }), /取消/);
});
