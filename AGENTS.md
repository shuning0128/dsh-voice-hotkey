# 开发说明（给接手的人或 AI）

这是一个 DeepSeek Harness（DSH）插件。仓库里是**三个包**：一个 bundle 加两个组件包，
和官方 `dsh-read-aloud-bundle` 同一种结构。纯 JS，无构建步骤。改动前先读完这份说明。

## 结构

| 文件 | 作用 |
| --- | --- |
| `package.json` | **bundle 包**（`@shuning0128/dsh-voice-hotkey`）的清单：`dsh.bundle.patch` 指向 patch，依赖两个组件包；**没有 `dsh.client`**，也没有 Loader 行——它只负责安装与「插件列表/详情页头部」的标题、描述、图标。 |
| `index.js` | bundle 的占位入口（`name` + 空 `apply`）。没有任何 Loader 行引用它，保留只为「有人按包名导入本包」时不炸。 |
| `cordis.patch.yml` | 往 profile 里插入**两行**，两行的 `name` 都是组件包自己的**裸包名**：`voice-hotkey` → `@shuning0128/dsh-voice-hotkey-voice`、`voice-read-aloud` → `@shuning0128/dsh-voice-hotkey-read-aloud`。 |
| `locale/*.json` | bundle 级标题与描述（插件列表、详情页头部用），以及详情页文档路径（`meta.detail`）。 |
| `icon.svg` | bundle 图标（插件列表、详情页头部用）：麦克风与喇叭各占一半，中间以右上→左下的淡色对角线分开。 |
| `packages/voice/` | 语音组件包（`…-voice`）：`index.js` Host 半（完整 `Config`，`.volatile()` 让配置实时生效）、`client.js` 浏览器半（`dsh.client` 指向它）、`locale/*.json` 组件标题/描述、`icon.svg` 麦克风图标。 |
| `packages/read-aloud/` | 朗读组件包（`…-read-aloud`）：`index.js` Host 半（Config 只有 `hotkey`/`defaultHotkey`，字段名与语音组件同名但命名空间分开）、`locale/*.json`、`icon.svg` 喇叭图标。 |
| `shared/hotkeys.js` | 键位写法的**唯一源**：键位表、鼠标别名、Shift 映射、官方码表、`parseHotkey*`/`displayHotkey`/`matches*`。运行时不发布它，只被内联进两份 `client.js`。 |
| `scripts/sync-shared.mjs` | 把 `shared/hotkeys.js` 按注释标记内联进两个 `client.js`；`--check` 只校验不写。标记缺失/重复/内容漂移都非零退出。 |
| `test/harness.mjs` | 单测：用假的 Cordis ctx / DOM / React 同时跑真实的两份浏览器半（`packages/voice/client.js` 与 `packages/read-aloud/client.js`）。 |
| `docs/internal/` | 开发笔记，**不进版本库**（`.gitignore` 里）。 |

## 跑测试

```bash
npm run sync:shared   # 改完 shared/hotkeys.js 后跑：把它内联进两个 client.js
npm test              # 42 组行为用例，共 419 项断言（pretest 会先校验同步状态）
npm run check         # node --check 七个入口（含 shared/hotkeys.js 与 scripts/sync-shared.mjs）
```

`test/harness.mjs` 直接读两份 `client.js` 源码并执行，没有打包步骤；键位那一段是生成物，见下条。

## 组件拆分的约定

- 一个 bundle + 两个**独立包**，三个包同版本一起发：先发 `…-voice`、`…-read-aloud`，最后发 bundle（bundle 的 `dependencies` 指向前两个的精确版本）。
- 朗读组件的配置在 `include:voice-read-aloud` 命名空间，字段名与语音组件同名（`hotkey`/`defaultHotkey`）；客户端按 `READ_ALOUD_ENTRY_IDS` 找命名空间，形状回退判定时**必须排除语音已认领的命名空间**（语音值必有 `autoSend`，朗读值没有）。
- 设置项按行分开：两个组件半各自注册 `plugins.row.config`（key 是 `@shuning0128/dsh-voice-hotkey#<行 id>`），听写设置只出现在语音那一行、朗读键位只出现在朗读那一行；插件主页（`plugins.bundle.config`）**不再注册任何设置卡**，免得同一份设置在两处出现。行标题因此带宿主的「可点开」样式（悬停下划线 + 右侧箭头），这是注册行级配置页的必然结果。
- 两个浏览器半之间只有 `window.__dshVoiceHotkeyBridge` 一条通道（谁在录音、谁在朗读、开始/停止朗读、共用的排版助手 `ui`）。`require` 只解析宿主的冻结模块表，两个半**不能互相 import**，公共代码只能在 `shared/hotkeys.js` 里写一份、由脚本内联进两处。
- **键位写法只改 `shared/hotkeys.js`。** 两个 `client.js` 里 `// >>> shared:hotkeys` 到 `// <<< shared:hotkeys` 之间是生成物：改那里会被下一次同步覆盖，`npm test` 也会因为逐字比对失败而红。改完源跑 `npm run sync:shared`；`prepack`/`prepublishOnly` 会再拦一次（组件包各自的 `prepack` 也指向同一个脚本）。
- 检测层仍是共享的：一个 client 文件、一份 `internal/service` 监听（挂上和撤下都发事件），`DEPENDENCY_PROBES` 两行（voice/readAloud）；无定时轮询，补测靠窗口聚焦/页面可见。键位监听也是共享的：`createHotkeyDispatcher()` 一份 window 监听，语音与朗读各注册 consumer，组件只留动作语义。
- 设置页空着先看自检：座位服务（`slots`）与 `configForms` 的注入都是异步就绪的，`selfCheck` 给 4 秒窗口（`SELF_CHECK_MS`），到时仍没有结论的记成失败并在页顶说一句人话；新增座位或表单依赖时一并接入自检，别再让界面「静默空着」。
- 展示文案与图标：插件列表与详情页头部读 bundle 包的 `locale/*.json` + `icon.svg`；每个组件行读**它自己那个包**的 `locale/*.json` + `icon.svg`（宿主对裸包名行会读 `package.json`，对子路径行只认子路径资源）。所以三处图标可以各不相同，也不需要「空壳行」。
- **浏览器半只挂在 name 恰为裸包名的 Loader 行上。** `dsh-client-modules` 的 `exactPackageSpecifier()` 只认裸包名（`@scope/name` 两段），子路径行永远不带浏览器半。0.2.5 早期把语音组件挪到 `…/voice` 子路径、删掉包根行，`client.js` 整个没组合，配置卡、角标、输入区提示全部消失，而 Host 半照常运行——症状极易误诊。后来的做法是「一个包 + 一行空壳承载行」；0.3.0 起改成拆包：`client.js` 住在 `…-voice` 包里，那个包的裸包名行同时承载浏览器半与语音设置项，于是没有多余行。**不要再把 client.js 挪到子路径行，也不要给组件行改成子路径 name。**
- 调 profile 时注意：profile `cordis.patch.yml` 的行级条目若写了 `name` 就是断言，名字对不上那条 patch 会被静默跳过（配置看着还在、其实没应用）。改包名时必须同步改那里。
- 本地 `link:` 安装时，profile 只软链了 bundle，npm 不会替 link 目标安装依赖，所以 `…-voice` 与 `…-read-aloud` 也必须各有一条 `link:` 依赖（或从 npm 正常安装，由 npm 自动装齐）。
- **bundle patch 里的行是从 bundle 的真实目录解析的**，不是从 profile：行名是不带路径的裸包名时，`import` 的 base 是 bundle 包解析 symlink 之后的真实路径（`D:\Wizard\…\dsh-voice-hotkey\`）。所以本地用 `link:` 开发时，仓库自己的 `node_modules/@shuning0128/` 里也要有 `…-voice`、`…-read-aloud` 两个链接，否则 DSH 启动会报 `2 entries did not activate … ModuleNotFoundError: Cannot find package '@shuning0128/dsh-voice-hotkey-voice'`。从 npm 正常安装时不用管：npm 会把两个组件包装在 profile 的 `node_modules` 下，正好是 bundle 真实目录的上级。

## 必须守住的约束

1. **不加运行时依赖。** 除了 `@deepseek-ai/schemastery`（Host 端 schema）。`react` 与 `@deepseek-ai/dsh-client-ui-primitives` 由宿主提供，且 primitives 时必须 `try/catch require`（它不一定存在）。
2. **不写 profile。** 插件无权改自己的启用状态；唯一例外是用户点对话框里的「启用」时调用 `pluginManager.setBundleEnabled`，且只针对语音插件。
3. **不硬依赖上游服务。** 探测上游服务（语音 `remote.speech`、朗读 `remote.readAloud`，以及以后任何一条）一律走共享检测层：在 `DEPENDENCY_PROBES` 探测表加一行接入，判定统一是 `ctx.get` 可选读取 + `internal/service` 事件（挂上和撤下都发）+ 窗口聚焦/页面可见补测（无定时轮询），绝不用 `ctx.inject` 等待（会导致插件启动失败或界面卡住）。
4. **文案面向普通用户。** 不出现 npm 包名、服务名、内部术语；术语统一为「未安装 / 未启用」。
5. **默认不绑定键位。** `PLATFORM_DEFAULT_RAW = ''`，不要改回 `primary+F8`。
6. **参考不等于复制。** 其他插件只提供交互思路、产品目标和必要约束；实现、命名、状态机、边界处理和测试必须按本项目架构独立编写，禁止直接复制、逐行改写或搬运其代码、注释和版权声明。

## 上游 API 的坑（都踩过）

- 客户端服务按命名空间挂载：要 `ctx.get('remote.pluginManager')`，不是 `ctx.get('remote').pluginManager`。
- 远程调用返回 `RemoteResult`：`{ ok: true, value }` 或 `{ ok: false, error }`，必须拆一层。
- 宿主的插件 manifest **没有**兼容性声明字段：`DshManifest` 只有 `manifestVersion`/`bundle`/`profile`/`client`；能不能装只看 `engines.dsh`（它存在时官方完全忽略 peerDependencies），豁免写在 profile 的 `compatibility.json`。别写 `dsh.compatibility`，它不存在也不会生效。
- `bundle.installed === false` 不代表没装（随包附带但被用户关掉的组合包也会这样）；判断缺失只看 `availability === 'missing'`。
- `conversation.input.activity` 是 single 槽且已被语音麦克风占用，加不进去；提示挂 `conversation.composer.dock`（两个半各注册自己的一条），图标挂 `conversation.input.right`；朗读目标登记挂 `conversation.chat.assistant-actions`（官方朗读按钮也在这个槽，我们用独立 id `voice-hotkey-read-aloud-target`、order 30 注册一个渲染 null 的探针组件，只登记 `{sessionId, messageId}`）。
- 朗读通路依赖的 `remote.readAloud` 只在 DSH **0.2.3-alpha.3** 及以上的安装里核实过存在（当前安装 asar 实证 + Runtime.getVersion）；更低版本未验证。没有朗读组件时检测层判不可用、朗读键不拦键只提示，属预期降级——不要为朗读抬高整包 `engines.dsh`，语音功能在旧版仍然可用。
- 插件详情页文档在 DSH 启动时读取并缓存，改 README 要重启才生效；`meta.detail` 优先于 `README.md`。
- 开录前必须让焦点在编辑器里：官方按「开始录音」的瞬间以当前焦点定插入点，光标不在框里时转写结果没有落点。所以 `toggle()` 点开始按钮前先调 `ensureComposerFocus()`；焦点已在编辑器内时不要碰它，只在需要聚焦时才把光标折叠到末尾（别覆盖用户选区）。
- 静音自动停止要另开一路麦克风：图是 `getUserMedia → createMediaStreamSource → AnalyserNode`，终点接 `createMediaStreamDestination()`，**绝不能接 `audioCtx.destination`**——Chromium 一旦把麦克风接到扬声器就关掉回声消除，官方录音的音质会塌。任何失败都要静默放弃，不能影响录音本身；开始按钮不可用时不额外开麦，分析麦要在手动停止、切会话/编辑器卸载、插件停用时立即释放。
- 自动发送靠观察 `[data-voice-activity]` 行消失推断识别结束（上游无事件可用）。0.2.1 起默认走会话官方提交接口（排队语义）；`autoSendBusy='enter'` 时读壳设置 `ui-conversation.busyEnter` 自适应合成：`queue`→Ctrl/⌘+Enter（修饰键按平台只设一个，`ctrlKey+metaKey` 同按会被 keymap 当 AltGraph 吞掉），`steer`→普通 Enter；读不到设置时不发送；编辑器不在时退回提交接口。
