# 开发说明（给接手的人或 AI）

这是一个 DeepSeek Harness（DSH）插件。仓库里是**一个包**：`cordis.patch.yml` 插一行，
同一个包里既有 Host 半（`index.js`）也有浏览器半（`client.js`）。纯 JS，无构建步骤。
改动前先读完这份说明。

## 结构

| 文件 | 作用 |
| --- | --- |
| `package.json` | 本包清单：`dsh.bundle.patch` 指向 patch，`dsh.client` 指向浏览器半（`./client`），依赖只有 `@deepseek-ai/schemastery`。 |
| `index.js` | Host 半：`name` + 完整 `Config`（听写 9 字段 + `readAloudHotkey`/`defaultReadAloudHotkey`/`readAloudDockOpenMode`/`readAloudDockHotkey`/`defaultReadAloudDockHotkey`/`readAloudPrevHotkey`/`defaultReadAloudPrevHotkey`/`readAloudNextHotkey`/`defaultReadAloudNextHotkey`/`readAloudPanelOpacity`，`.volatile()` 让配置实时生效）+ 空 `apply`。 |
| `client.js` | 浏览器半：键位监听、录音状态机、自动发送、朗读引擎与播放队列、播放列表与悬浮球、设置页（`settings.section`）、状态清单与启用引导弹窗。 |
| `cordis.patch.yml` | 往 profile 里插入**一行**，`name` 是本包的**裸包名** `@shuning0128/dsh-voice-hotkey`。 |
| `locale/*.json` | 包级标题与描述（插件列表、详情页头部用），以及详情页文档路径（`meta.detail`）。 |
| `icon.svg` | 插件列表、详情页头部、组件行共用的图标：麦克风与喇叭各占一半，中间以右上→左下的淡色对角线分开。 |
| `shared/hotkeys.js` | 键位写法的**唯一源**：键位表、鼠标别名、Shift 映射、官方码表、`parseHotkey*`/`displayHotkey`/`matches*`。运行时不发布它，只被内联进 `client.js`。 |
| `scripts/sync-shared.mjs` | 把 `shared/hotkeys.js` 按注释标记内联进 `client.js`；`--check` 只校验不写。标记缺失/重复/内容漂移都非零退出。 |
| `test/harness.mjs` | 单测：用假的 Cordis ctx / DOM / React 跑真实的 `client.js`（外加 `index.js` 的清单断言）。 |
| `docs/internal/` | 开发笔记，**不进版本库**（`.gitignore` 里）。 |

## 跑测试

```bash
npm run sync:shared   # 改完 shared/hotkeys.js 后跑：把它内联进 client.js
npm test              # 54 组行为用例，共 530 项断言（pretest 会先校验同步状态）
npm run check         # node --check 四个入口（index.js、client.js、shared/hotkeys.js、scripts/sync-shared.mjs）
```

`test/harness.mjs` 直接读 `client.js` 源码并执行，没有打包步骤；键位那一段是生成物，见下条。

## 单包结构下的约定

- 一个包、一行、一份配置：听写与朗读的键位在同一个 `Config` 里（`hotkey` / `readAloudHotkey`），朗读不是独立组件，它依赖官方「语音朗读」组件。两半各有一个软开关（`voiceEnabled` / `readAloudEnabled`），关掉一半不卸载组件、不拦键，但整体停用仍由停用本插件完成。曾经拆成三个包（0.3.0 早期），因为要保住「一个包、一个设置页、一份配置」而合回，备份留在 `dsh-voice-hotkey-backup-0.3.0-packages` 与提交 `1eabd9a`。
- **设置只有一处入口**：注册 `settings.section`（`id: 'voice-hotkey'`、`label` 为返回「语音输入与朗读」的 thunk、有需要处理的项时末尾跟 ⚠、`order: 120`），一页两张卡（「语音输入设置」「语音朗读设置」）。**不要**再注册 `plugins.bundle.config` / `plugins.row.config`——那会让详情页多出一张卡，或让组件行标题变成带下划线与箭头的入口。
- **只有一个弹窗**：`SetupDialog`，仅在「组件已启用、听写键位为空」时出现，标题「请先完成必要设置」，正文给「设置」下划线入口，按钮「是 / 稍后」。它不写任何配置；「稍后」本次会话不再打扰（`setupDismissed`）。别再加第二个引导类弹窗。
- **状态集中在两处、共用一份判定**：设置页顶部的状态清单（两列三行：语音输入组件 / 语音朗读组件、听写键位 / 朗读键位、快捷键检测 / 加载自检）与输入区徽标的颜色，都由 `monitorSummary()` 决定（`MONITOR_COLOURS` 是唯一的色表，设置页底部图例也读它）。颜色表达「有没有需要处理的事」：组件异常、键位写法无效/重复/被官方占用都算（未绑定是默认状态，不算），橙/红与设置入口的 ⚠ 同一口径（`alert` 字段 + `settingsAlertActive()`）。新增检查点时改 `monitorSummary` 与状态清单，别再往输入区或详情页塞红字角标。
- **两个软开关**：`voiceEnabled` / `readAloudEnabled` 只停用功能，不卸载组件；关掉的一半不拦键、不弹提示、悬浮球隐藏，卡片变淡，状态清单写「已关闭」并用次要色（不按故障处理）。新增功能时要一并接这两个开关。
- 朗读组件缺席是正常状态：`readAloudBundleKind` 由插件管理器读 `@deepseek-ai/dsh-read-aloud-bundle` 得出（`on`/`off`/`missing`/`unknown`），只有「装着、开着、服务却不在」才报 `语音朗读异常`；查不到就当正常，不瞎猜。
- 检测层一份：一个 `internal/service` 监听（挂上和撤下都发事件），`DEPENDENCY_PROBES` 两行（voice/readAloud）；无定时轮询，补测靠窗口聚焦/页面可见。键位监听也是共享的：`createHotkeyDispatcher()` 一份 window 监听，听写与朗读各注册 consumer。
- **键位写法只改 `shared/hotkeys.js`。** `client.js` 里 `// >>> shared:hotkeys` 到 `// <<< shared:hotkeys` 之间是生成物：改那里会被下一次同步覆盖，`npm test` 也会因为逐字比对失败而红。改完源跑 `npm run sync:shared`；`prepack`/`prepublishOnly` 会再拦一次。
- 设置页空着先看自检：座位服务（`slots`）与 `configForms` 的注入都是异步就绪的，`selfCheck` 给 4 秒窗口（`SELF_CHECK_MS`），到时仍没有结论的记成失败并在页顶说一句人话；新增座位或表单依赖时一并接入自检，别再让界面「静默空着」。
- 展示文案与图标：插件列表、详情页头部与组件行读的都是本包的 `locale/*.json` 与 `icon.svg`（单包下三处必然同图标，这是取舍）。
- **浏览器半只挂在 name 恰为裸包名的 Loader 行上。** `dsh-client-modules` 的 `exactPackageSpecifier()` 只认裸包名（`@scope/name` 两段），子路径行永远不带浏览器半。0.2.5 早期把语音挪到 `…/voice` 子路径、删掉包根行，`client.js` 整个没组合，配置卡、角标、输入区提示全部消失，而 Host 半照常运行——症状极易误诊。**不要把本包的 Loader 行改成子路径 name。**
- 调 profile 时注意：profile `cordis.patch.yml` 的行级条目若写了 `name` 就是断言，名字对不上那条 patch 会被静默跳过（配置看着还在、其实没应用）。改包名时必须同步改那里。
- 本地 `link:` 安装只有一个链接（`@shuning0128/dsh-voice-hotkey` → 本仓库），profile 与仓库两侧都不用再链组件包。
- **patch 里的行是从包的真实目录解析的**，不是从 profile：行名是裸包名时，`import` 的 base 是解析 symlink 之后的真实路径。所以本地 `link:` 开发时，本仓库的 `node_modules` 必须能解析到自己的依赖（`@deepseek-ai/schemastery`），否则 DSH 启动会报 `ModuleNotFoundError`。

## 必须守住的约束

1. **不加运行时依赖。** 除了 `@deepseek-ai/schemastery`（Host 端 schema）。`react` 与 `@deepseek-ai/dsh-client-ui-primitives` 由宿主提供，且 primitives 时必须 `try/catch require`（它不一定存在）。
2. **不写 profile。** 插件无权改自己的启用状态；唯一例外是用户点状态清单里的「启用」时调用 `pluginManager.setBundleEnabled`。
3. **不硬依赖上游服务。** 探测上游服务（语音 `remote.speech`、朗读 `remote.readAloud`，以及以后任何一条）一律走共享检测层：在 `DEPENDENCY_PROBES` 探测表加一行接入，判定统一是 `ctx.get` 可选读取 + `internal/service` 事件（挂上和撤下都发）+ 窗口聚焦/页面可见补测（无定时轮询），绝不用 `ctx.inject` 等待（会导致插件启动失败或界面卡住）。
4. **文案面向普通用户。** 不出现 npm 包名、服务名、内部术语；术语统一为「未安装 / 未启用」。
5. **默认不绑定键位。** `PLATFORM_DEFAULT_RAW = ''`，不要改回 `primary+F8`。
6. **参考不等于复制。** 其他插件只提供交互思路、产品目标和必要约束；实现、命名、状态机、边界处理和测试必须按本项目架构独立编写，禁止直接复制、逐行改写或搬运其代码、注释和版权声明。

## 上游 API 的坑（都踩过）

- 客户端服务按命名空间挂载：要 `ctx.get('remote.pluginManager')`，不是 `ctx.get('remote').pluginManager`。
- 远程调用返回 `RemoteResult`：`{ ok: true, value }` 或 `{ ok: false, error }`，必须拆一层。朗读的 `plan` 走这个形状；`synthesize` 直接给异步流（`for await` 帧），不要再拆一层。
- 宿主的插件 manifest **没有**兼容性声明字段：`DshManifest` 只有 `manifestVersion`/`bundle`/`profile`/`client`；能不能装只看 `engines.dsh`（它存在时官方完全忽略 peerDependencies），豁免写在 profile 的 `compatibility.json`。别写 `dsh.compatibility`，它不存在也不会生效。
- `bundle.installed === false` 不代表没装（随包附带但被用户关掉的组合包也会这样）；判断缺失只看 `availability === 'missing'`。
- 设置页挂 `settings.section`（list 槽）：宿主按 `order` 排序、`label` 显示导航名；该槽的 `icon` 由 `settings.section.icon` 单独提供，没有就退回宿主内置图标。插件没有「打开某个设置分节」的公开 API——`pluginNavigation` 只有 `openList()` 与 `openBundle(packageName)`，`shortcuts` 服务也只公开注册与描述、不公开派发。所以「去设置」借设置壳自己的 store：从 `sidebar.settings` 注册项取 store，`create()` 出的单例上调 `openSection('voice-hotkey')`，再退回「点界面入口 → 按导航文本点分节」；全程不合成键盘事件（桌面壳的键盘可能被原生层接管），都没有时不做事。
- 启用引导弹窗挂在 `plugins.bundle.activation`（只在插件详情页），设置页里不出现；键位徽标点击一律跳设置页（`openAppSettings()`）。
- `conversation.input.activity` 是 single 槽且已被语音麦克风占用，加不进去；提示挂 `conversation.composer.dock`，图标挂 `conversation.input.right`；朗读目标登记挂 `conversation.chat.assistant-actions`（官方朗读按钮也在这个槽，我们用独立 id `voice-hotkey-read-aloud-target`、order 30 注册一个渲染 null 的探针组件，只登记 `{sessionId, messageId}`）。
- 朗读通路依赖的 `remote.readAloud` 只在 DSH **0.2.3-alpha.3** 及以上的安装里核实过存在；更低版本未验证。服务不可用时检测层判不可用、朗读键不拦键只提示，属预期降级——不要为朗读抬高整包 `engines.dsh`，语音功能在旧版仍然可用。
- 插件详情页文档在 DSH 启动时读取并缓存，改 README 要重启才生效；`meta.detail` 优先于 `README.md`。
- 开录前必须让焦点在编辑器里：官方按「开始录音」的瞬间以当前焦点定插入点，光标不在框里时转写结果没有落点。所以 `toggle()` 点开始按钮前先调 `ensureComposerFocus()`；焦点已在编辑器内时不要碰它，只在需要聚焦时才把光标折叠到末尾（别覆盖用户选区）。
- 静音自动停止要另开一路麦克风：图是 `getUserMedia → createMediaStreamSource → AnalyserNode`，终点接 `createMediaStreamDestination()`，**绝不能接 `audioCtx.destination`**——Chromium 一旦把麦克风接到扬声器就关掉回声消除，官方录音的音质会塌。任何失败都要静默放弃，不能影响录音本身；开始按钮不可用时不额外开麦，分析麦要在手动停止、切会话/编辑器卸载、插件停用时立即释放。
- 自动发送靠观察 `[data-voice-activity]` 行消失推断识别结束（上游无事件可用）。0.2.1 起默认走会话官方提交接口（排队语义）；`autoSendBusy='enter'` 时读壳设置 `ui-conversation.busyEnter` 自适应合成：`queue`→Ctrl/⌘+Enter（修饰键按平台只设一个，`ctrlKey+metaKey` 同按会被 keymap 当 AltGraph 吞掉），`steer`→普通 Enter；读不到设置时不发送；编辑器不在时退回提交接口。
