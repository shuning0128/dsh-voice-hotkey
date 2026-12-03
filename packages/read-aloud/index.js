/**
 * Host half of the read-aloud component: one package, one Loader row, one config form.
 *
 * 本包自带浏览器半（`dsh.client`），所以停用语音输入组件时，朗读键位与
 * 朗读通路仍然可用；两个组件只通过 `window.__dshVoiceHotkeyBridge` 互相打招呼。
 */
import z from '@deepseek-ai/schemastery'

export const name = '@shuning0128/dsh-voice-hotkey-read-aloud'

export const Config = z
  .object({
    hotkey: z
      .string()
      .default('')
      .description(
        '朗读触发键位。默认留空，即不绑定。写法与听写触发键位相同：修饰键加一个按键，以 + 连接；'
        + '修饰键支持 primary（macOS 为 ⌘，其他平台为 Ctrl）、ctrl、meta、alt、shift；'
        + '每个键位必须包含 ctrl、alt 或 meta 之一（shift 仅作叠加）。'
        + '保存前会按官方快捷键目录检查保留键和命令冲突，冲突时不允许保存；'
        + '且不允许与听写触发键位设成同一个组合——两个方向都会拦截并提示。',
      ),
    defaultHotkey: z
      .string()
      .default('')
      .description('「恢复默认」回到该键位。留空表示无默认键位，此时恢复默认等同于清空（未绑定）。新安装时此值亦为空。'),
  })
  .volatile()

export function apply() {}

export default { name, Config, apply }
