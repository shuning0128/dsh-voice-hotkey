/**
 * Host half of the voice-hotkey bundle.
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
        + '每个键位必须包含 ctrl、alt 或 meta 之一（shift 仅作叠加）；可用 F1–F12、字母、数字、符号键、方向键、'
        + 'Home/End、PgUp/PgDn、Ins/Del、空格、Tab、Enter；小键盘用 num1–num0、num+、num-、num*、num/、num.、numenter、numequal、numcomma；'
        + '鼠标用 mouse1–mouse5（亦可写 middle/back/forward/right），其中侧键 mouse4、mouse5 可单独使用；桌面版右键 mouse3 也可单按（触发后不弹右键菜单），其余需配修饰键。'
        + '保存前会按官方快捷键目录检查保留键和命令冲突，冲突时不允许保存。'
        + '示例：primary+F8、ctrl+alt+F8、meta+shift+D、ctrl+ArrowUp、ctrl+/。',
      ),
    defaultHotkey: z
      .string()
      .default('')
      .description('「恢复默认」回到该键位。留空表示无默认键位，此时恢复默认等同于清空（未绑定）。新安装时此值亦为空。'),
    triggerMode: z
      .union(['toggle', 'hold'])
      .default('toggle')
      .description('触发方式。toggle=按一次开始录音，再按一次停止；hold=按住录音，松开结束。'),
    holdMinMs: z
      .number()
      .default(200)
      .description('按住说话的最短按住时长，单位毫秒，固定档位 200/300/400/500/600/800/1000：短于该时长视为误触，取消本次录音且不插入、不发送。'),
    autoSend: z
      .boolean()
      .default(false)
      .description(
        '识别完成后自动发送（默认关闭）。仅处理由触发键发起的录音；观察到转写阶段且草稿版本前进、内容非空后，才通过当前会话的提交接口提交。录音取消、未识别出文本、无法确认插入或草稿继续变化时均不提交。',
      ),
    autoSendDelay: z
      .number()
      .default(0)
      .description('自动发送延时，单位秒：0 表示立即发送，上限 60。延时期间按 Esc 可取消本次发送。'),
    autoSendBusy: z
      .union(['queue', 'enter'])
      .default('queue')
      .description(
        '自动发送在会话繁忙时的行为。queue=排队发送：调用会话的官方提交接口，消息进入队列；'
        + 'enter=插队发送：自动读取 DSH 设置「繁忙时的发送行为」——排队时模拟 Ctrl+Enter'
        + '（macOS 为 ⌘+Enter）临时反向，插话时模拟回车。读取不到该设置时不发送；'
        + '编辑器不可用时退回提交接口（可能排队）。',
      ),
  })
  .volatile()

export function apply() {}

export default { name, Config, apply }
