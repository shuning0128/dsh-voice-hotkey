window.__ModuleLoader__.load({
  // 必须写字面量：加载器读 id 时 factory 还没执行，而它必须等于本包（朗读组件包）的包名。
  id: '@shuning0128/dsh-voice-hotkey-read-aloud',
  factory(require) {
    const React = require('react')
    let Primitives = {}
    try {
      Primitives = require('@deepseek-ai/dsh-client-ui-primitives')
    } catch (error) {
      Primitives = {}
    }

    // 自己的命名空间：配置表单按行 id 命名（`include:<entry id>`），两种写法都认。
    const ENTRY_IDS = ['voice-read-aloud', 'include:voice-read-aloud']
    // 听写组的命名空间：只读它，用来做「两个键位不能相同」的校验。
    const VOICE_ENTRY_IDS = ['voice-hotkey', 'include:voice-hotkey']
    // 依赖缺失时的说明：只解释，不抢键。
const READ_ALOUD_HINT_TEXT = '朗读插件未启用，朗读快捷键暂不可用。'
const DEPENDENCY_SERVICE = 'remote.readAloud'
    const HINT_MS = 20000
    // 测试可以调短等待窗口（和语音半同一个覆盖点）。
const GRACE_MS = (() => {
  const overrides = typeof window === 'undefined' ? undefined : window.__voiceHotkeyTestOverrides
  const value = overrides && overrides.graceMs
  return typeof value === 'number' && Number.isFinite(value) && value >= 0 ? value : 3000
})()
    const DANGER = 'var(--dsw-alias-state-error-primary, #e5484d)'
    const UI_ATTR = 'data-voice-hotkey-ui'
    const IS_MAC = (() => {
      const nav = typeof navigator === 'undefined' ? undefined : navigator
      return Boolean(nav && (/mac/iu.test(nav.platform || '') || /mac os/iu.test(nav.userAgent || '')))
    })()
    // 旧存档兼容：0.2.x 存过 primary+F8 的档案，按当前平台展示。
    const LEGACY_DEFAULT = 'primary+F8'
    // 网页版里右键要留给浏览器菜单，解析规则与语音半保持一致。
    const IS_WEB = (() => {
      try {
        return typeof location !== 'undefined' && /^https?:$/u.test(location.protocol)
      } catch (error) {
        return false
      }
    })()
    const DEFAULT_INPUT = IS_MAC ? 'meta+F8' : 'ctrl+F8'

    // ---- 键位写法：与语音半共用同一份源码（shared/hotkeys.js），内联副本 ----------
    // >>> shared:hotkeys（由 scripts/sync-shared.mjs 生成，勿手改；改 shared/hotkeys.js）
    // 键位写法的唯一源：两份浏览器半各自的 client.js 里是它的一份内联副本。
    // 两个包不能互相 require（宿主只解析冻结模块表），所以只能复制；
    // 由 scripts/sync-shared.mjs 内联，改动只改这里，再跑 `npm run sync:shared`。
    //
    // 依赖外层已定义的同名常量：IS_MAC、IS_WEB、DEFAULT_INPUT。
    // 只放纯常量与纯函数；不要在这里写 DOM、状态或组件。
    // 打不出可打印字符的键，`event.key` 会报名字（'ArrowUp'、'PageDown'、' '）。
    // 用户可以写全名或短别名。
    const NAMED_KEYS = {
      up: 'ArrowUp', arrowup: 'ArrowUp',
      down: 'ArrowDown', arrowdown: 'ArrowDown',
      left: 'ArrowLeft', arrowleft: 'ArrowLeft',
      right: 'ArrowRight', arrowright: 'ArrowRight',
      home: 'Home', end: 'End',
      pageup: 'PageUp', pgup: 'PageUp',
      pagedown: 'PageDown', pgdn: 'PageDown',
      insert: 'Insert', ins: 'Insert',
      delete: 'Delete', del: 'Delete',
      backspace: 'Backspace',
      tab: 'Tab',
      enter: 'Enter', return: 'Enter',
      space: ' ',
    }
    // 键帽上印的就是这些字，照原样显示；方向键用箭头更好认。
    const NAMED_LABELS = {
      ArrowUp: '↑', ArrowDown: '↓', ArrowLeft: '←', ArrowRight: '→',
      PageUp: 'PgUp', PageDown: 'PgDn', Insert: 'Ins', Delete: 'Del',
      Backspace: 'Backspace', Tab: 'Tab', Enter: 'Enter', ' ': 'Space',
    }
    // 既不是字母也不是数字的可打印 ASCII；按符号键解析，
    // 录制时经 SHIFTED 映射回物理键。
    const SYMBOL_KEY = /^[!-/:-@[-`{-~]$/u
    // 按住 Shift 时这些符号在 `event.key` 里变成的样子（美式布局）。
    const SHIFTED = {
      '`': '~', '-': '_', '=': '+', '[': '{', ']': '}', '\\': '|',
      ';': ':', "'": '"', ',': '<', '.': '>', '/': '?',
      '1': '!', '2': '@', '3': '#', '4': '$', '5': '%',
      '6': '^', '7': '&', '8': '*', '9': '(', '0': ')',
    }
    // 反查：手写的 `ctrl+!` 与录制得到的 `ctrl+shift+1` 是同一个键位。
    // 没有这层，手打 Shift 后的字符会存成「shift 为 false、主键是 !」，
    // 而真实事件 report 的是 shift+1，永远对不上。
    const SHIFTED_BASE = Object.fromEntries(
      Object.entries(SHIFTED).map(([base, shifted]) => [shifted, base]),
    )
    // 小键盘只能靠 event.code 分辨：NumLock 开着时它报的数字和主键区一样，关着时
    // 又会报 Home/End/方向键，光看 event.key 永远分不开。
    const NUMPAD_KEYS = {
      num1: 'Numpad1', num2: 'Numpad2', num3: 'Numpad3', num4: 'Numpad4', num5: 'Numpad5',
      num6: 'Numpad6', num7: 'Numpad7', num8: 'Numpad8', num9: 'Numpad9', num0: 'Numpad0',
      numadd: 'NumpadAdd', numplus: 'NumpadAdd',
      numsub: 'NumpadSubtract', numminus: 'NumpadSubtract',
      nummul: 'NumpadMultiply', numstar: 'NumpadMultiply',
      numdiv: 'NumpadDivide',
      numdot: 'NumpadDecimal', numdecimal: 'NumpadDecimal',
      numenter: 'NumpadEnter',
      numequal: 'NumpadEqual',
      numcomma: 'NumpadComma',
    }
    const NUMPAD_LABELS = {
      Numpad0: 'Num0', Numpad1: 'Num1', Numpad2: 'Num2', Numpad3: 'Num3', Numpad4: 'Num4',
      Numpad5: 'Num5', Numpad6: 'Num6', Numpad7: 'Num7', Numpad8: 'Num8', Numpad9: 'Num9',
      NumpadAdd: 'Num+', NumpadSubtract: 'Num-', NumpadMultiply: 'Num*',
      NumpadDivide: 'Num/', NumpadDecimal: 'Num.',
      NumpadEnter: 'NumEnter', NumpadEqual: 'Num=', NumpadComma: 'Num,',
    }
    // 鼠标按键：DOM 的 mousedown 用 button 序号（0 左 1 中 2 右 3 下侧 4 上侧）。
    // 留成一张表，以后要加别的输入源（数位板、遥控器）也在这里登记即可。
    // 左/右键写 mouse1/mouse3：`left`/`right` 留给方向键，否则 ctrl+left 会被
    // 当成「Ctrl+鼠标左键」，方向键按不动、左键反被吞掉。
    const MOUSE_KEYS = {
      mouse1: 0, mouse2: 1, mouse3: 2, mouse4: 3, mouse5: 4,
      m1: 0, m2: 1,
      middle: 1, back: 3, forward: 4,
    }
    // 鼠标键没有印字，界面上一律说中文；键盘按键印着英文，就照原样显示（见 NAMED_LABELS）。
    const MOUSE_LABELS = { 0: '鼠标左键', 1: '鼠标中键（滚轮）', 2: '鼠标右键', 3: '鼠标下侧键', 4: '鼠标上侧键' }

    // 官方快捷键目录（@deepseek-ai/dsh-client-shortcuts）只认 event.code：
    // 主键区 KeyX/DigitX/F1–F24 加一张命名键/符号键表。这里把本插件保存的写法
    // 映射成官方 binding；映射不了的（小键盘、Home/End/PgUp/PgDn/Ins、表外符号）
    // 返回 null，冲突检查对它们保持沉默——说不出确切结果就不要编一个。
    const OFFICIAL_CODES = {
      ArrowUp: 'ArrowUp', ArrowDown: 'ArrowDown', ArrowLeft: 'ArrowLeft', ArrowRight: 'ArrowRight',
      Delete: 'Delete', Backspace: 'Backspace', Tab: 'Tab', Enter: 'Enter', ' ': 'Space',
      '/': 'Slash', ',': 'Comma', '.': 'Period', '\\': 'Backslash', '`': 'Backquote',
      '-': 'Minus', '=': 'Equal', '[': 'BracketLeft', ']': 'BracketRight',
      ';': 'Semicolon', "'": 'Quote',
    }
    // Shift+符号录下来的是打出来的字符（? = / 键加 Shift），映射回同一枚物理键。
    for (const [base, shifted] of Object.entries(SHIFTED)) {
      if (OFFICIAL_CODES[base] !== undefined) OFFICIAL_CODES[shifted] = OFFICIAL_CODES[base]
    }
    function toOfficialBinding(binding) {
      if (!binding || binding.mouse !== undefined || binding.code !== undefined) return null
      const key = binding.key
      let code
      if (/^[a-z]$/u.test(key)) code = 'Key' + key.toUpperCase()
      else if (/^[0-9]$/u.test(key)) code = 'Digit' + key
      else if (/^f([1-9]|1[0-2])$/iu.test(key)) code = key.toUpperCase()
      else code = OFFICIAL_CODES[key]
      if (code === undefined) return null
      const modifiers = []
      if (binding.ctrl) modifiers.push('control')
      if (binding.meta) modifiers.push('meta')
      if (binding.alt) modifiers.push('alt')
      if (binding.shift) modifiers.push('shift')
      return { code, modifiers }
    }

    // 两个键位是否落在同一组按键上：同一份键位在保存与展示时要按这个比较。
    // 修饰键必须完全一致；主键按存储形态比较——鼠标比 button，小键盘比 code，
    // 其余比 key。官方目录管不到的组合（鼠标、小键盘、表外符号）也能比。
    function sameBinding(a, b) {
      if (!a || !b) return false
      if (Boolean(a.ctrl) !== Boolean(b.ctrl)) return false
      if (Boolean(a.meta) !== Boolean(b.meta)) return false
      if (Boolean(a.alt) !== Boolean(b.alt)) return false
      if (Boolean(a.shift) !== Boolean(b.shift)) return false
      if (a.mouse !== undefined || b.mouse !== undefined) return a.mouse === b.mouse
      if (a.code !== undefined || b.code !== undefined) return a.code === b.code
      return a.key === b.key
    }
    const FUNCTION_KEY = /^f([1-9]|1[0-2])$/u
    // 反向表：录制按键时要先把浏览器报的 event 变回可保存的写法。
    const NAME_BY_KEY = (() => {
      const table = {}
      for (const [alias, key] of Object.entries(NAMED_KEYS)) {
        // 每个键只留最短的别名（up、pgup、space…）。
        if (table[key] === undefined || alias.length < table[key].length) table[key] = alias
      }
      return table
    })()
    const NUMPAD_NAME_BY_CODE = (() => {
      const table = {}
      for (const [alias, code] of Object.entries(NUMPAD_KEYS)) {
        if (code.startsWith('Numpad') && table[code] === undefined) table[code] = alias
      }
      table.NumpadAdd = 'num+'
      table.NumpadSubtract = 'num-'
      table.NumpadMultiply = 'num*'
      table.NumpadDivide = 'num/'
      table.NumpadDecimal = 'num.'
      return table
    })()
    const MOUSE_NAME_BY_BUTTON = { 0: 'mouse1', 1: 'mouse2', 2: 'mouse3', 3: 'mouse4', 4: 'mouse5' }
    // 把一次真实按下翻译成可保存的键位字符串（录制用）。
    function eventToHotkey(event, isMouse) {
      const mods = []
      if (event.ctrlKey) mods.push('ctrl')
      if (event.metaKey) mods.push('meta')
      if (event.altKey) mods.push('alt')
      if (event.shiftKey) mods.push('shift')
      let key
      if (isMouse) {
        key = MOUSE_NAME_BY_BUTTON[event.button]
      } else {
        const code = typeof event.code === 'string' ? event.code : ''
        if (NUMPAD_NAME_BY_CODE[code] !== undefined) key = NUMPAD_NAME_BY_CODE[code]
        else if (/^F([1-9]|1[0-2])$/u.test(event.key || '')) key = event.key.toLowerCase()
        else if (NAME_BY_KEY[event.key] !== undefined) key = NAME_BY_KEY[event.key]
        else if (typeof event.key === 'string' && event.key.length === 1) key = event.key.toLowerCase()
      }
      if (key === undefined) return undefined
      return [...mods, key].join('+')
    }


    /**
     * 解析 'primary+F8' / 'ctrl+alt+F8' / 'meta+shift+D' / '/' 这类键位写法。
     * 'primary' 在 macOS 上是 Command，其余平台是 Control。
     * 返回 `{ binding }` 或 `{ error }` —— error 会原样显示在设置页里。
     */
    // 界面显示的是中文鼠标名（鼠标下侧键…），配置里也存这一份，
    // 所以解析时先把它们折回 mouseN；键盘键名保持键帽原文。
    const CN_MOUSE_NAMES = [
      ['鼠标中键（滚轮）', 'mouse2'],
      ['鼠标中键(滚轮)', 'mouse2'],
      ['鼠标中键', 'mouse2'],
      ['鼠标左键', 'mouse1'],
      ['鼠标右键', 'mouse3'],
      ['鼠标下侧键', 'mouse4'],
      ['鼠标上侧键', 'mouse5'],
    ]
    function foldChineseMouse(text) {
      let next = text
      for (const [cn, raw] of CN_MOUSE_NAMES) next = next.split(cn).join(raw)
      return next
    }

    function parseHotkeyDetailed(text) {
      if (typeof text !== 'string') return { error: '键位必须是文本' }
      text = foldChineseMouse(text)
      // 空值是有意义的：表示不绑定任何键（所有平台的默认状态）。
      if (text.trim() === '') return { binding: null }
      // 「num+」和主键区「+」本身都带加号，先换成不含分隔符的写法。
      const squashed = text.trim()
        .replace(/num\+/giu, 'numadd')
        .replace(/num-/giu, 'numsub')
        .replace(/num\*/giu, 'nummul')
        .replace(/num\//giu, 'numdiv')
        .replace(/num\./giu, 'numdot')
      // 末尾只有一个 `+` 是「Ctrl 加什么？」的漏写，不能当成加号键；加号键要写
      // ctrl++ 或 ctrl+plus（`ctrl++` 与 `ctrl+plus` 在这里都落到 plus）。
      if (squashed.endsWith('+') && !squashed.endsWith('++')) {
        return { error: '缺少按键，例如 ' + DEFAULT_INPUT }
      }
      const source = squashed.replace(/\+\s*$/u, ' plus ')
      const parts = source.split('+').map((part) => part.trim().toLowerCase()).filter(Boolean)
      if (parts.length === 0) return { error: '键位不能为空' }
      const binding = { key: '', ctrl: false, meta: false, alt: false, shift: false }
      let hasMainKey = false
      for (const part of parts) {
        const modifier = part === 'primary' || part === 'ctrl' || part === 'control'
          || part === 'meta' || part === 'cmd' || part === 'command' || part === '⌘'
          || part === 'alt' || part === 'option' || part === 'shift'
        if (!modifier) {
          if (hasMainKey) return { error: '一个快捷键只能有一个非修饰键，请检查 + 连接符' }
          hasMainKey = true
        }
        if (part === 'primary') {
          if (IS_MAC) binding.meta = true
          else binding.ctrl = true
        } else if (part === 'ctrl' || part === 'control') binding.ctrl = true
        else if (part === 'meta' || part === 'cmd' || part === 'command' || part === '⌘') binding.meta = true
        else if (part === 'alt' || part === 'option') binding.alt = true
        else if (part === 'shift') binding.shift = true
        else if (FUNCTION_KEY.test(part)) binding.key = part.toUpperCase()
        else if (/^f(1[3-9]|2[0-4])$/u.test(part)) return { error: '不支持 F13 及以上的功能键，请改用 F1–F12' }
        else if (MOUSE_KEYS[part] !== undefined) binding.mouse = MOUSE_KEYS[part]
        else if (NUMPAD_KEYS[part] !== undefined) binding.code = NUMPAD_KEYS[part]
        else if (NAMED_KEYS[part] !== undefined) binding.key = NAMED_KEYS[part]
        else if (part === 'plus') binding.key = '+'
        else if (/^[a-z0-9]$/u.test(part)) binding.key = part
        else if (part.length === 1 && SYMBOL_KEY.test(part)) binding.key = part
        else return { error: '看不懂这个按键：' + part }
      }
      if (binding.key === '' && binding.code === undefined && binding.mouse === undefined) {
        return { error: '缺少按键，例如 ' + DEFAULT_INPUT }
      }
      // 手写的 Shift 后字符（`ctrl++`、`ctrl+?`、`ctrl+!`）统一归一成
      // 「基础键 + shift」，和录制路径同一个基准，否则真机事件永远对不上。
      const shiftedBase = SHIFTED_BASE[binding.key]
      if (shiftedBase !== undefined) {
        binding.key = shiftedBase
        binding.shift = true
      }
      // 每个键位都必须带 Ctrl / Alt / ⌘：Shift 单独当修饰键只会命中正常打字（Shift+字母、
      // Shift+符号），而裸按功能键或符号键也会和编辑器、浏览器自带行为撞车。
      // 例外是鼠标侧键（4 后退 / 5 前进）：它们平时什么都不做，单按没有冲突。
      // 桌面壳里右键（mouse3）同样闲置，允许单按；配套在触发后吞掉 contextmenu，
      // 否则右键一按菜单就弹出来。网页版仍要求右键配修饰键（浏览器要留着开菜单）。
      const bareMouse = binding.mouse !== undefined
        && (binding.mouse >= 3 || (binding.mouse === 2 && !IS_WEB))
      if (!bareMouse && !(binding.ctrl || binding.meta || binding.alt)) {
        return { error: '键位必须带 Ctrl、Alt 或 ⌘；Shift 不算，光按会和打字/快捷键冲突（'
          + (IS_WEB ? '鼠标侧键可以单按' : '鼠标侧键、右键可以单按') + '）' }
      }
      return { binding }
    }

    function parseHotkey(text) {
      // 三态返回：binding = 有效键位（含 null = 存档里就是未绑定）；
      // undefined = 解析失败。null 与 undefined 语义不同，调用方据此区分
      // 「用户没绑」和「存档坏了」，不能混用。
      const parsed = parseHotkeyDetailed(text)
      return parsed.error === undefined ? parsed.binding : undefined
    }

    function keyLabel(binding) {
      if (binding.mouse !== undefined) return MOUSE_LABELS[binding.mouse] || ('Mouse' + binding.mouse)
      if (binding.code !== undefined && NUMPAD_LABELS[binding.code] !== undefined) return NUMPAD_LABELS[binding.code]
      const key = binding.key
      if (NAMED_LABELS[key] !== undefined) return NAMED_LABELS[key]
      if (/^F\d+$/u.test(key)) return key
      return key.toUpperCase()
    }

    function displayHotkey(binding) {
      const mods = []
      if (binding.ctrl) mods.push('Ctrl')
      if (binding.meta) mods.push('⌘')
      if (binding.alt) mods.push(IS_MAC ? '⌥' : 'Alt')
      if (binding.shift) mods.push('Shift')
      return [...mods, keyLabel(binding)].join('+')
    }

    function matchesMouse(event, binding) {
      if (binding.mouse === undefined) return false
      if (event.ctrlKey !== binding.ctrl || event.metaKey !== binding.meta) return false
      if (event.altKey !== binding.alt || event.shiftKey !== binding.shift) return false
      return event.button === binding.mouse
    }

    function matches(event, binding) {
      if (binding.mouse !== undefined) return false
      if (event.ctrlKey !== binding.ctrl || event.metaKey !== binding.meta) return false
      if (event.altKey !== binding.alt || event.shiftKey !== binding.shift) return false
      const code = typeof event.code === 'string' ? event.code : ''
      if (binding.code !== undefined) return code === binding.code
      // 没绑小键盘就不要被小键盘误触：NumLock 开时它的数字和主键区同名。
      if (code.startsWith('Numpad')) return false
      // 按住 Shift 时符号会以 Shift 后的形态到达（'/' 变 '?'），
      // 比较对象要和浏览器实际上报的一致。
      const expected = binding.shift && SHIFTED[binding.key] !== undefined
        ? SHIFTED[binding.key]
        : binding.key
      const key = event.key.length === 1 ? event.key.toLowerCase() : event.key
      return key.toLowerCase() === expected.toLowerCase()
    }
    // <<< shared:hotkeys


    // 上面是 shared/hotkeys.js 的内联副本；这里只加一个把鼠标键位分流的入口，
    // 因为本组件允许鼠标中键/右键/侧键，语音半的 matches() 只认键盘。
    function matchesAny(event, binding) {
      return binding.mouse === undefined ? matches(event, binding) : matchesMouse(event, binding)
    }

    function resolveRaw(text) {
      return typeof text === 'string' ? text.trim() : ''
    }

    function friendlyText(text) {
      return text === LEGACY_DEFAULT ? DEFAULT_INPUT : text
    }

    // ---- 提示行 ---------------------------------------------------------
    let hintText = ''
    let hintTimer
    const hintListeners = new Set()

    function showHint(text) {
      hintText = text
      for (const listener of hintListeners) {
        try { listener() } catch (error) { /* 静默忽略 */ }
      }
      if (hintTimer !== undefined) clearTimeout(hintTimer)
      hintTimer = setTimeout(() => {
        hintText = ''
        for (const listener of hintListeners) {
          try { listener() } catch (error) { /* 静默忽略 */ }
        }
      }, HINT_MS)
    }

    function clearHint() {
      if (hintTimer !== undefined) clearTimeout(hintTimer)
      hintTimer = undefined
      if (hintText === '') return
      hintText = ''
      for (const listener of hintListeners) {
        try { listener() } catch (error) { /* 静默忽略 */ }
      }
    }

    function useHint() {
      const [, bump] = React.useReducer((value) => value + 1, 0)
      React.useEffect(() => {
        hintListeners.add(bump)
        return () => { hintListeners.delete(bump) }
      }, [])
      return hintText
    }

    // ---- 朗读通路：plan → synthesize → 播放 -----------------------------
    const LEAD_S = 0.03
    const INT16 = 32768
    const SLACK_MS = 20
    let run = null
    const runListeners = new Set()
    const IDLE = { sessionId: '', messageId: '', index: 0, total: 0 }
    let appCtx
    let bridge

    function notifyRun() {
      for (const listener of runListeners) {
        try { listener() } catch (error) { /* 静默忽略 */ }
      }
      if (bridge !== undefined) bridge.reading = run !== null
      publishDiagnostics()
    }

    function runState() {
      if (run === null) return IDLE
      const target = run.queue[run.at] || IDLE
      return {
        sessionId: target.sessionId || '',
        messageId: target.messageId || '',
        index: run.at,
        total: run.queue.length,
      }
    }

    function useRunState() {
      const [, bump] = React.useReducer((value) => value + 1, 0)
      React.useEffect(() => {
        runListeners.add(bump)
        return () => { runListeners.delete(bump) }
      }, [])
      return runState()
    }

    function readAloudService() {
      if (appCtx === undefined) return undefined
      try { return appCtx.get(DEPENDENCY_SERVICE) } catch (error) { return undefined }
    }

    function decodeBase64Samples(text) {
      if (typeof text !== 'string' || text === '') return new Uint8Array(0)
      const binary = atob(text)
      const bytes = new Uint8Array(binary.length)
      for (let at = 0; at < binary.length; at += 1) bytes[at] = binary.charCodeAt(at)
      return bytes
    }

    function createPlayer(context) {
      let end = 0
      const playing = new Set()
      return {
        enqueue(pcm, sampleRate) {
          if (pcm.length === 0) return
          const buffer = context.createBuffer(1, pcm.length >> 1, sampleRate)
          const channel = buffer.getChannelData(0)
          const view = new DataView(pcm.buffer, pcm.byteOffset, pcm.byteLength)
          for (let at = 0; at < channel.length; at += 1) channel[at] = view.getInt16(at * 2, true) / INT16
          const source = context.createBufferSource()
          source.buffer = buffer
          source.connect(context.destination)
          const start = Math.max(end, context.currentTime + LEAD_S)
          source.start(start)
          end = start + buffer.duration
          playing.add(source)
          source.addEventListener('ended', () => { playing.delete(source) }, { once: true })
        },
        buffered() {
          return Math.max(0, end - context.currentTime)
        },
        close() {
          for (const source of playing) {
            try { source.stop() } catch (error) { /* 已结束 */ }
          }
          playing.clear()
          // context.close() 是异步的：外层 try/catch 接不住它的 reject，必须显式挂 catch。
          try { void context.close().catch(() => {}) } catch (error) { /* 已关闭 */ }
        },
      }
    }

    function waitMs(ms, signal) {
      return new Promise((resolve, reject) => {
        if (signal.aborted) {
          reject(new Error('aborted'))
          return
        }
        const onAbort = () => {
          clearTimeout(timer)
          reject(new Error('aborted'))
        }
        const timer = setTimeout(() => {
          signal.removeEventListener('abort', onAbort)
          resolve()
        }, ms)
        signal.addEventListener('abort', onAbort, { once: true })
      })
    }

    async function waitDrained(active, belowMs) {
      while (run === active && active.player.buffered() * 1000 - belowMs > 0) {
        await waitMs(SLACK_MS, active.abort.signal)
      }
    }

    function endRun(active) {
      if (run === active) run = null
      try { active.abort.abort() } catch (error) { /* 已中止 */ }
      active.player.close()
      notifyRun()
    }

    function stopReadAloud() {
      const active = run
      if (active === null) return
      endRun(active)
    }

    async function playTarget(active, remote, target) {
      const planned = await remote.plan({ sessionId: target.sessionId, messageId: target.messageId }, active.abort.signal)
      if (run !== active) return false
      if (planned === null || planned === undefined || planned.ok !== true) throw new Error('plan failed')
      const value = planned.value === undefined ? planned : planned.value
      const segments = Array.isArray(value.segments) ? value.segments : []
      if (segments.length === 0) return false
      const belowMs = typeof value.dispatchBelowMs === 'number' && value.dispatchBelowMs >= 0 ? value.dispatchBelowMs : 0
      for (const segment of segments) {
        if (run !== active) return false
        await waitDrained(active, belowMs)
        if (run !== active) return false
        const frames = await remote.synthesize({
          sessionId: target.sessionId,
          messageId: target.messageId,
          seq: value.seq,
          voice: value.voice,
          start: segment.start,
          end: segment.end,
        }, active.abort.signal)
        for await (const frame of frames) {
          if (run !== active) return false
          if (frame && typeof frame.pcm === 'string') active.player.enqueue(decodeBase64Samples(frame.pcm), value.sampleRate)
        }
      }
      return true
    }

    async function pump(active) {
      const remote = readAloudService()
      if (remote === undefined) {
        endRun(active)
        showHint('朗读插件未启用，朗读快捷键暂不可用。')
        return
      }
      let failed = false
      let played = false
      try {
        while (run === active && active.at < active.queue.length) {
          notifyRun()
          if (await playTarget(active, remote, active.queue[active.at])) played = true
          if (run !== active) return
          active.at += 1
          notifyRun()
        }
        await waitDrained(active, 0)
      } catch (error) {
        if (run !== active) return
        if (!(error && error.name === 'AbortError')) {
          failed = true
          console.warn('[voice-hotkey] 朗读失败：', error)
        }
      }
      if (run !== active) return
      endRun(active)
      if (failed) showHint('朗读失败，请稍后再试。')
      else if (!played) showHint('这条回复没有可朗读的文字。')
    }

    function startReadAloud(target, queue) {
      const remote = readAloudService()
      if (remote === undefined) {
        showHint('朗读插件未启用，朗读快捷键暂不可用。')
        return false
      }
      if (voiceRecordingNow()) {
        showHint('正在录音，请先结束录音再朗读。')
        return false
      }
      const AudioCtor = typeof window !== 'undefined' && typeof window.AudioContext === 'function'
        ? window.AudioContext
        : undefined
      if (AudioCtor === undefined) {
        showHint('当前环境不支持音频播放。')
        return false
      }
      const list = []
      for (const item of Array.isArray(queue) && queue.length > 0 ? queue : [target]) {
        if (!item || typeof item.messageId !== 'string' || item.messageId === '') continue
        list.push({ sessionId: item.sessionId || target.sessionId, messageId: item.messageId })
      }
      if (list.length === 0) return false
      let at = list.findIndex((item) => item.sessionId === target.sessionId && item.messageId === target.messageId)
      if (at < 0) {
        list.unshift({ sessionId: target.sessionId, messageId: target.messageId })
        at = 0
      }
      stopReadAloud()
      const context = new AudioCtor()
      if (context.state === 'suspended') {
        try { void context.resume() } catch (error) { /* 用户手势内已恢复 */ }
      }
      const active = { queue: list, at, abort: new AbortController(), player: createPlayer(context) }
      run = active
      notifyRun()
      pump(active).catch((error) => console.warn('[voice-hotkey] 朗读循环异常：', error))
      return true
    }

    // ---- 当前会话里最近一条可朗读的回复 ---------------------------------
    let latestTarget

    function noteTarget(target) {
      if (target === undefined || target === null) return
      if (typeof target.sessionId !== 'string' || target.sessionId === '') return
      if (typeof target.messageId !== 'string' || target.messageId === '') return
      latestTarget = { sessionId: target.sessionId, messageId: target.messageId }
    }

    // 自己登记目标：不依赖听写组件，停用它也能朗读。
    function ReadAloudTargetProbe(props) {
      React.useEffect(() => {
        noteTarget({
          sessionId: props && props.sessionId,
          messageId: props && props.messageId,
        })
      }, [props && props.sessionId, props && props.messageId])
      return null
    }

    // ---- 依赖检测：只认 remote.readAloud --------------------------------
    const detection = { ready: undefined, settled: false }
    const detectionListeners = new Set()

    // 诊断入口：桌面端没有 devtools，把结论挂到 window 上，和语音半的
    // window.__voiceHotkey 一个路子（排查时直接看这两个对象）。
    function publishDiagnostics() {
      if (typeof window === 'undefined') return
      const own = runState()
      // 键位解析入口：单测用它对两份实现做逐项比对（两个半不能共享代码，
      // 只能靠这份比对证明两边没有走样）。
      window.__voiceReadAloudKeys = {
        parse: parseHotkeyDetailed,
        display: displayHotkey,
        matches: (event, binding) => matchesAny(event, binding),
      }
      window.__voiceReadAloud = {
        dependency: detection.ready === true,
        dependencyState: { ready: detection.ready === true, settled: detection.settled },
        hotkey: ownBinding === null ? '未绑定' : displayHotkey(ownBinding),
        reading: run !== null,
        index: own.index,
        total: own.total,
      }
    }

    function measure() {
      const service = readAloudService()
      const next = service !== undefined && service !== null
      if (next === detection.ready) return
      detection.ready = next
      publishDiagnostics()
      for (const listener of detectionListeners) {
        try { listener() } catch (error) { /* 静默忽略 */ }
      }
    }

    function useDependency() {
      const [, bump] = React.useReducer((value) => value + 1, 0)
      React.useEffect(() => {
        detectionListeners.add(bump)
        return () => { detectionListeners.delete(bump) }
      }, [])
      return { ready: detection.ready, settled: detection.settled }
    }

    // ---- 配置表单与键位状态 --------------------------------------------
    let activeForm
    let ownBinding = null
    let voiceBindingLive = null
    let shortcutService
    let sharedForm
    const formListeners = new Set()
    let conflictText = ''
    const conflictListeners = new Set()

    function setSharedForm(form) {
      sharedForm = form
      for (const listener of formListeners) {
        try { listener() } catch (error) { /* 静默忽略 */ }
      }
    }

    function useSharedForm() {
      const [form, setForm] = React.useState(sharedForm)
      React.useEffect(() => {
        const listener = () => { setForm(sharedForm) }
        formListeners.add(listener)
        return () => { formListeners.delete(listener) }
      }, [])
      return form
    }

    function setConflictText(next) {
      const text = typeof next === 'string' ? next : ''
      if (text === conflictText) return
      conflictText = text
      for (const listener of conflictListeners) {
        try { listener() } catch (error) { /* 静默忽略 */ }
      }
    }

    function useConflictText() {
      const [, bump] = React.useReducer((value) => value + 1, 0)
      React.useEffect(() => {
        conflictListeners.add(bump)
        return () => { conflictListeners.delete(bump) }
      }, [])
      return conflictText
    }

    function officialLabels(ids) {
      if (!Array.isArray(ids) || ids.length === 0) return ''
      let rows = []
      try {
        rows = shortcutService && shortcutService.catalog && typeof shortcutService.catalog.getSnapshot === 'function'
          ? shortcutService.catalog.getSnapshot()
          : []
      } catch (error) {
        rows = []
      }
      const labels = []
      for (const id of ids) {
        const row = Array.isArray(rows) ? rows.find((item) => item && item.id === id) : undefined
        labels.push(row && row.label ? row.label : id)
      }
      return labels.join('、')
    }

    // 已保存键位的持续提示：先查插件内互斥，再查官方快捷键目录。
    function describeConflict() {
      if (ownBinding === null) {
        setConflictText('')
        return
      }
      if (voiceBindingLive !== null && sameBinding(ownBinding, voiceBindingLive)) {
        setConflictText('朗读键位与语音键位相同，两个功能会同时响应；请改掉其中一个。')
        return
      }
      const official = toOfficialBinding(ownBinding)
      if (official === null || !shortcutService || typeof shortcutService.describeBinding !== 'function') {
        setConflictText('')
        return
      }
      let described
      try {
        described = shortcutService.describeBinding(official)
      } catch (error) {
        setConflictText('')
        return
      }
      const issue = described && described.issue
      const conflicts = described && Array.isArray(described.conflicts) ? described.conflicts : []
      if (conflicts.length === 0) {
        setConflictText(issue ? '当前环境保留了这个组合，朗读快捷键无法使用；请换一个键。' : '')
        return
      }
      setConflictText('这个组合已被「' + officialLabels(conflicts) + '」占用，两边会同时响应；建议换一个键。')
    }

    // 保存前的硬校验：插件内互斥 + 官方目录。返回空串表示可以保存。
    function restrictionOf(candidate) {
      if (candidate !== null && voiceBindingLive !== null && sameBinding(candidate, voiceBindingLive)) {
        return '无法保存：这个组合已配给语音键位，请换一个键。'
      }
      const official = toOfficialBinding(candidate)
      if (official === null) return ''
      if (!shortcutService || typeof shortcutService.describeBinding !== 'function') return ''
      let described
      try {
        described = shortcutService.describeBinding(official)
      } catch (error) {
        return ''
      }
      if (described && described.issue) return '当前环境保留了这个组合，朗读快捷键无法使用；请换一个键。'
      const conflicts = described && Array.isArray(described.conflicts) ? described.conflicts : []
      if (conflicts.length > 0) {
        return '这个组合已被「' + officialLabels(conflicts) + '」占用，两边会同时响应；建议换一个键。'
      }
      return ''
    }

    // ---- 样式 -----------------------------------------------------------
    const CARD_STYLE = {
      padding: '16px 20px',
      borderRadius: '12px',
      background: 'var(--dsw-alias-bg-layer-1, rgba(127,127,127,0.08))',
    }
    const TITLE_MAIN = { margin: '0 0 12px', fontSize: '15px', fontWeight: 600 }
    const ROW_STYLE = { display: 'flex', alignItems: 'center', gap: '10px', flexWrap: 'wrap', margin: '0 0 1px' }
    // 宽度与语音半的 CONTROL_WIDTH 一致：两个键位行并排看时输入框同宽。
    const INPUT_STYLE = {
      width: '120px',
      height: '30px',
      padding: '4px 8px',
      borderRadius: '6px',
      boxSizing: 'border-box',
      textAlign: 'center',
      border: '1px solid var(--dsw-alias-border-l2, rgba(127,127,127,0.4))',
      background: 'transparent',
      color: 'inherit',
      fontFamily: 'monospace',
      fontSize: '13px',
    }

    function textLink(label, onClick, disabled) {
      return React.createElement('button', {
        type: 'button',
        onClick,
        disabled: disabled === true,
        style: {
          padding: 0,
          border: 'none',
          background: 'transparent',
          textDecoration: 'underline',
          cursor: disabled === true ? 'default' : 'pointer',
          color: disabled === true ? 'var(--dsw-alias-label-tertiary, #9aa0a6)' : 'inherit',
          fontSize: '13px',
        },
      }, label)
    }

    function actionButton(label, onClick, primary, disabled) {
      const style = {
        height: '30px',
        padding: '0 12px',
        borderRadius: '6px',
        cursor: disabled === true ? 'default' : 'pointer',
        fontSize: '13px',
        border: '1px solid var(--dsw-alias-border-l2, rgba(127,127,127,0.4))',
        background: primary && disabled !== true ? 'var(--dsw-alias-label-primary, #2b7fff)' : 'transparent',
        color: primary && disabled !== true ? '#fff' : 'inherit',
      }
      if (Primitives && typeof Primitives.Button === 'function') {
        return React.createElement(Primitives.Button, { onClick, disabled: disabled === true, variant: primary ? 'brand' : 'text', style }, label)
      }
      return React.createElement('button', { type: 'button', onClick, disabled: disabled === true, style }, label)
    }

    function statusLine(text, bad, margin) {
      return React.createElement('p', {
        role: bad === true ? 'alert' : 'status',
        style: {
          margin: margin || '8px 0 0',
          fontSize: '13px',
          lineHeight: 1.6,
          color: bad === true ? DANGER : undefined,
        },
      }, text)
    }

    // ---- 键位编辑器：录制 / 手打 / 保存 / 设为默认 / 恢复默认 / 清空 -----
    function useKeyEditor() {
      const form = useSharedForm()
      const [recording, setRecording] = React.useState(false)
      const [manual, setManual] = React.useState(false)
      const [text, setText] = React.useState('')
      const [state, setStateRaw] = React.useState('')
      const [stateBad, setStateBad] = React.useState(false)
      let snap
      try { snap = form ? form.getSnapshot() : undefined } catch (error) { snap = undefined }
      const value = snap && snap.value ? snap.value : {}
      const saved = resolveRaw(value.hotkey)
      const savedDefault = resolveRaw(value.defaultHotkey)
      const effective = parseHotkey(saved)
      // 与语音半同一套：输入框显示「当前生效」那一份（中文鼠标名），存也存这一份。
      const current = effective === null || effective === undefined
        ? friendlyText(saved)
        : displayHotkey(effective)
      const savedDefaultBinding = parseHotkey(savedDefault)
      // 默认键位与「当前生效」用同一种说法，别一处写 mouse5、一处写中文。
      const defaultLabel = savedDefault === ''
        ? ''
        : (savedDefaultBinding ? displayHotkey(savedDefaultBinding) : friendlyText(savedDefault))
      const setState = (next, bad) => {
        setStateRaw(next)
        setStateBad(bad === true)
      }
      const mutate = async (ops) => {
        if (!form) return false
        let latest
        try { latest = form.getSnapshot() } catch (error) { latest = snap }
        return form.mutate(ops, latest && latest.revision)
      }
      // 只在「已保存的值」变化时同步输入框；否则录完把 recording 置回 false
      // 会让这个 effect 重新跑一遍，把刚录到的键位又抹成旧值。
      React.useEffect(() => {
        setText(current)
      }, [current])
      React.useEffect(() => {
        if (!recording) return undefined
        const take = (event) => {
          event.preventDefault()
          event.stopPropagation()
          if (event.type === 'keydown' && event.key === 'Escape') {
            setRecording(false)
            setText(current)
            setState('已取消录制。')
            return
          }
          if (event.type === 'keydown' && (event.key === 'Control' || event.key === 'Shift' || event.key === 'Alt' || event.key === 'Meta')) return
          const isMouse = event.type === 'mousedown'
          if (isMouse && event.button === 0 && !event.ctrlKey && !event.metaKey && !event.altKey) {
            setState('左键留给界面点击；要绑鼠标请用中键、侧键，或按住 Ctrl 再点左键。', true)
            return
          }
          const parsed = parseHotkeyDetailed(eventToHotkey(event, isMouse))
          if (parsed.error !== undefined || parsed.binding === null) {
            setState(parsed.error === undefined ? '认不出这个按键。' : parsed.error, true)
            return
          }
          setText(displayHotkey(parsed.binding))
          setManual(true)
          setRecording(false)
        }
        window.addEventListener('keydown', take, true)
        window.addEventListener('mousedown', take, true)
        return () => {
          window.removeEventListener('keydown', take, true)
          window.removeEventListener('mousedown', take, true)
        }
      }, [recording, current])
      const draftParsed = parseHotkeyDetailed(text)
      const draftBinding = draftParsed.error === undefined ? draftParsed.binding : undefined
      const draftInvalid = draftParsed.error !== undefined || draftBinding === undefined
      const restriction = draftBinding === undefined || draftBinding === null ? '' : restrictionOf(draftBinding)
      const saveDisabled = text.trim() === '' || draftInvalid || restriction !== ''
      const save = async () => {
        if (draftParsed.error !== undefined) {
          setState(draftParsed.error, true)
          return
        }
        if (draftBinding === null || draftBinding === undefined) {
          setState('请先录入一个键位。', true)
          return
        }
        if (restriction !== '') {
          setState(restriction, true)
          return
        }
        setState('保存中…')
        const stored = draftBinding === null || draftBinding === undefined ? '' : displayHotkey(draftBinding)
        const ok = await mutate([{ op: 'set', path: ['hotkey'], value: stored }])
        setState(ok ? '已保存，立即生效。' : '保存失败，请重试。', !ok)
      }
      const reset = async () => {
        if (savedDefault === '') {
          setState('没有默认键位，已清空。', false)
          const ok = await mutate([{ op: 'set', path: ['hotkey'], value: '' }])
          if (!ok) setState('保存失败，请重试。', true)
          return
        }
        if (savedDefaultBinding === undefined) {
          setState('默认键位的写法无法解析，请先修好它。', true)
          return
        }
        const restored = parseHotkey(savedDefault)
        const ok = await mutate([{ op: 'set', path: ['hotkey'], value: restored === null || restored === undefined ? savedDefault : displayHotkey(restored) }])
        setState(ok ? '已恢复默认键位。' : '保存失败，请重试。', !ok)
      }
      const setAsDefault = async () => {
        if (effective === null || effective === undefined) {
          setState('当前没有生效的键位，无法设为默认。', true)
          return
        }
        if (effective !== null && restrictionOf(effective) !== '') {
          setState(restrictionOf(effective), true)
          return
        }
        const ok = await mutate([{ op: 'set', path: ['defaultHotkey'], value: saved }])
        setState(ok ? '已设为默认键位。' : '保存失败，请重试。', !ok)
      }
      const clear = async () => {
        setState('保存中…')
        const ok = await mutate([{ op: 'set', path: ['hotkey'], value: '' }])
        setState(ok ? '已清空，当前未绑定。' : '保存失败，请重试。', !ok)
      }
      const input = React.createElement('input', {
        value: recording ? '按下所需组合（Esc 取消）' : text,
        readOnly: !manual,
        onFocus: () => {
          if (manual) return
          if (recording) return
          setRecording(true)
          setState('按下所需组合（Esc 取消）')
        },
        onClick: () => {
          if (manual) return
          if (recording) return
          setRecording(true)
          setState('按下所需组合（Esc 取消）')
        },
        onChange: (event) => {
          setManual(true)
          setText(event.target.value)
        },
        style: {
          ...INPUT_STYLE,
          borderColor: restriction !== '' || draftInvalid ? DANGER : INPUT_STYLE.border,
        },
        'aria-label': '朗读键位录制框',
      })
      return {
        input, save, reset, setAsDefault, clear,
        effective, defaultLabel, restriction, draftInvalid, saveDisabled,
        saved,
        manual, setManual, setRecording,
        state, stateBad,
      }
    }

    // ---- 配置卡 ---------------------------------------------------------
    // 听写半交出来的排版助手（卡片、标题、键位行、保存钮、提示行）。
    // 它不在（听写插件被停用、或还没加载）时返回 undefined，卡片退回本文件的简化版。
    function sharedUi() {
      if (typeof window === 'undefined') return undefined
      const bridge = window.__dshVoiceHotkeyBridge
      if (bridge === undefined || bridge === null) return undefined
      return bridge.ui === undefined || bridge.ui === null ? undefined : bridge.ui
    }

    const BUNDLE_CONFIG_KEY = '@shuning0128/dsh-voice-hotkey'
    // 行级座位用 `<bundle 包名>#<行 id>` 做 key；行 id 与 cordis.patch.yml 对齐。
    const ROW_CONFIG_KEY = BUNDLE_CONFIG_KEY + '#voice-read-aloud'

    // 行级配置页：点「语音朗读快捷键」这一行，只看朗读自己的设置。
    function RowConfigView() {
      return React.createElement(ReadAloudCard)
    }

    function ReadAloudCard() {
      const dep = useDependency()
      const conflict = useConflictText()
      const hint = useHint()
      const editor = useKeyEditor()
      // 键位规则说明：两个组件各有各的行页，所以各管各的弹层。
      const [helpOpen, setHelpOpen] = React.useState(false)
      const missing = dep.settled === true && dep.ready === false
      const toggleManual = () => {
        const next = !editor.manual
        editor.setManual(next)
        editor.setRecording(false)
      }
      // 两个键位行（听写 / 朗读）必须长得一样：尺寸、间距与配色由听写半
      // 通过桥交出（uiKit），这里只填内容；听写半不在时才用本文件自带的简化版。
      const ui = sharedUi()
      const effectiveText = editor.effective === undefined || editor.effective === null
        ? (editor.saved === '' ? '未绑定' : '(无效)')
        : displayHotkey(editor.effective)
      if (ui !== undefined) {
        return ui.card([
          missing ? ui.statusLine('朗读插件未启用，朗读键位暂不可用。请在插件列表中启用「语音朗读」。', true, '0 0 12px') : null,
          ui.title('语音朗读设置'),
          ui.keyRow({
            row: 'readaloud-keys',
            title: '朗读键位',
            defaultLabel: editor.defaultLabel,
            setAsDefault: editor.setAsDefault,
            setAsDefaultDisabled: editor.effective === undefined || editor.effective === null,
            reset: editor.reset,
            clear: editor.clear,
            effective: editor.effective,
            effectiveText,
            manualLabel: editor.manual ? '回到录制' : '手动设置',
            onToggleManual: toggleManual,
            input: editor.input,
            saveButton: ui.saveButton(editor.save, editor.saveDisabled),
            help: typeof ui.keyHelpButton === 'function'
              ? ui.keyHelpButton(() => setHelpOpen((open) => !open), editor.restriction !== '')
              : null,
          }),
          conflict === '' ? null : ui.statusLine('⚠ ' + conflict, true),
          editor.state === '' ? null : ui.statusLine(editor.state, editor.stateBad),
          hint === '' ? null : ui.statusLine(hint, false),
          helpOpen ? keyRulesNote() : null,
        ])
      }
      return React.createElement('div', { style: CARD_STYLE },
        missing ? statusLine('朗读插件未启用，朗读键位暂不可用。请在插件列表中启用「语音朗读」。', true, '0 0 12px') : null,
        React.createElement('p', { style: TITLE_MAIN }, '语音朗读设置'),
        React.createElement('div', { style: ROW_STYLE },
          React.createElement('span', { style: FRAME_LABEL }, '朗读键位'),
          editor.input,
          actionButton('保存', editor.save, true, editor.saveDisabled),
          textLink(editor.manual ? '回到录制' : '手动设置', toggleManual, false),
          textLink('设为默认', editor.setAsDefault, editor.effective === null || editor.effective === undefined),
          textLink('恢复默认', editor.reset, false),
          textLink('清空', editor.clear, false),
        ),
        React.createElement('p', { style: NOTE_STYLE_INLINE },
          '默认键位：' + (editor.defaultLabel === '' ? '未设置' : editor.defaultLabel)
          + '　当前生效：' + effectiveText),
        conflict === '' ? null : statusLine('⚠ ' + conflict, true),
        editor.state === '' ? null : statusLine(editor.state, editor.stateBad),
        hint === '' ? null : statusLine(hint, false),
        helpOpen ? keyRulesNote() : null,
      )
    }

    const KEY_RULES = [
      '键位必须带 Ctrl、Alt 或 ⌘（Shift 不算修饰键）；鼠标键可以单独用。',
      '可用的鼠标键：中键、右键、下侧键、上侧键，写 mouse2–mouse5 或直接点录制。',
      '键盘可用 F1–F12、字母、数字、符号键、方向键、Home/End、PgUp/PgDn、Ins/Del、Space、Tab、Enter。',
      '同一个组合不能同时配给语音输入与朗读，两边都会提示冲突。',
    ]

    function keyRulesNote() {
      return React.createElement('div', {
        role: 'note',
        style: {
          margin: '10px 0 0',
          padding: '10px 12px',
          borderRadius: '6px',
          fontSize: '12px',
          lineHeight: 1.7,
          color: 'var(--dsw-alias-label-secondary, #9aa0a6)',
          background: 'var(--dsw-alias-bg-layer-1, rgba(127, 127, 127, 0.06))',
        },
      }, KEY_RULES.map((line) => React.createElement('p', { key: line, style: { margin: 0 } }, line)))
    }

    const FRAME_LABEL = { minWidth: '64px', fontSize: '13px', color: 'var(--dsw-alias-label-secondary, #9aa0a6)' }
    const NOTE_STYLE_INLINE = {
      margin: '8px 0 0',
      fontSize: '12px',
      lineHeight: 1.6,
      color: 'var(--dsw-alias-label-tertiary, #9aa0a6)',
    }

    // 朗读半的提示（依赖缺失、没有可读回复、正在录音…）挂在会话输入框上方；
    // 语音半的提示组件只显示它自己的消息，两边不能共用一个座位 id。
    // 语音半在录音时不能开始朗读；它的录音状态既写桥，也体现在会话工具条的
    // data-voice-activity 上（两个半在同一页，读同一个 DOM）。
    function voiceRecordingNow() {
      if (bridge !== undefined && bridge !== null) {
        if (typeof bridge.recordingNow === 'function') {
          try { return bridge.recordingNow() === true } catch (error) { /* 退回下面的判断 */ }
        }
        if (bridge.recording === true) return true
      }
      if (typeof document === 'undefined' || typeof document.querySelector !== 'function') return false
      const row = document.querySelector('[data-voice-activity]')
      if (row === null) return false
      const phase = typeof row.getAttribute === 'function' ? row.getAttribute('data-voice-activity') : null
      return phase === 'recording' || phase === 'requesting'
    }

    function ReadAloudHint() {
      const hint = useHint()
      if (hint === '') return null
      return React.createElement('div', {
        role: 'status',
        style: {
          margin: '0 auto 6px',
          maxWidth: '640px',
          padding: '4px 10px',
          borderRadius: '6px',
          fontSize: '12px',
          textAlign: 'center',
          color: 'var(--dsw-alias-label-secondary, #9aa0a6)',
        },
      }, hint)
    }

    function Badge(props) {
      const dep = useDependency()
      if (dep.settled !== true || dep.ready !== false) return null
      return React.createElement('span', { style: { color: DANGER, fontSize: '12px' } }, '朗读插件未启用')
    }

    // ---- 应用 -----------------------------------------------------------
    let cleaned = false
    let disposePreviousApply
    let ownBindings = []
    let stopDispatcher
    const cleanups = []

    function addCleanup(fn) {
      cleanups.push(fn)
    }

    function cleanup() {
      if (cleaned) return
      cleaned = true
      for (let index = cleanups.length - 1; index >= 0; index -= 1) {
        try { cleanups[index]() } catch (error) { /* 静默忽略 */ }
      }
      cleanups.length = 0
      clearHint()
      stopReadAloud()
      if (stopDispatcher !== undefined) stopDispatcher()
      stopDispatcher = undefined
      activeForm = undefined
      sharedForm = undefined
      ownBinding = null
      voiceBindingLive = null
      latestTarget = undefined
      setConflictText('')
      shortcutService = undefined
      if (bridge !== undefined) {
        bridge.play = null
        bridge.stop = null
        bridge.reading = false
      }
      bridge = undefined
      appCtx = undefined
      if (typeof window !== 'undefined') {
        try { delete window.__voiceReadAloud } catch (error) { window.__voiceReadAloud = undefined }
      }
      if (disposePreviousApply === cleanup) disposePreviousApply = undefined
    }

    // 配置页把「已保存的语音键位」也读一份：两个键位不许相同。
    function pullVoiceBinding(forms) {
      let rows = []
      try { rows = forms.describe().getSnapshot().view.namespaces || [] } catch (error) { rows = [] }
      let ns
      for (const id of VOICE_ENTRY_IDS) {
        for (const row of rows) {
          if (row && row.ns === id) { ns = id; break }
        }
        if (ns !== undefined) break
      }
      if (ns === undefined) {
        voiceBindingLive = null
        return
      }
      const row = rows.find((item) => item && item.ns === ns)
      const text = resolveRaw(row && row.value ? row.value.hotkey : '')
      voiceBindingLive = text === '' ? null : (parseHotkey(text) === undefined ? null : parseHotkey(text))
    }

    function pickOwnNamespace(forms) {
      let rows = []
      try { rows = forms.describe().getSnapshot().view.namespaces || [] } catch (error) { rows = [] }
      for (const id of ENTRY_IDS) {
        for (const row of rows) {
          if (row && row.ns === id) return id
        }
      }
      return undefined
    }

    function apply(ctx) {
      // 重复 apply 不能留下两套全局监听：先拆掉上一次的自己（与语音半同一写法）。
      if (disposePreviousApply) disposePreviousApply()
      appCtx = ctx
      cleaned = false
      // 与听写组件共用一个小桥：谁先加载谁建，后来者补上自己的入口。
      if (typeof window !== 'undefined') {
        const existing = window.__dshVoiceHotkeyBridge
        bridge = existing !== undefined && existing !== null
          ? existing
          : { recording: false, reading: false, play: null, stop: null }
        bridge.play = (target, queue) => startReadAloud(target, queue)
        bridge.stop = () => stopReadAloud()
        bridge.reading = false
        window.__dshVoiceHotkeyBridge = bridge
      }

      function takeTarget(event) {
        if (cleaned) return false
        // 朗读插件不在时不要抢键位：解释一句，让原组合继续传给应用。
        if (detection.settled === true && detection.ready === false) {
          showHint(READ_ALOUD_HINT_TEXT)
          return false
        }
        if (ownBinding === null) return false
        // 先确认事件真的落在这个键位上：没有这一步，任何按键都会被当成朗读键、
        // 被 preventDefault 吞掉，编辑器里就打不进字了。
        if (!matchesAny(event, ownBinding)) return false
        if (voiceRecordingNow()) {
          // 录音优先：这次按键归朗读键位，但只解释一句，不开始朗读。
          event.preventDefault()
          event.stopPropagation()
          showHint('正在录音，请先结束录音再朗读。')
          return true
        }
        if (latestTarget === undefined || latestTarget.sessionId === '') {
          event.preventDefault()
          event.stopPropagation()
          showHint('当前会话还没有可朗读的回复。')
          return true
        }
        event.preventDefault()
        event.stopPropagation()
        const active = runState()
        if (active.messageId !== '' && active.sessionId === latestTarget.sessionId) {
          stopReadAloud()
          return true
        }
        startReadAloud(latestTarget, [latestTarget])
        return true
      }

      const onKeyDown = (event) => {
        if (event.repeat === true) return
        takeTarget(event)
      }
      const onMouseDown = (event) => {
        takeTarget(event)
      }
      if (typeof window !== 'undefined' && typeof window.addEventListener === 'function') {
        window.addEventListener('keydown', onKeyDown, true)
        window.addEventListener('mousedown', onMouseDown, true)
        stopDispatcher = () => {
          window.removeEventListener('keydown', onKeyDown, true)
          window.removeEventListener('mousedown', onMouseDown, true)
        }
      }

      // 座位：详情页角标、朗读目标探针，以及这一行自己的配置页
      // （点「语音朗读快捷键」只显示朗读的设置）。宿主把 plugins.row.config 的 key
      // 约定成 `<bundle 包名>#<行 id>`，行 id 来自 cordis.patch.yml。
      const disposeSlots = ctx.inject(['slots'], (scope) => {
        const slots = scope.slots
        if (!slots || typeof slots.register !== 'function') {
          return undefined
        }
        const disposers = []
        const register = (slot, component, options) => {
          try {
            const dispose = slots.inject(slot, () => slots.register({ name: slot, ...options }, component))
            if (typeof dispose === 'function') disposers.push(dispose)
          } catch (error) { /* 座位不可用就少一块界面 */ }
        }
        register('plugins.row.config', RowConfigView, { key: ROW_CONFIG_KEY })
        register('plugins.detail.badge', Badge, { id: 'voice-read-aloud-badge' })
        register('conversation.composer.dock', ReadAloudHint, { id: 'voice-read-aloud-hint' })
        register('conversation.chat.assistant-actions', ReadAloudTargetProbe, { id: 'voice-hotkey-read-aloud-target', order: 30 })
        return () => {
          for (const dispose of disposers) {
            try { dispose() } catch (error) { /* 已失效 */ }
          }
        }
      })
      addCleanup(() => { if (typeof disposeSlots === 'function') disposeSlots() })

      // 配置表单：只绑自己的命名空间。
      const disposeForms = ctx.inject(['configForms'], (scope) => {
        const forms = scope.configForms
        if (!forms || typeof forms.get !== 'function') return undefined
        const describe = forms.describe()
        let boundNs
        let unbindForm
        let unbindDescribe
        const pull = () => {
          if (!activeForm) return
          let snap
          try { snap = activeForm.getSnapshot() } catch (error) { return }
          const text = resolveRaw(snap && snap.value ? snap.value.hotkey : '')
          ownBinding = text === '' ? null : (parseHotkey(text) === undefined ? null : parseHotkey(text))
          publishDiagnostics()
          describeConflict()
        }
        const sync = () => {
          const ns = pickOwnNamespace(forms)
          if (ns === boundNs) return
          if (unbindForm) unbindForm()
          unbindForm = undefined
          activeForm = undefined
          boundNs = undefined
          setSharedForm(undefined)
          ownBinding = null
          pullVoiceBinding(forms)
          if (!ns) {
            setConflictText('')
            return
          }
          const form = forms.get(ns)
          if (!form) return
          boundNs = ns
          activeForm = form
          setSharedForm(form)
          pull()
          if (typeof form.subscribe === 'function') unbindForm = form.subscribe(pull)
        }
        try { unbindDescribe = describe.subscribe(sync) } catch (error) { unbindDescribe = undefined }
        if (typeof describe.ensure === 'function') {
          try { void describe.ensure().catch(() => {}) } catch (error) { /* 忽略 */ }
        }
        sync()
        return () => {
          if (unbindForm) unbindForm()
          if (unbindDescribe) unbindDescribe()
        }
      })
      addCleanup(() => { if (typeof disposeForms === 'function') disposeForms() })

      // 快捷键目录：用于冲突提示与保存前校验。
      const disposeShortcuts = ctx.inject(['shortcuts'], (scope) => {
        shortcutService = scope.shortcuts
        describeConflict()
        return () => {
          shortcutService = undefined
          setConflictText('')
        }
      })
      addCleanup(() => { if (typeof disposeShortcuts === 'function') disposeShortcuts() })

      // 依赖检测：先把结论测一遍，再靠 internal/service 与窗口聚焦补测。
      measure()
      if (typeof ctx.on === 'function') {
        ctx.on('internal/service', () => { measure() })
      }
      const grace = setTimeout(() => {
        detection.settled = true
        publishDiagnostics()
        for (const listener of detectionListeners) {
          try { listener() } catch (error) { /* 静默忽略 */ }
        }
      }, GRACE_MS)
      addCleanup(() => clearTimeout(grace))
      if (typeof window !== 'undefined' && typeof window.addEventListener === 'function') {
        const remeasure = () => { measure() }
        window.addEventListener('focus', remeasure)
        addCleanup(() => window.removeEventListener('focus', remeasure))
        if (typeof document !== 'undefined' && typeof document.addEventListener === 'function') {
          document.addEventListener('visibilitychange', remeasure)
          addCleanup(() => document.removeEventListener('visibilitychange', remeasure))
        }
      }

      // 生命周期挂在 ctx.effect 上：Cordis 只看 effect 的返回值，apply 的返回值会被忽略。
      ctx.effect(() => cleanup)
      disposePreviousApply = cleanup
      return cleanup
    }

    return { apply }
  },
})
