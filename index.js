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
        + 'Home/End、PgUp/PgDn、Ins/Del、空格、Tab、Enter；小键盘用 num1–num0 与 num+/num-/num*/num//num.；'
        + '鼠标用 mouse1–mouse5（亦可写 middle/back/forward），其中侧键 mouse4、mouse5 可单独使用，其余需配修饰键。'
        + '网页版另拒绝浏览器保留的组合（如 Ctrl+W、Ctrl+Tab、F5、F11/F12）。'
        + '示例：primary+F8、ctrl+alt+F8、meta+shift+D、ctrl+ArrowUp、ctrl+/。',
      ),
    defaultHotkey: z
      .string()
      .default('')
      .description('「恢复默认」回到该键位。留空表示无默认键位，此时恢复默认等同于清空（未绑定）。新安装时此值亦为空。'),
    autoSend: z
      .boolean()
      .default(false)
      .description(
        '识别完成后自动发送（默认关闭）。仅当本次录音由触发键发起且文本已插入草稿时提交；录音取消、未识别出文本、因草稿变动导致插入失败时均不提交。',
      ),
    autoSendDelay: z
      .number()
      .default(0)
      .description('自动发送延时，单位秒：0 表示立即发送，上限 600。延时期间按 Esc 可取消本次发送。'),
  })
  .volatile()

export function apply() {}

export default { name, Config, apply }
