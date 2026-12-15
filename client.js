// Harness browser module: shipped ready to load, without a build step.
window.__ModuleLoader__.load({
  id: 'dsh-plugin-bailian',
  factory(require) {
    const React = require('react');
    const { Button } = require('@deepseek-ai/dsh-client-ui-primitives');
    const h = React.createElement;

    function mergeModels(existing, discovered) {
      const models = new Map(existing.map(model => [model.id, { ...model }]));
      for (const model of discovered) {
        const previous = models.get(model.id);
        // ponytail: unknown capacities use 32K/4K; correct them in Models settings when documented.
        const contextWindow = model.contextWindow ?? previous?.contextWindow ?? 32768;
        const maxTokens = model.maxTokens ?? previous?.maxTokens ?? Math.min(4096, contextWindow);
        models.set(model.id, {
          ...previous,
          id: model.id,
          name: model.name,
          contextWindow,
          maxTokens: Math.min(maxTokens, contextWindow),
          input: model.inputModalities,
        });
      }
      return [...models.values()];
    }

    function targetOf(directory, settings) {
      if (!settings.writable) throw new Error('当前配置只读，无法更新模型目录。');
      const route = directory.find(row => row.provider === 'dashscope');
      const entry = settings.namespaces.find(row => row.ns === route?.settingsNs);
      if (!entry || !route) throw new Error('百炼模型配置尚未加载，请启用插件后重试。');
      const profile = route.settingsPath.reduce((value, key) => value?.[key], entry.value);
      if (!profile || !Array.isArray(profile.models)) throw new Error('百炼模型配置不完整，请检查模型设置。');
      return { entry, path: [...route.settingsPath, 'models'], profile };
    }

    async function updateCatalog(ctx) {
      const [directory, settings] = await Promise.all([
        ctx.remote.llm.listConfigurableProviders(),
        ctx.remote.settings.describe(),
      ]);
      if (!directory.ok || !settings.ok) throw new Error('读取模型配置失败，请检查 Harness 连接后重试。');
      const target = targetOf(directory.value, settings.value);
      const answer = await ctx.remote.llm.discoverModels('bailian-catalog', { provider: 'dashscope' });
      if (!answer.ok) throw new Error(answer.error.message);
      if (!answer.value.length) throw new Error('官方目录没有返回可导入的模型，原目录已保留。');
      const currentDirectory = await ctx.remote.llm.listConfigurableProviders();
      if (!currentDirectory.ok || JSON.stringify(currentDirectory.value.find(row => row.provider === 'dashscope'))
          !== JSON.stringify(directory.value.find(row => row.provider === 'dashscope'))) {
        throw new Error('百炼模型配置在更新期间发生了变化，请重新点击更新。');
      }
      const models = mergeModels(target.profile.models, answer.value);
      const saved = await ctx.remote.settings.mutate(target.entry.ns,
        [{ op: 'set', path: target.path, value: models }], target.entry.revision);
      if (!saved.ok) {
        throw new Error(saved.error.code === 'settings/conflict'
          ? '模型配置在更新期间发生了变化，请重新点击更新。'
          : '模型配置未能保存，原目录已保留。请检查配置后重试。');
      }
      const added = models.length - target.profile.models.length;
      return `已更新 ${answer.value.length} 个模型，新增 ${added} 个；当前共 ${models.length} 个。`;
    }

    function CatalogSettings({ view, form }, ctx) {
      const state = form?.state;
      const [workspaceId, setWorkspaceId] = React.useState(state?.value?.workspaceId ?? '');
      const [busy, setBusy] = React.useState(false);
      const [message, setMessage] = React.useState('');
      React.useEffect(() => { setWorkspaceId(state?.value?.workspaceId ?? ''); }, [state?.value?.workspaceId]);
      if (view === 'summary') return '从百炼官方目录一键更新模型及图片、长度信息。';
      const writable = state?.status === 'ready' && state.writable && !busy;
      const update = async event => {
        event.preventDefault();
        if (!writable) return;
        setBusy(true);
        setMessage('正在获取官方模型目录…');
        try {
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
        h('div', null, h(Button, { type: 'submit', variant: 'primary', disabled: !writable || !workspaceId.trim() }, busy ? '更新中…' : '更新模型目录')),
        h('p', { style: { margin: 0, fontSize: 13, opacity: 0.8 } },
          '导入支持工具调用的对话模型，更新图片能力和长度。保留已有模型与思考档位；新模型使用上游默认思考。目录可见不代表账号已开通推理权限。仅支持北京按量计费服务。'),
        h('small', { style: { opacity: 0.75 } }, '官方缺少长度信息时沿用旧值；新型号暂用 32K 上下文、4K 输出，可在模型设置中调整。'),
        message ? h('p', { role: 'status', style: { margin: 0, fontSize: 13 } }, message) : null);
    }

    function apply(ctx) {
      ctx.slots.inject('plugins.row.config', () => ctx.slots.register({
        name: 'plugins.row.config', key: 'dsh-plugin-bailian#bailian-catalog',
      }, props => CatalogSettings(props, ctx)));
    }
    return { apply, inject: ['slots', 'remote', 'remote.llm', 'remote.settings'], mergeModels, targetOf, updateCatalog };
  },
});
