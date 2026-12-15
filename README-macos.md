# 阿里云百炼模型插件 · DeepSeek Harness（Mac 版）

插件 **v1.1.3**，需要 **Harness 0.3.0-rc.2 或兼容的 0.3 版本**。Windows 和 Mac 共享 **21 个内置模型配置**，支持在插件设置中一键同步官方模型目录。零新增 npm 运行依赖。

## 安装与升级

1. 先安装、启动过一次 DeepSeek Harness，再用 **Cmd+Q 完全退出**应用。
2. 把 [v1.1.3 安装包](https://github.com/luoyouyu520/dsh-plugin-bailian/releases/download/v1.1.3/dsh-plugin-bailian-v1.1.3.zip) **完整解压到新文件夹**，进入 `dsh-plugin-bailian` 文件夹。
3. 双击 **`install.command`**，粘贴你自己的阿里云百炼 API Key。终端输入不回显；已有凭据时直接回车即可保留。
4. 重新打开 Harness。旧版用户如已保存模型列表，进入 **插件 → dsh-plugin-bailian → 配置 → 修复图片与推理等级**，无需联网或输入业务空间 ID。
5. 在「阿里云百炼 (DashScope)」下选择 DeepSeek V4.1 Flash、1017 或 1214，再选 Off、Low、High 或 Max。未设默认档位时，Harness 0.3.0-rc.2 会选择 Off。

也可以在终端进入解压目录后运行：

```bash
/bin/bash ./install.sh
```

升级运行同一个脚本。安装器会备份原插件文件、profile 配置，以及本次需要修改的已有凭据；安装失败会自动回滚。无需管理员权限。安装器兼容 macOS 自带 **Bash 3.2**，需要 **Node 18+**：先尝试 `DSH_NODE` 指定路径，再尝试系统 Node，最后定位 `/Applications`、`~/Applications` 和 Spotlight 中 Harness 自带的运行时。

找不到 Node 时可手动指定：

```bash
DSH_NODE="/Applications/DeepSeek Harness.app/Contents/Resources/runtime/primary-runtime/dependencies/node/bin/node" ./install.sh
```

本插件默认模型为 `dashscope / deepseek-v4.1-flash`。profile 自己的 `cordis.patch.yml` 优先级更高，已有默认模型覆盖配置会继续生效；安装器保留该文件。

本包端点为 `https://dashscope.aliyuncs.com/compatible-mode/v1`，对应中国内地（北京）。请使用该地域可用的百炼 Key；其他地域需使用对应的端点。模型权限、配额和费用由百炼账号决定。

## v1.1.3 更新

修复 DeepSeek V4.1 Flash 普通版、1017 和 1214 已有推理档位时遗漏图片输入的问题。原「补齐推理等级」按钮更名为「修复图片与推理等级」，保留自定义档位。修复后请重新添加图片发送。

## v1.1.2 更新

支持在旧版配置中补齐 Flash 推理等级，并在同步时识别百炼确认的等效快照。详见[推理等级和更新规则](README.md#deepseek-v41-flash-推理等级)。

## v1.1.1 修复

- 安装包保留两份 Mac 脚本的执行权限和 LF 换行。`install.command` 使用系统 Bash 调用 `install.sh`，后者即使丢失执行权限也可以运行。
- 支持升级及卸载通过相对链接加载的同一 profile 内的插件。仅接受经过路径、依赖和插件名称校验的链接。

## 插件功能

- 在 **插件 → dsh-plugin-bailian → 配置** 中填写北京业务空间 ID，点击 **更新模型目录**。同步名称、图片能力和长度，复用已配置的 Key；[完整操作与边界](README.md#一键更新官方模型目录)。
- 共享 v1.0.4 模型目录：新增 Qwen4 Max、Qwen3.8 Flash、DeepSeek 1017、GLM Prime、Kimi K3.1 Pro、MiniMax M3.1 Flash，保留旧模型 ID。
- 密钥通过标准输入传给辅助进程，避免出现在辅助进程的命令行参数中；凭据先校验再原子替换。
- 安装前检查源码包和 profile，预览零写入，升级备份旧插件，安装失败恢复配置、凭据和插件。
- 安装目录包含完整安装脚本，支持从该目录再次升级或卸载；重复安装不会重复注册 bundle。
- 使用 profile 安装锁防止同时运行两个安装器；凭据权限设为 `600`，备份目录权限为 `700`。

## 模型目录

模型 ID、长度、推理档位和图片输入能力统一见 [共享模型目录](README.md#模型目录)，避免两份表格不同步。MiniMax M3.1 Flash 需账号在百炼控制台开通；逐模型兼容性范围见 [Windows 验证记录](TEST-REPORT.txt)。

`input: [text, image]` 声明 Harness 可以发送图片，实际可用性还需模型和账号支持。安装器验证结果见 [Mac 测试报告](TEST-REPORT-macos.txt)。

## API Key

在[百炼控制台](https://bailian.console.aliyun.com/)创建自己的 Key。安装器按以下顺序读取：

1. `DASHSCOPE_API_KEY` 环境变量。
2. 安装脚本同目录中可选的 `dashscope.key` 文件。
3. 终端交互输入（隐藏显示）；留空保留已有凭据。

`--non-interactive` 关闭交互提示；若环境变量和 Key 文件也为空，则只升级插件、保留现有凭据。卸载和预览均不读取或更新 Key。

新 Key 默认请求一次模型列表接口做认证校验，不验证逐个模型的权限或能力。网络不可达会提示并允许保存；401/403 会在写入前中止。`--skip-verify` 可跳过联网认证。

安装器只更新 `DSH_HOME/.credentials.yaml` 中的 `refs.DASHSCOPE_API_KEY`，默认 `DSH_HOME` 为 `~/.dsh`。有可用的 `yaml` 模块时进行结构化编辑；否则仅支持常见的简单 `refs` 映射，遇到复杂或重复结构会保留原文件并中止。

发行 ZIP 不包含真实 Key。本地已有的 `dashscope.key` 仍可继续使用；它不会复制到安装后的插件目录。**不要分享** `dashscope.key`、`.credentials.yaml` 或 `.bailian-backup-*`：备份可能还包含其他服务的凭据。

## 常用命令

```bash
./install.sh                         # 安装或升级
./install.sh --dry-run               # 预览安装，不写文件、不联网
./install.sh --uninstall --dry-run   # 预览卸载
./install.sh --uninstall             # 卸载插件，保留凭据
./install.sh --non-interactive       # 无交互安装或升级
./install.sh --skip-verify           # 跳过新 Key 的在线认证
DSH_PROFILE=web ./install.sh          # 指定其他 profile（默认 desktop）
DSH_HOME=/path/to/.dsh ./install.sh   # 指定 DSH 数据目录
```

每次安装后都需 **Cmd+Q 完全退出 Harness 再重新打开**。

## 备份与回滚

每次实际安装或卸载生成 `<profile>/.bailian-backup-<时间戳>-<随机后缀>`，包含：

- `package.json.bak`、`cordis.patch.yml.bak`；
- 本次更换 Key 且原来有凭据时的 `credentials.yaml.bak`；
- 原来装过本插件时的 `plugin/` 完整旧目录。

安装失败时会自动回滚。如需手动回滚，先完全退出 Harness，将 `package.json.bak` 恢复为 profile 的 `package.json`。再按安装时显示的目录恢复备份中的 `plugin/`。首次安装没有旧插件时，移除本次新增的插件目录即可。

- 普通安装使用 `node_modules/dsh-plugin-bailian/`。
- 如果 Harness 通过 `node_modules/dsh-plugin-bailian` 链接到 `../plugins/dsh-plugin-bailian`，升级会保留链接并更新 `plugins/dsh-plugin-bailian/`。安装器会核对依赖、相对路径和插件名称。手动恢复时将旧插件放回 `plugins/` 下的原目录。如果卸载时已删除链接，在 profile 目录执行 `ln -s ../plugins/dsh-plugin-bailian node_modules/dsh-plugin-bailian` 恢复链接。

仅在需要撤回 Key 修改时恢复凭据备份，并重新执行 `chmod 600 ~/.dsh/.credentials.yaml`；恢复前保留当前凭据副本，避免覆盖之后新增的其他服务凭据。

## 测试与兼容性

源码包包含 Node 内置测试，不需要安装 npm 依赖：

```bash
npm test
```

没有系统 Node/npm 时，可直接使用 Harness 自带 Node：

```bash
"/Applications/DeepSeek Harness.app/Contents/Resources/runtime/primary-runtime/dependencies/node/bin/node" --test tests/*.test.mjs
```

测试使用 `/bin/bash`、临时 `DSH_HOME` 和假 Key，检查安装、升级、安装目录重跑、卸载、预览、回滚、并发保护、凭据和模型配置。测试不会操作实际 profile 或发起收费模型推理。实测环境与结果见 [Mac 测试报告](TEST-REPORT-macos.txt)；Harness 后续升级可能改变配置格式。

## 故障排查

- **提示没有正确的访问权限**。在完整解压的目录中运行 `chmod u+x install.command install.sh`，再用 `./install.command --dry-run` 预览。若看到 `/bin/bash^M` 或 `$'\r'`，说明脚本用了 Windows 换行。请换用保留 LF 换行的 Mac 包。
- **模型没出现**：Cmd+Q 后重开；确认所用 profile 的 `dsh.profile.bundles` 包含 `dsh-plugin-bailian`，插件位于该 profile 的 `node_modules/dsh-plugin-bailian`。
- **MISSING_CREDENTIAL**：重跑安装器输入 Key；避免把凭据文件内容截图发给他人。
- **凭据结构不受支持**：保留原文件，使用 Harness 的凭据管理配置 Key，或在宿主可用的 `yaml` 模块下重跑；已有 Key 时可用 `--non-interactive` 仅升级插件。
- **Another installer**：等待另一个安装器退出。若上次被强制终止，先核对 `<profile>/.bailian-install.lock/pid` 中的进程已退出，再移除这个锁目录并重试。
- **图片被拒绝**。先确认当前会话选择了支持图片的模型。Flash 用户可点击「修复图片与推理等级」，然后重新添加图片发送。
- **401/403 / product is not activated**：核对 Key 所属地域、权限、配额和模型开通状态。

## 分享方式

从 Git 仓库制作 ZIP 时，确认 `git ls-files -s install.command install.sh` 中两个脚本的模式都是 `100755`。提交改动后执行以下命令，保留脚本执行权限和 LF 换行。打包后在 Mac 上解压，运行 `./install.command --dry-run` 检查入口。

```bash
git archive --format=zip --prefix=dsh-plugin-bailian/ -o dsh-plugin-bailian-v1.1.3.zip HEAD -- . ':!.gitignore' ':!.gitattributes'
```

转发不含 Key 的 Mac 发行 ZIP，让接收者完整解压、双击 `install.command` 并输入自己的 Key。不要直接压缩已安装的 profile 或含私人 Key 的工作目录。若仓库设为私有，GitHub 链接需要相应访问权限；单独转发 ZIP 不要求接收者有 GitHub 账号。

许可证：[MIT](LICENSE)。更新记录见 [CHANGELOG.md](CHANGELOG.md)。
