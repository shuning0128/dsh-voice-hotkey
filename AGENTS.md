# 开发说明（给接手的人或 AI）

这是一个 DeepSeek Harness（DSH）插件，纯 JS，无构建步骤。改动前先读完这份说明。

## 结构

| 文件 | 作用 |
| --- | --- |
| `index.js` | Host 半。只声明 `name` 与 `Config`（schemastery，`.volatile()` 让配置能实时生效），`apply()` 为空。 |
| `client.js` | 浏览器半。整个文件被包在 `window.__ModuleLoader__.load({ id, factory })` 里，因为没有构建步骤、不能静态 import。 |
| `cordis.patch.yml` | 往 profile 里插入本插件的一行。 |
| `locale/*.json` | 插件列表里的标题、描述，以及详情页文档路径（`meta.detail`）。 |
| `test/harness.mjs` | 单测：用假的 Cordis ctx / DOM / React 跑真实的 `client.js`。 |
| `docs/internal/` | 开发笔记，**不进版本库**（`.gitignore` 里）。 |

## 跑测试

```bash
npm test          # 27 组行为用例，共 325 项断言
npm run check     # node --check 两个入口
```

`test/harness.mjs` 直接读 `client.js` 源码并执行，所以改了 `client.js` 后不需要额外构建。

## 必须守住的约束

1. **不加运行时依赖。** 除了 `@deepseek-ai/schemastery`（Host 端 schema）。`react` 与 `@deepseek-ai/dsh-client-ui-primitives` 由宿主提供，且 primitives 时必须 `try/catch require`（它不一定存在）。
2. **不写 profile。** 插件无权改自己的启用状态；唯一例外是用户点对话框里的「启用」时调用 `pluginManager.setBundleEnabled`，且只针对语音插件。
3. **不硬依赖上游服务。** 探测语音插件一律用 `ctx.get('remote.speech')` 可选读取 + `internal/service` 事件 + 轮询，绝不用 `ctx.inject` 等待（会导致插件启动失败或界面卡住）。
4. **文案面向普通用户。** 不出现 npm 包名、服务名、内部术语；术语统一为「未安装 / 未启用」。
5. **默认不绑定键位。** `PLATFORM_DEFAULT_RAW = ''`，不要改回 `primary+F8`。
6. **参考不等于复制。** 其他插件只提供交互思路、产品目标和必要约束；实现、命名、状态机、边界处理和测试必须按本项目架构独立编写，禁止直接复制、逐行改写或搬运其代码、注释和版权声明。

## 上游 API 的坑（都踩过）

- 客户端服务按命名空间挂载：要 `ctx.get('remote.pluginManager')`，不是 `ctx.get('remote').pluginManager`。
- 远程调用返回 `RemoteResult`：`{ ok: true, value }` 或 `{ ok: false, error }`，必须拆一层。
- `bundle.installed === false` 不代表没装（随包附带但被用户关掉的组合包也会这样）；判断缺失只看 `availability === 'missing'`。
- `conversation.input.activity` 是 single 槽且已被语音麦克风占用，加不进去；提示挂 `conversation.composer.dock`，图标挂 `conversation.input.right`。
- 插件详情页文档在 DSH 启动时读取并缓存，改 README 要重启才生效；`meta.detail` 优先于 `README.md`。
- 开录前必须让焦点在编辑器里：官方按「开始录音」的瞬间以当前焦点定插入点，光标不在框里时转写结果没有落点。所以 `toggle()` 点开始按钮前先调 `ensureComposerFocus()`；焦点已在编辑器内时不要碰它，只在需要聚焦时才把光标折叠到末尾（别覆盖用户选区）。
- 静音自动停止要另开一路麦克风：图是 `getUserMedia → createMediaStreamSource → AnalyserNode`，终点接 `createMediaStreamDestination()`，**绝不能接 `audioCtx.destination`**——Chromium 一旦把麦克风接到扬声器就关掉回声消除，官方录音的音质会塌。任何失败都要静默放弃，不能影响录音本身；开始按钮不可用时不额外开麦，分析麦要在手动停止、切会话/编辑器卸载、插件停用时立即释放。
- 自动发送靠观察 `[data-voice-activity]` 行消失推断识别结束（上游无事件可用）。0.2.1 起默认走会话官方提交接口（排队语义）；`autoSendBusy='enter'` 时读壳设置 `ui-conversation.busyEnter` 自适应合成：`queue`→Ctrl/⌘+Enter（修饰键按平台只设一个，`ctrlKey+metaKey` 同按会被 keymap 当 AltGraph 吞掉），`steer`→普通 Enter；读不到设置时不发送；编辑器不在时退回提交接口。
