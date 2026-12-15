// Official Beijing, pay-as-you-go catalog. No inference requests are made here.
const MAX_BYTES = 4 * 1024 * 1024;
const positive = value => Number.isSafeInteger(value) && value > 0;
const label = value => typeof value === "string" && value.trim() && value.length <= 512 && !/[\x00-\x1f\x7f-\x9f]/.test(value);

async function readJson(response) {
  if (Number(response.headers.get("content-length")) > MAX_BYTES) {
    await response.body?.cancel().catch(() => {});
    throw new Error("百炼目录响应过大，未更新模型。请稍后重试。");
  }
  if (!response.body) throw new Error("百炼返回了空响应，未更新模型。");
  const reader = response.body.getReader();
  const chunks = [];
  let size = 0;
  try {
    for (;;) {
      let chunk;
      try { chunk = await reader.read(); }
      catch { throw new Error("读取百炼目录中断，未更新模型。请检查网络后重试。"); }
      if (chunk.done) break;
      size += chunk.value.byteLength;
      if (size > MAX_BYTES) throw new Error("百炼目录响应过大，未更新模型。请稍后重试。");
      chunks.push(chunk.value);
    }
  } finally {
    await reader.cancel().catch(() => {});
  }
  try { return JSON.parse(Buffer.concat(chunks, size).toString("utf8")); }
  catch { throw new Error("百炼返回的目录不是有效 JSON，未更新模型。"); }
}

export async function fetchCatalog({ workspaceId, apiKey, signal }, fetchImpl = globalThis.fetch) {
  const workspace = typeof workspaceId === "string" ? workspaceId.trim() : "";
  if (!/^[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?$/.test(workspace)) {
    throw new Error("请先填写有效的百炼业务空间 ID（北京地域），不要填写网址。");
  }
  const key = typeof apiKey === "string" ? apiKey.trim() : "";
  if (!/^[\x21-\x7e]+$/.test(key)) throw new Error("请先配置有效的 DASHSCOPE_API_KEY。");
  if (key.startsWith("sk-sp-")) throw new Error("此功能使用北京按量计费模型目录，不支持 Coding Plan 专属 Key。");

  const controller = new AbortController();
  const cancel = () => controller.abort();
  const active = () => {
    if (controller.signal.aborted) throw new Error("百炼目录更新已取消或超过 30 秒，原模型目录保持不变。");
  };
  if (signal?.aborted) cancel();
  else signal?.addEventListener("abort", cancel, { once: true });
  const timer = setTimeout(cancel, 30_000);
  timer.unref?.();
  const models = new Map();
  // ListModels exposes snapshot equivalence, not selectable effort levels.
  // Only inherit the documented V4.1 Flash map for a matching direct snapshot.
  let flashSnapshot;
  const reasoningSnapshots = new Set();
  let total;
  let received = 0;
  try {
    // ponytail: at most 100 pages / 4 MiB each; raise these bounds if the official catalog outgrows them.
    for (let page = 1; page <= 100; page++) {
      active();
      const url = new URL(`https://${workspace}.cn-beijing.maas.aliyuncs.com/api/v1/models`);
      url.search = new URLSearchParams({ page_no: String(page), page_size: "100", language: "zh-CN", service_site: "asia-pacific-china" });
      let response;
      try {
        response = await fetchImpl(url, {
          method: "GET", redirect: "error", signal: controller.signal,
          headers: { Authorization: `Bearer ${key}`, Accept: "application/json" },
        });
      } catch {
        active();
        throw new Error("无法连接百炼官方目录，未更新模型。请检查网络和业务空间 ID。");
      }
      active();
      if (!response.ok) {
        await response.body?.cancel().catch(() => {});
        throw new Error([401, 403].includes(response.status)
          ? "百炼拒绝访问目录，请检查业务空间 ID 和同地域 API Key 的权限。"
          : `百炼目录请求失败（HTTP ${response.status}），未更新模型。`);
      }
      const body = await readJson(response);
      active();
      const output = body?.output;
      if (body?.success !== true || !Array.isArray(output?.models) || !Number.isSafeInteger(output.total) || output.total < 0
          || (output.page_no !== undefined && output.page_no !== page)) {
        throw new Error("百炼目录响应格式异常，未更新模型。");
      }
      if (total !== undefined && total !== output.total) throw new Error("百炼目录在分页期间发生变化，未更新模型。请重新点击更新。");
      total = output.total;
      received += output.models.length;
      if (received > total || (received < total && output.models.length === 0)) throw new Error("百炼目录分页不完整，未更新模型。请重新点击更新。");
      for (const row of output.models) {
        const metadata = row?.inference_metadata;
        if (!Array.isArray(row?.features) || !row.features.includes("function-calling")
            || !Array.isArray(metadata?.request_modality) || !metadata.request_modality.includes("Text")
            || !Array.isArray(metadata?.response_modality) || !metadata.response_modality.includes("Text")) continue;
        const id = row.model;
        if (!label(id) || id.trim() !== id || /\s/.test(id) || models.has(id)) continue;
        const info = row.model_info;
        if (row.inference_provider === "aliyun-bailian") {
          if (id === "deepseek-v4.1-flash" && typeof row.equivalent_snapshot === "string") {
            flashSnapshot = row.equivalent_snapshot;
          } else if (/^deepseek-v4\.1-flash-\d{4}$/.test(id)
              && Array.isArray(row.capabilities) && row.capabilities.includes("Reasoning")) {
            reasoningSnapshots.add(id);
          }
        }
        const caps = [info?.max_output_tokens, info?.reasoning_max_output_tokens].filter(positive);
        models.set(id, {
          id, name: label(row.name) ? row.name.trim() : id,
          ...(positive(info?.context_window) ? { contextWindow: info.context_window } : {}),
          ...(caps.length ? { maxTokens: Math.min(...caps) } : {}),
          inputModalities: metadata.request_modality.includes("Image") ? ["text", "image"] : ["text"],
        });
      }
      if (received === total) {
        if (!models.size) throw new Error("百炼目录中没有可导入的工具调用对话模型，原模型目录保持不变。");
        if (reasoningSnapshots.has(flashSnapshot)) {
          models.get(flashSnapshot).equivalentTo = "deepseek-v4.1-flash";
        }
        return [...models.values()];
      }
    }
    throw new Error("百炼目录超过 100 页，未更新模型。请稍后重试。");
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener("abort", cancel);
  }
}
