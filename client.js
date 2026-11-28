window.__ModuleLoader__.load({
  id: '@shuning0128/dsh-voice-hotkey',
  factory(require) {
    const React = require('react')
    // Shell-provided design atoms (Button/Input exist since 0.2.1); fall back to
    // plain elements if an older shell does not share the package.
    let Primitives = {}
    try { Primitives = require('@deepseek-ai/dsh-client-ui-primitives') } catch (error) { Primitives = {} }
    // aria-label of the dictation control in every locale the voice-input plugin ships.
    const START = /^(开始录音|Start recording|Empezar a grabar|Commencer l'enregistrement|Starten Sie die Aufnahme|Начать запись|Comece a gravar|録音を開始)$/
    const STOP = /^(停止并识别|Stop and transcribe|Detener y transcribir|Arrêtez et transcrivez|Stoppen Sie und transkribieren Sie|Остановись и перепиши|Pare e transcreva|停止して文字起こし)$/
    const DEFAULT_HOTKEY = 'primary+F8'
    const ENTRY_IDS = ['voice-hotkey', 'include:voice-hotkey']
    const IS_MAC = /mac/iu.test(navigator.platform || '') || /mac os/iu.test(navigator.userAgent)
    // 桌面壳走 dsh-app:// 协议，浏览器里打开的 Web 版是 http(s)://；只有后者会
    // 被浏览器抢走一部分快捷键，所以规则按这个信号收窄。
    const IS_WEB = (() => {
      try {
        if (typeof location !== 'undefined' && location && typeof location.protocol === 'string') {
          return /^https?:$/iu.test(location.protocol)
        }
      } catch (error) { /* ignore */ }
      return false
    })()

    function findButton(pattern) {
      const buttons = document.querySelectorAll('button[aria-label]')
      for (const button of buttons) {
        const label = (button.getAttribute('aria-label') || '').trim()
        if (pattern.test(label)) return button
      }
      return undefined
    }

    // The voice plugin renders this row only while it is capturing or awaiting a transcript.
    function capturing() {
      return document.querySelector('[data-voice-activity]') !== null
    }

    // Returns undefined when the dictation control is not on screen.
    function toggle() {
      if (capturing()) {
        const stop = findButton(STOP)
        if (stop === undefined) return '找不到停止录音按钮'
        stop.click()
        return undefined
      }
      const start = findButton(START)
      if (start === undefined) return '语音输入按钮不可用'
      start.click()
      return undefined
    }

    // ---- 识别完成后自动发送 ---------------------------------------------------
    // 只在「这次录音是本插件触发的、并且真的走完了 transcribing」时才发送：
    // 录音取消、转写为空、草稿被改动导致插入失败，都不会发。
    const SEND_LABEL = /^(发送消息|排队发送|插话发送|Send message|Send the message|Queue message|Steer|送信|Senden|Enviar|Enviar mensagem|Invia|Отправить)/iu
    let autoSend = false
    let autoSendDelaySeconds = 0
    let autoSession
    let autoSendTimer
    let dictationWatcher
    let pendingAutoSend = false

    // 延时秒数由用户自己填：0 = 立即发送，上限 MAX_AUTO_SEND_DELAY 秒。
    const MAX_AUTO_SEND_DELAY = 600
    function clampDelay(value) {
      const number = typeof value === 'number' && Number.isFinite(value) ? Math.round(value) : 0
      return number < 0 ? 0 : number > MAX_AUTO_SEND_DELAY ? MAX_AUTO_SEND_DELAY : number
    }

    // 合成键盘事件在没有 KeyboardEvent 的环境里退化成普通对象，方便单测。
    function makeEnterEvent() {
      const init = { key: 'Enter', code: 'Enter', keyCode: 13, which: 13, bubbles: true, cancelable: true }
      try { return new KeyboardEvent('keydown', init) } catch (error) { return { type: 'keydown', ...init } }
    }

    function composerEditor() {
      const nodes = document.querySelectorAll('[contenteditable="true"]')
      for (let at = nodes.length - 1; at >= 0; at -= 1) {
        const node = nodes[at]
        if (node && typeof node.dispatchEvent === 'function') return node
      }
      return undefined
    }

    // 先走回车（和用户按回车完全同一条路径：会自动处理发送/排队/插话三种模式），
    // 编辑器找不到时退化成点发送按钮。
    function sendDraft() {
      const editor = composerEditor()
      if (editor !== undefined) {
        try { if (typeof editor.focus === 'function') editor.focus() } catch (error) { /* ignore */ }
        editor.dispatchEvent(makeEnterEvent())
        return true
      }
      const buttons = document.querySelectorAll('button[aria-label]')
      for (const button of buttons) {
        const label = (button.getAttribute('aria-label') || '').trim()
        if (SEND_LABEL.test(label)) { button.click(); return true }
      }
      console.warn('[voice-hotkey] 自动发送：找不到输入框或发送按钮')
      return false
    }

    function stopWatching() {
      if (dictationWatcher !== undefined) { clearInterval(dictationWatcher); dictationWatcher = undefined }
      autoSession = undefined
    }

    function scheduleAutoSend() {
      if (!autoSend || autoSendTimer !== undefined) return
      const seconds = autoSendDelaySeconds
      // 记下此刻的输入框：延时期间如果换了会话/页面，原来的节点会被摘掉，
      // 这时宁可不发，也不能把这次识别发到别处去。
      const target = composerEditor()
      if (seconds <= 0) {
        autoSendTimer = setTimeout(() => {
          autoSendTimer = undefined
          clearHint()
          if (target !== undefined && target.isConnected === false) return
          sendDraft()
        }, 60)
      } else {
        pendingAutoSend = true
        showHint('将在 ' + seconds + ' 秒后自动发送，按 Esc 取消。', 'autosend')
        autoSendTimer = setTimeout(() => {
          autoSendTimer = undefined
          if (!pendingAutoSend) return
          pendingAutoSend = false
          clearHint()
          if (target !== undefined && target.isConnected === false) return
          sendDraft()
        }, seconds * 1000)
      }
      if (autoSendTimer && typeof autoSendTimer.unref === 'function') autoSendTimer.unref()
    }

    // 取消一次待发：Esc 或插件卸载时调用，只影响「还没发出去」的那一次。
    function cancelAutoSend(announce) {
      if (autoSession !== undefined) autoSession.cancelled = true
      if (autoSendTimer !== undefined) { clearTimeout(autoSendTimer); autoSendTimer = undefined }
      if (pendingAutoSend) {
        pendingAutoSend = false
        clearHint()
        if (announce) showHint('已取消自动发送。', 'autosend')
      }
    }

    // 一次由本插件发起的录音：记录下来，等它变成 idle（整行消失）再决定发不发。
    function watchDictation() {
      if (dictationWatcher !== undefined) { clearInterval(dictationWatcher); dictationWatcher = undefined }
      const session = { sawTranscribing: false, cancelled: false }
      autoSession = session
      dictationWatcher = setInterval(() => {
        if (autoSession !== session) return
        const row = document.querySelector('[data-voice-activity]')
        if (row === null) {
          stopWatching()
          if (session.cancelled || !session.sawTranscribing || !autoSend) return
          scheduleAutoSend()
          return
        }
        const phase = row.getAttribute('data-voice-activity')
        if (phase === 'transcribing') session.sawTranscribing = true
      }, 100)
      if (dictationWatcher && typeof dictationWatcher.unref === 'function') dictationWatcher.unref()
    }

    // Keys without a printable character report a name in `event.key` ('ArrowUp',
    // 'PageDown', ' '). Users may type that name or a short alias.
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
    const NAMED_LABELS = {
      ArrowUp: '↑', ArrowDown: '↓', ArrowLeft: '←', ArrowRight: '→',
      PageUp: 'PgUp', PageDown: 'PgDn', Insert: 'Ins', Delete: 'Del',
      Backspace: 'Backspace', Tab: 'Tab', Enter: 'Enter', ' ': 'Space',
    }
    // Printable ASCII that is neither a letter nor a digit: the only keys that
    // may be used without a modifier.
    const SYMBOL_KEY = /^[!-/:-@[-`{-~]$/u
    // What `event.key` becomes when Shift is held for those symbols (US layout).
    const SHIFTED = {
      '`': '~', '-': '_', '=': '+', '[': '{', ']': '}', '\\': '|',
      ';': ':', "'": '"', ',': '<', '.': '>', '/': '?',
    }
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
    }
    const NUMPAD_LABELS = {
      Numpad0: 'Num0', Numpad1: 'Num1', Numpad2: 'Num2', Numpad3: 'Num3', Numpad4: 'Num4',
      Numpad5: 'Num5', Numpad6: 'Num6', Numpad7: 'Num7', Numpad8: 'Num8', Numpad9: 'Num9',
      NumpadAdd: 'Num+', NumpadSubtract: 'Num-', NumpadMultiply: 'Num*',
      NumpadDivide: 'Num/', NumpadDecimal: 'Num.',
    }
    // 浏览器自己吃掉的组合：网页里 preventDefault 拦不住（关标签页、切标签页、
    // 刷新、开发者工具、缩放等）。桌面壳不受这些限制，只在 Web 上拒绝。
    const BROWSER_RESERVED = new Set([
      'w', 'shift+w', 't', 'shift+t', 'n', 'shift+n',
      'tab', 'shift+tab', 'pageup', 'pagedown',
      'l', 'r', 'shift+r', 'f', 'p', 's', 'o', 'j', 'u', 'd', 'h', 'e', 'k', 'g', 'i',
      'shift+i', 'shift+j', 'shift+c',
      'f4', 'f5', 'f11', 'f12',
      '=', '-', '0', 'shift+=',
      '1', '2', '3', '4', '5', '6', '7', '8', '9',
    ])
    // 鼠标按键：DOM 的 mousedown 用 button 序号（0 左 1 中 2 右 3 后退 4 前进）。
    // 留成一张表，以后要加别的输入源（数位板、遥控器）也在这里登记即可。
    const MOUSE_KEYS = {
      mouse1: 0, mouse2: 1, mouse3: 2, mouse4: 3, mouse5: 4,
      m1: 0, m2: 1,
      left: 0, middle: 1, right: 2, back: 3, forward: 4,
    }
    const MOUSE_LABELS = { 0: 'Mouse1', 1: 'Mouse2', 2: 'Mouse3', 3: 'Mouse4', 4: 'Mouse5' }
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
        if (/^num[0-9]$/u.test(alias) || code === 'NumpadAdd' || code === 'NumpadSubtract'
          || code === 'NumpadMultiply' || code === 'NumpadDivide' || code === 'NumpadDecimal') {
          if (table[code] === undefined) table[code] = alias
        }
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
     * Parse a hotkey string like 'primary+F8' / 'ctrl+alt+F8' / 'meta+shift+D' / '/'.
     * 'primary' means Command on macOS and Control elsewhere.
     * Returns `{ binding }` or `{ error }` — the error is shown verbatim in the form.
     */
    function parseHotkeyDetailed(text) {
      if (typeof text !== 'string') return { error: '键位必须是文本' }
      // 空值是有意义的：表示不绑定任何键（网页版的默认状态）。
      if (text.trim() === '') return { binding: null }
      // 「num+」本身带加号，会撞上分隔符，先换成不含 + 的写法。
      const source = text
        .replace(/num\+/giu, 'numadd')
        .replace(/num-/giu, 'numsub')
        .replace(/num\*/giu, 'nummul')
        .replace(/num\//giu, 'numdiv')
        .replace(/num\./giu, 'numdot')
      const parts = source.split('+').map((part) => part.trim().toLowerCase()).filter(Boolean)
      if (parts.length === 0) return { error: '键位不能为空' }
      const binding = { key: '', ctrl: false, meta: false, alt: false, shift: false }
      for (const part of parts) {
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
        else if (/^[a-z0-9]$/u.test(part)) binding.key = part
        else if (part.length === 1 && SYMBOL_KEY.test(part)) binding.key = part
        else return { error: '看不懂这个按键：' + part }
      }
      if (binding.key === '' && binding.code === undefined && binding.mouse === undefined) {
        return { error: '缺少按键，例如 ' + DEFAULT_INPUT }
      }
      // 每个键位都必须带 Ctrl / Alt / ⌘：Shift 单独当修饰键只会命中正常打字（Shift+字母、
      // Shift+符号），而裸按功能键或符号键也会和编辑器、浏览器自带行为撞车。
      // 例外是鼠标侧键（4 后退 / 5 前进）：它们平时什么都不做，单按没有冲突。
      const sideButton = binding.mouse !== undefined && binding.mouse >= 3
      if (!sideButton && !(binding.ctrl || binding.meta || binding.alt)) {
        return { error: '键位必须带 Ctrl、Alt 或 ⌘；Shift 不算，光按会和打字/快捷键冲突（鼠标侧键可以单按）' }
      }
      if (IS_WEB) {
        const reserved = browserReserved(binding)
        if (reserved !== undefined) {
          return { error: '这是浏览器自己保留的组合（' + reserved + '），网页里绑它不会生效。桌面端不受此限。' }
        }
      }
      return { binding }
    }

    function parseHotkey(text) {
      const parsed = parseHotkeyDetailed(text)
      return parsed.error === undefined ? parsed.binding : null
    }

    // Returns a human hint when the binding collides with a combo the browser keeps
    // for itself. Ctrl and Cmd carry the same actions; Alt alone is mostly free
    // (Alt+F4 closes the window at the OS level, so that one is listed too).
    function browserReserved(binding) {
      if (binding.code !== undefined || binding.mouse !== undefined) return undefined
      const base = binding.key.toLowerCase()
      const token = (binding.shift ? 'shift+' : '') + base
      const prettyKey = base.length === 1
        ? base.toUpperCase()
        : base.charAt(0).toUpperCase() + base.slice(1)
      if (binding.alt && !binding.ctrl && !binding.meta) {
        return base === 'f4' ? 'Alt+F4' : undefined
      }
      if (!binding.ctrl && !binding.meta) return undefined
      if (!BROWSER_RESERVED.has(token)) return undefined
      const mod = binding.ctrl ? 'Ctrl' : (IS_MAC ? '⌘' : 'Meta')
      return [mod, binding.shift ? 'Shift' : '', prettyKey].filter(Boolean).join('+')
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
      // With Shift held a symbol arrives shifted ('/' becomes '?'), so compare
      // against what the browser actually reports.
      const expected = binding.shift && SHIFTED[binding.key] !== undefined
        ? SHIFTED[binding.key]
        : binding.key
      const key = event.key.length === 1 ? event.key.toLowerCase() : event.key
      return key.toLowerCase() === expected.toLowerCase()
    }

    const BUNDLE_CONFIG_KEY = '@shuning0128/dsh-voice-hotkey'
    // What the default key is called on this client, instead of the abstract 'primary+F8'.
    const DEFAULT_INPUT = IS_MAC ? 'meta+F8' : 'ctrl+F8'
    // 所有平台都不设默认键位：键位由用户自己录一次，免得替用户猜一个撞车的组合。
    // 留空表示不绑定（功能停用，但也绝不抢键）。
    const PLATFORM_DEFAULT_RAW = ''
    const resolveRaw = (text) => (typeof text === 'string' && text.trim() !== '' ? text : PLATFORM_DEFAULT_RAW)
    const SETUP_TEXT = '尚未设置快捷键，语音输入快捷键暂不可用。请点击下方输入框，按下所需的组合（支持鼠标侧键），然后点击「保存」。'
    const PLATFORM_NOTICE = IS_WEB
      ? '目前没有绑定快捷键，网页版默认也不绑定：浏览器自身占用了大量组合键（如 Ctrl+W、Ctrl+T、Ctrl+Tab、F5、F11、F12 等），默认绑一个很容易冲突。需要的话，点上方输入框重新录制一个组合键并保存。'
      : '目前没有绑定快捷键。点上方输入框录制一个组合键并保存，之后就会生效。'

    // The dictation UI lives in this bundle. Its browser half mounts a Remote
    // namespace service, and that service is the only client-side proof that the
    // button really loaded: it appears only when the plugin's client half ran.
    const DEPENDENCY_SERVICE = 'remote.speech'

    // ---- 依赖监测模块 ---------------------------------------------------------
    // 语音插件能不能用，只由这里判断。界面（红字、红标、启用提示）、快捷键门控
    // 和诊断都读同一份状态，不再各读各的。
    //
    // 判定依据是语音插件挂出来的客户端服务在不在，而不是页面上有没有麦克风按钮：
    // 按钮会随会话视图变化，服务只随插件启停变化。
    const GRACE_MS = 3000
    const POLL_MS = 1500
    const IDLE_STATE = { ready: undefined, settled: false, changes: 0, since: 0, reason: 'probe' }

    function createDependencyMonitor(ctx) {
      // ready: undefined = 尚未判定，true = 可用，false = 不可用。
      // settled: 宽限期结束后才置位；置位前界面不报缺失，避免依赖稍后才挂载时闪一下红字。
      const state = { ready: undefined, settled: false, changes: 0, since: 0, reason: 'probe' }
      const listeners = new Set()
      const emit = () => {
        for (const listener of listeners) listener()
      }
      const read = () => {
        try {
          return ctx.get(DEPENDENCY_SERVICE) !== undefined
        } catch (error) {
          return false
        }
      }
      const measure = (reason) => {
        const ready = read()
        if (ready === state.ready) return false
        state.ready = ready
        state.changes += 1
        state.since = Date.now()
        state.reason = reason
        emit()
        return true
      }
      return {
        state,
        snapshot: () => state,
        subscribe(listener) {
          listeners.add(listener)
          return () => { listeners.delete(listener) }
        },
        // 快捷键这种同步判断直接读服务，不读快照：服务刚挂上就能用，不等下一次采样。
        available: () => read(),
        start() {
          measure('probe')
          // 宽限期：语音客户端可能比本插件晚挂载，这段时间里先不下结论。
          const timer = setTimeout(() => {
            state.settled = true
            measure('probe')
            emit()
          }, GRACE_MS)
          // Cordis 在服务挂载/撤下时会发这个事件，是快路径；轮询是兜底，
          // 因为语音客户端在本插件之后挂载时不一定有我们能收到的事件。
          let off
          try {
            off = ctx.on('internal/service', (name) => {
              if (name === DEPENDENCY_SERVICE) measure('event')
            })
          } catch (error) {
            off = undefined
          }
          const poll = setInterval(() => measure('poll'), POLL_MS)
          // Node-only safety net for headless tests; a no-op in the browser.
          if (poll && typeof poll.unref === 'function') poll.unref()
          return () => {
            clearTimeout(timer)
            clearInterval(poll)
            if (typeof off === 'function') off()
          }
        },
      }
    }

    // apply() 创建，组件通过 useDependency 订阅同一实例。
    let monitor
    // apply() 写入，供弹窗查询语音插件的安装/启用状态（拿不到时静默降级）。
    let appCtx
    function useDependency() {
      const [, bump] = React.useReducer((x) => x + 1, 0)
      React.useEffect(() => (monitor ? monitor.subscribe(bump) : undefined), [])
      return monitor ? monitor.state : IDLE_STATE
    }

    // 快捷键按下但语音插件不在时，往输入框下面说一句话；几秒后自己消失。
    // 只做提示，不改任何状态。
    const HINT_MS = 20000
    let hintText = null
    // 提示有两种来源：缺依赖（要带按钮、挂在输入框下面）和自动发送倒计时（纯文字）。
    // ComposerHint 只渲染前者，倒计时只借同一个通道显示文字。
    let hintKind = 'dependency'
    let hintTimer
    // 录制键位时，插件自己的触发逻辑要让路，否则按下的组合会同时去开关录音。
    let recordingHotkey = false
    const hintListeners = new Set()
    function emitHint() {
      for (const listener of hintListeners) {
        try {
          listener()
        } catch (error) {
          /* ignore */
        }
      }
    }
    function showHint(text, kind) {
      hintText = text
      hintKind = kind === 'autosend' ? 'autosend' : 'dependency'
      emitHint()
      if (hintTimer) clearTimeout(hintTimer)
      hintTimer = setTimeout(() => {
        hintTimer = undefined
        hintText = null
        emitHint()
      }, HINT_MS)
      if (hintTimer && typeof hintTimer.unref === 'function') hintTimer.unref()
    }
    function clearHint() {
      if (hintText === null) return
      hintText = null
      hintKind = 'dependency'
      if (hintTimer) {
        clearTimeout(hintTimer)
        hintTimer = undefined
      }
      emitHint()
    }
    function useHintKind() {
      const [, bump] = React.useReducer((x) => x + 1, 0)
      React.useEffect(() => {
        hintListeners.add(bump)
        return () => hintListeners.delete(bump)
      }, [])
      return hintKind
    }
    function useHint() {
      const [, bump] = React.useReducer((x) => x + 1, 0)
      React.useEffect(() => {
        hintListeners.add(bump)
        return () => hintListeners.delete(bump)
      }, [])
      return hintText
    }

    // 输入框工具栏里常驻的键位标签：证明本插件确实在跑。
    let hotkeyLabel = '未绑定'
    const labelListeners = new Set()
    function setHotkeyLabel(next) {
      if (typeof next !== 'string' || next === hotkeyLabel) return
      hotkeyLabel = next
      for (const listener of labelListeners) {
        try {
          listener()
        } catch (error) {
          /* ignore */
        }
      }
    }
    function useHotkeyLabel() {
      const [, bump] = React.useReducer((x) => x + 1, 0)
      React.useEffect(() => {
        labelListeners.add(bump)
        return () => labelListeners.delete(bump)
      }, [])
      return hotkeyLabel
    }

    /**
     * 语音插件到底是「没装」还是「装了没开」。
     * 靠客户端的 pluginManager 远程接口读组合包清单；没有权限、接口缺方法或
     * 调用失败时一律回 'unknown'，界面只会说「不可用」，不会瞎猜。
     */
    /**
     * The plugin-manager namespace, read optionally: the gateway publishes each
     * namespace as the child service `remote.<namespace>`, so read that name and
     * fall back to the property the gateway object exposes. Undefined means the
     * surface is not mounted for this page at all.
     */
    function pluginManager() {
      try {
        const direct = appCtx && appCtx.get('remote.pluginManager')
        if (direct) return direct
      } catch (error) {
        /* fall through */
      }
      try {
        const remote = appCtx && appCtx.get('remote')
        return remote && remote.pluginManager
      } catch (error) {
        return undefined
      }
    }
    /** Unary gateway calls resolve to `{ ok: true, value }` / `{ ok: false, error }`. */
    function unwrap(result) {
      if (result && result.ok === true) return { ok: true, value: result.value }
      const error = result && result.error
      const message = error && (error.message || error.code) ? (error.message || error.code) : '没有响应'
      return { ok: false, error: message }
    }
    async function readBundleState() {
      const manager = pluginManager()
      if (!manager || typeof manager.listBundles !== 'function') return { kind: 'unknown', reason: 'no-manager' }
      let answered
      try {
        answered = unwrap(await manager.listBundles())
      } catch (error) {
        return { kind: 'unknown', reason: String((error && error.message) || error) }
      }
      if (!answered.ok) return { kind: 'unknown', reason: answered.error }
      const bundles = Array.isArray(answered.value) ? answered.value : []
      const bundle = bundles.find((item) => item && item.name === DEPENDENCY_LABEL)
      if (bundle === undefined) return { kind: 'unknown', reason: 'not-listed' }
      // `installed` only says whether the *profile* declares the dependency; a bundle
      // shipped with the installation reports installed:false and is still right there.
      // Real absence is `availability === 'missing'`.
      if (bundle.availability === 'missing') return { kind: 'missing', reason: '' }
      if (bundle.enabled === false) return { kind: 'off', reason: '' }
      return { kind: 'unknown', reason: 'listed-but-unclear' }
    }
    async function setBundleEnabled(enabled) {
      const manager = pluginManager()
      if (!manager || typeof manager.setBundleEnabled !== 'function') return { ok: false, error: '没有可用的插件管理接口' }
      try {
        const answered = unwrap(await manager.setBundleEnabled(DEPENDENCY_LABEL, enabled))
        return answered.ok ? { ok: true } : { ok: false, error: answered.error }
      } catch (error) {
        return { ok: false, error: String((error && error.message) || error) }
      }
    }

    /**
     * 语音插件到底是「没装」还是「装了没开」。查不到就回 'unknown'，界面只说
     * 「不可用」，不瞎猜。`tick` 变化会让它重查一次。
     */
    function useVoicePluginState(active, tick) {
      const [state, setState] = React.useState({ kind: 'checking', reason: '' })
      React.useEffect(() => {
        if (active !== true) return undefined
        let live = true
        readBundleState().then((next) => {
          if (live) setState(next)
        })
        return () => { live = false }
      }, [active, tick])
      return state
    }
    // 可选读取，不形成硬注入等待；未挂载时返回 false 而不是抛错。
    function hasVoiceDependency(ctx) {
      try {
        return ctx.get(DEPENDENCY_SERVICE) !== undefined
      } catch (error) {
        return false
      }
    }
    const DANGER = 'var(--dsw-alias-state-error-primary, #e5484d)'
    const DEPENDENCY_LABEL = '@deepseek-ai/dsh-experimental-voice-input-bundle'
    const MISSING_TEXT = '语音插件未启用，本插件已停用。请在插件列表中启用「语音输入」。'
    // 按快捷键时输入框下面那行提示；只说事实，不出现包名。
    const HINT_TEXT = '语音插件未启用，快捷键暂不可用。'
    const HINT_OFF_TEXT = '语音插件未启用。是否启用「语音输入」插件？'
    const HINT_MISSING_TEXT = '未安装语音插件。请复制包名，在「插件 → 添加插件」中安装。'
    const HINT_UNKNOWN_TEXT = '无法确认语音插件状态。请确认它已安装并启用。'
    // 弹窗正文按「没装 / 没开 / 说不准」三档，措辞都不出现包名。
    const ACTIVATION_TITLE = '语音输入不可用'
    const ACTIVATION_TEXT = {
      missing: '未安装语音插件。请复制下方包名，在「插件 → 添加插件」中安装。',
      off: '语音插件未启用。是否启用「语音输入」插件？',
      unknown: '无法确认语音插件状态。请确认它已安装并启用。',
      checking: '正在读取语音插件状态…',
    }

    // The bundle-level config slot passes no form, so share the configForms one
    // that apply() binds; the page reads and writes through this store.
    let sharedForm
    const formListeners = new Set()
    function setSharedForm(form) {
      sharedForm = form
      for (const listener of formListeners) listener()
    }
    function useSharedForm() {
      const [form, setForm] = React.useState(sharedForm)
      const [, bump] = React.useReducer((x) => x + 1, 0)
      React.useEffect(() => {
        const listener = () => { setForm(sharedForm); bump() }
        formListeners.add(listener)
        listener()
        return () => { formListeners.delete(listener) }
      }, [])
      React.useEffect(() => {
        if (!form || typeof form.subscribe !== 'function') return undefined
        return form.subscribe(bump)
      }, [form])
      return form
    }

    // Show the stored default in this platform's own words; custom values pass through.
    function friendlyText(text) {
      if (typeof text !== 'string' || text.trim() === '') return ''
      return text === DEFAULT_HOTKEY ? DEFAULT_INPUT : text
    }

    /** Rendered directly on the plugin's detail page via `plugins.bundle.config`. */
    function ConfigView() {
      return React.createElement(ConfigPage)
    }

    function ConfigPage() {
      const form = useSharedForm()
      const dep = useDependency()
      let snap
      try { snap = form ? form.getSnapshot() : undefined } catch (error) { snap = undefined }
      const raw = resolveRaw(snap && snap.value ? snap.value.hotkey : undefined)
      // 「设为默认」把当前键位记进配置里的 defaultHotkey；「恢复默认」读它。
      // 新安装没有这个值，所以初始仍然是未绑定。
      const savedDefault = snap && snap.value && typeof snap.value.defaultHotkey === 'string'
        ? snap.value.defaultHotkey
        : ''
      // 默认键位按同一套写法显示（mouse4 → Mouse4），存的是原始字符串。
      const savedDefaultBinding = friendlyText(savedDefault) === DEFAULT_INPUT ? parseHotkey(DEFAULT_HOTKEY) : parseHotkey(savedDefault)
      const defaultLabel = savedDefault === '' ? '' : (savedDefaultBinding ? displayHotkey(savedDefaultBinding) : savedDefault)
      const current = friendlyText(raw)
      const effective = parseHotkey(raw)
      const [text, setText] = React.useState(current)
      const [state, setState] = React.useState('')
      const [recording, setRecording] = React.useState(false)
      const [delayText, setDelayText] = React.useState(String(clampDelay(snap && snap.value ? snap.value.autoSendDelay : 0)))
      const savedDelay = clampDelay(snap && snap.value ? snap.value.autoSendDelay : 0)
      React.useEffect(() => { setDelayText(String(savedDelay)) }, [savedDelay])
      // 延时框每次按键都写配置会产生一串写入请求（0 → 06 → 060）：攒 400ms 再落盘，
      // 失焦时立即补写一次，看到的结果一样但请求少得多。
      const delayCommit = React.useState(() => ({ timer: undefined }))[0]
      React.useEffect(() => () => {
        if (delayCommit.timer !== undefined) clearTimeout(delayCommit.timer)
      }, [delayCommit])
      const commitDelaySoon = (seconds) => {
        if (delayCommit.timer !== undefined) clearTimeout(delayCommit.timer)
        delayCommit.timer = setTimeout(() => {
          delayCommit.timer = undefined
          void setAutoSendOptions('autoSendDelay', seconds)
        }, 400)
        if (delayCommit.timer && typeof delayCommit.timer.unref === 'function') delayCommit.timer.unref()
      }
      React.useEffect(() => { setText(current) }, [current])
      // 光标放进输入框就等于在录制：直接按想要的组合即可，不用背写法，也不用点按钮。
      // 左右键单击放行，免得点保存/取消时被自己吞掉；Esc 取消本次录制。
      React.useEffect(() => {
        if (!recording) return undefined
        const accept = (raw, isMouse) => {
          const parsed = parseHotkeyDetailed(raw)
          if (parsed.error !== undefined) {
            setState('无法使用：' + parsed.error)
            return
          }
          setText(raw)
          setState('已记下 ' + displayHotkey(parsed.binding) + '，点「保存」生效。')
          // 记下一个合法组合就停止录制，否则 Tab/Enter 也会被当成按键吞掉，
          // 用户没法用键盘走到「保存」。
          setRecording(false)
        }
        const onKey = (event) => {
          event.preventDefault()
          event.stopPropagation()
          if (event.key === 'Escape') {
            setText(current)
            setState('已取消')
            return
          }
          const raw = eventToHotkey(event, false)
          if (raw === undefined) {
            setState('这个键不能用作快捷键')
            return
          }
          accept(raw, false)
        }
        const onMouse = (event) => {
          // 裸左键留给界面自己用（取消、切页）。
          if (event.button === 0 && !event.ctrlKey && !event.altKey && !event.metaKey && !event.shiftKey) return
          event.preventDefault()
          event.stopPropagation()
          const raw = eventToHotkey(event, true)
          if (raw === undefined) {
            setState('这个鼠标键不能用作快捷键')
            return
          }
          accept(raw, true)
        }
        recordingHotkey = true
        window.addEventListener('keydown', onKey, true)
        window.addEventListener('mousedown', onMouse, true)
        return () => {
          recordingHotkey = false
          window.removeEventListener('keydown', onKey, true)
          window.removeEventListener('mousedown', onMouse, true)
        }
      }, [recording])
      if (!form) return React.createElement('p', null, '配置尚未就绪，请稍后刷新。')
      const save = async () => {
        const parsed = parseHotkeyDetailed(text)
        if (parsed.error !== undefined) {
          setState('无法使用：' + parsed.error)
          return
        }
        setState('保存中…')
        const ok = await form.mutate([{ op: 'set', path: ['hotkey'], value: text }], snap && snap.revision)
        setState(ok ? '已保存，立即生效。' : '保存失败，请重试。')
      }
      const reset = async () => {
        setState('保存中…')
        const parsed = parseHotkeyDetailed(savedDefault)
        const value = parsed.error !== undefined || parsed.binding === null ? '' : savedDefault
        const ok = await form.mutate([{ op: 'set', path: ['hotkey'], value }], snap && snap.revision)
        setText(value === '' ? '' : friendlyText(value))
        setState(ok
          ? (value === '' ? '已清空：无默认键位，当前未绑定。' : '已恢复默认键位，立即生效。')
          : '保存失败，请重试。')
      }
      const setAutoSendOptions = async (key, value) => {
        const ok = await form.mutate([{ op: 'set', path: [key], value }], snap && snap.revision)
        setState(ok ? '已保存，立即生效。' : '保存失败，请重试。')
      }
      const setAsDefault = async () => {
        const parsed = parseHotkeyDetailed(text)
        if (parsed.error !== undefined || parsed.binding === null) {
          setState('请先录制一个可用的键位，再设为默认。')
          return
        }
        setState('保存中…')
        const ok = await form.mutate([{ op: 'set', path: ['defaultHotkey'], value: text }], snap && snap.revision)
        setState(ok ? '已设为默认键位；「恢复默认」会回到它。' : '保存失败，请重试。')
      }
      const inputProps = {
        value: text,
        readOnly: true,
        onChange: () => {},
        onFocus: () => {
          setRecording(true)
          setState('按下所需组合（Esc 取消）')
        },
        onBlur: () => setRecording(false),
        spellCheck: false,
        title: '点击后按下所需组合',
        style: { width: '240px', fontFamily: 'monospace', marginRight: '8px', cursor: 'pointer' },
      }
      const input = Primitives.Input
        ? React.createElement(Primitives.Input, inputProps)
        : React.createElement('input', {
          ...inputProps,
          style: {
            ...inputProps.style, padding: '6px 10px', borderRadius: '6px',
            border: '1px solid var(--dsh-border, #555)', background: 'transparent', color: 'inherit',
          },
        })
      const button = (label, onClick, variant) => {
        if (Primitives.Button) {
          return React.createElement(Primitives.Button, {
            variant: variant || 'outline', size: 'md', onClick,
            style: { marginRight: '8px' },
          }, label)
        }
        return React.createElement('button', {
          type: 'button', onClick,
          style: {
            padding: '6px 14px', borderRadius: '6px', cursor: 'pointer',
            border: '1px solid var(--dsh-border, #555)', background: 'transparent', color: 'inherit',
            marginRight: '8px',
          },
        }, label)
      }
      // 自动发送：默认关闭。延时发送期间按 Esc 能取消，文案里写明。
      const autoSendOn = Boolean(snap && snap.value && snap.value.autoSend === true)
      const autoSendDelay = clampDelay(snap && snap.value ? snap.value.autoSendDelay : 0)
      const autoSendBlock = React.createElement('div', {
        style: {
          marginTop: '14px', padding: '10px 12px', borderRadius: '8px',
          border: '1px solid var(--dsw-alias-border-l2, rgba(127, 127, 127, 0.25))',
          fontSize: '13px',
        },
      },
        React.createElement('label', {
          style: { display: 'flex', alignItems: 'center', gap: '8px', cursor: 'pointer' },
        },
          React.createElement('input', {
            type: 'checkbox',
            checked: autoSendOn,
            onChange: (event) => { void setAutoSendOptions('autoSend', event.target.checked) },
          }),
          '识别完成后自动发送'),
        autoSendOn
          ? React.createElement('div', {
            style: { marginTop: '8px', display: 'flex', alignItems: 'center', gap: '8px' },
          },
            '延时：',
            React.createElement('input', {
              type: 'number',
              min: 0,
              max: MAX_AUTO_SEND_DELAY,
              step: 1,
              value: delayText,
              'aria-label': '自动发送延时秒数',
              onChange: (event) => {
                const next = event.target.value
                setDelayText(next)
                const parsed = Number(next)
                // 能解析就先排队落盘；清空或非法时只改输入框，保留上一次有效的秒数。
                if (next.trim() !== '' && Number.isFinite(parsed)) {
                  commitDelaySoon(Math.min(MAX_AUTO_SEND_DELAY, Math.max(0, Math.round(parsed))))
                }
              },
              onBlur: () => {
                if (delayCommit.timer !== undefined) { clearTimeout(delayCommit.timer); delayCommit.timer = undefined }
                const parsed = Number(delayText)
                if (delayText.trim() === '' || !Number.isFinite(parsed)) {
                  setDelayText(String(autoSendDelay))
                  return
                }
                const clamped = clampDelay(parsed)
                setDelayText(String(clamped))
                if (clamped !== autoSendDelay) void setAutoSendOptions('autoSendDelay', clamped)
              },
              style: { width: '90px', padding: '4px 8px', borderRadius: '6px' },
            }),
            '秒（0 = 立即发送，最长 ' + MAX_AUTO_SEND_DELAY + ' 秒）')
          : null,
        React.createElement('p', {
          style: { margin: '8px 0 0', fontSize: '12px', lineHeight: 1.6, opacity: 0.75 },
        }, autoSendOn
          ? (autoSendDelay > 0
            ? '识别完成 ' + autoSendDelay + ' 秒后自动发送；延时期间按 Esc 可取消本次发送。录音被取消、未识别出文本、或因草稿变动导致插入失败时不发送。'
            : '识别完成后立即发送。录音被取消、未识别出文本、或因草稿变动导致插入失败时不发送。')
          : '未勾选时，识别结果仅插入输入框，发送由用户按下回车决定。'),
      )
      return React.createElement('div', null,
        dep.settled && dep.ready === false
          ? React.createElement('p', {
            role: 'alert',
            style: { margin: '0 0 8px', color: DANGER },
          }, MISSING_TEXT)
          : null,
        React.createElement('p', { style: { margin: '0 0 8px' } },
          '按一次开始录音，再次按下停止并识别。保存后立即生效，无需重启。'),
        React.createElement('p', { style: { margin: '0 0 8px' } },
          '当前生效：', React.createElement('code', null,
            effective !== null && effective !== undefined
              ? displayHotkey(effective)
              : (raw === '' ? '未绑定（已停用）' : '(无效)'))),
        React.createElement('p', { style: { margin: '0 0 8px', opacity: 0.85 } },
          '默认键位：', React.createElement('code', null, defaultLabel === '' ? '未设置' : defaultLabel)),
        React.createElement('div', null, input, button('保存', save),
          button('设为默认', setAsDefault), button('恢复默认', reset)),
        autoSendBlock,
        raw === ''
          ? React.createElement('p', {
            role: 'note',
            style: { margin: '12px 0 0', padding: '10px 12px', borderRadius: '8px', fontSize: '13px', lineHeight: 1.6, background: 'var(--dsw-alias-bg-layer-1, rgba(127,127,127,0.12))', color: 'var(--dsw-alias-label-secondary, #9aa0a6)' },
          }, PLATFORM_NOTICE)
          : null,
        React.createElement('p', { style: { opacity: 0.7, fontSize: '12px', margin: '8px 0 0' } },
          '点击输入框后按下所需组合（支持鼠标键）；Esc 取消录制，点击「保存」后生效。留空表示不绑定。'
          + '写法为修饰键加一个按键，以 + 连接；修饰键：' + (IS_MAC ? 'meta（⌘）、ctrl、alt（⌥）、shift' : 'ctrl、alt、shift、meta')
          + '，其中每个键位必须包含 ctrl、alt 或 meta 之一（Shift 仅作叠加）。'
          + '可用按键：F1–F12、字母、数字、符号键、方向键、Home/End、PgUp/PgDn、Ins/Del、空格、Tab、Enter；'
          + '小键盘写 num1–num0、num+ num- num* num/ num.；'
          + '鼠标写 mouse1–mouse5（1 左、2 中、3 右、4 后退、5 前进，亦可写 middle/back/forward），其中 mouse4、mouse5 可单独使用，其余需配修饰键；'
          + (IS_WEB ? '网页版另拒绝浏览器保留的组合（如 Ctrl+W、Ctrl+T、Ctrl+Tab、F5、F11、F12）。' : '')
          + (IS_WEB ? '' : '本机不预置默认键位，首次使用需自行设置；「设为默认」保存的键位，可由「恢复默认」回退。')),
        state === '' ? null : React.createElement('p', { style: { margin: '8px 0 0' } }, state),
      )
    }

    /**
     * Rendered by the plugin list right after the user enables this bundle.
     * It shows a dialog only when the probe has settled on "missing": while the
     * probe is pending or the dictation plugin is fine, nothing appears.
     */
    function ActivationNotice(props) {
      const dep = useDependency()
      const missing = dep.settled && dep.ready === false
      const [tick, setTick] = React.useState(0)
      const [busy, setBusy] = React.useState(false)
      const [failure, setFailure] = React.useState('')
      const state = useVoicePluginState(missing, tick)
      const kind = state.kind
      const [closed, setClosed] = React.useState(false)
      const [copied, setCopied] = React.useState(false)
      // 键位还没设时，同一个插槽换成「先设一个键」的引导框（软引导：可以稍后再说）。
      const label = useHotkeyLabel()
      const unbound = label === '未绑定' && dep.settled && dep.ready !== false
      const [setupClosed, setSetupClosed] = React.useState(false)
      const [pending, setPending] = React.useState('')
      const [setupNote, setSetupNote] = React.useState('')
      const [setupBusy, setSetupBusy] = React.useState(false)
      const [listening, setListening] = React.useState(false)
      React.useEffect(() => {
        if (!listening) return undefined
        const accept = (raw) => {
          const parsed = parseHotkeyDetailed(raw)
          if (parsed.error !== undefined || parsed.binding === null) {
            setSetupNote('无法使用：' + (parsed.error || '请按一个可用按键'))
            return
          }
          setPending(raw)
          setSetupNote('已记下 ' + displayHotkey(parsed.binding) + '，点「保存」生效。')
        }
        const onKey = (event) => {
          event.preventDefault()
          event.stopPropagation()
          if (event.key === 'Escape') {
            setPending('')
            setSetupNote('已取消')
            return
          }
          const raw = eventToHotkey(event, false)
          if (raw === undefined) {
            setSetupNote('这个键不能用作快捷键')
            return
          }
          accept(raw)
        }
        const onMouse = (event) => {
          if (event.button === 0 && !event.ctrlKey && !event.altKey && !event.metaKey && !event.shiftKey) return
          event.preventDefault()
          event.stopPropagation()
          const raw = eventToHotkey(event, true)
          if (raw === undefined) {
            setSetupNote('这个鼠标键不能用作快捷键')
            return
          }
          accept(raw)
        }
        recordingHotkey = true
        window.addEventListener('keydown', onKey, true)
        window.addEventListener('mousedown', onMouse, true)
        return () => {
          recordingHotkey = false
          window.removeEventListener('keydown', onKey, true)
          window.removeEventListener('mousedown', onMouse, true)
        }
      }, [listening])
      const closeSetup = () => {
        setSetupClosed(true)
        if (typeof props.onDismiss === 'function') props.onDismiss()
      }
      const saveSetup = async () => {
        const form = sharedForm
        if (!form) {
          setSetupNote('配置尚未就绪，请刷新后重试。')
          return
        }
        const parsed = parseHotkeyDetailed(pending)
        if (parsed.error !== undefined || parsed.binding === null) {
          setSetupNote('无法使用：' + (parsed.error || '请先按一个组合键'))
          return
        }
        setSetupBusy(true)
        let snap
        try { snap = form.getSnapshot() } catch (error) { snap = undefined }
        const ok = await form.mutate([{ op: 'set', path: ['hotkey'], value: pending }], snap && snap.revision)
        setSetupBusy(false)
        if (ok) {
          setSetupClosed(true)
          if (typeof props.onDismiss === 'function') props.onDismiss()
          return
        }
        setSetupNote('保存失败，请重试。')
      }
      if (!missing) {
        if (!unbound || setupClosed) return null
        return React.createElement('div', {
          role: 'dialog',
          'aria-modal': 'true',
          'aria-labelledby': 'voice-hotkey-setup-title',
          style: {
            position: 'fixed', inset: 0, zIndex: 2147483000,
            display: 'flex', alignItems: 'center', justifyContent: 'center',
            background: 'rgba(0, 0, 0, 0.45)',
          },
        },
          React.createElement('div', {
            style: {
              position: 'relative',
              width: '420px', maxWidth: 'calc(100vw - 32px)', padding: '20px 22px',
              borderRadius: '12px', fontSize: '13px', lineHeight: 1.7,
              background: 'var(--dsw-alias-bg-overlay, #1c1c1e)',
              color: 'var(--dsw-alias-label-primary, #f5f5f5)',
              border: '1px solid ' + DANGER,
              boxShadow: '0 12px 40px rgba(0, 0, 0, 0.35)',
            },
          },
            React.createElement('h3', {
              id: 'voice-hotkey-setup-title',
              style: { margin: '0 0 8px', fontSize: '15px', color: DANGER },
            }, '先设一个快捷键'),
            React.createElement('p', { style: { margin: '0 0 14px' } }, SETUP_TEXT),
            React.createElement('input', {
              readOnly: true,
              value: pending,
              'aria-label': '快捷键录制框',
              placeholder: '点这里，然后按下组合键',
              onFocus: () => {
                setListening(true)
                setSetupNote('按下所需组合（Esc 取消）')
              },
              onBlur: () => setListening(false),
              title: '点击后按下所需组合',
              style: {
                width: '100%', boxSizing: 'border-box', padding: '8px 10px', marginBottom: '10px',
                fontFamily: 'ui-monospace, SFMono-Regular, Menlo, Consolas, monospace', fontSize: '13px',
                borderRadius: '8px', cursor: 'pointer', color: 'inherit', background: 'transparent',
                border: '1px solid var(--dsw-alias-border-l2, #4a4a4a)',
              },
            }),
            setupNote === '' ? null : React.createElement('p', {
              style: { margin: '0 0 12px', fontSize: '12px', color: 'var(--dsw-alias-label-secondary, #a3a3a3)' },
            }, setupNote),
            React.createElement('div', null,
              actionButton(setupBusy ? '保存中…' : '保存', saveSetup, true, setupBusy || pending === ''),
              actionButton('稍后', closeSetup, false, setupBusy)),
          ),
        )
      }
      if (closed) return null
      const onDismiss = props && props.onDismiss
      const onOpenDetails = props && props.onOpenDetails
      const close = () => {
        // React state first so the dialog goes away even if the slot owner keeps it mounted.
        setClosed(true)
        if (typeof onDismiss === 'function') onDismiss()
      }
      const goToList = () => {
        // `onOpenDetails` opens THIS plugin's detail page, which is the wrong
        // place to install from. `pluginNavigation.openList()` is the cross
        // plugin hook that selects the Plugins list.
        let opened = false
        try {
          const nav = appCtx && appCtx.get('pluginNavigation')
          if (nav && typeof nav.openList === 'function') {
            nav.openList()
            opened = true
          }
        } catch (error) {
          opened = false
        }
        if (!opened && typeof onOpenDetails === 'function') onOpenDetails()
      }
      const button = actionButton
      const enable = async () => {
        setBusy(true)
        setFailure('')
        const done = await setBundleEnabled(true)
        setBusy(false)
        if (done.ok) {
          // Enabling the voice plugin reloads the page; re-check anyway so a
          // live-only apply still flips this dialog to "ready".
          setTick((value) => value + 1)
          return
        }
        setFailure('启用失败：' + done.error + '。可在插件列表中手动启用。')
        if (typeof onOpenDetails === 'function') onOpenDetails()
      }
      const copySpec = async () => {
        let done = false
        try {
          const nav = (typeof window !== 'undefined' && window && window.navigator)
            || (typeof navigator !== 'undefined' ? navigator : undefined)
          const clipboard = nav ? nav.clipboard : undefined
          if (clipboard && typeof clipboard.writeText === 'function') {
            await clipboard.writeText(DEPENDENCY_LABEL)
            done = true
          }
        } catch (error) {
          done = false
        }
        setCopied(done)
      }
      const actions = []
      if (kind === 'off') {
        actions.push(button(busy ? '正在启用…' : '启用', enable, true, busy))
        actions.push(button('稍后', close, false, busy))
      } else if (kind === 'missing') {
        actions.push(button('稍后', close, true))
      } else {
        actions.push(button('打开插件列表', goToList, true))
        actions.push(button('稍后', close))
      }
      return React.createElement('div', {
        role: 'dialog',
        'aria-modal': 'true',
        'aria-labelledby': 'voice-hotkey-activation-title',
        style: {
          position: 'fixed', inset: 0, zIndex: 2147483000,
          display: 'flex', alignItems: 'center', justifyContent: 'center',
          background: 'rgba(0, 0, 0, 0.45)',
        },
      },
        React.createElement('div', {
          style: {
            position: 'relative',
            width: '420px', maxWidth: 'calc(100vw - 32px)', padding: '20px 22px',
            borderRadius: '12px', fontSize: '13px', lineHeight: 1.7,
            background: 'var(--dsw-alias-bg-overlay, #1c1c1e)',
            color: 'var(--dsw-alias-label-primary, #f5f5f5)',
            border: '1px solid ' + DANGER,
            boxShadow: '0 12px 40px rgba(0, 0, 0, 0.35)',
          },
        },
          React.createElement('button', {
            type: 'button',
            'aria-label': '关闭',
            title: '关闭',
            onClick: close,
            style: {
              position: 'absolute', top: '8px', right: '8px',
              width: '26px', height: '26px', padding: 0,
              display: 'flex', alignItems: 'center', justifyContent: 'center',
              borderRadius: '6px', cursor: 'pointer', fontSize: '16px', lineHeight: 1,
              border: 'none', background: 'transparent',
              color: 'var(--dsw-alias-label-secondary, #a3a3a3)',
            },
          }, '×'),
          React.createElement('h3', {
            id: 'voice-hotkey-activation-title',
            style: { margin: '0 0 8px', fontSize: '15px', color: DANGER },
          }, ACTIVATION_TITLE),
          React.createElement('p', { style: { margin: '0 0 16px' } }, ACTIVATION_TEXT[kind] || ACTIVATION_TEXT.unknown),
          kind !== 'missing' ? null : React.createElement('p', {
            style: { margin: '0 0 16px' },
          },
            // A link-styled button: the spec stays a fixed string, and the click
            // copies it. `user-select: all` keeps the manual fallback working.
            React.createElement('button', {
              type: 'button',
              onClick: copySpec,
              title: '点击复制包名',
              'aria-label': '复制包名 ' + DEPENDENCY_LABEL,
              style: {
                padding: 0, border: 'none', background: 'none', textAlign: 'left', cursor: 'pointer',
                fontFamily: 'ui-monospace, SFMono-Regular, Menlo, Consolas, monospace', fontSize: '12px',
                color: 'var(--dsw-alias-brand-primary, #6ea8ff)',
                textDecoration: 'underline', textUnderlineOffset: '2px',
                userSelect: 'all', wordBreak: 'break-all',
              },
            }, DEPENDENCY_LABEL),
            copied ? React.createElement('span', {
              style: {
                marginLeft: '8px', fontSize: '12px',
                color: 'var(--dsw-alias-state-success-primary, #30a46c)',
              },
            }, '已复制') : null,
          ),
          failure === '' ? null : React.createElement('p', { style: { margin: '0 0 16px', color: DANGER } }, failure),
          React.createElement('div', {
            style: { display: 'flex', gap: '8px', justifyContent: 'flex-end' },
          }, actions),
        ),
      )
    }

    /**
     * A red tag beside the bundle page's title, through `plugins.detail.badge`.
     * The list row's one-liner is static package text with no slot of its own,
     * so this is where a live state can sit next to the bundle's name.
     */
    function DependencyBadge(props) {
      const dep = useDependency()
      const subject = props && props.subject
      if (!subject || subject.kind !== 'bundle') return null
      if (!subject.pkg || subject.pkg.name !== BUNDLE_CONFIG_KEY) return null
      if (!dep.settled || dep.ready !== false) return null
      return React.createElement('span', {
        role: 'status',
        style: {
          padding: '1px 8px', borderRadius: '6px', border: '1px solid ' + DANGER,
          color: DANGER, fontSize: '12px', lineHeight: 1.6, whiteSpace: 'nowrap',
        },
      }, '语音插件未启用')
    }

    /**
     * The same button in both places: primitives when the shell exposes them,
     * a plain button with the theme's error colour otherwise.
     */
    function actionButton(label, onClick, primary, disabled) {
      if (Primitives.Button) {
        return React.createElement(Primitives.Button, {
          variant: primary ? 'primary' : 'ghost',
          size: 'sm',
          onClick,
          disabled: disabled === true,
        }, label)
      }
      return React.createElement('button', {
        type: 'button',
        onClick,
        disabled: disabled === true,
        style: {
          padding: '4px 14px', borderRadius: '6px', cursor: disabled === true ? 'default' : 'pointer',
          fontSize: '12px', opacity: disabled === true ? 0.6 : 1,
          border: primary ? 'none' : '1px solid ' + DANGER,
          background: primary ? DANGER : 'transparent',
          color: primary ? '#fff' : 'inherit',
        },
      }, label)
    }

    /**
     * Text-only button for the composer line. The dialog can afford a filled
     * button; here it would out-shout the one sentence it belongs to.
     */
    function hintButton(label, onClick, tone, disabled) {
      return React.createElement('button', {
        type: 'button',
        onClick,
        disabled: disabled === true,
        style: {
          padding: '0 2px', border: 'none', background: 'none',
          cursor: disabled === true ? 'default' : 'pointer',
          fontSize: '12px', lineHeight: 1.6, font: 'inherit',
          opacity: disabled === true ? 0.6 : 1,
          color: tone === 'brand'
            ? 'var(--dsw-alias-brand-primary, #4ea1ff)'
            : 'var(--dsw-alias-label-secondary, #a3a3a3)',
          textDecoration: 'underline', textUnderlineOffset: '2px',
        },
      }, label)
    }

    /** The voice plugin's own page, where its on/off switch lives. */
    function openVoicePlugin() {
      try {
        const nav = appCtx && appCtx.get('pluginNavigation')
        if (nav && typeof nav.openBundle === 'function') {
          // An absent bundle lands on the plugin list instead, which is where
          // the install entry is.
          nav.openBundle(DEPENDENCY_LABEL)
          return
        }
      } catch (error) {
        /* fall through to the list */
      }
      openPluginList()
    }

    /** This plugin's own detail page, where its config form lives. */
    function openPluginDetails() {
      try {
        const nav = appCtx && appCtx.get('pluginNavigation')
        if (nav && typeof nav.openBundle === 'function') {
          nav.openBundle(BUNDLE_CONFIG_KEY)
          return
        }
      } catch (error) {
        /* fall through to the list */
      }
      openPluginList()
    }

    /** The plugin list, through the manager's own navigation service. */
    function openPluginList() {
      try {
        const nav = appCtx && appCtx.get('pluginNavigation')
        if (nav && typeof nav.openList === 'function') nav.openList()
      } catch (error) {
        /* ignore */
      }
    }

    /**
     * A small pill in the composer toolbar: the configured key, so the hotkey is
     * visible while the plugin is running. Red once dictation is known missing.
     */
    function ShortcutBadge() {
      const dep = useDependency()
      const label = useHotkeyLabel()
      const [hover, setHover] = React.useState(false)
      const missing = dep.settled && dep.ready === false
      const unbound = label === '未绑定'
      const colour = missing || unbound ? DANGER : 'var(--dsw-alias-label-tertiary, #9aa0a6)'
      return React.createElement('button', {
        type: 'button',
        onClick: missing ? openVoicePlugin : openPluginDetails,
        'data-unbound': unbound ? 'true' : undefined,
        onMouseEnter: () => setHover(true),
        onMouseLeave: () => setHover(false),
        title: missing
          ? '语音插件未启用，快捷键暂不可用（点击查看「语音输入」）'
          : unbound
            ? '尚未设置快捷键，语音输入快捷键暂不可用（点击设置）'
            : '语音快捷键：' + label + '（点击修改）',
        'aria-label': unbound ? '语音快捷键 未绑定（点击设置）' : '语音快捷键 ' + label,
        style: {
          display: 'inline-flex', alignItems: 'center', justifyContent: 'center',
          width: '24px', height: '22px', padding: 0,
          border: 'none', borderRadius: '6px', cursor: 'pointer',
          background: hover ? 'var(--dsw-alias-bg-layer-2, rgba(255, 255, 255, 0.08))' : 'transparent',
          color: colour, opacity: missing || unbound ? 1 : 0.85,
        },
      }, React.createElement('svg', {
        width: 14, height: 14, viewBox: '0 0 16 16', fill: 'none',
        stroke: 'currentColor', strokeWidth: 1.4, strokeLinecap: 'round', strokeLinejoin: 'round',
        'aria-hidden': 'true',
      },
        React.createElement('rect', { x: 1.5, y: 3.5, width: 13, height: 9, rx: 1.6 }),
        React.createElement('path', { d: 'M4.2 6.6h0M6.6 6.6h0M9 6.6h0M11.4 6.6h0M4.2 9.4h0M11.4 9.4h0' }),
        React.createElement('path', { d: 'M6.2 9.4h3.6' }),
      ))
    }

    /**
     * A single line under the composer card. It is empty unless the user just
     * pressed the hotkey while the dictation plugin was unavailable, and it goes
     * away as soon as that plugin shows up.
     */
    function ComposerHint() {
      const dep = useDependency()
      const hint = useHint()
      const kindOfHint = useHintKind()
      const [tick, setTick] = React.useState(0)
      const [busy, setBusy] = React.useState(false)
      const [failure, setFailure] = React.useState('')
      const state = useVoicePluginState(hint !== null && kindOfHint === 'dependency', tick)
      if (hint === null) return null
      // 倒计时和「已取消」借同一个通道显示，但它们不是「语音插件缺失」：
      // 只出文字，不挂启用/打开插件这类动作。
      if (kindOfHint === 'autosend') {
        return React.createElement('div', {
          role: 'status',
          style: {
            padding: '6px 12px', margin: '0 auto', maxWidth: '760px',
            color: 'var(--dsw-alias-label-secondary, #a3a3a3)',
            fontSize: '12px', lineHeight: 1.6, textAlign: 'center',
          },
        }, hint)
      }
      if (dep.settled && dep.ready === true) return null
      const kind = state.kind
      // Same wording as the dialog, one line shorter: the actions follow the
      // same three cases so this needs no separate vocabulary.
      const detail = kind === 'off'
        ? HINT_OFF_TEXT
        : kind === 'missing'
          ? HINT_MISSING_TEXT
          : kind === 'checking'
            ? hint
            : HINT_UNKNOWN_TEXT
      const enable = async () => {
        setBusy(true)
        setFailure('')
        const done = await setBundleEnabled(true)
        setBusy(false)
        if (done.ok) {
          setTick((value) => value + 1)
          return
        }
        setFailure('启用失败：' + done.error)
      }
      // Quiet text buttons: this sits in the composer footer next to the status
      // line, so a filled button would shout louder than the message itself.
      const actions = kind === 'off'
        ? [hintButton(busy ? '正在启用…' : '启用', enable, 'brand', busy), hintButton('稍后', clearHint, 'muted', busy)]
        : [hintButton('打开插件', openPluginList, 'brand'), hintButton('稍后', clearHint, 'muted')]
      return React.createElement('div', {
        role: 'status',
        style: {
          padding: '6px 12px', margin: '0 auto', maxWidth: '760px',
          color: DANGER, fontSize: '12px', lineHeight: 1.6,
          display: 'flex', alignItems: 'center', justifyContent: 'center',
          flexWrap: 'wrap', gap: '10px',
        },
      },
        React.createElement('span', null, failure === '' ? detail : failure),
        React.createElement('span', {
          style: { display: 'inline-flex', alignItems: 'center', gap: '6px' },
        }, actions),
      )
    }

    return {
      apply(ctx) {
        appCtx = ctx
        // 上一次卸载时可能留着提示文字或待发计时，先清干净再接管。
        clearHint()
        if (autoSendTimer !== undefined) { clearTimeout(autoSendTimer); autoSendTimer = undefined }
        pendingAutoSend = false
        autoSession = undefined
        let binding = parseHotkey(PLATFORM_DEFAULT_RAW)
        setHotkeyLabel(binding === null ? '未绑定' : displayHotkey(binding))
        let mode = 'default'
        // No DevTools here, so the window title carries the outcome for a human to read.
        const mark = (nextMode) => {
          if (typeof nextMode === 'string') mode = nextMode
          try {
            const state = monitor.state
            const flag = state.settled && state.ready === false ? '-nodep' : ''
            document.title = document.title.replace(/\s*·voice:[a-z-]+/u, '') + ' ·voice:' + mode + flag
          } catch (error) {
            /* ignore */
          }
        }

        // 语音插件能不能用交给监测模块判断；这里只负责启停它，并在状态变化时刷新标题。
        monitor = createDependencyMonitor(ctx)
        ctx.effect(() => {
          const off = monitor.subscribe(() => {
            if (monitor.state.ready === true) clearHint()
            mark()
          })
          const stop = monitor.start()
          mark()
          return () => {
            off()
            stop()
          }
        }, 'voice-hotkey: dictation dependency probe')

        // 键盘和鼠标共用同一段触发逻辑：以后再加输入源（数位板之类）也走这里。
        const runHotkey = (event) => {
          // 语音插件不在时不录音，但要拦下这一步并说一句话——静默失败最像「插件坏了」。
          if (!hasVoiceDependency(ctx)) {
            event.preventDefault()
            event.stopPropagation()
            showHint(HINT_TEXT)
            return
          }
          event.preventDefault()
          event.stopPropagation()
          // 开始录音才进入「等它转写完」的观察；按停止不走这条路。
          const wasCapturing = capturing()
          try {
            const problem = toggle()
            if (problem !== undefined) console.warn('[voice-hotkey]', problem)
            else if (!wasCapturing) watchDictation()
          } catch (error) {
            console.warn('[voice-hotkey] 切换失败：', error)
          }
        }

        const onKeyDown = (event) => {
          if (recordingHotkey) return
          // 按住不放时浏览器会连发 keydown，不去重就会把录音反复开关。
          if (event.repeat) return
          if (binding === null || binding.mouse !== undefined || !matches(event, binding)) return
          runHotkey(event)
        }

        // 鼠标键只认 mousedown：click 只在左键松开时才有，且拦不住中键自动滚动。
        const onMouseDown = (event) => {
          if (recordingHotkey) return
          if (binding === null || !matchesMouse(event, binding)) return
          runHotkey(event)
        }

        // Directly on the plugin's own detail page: no second hop into the row.
        // This slot passes only { view: 'page' }; the form comes from configForms below.
        ctx.inject(['slots'], (slotsCtx) => {
          const slots = slotsCtx.slots
          if (!slots || typeof slots.inject !== 'function') return undefined
          const register = (key, component, id) => {
            try {
              // Keyed slots address one bundle by package name; list slots take
              // an id of our own beside the shipped entries.
              const options = id === undefined
                ? { name: key, key: BUNDLE_CONFIG_KEY }
                : { name: key, id }
              return slots.inject(key, () => slots.register(options, component))
            } catch (error) {
              return undefined
            }
          }
          const disposers = [
            register('plugins.bundle.config', ConfigView),
            // Same package key: the list renders this right after the user enables
            // this bundle, which is when the missing dependency is worth saying.
            register('plugins.bundle.activation', ActivationNotice),
            register('plugins.detail.badge', DependencyBadge, 'voice-hotkey-dependency'),
            // 输入框卡片正下方的 list 槽：只在按键提示时出现，平时不占高度。
            // 工具行右侧常驻：插件在跑就有这个键位标签。
            register('conversation.input.right', ShortcutBadge, 'voice-hotkey-badge'),
            register('conversation.composer.dock', ComposerHint, 'voice-hotkey-hint'),
          ]
          return () => {
            for (const dispose of disposers) {
              if (typeof dispose === 'function') dispose()
            }
          }
        })

        ctx.effect(() => {
          window.addEventListener('keydown', onKeyDown, true)
          window.addEventListener('mousedown', onMouseDown, true)
          // Esc 既是上游取消录音的键，也是这里取消「待发」的键：录音还没结束时按
          // Esc，本次识别完成后就不再自动发。
          const onEscape = (event) => {
            if (event.key !== 'Escape') return
            if (autoSession === undefined && autoSendTimer === undefined) return
            cancelAutoSend(true)
          }
          window.addEventListener('keydown', onEscape, true)
          let currentMode = 'default'
          const publish = (nextMode) => {
            if (typeof nextMode === 'string') currentMode = nextMode
            const state = monitor.state
            window.__voiceHotkey = {
              mode: currentMode,
              hotkey: binding === null ? '未绑定' : displayHotkey(binding),
              dependency: state.ready === true,
              dependencyState: { ready: state.ready === true, settled: state.settled, changes: state.changes },
              toggle,
            }
          }
          publish('default')
          mark('default')
          // 诊断字段跟着监测状态走，语音插件开关后无需再按键刷新。
          const offDependency = monitor.subscribe(() => publish())

          // Live config binding: the host's volatile Config appears in the plugin's
          // auto-generated form; edits re-sync here without a restart.
          const disposeInject = ctx.inject(['configForms'], (configCtx) => {
            const forms = configCtx.configForms
            if (!forms || typeof forms.get !== 'function' || typeof forms.describe !== 'function') return undefined
            const describe = forms.describe()
            let activeForm
            let unbindForm
            let boundNs

            const resolveNamespace = () => {
              let view
              try {
                view = describe.getSnapshot().view
              } catch (error) {
                return undefined
              }
              const namespaces = (view && view.namespaces) || []
              for (const id of ENTRY_IDS) {
                for (const row of namespaces) {
                  if (row.ns === id) return row.ns
                }
              }
              for (const row of namespaces) {
                if (row.value && typeof row.value === 'object' && 'hotkey' in row.value) return row.ns
              }
              return undefined
            }

            const pull = () => {
              if (!activeForm) return
              let snap
              try {
                snap = activeForm.getSnapshot()
              } catch (error) {
                return
              }
              // 自动发送的开关每次都跟着配置重读，改完保存立即生效。
              autoSend = Boolean(snap && snap.value && snap.value.autoSend === true)
              autoSendDelaySeconds = clampDelay(snap && snap.value ? snap.value.autoSendDelay : 0)
              const text = resolveRaw(snap && snap.value ? snap.value.hotkey : undefined)
              if (text === '') {
                binding = null
                setHotkeyLabel('未绑定')
                publish('config')
                mark('config')
                return
              }
              const next = parseHotkey(text)
              if (next === null) {
                console.warn('[voice-hotkey] 无法解析键位：', text)
                return
              }
              binding = next
              setHotkeyLabel(displayHotkey(next))
              publish('config')
              mark('config')
            }

            const sync = () => {
              const ns = resolveNamespace()
              if (!ns || ns === boundNs) return
              if (unbindForm) unbindForm()
              boundNs = ns
              activeForm = forms.get(ns)
              setSharedForm(activeForm)
              pull()
              unbindForm = activeForm.subscribe(pull)
            }

            let unbindDescribe
            try {
              unbindDescribe = describe.subscribe(sync)
            } catch (error) {
              unbindDescribe = undefined
            }
            if (typeof describe.ensure === 'function') {
              try {
                describe.ensure().catch(() => {})
              } catch (error) {
                /* ignore */
              }
            }
            sync()
            return () => {
              if (unbindForm) unbindForm()
              if (unbindDescribe) unbindDescribe()
              setSharedForm(undefined)
            }
          })

          return () => {
            window.removeEventListener('keydown', onKeyDown, true)
            window.removeEventListener('mousedown', onMouseDown, true)
            window.removeEventListener('keydown', onEscape, true)
            stopWatching()
            cancelAutoSend(false)
            offDependency()
            if (disposeInject !== undefined) disposeInject()
          }
        }, 'voice-hotkey: configurable dictation toggle')
      },
    }
  },
})
