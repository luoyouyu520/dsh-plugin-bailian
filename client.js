// Harness browser module: shipped ready to load, without a build step.
window.__ModuleLoader__.load({
  id: 'dsh-plugin-bailian',
  factory(require) {
    const React = require('react');
    const { Button } = require('@deepseek-ai/dsh-client-ui-primitives');
    const h = React.createElement;

    const flash = 'deepseek-v4.1-flash';
    const knownFlash = new Set([flash, flash + '-1017', flash + '-1214']);
    const isSnapshot = id => /^deepseek-v4\.1-flash-\d{4}$/.test(id);

    // Upgrade only missing levels and the exact default shipped for the alias
    // through v1.1.1. Explicit false and custom wire mappings are user choices.
    function flashDefaults(model, equivalent = false) {
      if (!knownFlash.has(model.id) && !(equivalent && isSnapshot(model.id))) return {};
      const levels = model.reasoningEfforts;
      const legacy = model.id === flash && levels && Object.keys(levels).length === 3
        && levels.off === null && levels.high === 'high' && levels.max === 'max';
      const defaults = {};
      // Vision is independent of the user's reasoning map. Harness projects
      // a missing input list to [], while a stale catalog may say text only.
      if (knownFlash.has(model.id) && (model.input == null
          || (Array.isArray(model.input) && model.input.every(type => type === 'text')))) {
        defaults.input = ['text', 'image'];
      }
      if (levels !== undefined && !legacy) return defaults;
      defaults.reasoningEfforts = { off: null, low: 'low', high: 'high', max: 'max' };
      if (knownFlash.has(model.id)) {
        if (model.contextWindow == null) defaults.contextWindow = 1000000;
        if (model.maxTokens == null) defaults.maxTokens = Math.min(model.contextWindow ?? 1000000,
          model.id === flash ? 384000 : 393216);
      }
      return defaults;
    }

    function mergeModels(existing, discovered, verified = new Set()) {
      const models = new Map(existing.map(model => [model.id, { ...model }]));
      for (const model of discovered) {
        const previous = models.get(model.id);
        const defaults = flashDefaults(previous ?? { id: model.id });
        const contextWindow = model.contextWindow ?? previous?.contextWindow ?? defaults.contextWindow ?? 32768;
        const maxTokens = model.maxTokens ?? previous?.maxTokens ?? defaults.maxTokens ?? 4096;
        models.set(model.id, {
          ...previous,
          id: model.id,
          name: model.name,
          contextWindow,
          maxTokens: Math.min(maxTokens, contextWindow),
          input: model.inputModalities ?? previous?.input ?? defaults.input,
        });
      }
      return [...models.values()].map(model => ({
        ...model, ...flashDefaults(model, verified.has(model.id)),
      }));
    }

    function targetOf(directory, settings) {
      if (!settings.writable) throw new Error('当前配置只读，无法更新模型目录。');
      const route = directory.find(row => row.provider === 'dashscope');
      const entry = settings.namespaces.find(row => row.ns === route?.settingsNs);
      if (!entry || !route) throw new Error('百炼模型配置尚未加载，请启用插件后重试。');
      const profile = route.settingsPath.reduce((value, key) => value?.[key], entry.value);
      if (!profile || !Array.isArray(profile.models)) throw new Error('百炼模型配置不完整，请检查模型设置。');
      return { entry, path: [...route.settingsPath, 'models'], profile, route };
    }

    async function loadTarget(ctx) {
      const [directory, settings] = await Promise.all([
        ctx.remote.llm.listConfigurableProviders(),
        ctx.remote.settings.describe(),
      ]);
      if (!directory.ok || !settings.ok) throw new Error('读取模型配置失败，请检查 Harness 连接后重试。');
      return targetOf(directory.value, settings.value);
    }

    async function saveModels(ctx, target, ops) {
      const currentDirectory = await ctx.remote.llm.listConfigurableProviders();
      if (!currentDirectory.ok || JSON.stringify(currentDirectory.value.find(row => row.provider === 'dashscope'))
          !== JSON.stringify(target.route)) {
        throw new Error('百炼模型配置在更新期间发生了变化，请重新点击更新。');
      }
      const saved = await ctx.remote.settings.mutate(target.entry.ns, ops, target.entry.revision);
      if (!saved.ok) {
        throw new Error(saved.error.code === 'settings/conflict'
          ? '模型配置在更新期间发生了变化，请重新点击更新。'
          : '模型配置未能保存，原目录已保留。请检查配置后重试。');
      }
    }

    async function repairFlash(ctx) {
      const target = await loadTarget(ctx);
      const { profile, path } = target;
      const endpoint = profile.baseURL ?? target.route.defaultBaseURL;
      if (!/^https:\/\/(?:dashscope\.aliyuncs\.com|[a-z0-9-]+\.cn-beijing\.maas\.aliyuncs\.com)\/compatible-mode\/v1\/?$/.test(endpoint)
          || (profile.api && profile.api !== 'openai-completions')) {
        throw new Error('仅支持百炼北京按量计费的 OpenAI 兼容接口。');
      }
      const ops = [];
      for (const [index, model] of profile.models.entries()) {
        for (const [key, value] of Object.entries(flashDefaults(model))) {
          ops.push({ op: 'set', path: [...path, String(index), key], value });
        }
      }
      const id = flash + '-1214';
      if (!profile.models.some(model => model.id === id)) {
        ops.push({ op: 'set', path: [...path, String(profile.models.length)],
          value: { id, name: 'DeepSeek V4.1 Flash 1214', ...flashDefaults({ id }) } });
      }
      if (!ops.length) return 'Flash 图片输入和推理等级已配置，已保留自定义设置。';
      await saveModels(ctx, target, ops);
      return '已修复 DeepSeek V4.1 Flash 配置。请重新添加图片后发送。';
    }

    async function updateCatalog(ctx) {
      const target = await loadTarget(ctx);
      const answer = await ctx.remote.llm.discoverModels('bailian-catalog', { provider: 'dashscope' });
      if (!answer.ok) throw new Error(answer.error.message);
      if (!answer.value.length) throw new Error('官方目录没有返回可导入的模型，原目录已保留。');
      const verified = new Set();
      if (answer.value.some(({ id }) => isSnapshot(id) && !knownFlash.has(id))) {
        const result = await ctx.remote.llm.discoverModels('bailian-catalog-flash-snapshots', { provider: 'dashscope' });
        if (!result.ok) throw new Error(result.error.message);
        const ids = new Set(answer.value.map(model => model.id));
        for (const model of result.value) if (ids.has(model.id)) verified.add(model.id);
      }
      const models = mergeModels(target.profile.models, answer.value, verified);
      await saveModels(ctx, target, [{ op: 'set', path: target.path, value: models }]);
      const added = models.length - target.profile.models.length;
      return `已更新 ${answer.value.length} 个模型，新增 ${added} 个；当前共 ${models.length} 个。`;
    }

    function CatalogSettings({ view, form }, ctx) {
      const state = form?.state;
      const [workspaceId, setWorkspaceId] = React.useState(state?.value?.workspaceId ?? '');
      const [busy, setBusy] = React.useState(false);
      const [message, setMessage] = React.useState('');
      React.useEffect(() => { setWorkspaceId(state?.value?.workspaceId ?? ''); }, [state?.value?.workspaceId]);
      if (view === 'summary') return '同步百炼模型目录，或离线修复 Flash 图片输入和推理等级。';
      const writable = state?.status === 'ready' && state.writable && !busy;
      const update = async (event, offline = false) => {
        event.preventDefault();
        if (!writable) return;
        setBusy(true);
        setMessage(offline ? '正在检查图片输入和推理等级…' : '正在获取官方模型目录…');
        try {
          if (offline) {
            setMessage(await repairFlash(ctx));
            return;
          }
          const value = workspaceId.trim().toLowerCase();
          if (!/^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(value)) {
            throw new Error('请填写有效的百炼业务空间 ID。');
          }
          if (value !== state.value?.workspaceId) {
            const accepted = await form.mutate([{ op: 'set', path: ['workspaceId'], value }], state.revision);
            if (!accepted) throw new Error('业务空间 ID 未保存，请重新打开设置后重试。');
          }
          setMessage(await updateCatalog(ctx));
        } catch (error) {
          setMessage(error instanceof Error ? error.message : '更新失败，原模型目录已保留。');
        } finally {
          setBusy(false);
        }
      };
      return h('form', { onSubmit: update, style: { display: 'grid', gap: 14, maxWidth: 720 } },
        h('h3', { style: { margin: 0 } }, '百炼官方模型目录'),
        h('label', { style: { display: 'grid', gap: 6 } },
          h('span', null, '业务空间 ID（北京）'),
          h('input', { type: 'text', value: workspaceId, disabled: !writable,
            placeholder: 'llm-…', autoComplete: 'off', spellCheck: false,
            onChange: event => setWorkspaceId(event.target.value),
            style: { padding: '9px 12px', border: '1px solid var(--dsw-alias-border-l3)', borderRadius: 8, background: 'var(--dsw-alias-bg-layer-1)', color: 'inherit', font: 'inherit' } })),
        h('p', { style: { margin: 0, fontSize: 13 } },
          '在百炼控制台右上角复制业务空间 ID。使用模型设置中已配置的 API Key，无需重复填写。 ',
          h('a', { href: 'https://help.aliyun.com/zh/model-studio/obtain-the-app-id-and-workspace-id', target: '_blank', rel: 'noreferrer' }, '查看获取方法')),
        h('div', { style: { display: 'flex', gap: 8, flexWrap: 'wrap' } },
          h(Button, { type: 'submit', variant: 'primary', disabled: !writable || !workspaceId.trim() }, '更新模型目录'),
          h(Button, { type: 'button', disabled: !writable, onClick: event => update(event, true) }, '修复图片与推理等级')),
        h('small', null, '离线修复适用于 DeepSeek V4.1 Flash 普通版、1017 和 1214，保留自定义档位并添加缺少的 1214。无需填写业务空间 ID。'),
        h('p', { style: { margin: 0, fontSize: 13, opacity: 0.8 } },
          '更新目录会同步图片能力和长度，给已确认的 Flash 快照补齐推理等级，保留自定义档位。仅支持北京按量计费服务。'),
        h('small', { style: { opacity: 0.75 } }, '官方缺少长度信息时沿用旧值；新型号暂用 32K 上下文、4K 输出，可在模型设置中调整。'),
        message ? h('p', { role: 'status', style: { margin: 0, fontSize: 13 } }, message) : null);
    }

    function apply(ctx) {
      ctx.slots.inject('plugins.row.config', () => ctx.slots.register({
        name: 'plugins.row.config', key: 'dsh-plugin-bailian#bailian-catalog',
      }, props => CatalogSettings(props, ctx)));
    }
    return { apply, inject: ['slots', 'remote', 'remote.llm', 'remote.settings'], mergeModels, targetOf, updateCatalog, repairFlash };
  },
});
