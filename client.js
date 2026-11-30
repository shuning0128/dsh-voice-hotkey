window.__ModuleLoader__.load({
  id: '@shuning0128/dsh-voice-hotkey',
  factory(require) {
    const React = require('react')
    // Shell-provided design atoms (Button/Input); fall back to plain elements
    // when an older shell does not expose the package.
    let Primitives = {}
    try { Primitives = require('@deepseek-ai/dsh-client-ui-primitives') } catch (error) { Primitives = {} }
    // aria-label of the dictation control in every locale the voice-input plugin ships.
    const START = /^(开始录音|Start recording|Empezar a grabar|Commencer l'enregistrement|Starten Sie die Aufnahme|Начать запись|Comece a gravar|録音を開始)$/
    const STOP = /^(停止并识别|Stop and transcribe|Detener y transcribir|Arrêtez et transcrivez|Stoppen Sie und transkribieren Sie|Остановись и перепиши|Pare e transcreva|停止して文字起こし)$/
    // The first button in an active voice row discards the take. Keep a label
    // match for the locales we know, and fall back to that first button below.
    const CANCEL = /^(取消|Cancel|Cancelar|Annuler|Abbrechen|Отмена|Отменить|キャンセル|취소|Discard|Descartar|Ignorer|Verwerfen|破棄|버리기)$/iu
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

    function findButton(pattern, root) {
      const scope = root || document
      const buttons = scope.querySelectorAll('button[aria-label]')
      for (const button of buttons) {
        const label = (button.getAttribute('aria-label') || '').trim()
        if (pattern.test(label)) return button
      }
      return undefined
    }

    function voiceRow(root) {
      const scope = root || document
      return scope.querySelector('[data-voice-activity]')
    }

    function buttonDisabled(button) {
      return button.disabled === true || button.getAttribute('aria-disabled') === 'true'
    }

    // Find the nearest composer that contains both this slot and its editor. This
    // avoids selecting an editor or send button from another open conversation.
    function composerRoot(anchor) {
      let node = anchor
      while (node && node !== document) {
        if (typeof node.querySelector === 'function' && node.querySelector('[data-composer-input]')) return node
        node = node.parentElement
      }
      return undefined
    }

    function composerEditor(root) {
      if (!root || typeof root.querySelectorAll !== 'function') return undefined
      const editors = root.querySelectorAll('[data-composer-input][contenteditable="true"]')
      return editors.length === 1 ? editors[0] : undefined
    }

    // Slots register the session they belong to. Global hotkeys use the active
    // composer; focus and pointer activity update that selection.
    const composerSessions = new Map()
    let activeComposerId
    function registerComposer(props, anchorRef, latest) {
      const id = props.sessionId
      if (id === undefined || id === null) return undefined
      const record = {
        id,
        getInput: () => latest.current.input,
        getInputActions: () => latest.current.inputActions,
        getRoot: () => composerRoot(anchorRef.current),
      }
      composerSessions.set(id, record)
      if (activeComposerId === undefined || !composerSessions.has(activeComposerId)) activeComposerId = id
      return () => {
        if (composerSessions.get(id) !== record) return
        composerSessions.delete(id)
        if (activeComposerId === id) activeComposerId = composerSessions.keys().next().value
      }
    }

    function noteComposer(id) {
      if (id !== undefined && composerSessions.has(id)) activeComposerId = id
    }

    function noteComposerActivity(target) {
      if (!target) return
      for (const [id, record] of composerSessions) {
        const root = record.getRoot()
        const editor = composerEditor(root)
        if (!editor) continue
        if (target === editor || (typeof editor.contains === 'function' && editor.contains(target))) {
          activeComposerId = id
          return
        }
      }
    }

    function currentComposer() {
      let record = composerSessions.get(activeComposerId)
      if (!record && composerSessions.size === 1) record = composerSessions.values().next().value
      if (record) {
        const root = record.getRoot()
        const editor = composerEditor(root)
        if (!root || !editor) return undefined
        return { token: record, root, editor, getInput: record.getInput, getInputActions: record.getInputActions }
      }
      // Older shells can still use the hotkey when exactly one composer exists.
      // They do not get auto-send without a registered input state and submit API.
      const editors = document.querySelectorAll('[data-composer-input][contenteditable="true"]')
      if (editors.length !== 1) return undefined
      const editor = editors[0]
      const root = composerRoot(editor)
      if (!root) return undefined
      return { token: editor, root, editor, getInput: () => undefined, getInputActions: () => undefined }
    }

    function sameComposer(session) {
      const current = currentComposer()
      return current !== undefined && current.token === session.token && current.editor === session.editor
    }

    // Returns undefined on success, or a user-readable reason when no safe action exists.
    function toggle(session) {
      if (!session) return '找不到当前会话的语音输入框，请先点击一个输入框。'
      const row = voiceRow(session.root)
      if (row) {
        const phase = row.getAttribute('data-voice-activity')
        if (phase === 'recording') {
          const stop = findButton(STOP, session.root)
          if (!stop) return '找不到停止录音按钮。'
          if (buttonDisabled(stop)) return '停止录音按钮当前不可用。'
          stop.click()
          return undefined
        }
        if (phase === 'requesting') return '正在等待麦克风权限，请使用语音工具条上的取消按钮。'
        if (phase === 'transcribing') return '正在识别语音，请稍候。'
        if (phase === 'feedback') return '请先处理语音工具条上的识别结果或错误提示。'
        return '语音输入正在处理，请稍候。'
      }
      const start = findButton(START, session.root)
      if (!start) return '语音输入尚未就绪，请查看输入框中的麦克风状态。'
      if (buttonDisabled(start)) return '语音输入当前不可用，请查看输入框状态。'
      start.click()
      return undefined
    }

    // ---- 识别完成后自动发送 ---------------------------------------------------
    // Auto-send is deliberately fail-closed: an idle voice row alone is not proof
    // that text was inserted. The session draft must advance after transcribing,
    // then remain unchanged until the submit path (API or synthesized Enter) runs.
    let autoSend = false
    let autoSendDelaySeconds = 0
    // 繁忙时的发送方式：'queue' 走会话官方提交接口（繁忙时进入队列）；'enter' 合成
    // Enter/Ctrl+Enter 走编辑器提交路径，繁忙时插队（具体按键由 DSH 设置决定）。
    let autoSendBusy = 'queue'
    // 触发方式：toggle=按一次开始、再按一次停止；hold=按住录音、松开结束。
    let triggerMode = 'toggle'
    let holdMinMs = 200
    // configForms / shortcuts 在 apply 时注入；保存时同步读取官方快捷键目录。
    let shellConfigForms
    let shortcutService
    let holdState
    let autoSession
    let autoSendTimer
    let dictationWatcher
    let pendingAutoSend = false

    const MAX_AUTO_SEND_DELAY = 60
    const HOLD_MIN_DEFAULT = 200
    const HOLD_MIN_OPTIONS = [200, 300, 400, 500, 600, 800, 1000]
    const MAX_HOLD_MS = 120000
    function clampDelay(value) {
      const number = typeof value === 'number' && Number.isFinite(value) ? Math.round(value) : 0
      return number < 0 ? 0 : number > MAX_AUTO_SEND_DELAY ? MAX_AUTO_SEND_DELAY : number
    }
    // 固定档位：老配置里的 0 或非整档值落到最近的一档，避免选择框出现空值。
    function clampHoldMin(value) {
      const number = typeof value === 'number' && Number.isFinite(value) ? value : HOLD_MIN_DEFAULT
      let best = HOLD_MIN_OPTIONS[0]
      for (const option of HOLD_MIN_OPTIONS) {
        if (Math.abs(option - number) < Math.abs(best - number)) best = option
      }
      return best
    }

    function attachmentKey(input) {
      return JSON.stringify(Array.isArray(input && input.attachmentIds) ? input.attachmentIds : [])
    }

    function hasDraft(input) {
      return Boolean(input && ((typeof input.draft === 'string' && input.draft.trim() !== '')
        || (Array.isArray(input.attachmentIds) && input.attachmentIds.length > 0)))
    }

    function inputCanSubmit(input) {
      return input && (input.phase === undefined || input.phase === 'plain' || input.phase === 'claimed')
    }

    function autoSendSupported(session) {
      const input = session.getInput()
      const actions = session.getInputActions()
      return Boolean(input && Number.isFinite(input.draftRev) && actions && typeof actions.submit === 'function')
    }

    function stopWatching() {
      if (dictationWatcher !== undefined) { clearInterval(dictationWatcher); dictationWatcher = undefined }
    }

    function cancelAutoSend(announce) {
      const hadPending = autoSession !== undefined || autoSendTimer !== undefined || pendingAutoSend
      stopWatching()
      if (autoSendTimer !== undefined) { clearTimeout(autoSendTimer); autoSendTimer = undefined }
      autoSession = undefined
      pendingAutoSend = false
      if (hadPending && hintKind === 'autosend') clearHint()
      if (hadPending && announce) showHint('已取消自动发送。', 'autosend')
    }

    // 合成键盘事件在没有 KeyboardEvent 的环境里退化成普通对象，方便单测。
    // accelerated 只设一个修饰键：DSH keymap 会把 ctrl+meta 同时按下当成
    // AltGraph 一类组合直接吞掉，必须按平台二选一。
    function makeEnterEvent(accelerated) {
      const init = { key: 'Enter', code: 'Enter', keyCode: 13, which: 13, bubbles: true, cancelable: true }
      if (accelerated) {
        if (IS_MAC) init.metaKey = true
        else init.ctrlKey = true
      }
      try { return new KeyboardEvent('keydown', init) } catch (error) { return { type: 'keydown', ...init } }
    }

    function readShellBusyEnter() {
      if (!shellConfigForms || typeof shellConfigForms.get !== 'function') return undefined
      let snap
      try {
        const form = shellConfigForms.get('ui-conversation')
        snap = form && typeof form.getSnapshot === 'function' ? form.getSnapshot() : undefined
      } catch (error) {
        return undefined
      }
      const value = snap && snap.value
      return value && (value.busyEnter === 'queue' || value.busyEnter === 'steer')
        ? value.busyEnter
        : undefined
    }

    function sendDraft(session) {
      if (!autoSend || !sameComposer(session) || session.editor.isConnected === false) {
        showHint('会话或输入框已切换，已取消自动发送。', 'status')
        return false
      }
      const input = session.getInput()
      const actions = session.getInputActions()
      if (!input || !actions || typeof actions.submit !== 'function') {
        showHint('当前版本无法确认草稿状态，未自动发送。', 'status')
        return false
      }
      if (input.draftRev !== session.insertedRev || input.draft !== session.insertedDraft
        || attachmentKey(input) !== session.insertedAttachments) {
        showHint('草稿在延时期间发生变化，已取消自动发送。', 'status')
        return false
      }
      if (!hasDraft(input) || !inputCanSubmit(input)) {
        showHint('当前草稿或会话状态不允许自动发送。', 'status')
        return false
      }
      try {
        // 插队发送：走编辑器的提交路径。壳设置为「排队」时用 Ctrl/⌘+Enter
        // 临时反向，设置为「插话」时直接回车。读取不到设置就不猜，避免用户
        // 以为插队、实际却进了队列。
        if (autoSendBusy === 'enter' && session.editor
          && typeof session.editor.dispatchEvent === 'function') {
          const shellBusyEnter = readShellBusyEnter()
          if (shellBusyEnter === undefined) {
            showHint('无法读取 DSH 的「繁忙时的发送行为」设置，未自动发送，请手动发送。', 'status')
            return false
          }
          try { if (typeof session.editor.focus === 'function') session.editor.focus() } catch (error) { /* ignore */ }
          session.editor.dispatchEvent(makeEnterEvent(shellBusyEnter === 'queue'))
          return true
        }
        // 编辑器不在时退回官方提交接口——宁可排队，也不把识别结果丢掉。
        const result = actions.submit()
        if (result && typeof result.catch === 'function') {
          result.catch(() => showHint('自动发送失败，请手动发送。', 'status'))
        }
        return true
      } catch (error) {
        showHint('自动发送失败，请手动发送。', 'status')
        return false
      }
    }

    function scheduleAutoSend(session) {
      if (!autoSend || autoSession !== session || autoSendTimer !== undefined) return
      const seconds = autoSendDelaySeconds
      pendingAutoSend = true
      if (seconds > 0) showHint('将在 ' + seconds + ' 秒后自动发送，按 Esc 取消；修改草稿也会取消。', 'autosend')
      autoSendTimer = setTimeout(() => {
        autoSendTimer = undefined
        if (!pendingAutoSend || autoSession !== session) return
        pendingAutoSend = false
        const sent = sendDraft(session)
        autoSession = undefined
        if (sent) clearHint()
      }, seconds > 0 ? seconds * 1000 : 60)
      if (autoSendTimer && typeof autoSendTimer.unref === 'function') autoSendTimer.unref()
    }

    function watchDictation(session) {
      stopWatching()
      autoSession = session
      dictationWatcher = setInterval(() => {
        if (autoSession !== session) { stopWatching(); return }
        if (!autoSend || !sameComposer(session)) { cancelAutoSend(false); return }
        const row = voiceRow(session.root)
        if (row) {
          const phase = row.getAttribute('data-voice-activity')
          if (phase === 'feedback') { cancelAutoSend(false); return }
          if (phase === 'transcribing') {
            const input = session.getInput()
            if (!input || !Number.isFinite(input.draftRev)) { cancelAutoSend(false); return }
            // Freeze the baseline once. Upstream may insert the transcript while
            // the row still says "transcribing"; advancing this baseline on every
            // poll would then mistake that insertion for a pre-existing edit.
            if (!session.sawTranscribing) {
              session.sawTranscribing = true
              session.beforeRev = input.draftRev
            }
          }
          return
        }

        stopWatching()
        if (!session.sawTranscribing || !Number.isFinite(session.beforeRev)) {
          autoSession = undefined
          return
        }
        const input = session.getInput()
        if (!input || !Number.isFinite(input.draftRev) || input.draftRev <= session.beforeRev || !hasDraft(input)) {
          autoSession = undefined
          showHint('未确认识别结果已插入，未自动发送。', 'status')
          return
        }
        session.insertedRev = input.draftRev
        session.insertedDraft = input.draft
        session.insertedAttachments = attachmentKey(input)
        scheduleAutoSend(session)
      }, 100)
      if (dictationWatcher && typeof dictationWatcher.unref === 'function') dictationWatcher.unref()
    }

    // ---- 按住说话 -------------------------------------------------------------
    // 按下触发键开始，松开结束。短于最短按住时长的录音直接取消，不进入识别；
    // 失去焦点、窗口隐藏或超过最长录音时长时按“松开”处理，避免一直录下去。
    function cancelHoldTake(session) {
      if (!session) return false
      const row = voiceRow(session.root)
      if (!row) return false
      const phase = row.getAttribute('data-voice-activity')
      if (phase !== 'recording' && phase !== 'requesting') return false
      // The first button in the active row is cancel/discard; its aria-label is
      // localized, so try the label table first and that structural fallback
      // second. Both lookups stay inside the row: the composer root can hold
      // unrelated buttons (attachment chips, toolbars) that must not get clicked.
      let cancel = findButton(CANCEL, row)
      if (!cancel && typeof row.querySelectorAll === 'function') {
        const buttons = row.querySelectorAll('button')
        cancel = buttons && buttons.length > 0 ? buttons[0] : undefined
      }
      if (!cancel || buttonDisabled(cancel)) return false
      cancel.click()
      return true
    }

    // The voice row is rendered a tick after the trigger; if the key is released
    // immediately, retry briefly instead of leaving a recording running.
    function settleHold(held, attempt) {
      if (holdState !== held) return
      if (held.timer !== undefined) { clearTimeout(held.timer); held.timer = undefined }
      const session = held.session
      if (!sameComposer(session)) {
        holdState = undefined
        cancelAutoSend(false)
        return
      }
      const row = voiceRow(session.root)
      const phase = row ? row.getAttribute('data-voice-activity') : undefined
      if (!row && attempt < 10) {
        held.timer = setTimeout(() => settleHold(held, attempt + 1), 50)
        if (held.timer && typeof held.timer.unref === 'function') held.timer.unref()
        return
      }
      holdState = undefined
      if (!held.force && holdMinMs > 0 && Date.now() - held.startedAt < holdMinMs) {
        cancelHoldTake(session)
        cancelAutoSend(false)
        showHint('按住时间太短（少于 ' + holdMinMs + ' 毫秒），本次录音已取消。', 'status')
        return
      }
      if (phase === 'recording') {
        const stop = findButton(STOP, row)
        if (stop && !buttonDisabled(stop)) {
          stop.click()
        } else {
          cancelAutoSend(false)
          showHint('找不到停止录音按钮，请使用语音工具条。', 'status')
        }
        return
      }
      if (phase === 'requesting') {
        cancelHoldTake(session)
        cancelAutoSend(false)
        return
      }
      if (!row || phase === 'feedback') cancelAutoSend(false)
    }

    function stopHold(force) {
      const held = holdState
      if (!held) return
      if (force) held.force = true
      settleHold(held, 0)
    }

    function beginHold(session, event) {
      if (!session) {
        showHint('找不到当前会话的语音输入框，请先点击一个输入框。', 'status')
        return true
      }
      if (holdState) return true
      const activeRow = voiceRow(session.root)
      if (activeRow) {
        const phase = activeRow.getAttribute('data-voice-activity')
        if (phase === 'recording') {
          showHint('已经在录音；按住说话只负责开始，停止请松开触发键或使用语音工具条。', 'status')
          return true
        }
        if (phase === 'requesting') {
          showHint('正在等待麦克风权限，请稍候再按住。', 'status')
          return true
        }
        if (phase === 'transcribing') {
          showHint('正在识别语音，请稍候。', 'status')
          return true
        }
        if (phase === 'feedback') {
          showHint('请先处理语音工具条上的识别结果或错误提示。', 'status')
          return true
        }
      }
      cancelAutoSend(false)
      const problem = toggle(session)
      if (problem !== undefined) {
        showHint(problem, 'status')
        return true
      }
      holdState = {
        session,
        startedAt: Date.now(),
        code: event && typeof event.code === 'string' ? event.code : '',
        key: event && typeof event.key === 'string' ? event.key : '',
        button: event && typeof event.button === 'number' ? event.button : undefined,
        timer: undefined,
      }
      holdState.timer = setTimeout(() => stopHold(true), MAX_HOLD_MS)
      if (holdState.timer && typeof holdState.timer.unref === 'function') holdState.timer.unref()
      if (autoSend) {
        if (!autoSendSupported(session)) {
          showHint('当前版本无法确认会话草稿，已停用本次自动发送；热键仍可使用。', 'status')
        } else {
          watchDictation(session)
        }
      }
      return true
    }

    function cleanupHold() {
      const held = holdState
      if (!held) return
      holdState = undefined
      if (held.timer !== undefined) { clearTimeout(held.timer); held.timer = undefined }
      cancelHoldTake(held.session)
      cancelAutoSend(false)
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
    // Printable ASCII that is neither a letter nor a digit; parsed as a symbol
    // key and mapped back through SHIFTED when capturing.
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
    // 鼠标按键：DOM 的 mousedown 用 button 序号（0 左 1 中 2 右 3 后退 4 前进）。
    // 留成一张表，以后要加别的输入源（数位板、遥控器）也在这里登记即可。
    const MOUSE_KEYS = {
      mouse1: 0, mouse2: 1, mouse3: 2, mouse4: 3, mouse5: 4,
      m1: 0, m2: 1,
      left: 0, middle: 1, right: 2, back: 3, forward: 4,
    }
    const MOUSE_LABELS = { 0: 'Mouse1', 1: 'Mouse2', 2: 'Mouse3', 3: 'Mouse4', 4: 'Mouse5' }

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
     * Parse a hotkey string like 'primary+F8' / 'ctrl+alt+F8' / 'meta+shift+D' / '/'.
     * 'primary' means Command on macOS and Control elsewhere.
     * Returns `{ binding }` or `{ error }` — the error is shown verbatim in the form.
     */
    function parseHotkeyDetailed(text) {
      if (typeof text !== 'string') return { error: '键位必须是文本' }
      // 空值是有意义的：表示不绑定任何键（所有平台的默认状态）。
      if (text.trim() === '') return { binding: null }
      // 「num+」和主键区「+」本身都带加号，先换成不含分隔符的写法。
      // 主键区加号可写成 ctrl++ 或 ctrl+plus。
      const source = text.trim()
        .replace(/num\+/giu, 'numadd')
        .replace(/num-/giu, 'numsub')
        .replace(/num\*/giu, 'nummul')
        .replace(/num\//giu, 'numdiv')
        .replace(/num\./giu, 'numdot')
        .replace(/\+\s*$/u, ' plus ')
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
      const parsed = parseHotkeyDetailed(text)
      return parsed.error === undefined ? parsed.binding : null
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
    // This client's spelling of DEFAULT_HOTKEY, used in labels and error examples;
    // it is not a bound default.
    const DEFAULT_INPUT = IS_MAC ? 'meta+F8' : 'ctrl+F8'
    // 所有平台都不设默认键位：键位由用户自己录一次，免得替用户猜一个撞车的组合。
    // 留空表示不绑定（功能停用，但也绝不抢键）。
    const PLATFORM_DEFAULT_RAW = ''
    const resolveRaw = (text) => (typeof text === 'string' && text.trim() !== '' ? text : PLATFORM_DEFAULT_RAW)
    const SETUP_TEXT = '尚未设置快捷键，语音输入快捷键暂不可用。点击下方输入框录制组合（支持鼠标侧键），或点「手动输入」直接书写键位，然后点击「保存」。'
    const PLATFORM_NOTICE = IS_WEB
      ? '当前未绑定快捷键。网页版默认不绑定：浏览器自身占用大量组合键（如 Ctrl+W、Ctrl+T、Ctrl+Tab、F5、F11、F12 等），预置组合极易冲突。如需使用，请录制或手动输入键位并保存。'
      : '当前未绑定快捷键。录制或手动输入键位并保存后即会生效。'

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
      hintKind = kind === 'autosend' || kind === 'status' ? kind : 'dependency'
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

    // 官方快捷键目录的实时冲突提示（读 @deepseek-ai/dsh-client-shortcuts 的活数据）。
    // '' = 没有冲突或无法判断；非空 = 配置页/徽标上的一句话。保存时的硬校验
    // 走 checkOfficialBinding()；这里只负责已保存键位的持续提示，不自动解绑。
    let conflictText = ''
    const conflictListeners = new Set()
    function setConflictText(next) {
      const text = typeof next === 'string' ? next : ''
      if (text === conflictText) return
      conflictText = text
      for (const listener of conflictListeners) {
        try { listener() } catch (error) { /* ignore */ }
      }
    }
    function useConflictText() {
      const [, bump] = React.useReducer((x) => x + 1, 0)
      React.useEffect(() => {
        conflictListeners.add(bump)
        return () => conflictListeners.delete(bump)
      }, [])
      return conflictText
    }

    function officialConflictLabels(ids) {
      if (!Array.isArray(ids) || ids.length === 0) return ''
      let rows = []
      try {
        if (shortcutService && shortcutService.catalog
          && typeof shortcutService.catalog.getSnapshot === 'function') {
          const snapshot = shortcutService.catalog.getSnapshot()
          if (Array.isArray(snapshot)) rows = snapshot
        }
      } catch (error) { /* labels fall back to ids */ }
      const labels = ids.map((id) => {
        const row = rows.find((item) => item && item.id === id)
        return (row && row.label) || id
      })
      return labels.slice(0, 3).join('、') + (labels.length > 3 ? ' 等' : '')
    }

    function officialIssueMessage(issue) {
      if (issue === 'modifier-required') {
        return '这个组合必须带 Ctrl、Alt 或 ⌘（Shift 不算），无法保存。'
      }
      if (issue === 'reserved') {
        return '这个组合被系统或浏览器保留，无法保存，请换一个。'
      }
      if (issue === 'unsupported-browser') {
        return '网页版不支持这个组合，无法保存；请换一个键或使用桌面版。'
      }
      if (issue === 'unsupported-key') {
        return '官方快捷键目录不支持这个键，无法保存。'
      }
      return '官方快捷键目录判定这个组合不可用（' + issue + '），无法保存。'
    }

    // 返回 { ok, checked, message }。checked=false 表示官方服务当前不可用：
    // 按约定允许保存，但界面要说明“无法检查”，不能假装校验过。
    // 鼠标键、小键盘等映射不到官方物理键时也返回 checked=true：官方目录
    // 本来就管不到它们，不存在“没查到”的歧义。
    function checkOfficialBinding(binding) {
      if (!binding) return { ok: true, checked: true }
      const official = toOfficialBinding(binding)
      if (official === null) return { ok: true, checked: true }
      if (!shortcutService || typeof shortcutService.describeBinding !== 'function') {
        return { ok: true, checked: false }
      }
      let described
      try {
        described = shortcutService.describeBinding(official)
      } catch (error) {
        return { ok: true, checked: false }
      }
      const issue = described && described.issue
      if (issue) {
        return { ok: false, checked: true, message: '无法保存：' + officialIssueMessage(issue) }
      }
      const conflicts = described && Array.isArray(described.conflicts) ? described.conflicts : []
      if (conflicts.length > 0) {
        return {
          ok: false,
          checked: true,
          message: '无法保存：这个组合已被「' + officialConflictLabels(conflicts) + '」占用，请换一个键。',
        }
      }
      return { ok: true, checked: true }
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
      const conflict = useConflictText()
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
      const [state, setStateRaw] = React.useState('')
      // 提示行的红字：显式传第二参优先，否则按已知的错误话术判断。
      // 成功/中性提示保持默认色，红字只留给出错和被拒的输入。
      const [stateBad, setStateBad] = React.useState(false)
      const setState = (next, bad) => {
        setStateRaw(next)
        setStateBad(bad === true || (bad === undefined
          && (next.startsWith('无法使用') || next.startsWith('无法保存') || next.startsWith('这个')
            || next.startsWith('请先') || next.includes('失败'))))
      }
      const [recording, setRecording] = React.useState(false)
      const [helpSection, setHelpSection] = React.useState(null)
      const [tip, setTip] = React.useState(null)
      const helpRef = React.useRef(null)
      // 手动输入模式：默认关。录制框默认只收真实按键；有的键不好按出来
      // （小键盘、组合太长），允许切到手动直接写键位文本。
      const [manual, setManual] = React.useState(false)
      const [delayText, setDelayText] = React.useState(String(clampDelay(snap && snap.value ? snap.value.autoSendDelay : 0)))
      const savedDelay = clampDelay(snap && snap.value ? snap.value.autoSendDelay : 0)
      React.useEffect(() => { setDelayText(String(savedDelay)) }, [savedDelay])
      const savedHoldMin = clampHoldMin(snap && snap.value ? snap.value.holdMinMs : HOLD_MIN_DEFAULT)
      const trigger = snap && snap.value && snap.value.triggerMode === 'hold' ? 'hold' : 'toggle'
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
      // 裸左键单击留给界面使用，免得点保存/取消时被自己吞掉；Esc 取消本次录制。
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
            setRecording(false)
            recordingHotkey = false
            if (event.target && typeof event.target.blur === 'function') event.target.blur()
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
          // 裸左键留给界面自己用（取消、切页），但要说清楚为什么不录，
          // 否则按了左键界面毫无反应，像是坏了。
          if (event.button === 0 && !event.ctrlKey && !event.altKey && !event.metaKey && !event.shiftKey) {
            setState('左键留给界面点击，不能单独作为快捷键；要配修饰键使用（如 ctrl+mouse1）。', true)
            return
          }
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
      const mutate = async (ops) => {
        let latest
        try { latest = form.getSnapshot() } catch (error) { latest = snap }
        return form.mutate(ops, latest && latest.revision)
      }
      const save = async () => {
        const parsed = parseHotkeyDetailed(text)
        if (parsed.error !== undefined) {
          setState('无法使用：' + parsed.error)
          return
        }
        const official = checkOfficialBinding(parsed.binding)
        if (!official.ok) {
          setState(official.message)
          return
        }
        setState('保存中…')
        try {
          const ok = await mutate([{ op: 'set', path: ['hotkey'], value: text }])
          setState(ok
            ? (official.checked ? '已保存，立即生效。' : '已保存，立即生效；当前无法检查官方快捷键目录。')
            : '保存失败，请重试。')
        } catch (error) {
          setState('保存失败，请重试。')
        }
      }
      const reset = async () => {
        const parsed = parseHotkeyDetailed(savedDefault)
        const value = parsed.error !== undefined || parsed.binding === null ? '' : savedDefault
        // 恢复默认是用户明确的回退动作：默认键位后来撞上官方目录也照常执行，
        // 只在提示里说明组合可能无效；「保存」「设为默认」仍然拦截。
        let officialNote = ''
        if (value !== '' && !checkOfficialBinding(parsed.binding).ok) {
          officialNote = '（注意：官方快捷键目录显示这个组合当前无法使用；如按键无效，请另选一个键。）'
        }
        setState('保存中…')
        try {
          const ok = await mutate([{ op: 'set', path: ['hotkey'], value }])
          if (ok) setText(value === '' ? '' : friendlyText(value))
          setState(ok
            ? (value === '' ? '已清空：无默认键位，当前未绑定。' : '已恢复默认键位，立即生效。' + officialNote)
            : '保存失败，请重试。')
        } catch (error) {
          setState('保存失败，请重试。')
        }
      }
      const setAutoSendOptions = async (key, value) => {
        setState('保存中…')
        try {
          const ok = await mutate([{ op: 'set', path: [key], value }])
          setState(ok ? '已保存，立即生效。' : '保存失败，请重试。')
        } catch (error) {
          setState('保存失败，请重试。')
        }
      }
      const setAsDefault = async () => {
        const parsed = parseHotkeyDetailed(text)
        if (parsed.error !== undefined || parsed.binding === null) {
          setState('请先录制一个可用的键位，再设为默认。')
          return
        }
        const official = checkOfficialBinding(parsed.binding)
        if (!official.ok) {
          setState(official.message)
          return
        }
        setState('保存中…')
        try {
          const ok = await mutate([{ op: 'set', path: ['defaultHotkey'], value: text }])
          setState(ok ? '已设为默认键位；「恢复默认」会回到它。' : '保存失败，请重试。')
        } catch (error) {
          setState('保存失败，请重试。')
        }
      }
      // 一键回到未绑定：等于保存空值，与「恢复默认」在没设过默认时的行为一致。
      const clear = async () => {
        setState('保存中…')
        try {
          const ok = await mutate([{ op: 'set', path: ['hotkey'], value: '' }])
          if (ok) setText('')
          setState(ok ? '已清空：当前未绑定。' : '保存失败，请重试。')
        } catch (error) {
          setState('保存失败，请重试。')
        }
      }
      // 实时预检：录制/手动输入一形成完整键位就查官方目录，别等点保存才红。
      // 空值和写了一半的文本不预检，避免用户刚敲一个 ctrl 就闪错。
      const draftParsed = text.trim() === '' ? undefined : parseHotkeyDetailed(text)
      const draftBinding = draftParsed && draftParsed.binding ? draftParsed.binding : null
      const draftOfficial = draftBinding ? checkOfficialBinding(draftBinding) : null
      const restriction = draftOfficial && !draftOfficial.ok ? draftOfficial.message : ''
      // 键位写法本身解析失败（如只写了 ctrl）时，与官方校验失败同样置灰按钮。
      const draftInvalid = draftParsed !== undefined && draftParsed.error !== undefined
      const inputProps = {
        value: text,
        readOnly: !manual,
        'aria-label': '快捷键录制框',
        // 手动输入：每次键入都过一遍解析，格式错了立刻说，不等到保存。
        onChange: manual
          ? (event) => {
            const next = event && event.target && typeof event.target.value === 'string' ? event.target.value : ''
            setText(next)
            if (next.trim() === '') { setState(''); return }
            const parsed = parseHotkeyDetailed(next)
            if (parsed.error !== undefined) {
              setState('无法使用：' + parsed.error, true)
              return
            }
            const official = checkOfficialBinding(parsed.binding)
            setState(official.ok ? '写法可用，点「保存」生效。' : official.message, !official.ok)
          }
          : () => {},
        onFocus: manual
          ? undefined
          : () => {
            setRecording(true)
            setState('按下所需组合（Esc 取消）')
          },
        onBlur: manual ? undefined : () => setRecording(false),
        spellCheck: false,
        title: manual ? '直接输入键位，例如 ctrl+alt+P' : '点击后按下所需组合',
        'aria-invalid': restriction !== '' ? true : undefined,
        style: {
          width: '240px', fontFamily: 'monospace', marginRight: '8px',
          cursor: manual ? 'text' : 'pointer',
          borderColor: restriction !== '' ? DANGER : undefined,
        },
      }
      const input = Primitives.Input
        ? React.createElement(Primitives.Input, inputProps)
        : React.createElement('input', {
          ...inputProps,
          style: {
            ...inputProps.style, padding: '6px 10px', borderRadius: '6px',
            border: '1px solid ' + (restriction !== '' ? DANGER : 'var(--dsh-border, #555)'),
            background: 'transparent', color: 'inherit',
          },
        })
      const button = (label, onClick, variant, disabled) => {
        if (Primitives.Button) {
          return React.createElement(Primitives.Button, {
            variant: variant || 'outline', size: 'md', onClick, disabled: Boolean(disabled),
            style: { marginRight: '8px', opacity: disabled ? 0.5 : undefined },
          }, label)
        }
        return React.createElement('button', {
          type: 'button', onClick, disabled: Boolean(disabled),
          style: {
            padding: '6px 14px', borderRadius: '6px', cursor: disabled ? 'not-allowed' : 'pointer',
            border: '1px solid var(--dsh-border, #555)', background: 'transparent', color: 'inherit',
            marginRight: '8px', opacity: disabled ? 0.5 : undefined,
          },
        }, label)
      }
      // 自动发送：默认关闭。延时发送期间按 Esc 能取消，文案里写明。
      const autoSendOn = Boolean(snap && snap.value && snap.value.autoSend === true)
      const autoSendDelay = clampDelay(snap && snap.value ? snap.value.autoSendDelay : 0)
      const autoSendBusy = snap && snap.value && snap.value.autoSendBusy === 'enter' ? 'enter' : 'queue'
      const tipButton = (key, label) => React.createElement('button', {
        type: 'button',
        'aria-label': label,
        'aria-expanded': tip === key,
        onClick: (event) => {
          event.preventDefault()
          event.stopPropagation()
          setTip(tip === key ? null : key)
        },
        style: {
          width: '22px', height: '22px', padding: 0, marginLeft: '4px',
          borderRadius: '50%', cursor: 'pointer', lineHeight: 1,
          border: '1px solid var(--dsh-border, #555)', background: 'transparent',
          color: 'var(--dsw-alias-label-secondary, #a3a3a3)', fontSize: '12px',
        },
      }, '?')
      const triggerBlock = React.createElement('div', {
        style: { marginTop: '14px', display: 'flex', alignItems: 'center', flexWrap: 'wrap', gap: '12px', fontSize: '13px' },
      },
        React.createElement('label', {
          style: { display: 'flex', alignItems: 'center', gap: '8px', lineHeight: 1.4 },
        },
          '触发方式：',
          React.createElement('select', {
            value: trigger,
            'aria-label': '触发方式',
            onChange: (event) => {
              void setAutoSendOptions('triggerMode', event.target.value === 'hold' ? 'hold' : 'toggle')
            },
            style: { height: '30px', padding: '4px 8px', borderRadius: '6px', boxSizing: 'border-box' },
          },
            React.createElement('option', { value: 'toggle' }, '按一次切换'),
            React.createElement('option', { value: 'hold' }, '按住说话')),
          tipButton('trigger', '触发方式说明')),
        trigger === 'hold'
          ? React.createElement('label', {
            style: { display: 'flex', alignItems: 'center', gap: '6px', lineHeight: 1.4 },
          },
            '最短按住时长：',
            React.createElement('select', {
              value: String(savedHoldMin),
              'aria-label': '最短按住时长毫秒',
              onChange: (event) => {
                const next = clampHoldMin(Number(event.target.value))
                if (next !== savedHoldMin) void setAutoSendOptions('holdMinMs', next)
              },
              style: { width: '86px', height: '30px', padding: '4px 8px', borderRadius: '6px', boxSizing: 'border-box' },
            }, HOLD_MIN_OPTIONS.map((option) => React.createElement('option', {
              key: option,
              value: String(option),
            }, String(option)))),
            '毫秒',
            tipButton('hold', '最短按住时长说明'))
          : null,
        (tip === 'trigger' || tip === 'hold') ? React.createElement('p', {
          role: 'note',
          style: { flexBasis: '100%', margin: 0, fontSize: '12px', lineHeight: 1.6, opacity: 0.8 },
        }, tip === 'trigger'
          ? (trigger === 'hold'
            ? '按住触发键录音，松开结束并识别。'
            : '按一次开始录音，再按一次停止并识别。')
          : '短于该时长的按压会取消本次录音，不插入、不发送。') : null)

      const autoSendBlock = React.createElement('div', {
        style: {
          marginTop: '14px', padding: '10px 12px', borderRadius: '8px',
          border: '1px solid var(--dsw-alias-border-l2, rgba(127, 127, 127, 0.25))',
          fontSize: '13px',
        },
      },
        React.createElement('label', {
          style: { display: 'flex', alignItems: 'center', gap: '8px', cursor: 'pointer', lineHeight: 1.4 },
        },
          React.createElement('input', {
            type: 'checkbox',
            checked: autoSendOn,
            'aria-label': '识别完成后自动发送',
            onChange: (event) => { void setAutoSendOptions('autoSend', event.target.checked) },
          }),
          '识别完成后自动发送'),
        React.createElement('div', {
          style: {
            marginTop: '10px', marginLeft: '22px', paddingLeft: '12px',
            borderLeft: '2px solid var(--dsw-alias-border-l2, rgba(127, 127, 127, 0.25))',
            display: 'flex', alignItems: 'center', flexWrap: 'wrap', gap: '12px',
            opacity: autoSendOn ? 1 : 0.55,
          },
        },
          React.createElement('label', {
            style: { display: 'flex', alignItems: 'center', gap: '6px', lineHeight: 1.4 },
          },
            '繁忙时发送：',
            React.createElement('select', {
              value: autoSendBusy,
              'aria-label': '自动发送方式',
              disabled: !autoSendOn,
              onChange: (event) => {
                void setAutoSendOptions('autoSendBusy', event.target.value === 'enter' ? 'enter' : 'queue')
              },
              style: { height: '30px', padding: '4px 8px', borderRadius: '6px', boxSizing: 'border-box' },
            },
              React.createElement('option', { value: 'queue' }, '排队发送'),
              React.createElement('option', { value: 'enter' }, '插队发送')),
            tipButton('busy', '繁忙时发送说明')),
          React.createElement('label', {
            style: { display: 'flex', alignItems: 'center', gap: '6px', lineHeight: 1.4 },
          },
            '发送延时：',
            React.createElement('input', {
              type: 'number',
              min: 0,
              max: MAX_AUTO_SEND_DELAY,
              step: 1,
              value: delayText,
              'aria-label': '自动发送延时秒数',
              disabled: !autoSendOn,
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
              style: { width: '64px', height: '30px', padding: '4px 8px', borderRadius: '6px', boxSizing: 'border-box' },
            }),
            '秒',
            tipButton('delay', '发送延时说明'))),
        tip === null ? null : React.createElement('p', {
          role: 'note',
          style: { margin: '8px 0 0 22px', fontSize: '12px', lineHeight: 1.6, opacity: 0.8 },
        }, tip === 'busy'
          ? (autoSendBusy === 'enter'
            ? '插队发送会读取 DSH 的「繁忙时的发送行为」；读取不到时不发送。仅在识别结果确认插入草稿后才发送；编辑器不可用时退回提交接口。'
            : '繁忙时进入消息队列；仅在识别结果确认插入草稿后才发送。')
          : '范围 0–60 秒，0 = 立即；倒计时期间按 Esc 取消。录音取消、未识别出文本、草稿变动或插入失败时不发送。'),
      )
      const helpLink = (key, label) => React.createElement('button', {
        type: 'button',
        'aria-haspopup': 'dialog',
        onClick: () => setHelpSection(key),
        style: {
          marginLeft: '8px', padding: 0, border: 0, background: 'none',
          color: 'var(--dsw-alias-label-brand, #4c9aff)', fontSize: '12px',
          fontWeight: 400, cursor: 'pointer', textDecoration: 'underline',
        },
      }, label || '说明')
      const sectionHeader = (label, helpKey) => React.createElement('h4', {
        style: {
          display: 'flex', alignItems: 'center',
          margin: '18px 0 10px', paddingBottom: '6px', fontSize: '13px', fontWeight: 600,
          borderBottom: '1px solid var(--dsw-alias-border-l2, rgba(127, 127, 127, 0.25))',
        },
      }, label, helpKey ? helpLink(helpKey) : null)

      useModalDialog(helpSection !== null, () => setHelpSection(null), helpRef)
      const helpTitle = helpSection === 'input' ? '键位录入说明' : '键位设置说明'
      const helpRows = helpSection === 'input'
        ? [
          '点击输入框后直接按下组合键，例如 Ctrl+Alt+P；录制中按 Esc 只取消本次录制。',
          '不想按键时点「手动输入」，写 ctrl+alt+P 这类文本，再点「保存」。',
          '输入框下的红字会说明当前键为什么不能保存；完整的键位规则见上方「键位设置 说明」。',
        ]
        : (helpSection === 'keys'
        ? [
          '键位由修饰键 + 一个按键组成，必须包含 Ctrl、Alt 或 ⌘；Shift 只能作为附加修饰键。',
          '可用 F1–F12、字母、数字、符号键、方向键、Home/End、PgUp/PgDn、Ins/Del、Space、Tab、Enter。',
          '小键盘用 num1–num0、num+、num-、num*、num/、num.、numenter、numequal、numcomma；与主键区互不影响。',
          '鼠标用 mouse1–mouse5。侧键 mouse4/mouse5 可单按；桌面版右键 mouse3 可单按；左/中键和网页版右键必须配修饰键。',
          '网页版的 Mouse4/Mouse5 可能被浏览器当作后退/前进，页面脚本无法可靠拦截；需要单按侧键时请用桌面版。',
          '保存前会读取官方快捷键目录：命令冲突、系统/浏览器保留、网页不支持或缺少修饰键都会拒绝保存；服务不可用时允许保存，但会提示没有检查。',
        ] : [])
      const helpDialog = helpSection === null ? null : React.createElement('div', {
        role: 'dialog',
        'aria-modal': 'true',
        'aria-labelledby': 'voice-hotkey-help-title',
        onClick: (event) => { if (event.target === event.currentTarget) setHelpSection(null) },
        style: {
          position: 'fixed', inset: 0, zIndex: 2147483000,
          display: 'flex', alignItems: 'center', justifyContent: 'center',
          background: 'rgba(0, 0, 0, 0.45)',
        },
      },
        React.createElement('div', {
          ref: helpRef,
          tabIndex: -1,
          style: {
            width: '480px', maxWidth: 'calc(100vw - 32px)', maxHeight: 'calc(100vh - 64px)', boxSizing: 'border-box',
            overflowY: 'auto', padding: '20px 22px', borderRadius: '12px',
            fontSize: '13px', lineHeight: 1.7,
            background: 'var(--dsw-alias-bg-base, #1b1b1b)',
            color: 'var(--dsw-alias-label-primary, #f5f5f5)',
            border: '1px solid var(--dsw-alias-border-l2, #4a4a4a)',
            boxShadow: '0 12px 40px rgba(0, 0, 0, 0.35)',
          },
        },
          React.createElement('div', {
            style: { display: 'flex', alignItems: 'flex-start', gap: '12px', marginBottom: '10px' },
          },
            React.createElement('h3', {
              id: 'voice-hotkey-help-title',
              style: { margin: 0, flex: 1, fontSize: '15px' },
            }, helpTitle),
            React.createElement('button', {
              type: 'button',
              'aria-label': '关闭',
              title: '关闭',
              onClick: () => setHelpSection(null),
              style: {
                width: '28px', height: '28px', padding: 0, marginTop: '-4px',
                border: 0, borderRadius: '6px', background: 'transparent',
                color: 'var(--dsw-alias-label-secondary, #a3a3a3)',
                fontSize: '20px', lineHeight: 1, cursor: 'pointer',
              },
            }, '×')),
          React.createElement('ul', { style: { margin: '0', paddingLeft: '20px' } },
            helpRows.map((row, index) => React.createElement('li', {
              key: index,
              style: { marginBottom: '6px' },
            }, row)))))

      return React.createElement('div', null,
        dep.settled && dep.ready === false
          ? React.createElement('p', {
            role: 'alert',
            style: { margin: '0 0 8px', color: DANGER },
          }, MISSING_TEXT)
          : null,
        sectionHeader('键位设置', 'keys'),
        React.createElement('div', {
          style: { display: 'flex', alignItems: 'center', flexWrap: 'wrap', rowGap: '8px' },
        }, input,
          React.createElement('button', {
            type: 'button',
            'aria-label': '键位录入说明',
            title: '键位录入说明',
            onClick: () => setHelpSection('input'),
            style: {
              width: '26px', height: '26px', marginRight: '8px', padding: 0,
              borderRadius: '50%', cursor: 'pointer', lineHeight: 1,
              border: '1px solid ' + (restriction !== '' ? DANGER : 'var(--dsh-border, #555)'),
              background: 'transparent',
              color: restriction !== '' ? DANGER : 'var(--dsw-alias-label-secondary, #a3a3a3)',
            },
          }, '?'),
          hintButton(manual ? '回到录制' : '手动输入', () => {
            const next = !manual
            setManual(next)
            setRecording(false)
            setState(next
              ? '已切换为手动输入：直接输入键位写法，点「保存」生效。'
              : '已切回录制：点击输入框后按下所需组合。')
          }, 'brand'),
          button('保存', save, undefined, restriction !== '' || text.trim() === '' || draftInvalid),
          button('设为默认', setAsDefault, undefined, restriction !== '' || draftInvalid), button('恢复默认', reset), button('清空', clear),
          React.createElement('span', {
            style: {
              marginLeft: 'auto', display: 'flex', alignItems: 'center', gap: '6px',
              fontSize: '13px', opacity: 0.85, whiteSpace: 'nowrap',
            },
          },
            '默认键位：', React.createElement('code', null, defaultLabel === '' ? '未设置' : defaultLabel),
            React.createElement('span', { style: { marginLeft: '12px' } }, '当前生效：'),
            React.createElement('code', {
              style: effective !== null && effective !== undefined
                ? { color: 'var(--dsw-alias-label-success, #3fb950)' }
                : undefined,
            }, effective !== null && effective !== undefined
              ? displayHotkey(effective)
              : (raw === '' ? '未绑定（已停用）' : '(无效)')))),
        restriction !== ''
          ? React.createElement('p', {
            role: 'alert',
            style: { margin: '0 0 8px', color: DANGER, fontSize: '13px', lineHeight: 1.6 },
          }, '⚠ ' + restriction)
          : (conflict === ''
            ? null
            : React.createElement('p', {
              role: 'alert',
              style: { margin: '0 0 8px', color: DANGER, fontSize: '13px', lineHeight: 1.6 },
            }, '⚠ ' + conflict)),
        sectionHeader('录音与发送'),
        triggerBlock,
        autoSendBlock,
        raw === ''
          ? React.createElement('p', {
            role: 'note',
            style: { margin: '12px 0 0', padding: '10px 12px', borderRadius: '8px', fontSize: '13px', lineHeight: 1.6, background: 'var(--dsw-alias-bg-layer-1, rgba(127,127,127,0.12))', color: 'var(--dsw-alias-label-secondary, #9aa0a6)' },
          }, PLATFORM_NOTICE)
          : null,
        state === ''
          ? null
          : React.createElement('p', {
            role: stateBad ? 'alert' : 'status',
            style: { margin: '8px 0 0', color: stateBad ? DANGER : undefined },
          }, state),
        helpDialog,
      )
    }

    // Minimal focus management for the two plugin-owned modal dialogs. Recording
    // a hotkey consumes Escape first; a second Escape closes the dialog.
    function useModalDialog(active, onClose, containerRef) {
      const closeRef = React.useRef(onClose)
      closeRef.current = onClose
      React.useEffect(() => {
        if (!active) return undefined
        const previous = document.activeElement
        const node = containerRef.current
        const focusable = node && typeof node.querySelectorAll === 'function'
          ? Array.from(node.querySelectorAll('button:not([disabled]), input:not([disabled]), [tabindex="0"]'))
          : []
        const first = focusable[0] || node
        if (first && typeof first.focus === 'function') first.focus()
        const onKey = (event) => {
          if (event.key === 'Escape') {
            if (recordingHotkey) return
            event.preventDefault()
            event.stopPropagation()
            closeRef.current()
            return
          }
          if (event.key !== 'Tab' || focusable.length === 0) return
          const current = document.activeElement
          const at = focusable.indexOf(current)
          if (event.shiftKey && (at <= 0)) {
            event.preventDefault()
            focusable[focusable.length - 1].focus()
          } else if (!event.shiftKey && (at === focusable.length - 1 || at < 0)) {
            event.preventDefault()
            focusable[0].focus()
          }
        }
        window.addEventListener('keydown', onKey, true)
        return () => {
          window.removeEventListener('keydown', onKey, true)
          if (previous && previous.isConnected !== false && typeof previous.focus === 'function') previous.focus()
        }
      }, [active, containerRef])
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
          setListening(false)
        }
        const onKey = (event) => {
          event.preventDefault()
          event.stopPropagation()
          if (event.key === 'Escape') {
            setPending('')
            setSetupNote('已取消')
            setListening(false)
            recordingHotkey = false
            if (event.target && typeof event.target.blur === 'function') event.target.blur()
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
      const dialogRef = React.useRef(null)
      const dialogOpen = missing ? !closed : unbound && !setupClosed
      const dismissDialog = () => {
        if (missing) setClosed(true)
        else setSetupClosed(true)
        if (typeof props.onDismiss === 'function') props.onDismiss()
      }
      useModalDialog(dialogOpen, dismissDialog, dialogRef)
      const closeSetup = dismissDialog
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
        const official = checkOfficialBinding(parsed.binding)
        if (!official.ok) {
          setSetupNote(official.message)
          return
        }
        setSetupBusy(true)
        try {
          let snap
          try { snap = form.getSnapshot() } catch (error) { snap = undefined }
          const ok = await form.mutate([{ op: 'set', path: ['hotkey'], value: pending }], snap && snap.revision)
          if (ok) {
            setSetupClosed(true)
            if (typeof props.onDismiss === 'function') props.onDismiss()
            return
          }
          setSetupNote('保存失败，请重试。')
        } catch (error) {
          setSetupNote('保存失败，请重试。')
        } finally {
          setSetupBusy(false)
        }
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
            ref: dialogRef,
            tabIndex: -1,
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
          ref: dialogRef,
          tabIndex: -1,
          style: {
            position: 'relative',
            width: '420px', maxWidth: 'calc(100vw - 32px)', padding: '20px 22px',
            borderRadius: '12px', fontSize: '13px', lineHeight: 1.7,
            background: 'var(--dsw-alias-bg-base, #1b1b1b)',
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
    function ShortcutBadge(props) {
      const dep = useDependency()
      const label = useHotkeyLabel()
      const conflict = useConflictText()
      const [hover, setHover] = React.useState(false)
      const anchorRef = React.useRef(null)
      const latest = React.useRef({})
      const hasSession = Boolean(props && props.sessionId !== undefined && typeof props.useInput === 'function')
      // Slot standardProps are stable for a mounted slot. The dummy keeps older
      // shells and isolated tests renderable without the conversation facade.
      const useInput = hasSession ? props.useInput : () => undefined
      const input = useInput((value) => value)
      latest.current = { input, inputActions: props && props.inputActions }
      React.useEffect(() => {
        if (!hasSession) return undefined
        return registerComposer(props, anchorRef, latest)
      }, [hasSession, props && props.sessionId, anchorRef, latest])
      const missing = dep.settled && dep.ready === false
      const unbound = label === '未绑定'
      const invalid = label === '配置无效'
      const unavailable = missing || unbound || invalid
      const colour = unavailable ? DANGER : 'var(--dsw-alias-label-tertiary, #9aa0a6)'
      return React.createElement('button', {
        ref: anchorRef,
        type: 'button',
        onClick: missing ? openVoicePlugin : openPluginDetails,
        onFocus: () => noteComposer(props && props.sessionId),
        onMouseDown: () => noteComposer(props && props.sessionId),
        'data-unbound': unbound || invalid ? 'true' : undefined,
        onMouseEnter: () => setHover(true),
        onMouseLeave: () => setHover(false),
        title: missing
          ? '语音插件未启用，快捷键暂不可用（点击查看「语音输入」）'
          : unbound
            ? '尚未设置快捷键，语音输入快捷键暂不可用（点击设置）'
            : invalid
              ? '键位配置无效，快捷键暂不可用（点击重新设置）'
              : '语音快捷键：' + label + (conflict === '' ? '' : '；' + conflict) + '（点击修改）',
        'aria-label': unbound || invalid ? '语音快捷键 ' + label + '（点击设置）' : '语音快捷键 ' + label,
        style: {
          display: 'inline-flex', alignItems: 'center', justifyContent: 'center',
          width: '24px', height: '22px', padding: 0,
          border: 'none', borderRadius: '6px', cursor: 'pointer',
          background: hover ? 'var(--dsw-alias-bg-layer-2, rgba(255, 255, 255, 0.08))' : 'transparent',
          color: colour, opacity: unavailable ? 1 : 0.85,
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
      if (kindOfHint === 'autosend' || kindOfHint === 'status') {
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

    let disposePreviousApply
    let diagnosticOwner
    function disposeHandle(handle) {
      try {
        if (typeof handle === 'function') handle()
        else if (handle && typeof handle.dispose === 'function') handle.dispose()
      } catch (error) {
        /* already disposed */
      }
    }

    return {
      apply(ctx) {
        // A repeated apply must not leave two global listeners or let an old
        // cleanup tear down the new runtime.
        if (disposePreviousApply) disposePreviousApply()
        clearHint()
        cancelAutoSend(false)
        appCtx = ctx
        const owner = {}
        const ownMonitor = createDependencyMonitor(ctx)
        monitor = ownMonitor
        let binding = null
        // 键位变化后重算冲突提示；官方服务不可用时保持为空操作。
        let refreshConflicts = () => {}
        setHotkeyLabel('未绑定')
        let mode = 'default'
        let currentMode = 'default'
        let cleaned = false
        const cleanups = []
        const addCleanup = (dispose) => { if (typeof dispose === 'function') cleanups.push(dispose) }

        const publish = (nextMode) => {
          if (typeof nextMode === 'string') currentMode = nextMode
          const state = ownMonitor.state
          diagnosticOwner = owner
          window.__voiceHotkey = {
            mode: currentMode,
            hotkey: binding === null ? hotkeyLabel : displayHotkey(binding),
            dependency: state.ready === true,
            dependencyState: { ready: state.ready === true, settled: state.settled, changes: state.changes },
            toggle: () => toggle(currentComposer()),
          }
        }
        const mark = (nextMode) => {
          if (typeof nextMode === 'string') mode = nextMode
          try {
            const state = ownMonitor.state
            const flag = state.settled && state.ready === false ? '-nodep' : ''
            document.title = document.title.replace(/\s*·voice:[a-z-]+/u, '') + ' ·voice:' + mode + flag
          } catch (error) {
            /* ignore */
          }
        }
        const cleanup = () => {
          if (cleaned) return
          cleaned = true
          for (let at = cleanups.length - 1; at >= 0; at -= 1) {
            try { cleanups[at]() } catch (error) { /* continue cleanup */ }
          }
          cleanupHold()
          cancelAutoSend(false)
          composerSessions.clear()
          activeComposerId = undefined
          recordingHotkey = false
          triggerMode = 'toggle'
          holdMinMs = HOLD_MIN_DEFAULT
          shortcutService = undefined
          clearHint()
          if (monitor === ownMonitor) monitor = undefined
          if (appCtx === ctx) appCtx = undefined
          try { document.title = document.title.replace(/\s*·voice:[a-z-]+/u, '') } catch (error) { /* ignore */ }
          if (diagnosticOwner === owner) {
            try { delete window.__voiceHotkey } catch (error) { window.__voiceHotkey = undefined }
            diagnosticOwner = undefined
          }
          if (disposePreviousApply === cleanup) disposePreviousApply = undefined
        }
        disposePreviousApply = cleanup

        ctx.effect(() => {
          const offMonitor = ownMonitor.subscribe(() => {
            if (ownMonitor.state.ready === true && hintKind === 'dependency') clearHint()
            if (ownMonitor.state.ready === false) cancelAutoSend(false)
            mark()
            publish()
          })
          const stopMonitor = ownMonitor.start()
          addCleanup(offMonitor)
          addCleanup(stopMonitor)

          const runHotkey = (event) => {
            if (!hasVoiceDependency(ctx)) {
              // Keep the documented non-invasive behaviour: explain, but let the
              // original key combination continue to the app/browser.
              showHint(HINT_TEXT)
              return false
            }
            event.preventDefault()
            event.stopPropagation()
            const session = currentComposer()
            if (triggerMode === 'hold') {
              try {
                beginHold(session, event)
              } catch (error) {
                console.warn('[voice-hotkey] 按住说话启动失败：', error)
                showHint('语音输入启动失败，请使用麦克风按钮重试。', 'status')
              }
              return true
            }
            const starting = Boolean(session && !voiceRow(session.root))
            if (starting) cancelAutoSend(false)
            try {
              const problem = toggle(session)
              if (problem !== undefined) {
                showHint(problem, 'status')
                return true
              }
              if (starting && autoSend) {
                if (!autoSendSupported(session)) {
                  showHint('当前版本无法确认会话草稿，已停用本次自动发送；热键仍可使用。', 'status')
                  return true
                }
                watchDictation(session)
              }
            } catch (error) {
              console.warn('[voice-hotkey] 切换失败：', error)
              showHint('语音输入切换失败，请使用麦克风按钮重试。', 'status')
            }
            // 本次按键已被我们消费（preventDefault 已执行），调用方可据此
            // 决定要不要继续吞掉后续事件（右键的 contextmenu）。
            return true
          }

          const onKeyDown = (event) => {
            noteComposerActivity(event.target)
            if (recordingHotkey || event.repeat) return
            if (binding === null || binding.mouse !== undefined || !matches(event, binding)) return
            if (holdState) return
            runHotkey(event)
          }
          const onKeyUp = (event) => {
            // 松开不检查 recordingHotkey：按住期间进配置页录制，松手也要能停止录音。
            if (!holdState) return
            const held = holdState
            // 无 event.code 的环境（旧内核、桩）先松 Shift 时 keyup 会报小写
            //（'p' 对按下的 'P'），按不区分大小写兜底，避免挂到 120 秒上限。
            const sameKey = held.code !== ''
              ? event.code === held.code
              : typeof event.key === 'string' && event.key.toLowerCase() === held.key.toLowerCase()
            if (!sameKey) return
            event.preventDefault()
            event.stopPropagation()
            stopHold(false)
          }
          // 右键作为热键触发后，浏览器/壳还会在同一串点击上派发 contextmenu；
          // 只有真的消费了这次右键才吞掉它，缺依赖或没命中时照常弹菜单。
          let suppressContextMenu = false
          const onMouseDown = (event) => {
            noteComposerActivity(event.target)
            if (recordingHotkey) return
            suppressContextMenu = false
            if (binding === null || !matchesMouse(event, binding)) return
            if (holdState) return
            suppressContextMenu = runHotkey(event) === true && event.button === 2
          }
          const onMouseUp = (event) => {
            // 松开不检查 recordingHotkey，理由同 onKeyUp。
            if (!holdState || holdState.button === undefined) return
            if (event.button !== holdState.button) return
            event.preventDefault()
            event.stopPropagation()
            stopHold(false)
          }
          const onWindowBlur = () => {
            if (holdState) stopHold(true)
          }
          const onVisibilityChange = () => {
            if (typeof document.visibilityState === 'string' && document.visibilityState === 'hidden' && holdState) {
              stopHold(true)
            }
          }
          const onContextMenu = (event) => {
            if (recordingHotkey) {
              // 录制中的右键会被输入框捕获为键位，菜单本身只会碍事。
              event.preventDefault()
              return
            }
            if (!suppressContextMenu) return
            suppressContextMenu = false
            event.preventDefault()
          }
          const onFocusIn = (event) => noteComposerActivity(event.target)
          const onEscape = (event) => {
            if (event.key !== 'Escape' || recordingHotkey) return
            if (autoSession === undefined && autoSendTimer === undefined) return
            cancelAutoSend(true)
          }
          // Stop-and-transcribe is the only voice-toolbar action that keeps an
          // auto-send session alive. Cancel, retry and conflict insertion all
          // require a fresh user decision and must never inherit this session.
          const onVoiceActivityClick = (event) => {
            if (!autoSession || !event.target || typeof event.target.closest !== 'function') return
            const button = event.target.closest('button')
            const row = button && typeof button.closest === 'function' ? button.closest('[data-voice-activity]') : undefined
            if (!row || row !== voiceRow(autoSession.root)) return
            const phase = row.getAttribute('data-voice-activity')
            const label = (button.getAttribute('aria-label') || '').trim()
            if (phase === 'recording' && STOP.test(label)) return
            cancelAutoSend(true)
          }
          window.addEventListener('keydown', onKeyDown, true)
          window.addEventListener('keydown', onEscape, true)
          window.addEventListener('keyup', onKeyUp, true)
          window.addEventListener('mousedown', onMouseDown, true)
          window.addEventListener('mouseup', onMouseUp, true)
          window.addEventListener('contextmenu', onContextMenu, true)
          window.addEventListener('focusin', onFocusIn, true)
          window.addEventListener('click', onVoiceActivityClick, true)
          window.addEventListener('blur', onWindowBlur)
          document.addEventListener('visibilitychange', onVisibilityChange)
          addCleanup(() => {
            window.removeEventListener('keydown', onKeyDown, true)
            window.removeEventListener('keydown', onEscape, true)
            window.removeEventListener('keyup', onKeyUp, true)
            window.removeEventListener('mousedown', onMouseDown, true)
            window.removeEventListener('mouseup', onMouseUp, true)
            window.removeEventListener('contextmenu', onContextMenu, true)
            window.removeEventListener('focusin', onFocusIn, true)
            window.removeEventListener('click', onVoiceActivityClick, true)
            window.removeEventListener('blur', onWindowBlur)
            document.removeEventListener('visibilitychange', onVisibilityChange)
          })

          const disposeSlots = ctx.inject(['slots'], (slotsCtx) => {
            const slots = slotsCtx.slots
            if (!slots || typeof slots.inject !== 'function') return undefined
            const register = (key, component, id) => {
              try {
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
              register('plugins.bundle.activation', ActivationNotice),
              register('plugins.detail.badge', DependencyBadge, 'voice-hotkey-dependency'),
              register('conversation.input.right', ShortcutBadge, 'voice-hotkey-badge'),
              register('conversation.composer.dock', ComposerHint, 'voice-hotkey-hint'),
            ]
            return () => {
              for (const dispose of disposers) disposeHandle(dispose)
            }
          })
          addCleanup(() => disposeHandle(disposeSlots))

          const disposeConfig = ctx.inject(['configForms'], (configCtx) => {
            const forms = configCtx.configForms
            if (!forms || typeof forms.get !== 'function' || typeof forms.describe !== 'function') return undefined
            shellConfigForms = forms
            const describe = forms.describe()
            let activeForm
            let unbindForm
            let boundNs

            const resolveNamespace = () => {
              let view
              try { view = describe.getSnapshot().view } catch (error) { return undefined }
              const namespaces = (view && view.namespaces) || []
              for (const id of ENTRY_IDS) {
                for (const row of namespaces) if (row.ns === id) return row.ns
              }
              const candidates = namespaces.filter((row) => row.value && typeof row.value === 'object'
                && 'hotkey' in row.value && 'defaultHotkey' in row.value
                && 'autoSend' in row.value && 'autoSendDelay' in row.value)
              return candidates.length === 1 ? candidates[0].ns : undefined
            }
            const unbindActive = () => {
              if (unbindForm) unbindForm()
              unbindForm = undefined
              activeForm = undefined
              boundNs = undefined
              setSharedForm(undefined)
            }
            const pull = () => {
              if (!activeForm) return
              let snap
              try { snap = activeForm.getSnapshot() } catch (error) { return }
              const nextAutoSend = Boolean(snap && snap.value && snap.value.autoSend === true)
              if (autoSend && !nextAutoSend) cancelAutoSend(false)
              autoSend = nextAutoSend
              autoSendDelaySeconds = clampDelay(snap && snap.value ? snap.value.autoSendDelay : 0)
              autoSendBusy = snap && snap.value && snap.value.autoSendBusy === 'enter' ? 'enter' : 'queue'
              const nextTrigger = snap && snap.value && snap.value.triggerMode === 'hold' ? 'hold' : 'toggle'
              if (nextTrigger !== triggerMode) {
                if (holdState) stopHold(true)
                triggerMode = nextTrigger
              }
              holdMinMs = clampHoldMin(snap && snap.value ? snap.value.holdMinMs : HOLD_MIN_DEFAULT)
              const text = resolveRaw(snap && snap.value ? snap.value.hotkey : undefined)
              if (text === '') {
                binding = null
                setHotkeyLabel('未绑定')
                publish('config')
                mark('config')
                refreshConflicts()
                return
              }
              const parsed = parseHotkeyDetailed(text)
              if (parsed.error !== undefined || parsed.binding === null) {
                binding = null
                setHotkeyLabel('配置无效')
                console.warn('[voice-hotkey] 无法解析键位：', text)
                publish('config')
                mark('config')
                refreshConflicts()
                return
              }
              binding = parsed.binding
              setHotkeyLabel(displayHotkey(binding))
              publish('config')
              mark('config')
              refreshConflicts()
            }
            const sync = () => {
              const ns = resolveNamespace()
              if (ns === boundNs) return
              unbindActive()
              if (!ns) {
                autoSend = false
                autoSendBusy = 'queue'
                autoSendDelaySeconds = 0
                cancelAutoSend(false)
                binding = null
                setHotkeyLabel('未绑定')
                publish('config')
                mark('config')
                return
              }
              const nextForm = forms.get(ns)
              if (!nextForm) return
              boundNs = ns
              activeForm = nextForm
              setSharedForm(activeForm)
              pull()
              if (typeof activeForm.subscribe === 'function') unbindForm = activeForm.subscribe(pull)
            }

            let unbindDescribe
            try { unbindDescribe = describe.subscribe(sync) } catch (error) { unbindDescribe = undefined }
            if (typeof describe.ensure === 'function') {
              try { describe.ensure().catch(() => {}) } catch (error) { /* ignore */ }
            }
            sync()
            return () => {
              if (shellConfigForms === forms) shellConfigForms = undefined
              unbindActive()
              if (unbindDescribe) unbindDescribe()
            }
          })
          addCleanup(() => disposeHandle(disposeConfig))

          // 已保存键位的实时冲突提示：只读官方服务，不注册、不自动解绑；
          // 保存时是否拦截由 checkOfficialBinding() 负责。服务不在（旧壳、
          // 未随装的页面）就整段沉默；鼠标键和小键盘官方目录管不到，跳过。
          const disposeShortcuts = ctx.inject(['shortcuts'], (scope) => {
            const shortcuts = scope.shortcuts
            if (!shortcuts || typeof shortcuts.describeBinding !== 'function') return undefined
            shortcutService = shortcuts
            const unsubs = []
            const recompute = () => {
              if (binding === null) { setConflictText(''); return }
              const official = toOfficialBinding(binding)
              if (official === null) { setConflictText(''); return }
              let described
              try {
                described = shortcuts.describeBinding(official)
              } catch (error) {
                setConflictText('')
                return
              }
              const issue = described && described.issue
              const conflicts = described && Array.isArray(described.conflicts) ? described.conflicts : []
              if (conflicts.length === 0) {
                setConflictText(issue
                  ? '当前环境保留了这个组合，快捷键无法使用；请换一个键。'
                  : '')
                return
              }
              let labels = conflicts
              try {
                const rows = shortcuts.catalog && typeof shortcuts.catalog.getSnapshot === 'function'
                  ? shortcuts.catalog.getSnapshot()
                  : []
                if (Array.isArray(rows)) {
                  labels = conflicts.map((id) => {
                    const row = rows.find((item) => item && item.id === id)
                    return (row && row.label) || id
                  })
                }
              } catch (error) { /* labels 退回 id */ }
              const shown = labels.slice(0, 3).join('、') + (labels.length > 3 ? ' 等' : '')
              setConflictText('这个组合已被「' + shown + '」占用，两边会同时响应；建议换一个键。')
            }
            refreshConflicts = recompute
            try { unsubs.push(shortcuts.catalog.subscribe(recompute)) } catch (error) { /* 目录不可订阅就算了 */ }
            recompute()
            return () => {
              if (shortcutService === shortcuts) shortcutService = undefined
              refreshConflicts = () => {}
              for (const off of unsubs) { try { off() } catch (error) { /* already gone */ } }
              setConflictText('')
            }
          })
          addCleanup(() => disposeHandle(disposeShortcuts))

          publish('default')
          mark('default')
          return cleanup
        }, 'voice-hotkey: configurable dictation toggle')
      },
    }
  },
})
