/**
 * Host half: one package, one Loader row, one config form.
 *
 * 本包同时是「语音输入」与「朗读」两个功能的唯一入口：宿主只把浏览器半挂在
 * 「说明符恰为裸包名」的 Loader 行上，所以 `dsh.client` 在 package.json 里，
 * 界面、键位监听、朗读通路、播放列表都在 client.js 里。
 *
 * 朗读不是一个独立组件，而是同一个组件里的第二项功能：它有自己的键位与
 * 依赖（remote.readAloud），以及自己的软开关（readAloudEnabled）——关掉它
 * 不会卸载组件，只是不再朗读；听写那半的软开关是 voiceEnabled。
 *
 * The Config is volatile: Settings projects volatile fields into the plugin's
 * auto-generated config form (插件管理 → 详情), and the browser half reads and
 * subscribes through ctx.configForms, so key edits apply without a restart.
 */
import z from '@deepseek-ai/schemastery'

export const name = '@shuning0128/dsh-voice-hotkey'

export const Config = z
  .object({
    hotkey: z
      .string()
      .default('')
      .description(
        '听写触发键位。默认留空，即不绑定：各平台均需录制一次，避免预置组合与既有快捷键或浏览器行为冲突。'
        + '写法为修饰键加一个按键，以 + 连接；修饰键支持 primary（macOS 为 ⌘，其他平台为 Ctrl）、ctrl、meta、alt、shift。'
        + '修饰键不是必填（裸按单个键可用，但可能与打字或界面操作抢输入，网页版缺少修饰键时官方目录会拒绝）；'
        + '单独按修饰键不算键位；Shift 不能单独做修饰键：Shift+任意键会被拒绝，配上一个 Ctrl、Alt 或 ⌘ 才可以；'
        + '可用 F1–F24、字母、数字、符号键、方向键、'
        + 'Home/End、PgUp/PgDn、Ins/Del、空格、Tab、Enter；小键盘用 num1–num0、num+、num-、num*、num/、num.、numenter、numequal、numcomma；'
        + '鼠标用 mouse1–mouse5（亦可写 middle/back/forward），其中侧键 mouse4、mouse5 可单独使用；桌面版右键 mouse3 也可单按（触发后不弹右键菜单），其余需配修饰键。'
        + '保存前会按官方快捷键目录检查保留键和命令冲突，冲突时不允许保存；'
        + '也不允许与朗读、悬浮窗的其它键位相同（保存时会点名已占用这个组合的功能）。'
        + '示例：primary+F8、ctrl+alt+F8、meta+shift+D、ctrl+ArrowUp、ctrl+/。',
      ),
    defaultHotkey: z
      .string()
      .default('')
      .description('「恢复默认」回到该键位。留空表示无默认键位，此时恢复默认等同于清空（未绑定）。新安装时此值亦为空。'),
    triggerMode: z
      .union(['toggle', 'hold'])
      .default('toggle')
      .description('触发方式。toggle=按一次开始录音，再按一次停止；hold=长按录音，松开结束。'),
    holdMinMs: z
      .number()
      .default(200)
      .description('「长按说话」模式下的最短长按时长，单位毫秒，预设 200/300/400/500/600/800/1000，也可点「手动设置」填 100–2000：短于该时长视为误触，取消本次录音且不插入、不发送。'),
    silenceAutoStop: z
      .boolean()
      .default(false)
      .description(
        '静音自动停止（默认关闭）。开启后，「按一次切换」模式下由触发键发起的录音会另开一路麦克风做能量分析：'
        + '检测到开口说话后，连续安静达到设定时长就自动停止并识别，不必再按一次；一直不出声不会自动停。'
        + '长按说话与用鼠标点麦克风开始的录音不受影响；分析用的音频不接扬声器。',
      ),
    silenceMs: z
      .number()
      .default(2000)
      .description('静音自动停止的判定时长，单位毫秒，默认 2000。配置页按秒显示：预设 1/1.5/2/3/4/5 秒，也可选「手动输入」填 1–30 秒（保留一位小数）。'),
    autoSend: z
      .boolean()
      .default(false)
      .description(
        '识别完成后自动发送（默认关闭）。仅处理由触发键发起的录音；观察到转写阶段且草稿版本前进、内容非空后，才通过当前会话的提交接口提交。录音取消、未识别出文本、无法确认插入或草稿继续变化时均不提交。',
      ),
    autoSendDelay: z
      .number()
      .default(0)
      .description('自动发送延时，单位秒：0 表示立即发送，上限 120。配置页预设「立即」与 1/3/5/7/10 秒，也可点「手动设置」填 0–120 秒。延时期间按 Esc 可取消本次发送。'),
    autoSendBusy: z
      .union(['queue', 'enter'])
      .default('queue')
      .description(
        '自动发送在会话繁忙时的行为。queue=排队发送：调用会话的官方提交接口，消息进入队列；'
        + 'enter=插队发送：自动读取 DSH 设置「繁忙时的发送行为」——排队时模拟 Ctrl+Enter'
        + '（macOS 为 ⌘+Enter）临时反向，插话时模拟回车。读取不到该设置时不发送；'
        + '编辑器不可用时退回提交接口（可能排队）。',
      ),
    voiceEnabled: z
      .boolean()
      .default(true)
      .description(
        '语音输入是否响应。关掉后听写键位等于没有绑定：不再监听、不再录音、输入区不再显示状态角标，'
        + '但组件本身仍然加载，改回来立刻恢复。设置页标题后的滑动开关就是这一项。',
      ),
    readAloudHotkey: z
      .string()
      .default('')
      .description(
        '朗读触发键位。默认留空，即不绑定。写法与听写触发键位相同：修饰键加一个按键，以 + 连接；'
        + '修饰键支持 primary（macOS 为 ⌘，其他平台为 Ctrl）、ctrl、meta、alt、shift；'
        + '修饰键不是必填（裸按单键可用；网页版缺少修饰键时官方目录会拒绝）；单独按修饰键不算键位；Shift 不能单独做修饰键，Shift+任意键需再配一个 Ctrl、Alt 或 ⌘。'
        + '保存前会按官方快捷键目录检查保留键和命令冲突，冲突时不允许保存；'
        + '且不允许与听写、悬浮窗的其它键位设成同一个组合——保存时会点名已占用这个组合的功能。'
        + '空闲时按一下读出当前会话最新一条已定稿的回复；播放中短按是真暂停、再按继续；长按约 0.6 秒在任何状态下直接停止。'
        + '朗读本身由官方「朗读」组件提供，未启用时只提示、不响应。',
      ),
    defaultReadAloudHotkey: z
      .string()
      .default('')
      .description('朗读键位的「恢复默认」值。留空表示无默认键位，此时恢复默认等同于清空（未绑定）。'),
    readAloudDockOpenMode: z
      .union(['auto', 'hotkey', 'never'])
      .default('auto')
      .description(
        '播放列表悬浮窗（悬浮球与面板）的开启方式：始终显示=悬浮球常驻，点击展开面板；'
          + '按键显示=隐藏悬浮球，按下「悬浮窗开启键位」在面板开/关之间切换；'
          + '不显示=隐藏悬浮窗，上一条/下一条键位同时停用（朗读键位不受影响，仍可朗读最新回复）。'
          + '选了「按键显示」但没绑定开启键位时，悬浮球暂时按「始终显示」出现，绑好键位后隐藏。',
      ),
    readAloudDockHotkey: z
      .string()
      .default('')
      .description('悬浮窗开启键位：仅当开启方式选「按键显示」时显示并生效，按一下展开面板、再按一下收起。默认留空，即不绑定；未绑定时悬浮球按「始终显示」出现。写法与听写触发键位相同；与听写、朗读以及另外两个悬浮窗键位互斥。'),
    defaultReadAloudDockHotkey: z
      .string()
      .default('')
      .description('悬浮窗开启键位的「恢复默认」值。留空表示无默认键位，此时恢复默认等同于清空（未绑定）。'),
    readAloudPrevHotkey: z
      .string()
      .default('')
      .description('上一条键位：播放中跳到上一条回复，行为等同面板上的「上一条」按钮；开启方式为「不显示」时不生效。默认留空，即不绑定。写法与听写触发键位相同；与听写、朗读以及另外两个悬浮窗键位互斥。'),
    defaultReadAloudPrevHotkey: z
      .string()
      .default('')
      .description('上一条键位的「恢复默认」值。留空表示无默认键位，此时恢复默认等同于清空（未绑定）。'),
    readAloudNextHotkey: z
      .string()
      .default('')
      .description('下一条键位：播放中跳到下一条回复，行为等同面板上的「下一条」按钮；开启方式为「不显示」时不生效。默认留空，即不绑定。写法与听写触发键位相同；与听写、朗读以及另外两个悬浮窗键位互斥。'),
    defaultReadAloudNextHotkey: z
      .string()
      .default('')
      .description('下一条键位的「恢复默认」值。留空表示无默认键位，此时恢复默认等同于清空（未绑定）。'),
    readAloudEnabled: z
      .boolean()
      .default(true)
      .description(
        '语音朗读是否响应。关掉后朗读键位等于没有绑定：不再朗读、右下角不再显示播放列表入口；'
        + '朗读键位与设置项都保留，改回来立刻恢复。',
      ),
    readAloudPanelOpacity: z
      .number()
      .min(0)
      .max(100)
      .default(100)
      .description(
        '播放列表面板的底色透明度，0–100：只调面板的底色，文字、描边和阴影不变——拉到 0 底色全透，'
        + '面板也不会完全看不见。设置页用滑块调节，松手或失焦后保存，立即生效。',
      ),
  })
  .volatile()

export function apply() {}

export default { name, Config, apply }
