# 更新记录

## 1.1.2 — 2026-12-15

- 新增 DeepSeek V4.1 Flash 1214 的内置配置，普通版补齐 Low。普通版、1017 和 1214 均可选 Off、Low、High 和 Max。
- 新增「补齐推理等级」按钮，可在本地修复旧版模型列表，无需业务空间 ID。保留用户自定义映射、显式禁用设置和默认模型。
- 「更新模型目录」自动补齐已知档位并识别百炼直供的等效 Flash 快照。仅有相似名称或思考长度的模型不自动继承。

## 1.1.1 — 2026-12-15

- 修复 macOS 解压后双击 `install.command` 提示没有正确访问权限的问题。发行包保留 Mac 脚本的执行位和 LF 换行，入口通过系统 Bash 调用安装脚本。
- Mac 安装器可升级或卸载位于同一 profile 的 `plugins/dsh-plugin-bailian` 目录、由 `node_modules` 相对链接加载的插件。升级保留原有依赖和链接，拒绝路径、包名或依赖不匹配的链接。
- 增加入口启动、链接升级与卸载、不受信任的链接和注册失败回滚测试。

## 1.1.0 — 2026-12-15

- 增加插件设置和「更新模型目录」按钮；首次填写北京业务空间 ID，后续一键同步官方目录。
- 复用 Harness 凭据、模型发现和设置写入接口；分页获取支持工具调用的文本模型，包含第三方直供。
- 同步名称、长度和图片能力，保留旧模型、自定义配置及思考档位；新型号使用上游默认思考。
- 请求失败、空结果、分页中断或并发配置冲突时保留原目录；不修改默认模型和其他提供商。
- Windows / Mac 安装器携带完整设置模块，要求 Harness 0.3.0-rc.2 或兼容的 0.3 版本。

## 1.0.4 — 2026-12-01

- 按当前百炼北京端点 `/models` 清单和官方文档新增 6 个模型：Qwen4 Max、Qwen3.8 Flash、DeepSeek V4.1 Flash 1017、GLM-5.3 Prime、Kimi K3.1 Pro、MiniMax M3.1 Flash。
- 保留原有 14 个模型 ID，合计 20 个模型、12 个图片输入声明；Qwen3.7 Plus 输出配置更新为 131,072。
- 改为按 id 合并已有 llm-pi-ai / agent-default-model 条目，避免 insert 重复挂载；默认模型仍为 DeepSeek V4.1 Flash。
- 新模型采用已核对的模态和长度；MiniMax M3.1 Flash 暂保留 65,536 的保守输出配置，GLM-5.3 Prime 和 MiniMax M3.1 Flash 不提供关闭思考开关。

## 1.0.3 Mac — 2026-10-29

- 同步 [Windows v1.0.3（`11b9d9b`）](https://github.com/luoyouyu520/dsh-plugin-bailian/commit/11b9d9be15b0967d9aaf54bf217da93c1b1ae7a6) 的 14 个模型配置：7 个声明支持图片输入，Flash 使用 `deepseek-v4-flash-0731`，修正 Kimi/MiniMax 长度参数，GLM-5.3 使用上游默认思考。
- 更新 `install.sh`，兼容 macOS 自带 Bash 3.2；添加可双击的 `install.command`，自动发现 Harness 自带 Node 18+，支持 `DSH_NODE` 手动指定。
- 支持环境变量、可选本地 Key 文件及隐藏交互输入；发行包不包含真实 Key。
- 同步独立 bundle 注册和凭据辅助脚本，密钥通过 stdin 传递，凭据校验后原子写入。
- 安装前检查包与 profile；预览零写入、不联网；升级备份旧插件；失败恢复配置、凭据和插件；支持从安装目录重跑或卸载。
- 增加 profile 安装锁，凭据权限为 `600`、备份目录权限为 `700`；保留已有用户 patch 和其他插件配置。
- 添加隔离 Mac 安装器测试；环境和结果单独记录在 `TEST-REPORT.txt`。

## 1.0.3 Windows — 2026-10-28（上游）

- 合入 1.0.2 模型目录，补齐 MiniMax M3 图片输入（共 7 个），修正 Kimi 长度参数和 GLM-5.3 思考设置。
- 修复 Windows PowerShell 5.1 注册引号问题；安装前验证 profile，密钥经 stdin 传递，凭据安全编辑和原子替换。
- 修复卸载预览；备份旧插件；失败自动回滚；支持安装目录重跑及自定义 Windows 安装位置的 Node。

## 1.0.2 — 上游上传包，2026-10-28

- 添加模型 `input` 模态声明，其中 6 个声明支持图片输入。

## 1.0.1 — 上游上传包中的历史更新

- 使用 `deepseek-v4-flash-0731` 模型 ID。
- 独立 `bundle-register.mjs` 避免 PowerShell 5.1 原生命令引号问题。
- 安装时由接收者填写自己的 API Key。

## 1.0.0

- 原仓库初版。
