import Schema from '@deepseek-ai/schemastery';
import { fetchCatalog } from './catalog.mjs';

export const name = 'bailian-catalog';
export const inject = ['llm', 'credentials', 'settings'];
export const Config = Schema.object({
  workspaceId: Schema.string().default('').description('百炼北京地域的业务空间 ID，可在百炼控制台右上角复制。').volatile(),
});

export function apply(ctx, config) {
  const ns = ctx.fiber.entry?.options.id ?? name;
  // Harness 0.3 projects discovery results onto five fields. Expose the verified
  // subset through a second read-only discovery without a second HTTP request.
  let verified;
  let generation = 0;
  const workspace = () => config.workspaceId.get().trim().toLowerCase();
  ctx.llm.registerModelDiscovery(ns, async (request, signal) => {
    if (request.provider !== 'dashscope') throw new Error('此目录仅用于百炼模型。');
    const workspaceId = workspace();
    const current = ++generation;
    verified = undefined;
    const route = ctx.llm.listConfigurableProviders().find(row => row.provider === 'dashscope');
    const entry = ctx.settings.describe({ redactSecrets: true }).find(row => row.ns === route?.settingsNs);
    const profile = entry && route.settingsPath.reduce((value, key) => value?.[key], entry.value);
    let url;
    try { url = new URL(profile?.baseURL ?? route?.defaultBaseURL ?? ''); } catch { /* rejected below */ }
    if (!url || url.protocol !== 'https:' || url.username || url.password || url.port || url.search || url.hash
        || url.pathname.replace(/\/+$/, '') !== '/compatible-mode/v1'
        || !['dashscope.aliyuncs.com', `${workspaceId}.cn-beijing.maas.aliyuncs.com`].includes(url.hostname)) {
      throw new Error('请在模型设置中使用北京按量计费的百炼 API 地址；业务空间地址须与此处的 ID 一致。');
    }
    const ref = profile?.apiKeyEnv;
    if (typeof ref !== 'string' || !ref) throw new Error('请先在百炼模型设置中配置 API Key。');
    let key;
    try { key = (await ctx.credentials.resolve(ref))?.value; }
    catch { throw new Error('无法读取百炼 API Key，请检查模型设置中的凭据。'); }
    const models = await fetchCatalog({ workspaceId, apiKey: key, signal });
    if (current !== generation || workspaceId !== workspace()) {
      throw new Error('百炼目录已变化，请重新点击更新。');
    }
    verified = {
      workspaceId,
      snapshots: models.filter(model => model.equivalentTo === 'deepseek-v4.1-flash').map(({ id }) => ({ id })),
    };
    return models;
  });
  ctx.llm.registerModelDiscovery(`${ns}-flash-snapshots`, async request => {
    if (request.provider !== 'dashscope' || verified?.workspaceId !== workspace()) {
      throw new Error('百炼目录已变化，请重新点击更新。');
    }
    return verified.snapshots;
  });
}
