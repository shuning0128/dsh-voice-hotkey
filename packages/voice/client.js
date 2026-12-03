window.__ModuleLoader__.load({
  // 这里必须写字面量：加载器读取 id 时 factory 还没执行，读不到下方的
  // BUNDLE_CONFIG_KEY 常量。它等于本包的包名（浏览器半只挂裸包名行），
  // 而 BUNDLE_CONFIG_KEY 是 bundle 的名字，是另一件事。
  id: '@shuning0128/dsh-voice-hotkey-voice',
  factory(require) {
    const React = require('react')
    // 外壳提供的设计原子组件（Button/Input）；旧外壳没有暴露这个包时退回原生元素。
    let Primitives = {}
    try { Primitives = require('@deepseek-ai/dsh-client-ui-primitives') } catch (error) { Primitives = {} }
    // 语音输入插件各语言版本里录音/停止按钮的 aria-label。
    const START = /^(开始录音|Start recording|Empezar a grabar|Commencer l'enregistrement|Starten Sie die Aufnahme|Начать запись|Comece a gravar|録音を開始)$/
    const STOP = /^(停止并识别|Stop and transcribe|Detener y transcribir|Arrêtez et transcrivez|Stoppen Sie und transkribieren Sie|Остановись и перепиши|Pare e transcreva|停止して文字起こし)$/
    // 录音中语音条目的第一颗按钮是「放弃本次」。已知语言按文案匹配，
    // 匹配不到时退回条目里的第一颗按钮（见下方结构兜底）。
    const CANCEL = /^(取消|Cancel|Cancelar|Annuler|Abbrechen|Отмена|Отменить|キャンセル|취소|Discard|Descartar|Ignorer|Verwerfen|破棄|버리기)$/iu
    // 旧存档兼容值：0.2.0 前保存过 primary+F8 的用户，经 friendlyText() 映射成
    // 当前写法展示。它不是新装机默认键位（见 PLATFORM_DEFAULT_RAW），别改回带默认键。
    const DEFAULT_HOTKEY = 'primary+F8'
    const ENTRY_IDS = ['voice-hotkey', 'include:voice-hotkey']
    // 朗读组件的命名空间：插件内互斥要读它已保存的键位，否则两个组件会用
    // 同一个键同时响应一次按键（两半各自只认自己的绑定，不会互相仲裁）。
    const READ_ALOUD_ENTRY_IDS = ['voice-read-aloud', 'include:voice-read-aloud']
    // 测试桩件在 Node 里跑，没有全局 navigator；没有就当非 mac，别让加载直接抛错。
    const NAVIGATOR = typeof navigator === 'undefined' ? undefined : navigator
    const IS_MAC = Boolean(NAVIGATOR && (/mac/iu.test(NAVIGATOR.platform || '')
      || /mac os/iu.test(NAVIGATOR.userAgent || '')))
    // 桌面壳走 dsh-app:// 协议，浏览器里打开的 Web 版是 http(s)://；只有后者会
    // 被浏览器抢走一部分快捷键，所以规则按这个信号收窄。
    const IS_WEB = (() => {
      try {
        if (typeof location !== 'undefined' && location && typeof location.protocol === 'string') {
          return /^https?:$/iu.test(location.protocol)
        }
      } catch (error) { /* 静默忽略 */ }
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

    // Node-only：解绑定时器的进程保活引用；浏览器没有 unref，静默跳过。
    function safeUnref(timer) {
      if (timer && typeof timer.unref === 'function') timer.unref()
    }

    // 找到同时装着这个槽位和编辑器的最近一层会话容器；
    // 避免抓到别的会话的编辑器或发送按钮。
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

    // 槽位登记自己所属的会话。全局热键作用于当前活跃会话；
    // 焦点和指针活动负责更新这个选择。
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
      lastSessionId = id
      if (activeComposerId === undefined || !composerSessions.has(activeComposerId)) activeComposerId = id
      return () => {
        if (composerSessions.get(id) !== record) return
        composerSessions.delete(id)
        if (activeComposerId === id) activeComposerId = composerSessions.keys().next().value
      }
    }

    function noteComposer(id) {
      if (id === undefined || !composerSessions.has(id)) return
      activeComposerId = id
      lastSessionId = id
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
      // 旧外壳只要恰好有一个会话就能继续用热键；
      // 没有登记过输入状态和提交 API 时不会有自动发送。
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

    // ---- 静音自动停止 ---------------------------------------------------------
    // 轻量能量 VAD：把时域采样换算成 RMS，用自适应底噪分别给出「开口」和
    // 「维持」两个门限；连续若干帧越过开口门限才认定在说话，之后连续低于
    // 维持门限达到设定时长就自动停止。判定（vadStep）与驱动（vadFrame /
    // startVad）分开，便于单测。另开一路麦克风只做分析，音频图不接扬声器——
    // Chromium 一旦把麦克风接到扬声器输出就会关掉回声消除，官方录音会变差。
    const VAD_FRAME_MS = 100
    const VAD_ONSET_FRAMES = 3
    const VAD_START_RATIO = 2.8
    const VAD_KEEP_RATIO = 1.6
    const VAD_MIN_START = 0.008
    const VAD_MIN_KEEP = 0.005
    let vad

    // 输入一帧 RMS，返回 'stop' 表示该停了。state 就地更新。
    function vadStep(state, rms, now, limitMs) {
      if (state.loudFrames === undefined) state.loudFrames = 0
      if (state.noiseRms === undefined) {
        // 第一帧可能已经是说话声，不能整帧拿来当底噪；先取一个受限的起点，
        // 保证第一句也能越过开口门限，后续静音帧会迅速把底噪压下去。
        state.noiseRms = Math.min(Math.max(rms, 0.0005), 0.0025)
      } else if (rms < state.noiseRms) {
        state.noiseRms = Math.max(rms, 0.0005)
      } else if (!state.speaking && state.loudFrames === 0) {
        // 缓慢抬高底噪以适应环境；正在说话或正在确认开口时不学习语音，
        // 否则持续说话会把门限越推越高，最后误判成静音。
        state.noiseRms = Math.min(state.noiseRms * 1.02, 0.05)
      }
      const startAt = Math.max(state.noiseRms * VAD_START_RATIO, VAD_MIN_START)
      const keepAt = Math.max(state.noiseRms * VAD_KEEP_RATIO, VAD_MIN_KEEP)
      if (rms <= keepAt) {
        state.loudFrames = 0
        if (!state.speaking) return undefined
        if (state.quietSince === undefined) state.quietSince = now
        return now - state.quietSince >= limitMs ? 'stop' : undefined
      }
      // 两门限之间算「还在说」：清掉静音计时，但不累计开口帧。开口确认必须
      // 连续越过开口门限，中间夹一帧不够响就重新计数。
      state.quietSince = undefined
      if (rms >= startAt) {
        state.loudFrames += 1
        if (state.loudFrames >= VAD_ONSET_FRAMES) state.speaking = true
      } else if (!state.speaking) {
        state.loudFrames = 0
      }
      return undefined
    }

    function stopVad() {
      const current = vad
      if (!current) return
      vad = undefined
      if (current.timer !== undefined) { clearInterval(current.timer); current.timer = undefined }
      if (current.resumeTimer !== undefined) { clearTimeout(current.resumeTimer); current.resumeTimer = undefined }
      try { if (current.analyser && typeof current.analyser.disconnect === 'function') current.analyser.disconnect() } catch (error) { /* 清理尽力而为 */ }
      try { if (current.source && typeof current.source.disconnect === 'function') current.source.disconnect() } catch (error) { /* 清理尽力而为 */ }
      try { if (current.sink && typeof current.sink.disconnect === 'function') current.sink.disconnect() } catch (error) { /* 清理尽力而为 */ }
      try {
        if (current.stream && typeof current.stream.getTracks === 'function') {
          current.stream.getTracks().forEach((track) => track.stop())
        }
      } catch (error) { /* 清理尽力而为 */ }
      try {
        if (current.audio && typeof current.audio.close === 'function') {
          const closing = current.audio.close()
          // Safari 等实现可能在 close() 后异步 reject；吞掉，避免 unhandledrejection。
          if (closing && typeof closing.catch === 'function') closing.catch(() => {})
        }
      } catch (error) { /* 清理尽力而为 */ }
    }

    function vadFrame(state) {
      if (vad !== state) return
      // 每帧重新找一次当前会话：React 可能重建编辑器节点或重新登记槽位，但仍是
      // 同一个会话，不能因此收摊。只有会话真的换了才释放分析麦克风——不能继续
      // 按旧会话采样，更不能去点新会话的停止按钮。
      const live = currentComposer()
      const sameSession = live !== undefined && state.session !== undefined
        && state.session.token !== undefined && live.token !== undefined
        && (live.token === state.session.token
          || (state.session.token.id !== undefined && live.token.id === state.session.token.id))
      if (state.session && !sameSession) {
        stopVad()
        return
      }
      const row = live ? voiceRow(live.root) : undefined
      const active = row ? row.getAttribute('data-voice-activity') : undefined
      if (active !== 'recording') {
        // 等麦克风权限时不采样；语音行还没渲染出来时给几秒宽限；其余情况说明
        // 录音已经结束（手动停、取消或进入识别），整轮收摊。
        if (active === 'requesting') return
        if (!row && Date.now() - state.startedAt < 3000) return
        stopVad()
        return
      }
      if (!state.analyser) return
      if (state.audio) {
        if (state.audio.state === 'suspended') return
        if (state.audio.state === 'closed') { stopVad(); return }
      }
      let rms
      try {
        state.analyser.getByteTimeDomainData(state.buffer)
        let sum = 0
        for (let at = 0; at < state.buffer.length; at += 1) {
          const sample = (state.buffer[at] - 128) / 128
          sum += sample * sample
        }
        rms = Math.sqrt(sum / state.buffer.length)
      } catch (error) {
        stopVad()
        return
      }
      state.lastRms = rms
      state.frames += 1
      if (vadStep(state, rms, Date.now(), state.limitMs) !== 'stop') return
      // 停止按钮还没就绪时保留分析麦，下一帧再试；录音结束本身也会触发收摊。
      const stop = row ? findButton(STOP, row) : undefined
      if (!stop || buttonDisabled(stop)) return
      stopVad()
      stop.click()
    }

    // 启动失败时提示一次：用户需要知道「静音自动停止没有生效」，而不是毫无反应。
    let vadWarned = false
    function warnVad(reason) {
      if (vadWarned) return
      vadWarned = true
      showHint('静音自动停止没有生效：' + reason + '，本次请手动停止。', 'status')
    }

    function startVad(session, limitMs) {
      stopVad()
      if (!session || !(limitMs > 0)) return
      const media = window.navigator && window.navigator.mediaDevices
      if (!media || typeof media.getUserMedia !== 'function') {
        warnVad('当前环境没有可用的麦克风接口')
        return
      }
      const AudioCtor = window.AudioContext || window.webkitAudioContext
      if (typeof AudioCtor !== 'function') {
        warnVad('当前环境不支持音频分析')
        return
      }
      const state = { session, limitMs, startedAt: Date.now(), frames: 0 }
      vad = state
      // 趁按键手势还在，先把 AudioContext 建好并尝试恢复。等到 getUserMedia
      // 返回之后再建，自动播放策略可能让它一直停在 suspended，分析永远读不到声音。
      let audio
      try {
        audio = new AudioCtor()
      } catch (error) {
        warnVad('音频分析创建失败')
        return
      }
      state.audio = audio
      try {
        const resuming = audio.state === 'suspended' && typeof audio.resume === 'function' ? audio.resume() : undefined
        if (resuming && typeof resuming.catch === 'function') resuming.catch(() => { /* 等 stream 到了再兜底 */ })
      } catch (error) { /* 等 stream 到了再兜底 */ }
      media.getUserMedia({
        audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: false },
      }).then((stream) => {
        if (vad !== state) {
          try { stream.getTracks().forEach((track) => track.stop()) } catch (error) { /* 清理尽力而为 */ }
          return
        }
        // 先登记 stream 再碰音频图：后面任何一步抛错，stopVad() 都能释放麦克风。
        state.stream = stream
        try {
          const source = audio.createMediaStreamSource(stream)
          const analyser = audio.createAnalyser()
          analyser.fftSize = 1024
          // 只接到 MediaStreamDestination：不发声，又让音频图有输出端。
          const sink = audio.createMediaStreamDestination()
          source.connect(analyser)
          analyser.connect(sink)
          state.source = source
          state.sink = sink
          state.analyser = analyser
          state.buffer = new Uint8Array(analyser.fftSize)
        } catch (error) {
          warnVad('音频分析连接失败')
          stopVad()
          return
        }
        // 上下文仍挂起时再试一次恢复；超过两秒不恢复就放弃分析麦，不拖累官方录音。
        if (audio.state === 'suspended') {
          if (typeof audio.resume !== 'function') {
            warnVad('音频分析被系统挂起')
            stopVad()
            return
          }
          try {
            const resuming = audio.resume()
            if (resuming && typeof resuming.catch === 'function') {
              resuming.catch(() => {
                if (vad !== state) return
                warnVad('音频分析被系统挂起')
                stopVad()
              })
            }
          } catch (error) {
            warnVad('音频分析被系统挂起')
            stopVad()
            return
          }
          state.resumeTimer = setTimeout(() => {
            if (vad === state && audio.state === 'suspended') {
              warnVad('音频分析被系统挂起')
              stopVad()
            }
          }, 2000)
          safeUnref(state.resumeTimer)
        }
        state.timer = setInterval(() => vadFrame(state), VAD_FRAME_MS)
        safeUnref(state.timer)
      }).catch(() => {
        if (vad !== state) return
        warnVad('没有拿到麦克风（可能被占用或未授权）')
        stopVad()
      })
    }

    // 控制台诊断：录音期间可在开发者工具里执行 __voiceHotkey.vad()，
    // 看分析麦是否在跑、读到多大音量，以及当前会话和语音行的状态。
    function vadSnapshot() {
      if (!vad) return { running: false }
      const live = currentComposer()
      const row = live ? voiceRow(live.root) : undefined
      return {
        running: true,
        limitMs: vad.limitMs,
        elapsedMs: Date.now() - vad.startedAt,
        frames: vad.frames,
        lastRms: vad.lastRms,
        noiseRms: vad.noiseRms,
        speaking: vad.speaking === true,
        audio: vad.audio ? vad.audio.state : null,
        phase: row ? row.getAttribute('data-voice-activity') : null,
      }
    }

    // 开录前把焦点交还编辑器：官方按开录的瞬间以当前焦点定插入点，光标不在
    // 输入框时转写结果没有落点。焦点已在编辑器内则原样保留，不移动用户光标。
    function ensureComposerFocus(session) {
      const editor = session && session.editor
      if (!editor || typeof editor.focus !== 'function') return
      const active = document.activeElement
      if (active === editor) return
      if (active && typeof editor.contains === 'function' && editor.contains(active)) return
      try {
        editor.focus()
      } catch (error) {
        return
      }
      // 光标折叠到末尾；残留选区会让下一段文字替换掉整段草稿。
      try {
        if (editor.tagName === 'TEXTAREA') {
          const length = typeof editor.value === 'string' ? editor.value.length : 0
          if (typeof editor.setSelectionRange === 'function') editor.setSelectionRange(length, length)
          return
        }
        const selection = window.getSelection ? window.getSelection() : undefined
        if (!selection || typeof document.createRange !== 'function') return
        const range = document.createRange()
        range.selectNodeContents(editor)
        range.collapse(false)
        selection.removeAllRanges()
        selection.addRange(range)
      } catch (error) { /* 焦点已到位，光标位置次之 */ }
    }

    // 成功返回 undefined；没有安全的动作可做时，返回一句用户能看懂的原因。
    function toggle(session) {
      if (!session) return '找不到当前会话的语音输入框，请先点击一个输入框。'
      const row = voiceRow(session.root)
      if (row) {
        const phase = row.getAttribute('data-voice-activity')
        if (phase === 'recording') {
          const stop = findButton(STOP, session.root)
          if (!stop) return '找不到停止录音按钮。'
          if (buttonDisabled(stop)) return '停止录音按钮当前不可用。'
          stopVad()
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
      ensureComposerFocus(session)
      start.click()
      return undefined
    }

    // ---- 识别完成后自动发送 ---------------------------------------------------
    // 自动发送刻意做成 fail-closed：语音条目安静下来本身不能证明文本已插入。
    // 必须是识别之后草稿版本前进、且到提交路径（官方接口或合成 Enter）执行前
    // 草稿保持不变，才允许发送。
    let autoSend = false
    let autoSendDelaySeconds = 0
    // 繁忙时的发送方式：'queue' 走会话官方提交接口（繁忙时进入队列）；'enter' 合成
    // Enter/Ctrl+Enter 走编辑器提交路径，繁忙时插队（具体按键由 DSH 设置决定）。
    let autoSendBusy = 'queue'
    // 触发方式：toggle=按一次开始、再按一次停止；hold=按住录音、松开结束。
    let triggerMode = 'toggle'
    let holdMinMs = 200
    // 静音自动停止：只作用于触发键发起的录音，默认关闭。
    let silenceAutoStop = false
    let silenceMs = 2000
    // configForms / shortcuts 在 apply 时注入；保存时同步读取官方快捷键目录。
    let shellConfigForms
    let shortcutService
    let holdState
    let autoSession
    let autoSendTimer
    let dictationWatcher
    let pendingAutoSend = false

    const MAX_AUTO_SEND_DELAY = 120
    // 发送延时的下拉档位（毫秒）：0 = 立即，其余是常用秒数。
    const DELAY_PRESETS_MS = [0, 1000, 3000, 5000, 7000, 10000]
    // 延时为 0 时仍走一次异步定时器：让「插入草稿」与「提交」分在两个 tick 完成，
    // 编辑器不会在同一个调用栈里还没更新完就被提交。
    const AUTO_SEND_TICK_MS = 60
    const HOLD_MIN_DEFAULT = 200
    const HOLD_MIN_OPTIONS = [200, 300, 400, 500, 600, 800, 1000]
    // 「手动设置」允许的最短按住时长范围（毫秒）。
    const HOLD_MIN_MIN_MS = 100
    const HOLD_MIN_MAX_MS = 2000
    const MAX_HOLD_MS = 120000
    const SILENCE_DEFAULT = 2000
    const SILENCE_OPTIONS = [1000, 1500, 2000, 3000, 4000, 5000]
    // 「手动设置」允许的范围：最短 1 秒（再短容易把话截断），最长 30 秒（再长等于没有自动停）。
    const SILENCE_MIN_MS = 1000
    const SILENCE_MAX_MS = 30000
    // 秒数项只按范围收敛，不吸附到档位：手填的值要原样保留。
    function clampMs(value, minMs, maxMs) {
      const number = typeof value === 'number' && Number.isFinite(value) ? Math.round(value) : minMs
      if (number < minMs) return minMs
      if (number > maxMs) return maxMs
      return number
    }
    function normalizeSilence(value) {
      return clampMs(value, SILENCE_MIN_MS, SILENCE_MAX_MS)
    }
    function clampDelay(value) {
      const number = typeof value === 'number' && Number.isFinite(value) ? Math.round(value) : 0
      return number < 0 ? 0 : number > MAX_AUTO_SEND_DELAY ? MAX_AUTO_SEND_DELAY : number
    }
    function clampHoldMin(value) {
      return clampMs(value, HOLD_MIN_MIN_MS, HOLD_MIN_MAX_MS)
    }

    function attachmentKey(input) {
      return JSON.stringify(Array.isArray(input && input.attachmentIds) ? input.attachmentIds : [])
    }

    function hasDraft(input) {
      return Boolean(input && ((typeof input.draft === 'string' && input.draft.trim() !== '')
        || (Array.isArray(input.attachmentIds) && input.attachmentIds.length > 0)))
    }

    // claimed = 草稿开头有一个已被识别的斜杠命令，Enter 会执行这条命令而不是
    // 发消息（DSH 的 SubmitMachine 在 claimed 状态走 begin-submit）。自动发送
    // 必须排除它，否则识别结果会被当成命令参数执行。
    function inputCanSubmit(input) {
      return input && (input.phase === undefined || input.phase === 'plain')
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
      if (input.phase === 'claimed') {
        showHint('输入框里是斜杠命令，自动发送会把它当命令执行，已取消；请手动处理。', 'status')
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
          try { if (typeof session.editor.focus === 'function') session.editor.focus() } catch (error) { /* 静默忽略 */ }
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
      }, seconds > 0 ? seconds * 1000 : AUTO_SEND_TICK_MS)
      safeUnref(autoSendTimer)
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
            // 基线只冻结一次。上游可能在条目还显示「识别中」时就插入文本；
            // 如果每次轮询都前移基线，会把这次插入误判成用户的手动编辑。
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
        if (input.phase === 'claimed') {
          autoSession = undefined
          showHint('输入框里是斜杠命令，自动发送会把它当命令执行，已取消；请手动处理。', 'status')
          return
        }
        session.insertedRev = input.draftRev
        session.insertedDraft = input.draft
        session.insertedAttachments = attachmentKey(input)
        scheduleAutoSend(session)
      }, 100)
      safeUnref(dictationWatcher)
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
      // 活跃条目里的第一颗按钮是取消/放弃；aria-label 随语言变化，
      // 所以先按已知文案匹配，匹配不到再用结构兜底。两次查找都限制在
      // 条目内部：会话容器里还有附件、工具条等不相干按钮，绝不能点到。
      let cancel = findButton(CANCEL, row)
      if (!cancel && typeof row.querySelectorAll === 'function') {
        const buttons = row.querySelectorAll('button')
        cancel = buttons && buttons.length > 0 ? buttons[0] : undefined
      }
      if (!cancel || buttonDisabled(cancel)) return false
      cancel.click()
      return true
    }

    // 语音条目比触发晚一拍才渲染；松键太快时短暂重试，别留下没人管的录音。
    // 慢机器上首帧可能明显延后，重试窗口给到约 2 秒（40 次 × 50ms）。
    function settleHold(held, attempt) {
      if (holdState !== held) return
      if (held.timer !== undefined) { clearTimeout(held.timer); held.timer = undefined }
      const session = held.session
      if (!sameComposer(session)) {
        holdState = undefined
        stopVad()
        cancelAutoSend(false)
        return
      }
      const row = voiceRow(session.root)
      const phase = row ? row.getAttribute('data-voice-activity') : undefined
      if (!row && attempt < 40) {
        held.timer = setTimeout(() => settleHold(held, attempt + 1), 50)
        safeUnref(held.timer)
        return
      }
      holdState = undefined
      stopVad()
      if (!held.force && holdMinMs > 0 && Date.now() - held.startedAt < holdMinMs) {
        cancelHoldTake(session)
        cancelAutoSend(false)
        showHint('按住时间太短（少于 ' + holdMinMs + ' 毫秒），本次录音已取消。', 'status')
        return
      }
      // 工具条始终没出现：多半是“开始”按钮根本没按下，其实没在录音。但用户还按着
      // 键时无从判断，所以必须给一句话，别让他以为录上了又不敢松手（README 承诺过）。
      if (!row) {
        cancelAutoSend(false)
        showHint('找不到语音工具条，本次录音可能没有开始；若已在录音，请手动停止。', 'status')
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
      if (phase === 'feedback') cancelAutoSend(false)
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
      // 先登记 holdState 再触发录音：toggle 内部会同步 click 开始按钮，
      // 按下期间同步派发的 keyup/mouseup 必须能找到 holdState，否则这次
      // 按住会被当成一次「没有在按住的松键」漏掉。
      const held = {
        session,
        startedAt: Date.now(),
        code: event && typeof event.code === 'string' ? event.code : '',
        key: event && typeof event.key === 'string' ? event.key : '',
        button: event && typeof event.button === 'number' ? event.button : undefined,
        timer: undefined,
      }
      holdState = held
      const problem = toggle(session)
      if (problem !== undefined) {
        holdState = undefined
        showHint(problem, 'status')
        return true
      }
      held.timer = setTimeout(() => stopHold(true), MAX_HOLD_MS)
      safeUnref(held.timer)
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

    // 必须与文件顶部 __ModuleLoader__.load 的 id 字面量一致（加载器读不到这里）。
    const BUNDLE_CONFIG_KEY = '@shuning0128/dsh-voice-hotkey'
    // 行级配置页的 key：`<bundle 包名>#<行 id>`，行 id 与 cordis.patch.yml 对齐。
    const ROW_CONFIG_KEY = BUNDLE_CONFIG_KEY + '#voice-hotkey'
    // DEFAULT_HOTKEY 在本客户端的写法，用于提示文案和错误示例；
    // 它不是一个已绑定的默认键位。
    const DEFAULT_INPUT = IS_MAC ? 'meta+F8' : 'ctrl+F8'
    // 所有平台都不设默认键位：键位由用户自己录一次，免得替用户猜一个撞车的组合。
    // 留空表示不绑定（功能停用，但也绝不抢键）。
    const PLATFORM_DEFAULT_RAW = ''
    const resolveRaw = (text) => (typeof text === 'string' && text.trim() !== '' ? text : PLATFORM_DEFAULT_RAW)
    // 启用插件后的一句说明：启用 ≠ 能用，键位要在自己那一行里设。这里只说清去哪设、设哪个，
    // 不在弹窗里放录制框（弹窗只负责提醒，配置动作统一在行级设置页）。
    const SETUP_TEXT = '插件已经启用，但语音输入不会随启用就可用——它需要一个自己的键位。进入本插件详情页，点「语音输入快捷键」那一行，录制一个组合（支持鼠标侧键）或点「手动设置」直接写字，保存之后才会响应。'
    const READ_ALOUD_SETUP_HINT = '朗读键位是另一项，在「语音朗读快捷键」那一行单独设置，与本项互不影响。'
    const PLATFORM_NOTICE = IS_WEB
      ? '当前未绑定快捷键。网页版默认不绑定：浏览器自身占用大量组合键（如 Ctrl+W、Ctrl+T、Ctrl+Tab、F5、F11、F12 等），预置组合极易冲突。如需使用，请录制或手动设置键位并保存。'
      : '当前未绑定快捷键。录制或手动设置键位并保存后即会生效。'

    // 录音界面属于语音输入那个 bundle。它的浏览器端会挂一个 Remote
    // 命名空间服务，这个服务是「按钮真的加载了」的唯一客户端证据：
    // 只有插件的浏览器端跑起来它才存在。
    const DEPENDENCY_SERVICE = 'remote.speech'

    // ---- 依赖检测层（独立组件）--------------------------------------------------
    // 「某个功能能不能用」只由这一层判断：界面（红字、红标、启用提示）、快捷键
    // 门控和诊断都读同一份结论，组件自己不再各写一份探测。
    //
    // 接入方式：在下面的探测表里加一行「键名 → 它依赖的远程服务」，然后用
    // useDependency('键名') 订阅结论、detection.available('键名') 做同步判断。
    //
    // 判定依据是依赖方挂出来的客户端服务在不在，而不是页面上有没有按钮：
    // 按钮会随会话视图变化，服务只随插件启停变化。
    // 测试可通过 window.__voiceHotkeyTestOverrides.graceMs 缩短宽限期；正式环境恒为 3 秒。
    const testGraceMs = window.__voiceHotkeyTestOverrides && window.__voiceHotkeyTestOverrides.graceMs
    const SELF_CHECK_MS
      = (typeof window !== 'undefined' && window.__voiceHotkeyTestOverrides
        && typeof window.__voiceHotkeyTestOverrides.selfCheckMs === 'number')
        ? window.__voiceHotkeyTestOverrides.selfCheckMs
        : 4000

    const selfCheck = { slots: undefined, forms: undefined }
    const selfCheckListeners = new Set()

    function setSelfCheck(key, value) {
      if (selfCheck[key] === value) return
      selfCheck[key] = value
      for (const listener of selfCheckListeners) {
        try { listener() } catch (error) { /* 静默忽略 */ }
      }
    }

    function useSelfCheck() {
      const [, bump] = React.useReducer((value) => value + 1, 0)
      React.useEffect(() => {
        selfCheckListeners.add(bump)
        return () => { selfCheckListeners.delete(bump) }
      }, [])
      return selfCheck
    }

    function selfCheckMessage(state) {
      if (state.slots === false) return '界面组件没挂载成功，本插件的设置项暂时显示不全。请重启 DeepSeek Harness 后再试。'
      if (state.forms === false) return '读不到设置表单，暂时无法显示设置项。请重启 DeepSeek Harness 后再试。'
      return ''
    }

    // 识别方式说明：不伪造当前状态，只说清楚「谁决定、会不会花钱」。
    const RECOGNITION_NOTICE = '语音识别在本地还是云端进行、是否按时长计费，由「语音输入」插件自己的设置决定，本页不改变它。使用云端识别会产生费用，由 DeepSeek 账号或 API Key 支付。'

    const GRACE_MS = typeof testGraceMs === 'number' && testGraceMs > 0 ? testGraceMs : 3000
    const IDLE_STATE = { ready: undefined, settled: false, changes: 0, since: 0, reason: 'probe' }

    // 单个依赖的检测单元：判定规则统一走 hasService()，别再各写一份。
    function createDetectionUnit(ctx, serviceName) {
      // ready: undefined = 尚未判定，true = 可用，false = 不可用。
      // settled: 宽限期结束后才置位；置位前界面不报缺失，避免依赖稍后才挂载时闪一下红字。
      const state = { ready: undefined, settled: false, changes: 0, since: 0, reason: 'probe' }
      const listeners = new Set()
      const emit = () => {
        for (const listener of listeners) listener()
      }
      const read = () => hasService(ctx, serviceName)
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
        // 服务事件按名字路由到各自的检测单元（见 createDetectionLayer().start()）。
        service: serviceName,
        state,
        snapshot: () => state,
        subscribe(listener) {
          listeners.add(listener)
          return () => { listeners.delete(listener) }
        },
        // 快捷键这种同步判断直接读服务，不读快照：服务刚挂上就能用，不等下一次采样。
        available: () => read(),
        measure,
        settleAfter(ms) {
          // 宽限期：依赖方的客户端可能比本插件晚挂载，这段时间里先不下结论。
          const timer = setTimeout(() => {
            state.settled = true
            measure('probe')
            emit()
          }, ms)
          return () => clearTimeout(timer)
        },
      }
    }

    // 检测层：每项依赖一个检测单元；服务事件监听和轮询由 start() 统一拉起。
    function createDetectionLayer(ctx) {
      const units = new Map()
      for (const [key, service] of Object.entries(DEPENDENCY_PROBES)) {
        units.set(key, createDetectionUnit(ctx, service))
      }
      const unitOf = (key) => {
        const name = key === undefined ? 'voice' : key
        return units.get(name)
      }
      return {
        snapshot(key) {
          const unit = unitOf(key)
          return unit ? unit.snapshot() : IDLE_STATE
        },
        subscribe(key, listener) {
          const unit = unitOf(key)
          return unit ? unit.subscribe(listener) : () => {}
        },
        // 快捷键这种同步判断直接读服务，不读快照：服务刚挂上就能用，不等下一次采样。
        available(key) {
          const unit = unitOf(key)
          return unit ? unit.available() : false
        },
        start() {
          const disposers = []
          // Cordis 在服务挂载/撤下时会发这个事件，是快路径；一个共享监听按
          // 服务名路由到对应的检测单元。轮询是兜底，因为依赖方在本插件
          // 之后挂载时不一定有我们能收到的事件。
          let off
          try {
            off = ctx.on('internal/service', (name) => {
              for (const unit of units.values()) {
                if (unit.service === name) unit.measure('event')
              }
            })
          } catch (error) {
            off = undefined
          }
          for (const unit of units.values()) {
            unit.measure('probe')
            disposers.push(unit.settleAfter(GRACE_MS))
          }
          // 补测：外壳恢复窗口、或页面重新可见时才挂上的服务，靠这两个时机再量一次。
          // 不做定时轮询——服务事件已经覆盖挂载与撤下，轮询只会白白唤醒。
          const remeasure = () => {
            for (const unit of units.values()) unit.measure('focus')
          }
          const onVisible = () => {
            if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return
            remeasure()
          }
          if (typeof window !== 'undefined' && typeof window.addEventListener === 'function') {
            window.addEventListener('focus', remeasure)
            disposers.push(() => window.removeEventListener('focus', remeasure))
          }
          if (typeof document !== 'undefined' && typeof document.addEventListener === 'function') {
            document.addEventListener('visibilitychange', onVisible)
            disposers.push(() => document.removeEventListener('visibilitychange', onVisible))
          }
          return () => {
            if (typeof off === 'function') off()
            for (const dispose of disposers) dispose()
          }
        },
      }
    }

    // 探测表：新组件要接进检测层，在这里加一行即可，组件只读结论。
    const DEPENDENCY_PROBES = {
      voice: DEPENDENCY_SERVICE,
    }

    // 可选读取，不形成硬注入等待；未挂载（或读不了）时返回 false 而不是抛错。
    function hasService(ctx, serviceName) {
      try {
        return ctx.get(serviceName) !== undefined
      } catch (error) {
        return false
      }
    }

    // apply() 创建，组件通过 useDependency(key) 订阅同一实例。
    let detection
    // apply() 写入，供弹窗查询语音插件的安装/启用状态（拿不到时静默降级）。
    let appCtx
    function useDependency(key) {
      const [, bump] = React.useReducer((x) => x + 1, 0)
      React.useEffect(() => (detection ? detection.subscribe(key, bump) : undefined), [key])
      return detection ? detection.snapshot(key) : IDLE_STATE
    }

    // ---- 可朗读回复列表（只读） ---------------------------------------------
    // 数据来自会话已经在内存里的事件窗口：不滚会话、不重新拉历史，也不产生
    // 朗读费用（只有真正合成时才按条计费）。
    const PLAYLIST_SOURCE = 'voiceHotkey'
    const PLAYLIST_PREVIEW_CHARS = 20
    let playlistRef = null
    let lastSessionId

    function currentSessionId() {
      const record = currentComposer()
      return record === undefined ? undefined : record.id
    }

    function playlistSessions() {
      if (!appCtx || typeof appCtx.get !== 'function') return undefined
      try {
        return appCtx.get('sessions')
      } catch (error) {
        return undefined
      }
    }

    function assistantText(message) {
      if (!message || typeof message !== 'object') return ''
      if (typeof message.content === 'string') return message.content.replace(/\s+/gu, ' ').trim()
      if (!Array.isArray(message.content)) return ''
      const parts = []
      for (const part of message.content) {
        if (part && part.type === 'text' && typeof part.text === 'string') parts.push(part.text)
      }
      return parts.join(' ').replace(/\s+/gu, ' ').trim()
    }

    // 只收已定稿、有可见文字的助手回复；同一步里被重写的旧版本只留 seq 最大的。
    function playlistFromWindow(snapshot) {
      const entries = []
      if (!snapshot || !Array.isArray(snapshot.entries)) return entries
      const newest = new Map()
      for (const row of snapshot.entries) {
        if (!row || row.type !== 'event') continue
        const event = row.event
        if (!event || event.type !== 'assistant/message') continue
        const data = event.data
        if (!data || data.interrupted === true) continue
        const id = data.message && data.message.id
        const text = assistantText(data.message)
        if (typeof id !== 'string' || id === '' || text === '') continue
        const key = String(data.turn) + '/' + String(data.step)
        const seq = typeof event.seq === 'number' ? event.seq : 0
        const previous = newest.get(key)
        if (previous !== undefined && previous.seq > seq) continue
        newest.set(key, { messageId: id, seq, preview: text.slice(0, PLAYLIST_PREVIEW_CHARS) })
      }
      for (const entry of newest.values()) entries.push(entry)
      entries.sort((left, right) => left.seq - right.seq)
      return entries
    }

    // 一个会话只保留一个引用：窗口是整段会话的，没必要重复登记。
    function playlistBinding(sessionId) {
      if (playlistRef !== null && playlistRef.sessionId === sessionId) return playlistRef.binding
      releasePlaylist()
      const sessions = playlistSessions()
      if (!sessions || typeof sessions.retain !== 'function') return undefined
      let reference
      try {
        reference = sessions.retain(sessionId, { source: PLAYLIST_SOURCE })
      } catch (error) {
        return undefined
      }
      const binding = reference && reference.binding
      if (!binding) {
        if (reference && typeof reference.release === 'function') reference.release()
        return undefined
      }
      playlistRef = { sessionId, reference, binding }
      return binding
    }

    function playlistWindow(binding) {
      try {
        const snapshot = binding.eventSource.getSnapshot()
        return snapshot && Array.isArray(snapshot.entries) ? snapshot : undefined
      } catch (error) {
        return undefined
      }
    }

    function readAloudPlaylist(sessionId) {
      // 配置页与悬浮球里没有输入框登记，退回最近一次见过的会话号。
      const active = currentSessionId() === undefined ? lastSessionId : currentSessionId()
      const target = sessionId === undefined ? active : sessionId
      if (typeof target !== 'string' || target === '') {
        return { sessionId: '', supported: false, entries: [], hasMore: false }
      }
      let binding = playlistBinding(target)
      let snapshot = binding === undefined ? undefined : playlistWindow(binding)
      if (binding !== undefined && snapshot === undefined) {
        // 会话刚打开时窗口可能还没就位：重新登记一次，仍读不到就算不支持。
        releasePlaylist()
        binding = playlistBinding(target)
        snapshot = binding === undefined ? undefined : playlistWindow(binding)
      }
      if (snapshot === undefined) {
        return { sessionId: target, supported: false, entries: [], hasMore: false }
      }
      return {
        sessionId: target,
        supported: true,
        entries: playlistFromWindow(snapshot),
        hasMore: snapshot.hasMore === true,
      }
    }

    async function loadOlderPlaylist(sessionId) {
      const active = currentSessionId() === undefined ? lastSessionId : currentSessionId()
      const target = sessionId === undefined ? active : sessionId
      const binding = typeof target === 'string' && target !== '' ? playlistBinding(target) : undefined
      if (binding !== undefined && binding.session && typeof binding.session.loadOlder === 'function') {
        try {
          await binding.session.loadOlder()
        } catch (error) {
          /* 历史拉不动时保持当前列表 */
        }
      }
      return readAloudPlaylist(target)
    }

    function releasePlaylist() {
      if (playlistRef === null) return
      const { reference } = playlistRef
      playlistRef = null
      if (reference && typeof reference.release === 'function') {
        try {
          reference.release()
        } catch (error) {
          /* 已释放过 */
        }
      }
    }

    // 配置页的读数：桌面端没有 devtools，用一行字证明列表是通的。
    const IDLE_PLAYLIST_READOUT = { status: 'idle', count: 0, hasMore: false }
    let playlistReadout = IDLE_PLAYLIST_READOUT
    const playlistReadoutListeners = new Set()
    function setPlaylistReadout(next) {
      if (playlistReadout.status === next.status
        && playlistReadout.count === next.count
        && playlistReadout.hasMore === next.hasMore) return
      playlistReadout = next
      for (const listener of playlistReadoutListeners) listener()
    }
    function usePlaylistReadout() {
      const [, bump] = React.useReducer((x) => x + 1, 0)
      React.useEffect(() => {
        playlistReadoutListeners.add(bump)
        return () => playlistReadoutListeners.delete(bump)
      }, [])
      return playlistReadout
    }
    function refreshPlaylistReadout() {
      const sessionId = currentSessionId() === undefined ? lastSessionId : currentSessionId()
      if (typeof sessionId !== 'string' || sessionId === '') {
        setPlaylistReadout({ status: 'none', count: 0, hasMore: false })
        return
      }
      const list = readAloudPlaylist(sessionId)
      setPlaylistReadout({
        status: list.supported ? 'ok' : 'unsupported',
        count: list.entries.length,
        hasMore: list.hasMore,
      })
    }
    function playlistReadoutText(readout) {
      if (readout.status === 'ok' && readout.count > 0) {
        return '这个会话可朗读 ' + readout.count + ' 条回复' + (readout.hasMore ? '（更早的历史还没读进来）。' : '。')
      }
      if (readout.status === 'ok') return '这个会话里还没有可朗读的回复。'
      if (readout.status === 'unsupported') return '读不到会话历史，列表功能在当前版本不可用。'
      if (readout.status === 'none') return '打开一个会话后，这里会显示可朗读的条数。'
      return ''
    }

    // 浮层里的点击与按键不归插件管：否则侧键热键会在面板里开始录音。
    const UI_ATTR = 'data-voice-hotkey-ui'
    function insideOwnUi(target) {
      let node = target
      while (node && node.nodeType === 1) {
        if (typeof node.hasAttribute === 'function' && node.hasAttribute(UI_ATTR)) return true
        node = node.parentNode
      }
      return false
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
          /* 静默忽略 */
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
      safeUnref(hintTimer)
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
          /* 静默忽略 */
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
        try { listener() } catch (error) { /* 静默忽略 */ }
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

    // 当前生效的语音键位（configForms 的 pull() 维护）：诊断与「是否已绑定」
    // 的提示要读它；拿不到（未绑定/写法无效）就是 null。
    let micBindingLive = null

    // 朗读组件已保存的键位：只用于插件内互斥的保存校验与提示。读不到
    // （组件停用、还没绑定、写法无效）就是 null，此时不拦。
    function readAloudBindingOf(forms) {
      if (!forms || typeof forms.describe !== 'function') return null
      let namespaces = []
      try {
        const view = forms.describe().getSnapshot().view
        namespaces = (view && view.namespaces) || []
      } catch (error) {
        return null
      }
      let ns
      for (const id of READ_ALOUD_ENTRY_IDS) {
        for (const row of namespaces) {
          if (row && row.ns === id) {
            ns = id
            break
          }
        }
      }
      if (ns === undefined) {
        // 形状兜底：朗读命名空间没有 autoSend，语音的必有（见 AGENTS.md）。
        const candidates = namespaces.filter((row) => row && row.value && typeof row.value === 'object'
          && 'hotkey' in row.value && 'defaultHotkey' in row.value && !('autoSend' in row.value)
          && !ENTRY_IDS.includes(row.ns))
        if (candidates.length !== 1) return null
        ns = candidates[0].ns
      }
      const row = namespaces.find((item) => item && item.ns === ns)
      const text = resolveRaw(row && row.value ? row.value.hotkey : undefined)
      if (text === '') return null
      const parsed = parseHotkey(text)
      return parsed === undefined ? null : parsed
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
      } catch (error) { /* 查不到标签就退回显示 id */ }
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
     * 插件管理器命名空间，按可选方式读取：网关把每个命名空间发布成子服务
     * `remote.<namespace>`，优先读这个名字，再退回网关对象上的同名属性。
     * 返回 undefined 表示这个页面根本没挂载该面板。
     */
    function pluginManager() {
      try {
        const direct = appCtx && appCtx.get('remote.pluginManager')
        if (direct) return direct
      } catch (error) {
        /* 失败走下方兜底 */
      }
      try {
        const remote = appCtx && appCtx.get('remote')
        return remote && remote.pluginManager
      } catch (error) {
        return undefined
      }
    }
    /** 一元网关调用返回 `{ ok: true, value }` / `{ ok: false, error }` 两种结果。 */
    function unwrap(result) {
      if (result && result.ok === true) return { ok: true, value: result.value }
      const error = result && result.error
      const message = error && (error.message || error.code) ? (error.message || error.code) : '没有响应'
      return { ok: false, error: message }
    }
    /**
     * 语音插件到底是「没装」还是「装了没开」。
     * 靠客户端的 pluginManager 远程接口读组合包清单；没有权限、接口缺方法或
     * 调用失败时一律回 'unknown'，界面只会说「不可用」，不会瞎猜。
     */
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
      // `installed` 只说明「配置档案里声明了依赖」；随安装自带的 bundle
      // 也会报 installed:false，但它确实就在那里。
      // 真正的缺失是 `availability === 'missing'`。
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

    // bundle 级配置槽不带表单，所以共享 apply() 绑定的 configForms；
    // 设置页通过这个存储读写。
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

    // 用本平台的写法展示保存过的默认键位；自定义值原样显示。
    function friendlyText(text) {
      if (typeof text !== 'string' || text.trim() === '') return ''
      return text === DEFAULT_HOTKEY ? DEFAULT_INPUT : text
    }

    /** 由 `plugins.row.config` 渲染在「语音输入快捷键」那一行的详情页上。 */
    function VoiceRowConfigView() {
      return React.createElement(ConfigPage)
    }

    // ---- 配置页的模块级样式与排版助手 -----------------------------------------
    // 这些函数只依赖入参、不碰组件状态，放在组件外面：配置页与首次设置向导
    // 共用同一套尺寸，改版时只改一处。

    // 控件统一宽度、内容居中；单位与「?」各占固定槽位（没有就放空槽），保证每行的下拉框垂直齐头。
    // textAlignLast 让 select 的已选项在 Chromium 里也居中（只写 textAlign 时某些版本仍靠左）。
    // 宽度只在这里改一次：键位框、下拉框、秒数框都读它，窄窗口下才不会把键位行挤成两行。
    const CONTROL_WIDTH = '120px'
    const CTRL_STYLE = { width: CONTROL_WIDTH, height: '30px', padding: '4px 8px', borderRadius: '6px', boxSizing: 'border-box', textAlign: 'center', textAlignLast: 'center' }
    // Linear 风格：一张卡片放多行，每行「标题在左、控件在右」；
    // 开关用「开启/关闭」下拉框；功能关闭时子选项保留显示但置灰禁用。
    const CARD_STYLE = {
      borderRadius: '8px', overflow: 'hidden',
      border: '1px solid var(--dsw-alias-border-l2, rgba(127, 127, 127, 0.25))',
      background: 'var(--dsw-alias-bg-layer-1, rgba(127, 127, 127, 0.06))',
    }
    const TITLE_MAIN = { fontSize: '14px', fontWeight: 600, lineHeight: 1.4 }
    const TITLE_SUB = { fontSize: '14px', fontWeight: 400, lineHeight: 1.4 }
    const ROW_SEPARATOR_STYLE = { height: '1px', margin: '0 14px', background: 'var(--dsw-alias-border-l2, rgba(127, 127, 127, 0.25))' }

    // 状态区里的动作改成下划线文字链接（设为默认/恢复默认/清空），保存仍是不换行的按钮。
    // 提示行：保存结果、依赖缺失与自检共用；只有坏消息借 role=alert 与错误色。
    function statusLine(text, bad, margin) {
      return React.createElement('p', {
        role: bad === true ? 'alert' : 'status',
        style: { margin: margin || '8px 0 0', color: bad === true ? DANGER : undefined },
      }, text)
    }

    // 一行说明（不是错误、也不报警）：贴着设置行显示，读起来像注解。
    function noteBlock(text, key) {
      return React.createElement('p', {
        key,
        role: 'note',
        style: {
          margin: '2px 0 0', fontSize: '12px', lineHeight: 1.6,
          color: 'var(--dsw-alias-label-tertiary, #9aa0a6)',
        },
      }, text)
    }

    function textLink(label, onClick, disabled) {
      return React.createElement('button', {
        type: 'button', onClick, disabled: Boolean(disabled),
        style: {
          background: 'transparent', border: 'none', padding: 0, marginLeft: '6px',
          cursor: disabled ? 'default' : 'pointer',
          textDecoration: disabled ? 'none' : 'underline', textUnderlineOffset: '3px',
          fontSize: '13px', color: 'inherit', opacity: disabled ? 0.4 : undefined,
        },
      }, label)
    }

    function unitSlot(text) {
      return React.createElement('span', {
        style: { display: 'inline-block', width: '42px', fontSize: '13px', lineHeight: 1, textAlign: 'center', color: 'var(--dsw-alias-label-secondary, #a3a3a3)' },
      }, text)
    }

    function helpSlot(button) {
      return React.createElement('span', {
        style: { display: 'inline-flex', width: '22px', justifyContent: 'center' },
      }, button)
    }

    function tipNote(text) {
      return React.createElement('p', {
        role: 'note',
        style: { margin: '0', padding: '0 14px 10px', fontSize: '13px', lineHeight: 1.6, opacity: 0.8 },
      }, text)
    }

    function sectionHeader(label) {
      return React.createElement('h4', {
        style: { margin: '20px 0 10px', fontSize: '17px', fontWeight: 700, lineHeight: 1.4 },
      }, label)
    }

    function controlRow(title, controls, titleStyle, key, dim) {
      return React.createElement('div', {
        key,
        style: {
          display: 'flex', alignItems: 'center', justifyContent: 'space-between',
          gap: '12px', padding: '10px 14px', opacity: dim ? 0.5 : 1,
        },
      },
        React.createElement('span', { style: titleStyle }, title),
        React.createElement('div', {
          style: { display: 'flex', alignItems: 'center', flexWrap: 'wrap', justifyContent: 'flex-end', gap: '10px' },
        }, controls))
    }

    // 行尾的「?」：点开在行后插入一段说明，再点收起。tip 与开关动作由调用方持有。
    function tipButton(tip, key, label, onToggle) {
      return React.createElement('button', {
        type: 'button',
        'aria-label': label,
        'aria-expanded': tip === key,
        onClick: (event) => {
          event.preventDefault()
          event.stopPropagation()
          onToggle(tip === key ? null : key)
        },
        style: {
          width: '22px', height: '22px', padding: 0,
          borderRadius: '50%', cursor: 'pointer', lineHeight: 1,
          border: '1px solid var(--dsh-border, #555)', background: 'transparent',
          color: 'var(--dsw-alias-label-secondary, #a3a3a3)', fontSize: '12px',
        },
      }, '?')
    }

    // 设置行都是同一形状：标题 | 控件 | 单位槽 | 帮助槽。差异只有选项、当前值、
    // 写哪个配置键与禁用条件，所以用一张表描述，避免七段几乎一样的 JSX。
    function settingSelect({ key, value, label, options, onChange, disabled }) {
      return React.createElement('select', {
        key,
        value,
        'aria-label': label,
        disabled: disabled === true,
        onChange,
        style: CTRL_STYLE,
      }, options.map((option) => React.createElement('option', {
        key: option.value,
        value: option.value,
      }, option.label)))
    }

    // 键位编辑的状态与四种写配置的动作。所有 hook 在函数顶部无条件调用：
    // 调用方无条件调用本函数，配置页的 hook 数量就与表单是否存在无关。
    // mutate 由调用方传入，两处不再各写一份相同的写配置封装。
    // paths 指明读写哪两个字段（键位与「恢复默认」值），fieldLabel 是录制框的无障碍名。
    // collidesWith(binding) 返回非空文案表示与另一功能撞键：只有「保存」拦截；
    // 「恢复默认」是明确的回退动作，与官方目录冲突同一哲学——照常执行，
    // 由持续提示行说明问题，不在这里拦。
    function useHotkeyEditor(snap, setState, mutate, paths, collidesWith) {
      const fieldLabel = paths.fieldLabel || '快捷键录制框'
      const raw = resolveRaw(snap && snap.value ? snap.value[paths.value] : undefined)
      // 「设为默认」把当前键位记进配置里的 defaultHotkey；「恢复默认」读它。
      // 新安装没有这个值，所以初始仍然是未绑定。
      const savedDefault = snap && snap.value && typeof snap.value[paths.default] === 'string'
        ? snap.value[paths.default]
        : ''
      // 默认键位按同一套写法显示（mouse4 → Mouse4），存的是原始字符串。
      const savedDefaultBinding = friendlyText(savedDefault) === DEFAULT_INPUT ? parseHotkey(DEFAULT_HOTKEY) : parseHotkey(savedDefault)
      const defaultLabel = savedDefault === '' ? '' : (savedDefaultBinding ? displayHotkey(savedDefaultBinding) : savedDefault)
      // 输入框里显示「用户看得懂的那一份」：中文鼠标名、Ctrl+F8 这种；存进配置的
      // 也是同一份（解析器认得中文），避免出现「输入框 mouse4 / 当前生效 鼠标下侧键」。
      const parsedSaved = parseHotkey(raw)
      const current = parsedSaved === null || parsedSaved === undefined
        ? friendlyText(raw)
        : displayHotkey(parsedSaved)
      const effective = parseHotkey(raw)
      const [text, setText] = React.useState(current)
      const [recording, setRecording] = React.useState(false)
      const [manual, setManual] = React.useState(false)
      React.useEffect(() => { setText(current) }, [current])
      // 光标放进输入框就等于在录制：直接按想要的组合即可，不用背写法，也不用点按钮。
      // 裸左键单击留给界面使用，免得点保存/取消时被自己吞掉；Esc 取消本次录制。
      React.useEffect(() => {
        if (!recording) return undefined
        const accept = (eventRaw) => {
          const parsed = parseHotkeyDetailed(eventRaw)
          if (parsed.error !== undefined) {
            setState('无法使用：' + parsed.error, true)
            return
          }
          // 输入框里直接放「用户看得懂的那一份」：录到的 mouse4 立刻显示成「鼠标下侧键」，
          // 与「当前生效」和存进配置的值同一个写法。
          setText(displayHotkey(parsed.binding))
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
          const eventRaw = eventToHotkey(event, false)
          if (eventRaw === undefined) {
            setState('这个键不能用作快捷键', true)
            return
          }
          accept(eventRaw)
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
          const eventRaw = eventToHotkey(event, true)
          if (eventRaw === undefined) {
            setState('这个鼠标键不能用作快捷键', true)
            return
          }
          accept(eventRaw)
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
      const save = async () => {
        const parsed = parseHotkeyDetailed(text)
        if (parsed.error !== undefined) {
          setState('无法使用：' + parsed.error, true)
          return
        }
        const official = checkOfficialBinding(parsed.binding)
        if (!official.ok) {
          setState(official.message, true)
          return
        }
        // 保存前与已保存的键位比对，撞键就拒绝；
        // 否则按一次两个功能同时响应。撞键时拒绝保存并说明原因。
        const clash = collidesWith ? collidesWith(parsed.binding) : ''
        if (clash !== '') {
          setState(clash, true)
          return
        }
        setState('保存中…')
        try {
          const stored = parsed.binding === null ? '' : displayHotkey(parsed.binding)
          const ok = await mutate([{ op: 'set', path: [paths.value], value: stored }])
          if (ok) setText(stored)
          setState(ok
            ? (official.checked ? '已保存，立即生效。' : '已保存，立即生效；当前无法检查官方快捷键目录。')
            : '保存失败，请重试。', !ok)
        } catch (error) {
          setState('保存失败，请重试。', true)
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
          const stored = parsed.binding === null ? '' : displayHotkey(parsed.binding)
          const ok = await mutate([{ op: 'set', path: [paths.value], value: stored }])
          if (ok) setText(value === '' ? '' : stored)
          setState(ok
            ? (value === '' ? '已清空：无默认键位，当前未绑定。' : '已恢复默认键位，立即生效。' + officialNote)
            : '保存失败，请重试。', !ok)
        } catch (error) {
          setState('保存失败，请重试。', true)
        }
      }
      const setAsDefault = async () => {
        const parsed = parseHotkeyDetailed(text)
        if (parsed.error !== undefined || parsed.binding === null) {
          setState('请先录制一个可用的键位，再设为默认。', true)
          return
        }
        const official = checkOfficialBinding(parsed.binding)
        if (!official.ok) {
          setState(official.message, true)
          return
        }
        setState('保存中…')
        try {
          const stored = parsed.binding === null ? '' : displayHotkey(parsed.binding)
          const ok = await mutate([{ op: 'set', path: [paths.default], value: stored }])
          setState(ok ? '已设为默认键位；「恢复默认」会回到它。' : '保存失败，请重试。', !ok)
        } catch (error) {
          setState('保存失败，请重试。', true)
        }
      }
      // 一键回到未绑定：等于保存空值，与「恢复默认」在没设过默认时的行为一致。
      const clear = async () => {
        setState('保存中…')
        try {
          const ok = await mutate([{ op: 'set', path: [paths.value], value: '' }])
          if (ok) setText('')
          setState(ok ? '已清空：当前未绑定。' : '保存失败，请重试。', !ok)
        } catch (error) {
          setState('保存失败，请重试。', true)
        }
      }
      // 实时预检：录制/手动设置一形成完整键位就查官方目录，别等点保存才红。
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
        'aria-label': fieldLabel,
        // 手动设置：每次键入都过一遍解析，格式错了立刻说，不等到保存。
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
      }
      // 键位框直接用原生 input：Primitives.Input 自带的内边距会盖掉 width，撑得比下面的
      // 下拉框宽。这里与下拉框同一套几何（CONTROL_WIDTH、border-box、内容居中），上下齐头。
      const input = React.createElement('input', {
        ...inputProps,
        style: {
          width: CONTROL_WIDTH, height: '30px', padding: '4px 8px', borderRadius: '6px',
          boxSizing: 'border-box', textAlign: 'center', fontFamily: 'monospace',
          cursor: manual ? 'text' : 'pointer',
          border: '1px solid var(--dsh-border, #555)',
          borderColor: restriction !== '' ? DANGER : undefined,
          background: 'transparent', color: 'inherit',
        },
      })
      return {
        raw, text, setRecording, recording, manual, setManual,
        effective, defaultLabel, restriction, draftInvalid,
        input, save, reset, setAsDefault, clear,
      }
    }

    // 秒数行（静音判定、发送延时共用）：下拉档位 + 「手动设置」链接。
    // 点链接后下拉换成数字输入框、链接变成「选择档位」；失焦或回车按范围
    // 收敛后写配置，配置统一以毫秒提交。值不在档位里时默认就是手动态。
    // 在组件顶部无条件调用，form 出现或消失都不会改变 hook 数量。
    function useSecondsField(options) {
      const { savedMs, saveMs, presets, minMs, maxMs, disabled, label, decimals, unit } = options
      // scale 是「一个界面单位等于多少毫秒」：秒数项是 1000，最短按住时长是 1。
      const scale = options.scale || 1000
      const format = (ms) => (decimals
        ? String(Math.round(ms * 10 / scale) / 10)
        : String(Math.round(ms / scale)))
      const presetLabel = (ms) => (ms === 0 ? '立即' : format(ms))
      const [manual, setManual] = React.useState(!presets.includes(savedMs))
      const [text, setText] = React.useState(format(savedMs))
      React.useEffect(() => {
        if (!manual) setText(format(savedMs))
      }, [savedMs, manual])
      const commit = () => {
        const seconds = Number(text)
        if (text.trim() === '' || !Number.isFinite(seconds)) {
          // 空或非法：还原成上一次保存的值，不写入配置。
          setText(format(savedMs))
          return
        }
        const next = clampMs(decimals
          ? Math.round(seconds * 10) * (scale / 10)
          : Math.round(seconds) * scale, minMs, maxMs)
        setText(format(next))
        setManual(!presets.includes(next))
        if (next !== savedMs) void saveMs(next)
      }
      const select = settingSelect({
        key: 'seconds-select',
        value: String(savedMs),
        label,
        disabled,
        // 界面按秒展示；配置仍以毫秒存储，预设档与手动值都不需要迁移。
        options: presets.map((ms) => ({ value: String(ms), label: presetLabel(ms) })),
        onChange: (event) => {
          const next = Number(event.target.value)
          if (next !== savedMs) void saveMs(next)
        },
      })
      const input = React.createElement('input', {
        key: 'seconds-input',
        type: 'number',
        min: minMs / scale,
        max: maxMs / scale,
        step: decimals ? '0.1' : '1',
        value: text,
        'aria-label': label + '（' + unit + '）',
        disabled,
        onChange: (event) => setText(event.target.value),
        onBlur: commit,
        onKeyDown: (event) => {
          if (event.key === 'Enter') commit()
        },
        style: CTRL_STYLE,
      })
      // 「手动设置 / 选择档位」：与键位行的「手动设置」共用 hintButton，
      // 字号、下划线、配色与占位都保持一致。
      const link = hintButton(manual ? '选择档位' : '手动设置', () => {
        if (manual) {
          setManual(false)
          setText(format(savedMs))
          return
        }
        setText(format(savedMs))
        setManual(true)
      }, 'brand', disabled)
      // 链接与控件之间留 10px，和键位行「手动设置」到输入框的间距一致；
      // 少了这一段，两个链接会一左一右差出十几像素。
      const control = React.createElement('span', {
        style: { display: 'inline-flex', alignItems: 'center', gap: '10px' },
      }, link, manual ? input : select)
      return { value: savedMs, control }
    }

    // 键位设置说明弹窗：内容静态。开关与焦点管理留在调用方的 useModalDialog 里，
    // 这里只负责把树拼出来。它没有做成组件，是被测试桩件限制的：harness 的渲染树
    // 不展开嵌套组件，做成组件后弹窗在测试里不会出现。生产代码本身用组件可行。
    function helpDialogElement(containerRef, onClose) {
      // 标题旁与输入框旁的两个帮助入口已合并：一个「?」同时给出录入方法与键位规则。
      const helpGroups = [
        {
          heading: '键位录入说明',
          rows: [
            '点击输入框后直接按下组合键，例如 Ctrl+Alt+P；录制中按 Esc 只取消本次录制。',
            '不想按键时点「手动设置」，写 ctrl+alt+P 这类文本，再点「保存」。',
            '输入框下的红字会说明当前键为什么不能保存；完整键位规则见下方「键位规则」。',
          ],
        },
        {
          heading: '键位规则',
          rows: [
            '键位由修饰键 + 一个按键组成，必须包含 Ctrl、Alt 或 ⌘；Shift 只能作为附加修饰键。',
            '可用 F1–F12、字母、数字、符号键、方向键、Home/End、PgUp/PgDn、Ins/Del、Space、Tab、Enter。',
            '小键盘用 num1–num0、num+、num-、num*、num/、num.、numenter、numequal、numcomma；与主键区互不影响。',
            '鼠标写 mouse1–mouse5，依次是左键、中键、右键、下侧键、上侧键。两个侧键可单按；桌面版右键可单按；左/中键和网页版右键必须配修饰键。',
            '网页版的两个侧键可能被浏览器当作后退/前进，页面脚本无法可靠拦截；需要单按侧键时请用桌面版。',
            '保存前会读取官方快捷键目录：命令冲突、系统/浏览器保留、网页不支持或缺少修饰键都会拒绝保存；服务不可用时允许保存，但会提示没有检查。',
          ],
        },
      ]
      return React.createElement('div', {
        role: 'dialog',
        'aria-modal': 'true',
        'aria-labelledby': 'voice-hotkey-help-title',
        onClick: (event) => { if (event.target === event.currentTarget) onClose() },
        style: {
          position: 'fixed', inset: 0, zIndex: 2147483000,
          display: 'flex', alignItems: 'center', justifyContent: 'center',
          background: 'rgba(0, 0, 0, 0.45)',
        },
      },
        React.createElement('div', {
          ref: containerRef,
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
            }, '键位设置说明'),
            React.createElement('button', {
              type: 'button',
              'aria-label': '关闭',
              title: '关闭',
              onClick: onClose,
              style: {
                width: '28px', height: '28px', padding: 0, marginTop: '-4px',
                border: 0, borderRadius: '6px', background: 'transparent',
                color: 'var(--dsw-alias-label-secondary, #a3a3a3)',
                fontSize: '20px', lineHeight: 1, cursor: 'pointer',
              },
            }, '×')),
          helpGroups.map((group, groupIndex) => React.createElement('div', { key: groupIndex },
            React.createElement('p', {
              style: { margin: groupIndex === 0 ? '0 0 6px' : '12px 0 6px', fontWeight: 600 },
            }, group.heading),
            React.createElement('ul', { style: { margin: '0', paddingLeft: '20px' } },
              group.rows.map((row, index) => React.createElement('li', {
                key: index,
                style: { marginBottom: '6px' },
              }, row)))))))
    }

    function ConfigPage() {
      const form = useSharedForm()
      const dep = useDependency('voice')
      const conflict = useConflictText()
      let snap
      try { snap = form ? form.getSnapshot() : undefined } catch (error) { snap = undefined }
      const [state, setStateRaw] = React.useState('')
      // 提示行的红字一律由调用点显式标记（第二参 true），不再按文案猜；
      // 成功/中性提示保持默认色。
      const [stateBad, setStateBad] = React.useState(false)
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
      const saveOptions = async (ops) => {
        setState('保存中…')
        try {
          const ok = await mutate(ops)
          setState(ok ? '已保存，立即生效。' : '保存失败，请重试。', !ok)
        } catch (error) {
          setState('保存失败，请重试。', true)
        }
      }
      const setAutoSendOptions = (key, value) => saveOptions([{ op: 'set', path: [key], value }])
      const [tip, setTip] = React.useState(null)
      const [helpSection, setHelpSection] = React.useState(null)
      const helpRef = React.useRef(null)
      // 所有 hook 必须在下面这个提前返回之前无条件执行：form 从有到无（热重载、
      // 配置命名空间切换）或从无到有都会让 hook 数量变化，真实 React 在 hook 数量
      // 前后不一致时直接抛错，配置页会白屏。自定义 hook 同样只在这里无条件调用。
      // 语音键位编辑器：字段指向 hotkey/defaultHotkey。
      // 插件内互斥：朗读是独立组件、独立浏览器半，同一个键会被两半同时响应，
      // 所以保存时按朗读已保存的键位拦一下（运行时不仲裁，只在保存时挡）。
      const collidesWith = (candidate) => {
        if (candidate === null) return ''
        const other = readAloudBindingOf(shellConfigForms)
        return other !== null && sameBinding(candidate, other)
          ? '无法保存：这个组合已配给朗读键位，请换一个键。'
          : ''
      }
      const editor = useHotkeyEditor(snap, setState, mutate, {
        value: 'hotkey',
        default: 'defaultHotkey',
        fieldLabel: '快捷键录制框',
      }, collidesWith)
      const delay = useSecondsField({
        savedMs: clampMs((snap && snap.value ? snap.value.autoSendDelay : 0) * 1000, 0, MAX_AUTO_SEND_DELAY * 1000),
        saveMs: (ms) => setAutoSendOptions('autoSendDelay', ms / 1000),
        presets: DELAY_PRESETS_MS,
        minMs: 0,
        maxMs: MAX_AUTO_SEND_DELAY * 1000,
        decimals: false,
        unit: '秒',
        label: '自动发送延时',
        disabled: !snap || !snap.value || snap.value.autoSend !== true,
      })
      // 「最短按住时长」：只在 hold 模式出现，同样是档位 + 手动设置。
      const holdMin = useSecondsField({
        savedMs: clampHoldMin(snap && snap.value ? snap.value.holdMinMs : HOLD_MIN_DEFAULT),
        saveMs: (ms) => setAutoSendOptions('holdMinMs', ms),
        presets: HOLD_MIN_OPTIONS,
        minMs: HOLD_MIN_MIN_MS,
        maxMs: HOLD_MIN_MAX_MS,
        scale: 1,
        unit: '毫秒',
        decimals: false,
        label: '最短按住时长',
        disabled: false,
      })
      // 「静音判定」：预设档 + 手动设置；判定时长在 hold 模式或开关关闭时禁用。
      const silence = useSecondsField({
        savedMs: normalizeSilence(snap && snap.value ? snap.value.silenceMs : SILENCE_DEFAULT),
        saveMs: (ms) => setAutoSendOptions('silenceMs', ms),
        presets: SILENCE_OPTIONS,
        minMs: SILENCE_MIN_MS,
        maxMs: SILENCE_MAX_MS,
        decimals: true,
        unit: '秒',
        label: '静音判定时长',
        disabled: !snap || !snap.value || snap.value.silenceAutoStop !== true || snap.value.triggerMode === 'hold',
      })
      // 弹窗的开关与焦点管理也必须在提前返回之前：它的 hook 数同样要恒定。
      const closeHelp = () => setHelpSection(null)
      useModalDialog(helpSection !== null, closeHelp, helpRef)
      // 自检的结论与文案也在提前返回之前算好：两条返回路径都要能说出原因。
      const checkState = useSelfCheck()
      const selfCheckText = selfCheckMessage(checkState)
      // 朗读卡的读数：读的是会话事件窗口，不是当前页面能不能朗读。
      const playlistReadout = usePlaylistReadout()
      const playlistNoteText = playlistReadoutText(playlistReadout)
      React.useEffect(() => {
        refreshPlaylistReadout()
        const redraw = () => refreshPlaylistReadout()
        window.addEventListener('focus', redraw)
        return () => {
          window.removeEventListener('focus', redraw)
          releasePlaylist()
        }
      }, [])
      if (!form) {
        return React.createElement('div', null,
          selfCheckText === ''
            ? null
            : React.createElement('p', { role: 'alert', style: { margin: '0 0 8px', color: DANGER, fontSize: '13px', lineHeight: 1.6 } }, selfCheckText),
          React.createElement('p', null, '配置尚未就绪，请稍后刷新。'))
      }
      const {
        raw, text, setRecording, manual, setManual,
        effective, defaultLabel, restriction, draftInvalid,
        input, save, reset, setAsDefault, clear,
      } = editor
      const helpDialog = helpSection === null ? null : helpDialogElement(helpRef, closeHelp)
      const toggleTip = (next) => setTip(next)
      const autoSendOn = Boolean(snap && snap.value && snap.value.autoSend === true)
      const autoSendBusy = snap && snap.value && snap.value.autoSendBusy === 'enter' ? 'enter' : 'queue'
      const silenceOn = Boolean(snap && snap.value && snap.value.silenceAutoStop === true)
      const trigger = snap && snap.value && snap.value.triggerMode === 'hold' ? 'hold' : 'toggle'
      const recordingRows = []
      if (typeof editor.recording === 'boolean') {
        // 录制提示贴着键位行：状态行在页面最下面，录制时看不到。
        recordingRows.push(noteBlock(editor.recording
          ? '正在录制：按一下要用的组合即记下；按 Esc 取消本次录制。'
          : '点击键位框即可录制，支持鼠标侧键；也可以点「手动设置」直接书写。', 'keys-recording'))
      }
      const addRow = (element) => {
        // 行与行之间用细分隔线；提示文字跟在自己那行后面，不参与分隔。
        if (recordingRows.length > 0) {
          recordingRows.push(React.createElement('div', {
            key: 'sep' + recordingRows.length,
            style: ROW_SEPARATOR_STYLE,
          }))
        }
        recordingRows.push(element)
      }
      // 键位行：网格三列「标题 1fr | 状态 auto | 控件 1fr」。
      // 状态列贴左 + 右边留 24px 空隙，不与右侧「手动设置」挤在一处；
      // 键位框与下方下拉框同列同宽，「保存」固定 42px 落在 42px 单位槽的位置（上下左齐头）。
      const keysHelp = keyHelpButton(() => setHelpSection('keys'), restriction !== '')
      const saveDisabled = restriction !== '' || text.trim() === '' || draftInvalid
      addRow(keyRow({
        row: 'voice-keys',
        title: '键位设置',
        defaultLabel,
        setAsDefault,
        setAsDefaultDisabled: restriction !== '' || draftInvalid,
        reset,
        clear,
        effective,
        effectiveText: effective ? displayHotkey(effective) : (raw.trim() === '' ? '未绑定' : '(无效)'),
        manualLabel: manual ? '回到录制' : '手动设置',
        onToggleManual: () => {
          const next = !manual
          setManual(next)
          setRecording(false)
          setState(next
            ? '已切换为手动设置：直接输入键位写法，点「保存」生效。'
            : '已切回录制：点击输入框后按下所需组合。')
        },
        input,
        saveButton: keySaveButton(save, saveDisabled),
        help: keysHelp,
      }))
      // 除键位行外，其余设置行都是同一形状，用一张表描述；disabled 与置灰
      // 跟随所属开关，说明文字点「?」后在行后展开。
      const settings = [
        {
          key: 'row-trigger',
          title: '触发方式',
          titleStyle: TITLE_MAIN,
          tip: { key: 'trigger', label: '触发方式说明' },
          unit: '',
          control: settingSelect({
            key: 'trigger-select',
            value: trigger,
            label: '触发方式',
            options: [
              { value: 'toggle', label: '按一次切换' },
              { value: 'hold', label: '按住说话' },
            ],
            onChange: (event) => {
              const next = event.target.value === 'hold' ? 'hold' : 'toggle'
              // 静音自动停止只在「按一次切换」下有意义：切到按住说话时顺手把
              // 配置写成关闭，避免切回来时又悄悄恢复成开启。
              const ops = [{ op: 'set', path: ['triggerMode'], value: next }]
              if (next === 'hold' && silenceOn) ops.push({ op: 'set', path: ['silenceAutoStop'], value: false })
              void saveOptions(ops)
            },
          }),
          note: trigger === 'hold'
            ? '按住触发键录音，松开结束并识别。'
            : '按一次开始录音，再按一次停止并识别。',
        },
        trigger === 'hold'
          ? {
            key: 'row-hold',
            title: '最短按住时长',
            titleStyle: TITLE_SUB,
            tip: { key: 'hold', label: '最短按住时长说明' },
            unit: '毫秒',
            control: holdMin.control,
            note: '短于该时长的按压会取消本次录音，不插入、不发送。',
          }
          : null,
        {
          key: 'row-silence',
          title: '静音自动停止',
          titleStyle: TITLE_MAIN,
          tip: { key: 'silence', label: '静音自动停止说明' },
          unit: '',
          // 只在「按一次切换」模式下有意义：按住说话松开就结束，自动停没有启用场景。
          dim: trigger === 'hold',
          control: settingSelect({
            key: 'silence-onoff',
            value: silenceOn ? '开启' : '关闭',
            label: '静音自动停止',
            disabled: trigger === 'hold',
            options: [
              { value: '关闭', label: '关闭' },
              { value: '开启', label: '开启' },
            ],
            onChange: (event) => { void setAutoSendOptions('silenceAutoStop', event.target.value === '开启') },
          }),
          note: trigger === 'hold'
            ? '当前为「按住说话」模式，静音自动停止不生效；改成「按一次切换」后可用。'
            : '检测到你开口说话后，连续安静达到所选秒数就自动停止并识别；一直不出声不会自动停。只对「按一次切换」模式下由触发键发起的录音生效；按住说话与用鼠标点麦克风开始的录音不受影响。',
        },
        {
          key: 'row-silence-judge',
          title: '静音判定',
          titleStyle: TITLE_SUB,
          unit: '秒',
          dim: !silenceOn || trigger === 'hold',
          control: silence.control,
        },
        {
          key: 'row-autosend',
          title: '识别完成后自动发送',
          titleStyle: TITLE_MAIN,
          unit: '',
          control: settingSelect({
            key: 'autosend-onoff',
            value: autoSendOn ? '开启' : '关闭',
            label: '识别完成后自动发送',
            options: [
              { value: '关闭', label: '关闭' },
              { value: '开启', label: '开启' },
            ],
            onChange: (event) => { void setAutoSendOptions('autoSend', event.target.value === '开启') },
          }),
        },
        {
          key: 'row-busy',
          title: '繁忙时发送',
          titleStyle: TITLE_SUB,
          tip: { key: 'busy', label: '繁忙时发送说明' },
          unit: '',
          dim: !autoSendOn,
          control: settingSelect({
            key: 'busy-select',
            value: autoSendBusy,
            label: '自动发送方式',
            disabled: !autoSendOn,
            options: [
              { value: 'queue', label: '排队发送' },
              { value: 'enter', label: '插队发送' },
            ],
            onChange: (event) => {
              void setAutoSendOptions('autoSendBusy', event.target.value === 'enter' ? 'enter' : 'queue')
            },
          }),
          note: autoSendBusy === 'enter'
            ? '插队发送会读取 DSH 的「繁忙时的发送行为」；读取不到时不发送。仅在识别结果确认插入草稿后才发送；编辑器不可用时退回提交接口。'
            : '繁忙时进入消息队列；仅在识别结果确认插入草稿后才发送。',
        },
        {
          key: 'row-delay',
          title: '发送延时',
          titleStyle: TITLE_SUB,
          tip: { key: 'delay', label: '发送延时说明' },
          unit: '秒',
          dim: !autoSendOn,
          control: delay.control,
          note: '0–120 秒，0 = 立即；倒计时期间按 Esc 取消。录音取消、未识别出文本、草稿变动或插入失败时不发送。',
        },
      ]
      for (const row of settings) {
        if (row === null) continue
        // 说明文字只在点开「?」后出现；没有帮助按钮的行给了说明也展示不出来，
        // 所以把这种情况当编程错误直接报出来，别让它静默丢文案。
        if (row.note !== undefined && row.tip === undefined) {
          throw new Error('设置行 ' + row.key + ' 有说明文字，却没有帮助按钮')
        }
        addRow(controlRow(row.title, [
          row.control,
          unitSlot(row.unit),
          helpSlot(row.tip ? tipButton(tip, row.tip.key, row.tip.label, toggleTip) : null),
        ], row.titleStyle, row.key, row.dim))
        if (row.note !== undefined && row.tip && tip === row.tip.key) recordingRows.push(tipNote(row.note))
      }
      const recordingCard = React.createElement('div', { style: CARD_STYLE }, recordingRows)
      return React.createElement('div', null,
        selfCheckText === ''
          ? null
          : React.createElement('p', { role: 'alert', style: { margin: '0 0 10px', color: DANGER, fontSize: '13px', lineHeight: 1.6 } }, selfCheckText),
        dep.settled && dep.ready === false
          ? React.createElement('p', {
            role: 'alert',
            style: { margin: '0 0 8px', color: DANGER },
          }, MISSING_TEXT)
          : null,
        sectionHeader('语音输入设置'),
        recordingCard,
        React.createElement('p', {
          role: 'note',
          style: {
            margin: '10px 0 0',
            padding: '8px 12px',
            borderRadius: '6px',
            fontSize: '12px',
            lineHeight: 1.7,
            color: 'var(--dsw-alias-label-secondary, #9aa0a6)',
            background: 'var(--dsw-alias-bg-layer-1, rgba(127, 127, 127, 0.06))',
          },
        }, RECOGNITION_NOTICE),
        playlistNoteText === ''
          ? null
          : React.createElement('div', {
            key: 'playlist-readout',
            role: 'note',
            style: {
              margin: '0 0 8px',
              padding: '8px 12px',
              borderRadius: '6px',
              fontSize: '12px',
              lineHeight: 1.7,
              color: 'var(--dsw-alias-label-secondary, #9aa0a6)',
              background: 'var(--dsw-alias-bg-layer-1, rgba(127, 127, 127, 0.06))',
            },
          }, playlistNoteText),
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
        raw === ''
          ? React.createElement('p', {
            role: 'note',
            style: { margin: '12px 0 0', padding: '10px 12px', borderRadius: '8px', fontSize: '13px', lineHeight: 1.6, background: 'var(--dsw-alias-bg-layer-1, rgba(127,127,127,0.12))', color: 'var(--dsw-alias-label-secondary, #9aa0a6)' },
          }, PLATFORM_NOTICE)
          : null,
        state === '' ? null : statusLine(state, stateBad),
        helpDialog,
      )
    }

    // 键位行最右侧的「?」：点开键位录入说明。朗读行复用同一个按钮与同一份说明。
    function keyHelpButton(onClick, bad) {
      return React.createElement('button', {
        type: 'button',
        'aria-label': '键位设置说明',
        title: '键位设置说明',
        onClick,
        style: {
          width: '22px', height: '22px', padding: 0,
          borderRadius: '50%', cursor: 'pointer', lineHeight: 1,
          border: '1px solid ' + (bad ? DANGER : 'var(--dsh-border, #555)'),
          background: 'transparent',
          color: bad ? DANGER : 'var(--dsw-alias-label-secondary, #a3a3a3)',
        },
      }, '?')
    }

    // 「保存」固定 42px、落在 42px 单位槽的位置，键位框与「手动设置」上下左齐头。
    function keySaveButton(onClick, disabled) {
      const style = {
        width: '42px', padding: '6px 0', marginRight: 0, boxSizing: 'border-box',
        textAlign: 'center', opacity: disabled ? 0.5 : undefined,
      }
      if (Primitives.Button) {
        return React.createElement(Primitives.Button, {
          variant: 'outline', size: 'md', onClick, disabled: Boolean(disabled), style,
        }, '保存')
      }
      return React.createElement('button', {
        type: 'button', onClick, disabled: Boolean(disabled),
        style: {
          ...style,
          borderRadius: '6px', border: '1px solid var(--dsh-border, #555)',
          background: 'transparent', color: 'inherit',
          cursor: disabled ? 'not-allowed' : 'pointer',
        },
      }, '保存')
    }

    // 键位设置行：网格三列「标题 1fr | 状态 auto | 控件 1fr」。
    // 状态列贴左 + 右边留 24px 空隙，不与右侧「手动设置」挤在一处。
    // 朗读组件借同一份实现渲染自己的键位行（见 uiKit），两边因此不会走样。
    function keyRow(options) {
      return React.createElement('div', {
        // 给测试与排查一个稳定的锚点：两个组件各有一行键位，形状一样、来源不同。
        'data-row': options.row,
        style: {
          // 控件那一组永远留在同一行：左边文案变长（未绑定 / 无效）时只让左侧换行，
          // 否则「手动设置 + 输入框 + 保存」会整体掉到第二行，点一次清空界面就跳一下。
          display: 'flex', flexWrap: 'nowrap', alignItems: 'center',
          rowGap: '8px', columnGap: '12px', padding: '10px 14px',
        },
      },
        // 标题不参与收缩：「键位设置」在窄窗口里被挤成两行会连带整行跳到第二行。
        React.createElement('span', { style: { ...TITLE_MAIN, flexShrink: 0, whiteSpace: 'nowrap' } }, options.title),
        React.createElement('span', {
          style: {
            display: 'flex', flexWrap: 'wrap', alignItems: 'center', rowGap: '4px', columnGap: '4px',
            fontSize: '13px', opacity: 0.85, marginLeft: 'auto', marginRight: '12px',
            minWidth: 0, justifyContent: 'flex-end',
          },
        },
          '默认键位：',
          // 固定宽度：值在「未设置 / 鼠标下侧键 / Ctrl+F8」之间变化时行宽不动。
          React.createElement('code', { style: { display: 'inline-block', minWidth: '84px' } },
            options.defaultLabel === '' ? '未设置' : options.defaultLabel),
          options.setAsDefault === undefined
            ? null
            : textLink('设为默认', options.setAsDefault, options.setAsDefaultDisabled === true),
          textLink('恢复默认', options.reset),
          React.createElement('span', { style: { marginLeft: '16px' } }, '当前生效：'),
          React.createElement('code', {
            style: {
              display: 'inline-block', minWidth: '84px',
              color: options.effective ? 'var(--dsw-alias-label-success, #3fb950)' : undefined,
            },
          }, options.effectiveText),
          textLink('清空', options.clear)),
        React.createElement('div', {
          style: {
            display: 'flex', alignItems: 'center', flexWrap: 'nowrap', columnGap: '10px',
            whiteSpace: 'nowrap', minWidth: 0, flex: '0 0 auto',
          },
        },
          hintButton(options.manualLabel, options.onToggleManual, 'brand'),
          options.input,
          options.saveButton,
          options.help === undefined || options.help === null ? null : helpSlot(options.help)))
    }

    // 交给朗读组件复用的排版助手：卡片、标题、键位行、保存钮与提示行。
    // 尺寸与配色只在这一份里维护。
    function uiKit() {
      return {
        card: (children) => React.createElement('div', { style: CARD_STYLE }, children),
        title: (text) => React.createElement('p', { style: { margin: '0 0 12px', fontSize: '15px', fontWeight: 600 } }, text),
        keyRow,
        saveButton: keySaveButton,
        keyHelpButton,
        // 由配置页在渲染期补上：朗读行的「?」借这里打开同一份键位说明。
          statusLine,
        tipNote,
      }
    }

    // 两个插件自有模态框的最小焦点管理。录制键位时 Esc 先被录制逻辑消费，
    // 再按一次 Esc 才关闭对话框。
    function useModalDialog(active, onClose, containerRef) {
      const closeRef = React.useRef(onClose)
      // 渲染期间不写 ref：在 effect 里同步最新回调，按键处理时读到的就是这一次渲染的值。
      React.useEffect(() => { closeRef.current = onClose })
      React.useEffect(() => {
        if (!active) return undefined
        const previous = document.activeElement
        const node = containerRef.current
        // 焦点列表每次按键现查：对话框打开期间内容可能变化（比如录入完成
        // 后出现新按钮），冻结在打开那一刻的列表会让 Tab 圈住失效节点。
        const queryFocusable = () => (node && typeof node.querySelectorAll === 'function'
          ? Array.from(node.querySelectorAll('button:not([disabled]), input:not([disabled]), [tabindex="0"]'))
          : [])
        const first = queryFocusable()[0] || node
        if (first && typeof first.focus === 'function') first.focus()
        const onKey = (event) => {
          if (event.key === 'Escape') {
            if (recordingHotkey) return
            event.preventDefault()
            event.stopPropagation()
            closeRef.current()
            return
          }
          if (event.key !== 'Tab') return
          const focusable = queryFocusable()
          if (focusable.length === 0) return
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
     * 用户在插件列表里启用本插件后立即渲染。只有探测确认「未安装」时才弹窗：
     * 探测未定或语音输入正常时什么都不显示。
     */
    function ActivationNotice(props) {
      const dep = useDependency('voice')
      const missing = dep.settled && dep.ready === false
      const [tick, setTick] = React.useState(0)
      const [busy, setBusy] = React.useState(false)
      const [failure, setFailure] = React.useState('')
      const state = useVoicePluginState(missing, tick)
      const kind = state.kind
      const [closed, setClosed] = React.useState(false)
      const [copied, setCopied] = React.useState(false)
      // 键位还没设时，同一个插槽换成一句说明：启用不等于能用，键位要去那一行里设。
      const label = useHotkeyLabel()
      const unbound = label === '未绑定' && dep.settled && dep.ready !== false
      const [setupClosed, setSetupClosed] = React.useState(false)
      const dialogRef = React.useRef(null)
      const dialogOpen = missing ? !closed : unbound && !setupClosed
      const dismissDialog = () => {
        if (missing) setClosed(true)
        else setSetupClosed(true)
        if (typeof props.onDismiss === 'function') props.onDismiss()
      }
      useModalDialog(dialogOpen, dismissDialog, dialogRef)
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
            }, '语音输入还没设快捷键'),
            React.createElement('p', { style: { margin: '0 0 14px' } }, SETUP_TEXT),
            React.createElement('p', {
              style: { margin: '0 0 16px', fontSize: '12px', color: 'var(--dsw-alias-label-secondary, #a3a3a3)' },
            }, READ_ALOUD_SETUP_HINT),
            React.createElement('div', null, actionButton('知道了', dismissDialog, false, false)),
          ),
        )
      }
      if (closed) return null
      const onDismiss = props && props.onDismiss
      const onOpenDetails = props && props.onOpenDetails
      const close = () => {
        // 先改 React 状态：哪怕槽位宿主还挂着自己，对话框也要立刻消失。
        setClosed(true)
        if (typeof onDismiss === 'function') onDismiss()
      }
      const goToList = () => {
        // `onOpenDetails` 打开的是本插件的详情页——不是装语音插件的地方。
        // `pluginNavigation.openList()` 才是跨插件选中插件列表的钩子。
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
          // 启用语音插件会刷新页面；这里仍然重查一次，让仅本次生效的
          // apply 也能把这个对话框翻到「就绪」。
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
            // 链接样式的按钮：包名保持固定字符串，点击即复制。
            // `user-select: all` 保证手动选择复制时一点就全选。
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
     * 插件详情页标题旁的红色标签，挂在 `plugins.detail.badge` 槽位。
     * 列表行的简介是静态的包描述、没有槽位可用，
     * 所以动态状态只能放在详情页这里，挨着插件名。
     */
    function DependencyBadge(props) {
      const dep = useDependency('voice')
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

    // 原生按钮的公共属性：两处按钮助手都从这里取，禁用态只判一次。
    function nativeButtonProps(onClick, disabled) {
      return { type: 'button', onClick, disabled: disabled === true }
    }

    /**
     * 两处共用的按钮：外壳有设计原子就用原子组件，
     * 否则退回带主题错误色的原生按钮。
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
        ...nativeButtonProps(onClick, disabled),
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
     * 会话行专用的纯文字按钮。弹窗里用实心按钮没问题，
     * 这里再用实心就会盖过它旁边那一句话。
     */
    function hintButton(label, onClick, tone, disabled) {
      return React.createElement('button', {
        ...nativeButtonProps(onClick, disabled),
        style: {
          padding: '0 2px', border: 'none', background: 'none',
          cursor: disabled === true ? 'default' : 'pointer',
          // 只继承字族；font 简写会连字号一起重置，必须拆开写。
          fontFamily: 'inherit', fontSize: '12px', lineHeight: 1.6,
          opacity: disabled === true ? 0.6 : 1,
          color: tone === 'brand'
            ? 'var(--dsw-alias-brand-primary, #4ea1ff)'
            : 'var(--dsw-alias-label-secondary, #a3a3a3)',
          textDecoration: 'underline', textUnderlineOffset: '2px',
        },
      }, label)
    }

    /** 语音插件自己的页面，开关就在那里。 */
    function openVoicePlugin() {
      try {
        const nav = appCtx && appCtx.get('pluginNavigation')
        if (nav && typeof nav.openBundle === 'function') {
          // 插件不存在时 openBundle 会落到插件列表——那是唯一的安装入口。
          nav.openBundle(DEPENDENCY_LABEL)
          return
        }
      } catch (error) {
        /* 失败落到插件列表 */
      }
      openPluginList()
    }

    /** 本插件自己的详情页，配置表单就在那里。 */
    function openPluginDetails() {
      try {
        const nav = appCtx && appCtx.get('pluginNavigation')
        if (nav && typeof nav.openBundle === 'function') {
          nav.openBundle(BUNDLE_CONFIG_KEY)
          return
        }
      } catch (error) {
        /* 失败落到插件列表 */
      }
      openPluginList()
    }

    /** 借插件管理自己的导航服务打开插件列表。 */
    function openPluginList() {
      try {
        const nav = appCtx && appCtx.get('pluginNavigation')
        if (nav && typeof nav.openList === 'function') nav.openList()
      } catch (error) {
        /* 静默忽略 */
      }
    }

    // 选择器必须是稳定引用：真实 React 的 useSyncExternalStore 在 selector
    // 身份变化时会重新订阅，每次渲染都换新函数会造成无意义的重渲染。
    const identitySelector = (value) => value

    /**
     * 会话工具条上的小徽标：显示当前键位，让用户在插件运行期间随时看到热键。
     * 语音依赖确认缺失时显示红色。
     */
    const PANEL_STYLE = {
      position: 'fixed', right: '16px', bottom: '88px', width: '320px',
      maxHeight: '60vh', overflowY: 'auto', overscrollBehavior: 'contain',
      zIndex: 2147482000, display: 'flex', flexDirection: 'column', gap: '4px',
      padding: '10px 12px', borderRadius: '10px', boxSizing: 'border-box',
      background: 'var(--dsw-alias-bg-layer-1, #1f2124)',
      border: '1px solid var(--dsw-alias-border-l1, rgba(255,255,255,0.14))',
      boxShadow: '0 12px 32px rgba(0,0,0,0.45)',
      color: 'var(--dsw-alias-label-primary, #e6e6e6)', fontSize: '12px',
    }
    const PANEL_ROW_STYLE = {
      display: 'flex', alignItems: 'baseline', gap: '8px', width: '100%',
      padding: '6px 8px', borderRadius: '6px', border: 'none',
      background: 'transparent', color: 'inherit', fontSize: '12px',
      textAlign: 'left', cursor: 'pointer', lineHeight: 1.5,
    }

    function playlistPanelElement(context) {
      const list = context.list
      const rows = []
      rows.push(React.createElement('div', {
        key: 'head',
        style: { display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '8px' },
      },
        React.createElement('strong', null, '可朗读的回复'),
        React.createElement('button', {
          type: 'button',
          onClick: context.onClose,
          'aria-label': '关闭可朗读的回复',
          style: { border: 'none', background: 'transparent', color: 'inherit', cursor: 'pointer', fontSize: '14px', lineHeight: 1 },
        }, '×'),
      ))
      if (list === undefined) {
        rows.push(React.createElement('p', { key: 'loading', style: { margin: 0, opacity: 0.8 } }, '正在读取会话…'))
      } else if (!list.supported) {
        rows.push(React.createElement('p', { key: 'none', style: { margin: 0, opacity: 0.8 } }, '读不到这个会话的回复。'))
      } else if (list.entries.length === 0) {
        rows.push(React.createElement('p', { key: 'empty', style: { margin: 0, opacity: 0.8 } }, '这个会话还没有可朗读的回复。'))
      } else {
        for (const entry of list.entries) {
          rows.push(React.createElement('button', {
            key: entry.messageId,
            type: 'button',
            onClick: () => context.onPlay(entry),
            style: PANEL_ROW_STYLE,
          },
            React.createElement('span', { style: { opacity: 0.6, minWidth: '16px' } }, String(entry.seq === undefined ? '' : (list.entries.indexOf(entry) + 1)) + '.'),
            React.createElement('span', null, entry.preview),
          ))
        }
      }
      const foot = []
      if (list !== undefined && list.hasMore) {
        foot.push(React.createElement('button', {
          key: 'older',
          type: 'button',
          onClick: context.onOlder,
          disabled: context.busy,
          style: { ...PANEL_ROW_STYLE, width: 'auto', textDecoration: 'underline', opacity: context.busy ? 0.6 : 1 },
        }, '加载更早'))
      }
      foot.push(React.createElement('label', {
        key: 'continuous',
        style: { display: 'inline-flex', alignItems: 'center', gap: '6px', cursor: 'pointer' },
      },
        React.createElement('input', {
          type: 'checkbox',
          checked: context.continuous === true,
          onChange: (event) => context.onContinuous(event.target.checked === true),
        }),
        '连续播放',
      ))
      rows.push(React.createElement('div', { key: 'foot', style: { display: 'flex', alignItems: 'center', gap: '12px', marginTop: '4px' } }, foot))
      if (context.continuous === true) {
        rows.push(React.createElement('p', {
          key: 'billing',
          style: { margin: 0, fontSize: '11px', lineHeight: 1.6, opacity: 0.75 },
        }, '连续播放会逐条合成，按条计费。'))
      }
      return React.createElement('div', {
        [UI_ATTR]: 'true',
        role: 'dialog',
        'aria-label': '可朗读的回复',
        style: PANEL_STYLE,
      }, rows)
    }

    function ShortcutBadge(props) {
      const dep = useDependency('voice')
      const label = useHotkeyLabel()
      const conflict = useConflictText()
      const [hover, setHover] = React.useState(false)
      const anchorRef = React.useRef(null)
      const latest = React.useRef({})
      const hasSession = Boolean(props && props.sessionId !== undefined && typeof props.useInput === 'function')
      // 槽位的 standardProps 对已挂载的槽位是稳定引用。没有会话外观时用
      // 空实现兜底，让旧版外壳和隔离测试也能渲染。
      const useInput = hasSession ? props.useInput : () => undefined
      const input = useInput(identitySelector)
      // latest 只在 effect 里写：渲染期间写 ref 是副作用，真实 React 的并发
      // 渲染下可能被丢弃或重复执行；effect 声明顺序保证先写入再注册 composer。
      React.useEffect(() => {
        latest.current = { input, inputActions: props && props.inputActions }
      })
      React.useEffect(() => {
        if (!hasSession) return undefined
        return registerComposer(props, anchorRef, latest)
      }, [hasSession, props && props.sessionId, anchorRef, latest])
      const missing = dep.settled && dep.ready === false
      const unbound = label === '未绑定'
      const invalid = label === '配置无效'
      const unavailable = missing || unbound || invalid
      const colour = unavailable ? DANGER : 'var(--dsw-alias-label-tertiary, #9aa0a6)'
      const badgeButton = React.createElement('button', {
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
      // 列表入口只留右下角常驻的悬浮球（PlaylistDock）：输入区只有这一个状态角标，
      // 免得两处入口重复、也别让按钮继承徽标的错误色。
      return badgeButton
    }

    /**
     * 会话卡片下方的一行提示。只有用户在语音插件不可用时按下热键才出现，
     * 插件一恢复就消失。
     */
    const BALL_STYLE = {
      position: 'fixed', right: '16px', bottom: '88px',
      width: '40px', height: '40px', borderRadius: '50%', padding: 0,
      display: 'inline-flex', alignItems: 'center', justifyContent: 'center',
      zIndex: 2147482000, cursor: 'pointer',
      border: '1px solid var(--dsw-alias-border-l1, rgba(255,255,255,0.16))',
      background: 'var(--dsw-alias-bg-layer-1, #1f2124)',
      color: 'var(--dsw-alias-label-secondary, #9aa0a6)',
      boxShadow: '0 6px 18px rgba(0,0,0,0.35)',
    }
    const BALL_ICON = React.createElement('svg', {
      width: 18, height: 18, viewBox: '0 0 16 16', fill: 'none',
      stroke: 'currentColor', strokeWidth: 1.4, strokeLinecap: 'round',
      'aria-hidden': 'true',
    },
      React.createElement('path', { d: 'M3 4.5h10M3 8h10M3 11.5h6' }),
      React.createElement('path', { d: 'M11.4 10.4l1.9 1.9-1.9 1.9' }),
    )

    // 小球的位置：拖动后记在这里，下次打开还在原地。只存视口坐标，换了窗口
    // 大小会在读取时按当前视口重新夹回去。
    const DOCK_STORAGE_KEY = 'dsh-voice-hotkey:dock-position'
    const DOCK_SIZE = 40
    const DOCK_MARGIN = 8

    function clampDock(x, y) {
      const width = (typeof window !== 'undefined' && window.innerWidth) || 1280
      const height = (typeof window !== 'undefined' && window.innerHeight) || 800
      const maxX = Math.max(DOCK_MARGIN, width - DOCK_SIZE - DOCK_MARGIN)
      const maxY = Math.max(DOCK_MARGIN, height - DOCK_SIZE - DOCK_MARGIN)
      return {
        x: Math.min(Math.max(DOCK_MARGIN, Math.round(x)), maxX),
        y: Math.min(Math.max(DOCK_MARGIN, Math.round(y)), maxY),
      }
    }

    function readDockPosition() {
      try {
        const raw = window.localStorage.getItem(DOCK_STORAGE_KEY)
        if (typeof raw !== 'string' || raw === '') return undefined
        const parsed = JSON.parse(raw)
        if (!parsed || typeof parsed.x !== 'number' || typeof parsed.y !== 'number') return undefined
        return clampDock(parsed.x, parsed.y)
      } catch (error) {
        return undefined
      }
    }

    function writeDockPosition(position) {
      try {
        window.localStorage.setItem(DOCK_STORAGE_KEY, JSON.stringify(clampDock(position.x, position.y)))
      } catch (error) {
        // 无痕/受限环境存不了就不存：位置只在本次会话里有效。
      }
    }

    /**
     * 常驻的列表入口：可以拖到任意位置的小球，点开是列表面板。
     * 与工具条徽标里那颗小按钮共用同一份面板，区别只是「看得见」。
     */
    function PlaylistDock() {
      const dep = useDependency('voice')
      const [open, setOpen] = React.useState(false)
      const [list, setList] = React.useState(undefined)
      const [busy, setBusy] = React.useState(false)
      const [continuous, setContinuous] = React.useState(false)
      const [position, setPosition] = React.useState(readDockPosition)
      const missing = dep.settled && dep.ready === false
      React.useEffect(() => {
        if (!open) return undefined
        setList(readAloudPlaylist())
        return () => releasePlaylist()
      }, [open])
      // 语音组件整体不可用时不给入口：点开也只会是一句「读不到」。
      if (missing) return null
      const play = (entry) => {
        const bridge = typeof window === 'undefined' ? undefined : window.__dshVoiceHotkeyBridge
        const entries = list === undefined ? [] : list.entries
        const at = entries.indexOf(entry)
        const queue = continuous && at >= 0 ? entries.slice(at) : [entry]
        if (bridge && typeof bridge.play === 'function') {
          bridge.play({ sessionId: list && list.sessionId, messageId: entry.messageId }, queue)
        }
      }
      // 拖动：按下后跟手移动，松手才落盘；没移动就算一次点击，不吞掉展开动作。
      const startDrag = (event) => {
        if (event.button !== 0) return
        const startX = event.clientX
        const startY = event.clientY
        const origin = position === undefined
          ? { x: (window.innerWidth || 1280) - 56, y: (window.innerHeight || 800) - 128 }
          : position
        let moved = false
        const onMove = (moveEvent) => {
          const dx = moveEvent.clientX - startX
          const dy = moveEvent.clientY - startY
          if (!moved && Math.abs(dx) + Math.abs(dy) < 4) return
          moved = true
          setPosition(clampDock(origin.x + dx, origin.y + dy))
        }
        const onUp = () => {
          window.removeEventListener('mousemove', onMove, true)
          window.removeEventListener('mouseup', onUp, true)
          if (!moved) return
          setPosition((latest) => {
            if (latest !== undefined) writeDockPosition(latest)
            return latest
          })
        }
        window.addEventListener('mousemove', onMove, true)
        window.addEventListener('mouseup', onUp, true)
      }
      const older = () => {
        setBusy(true)
        Promise.resolve(loadOlderPlaylist(list && list.sessionId))
          .then((next) => setList(next))
          .catch(() => {})
          .then(() => setBusy(false))
      }
      return React.createElement(React.Fragment, null,
        React.createElement('button', {
          type: 'button',
          onClick: () => setOpen(!open),
          onMouseDown: startDrag,
          'aria-label': open ? '收起可朗读的回复' : '可朗读的回复',
          title: '可朗读的回复（可拖动到别处）',
          style: position === undefined
            ? BALL_STYLE
            : { ...BALL_STYLE, left: position.x + 'px', top: position.y + 'px', right: 'auto', bottom: 'auto', cursor: 'grab' },
        }, BALL_ICON),
        open
          ? playlistPanelElement({
            list,
            busy,
            continuous,
            onClose: () => setOpen(false),
            onPlay: play,
            onOlder: older,
            onContinuous: setContinuous,
          })
          : null,
      )
    }

    function ComposerHint() {
      const dep = useDependency('voice')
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
      // 文案与对话框一致、只短一句：动作项沿用同样三种情形，
      // 不需要另一套词汇。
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
      // 安静的文字按钮：它待在会话底部、挨着状态行，
      // 实心按钮会比消息本身更抢眼。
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
    let voiceBridge
    let diagnosticOwner
    function disposeHandle(handle) {
      try {
        if (typeof handle === 'function') handle()
        else if (handle && typeof handle.dispose === 'function') handle.dispose()
      } catch (error) {
        /* 已清理过 */
      }
    }

    return {
      apply(ctx) {
        // 重复 apply 不能留下两套全局监听，也不能让旧清理拆掉新运行时。
        if (disposePreviousApply) disposePreviousApply()
        clearHint()
        cancelAutoSend(false)
        appCtx = ctx
        // 朗读组件是另一个包、另一份浏览器半：两边只通过这个小桥交换状态
        // （谁在录音、谁在朗读、朗读的排版助手、开始/停止朗读）。
        if (typeof window !== 'undefined') {
          const existing = window.__dshVoiceHotkeyBridge
          const bridge = existing !== undefined && existing !== null
            ? existing
            : { recording: false, reading: false, play: null, stop: null }
          bridge.ui = uiKit()
          // 朗读半要判「现在是不是在录音」：它读不到本半的会话登记，所以由本半
          // 提供一个现成的判定函数（DOM 只有本半知道怎么读）。
          bridge.recordingNow = () => {
            const session = currentComposer()
            if (session === undefined || session === null || !session.root) return false
            const row = voiceRow(session.root)
            if (row === null) return false
            const phase = typeof row.getAttribute === 'function' ? row.getAttribute('data-voice-activity') : null
            return phase === 'recording' || phase === 'requesting'
          }
          voiceBridge = bridge
          window.__dshVoiceHotkeyBridge = bridge
        }
        const owner = {}
        const layer = createDetectionLayer(ctx)
        detection = layer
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
          const state = layer.snapshot('voice')
          diagnosticOwner = owner
          // 键位解析入口：与朗读半的对应入口逐项比对，防止两份实现走样。
      window.__voiceHotkeyKeys = {
        parse: parseHotkeyDetailed,
        display: displayHotkey,
        // 鼠标键位在语音半走 matchesMouse：matches() 只认键盘。
        matches: (event, binding) => (binding.mouse === undefined ? matches(event, binding) : matchesMouse(event, binding)),
      }
      // 小球的拖动位置：给测试与排查一个出口（纯函数，无副作用）。
      window.__voiceHotkeyDock = { clamp: clampDock, read: readDockPosition, write: writeDockPosition }
      window.__voiceHotkey = {
            mode: currentMode,
            hotkey: binding === null ? hotkeyLabel : displayHotkey(binding),
            dependency: state.ready === true,
            dependencyState: { ready: state.ready === true, settled: state.settled, changes: state.changes },
            toggle: () => toggle(currentComposer()),
            vad: () => vadSnapshot(),
            playlist: (sessionId) => readAloudPlaylist(sessionId),
            playlistOlder: (sessionId) => loadOlderPlaylist(sessionId),
          }
        }
        const mark = (nextMode) => {
          if (typeof nextMode === 'string') mode = nextMode
          try {
            const state = layer.snapshot('voice')
            const flag = state.settled && state.ready === false ? '-nodep' : ''
            document.title = document.title.replace(/\s*·voice:[a-z-]+/u, '') + ' ·voice:' + mode + flag
          } catch (error) {
            /* 静默忽略 */
          }
        }
        const cleanup = () => {
          if (cleaned) return
          cleaned = true
          if (voiceBridge) {
            voiceBridge.recordingNow = null
            voiceBridge = undefined
          }
          setSelfCheck('slots', undefined)
          setSelfCheck('forms', undefined)
          for (let at = cleanups.length - 1; at >= 0; at -= 1) {
            try { cleanups[at]() } catch (error) { /* 继续清理其余项 */ }
          }
          cleanupHold()
          stopVad()
          releasePlaylist()
          setPlaylistReadout(IDLE_PLAYLIST_READOUT)
          lastSessionId = undefined
          vadWarned = false
          cancelAutoSend(false)
          composerSessions.clear()
          activeComposerId = undefined
          recordingHotkey = false
          triggerMode = 'toggle'
          holdMinMs = HOLD_MIN_DEFAULT
          silenceAutoStop = false
          silenceMs = SILENCE_DEFAULT
          shortcutService = undefined
          micBindingLive = null
          clearHint()
          if (detection === layer) detection = undefined
          if (appCtx === ctx) appCtx = undefined
          try { document.title = document.title.replace(/\s*·voice:[a-z-]+/u, '') } catch (error) { /* 静默忽略 */ }
          if (diagnosticOwner === owner) {
            try { delete window.__voiceHotkey } catch (error) { window.__voiceHotkey = undefined }
            diagnosticOwner = undefined
          }
          // 主页不在了，把交出去的排版助手收回来。
          if (typeof window !== 'undefined' && window.__dshVoiceHotkeyBridge) {
            window.__dshVoiceHotkeyBridge.ui = null
          }
          if (disposePreviousApply === cleanup) disposePreviousApply = undefined
        }
        disposePreviousApply = cleanup

        ctx.effect(() => {
          const offVoice = layer.subscribe('voice', () => {
            if (layer.snapshot('voice').ready === true && hintKind === 'dependency') clearHint()
            if (layer.snapshot('voice').ready === false) {
              // 语音插件被卸载/停用时，录音行会消失；别等下一帧轮询，立刻释放分析麦。
              stopVad()
              cancelAutoSend(false)
            }
            mark()
            publish()
          })
          const stopDetection = layer.start()
          addCleanup(offVoice)
          addCleanup(stopDetection)

          const runHotkey = (event) => {
            if (!layer.available('voice')) {
              // 保持文档写明的非侵入行为：只解释原因，让原组合键继续传给应用/浏览器。
              showHint(HINT_TEXT)
              return false
            }
            event.preventDefault()
            event.stopPropagation()
            // 开始录音前先让朗读停下：两路音频不能同时占麦克风与扬声器。
            if (voiceBridge && typeof voiceBridge.stop === 'function') voiceBridge.stop()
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
              // 只有录音确实启动后才开分析麦；按钮缺失/禁用时不能凭空再开一路。
              if (starting && silenceAutoStop) startVad(session, silenceMs)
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
            // 面板里的按键属于面板（上下键、方向键、播放按钮的 Enter）。
            if (insideOwnUi(event.target)) return
            // 输入法组词期间按下的键先交给候选框，不该触发录音；部分浏览器
            //（含旧内核）把组词中的按键报成 keyCode 229。
            if (event.isComposing || event.keyCode === 229) return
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
            if (insideOwnUi(event.target)) {
              suppressContextMenu = false
              return
            }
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
          // 「停止并识别」是唯一能让自动发送会话继续存活的工具条动作。
          // 取消、重试、冲突插入都需要用户重新决定，绝不能继承这个会话。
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
            const registerKeyed = (key, component, rowKey) => {
              try {
                return slots.inject(key, () => slots.register({ name: key, key: rowKey }, component))
              } catch (error) {
                return undefined
              }
            }
            setSelfCheck('slots', true)
            const disposers = [
              registerKeyed('plugins.row.config', VoiceRowConfigView, ROW_CONFIG_KEY),
              register('plugins.bundle.activation', ActivationNotice),
              register('plugins.detail.badge', DependencyBadge, 'voice-hotkey-dependency'),
              register('conversation.input.right', ShortcutBadge, 'voice-hotkey-badge'),
              register('conversation.composer.dock', ComposerHint, 'voice-hotkey-hint'),
            register('conversation.composer.dock', PlaylistDock, 'voice-hotkey-playlist'),
            ]
            return () => {
              for (const dispose of disposers) disposeHandle(dispose)
            }
          })
          addCleanup(() => disposeHandle(disposeSlots))

          const disposeConfig = ctx.inject(['configForms'], (configCtx) => {
            const forms = configCtx.configForms
            if (!forms || typeof forms.get !== 'function' || typeof forms.describe !== 'function') {
              setSelfCheck('forms', false)
              return undefined
            }
            setSelfCheck('forms', true)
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
              const nextSilence = Boolean(snap && snap.value && snap.value.silenceAutoStop === true)
              if (!nextSilence && silenceAutoStop) stopVad()
              silenceAutoStop = nextSilence
              silenceMs = normalizeSilence(snap && snap.value ? snap.value.silenceMs : SILENCE_DEFAULT)
              const text = resolveRaw(snap && snap.value ? snap.value.hotkey : undefined)
              if (text === '') {
                binding = null
                micBindingLive = null
                setHotkeyLabel('未绑定')
                publish('config')
                mark('config')
                refreshConflicts()
                return
              }
              const parsed = parseHotkeyDetailed(text)
              if (parsed.error !== undefined || parsed.binding === null) {
                binding = null
                micBindingLive = null
                setHotkeyLabel('配置无效')
                console.warn('[voice-hotkey] 无法解析键位：', text)
                publish('config')
                mark('config')
                refreshConflicts()
                return
              }
              binding = parsed.binding
              micBindingLive = binding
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
                silenceAutoStop = false
                silenceMs = SILENCE_DEFAULT
                stopVad()
                cancelAutoSend(false)
                binding = null
                micBindingLive = null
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
              try { describe.ensure().catch(() => {}) } catch (error) { /* 静默忽略 */ }
            }
            sync()
            return () => {
              if (shellConfigForms === forms) shellConfigForms = undefined
              unbindActive()
              if (unbindDescribe) unbindDescribe()
            }
          })
          addCleanup(() => disposeHandle(disposeConfig))
          // 服务缺席时 inject 的回调根本不会被调用，所以「没有结论」要等窗口过去
          // 才判失败：窗口内挂上就是正常启动，不会闪红字。
          const selfCheckTimer = setTimeout(() => {
            if (selfCheck.slots === undefined) setSelfCheck('slots', false)
            if (selfCheck.forms === undefined) setSelfCheck('forms', false)
          }, SELF_CHECK_MS)
          addCleanup(() => clearTimeout(selfCheckTimer))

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
              setConflictText('这个组合已被「' + officialConflictLabels(conflicts) + '」占用，两边会同时响应；建议换一个键。')
            }
            refreshConflicts = recompute
            try { unsubs.push(shortcuts.catalog.subscribe(recompute)) } catch (error) { /* 目录不可订阅就算了 */ }
            recompute()
            return () => {
              if (shortcutService === shortcuts) shortcutService = undefined
              refreshConflicts = () => {}
              for (const off of unsubs) { try { off() } catch (error) { /* 已失效 */ } }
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
