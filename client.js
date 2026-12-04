window.__ModuleLoader__.load({
  // 这里必须写字面量：加载器读取 id 时 factory 还没执行，读不到下方的
  // BUNDLE_CONFIG_KEY 常量。它等于本包的包名（浏览器半只挂裸包名行），
  // 加载器还会校验「有没有用这个 id 注册」，所以这里和包名必须一字不差。
  id: '@shuning0128/dsh-voice-hotkey',
  factory(require) {
    const React = require('react')
    // 外壳提供的设计原子组件（Button/Input）；旧外壳没有暴露这个包时退回原生元素。
    let Primitives = {}
    try { Primitives = require('@deepseek-ai/dsh-client-ui-primitives') } catch (error) { Primitives = {} }
    // 悬浮球要 portal 到 body：槽位宿主链上有 transform/backdrop-filter 这类
    // 属性时，position:fixed 的 containing block 被祖先劫持，小球会跑到可视区
    // 外、还会跟着会话内容滚动。旧外壳没有 react-dom 就退回内联渲染。
    let ReactDOM = null
    try { ReactDOM = require('react-dom') } catch (error) { ReactDOM = null }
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
    // 座位服务的客户端实例：打开设置页时借它读设置壳的 store（见 openAppSettings）。
    let slotsService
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
        showHint('长按时间太短（少于 ' + holdMinMs + ' 毫秒），本次录音已取消。', 'status')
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
          showHint('已经在录音；长按说话只负责开始，停止请松开触发键或使用语音工具条。', 'status')
          return true
        }
        if (phase === 'requesting') {
          showHint('正在等待麦克风权限，请稍候再长按。', 'status')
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
      else if (/^f([1-9]|1[0-9]|2[0-4])$/iu.test(key)) code = key.toUpperCase()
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
    const FUNCTION_KEY = /^f([1-9]|1[0-9]|2[0-4])$/u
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
        else if (/^F([1-9]|1[0-9]|2[0-4])$/u.test(event.key || '')) key = event.key.toLowerCase()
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
        else if (MOUSE_KEYS[part] !== undefined) binding.mouse = MOUSE_KEYS[part]
        else if (NUMPAD_KEYS[part] !== undefined) binding.code = NUMPAD_KEYS[part]
        else if (NAMED_KEYS[part] !== undefined) binding.key = NAMED_KEYS[part]
        else if (part === 'plus') binding.key = '+'
        else if (/^[a-z0-9]$/u.test(part)) binding.key = part
        else if (part.length === 1 && SYMBOL_KEY.test(part)) binding.key = part
        else return { error: '看不懂这个按键：' + part }
      }
      if (binding.key === '' && binding.code === undefined && binding.mouse === undefined) {
        // 只有修饰键（`shift`、`ctrl`、`ctrl+shift`）：单独按修饰键不能算一个键位。
        // Shift 尤其危险——用户想切大小写、按慢了，独立监听会把整段输入吞掉。
        if (parts.length > 0) {
          return { error: '修饰键不能单独当快捷键，请再按一个字母、功能键、小键盘键或鼠标键' }
        }
        return { error: '缺少按键，例如 ' + DEFAULT_INPUT }
      }
      // 手写的 Shift 后字符（`ctrl++`、`ctrl+?`、`ctrl+!`）统一归一成
      // 「基础键 + shift」，和录制路径同一个基准，否则真机事件永远对不上。
      const shiftedBase = SHIFTED_BASE[binding.key]
      if (shiftedBase !== undefined) {
        binding.key = shiftedBase
        binding.shift = true
      }
      // Shift 只作叠加，不单独出面：Shift+字母/符号和正常输入、输入法候选
      // 分不开，录下来也容易和「Shift 是附加修饰」混淆。需要 Shift 的组合
      // 仍然可以写 ctrl+shift+…，这里只拒绝「只有 Shift」。
      if (binding.shift && !binding.ctrl && !binding.meta && !binding.alt) {
        return { error: 'Shift 不能单独使用，请搭配 Ctrl、Alt 或 ⌘' }
      }
      // 键盘键位不再限制修饰键：桌面端官方目录本来就不校验，网页端的
      // 「零修饰键」由官方 issue（modifier-required）在保存时拦。
      // 本地只给鼠标留最小规则——鼠标不在官方快捷键体系里（官方只认键盘），
      // 左键、中键是界面点击，单按会把点击抢走；网页版右键要留给浏览器菜单，
      // 桌面版右键单按则配合吞掉 contextmenu。侧键平时什么都不做，可以单按。
      if (binding.mouse !== undefined) {
        const needsModifier = binding.mouse === 0 || binding.mouse === 1
          || (binding.mouse === 2 && IS_WEB)
        if (needsModifier && !(binding.ctrl || binding.meta || binding.alt)) {
          return { error: IS_WEB
            ? '网页版鼠标左键、中键、右键都要配 Ctrl、Alt 或 ⌘；侧键可以单按'
            : '鼠标左键、中键要配 Ctrl、Alt 或 ⌘；右键、侧键可以单按' }
        }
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
    // 设置页：整插件只有一页，出现在「设置」左侧导航里（宿主按 order 排序）。
    const SETTINGS_SECTION_ID = 'voice-hotkey'
    const SETTINGS_SECTION_LABEL = '语音输入与朗读'
    // DEFAULT_HOTKEY 在本客户端的写法，用于提示文案和错误示例；
    // 它不是一个已绑定的默认键位。
    const DEFAULT_INPUT = IS_MAC ? 'meta+F8' : 'ctrl+F8'
    // 录制时单独按修饰键不算键位：Shift 尤其容易在切大小写时被误按。
    const MODIFIER_KEYS = new Set(['Shift', 'Control', 'Alt', 'Meta', 'AltGraph'])
    // 所有平台都不设默认键位：键位由用户自己录一次，免得替用户猜一个撞车的组合。
    // 留空表示不绑定（功能停用，但也绝不抢键）。
    const PLATFORM_DEFAULT_RAW = ''
    const resolveRaw = (text) => (typeof text === 'string' && text.trim() !== '' ? text : PLATFORM_DEFAULT_RAW)

    // ---- 配置项清单与值诊断 ------------------------------------------------
    // 诊断只查宿主 schema 表达不了的两类语义：键位写法能不能解析、同一 group 里
    // 有没有重复的组合。类型、范围、枚举由 index.js 的 Config（schemastery）在
    // 加载与保存时校验，这里再写一遍只会变成第二份规则、以后必然不一致。
    // 新增设置项在表里补一行：不需要额外检查就只写 key；键位标上 kind 与 group，
    // 自动纳入写法提示与组内查重。清单与 Config 的字段集由用例 50 对齐。
    const AUDIT_FIELDS = [
      // 五个生效键位共用一个互斥组：同一个组合只能配给一个功能。
      { key: 'hotkey', kind: 'hotkey', group: 'hotkey', label: '语音输入' },
      { key: 'readAloudHotkey', kind: 'hotkey', group: 'hotkey', label: '朗读' },
      { key: 'readAloudDockHotkey', kind: 'hotkey', group: 'hotkey', label: '悬浮窗开启' },
      { key: 'readAloudPrevHotkey', kind: 'hotkey', group: 'hotkey', label: '上一条' },
      { key: 'readAloudNextHotkey', kind: 'hotkey', group: 'hotkey', label: '下一条' },
      // 默认键位不是生效键位，不参与查重；只查写法，免得「恢复默认」静默落空。
      { key: 'defaultHotkey', kind: 'hotkey', label: '语音输入默认键位' },
      { key: 'defaultReadAloudHotkey', kind: 'hotkey', label: '朗读默认键位' },
      { key: 'defaultReadAloudDockHotkey', kind: 'hotkey', label: '悬浮窗开启默认键位' },
      { key: 'defaultReadAloudPrevHotkey', kind: 'hotkey', label: '上一条默认键位' },
      { key: 'defaultReadAloudNextHotkey', kind: 'hotkey', label: '下一条默认键位' },
      // 其余字段的合法性由宿主 schema 负责，这里只登记，保证清单不缺项。
      { key: 'triggerMode' },
      { key: 'holdMinMs' },
      { key: 'silenceAutoStop' },
      { key: 'silenceMs' },
      { key: 'autoSend' },
      { key: 'autoSendDelay' },
      { key: 'autoSendBusy' },
      { key: 'voiceEnabled' },
      { key: 'readAloudDockOpenMode' },
      { key: 'readAloudEnabled' },
      { key: 'readAloudPanelOpacity' },
    ]

    // 读一份配置值，返回 { issues, summary }：issues 以字段名为键，值是一句给
    // 用户看的问题；summary 供状态清单用。空值不算问题（就是未绑定）。
    function auditConfigFields(values) {
      const issues = {}
      const groups = new Map()
      const invalid = []
      const duplicated = new Map()
      for (const field of AUDIT_FIELDS) {
        if (field.kind !== 'hotkey') continue
        const text = resolveRaw(values ? values[field.key] : undefined)
        if (text === '') continue
        const binding = parseHotkey(text)
        if (binding === undefined) {
          issues[field.key] = '「' + text + '」写法无效，请重新录制或清空'
          invalid.push(field.label)
          continue
        }
        if (binding === null || field.group === undefined) continue
        let bucket = groups.get(field.group)
        if (bucket === undefined) {
          bucket = []
          groups.set(field.group, bucket)
        }
        const twin = bucket.find((other) => sameBinding(other.binding, binding))
        if (twin !== undefined) {
          const labels = duplicated.get(field.group) || new Set()
          labels.add(twin.label)
          labels.add(field.label)
          duplicated.set(field.group, labels)
          if (issues[twin.key] === undefined) {
            issues[twin.key] = '与「' + field.label + '」键位相同，同一时间只有一个功能会响应'
          }
          issues[field.key] = '与「' + twin.label + '」键位相同，同一时间只有一个功能会响应'
        }
        bucket.push({ key: field.key, label: field.label, binding })
      }
      const parts = []
      if (invalid.length > 0) parts.push('键位写法无效：' + invalid.join('、'))
      for (const labels of duplicated.values()) parts.push('键位重复：' + [...labels].join('、'))
      return { issues, summary: parts.join('；') }
    }

    // 「请先完成必要设置」弹窗：只说清缺什么、去哪儿设。配置动作统一在设置页。
    const SETUP_TITLE = '请先完成必要设置'
    const SETUP_LEAD = '是否前往 '
    const SETUP_LINK = '设置'
    const SETUP_TAIL = ' →「语音输入与朗读」进行设置？'
    // 录音界面属于语音输入那个 bundle。它的浏览器端会挂一个 Remote
    // 命名空间服务，这个服务是「按钮真的加载了」的唯一客户端证据：
    // 只有插件的浏览器端跑起来它才存在。
    const DEPENDENCY_SERVICE = 'remote.speech'
    // 朗读本体是官方「朗读」组件提供的远程服务；键位是我们自己的，朗读是它的。
    const READ_ALOUD_SERVICE = 'remote.readAloud'
    const READ_ALOUD_HINT_TEXT = '朗读插件未启用，朗读快捷键暂不可用。'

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
      readAloud: READ_ALOUD_SERVICE,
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

    // ---- 监控（状态汇总） ---------------------------------------------------
    // 检测层只回答「上游服务在不在」；界面需要的是「整体能不能用、哪一处要处理」。
    // 这份汇总由输入区徽标与设置页顶部的状态清单共用，两边不再各算一遍。
    // 状态色固定值（不跟主题走）。按语义命名，改色只改这一处。
    const MONITOR_COLOURS = {
      both: '#22d3ee', // 双组件均正常开启（青）
      onlyVoice: '#3b82f6', // 单开输入组件（蓝）
      onlyReadAloud: '#a78bfa', // 单开朗读组件（紫）
      attention: '#f59e0b', // 单组件出现异常（橙）
      broken: '#ef4444', // 双组件出现异常（红）
      off: '#9ca3af', // 双组件均未启用（灰）
    }

    // 纯函数，方便单测与在别处复用：输入是两边的就绪结论、软开关与键位状态，输出色与一句结论。
    // 青＝双组件均正常开启，蓝＝单开输入组件，紫＝单开朗读组件，
    // 橙＝有需要处理的项（单组件异常，或键位无效/重复/被占用），红＝双组件出现异常，
    // 灰＝双组件均未启用（用户自己关的，不是故障）。
    // 未绑定是默认状态（默认不绑键位），不算问题，不改变颜色。
    function monitorSummary(input) {
      const voiceReady = input.voiceSettled ? input.voiceReady === true : undefined
      const readAloudReady = input.readAloudSettled ? input.readAloudReady === true : undefined
      // 「就绪」与「开着」是两件事：软关闭的半边当作不可用（键位也不抢）。
      const voiceUsable = voiceReady === true && !input.voiceOff
      const readAloudUsable = readAloudReady === true && !input.readAloudOff
      // 只有「组件装着、开着，服务却不在」才算朗读异常；没装/被关都不算。
      const readAloudFault = input.readAloudBundleKind === 'on'
        && readAloudReady === false && !input.readAloudOff
      // 键位层面的问题：不影响颜色，只影响图标右侧的文字。
      let problem = ''
      if (input.unbound || input.invalid) problem = '听写键位'
      else if (input.conflict !== '') problem = '快捷键冲突'
      else if (input.readAloudConflict !== '') problem = '朗读快捷键冲突'
      else if (input.keyIssue) problem = '键位设置'
      let tone = 'both'
      // 朗读是可选功能：它的组件没装/没启用不算故障，不报警，只当作「这一边不在」。
      // 真正要报的是听写那半边（本插件的核心依赖）。
      if (input.voiceOff && input.readAloudOff) {
        // 两个都关是灰色而不是红色——那是用户的选择，不是故障。
        tone = 'off'
      } else if (voiceReady === undefined || readAloudReady === undefined) {
        // 还在探测：先用正常色，别一上来就报错。
        tone = 'both'
      } else if (voiceUsable && readAloudUsable) {
        tone = 'both'
      } else if (voiceUsable && readAloudFault) {
        tone = 'attention'
        problem = '语音朗读异常'
      } else if (voiceUsable) {
        // 只在听写能用：朗读被关掉或根本没装，都算「单开输入」，不报警。
        tone = 'onlyVoice'
      } else if (readAloudUsable) {
        // 听写不可用、朗读还能用：是被软关（紫）还是听写组件异常（橙）？
        if (input.voiceOff) {
          tone = 'onlyReadAloud'
        } else {
          tone = 'attention'
          problem = '语音输入异常'
        }
      } else if (input.voiceOff) {
        // 听写关掉、朗读又不可用：等于什么都没开。
        tone = 'off'
      } else {
        tone = 'broken'
        problem = '双组件异常'
      }
      // 键位层面的问题也算「需要处理」：它会让某个功能静默收不到键，徽标与设置入口的 ⚠
      // 都该亮。未绑定是默认状态，不算；两个都软关是用户的选择，保持灰色；
      // 还在探测时不抢先报，等结论落地再说。
      const keyIssueActive = input.invalid === true
        || input.conflict !== '' || input.readAloudConflict !== '' || Boolean(input.keyIssue)
      if (keyIssueActive && voiceReady !== undefined && readAloudReady !== undefined
        && (tone === 'both' || tone === 'onlyVoice' || tone === 'onlyReadAloud')) {
        tone = 'attention'
      }
      return {
        tone,
        colour: MONITOR_COLOURS[tone],
        problem,
        alert: tone === 'attention' || tone === 'broken',
        voiceReady,
        readAloudReady,
      }
    }

    // 设置入口后面的 ⚠：与徽标的橙/红同一口径——组件异常，或键位有需要处理的问题。
    // 纯读，外壳每次渲染导航时调用一次；插件停用时不注册，自然没有。
    function settingsAlertActive() {
      if (conflictText !== '' || readAloudConflictText !== ''
        || auditSummary !== '' || hotkeyLabel === '配置无效') return true
      const voice = detection ? detection.snapshot('voice') : undefined
      const readAloud = detection ? detection.snapshot('readAloud') : undefined
      if (voice && voice.settled && voice.ready === false && softFeatures.voice) return true
      if (readAloud && readAloud.settled && readAloud.ready === false
        && readAloudBundleKind === 'on' && softFeatures.readAloud) return true
      return false
    }

    // 订阅检测层与提示的组件用这个，别再自己组合那几份状态。
    function useMonitor() {
      const voiceDep = useDependency('voice')
      const readAloudDep = useDependency('readAloud')
      const label = useHotkeyLabel()
      const conflict = useConflictText()
      const readAloudConflict = useReadAloudConflict()
      const audit = useAudit()
      const soft = useSoftFeatures()
      const readAloudBundleKind = useReadAloudBundleKind()
      const unbound = label === '未绑定'
      const invalid = label === '配置无效'
      const summary = monitorSummary({
        voiceSettled: voiceDep.settled,
        voiceReady: voiceDep.ready,
        readAloudSettled: readAloudDep.settled,
        readAloudReady: readAloudDep.ready,
        unbound,
        invalid,
        conflict,
        readAloudConflict,
        keyIssue: audit.summary,
        voiceOff: !soft.voice,
        readAloudOff: !soft.readAloud,
        readAloudBundleKind,
      })
      return {
        ...summary,
        label,
        conflict,
        readAloudConflict,
        unbound,
        invalid,
        readAloudUnbound: readAloudBinding === null,
        voiceMissing: voiceDep.settled && voiceDep.ready === false,
        readAloudMissing: readAloudDep.settled && readAloudDep.ready === false,
      }
    }

    // ---- 功能开关（软关闭） -------------------------------------------------
    // 组件一直加载，只是不再响应：关掉的半边不抢键、不显示入口，重新打开立刻回来。
    // 放在模块级的对象上，是因为徽标、悬浮球、键位监听都要读同一份；改动通过
    // 订阅通知组件重渲染，配置由 configForms 的 pull() 同步进来。
    const softFeatures = { voice: true, readAloud: true }
    const softListeners = new Set()
    function setSoftFeature(key, on) {
      if (softFeatures[key] === on) return
      softFeatures[key] = on
      for (const listener of softListeners) {
        try { listener() } catch (error) { /* 静默忽略 */ }
      }
    }
    function useSoftFeatures() {
      const [, bump] = React.useReducer((x) => x + 1, 0)
      React.useEffect(() => {
        softListeners.add(bump)
        return () => softListeners.delete(bump)
      }, [])
      return softFeatures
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

    // 搜索的时间要素：事件窗口若带时间戳（形状未定稿，防御式读取）就带上，
    // 没有就留空——列表不显示时间，搜索也只在有值时匹配。
    function playlistEntryTime(event, data) {
      for (const candidate of [event.time, event.createdAt, data.time, data.createdAt]) {
        if (typeof candidate === 'string' && candidate !== '') return candidate
      }
      return ''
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
        // 全文给搜索用（客户端本来就持有会话文本，不涉及 Host 的「文本不出境」）；
        // 时间签防御式读取，事件没带就留空——搜索只在有值时匹配（先降级，字段
        // 核实后自动点亮，用户已确认）。
        newest.set(key, {
          messageId: id,
          seq,
          time: playlistEntryTime(event, data),
          preview: text.slice(0, PLAYLIST_PREVIEW_CHARS),
          text,
        })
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

    // ---- 朗读：一次朗读 = 一个队列，逐条合成、逐段播放 ----------------------
    // plan()/synthesize() 是官方「朗读」组件的远程接口：plan 给出切段与采样率，
    // synthesize 流式返回 base64 的 16 位 PCM。播放要用自己的 AudioContext——
    // 那个服务没有「直接播放」的方法，也不该有（它只负责合成）。
    const READ_ALOUD_LEAD_S = 0.03
    const READ_ALOUD_INT16 = 32768
    const READ_ALOUD_SLACK_MS = 20
    // 当前这次朗读；null 表示没在朗读。
    let readAloudRun = null
    const readAloudListeners = new Set()
    const IDLE_READ_ALOUD = { sessionId: '', messageId: '', index: 0, total: 0, paused: false }

    function notifyReadAloud() {
      for (const listener of readAloudListeners) {
        try { listener() } catch (error) { /* 静默忽略 */ }
      }
    }

    // 界面读这个：正在朗读哪一条、队列里的第几条（面板据此高亮）。
    function readAloudState() {
      if (readAloudRun === null) return IDLE_READ_ALOUD
      // 收尾排空阶段 at 已经走到队尾之后：夹回最后一条，让界面在音频真正
      // 播完之前保持「正在读它」，传输键也还是 暂停/停止，而不是提前变回空闲。
      const at = Math.min(readAloudRun.at, readAloudRun.queue.length - 1)
      const target = readAloudRun.queue[at] || IDLE_READ_ALOUD
      return {
        sessionId: typeof target.sessionId === 'string' ? target.sessionId : '',
        messageId: typeof target.messageId === 'string' ? target.messageId : '',
        index: at,
        total: readAloudRun.queue.length,
        paused: readAloudRun.paused === true,
      }
    }

    function useReadAloudState() {
      const [, bump] = React.useReducer((value) => value + 1, 0)
      React.useEffect(() => {
        readAloudListeners.add(bump)
        return () => { readAloudListeners.delete(bump) }
      }, [])
      return readAloudState()
    }

    function readAloudService() {
      if (appCtx === undefined) return undefined
      try { return appCtx.get(READ_ALOUD_SERVICE) } catch (error) { return undefined }
    }

    function decodeBase64Samples(text) {
      if (typeof text !== 'string' || text === '') return new Uint8Array(0)
      const binary = atob(text)
      const bytes = new Uint8Array(binary.length)
      for (let at = 0; at < binary.length; at += 1) bytes[at] = binary.charCodeAt(at)
      return bytes
    }

    // 播放器只做三件事：把一段 PCM 排到队尾、报告还剩多少没播完、关掉时收摊。
    function createReadAloudPlayer(context) {
      let end = 0
      const playing = new Set()
      return {
        enqueue(pcm, sampleRate) {
          if (pcm.length === 0) return
          const buffer = context.createBuffer(1, pcm.length >> 1, sampleRate)
          const channel = buffer.getChannelData(0)
          const view = new DataView(pcm.buffer, pcm.byteOffset, pcm.byteLength)
          for (let at = 0; at < channel.length; at += 1) channel[at] = view.getInt16(at * 2, true) / READ_ALOUD_INT16
          const source = context.createBufferSource()
          source.buffer = buffer
          source.connect(context.destination)
          const start = Math.max(end, context.currentTime + READ_ALOUD_LEAD_S)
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
            try { source.stop() } catch (error) { /* 已经播完 */ }
          }
          playing.clear()
          // context.close() 是异步的：外层 try/catch 接不住它的 reject，必须显式挂 catch。
          try { void context.close().catch(() => {}) } catch (error) { /* 已关闭 */ }
        },
        // 暂停/继续要直接操作 AudioContext（挂起=听得见的进度原地冻结），把它一起暴露。
        context,
      }
    }

    // 中止也用标准错误名：pumpReadAloud 用 name === 'AbortError' 区分“用户主动停”
    // 与真正的失败，换个名字会被当成朗读失败亮红字。
    function readAloudAbortError() {
      const error = new Error('aborted')
      error.name = 'AbortError'
      return error
    }

    function readAloudWait(ms, signal) {
      return new Promise((resolve, reject) => {
        if (signal.aborted) {
          reject(readAloudAbortError())
          return
        }
        const onAbort = () => {
          clearTimeout(timer)
          reject(readAloudAbortError())
        }
        const timer = setTimeout(() => {
          signal.removeEventListener('abort', onAbort)
          resolve()
        }, ms)
        signal.addEventListener('abort', onAbort, { once: true })
      })
    }

    // 等队列里已经排进去的音频播到只剩 belowMs（或播完）：合成跟着播放走，
    // 否则一次把整条回复合成完会白占内存，也听不出「边合成边播」的效果。
    async function readAloudDrained(run, belowMs) {
      while (readAloudRun === run && run.player.buffered() * 1000 - belowMs > 0) {
        await readAloudWait(READ_ALOUD_SLACK_MS, run.abort.signal)
      }
    }

    function endReadAloudRun(run) {
      if (readAloudRun === run) readAloudRun = null
      try { run.abort.abort() } catch (error) { /* 已中止 */ }
      run.player.close()
      notifyReadAloud()
    }

    function stopReadAloud() {
      const active = readAloudRun
      if (active === null) return false
      endReadAloudRun(active)
      return true
    }

    // 真暂停：挂起 AudioContext，已排队的音频原地冻结；引擎侧同步停排新帧
    // （暂停期间到达的帧先暂存，见 playReadAloudTarget），恢复后接着播。
    function pauseReadAloud() {
      const active = readAloudRun
      if (active === null || active.paused === true) return false
      active.paused = true
      notifyReadAloud()
      try {
        const suspended = active.player.context.suspend()
        if (suspended && typeof suspended.catch === 'function') suspended.catch(() => {})
      } catch (error) { /* 测试桩可能没有 suspend */ }
      return true
    }

    function resumeReadAloud() {
      const active = readAloudRun
      if (active === null || active.paused !== true) return false
      active.paused = false
      notifyReadAloud()
      try {
        const resumed = active.player.context.resume()
        if (resumed && typeof resumed.catch === 'function') resumed.catch(() => {})
      } catch (error) { /* 同上 */ }
      return true
    }

    // 暂停期间引擎停在原地等恢复；run 被换掉（停止/新朗读）时退出循环。
    async function readAloudWaitUnpaused(run) {
      while (readAloudRun === run && run.paused === true) {
        await readAloudWait(READ_ALOUD_SLACK_MS, run.abort.signal)
      }
      return readAloudRun === run
    }

    // 恢复后把暂停期间暂存的帧补排进队列：流可能已经拉完，不能等下一帧来触发。
    function readAloudFlushHold(run) {
      if (run.hold.length === 0) return
      for (const held of run.hold) run.player.enqueue(held.pcm, held.sampleRate)
      run.hold = []
    }

    async function playReadAloudTarget(run, remote, target) {
      const planned = await remote.plan({ sessionId: target.sessionId, messageId: target.messageId }, run.abort.signal)
      if (readAloudRun !== run) return false
      if (planned === null || planned === undefined || planned.ok !== true) throw new Error('plan failed')
      const value = planned.value === undefined ? planned : planned.value
      const segments = Array.isArray(value.segments) ? value.segments : []
      // 没有可朗读的文字：跳到队列里的下一条，而不是整队停下。
      if (segments.length === 0) return false
      const belowMs = typeof value.dispatchBelowMs === 'number' && value.dispatchBelowMs >= 0 ? value.dispatchBelowMs : 0
      for (const segment of segments) {
        if (readAloudRun !== run) return false
        if (await readAloudWaitUnpaused(run) === false) return false
        await readAloudDrained(run, belowMs)
        if (readAloudRun !== run) return false
        if (await readAloudWaitUnpaused(run) === false) return false
        const frames = await remote.synthesize({
          sessionId: target.sessionId,
          messageId: target.messageId,
          seq: value.seq,
          voice: value.voice,
          start: segment.start,
          end: segment.end,
        }, run.abort.signal)
        for await (const frame of frames) {
          if (readAloudRun !== run) return false
          if (!frame || typeof frame.pcm !== 'string') continue
          const pcm = decodeBase64Samples(frame.pcm)
          // 暂停时收到的新帧先暂存，恢复后按到达顺序补排（不丢、不抢队）。
          if (run.paused === true) {
            run.hold.push({ pcm, sampleRate: value.sampleRate })
            continue
          }
          readAloudFlushHold(run)
          run.player.enqueue(pcm, value.sampleRate)
        }
        if (readAloudRun !== run) return false
        readAloudFlushHold(run)
      }
      return true
    }

    async function pumpReadAloud(run) {
      const remote = readAloudService()
      if (remote === undefined) {
        endReadAloudRun(run)
        showHint(READ_ALOUD_HINT_TEXT, 'status')
        return
      }
      let failed = false
      let played = false
      try {
        while (readAloudRun === run && run.at < run.queue.length) {
          notifyReadAloud()
          if (await playReadAloudTarget(run, remote, run.queue[run.at])) played = true
          if (readAloudRun !== run) return
          run.at += 1
          notifyReadAloud()
        }
        await readAloudDrained(run, 0)
      } catch (error) {
        if (readAloudRun !== run) return
        if (!(error && error.name === 'AbortError')) {
          failed = true
          console.warn('[voice-hotkey] 朗读失败：', error)
        }
      }
      if (readAloudRun !== run) return
      endReadAloudRun(run)
      if (failed) showHint('朗读失败，请稍后再试。', 'status')
      else if (!played) showHint('这条回复没有可朗读的文字。', 'status')
    }

    // 开始朗读。queue 为空时只读 target；第二条起是「连续播放」。
    function startReadAloud(target, queue) {
      if (readAloudService() === undefined) {
        showHint(READ_ALOUD_HINT_TEXT, 'status')
        return false
      }
      if (dictationRecording()) {
        showHint('正在录音，请先结束录音再朗读。', 'status')
        return false
      }
      const AudioCtor = typeof window !== 'undefined' && typeof window.AudioContext === 'function'
        ? window.AudioContext
        : undefined
      if (AudioCtor === undefined) {
        showHint('当前环境不支持音频播放。', 'status')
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
        // resume() 拒绝时只 reject、不抛同步错，必须挂在 Promise 上。
        void context.resume().catch(() => { /* 用户手势内通常已恢复 */ })
      }
      const run = { queue: list, at, abort: new AbortController(), player: createReadAloudPlayer(context), paused: false, hold: [] }
      readAloudRun = run
      notifyReadAloud()
      pumpReadAloud(run).catch((error) => console.warn('[voice-hotkey] 朗读循环异常：', error))
      return true
    }

    // 录音中不朗读：两路音频会同时占麦克风与扬声器。
    function dictationRecording() {
      const session = currentComposer()
      if (session === undefined || session === null || !session.root) return false
      const row = voiceRow(session.root)
      if (row === null) return false
      const phase = typeof row.getAttribute === 'function' ? row.getAttribute('data-voice-activity') : null
      return phase === 'recording' || phase === 'requesting'
    }

    // 快捷键朗读读「最近一条已定稿的回复」：目标由聊天页里的探针登记。
    let readAloudTarget
    function noteReadAloudTarget(target) {
      if (target === undefined || target === null) return
      if (typeof target.sessionId !== 'string' || target.sessionId === '') return
      if (typeof target.messageId !== 'string' || target.messageId === '') return
      readAloudTarget = { sessionId: target.sessionId, messageId: target.messageId }
    }

    // 渲染 null 的探针：只负责把「这一条可以朗读」记下来。
    function ReadAloudTargetProbe(props) {
      React.useEffect(() => {
        noteReadAloudTarget({
          sessionId: props && props.sessionId,
          messageId: props && props.messageId,
        })
      }, [props && props.sessionId, props && props.messageId])
      return null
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
    // 当前生效的朗读键位（同一个 configForms 的 pull() 维护，字段是
    // readAloudHotkey）。两个键位不许相同：保存时互相拦，运行时也各自只认自己。
    let readAloudBinding = null
    // 朗读键的「按压期」记录：按下时登记（含长按计时器），松开时按短按执行。
    // 短按 = 开始/暂停/继续（沿播放状态机走），长按 READ_ALOUD_HOLD_MS = 停止。
    const READ_ALOUD_HOLD_MS = 600
    let readAloudPress
    // 悬浮窗三个键位与开启方式（同一个 pull() 维护）。开启键位只在 hotkey 模式
    // 生效；上一条/下一条在 never 模式停用。开关面板与跳条的动作由 PlaylistDock
    // 注册进来（面板状态在组件里，模块层只留回调位）。
    let readAloudDockBinding = null
    let readAloudPrevBinding = null
    let readAloudNextBinding = null
    let readAloudDockMode = 'auto'
    let readAloudDockToggle = null
    let readAloudSkip = null
    // 「请先完成必要设置」被「稍后」关掉后，本次会话不再自动弹（重启会再提醒）。
    let setupDismissed = false
    // 朗读键位自身的冲突提示（官方目录 + 与本插件听写键位重复）。
    let readAloudConflictText = ''
    const readAloudConflictListeners = new Set()
    function setReadAloudConflict(next) {
      const text = typeof next === 'string' ? next : ''
      if (text === readAloudConflictText) return
      readAloudConflictText = text
      for (const listener of readAloudConflictListeners) {
        try { listener() } catch (error) { /* 静默忽略 */ }
      }
    }
    function useReadAloudConflict() {
      const [, bump] = React.useReducer((x) => x + 1, 0)
      React.useEffect(() => {
        readAloudConflictListeners.add(bump)
        return () => readAloudConflictListeners.delete(bump)
      }, [])
      return readAloudConflictText
    }

    // 已保存配置的值诊断（见 AUDIT_FIELDS）：随 configForms 的 pull() 重算，
    // 设置页的键位行、状态清单与输入区徽标读同一份，不再各处各算一遍。
    let auditIssues = {}
    let auditSummary = ''
    const auditListeners = new Set()
    function setAudit(next) {
      const issues = next && next.issues ? next.issues : {}
      const summary = next && typeof next.summary === 'string' ? next.summary : ''
      const issueKeys = Object.keys(issues)
      const sameIssues = issueKeys.length === Object.keys(auditIssues).length
        && issueKeys.every((key) => auditIssues[key] === issues[key])
      if (sameIssues && summary === auditSummary) return
      auditIssues = issues
      auditSummary = summary
      for (const listener of auditListeners) {
        try { listener() } catch (error) { /* 静默忽略 */ }
      }
    }
    function useAudit() {
      const [, bump] = React.useReducer((x) => x + 1, 0)
      React.useEffect(() => {
        auditListeners.add(bump)
        return () => auditListeners.delete(bump)
      }, [])
      return { issues: auditIssues, summary: auditSummary }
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

    // 官方目录不可用时的降级防线：没有 describeBinding 就没有官方的
    // modifier-required 兜底，裸键盘键会在输入框里吞掉正常字符。
    // 只在 checked === false 时要求修饰键；现代壳仍按官方规则放行裸键。
    function bareKeyNeedsModifier(binding, official) {
      if (!binding || !official || official.checked) return ''
      if (binding.mouse !== undefined || binding.code !== undefined) return ''
      if (binding.ctrl || binding.meta || binding.alt) return ''
      return '当前无法检查官方快捷键目录；为防抢输入，键盘键位需带 Ctrl、Alt 或 ⌘ 才能保存。'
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

    // ---- 官方「朗读」组件到底是没装、被关，还是装了却用不了 --------------------
    // 朗读组件缺席是正常状态（可选功能），不该报警；只有「装了、开着、服务却不在」
    // 才算异常。这份结论由监控层读取，徽标据此决定要不要报橙色。
    const READ_ALOUD_BUNDLE_LABEL = '@deepseek-ai/dsh-read-aloud-bundle'
    let readAloudBundleKind = 'unknown'
    const readAloudBundleListeners = new Set()
    function setReadAloudBundleKind(next) {
      if (readAloudBundleKind === next) return
      readAloudBundleKind = next
      for (const listener of readAloudBundleListeners) {
        try { listener() } catch (error) { /* 静默忽略 */ }
      }
    }
    function useReadAloudBundleKind() {
      const [, bump] = React.useReducer((x) => x + 1, 0)
      React.useEffect(() => {
        readAloudBundleListeners.add(bump)
        return () => readAloudBundleListeners.delete(bump)
      }, [])
      return readAloudBundleKind
    }
    async function readReadAloudBundleKind() {
      const manager = pluginManager()
      if (!manager || typeof manager.listBundles !== 'function') return 'unknown'
      let answered
      try {
        answered = unwrap(await manager.listBundles())
      } catch (error) {
        return 'unknown'
      }
      if (!answered.ok) return 'unknown'
      const bundles = Array.isArray(answered.value) ? answered.value : []
      const bundle = bundles.find((item) => item && item.name === READ_ALOUD_BUNDLE_LABEL)
      if (bundle === undefined) return 'missing'
      if (bundle.availability === 'missing') return 'missing'
      if (bundle.enabled === false) return 'off'
      return 'on'
    }
    function refreshReadAloudBundleKind() {
      readReadAloudBundleKind().then((kind) => setReadAloudBundleKind(kind)).catch(() => {})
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

    /** 由 `settings.section` 渲染成「设置 → 语音输入与朗读」一整页。 */
    function ConfigView() {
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
        // 行内说明与设置行左边缘对齐（设置行的左右内边距是 14px）。
        style: { margin: margin || '8px 0 0', padding: '0 14px', color: bad === true ? DANGER : undefined },
      }, text)
    }

    // 一行说明（不是错误、也不报警）：贴着设置行显示，读起来像注解。
    function noteBlock(text, key) {
      return React.createElement('p', {
        key,
        role: 'note',
        style: {
          margin: '2px 0 0', padding: '0 14px', fontSize: '12px', lineHeight: 1.6,
          color: 'var(--dsw-alias-label-tertiary, #9aa0a6)',
        },
      }, text)
    }

    // 设置页底部的图例：颜色与软开关的用法只在这里说一次，别塞进状态清单。
    function legendDot(colour) {
      return React.createElement('span', {
        'aria-hidden': 'true',
        style: {
          display: 'inline-block', width: '8px', height: '8px', borderRadius: '50%',
          background: colour, margin: '0 4px 0 0', verticalAlign: 'middle',
        },
      })
    }

    function legendNote() {
      const entry = (colour, label) => React.createElement('span', {
        key: label, style: { whiteSpace: 'nowrap' },
      }, legendDot(colour), label)
      return React.createElement('div', {
        role: 'note',
        style: {
          margin: '10px 0 0', padding: '0 14px', fontSize: '12px', lineHeight: 1.9,
          color: 'var(--dsw-alias-label-tertiary, #9aa0a6)',
        },
      },
        React.createElement('div', { key: 'colors' },
          '图标颜色：',
          entry(MONITOR_COLOURS.both, '双组件均正常启用'),
          ' · ',
          entry(MONITOR_COLOURS.onlyVoice, '单输入组件启用'),
          ' · ',
          entry(MONITOR_COLOURS.onlyReadAloud, '单朗读组件启用'),
          ' · ',
          entry(MONITOR_COLOURS.attention, '有需要处理的键位或组件'),
          ' · ',
          entry(MONITOR_COLOURS.broken, '双组件出现异常'),
          ' · ',
          entry(MONITOR_COLOURS.off, '双组件均未启用'),
        ),
        React.createElement('div', { key: 'switch' },
          '标题后的开关只停用对应功能，不卸载组件：关掉的一半不占键位、不弹提示，改回来立刻恢复。'),
      )
    }

    function textLink(label, onClick, disabled) {
      return React.createElement('button', {
        type: 'button', onClick, disabled: Boolean(disabled),
        style: {
          background: 'transparent', border: 'none', padding: 0, marginLeft: '6px',
          cursor: disabled ? 'default' : 'pointer',
          textDecoration: disabled ? 'none' : 'underline', textUnderlineOffset: '3px',
          fontSize: '11px', color: 'inherit', opacity: disabled ? 0.4 : undefined,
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

    // 段落标题，右侧可以挂一条与这一段操作相关的提示（冲突 / 已保存）。
    // 提示跟标题同一行、字号比正文小两号、单行省略（完整文案放在 title 里）：
    // 这样提示出现或消失时，下面的表格不会上下跳。
    // 标题后面的滑动开关：只切换功能是否响应，不卸载组件（配置里的 voiceEnabled /
    // readAloudEnabled），所以打开设置页本身不会因为开关而消失。
    function softSwitch(label, checked, onChange) {
      return React.createElement('button', {
        type: 'button',
        role: 'switch',
        'aria-checked': checked,
        'aria-label': label,
        onClick: (event) => {
          event.preventDefault()
          onChange(!checked)
        },
        style: {
          width: '36px', height: '20px', borderRadius: '10px', padding: 0, flexShrink: 0,
          border: 'none', cursor: 'pointer', position: 'relative',
          transition: 'background 0.15s',
          background: checked
            ? 'var(--dsw-alias-brand-primary, #5b9dff)'
            : 'var(--dsw-alias-bg-layer-3, rgba(127, 127, 127, 0.35))',
        },
      }, React.createElement('span', {
        'aria-hidden': 'true',
        style: {
          position: 'absolute', top: '2px', left: checked ? '18px' : '2px',
          width: '16px', height: '16px', borderRadius: '50%',
          background: '#fff', transition: 'left 0.15s',
        },
      }))
    }

    function sectionHeader(label, note, control) {
      const heading = React.createElement('h4', {
        style: { margin: 0, fontSize: '17px', fontWeight: 700, lineHeight: 1.4, flexShrink: 0 },
      }, label)
      if ((note === undefined || note === null || note === '') && control === undefined) {
        return React.createElement('div', { style: { margin: '20px 0 10px' } }, heading)
      }
      // 标题 [开关] ……… 提示：开关紧贴标题，提示留在最右边，两边都不挤正文。
      const children = [heading]
      if (control !== undefined) {
        children.push(React.createElement('span', {
          key: 'control', style: { display: 'inline-flex', flexShrink: 0 },
        }, control))
      }
      if (note !== undefined && note !== null && note !== '') {
        children.push(React.createElement('span', {
          key: 'note',
          title: note.text,
          role: note.bad ? 'alert' : 'status',
          style: {
            marginLeft: 'auto', minWidth: 0, fontSize: '11px', lineHeight: 1.5,
            whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis',
            fontWeight: 400, color: note.bad ? DANGER : 'var(--dsw-alias-label-secondary, #9aa0a6)',
          },
        }, note.text))
      }
      return React.createElement('div', {
        style: {
          margin: '20px 0 10px', display: 'flex', alignItems: 'center',
          columnGap: '12px', minWidth: 0,
        },
      }, children)
    }

    function controlRow(title, controls, titleStyle, key, dim) {
      return React.createElement('div', {
        key,
        // 与 keyRow 一样给一个稳定锚点，测试与排查都用它找行。
        'data-row': key,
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
          // 修饰键不能单独成键：用户想切大小写、按慢了，独立监听会把整段输入吞掉。
          if (MODIFIER_KEYS.has(event.key)) {
            setState('修饰键不能单独当快捷键，请再按一个字母、功能键、小键盘键或鼠标键', true)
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
        const needsModifier = bareKeyNeedsModifier(parsed.binding, official)
        if (needsModifier !== '') {
          setState(needsModifier, true)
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
        const needsModifier = bareKeyNeedsModifier(parsed.binding, official)
        if (needsModifier !== '') {
          setState(needsModifier, true)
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
      // 「清空默认」只清掉保存好的默认键位（default 字段），不动当前生效的键位。
      // 与「设为默认」成对：设错默认后一键抹掉，不用先恢复再改。
      const clearDefault = async () => {
        setState('保存中…')
        try {
          const ok = await mutate([{ op: 'set', path: [paths.default], value: '' }])
          setState(ok ? '已清空默认键位。' : '保存失败，请重试。', !ok)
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
        input, save, reset, setAsDefault, clear, clearDefault,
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
            '键位由修饰键 + 一个按键组成（只能有一个非修饰键）；修饰键不是必填，但裸按单个键可能和打字或界面操作抢输入。单独按修饰键（Shift、Ctrl、Alt、⌘）不算键位；Shift 不能单独做修饰键：Shift+任意键会被拒绝，配上一个 Ctrl、Alt 或 ⌘ 才可以。',
            '可用 F1–F24、字母、数字、符号键、方向键、Home/End、PgUp/PgDn、Ins/Del、Space、Tab、Enter。',
            '小键盘用 num1–num0、num+、num-、num*、num/、num.、numenter、numequal、numcomma；与主键区互不影响。',
            '鼠标写 mouse1–mouse5，依次是左键、中键、右键、下侧键、上侧键。两个侧键可单按；桌面版右键可单按；左/中键和网页版右键必须配修饰键。',
            '网页版的两个侧键可能被浏览器当作后退/前进，页面脚本无法可靠拦截；需要单按侧键时请用桌面版。',
            '保存前会读取官方快捷键目录：命令冲突、系统/浏览器保留、网页不支持或缺少修饰键都会拒绝保存；服务不可用时允许保存，但会提示没有检查。',
            '同一个组合只能配给一个功能：与听写、朗读或悬浮窗的其它键位撞键时，保存会说明它已经配给了谁。',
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
      // 朗读那一半的依赖结论与冲突提示：同样必须在提前返回之前订阅。
      const readAloudDep = useDependency('readAloud')
      // 两个功能各自的软开关：关掉只是不响应，不卸载组件，设置页本身不会消失。
      const soft = useSoftFeatures()
      const readAloudConflict = useReadAloudConflict()
      const conflict = useConflictText()
      const audit = useAudit()
      let snap
      try { snap = form ? form.getSnapshot() : undefined } catch (error) { snap = undefined }
      const [state, setStateRaw] = React.useState('')
      // 提示行的红字一律由调用点显式标记（第二参 true），不再按文案猜；
      // 成功/中性提示保持默认色。
      const [stateBad, setStateBad] = React.useState(false)
      // 两张卡共用一个提示位：记住这条提示是哪张卡产生的，好把它画在对应的
      // 段落标题下面，而不是页脚——页脚离操作点太远，保存完看不见。
      const [stateSection, setStateSection] = React.useState('voice')
      const setState = (next, bad) => {
        setStateRaw(next)
        setStateBad(bad === true)
      }
      const setVoiceState = (next, bad) => {
        setStateSection('voice')
        setState(next, bad)
      }
      const setReadAloudState = (next, bad) => {
        setStateSection('readaloud')
        setState(next, bad)
      }
      const mutate = async (ops) => {
        if (!form) return false
        let latest
        try { latest = form.getSnapshot() } catch (error) { latest = snap }
        return form.mutate(ops, latest && latest.revision)
      }
      const saveOptions = async (ops, section = 'voice') => {
        const setSaveState = section === 'readaloud' ? setReadAloudState : setVoiceState
        setSaveState('保存中…')
        try {
          const ok = await mutate(ops)
          setSaveState(ok ? '已保存，立即生效。' : '保存失败，请重试。', !ok)
        } catch (error) {
          setSaveState('保存失败，请重试。', true)
        }
      }
      const setAutoSendOptions = (key, value) => saveOptions([{ op: 'set', path: [key], value }])
      // 两个软开关与普通设置项同一条保存通路（volatile 配置立刻生效），但提示
      // 要落在各自的卡片标题下：朗读开关的“保存中/已保存”属于朗读设置。
      const setSoftOptions = (key, value, section = 'voice') => saveOptions([{ op: 'set', path: [key], value }], section)
      const [tip, setTip] = React.useState(null)
      const [helpSection, setHelpSection] = React.useState(null)
      const helpRef = React.useRef(null)
      // 所有 hook 必须在下面这个提前返回之前无条件执行：form 从有到无（热重载、
      // 配置命名空间切换）或从无到有都会让 hook 数量变化，真实 React 在 hook 数量
      // 前后不一致时直接抛错，配置页会白屏。自定义 hook 同样只在这里无条件调用。
      // 语音键位编辑器：字段指向 hotkey/defaultHotkey。
      // 插件内互斥：五个键位（听写 / 朗读 / 悬浮窗开启 / 上一条 / 下一条）在同一个
      // 浏览器半里各自注册监听，同一个组合会同时触发多个功能（派发顺序还会让靠后
      // 的永远收不到），所以保存时按其余四个「已保存」的键位拦一下；运行时不做仲裁。
      const hotkeyOccupants = AUDIT_FIELDS
        .filter((field) => field.group === 'hotkey')
        .map((field) => ({ label: field.label, field: field.key }))
      // 读保存那一刻的值，而不是渲染时的 snap：同一次打开的设置页里刚存过的
      // 字段也要算进去（snap 要等下一次订阅回调才会更新）。
      const savedBindingOf = (field) => {
        let latest
        try { latest = form ? form.getSnapshot() : snap } catch (error) { latest = snap }
        const text = resolveRaw(latest && latest.value ? latest.value[field] : undefined)
        if (text === '') return null
        const parsed = parseHotkey(text)
        return parsed === null || parsed === undefined ? null : parsed
      }
      const bindingConflicts = (ownLabel, candidate) => {
        // 清空永远放行：不绑定就不会撞键。
        if (candidate === null) return ''
        for (const occupant of hotkeyOccupants) {
          if (occupant.label === ownLabel) continue
          const other = savedBindingOf(occupant.field)
          if (other !== null && sameBinding(candidate, other)) {
            return '无法保存：这个组合已配给「' + occupant.label + '」，请换一个键。'
          }
        }
        return ''
      }
      const editor = useHotkeyEditor(snap, setVoiceState, mutate, {
        value: 'hotkey',
        default: 'defaultHotkey',
        fieldLabel: '快捷键录制框',
      }, (candidate) => bindingConflicts('语音输入', candidate))
      // 朗读键位编辑器：同一张表单的另外一个字段，写法与校验完全共用。
      const readAloudEditor = useHotkeyEditor(snap, setReadAloudState, mutate, {
        value: 'readAloudHotkey',
        default: 'defaultReadAloudHotkey',
        fieldLabel: '朗读键位录制框',
      }, (candidate) => bindingConflicts('朗读', candidate))
      // 悬浮窗三个键位（开启 / 上一条 / 下一条）：行为已接线（用户 2026-12-04
      // 收工前拍板）——开启键位只在「按键开启」方式下显示并生效，上一条/下一条
      // 在「不开启」时整行置灰。编辑器完全复用，各自有配套的 default 字段，
      // 「设为默认 / 清空默认」照常。三个键位也进同一张互斥表：开启方式之后随时
      // 可能切换，宁可在保存时提前拦住，也不留一个静默失效的键。
      const dockOpenEditor = useHotkeyEditor(snap, setReadAloudState, mutate, {
        value: 'readAloudDockHotkey',
        default: 'defaultReadAloudDockHotkey',
        fieldLabel: '悬浮窗开启键位录制框',
      }, (candidate) => bindingConflicts('悬浮窗开启', candidate))
      const dockPrevEditor = useHotkeyEditor(snap, setReadAloudState, mutate, {
        value: 'readAloudPrevHotkey',
        default: 'defaultReadAloudPrevHotkey',
        fieldLabel: '上一条键位录制框',
      }, (candidate) => bindingConflicts('上一条', candidate))
      const dockNextEditor = useHotkeyEditor(snap, setReadAloudState, mutate, {
        value: 'readAloudNextHotkey',
        default: 'defaultReadAloudNextHotkey',
        fieldLabel: '下一条键位录制框',
      }, (candidate) => bindingConflicts('下一条', candidate))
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
        label: '最短长按时长',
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
      // 播放列表面板透明度：拖动滑块只改本地读数，松手/失焦才写配置；ref 记住最后
      // 拖到的值（pointerup 触发时 state 可能还没落进本次渲染的闭包）。
      // 配置被别处改动（如另一处保存）时读数自动回填。hook 同样在提前返回之前。
      const savedPanelOpacity = clampPanelOpacity(snap && snap.value ? snap.value.readAloudPanelOpacity : undefined)
      const [panelOpacity, setPanelOpacity] = React.useState(savedPanelOpacity)
      const panelOpacityRef = React.useRef(savedPanelOpacity)
      React.useEffect(() => {
        panelOpacityRef.current = savedPanelOpacity
        setPanelOpacity(savedPanelOpacity)
      }, [savedPanelOpacity])
      // 弹窗的开关与焦点管理也必须在提前返回之前：它的 hook 数同样要恒定。
      const closeHelp = () => setHelpSection(null)
      useModalDialog(helpSection !== null, closeHelp, helpRef)
      // 自检的结论与文案也在提前返回之前算好：两条返回路径都要能说出原因。
      const checkState = useSelfCheck()
      const selfCheckText = selfCheckMessage(checkState)
      // 朗读卡的读数：读的是会话事件窗口，不是当前页面能不能朗读。
      const playlistReadout = usePlaylistReadout()
      const playlistNoteText = playlistReadoutText(playlistReadout)
      // 上游插件的安装/启用状态只在「确实缺失」时才去查（会走远程调用）。
      const [tick, setTick] = React.useState(0)
      const [enableBusy, setEnableBusy] = React.useState(false)
      const pluginState = useVoicePluginState(dep.settled && dep.ready === false, tick)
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
        input, save, reset, setAsDefault, clear, clearDefault,
      } = editor
      const helpDialog = helpSection === null ? null : helpDialogElement(helpRef, closeHelp)
      // 顶部「状态清单」：检测层只负责下结论，人话和按钮在这里。顺序就是用户
      // 实际要满足的顺序——先把上游装好，再给一个键位，然后才谈得上冲突。
      const enableVoice = async () => {
        setEnableBusy(true)
        await setBundleEnabled(true)
        setEnableBusy(false)
        setTick((value) => value + 1)
      }
      const copyDependency = async () => {
        try {
          await navigator.clipboard.writeText(DEPENDENCY_LABEL)
        } catch (error) { /* 复制不了就算了，文案里也写了包名 */ }
      }
      const voiceUnbound = editor.restriction === '' && editor.effective === null
      const toggleTip = (next) => setTip(next)
      const autoSendOn = Boolean(snap && snap.value && snap.value.autoSend === true)
      const autoSendBusy = snap && snap.value && snap.value.autoSendBusy === 'enter' ? 'enter' : 'queue'
      const silenceOn = Boolean(snap && snap.value && snap.value.silenceAutoStop === true)
      const trigger = snap && snap.value && snap.value.triggerMode === 'hold' ? 'hold' : 'toggle'
      // 朗读那一半：同一个表单里的 readAloudHotkey / defaultReadAloudHotkey。
      const {
        raw: readAloudRaw, text: readAloudText, setRecording: setReadAloudRecording,
        manual: readAloudManual, setManual: setReadAloudManual,
        effective: readAloudEffective, defaultLabel: readAloudDefaultLabel,
        restriction: readAloudRestriction, draftInvalid: readAloudDraftInvalid,
        input: readAloudInput, save: saveReadAloud, reset: resetReadAloud,
        setAsDefault: setReadAloudAsDefault, clear: clearReadAloud,
        clearDefault: clearReadAloudDefault,
        recording: readAloudRecording,
      } = readAloudEditor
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
        issue: audit.issues.hotkey,
        title: '键位设置',
        defaultLabel,
        setAsDefault,
        setAsDefaultDisabled: restriction !== '' || draftInvalid,
        reset,
        clearDefault,
        clear,
        effective,
        effectiveText: effective ? displayHotkey(effective) : (raw.trim() === '' ? '未绑定' : '(无效)'),
        manualLabel: manual ? '回到录制' : '手动设置',
        onToggleManual: () => {
          const next = !manual
          setManual(next)
          setRecording(false)
          setVoiceState(next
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
              { value: 'hold', label: '长按说话' },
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
            ? '长按触发键录音，松开结束并识别。'
            : '按一次开始录音，再按一次停止并识别。',
        },
        trigger === 'hold'
          ? {
            key: 'row-hold',
            title: '最短长按时长',
            titleStyle: TITLE_SUB,
            tip: { key: 'hold', label: '最短长按时长说明' },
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
          // 只在「按一次切换」模式下有意义：长按说话松开就结束，自动停没有启用场景。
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
            ? '当前为「长按说话」模式，静音自动停止不生效；改成「按一次切换」后可用。'
            : '检测到你开口说话后，连续安静达到所选秒数就自动停止并识别；一直不出声不会自动停。只对「按一次切换」模式下由触发键发起的录音生效；长按说话与用鼠标点麦克风开始的录音不受影响。',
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
      // 关掉的那一半整卡压暗：仍然可编辑（改了再打开就生效），但一眼看出它当前不响应。
      const dimmedCard = (off) => (off ? { ...CARD_STYLE, opacity: 0.55 } : CARD_STYLE)
      const recordingCard = React.createElement('div', { style: dimmedCard(!soft.voice) }, recordingRows)

      // 朗读卡：键位行与语音那行同形，说明与冲突提示跟着它走。
      const readAloudRows = []
      const addReadAloudRow = (element) => {
        if (readAloudRows.length > 0) {
          readAloudRows.push(React.createElement('div', {
            key: 'ra-sep' + readAloudRows.length,
            style: ROW_SEPARATOR_STYLE,
          }))
        }
        readAloudRows.push(element)
      }
      const readAloudIssue = readAloudRestriction !== '' ? readAloudRestriction : readAloudConflict
      // 状态清单：两列，左列是听写、右列是朗读，最后一行左边「快捷键检测」右边
      // 「加载自检」。同一行里两个结论并排，比原来六行竖排短一半，也不用横向滚动。
      const statusCells = []
      // muted：用户自己关掉的项（不是故障），用次要色显示，别跟着报红。
      const pushCell = (title, value, ok, action, muted) => {
        statusCells.push({ title, value, ok, action, muted: muted === true })
      }
      if (dep.settled && dep.ready === false) {
        const kind = pluginState.kind
        pushCell('语音输入组件',
          kind === 'missing' ? '未安装' : kind === 'off' ? '未启用' : '尚未就绪',
          false,
          kind === 'off'
            ? actionButton(enableBusy ? '正在启用…' : '启用', enableVoice, true, enableBusy)
            : (kind === 'missing' ? hintButton('复制包名', copyDependency, 'brand') : null))
      } else {
        pushCell('语音输入组件', dep.ready === true ? '已就绪' : '检测中…', dep.ready === true, null)
      }
      pushCell('语音朗读组件',
        !soft.readAloud ? '已关闭'
          : (readAloudDep.settled ? (readAloudDep.ready === true ? '已就绪' : '未启用') : '检测中…'),
        soft.readAloud && readAloudDep.ready === true,
        null,
        !soft.readAloud)
      pushCell('听写键位',
        !soft.voice ? '已关闭'
          : (voiceUnbound ? '未绑定' : (editor.effective ? displayHotkey(editor.effective) : '写法无效')),
        soft.voice && !voiceUnbound && Boolean(editor.effective),
        null,
        !soft.voice)
      pushCell('朗读键位',
        !soft.readAloud ? '已关闭'
          : (readAloudRaw.trim() === '' ? '未绑定' : (readAloudEffective ? displayHotkey(readAloudEffective) : '写法无效')),
        soft.readAloud && Boolean(readAloudEffective),
        null,
        !soft.readAloud)
      const hotkeyIssue = editor.restriction !== '' ? editor.restriction
        : (conflict !== '' ? conflict
          : (audit.summary !== '' ? audit.summary
            : (readAloudRestriction !== '' ? readAloudRestriction : readAloudConflict)))
      pushCell('快捷键检测', hotkeyIssue === '' ? '无冲突' : hotkeyIssue, hotkeyIssue === '', null)
      pushCell('加载自检', selfCheckText === '' ? '正常' : selfCheckText, selfCheckText === '', null)
      const statusNote = (text, key) => React.createElement('p', {
        key,
        role: 'note',
        style: {
          margin: '6px 0 0', fontSize: '12px', lineHeight: 1.6,
          color: 'var(--dsw-alias-label-tertiary, #8b8f94)',
        },
      }, text)
      const statusBlock = React.createElement('div', {
        style: { ...CARD_STYLE, padding: '10px 14px', marginBottom: '12px' },
      },
        React.createElement('div', {
          style: {
            display: 'grid', gridTemplateColumns: '1fr 1fr',
            columnGap: '20px', rowGap: 0,
          },
        }, statusCells.map((cell, index) => React.createElement('div', {
          key: 'status-' + index,
          style: {
            display: 'flex', alignItems: 'center', gap: '8px',
            minWidth: 0, padding: '4px 0', fontSize: '13px',
          },
        },
          React.createElement('span', {
            style: { ...TITLE_MAIN, width: '120px', flexShrink: 0, whiteSpace: 'nowrap' },
          }, cell.title),
          React.createElement('span', {
            title: cell.value,
            style: {
          color: cell.muted
            ? 'var(--dsw-alias-label-secondary, #9aa0a6)'
            : (cell.ok ? 'var(--dsw-alias-state-success-primary, #30a46c)' : DANGER),
              flex: 1, minWidth: 0, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis',
            },
          }, cell.value),
          cell.action || null))),
        voiceUnbound
          ? statusNote(IS_WEB
            ? '网页版默认不绑定：浏览器占用了大量组合键，预置组合容易冲突。录制或手动设置键位并保存后即会生效。'
            : '录制或手动设置键位并保存后即会生效。', 'status-unbound-note')
          : null,
        // 识别方式说明讲的是识别走哪儿、算不算钱，与键位无关，但属于这一页的整体交代。
        statusNote(RECOGNITION_NOTICE, 'status-recognition'))
      // 录制提示放在卡片最上面、键位行之上，和语音卡里的那条同一个位置；
      // 下面的第一行因此会带一条分隔线，两张卡的节奏一致。
      if (typeof readAloudRecording === 'boolean') {
        readAloudRows.push(noteBlock(readAloudRecording
          ? '正在录制：按一下要用的组合即记下；按 Esc 取消本次录制。'
          : '点击键位框即可录制，支持鼠标侧键；也可以点「手动设置」直接书写。', 'ra-recording'))
      }
      addReadAloudRow(keyRow({
        row: 'readaloud-keys',
        issue: audit.issues.readAloudHotkey,
        title: '朗读键位',
        defaultLabel: readAloudDefaultLabel,
        setAsDefault: setReadAloudAsDefault,
        setAsDefaultDisabled: readAloudRestriction !== '' || readAloudDraftInvalid,
        reset: resetReadAloud,
        clearDefault: clearReadAloudDefault,
        clear: clearReadAloud,
        effective: readAloudEffective,
        effectiveText: readAloudEffective
          ? displayHotkey(readAloudEffective)
          : (readAloudRaw.trim() === '' ? '未绑定' : '(无效)'),
        manualLabel: readAloudManual ? '回到录制' : '手动设置',
        onToggleManual: () => {
          const next = !readAloudManual
          setReadAloudManual(next)
          setReadAloudRecording(false)
          setReadAloudState(next
            ? '已切换为手动设置：直接输入键位写法，点「保存」生效。'
            : '已切回录制：点击输入框后按下所需组合。')
        },
        input: readAloudInput,
        saveButton: keySaveButton(saveReadAloud, readAloudRestriction !== ''
          || readAloudText.trim() === '' || readAloudDraftInvalid),
        help: keyHelpButton(() => setHelpSection('keys'), readAloudRestriction !== ''),
      }))
      // 热键改成播放控制主键后（用户 2026-12-04 确认），把分工写在键位行旁边，
      // 不用去翻帮助弹窗才知道长按能停。
      addReadAloudRow(noteBlock('短按播放或暂停，长按约 0.6 秒停止。', 'ra-hotkey-note'))
      // 悬浮窗条目（用户 2026-12-04 拍板并接线）：全部插在「播放列表透明度」之上。
      const dockOpenMode = snap && snap.value && snap.value.readAloudDockOpenMode === 'hotkey' ? 'hotkey'
        : snap && snap.value && snap.value.readAloudDockOpenMode === 'never' ? 'never' : 'auto'
      // 「按键显示」但没绑开启键位时，球会按「始终显示」出现（运行时回退，配置值不动）。
      const dockOpenKeyRaw = resolveRaw(snap && snap.value ? snap.value.readAloudDockHotkey : undefined)
      const dockOpenKeyParsed = dockOpenKeyRaw === '' ? null : parseHotkey(dockOpenKeyRaw)
      const dockOpenKeyBound = dockOpenKeyParsed !== null && dockOpenKeyParsed !== undefined
      // 三个悬浮窗键位行同形：与朗读键位行同一套录制框和保存逻辑，「设为默认 /
      // 清空默认」走各自的 default 字段；disabled（「不开启」）时行内控件收起。
      const dockKeyRow = (editor, options) => keyRow({
        row: options.row,
        issue: options.issue,
        title: options.title,
        disabled: options.disabled === true,
        defaultLabel: editor.defaultLabel,
        setAsDefault: editor.setAsDefault,
        setAsDefaultDisabled: editor.restriction !== '' || editor.draftInvalid,
        reset: editor.reset,
        clearDefault: editor.clearDefault,
        clear: editor.clear,
        effective: editor.effective,
        effectiveText: editor.effective
          ? displayHotkey(editor.effective)
          : (editor.raw.trim() === '' ? '未绑定' : '(无效)'),
        manualLabel: editor.manual ? '回到录制' : '手动设置',
        onToggleManual: () => {
          const next = !editor.manual
          editor.setManual(next)
          editor.setRecording(false)
          setReadAloudState(next
            ? '已切换为手动设置：直接输入键位写法，点「保存」生效。'
            : '已切回录制：点击输入框后按下所需组合。')
        },
        input: editor.input,
        saveButton: keySaveButton(editor.save, editor.restriction !== ''
          || editor.text.trim() === '' || editor.draftInvalid),
        help: keyHelpButton(() => setHelpSection('keys'), editor.restriction !== ''),
      })
      addReadAloudRow(controlRow('悬浮窗开启方式', [
        settingSelect({
          key: 'dock-mode-select',
          value: dockOpenMode,
          label: '悬浮窗开启方式',
          options: [
            { value: 'auto', label: '始终显示' },
            { value: 'hotkey', label: '按键显示' },
            { value: 'never', label: '不显示' },
          ],
          onChange: (event) => {
            const value = event.target.value
            const next = value === 'hotkey' || value === 'never' ? value : 'auto'
            void (async () => {
              setReadAloudState('保存中…')
              try {
                const ok = await mutate([{ op: 'set', path: ['readAloudDockOpenMode'], value: next }])
                setReadAloudState(ok ? '已保存，立即生效。' : '保存失败，请重试。', !ok)
              } catch (error) {
                setReadAloudState('保存失败，请重试。', true)
              }
            })()
          },
        }),
        unitSlot(''),
        helpSlot(null),
      ], TITLE_MAIN, 'row-dock-mode', false))
      addReadAloudRow(noteBlock(
        '始终显示＝悬浮球常驻；按键显示＝隐藏悬浮球，用「悬浮窗开启键位」开/关面板；'
          + '不显示＝隐藏悬浮窗并停用上一条/下一条键位。'
          + (dockOpenMode === 'hotkey' && !dockOpenKeyBound
            ? ' 当前还没有绑定开启键位，悬浮球暂时按「始终显示」出现；绑好键位后，球会隐藏、由键位开关面板。'
            : ''),
        'ra-dock-note'))
      // 开启键位只在「按键开启」时显示（用户 2026-12-04：不显示就不生效）；
      // 上一条/下一条恒显示，「不开启」时整行置灰不可设置。
      if (dockOpenMode === 'hotkey') {
        addReadAloudRow(dockKeyRow(dockOpenEditor, {
          row: 'readaloud-dock-keys',
          title: '悬浮窗开启键位',
          issue: audit.issues.readAloudDockHotkey,
        }))
      }
      addReadAloudRow(dockKeyRow(dockPrevEditor, {
        row: 'readaloud-prev-keys',
        title: '上一条键位',
        disabled: dockOpenMode === 'never',
        issue: audit.issues.readAloudPrevHotkey,
      }))
      addReadAloudRow(dockKeyRow(dockNextEditor, {
        row: 'readaloud-next-keys',
        title: '下一条键位',
        disabled: dockOpenMode === 'never',
        issue: audit.issues.readAloudNextHotkey,
      }))
      // 面板透明度行：滑块 0–100，右侧实时读百分比；拖动不刷配置，
      // 松手（pointerup）、失焦或键盘调整后才保存一次。
      const commitPanelOpacity = () => {
        const next = clampPanelOpacity(panelOpacityRef.current)
        if (next === savedPanelOpacity) return
        void (async () => {
          setReadAloudState('保存中…')
          try {
            const ok = await mutate([{ op: 'set', path: ['readAloudPanelOpacity'], value: next }])
            setReadAloudState(ok ? '已保存，立即生效。' : '保存失败，请重试。', !ok)
          } catch (error) {
            setReadAloudState('保存失败，请重试。', true)
          }
        })()
      }
      addReadAloudRow(controlRow('播放列表透明度', [
        React.createElement('span', {
          key: 'panel-opacity-control',
          style: { display: 'inline-flex', alignItems: 'center', gap: '8px' },
        },
          React.createElement('input', {
            type: 'range', min: 0, max: 100, step: 1,
            value: String(panelOpacity),
            'aria-label': '播放列表透明度',
            onChange: (event) => {
              const next = clampPanelOpacity(event.target.value)
              panelOpacityRef.current = next
              setPanelOpacity(next)
            },
            onPointerUp: commitPanelOpacity,
            onBlur: commitPanelOpacity,
            onKeyUp: commitPanelOpacity,
            style: { width: '140px', height: '30px', margin: 0, accentColor: 'var(--dsw-alias-brand-primary, #4c8bf5)' },
          }),
          React.createElement('span', {
            style: { minWidth: '40px', textAlign: 'right', fontSize: '13px', fontVariantNumeric: 'tabular-nums' },
          }, String(panelOpacity) + '%'),
        ),
        unitSlot(''),
        helpSlot(null),
      ], TITLE_MAIN, 'row-panel-opacity', false))
      if (readAloudDep.settled && readAloudDep.ready === false) {
        addReadAloudRow(statusLine(READ_ALOUD_HINT_TEXT, true, '10px 0 0'))
      }
      if (playlistNoteText !== '') {
        addReadAloudRow(noteBlock(playlistNoteText, 'playlist-readout'))
      }
      const readAloudCard = React.createElement('div', { style: dimmedCard(!soft.readAloud) }, readAloudRows)

      // 冲突红字与「已保存」提示挂在各自的段落标题右侧：它们是这一段的操作结果，
      // 放页脚时保存完往上看不到；与标题同行则出现或消失都不会让表格上下跳。
      const voiceIssue = restriction !== '' ? restriction : conflict
      const voiceNote = voiceIssue !== ''
        ? { text: '⚠ ' + voiceIssue, bad: true }
        : (stateSection === 'voice' && state !== '' ? { text: state, bad: stateBad } : null)
      const readAloudNote = readAloudIssue !== ''
        ? { text: '⚠ ' + readAloudIssue, bad: true }
        : (stateSection === 'readaloud' && state !== '' ? { text: state, bad: stateBad } : null)
      return React.createElement('div', null,
        statusBlock,
        sectionHeader('语音输入设置', voiceNote, softSwitch(
          '启用语音输入快捷键',
          soft.voice,
          (next) => { void setSoftOptions('voiceEnabled', next) },
        )),
        recordingCard,
        sectionHeader('语音朗读设置', readAloudNote, softSwitch(
          '启用语音朗读快捷键',
          soft.readAloud,
          (next) => { void setSoftOptions('readAloudEnabled', next, 'readaloud') },
        )),
        readAloudCard,
        legendNote(),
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

    // 键位设置行：第一行「标题 …… 手动设置 | 输入框 | 保存 | ?」，下面一条
    // 居中脚注（2026-12-04 用户两度确认）：「默认键位 / 设为默认 / 恢复默认 /
    // 清空默认 / 当前生效 / 清空」整条待在同一行，字号统一比正文小 2 号（11px）。
    // 「清空默认」只抹掉保存好的默认键位，不动当前生效值；没接 default 字段的
    // 行（clearDefault 未传）不显示它。disabled（朗读卡「不开启」模式）时整行
    // 变灰：控件区换成一句说明，脚注只留读数，四个链接全部收起。
    function keyRow(options) {
      const disabled = options.disabled === true
      return React.createElement('div', {
        // 给测试与排查一个稳定的锚点。
        'data-row': options.row,
        style: {
          display: 'flex', flexDirection: 'column', rowGap: '6px', padding: '10px 14px',
          opacity: disabled ? 0.55 : undefined,
        },
      },
        React.createElement('div', {
          style: {
            display: 'flex', alignItems: 'center', flexWrap: 'nowrap', columnGap: '12px',
          },
        },
          // 标题不参与收缩：「键位设置」被挤成两行会让整行高度跳动。
          React.createElement('span', {
            style: { ...TITLE_MAIN, flexShrink: 0, whiteSpace: 'nowrap' },
          }, options.title),
          React.createElement('div', {
            style: {
              display: 'flex', alignItems: 'center', flexWrap: 'nowrap', columnGap: '10px',
              whiteSpace: 'nowrap', minWidth: 0, flex: '0 0 auto', marginLeft: 'auto',
            },
          },
            disabled
              ? React.createElement('span', { style: { fontSize: '11px', opacity: 0.8 } }, '「不显示」模式下不可设置')
              : null,
            disabled ? null : hintButton(options.manualLabel, options.onToggleManual, 'brand'),
            disabled ? null : options.input,
            disabled ? null : options.saveButton,
            options.help === undefined || options.help === null || disabled
              ? null
              : helpSlot(options.help))),
        React.createElement('div', {
          style: {
            // 用户 2026-12-04 两度确认：整条脚注必须完整待在一行里，不许任何
            // 一段掉到下一行——不许换行，宁可贵一点也要一行排完。
            display: 'flex', flexWrap: 'nowrap', alignItems: 'center', whiteSpace: 'nowrap',
            columnGap: '6px', justifyContent: 'center',
            fontSize: '11px', opacity: 0.85,
          },
        },
          '默认键位：',
          // 固定宽度：值在「未设置 / 鼠标下侧键 / Ctrl+F8」之间变化时这行不左右跳。
          React.createElement('code', { style: { display: 'inline-block', minWidth: '84px' } },
            options.defaultLabel === '' ? '未设置' : options.defaultLabel),
          options.setAsDefault === undefined || disabled
            ? null
            : textLink('设为默认', options.setAsDefault, options.setAsDefaultDisabled === true),
          disabled ? null : textLink('恢复默认', options.reset),
          options.clearDefault === undefined || disabled
            ? null
            : textLink('清空默认', options.clearDefault),
          '当前生效：',
          React.createElement('code', {
            style: {
              display: 'inline-block', minWidth: '84px',
              color: options.effective ? 'var(--dsw-alias-label-success, #3fb950)' : undefined,
            },
          }, options.effectiveText),
          disabled ? null : textLink('清空', options.clear)),
        options.issue === undefined || options.issue === ''
          ? null
          : React.createElement('div', {
            role: 'alert',
            style: {
              fontSize: '11px', lineHeight: 1.6, color: DANGER,
              whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis',
            },
          }, '⚠ ' + options.issue))
    }

    // 交给朗读组件复用的排版助手：卡片、标题、键位行、保存钮与提示行。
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
    /** 「请先完成必要设置」：整插件唯一的弹窗，只在依赖就绪且键位为空时出现。 */
    function SetupDialog(props) {
      const dialogRef = React.useRef(null)
      const close = () => {
        if (typeof props.onClose === 'function') props.onClose()
      }
      const goSettings = () => {
        close()
        openAppSettings()
      }
      useModalDialog(true, close, dialogRef)
      return React.createElement('div', {
        role: 'dialog',
        'aria-modal': 'true',
        'aria-labelledby': 'voice-hotkey-setup-title',
        'data-voice-hotkey-ui': 'true',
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
            border: '1px solid var(--dsw-alias-border-l2, rgba(127, 127, 127, 0.35))',
            boxShadow: '0 12px 40px rgba(0, 0, 0, 0.35)',
          },
        },
          React.createElement('h3', {
            id: 'voice-hotkey-setup-title',
            style: { margin: '0 0 10px', fontSize: '15px' },
          }, SETUP_TITLE),
          React.createElement('p', { style: { margin: '0 0 18px' } },
            SETUP_LEAD,
            // 链接和「是」等价：点哪都是去设置。不再靠合成键位，直接派发设置命令
            // （见 openAppSettings）。
            React.createElement('button', {
              type: 'button',
              onClick: goSettings,
              style: {
                padding: 0, border: 'none', background: 'none', cursor: 'pointer',
                font: 'inherit', color: 'var(--dsw-alias-brand-primary, #6ea8ff)',
                textDecoration: 'underline', textUnderlineOffset: '2px',
              },
            }, SETUP_LINK),
            SETUP_TAIL),
          React.createElement('div', { style: { display: 'flex', gap: '8px', justifyContent: 'flex-end' } },
            actionButton('稍后', close),
            actionButton('是', goSettings, true)),
        ),
      )
    }

    /**
     * 插件详情页上的启用引导：只在「依赖就绪、但键位还空着」时弹一次。
     *
     * 只挂在 `plugins.bundle.activation`（详情页），设置页里不弹——用户已经
     * 站在设置页了，再拿弹窗盖住它只会挡住刚要看的东西。
     */
    function ActivationSetup() {
      const form = useSharedForm()
      const dep = useDependency('voice')
      const [, bump] = React.useReducer((value) => value + 1, 0)
      let snap
      try { snap = form ? form.getSnapshot() : undefined } catch (error) { snap = undefined }
      const raw = snap && snap.value ? resolveRaw(snap.value.hotkey) : ''
      const unbound = raw.trim() === '' && parseHotkey(raw) === null
      if (!unbound || !dep.settled || dep.ready !== true || setupDismissed) return null
      return React.createElement(SetupDialog, {
        onClose: () => {
          setupDismissed = true
          bump()
        },
      })
    }

    /** 在已打开的设置窗里找本插件的分节导航项（找不到就是设置还没开）。 */
    function findSettingsSection() {
      try {
        const nodes = document.querySelectorAll('body *')
        for (const node of nodes) {
          // 有需要处理的项时导航项末尾会跟一个 ⚠，所以按前缀比，不按全等。
          if (node.children.length === 0 && node.textContent.trim().startsWith(SETTINGS_SECTION_LABEL)) {
            const clickable = node.closest('button, [role="button"], [role="tab"], a')
            if (clickable) return clickable
          }
        }
      } catch (error) { /* 文档不可读时按“没打开”处理 */ }
      return undefined
    }

    /**
     * 借设置壳自己的 store 打开面板并选中本分节。
     *
     * 快捷键服务只公开注册与描述，不公开派发（`dispatch` 在内部 registry 上），
     * 键盘投递在桌面壳又可能被原生层截胡，所以这条是唯一不依赖键盘的入口：
     * `sidebar.settings` 的注册项带着设置壳的 store，`create()` 返回的单例上有
     * `openSection(id)`。
     */
    function openSettingsStore() {
      const service = slotsService
      if (!service || typeof service.entries !== 'function') return false
      let entries
      try { entries = service.entries('sidebar.settings') || [] } catch (error) { return false }
      for (const entry of entries) {
        const store = entry && entry.store
        if (!store || typeof store.create !== 'function') continue
        let instance
        try { instance = store.create() } catch (error) { continue }
        const actions = instance && instance.actions
        if (!actions) continue
        try {
          if (typeof actions.openSection === 'function') {
            actions.openSection(SETTINGS_SECTION_ID)
            return true
          }
          if (typeof actions.open === 'function') {
            actions.open()
            return true
          }
        } catch (error) { /* 换下一个条目继续试 */ }
      }
      return false
    }

    /** 兜底：在界面上按可访问名找「设置」入口（找不到就放弃）。 */
    function findSettingsTrigger() {
      try {
        const nodes = document.querySelectorAll('button, [role="button"], a, [aria-label], [title]')
        for (const node of nodes) {
          const label = (node.getAttribute('aria-label') || node.getAttribute('title') || '').trim()
          if (label !== '设置' && label !== 'Settings') continue
          const clickable = node.closest('button, [role="button"], a') || node
          if (clickable && typeof clickable.click === 'function') return clickable
        }
      } catch (error) { /* 文档不可读时按“找不到”处理 */ }
      return undefined
    }

    /**
     * 打开「设置」并落到本插件的设置分节。
     *
     * 顺序：分节已在 → 直接点；否则用设置壳的 store 打开并选中本分节；再不行
     * 点界面上的设置入口，等面板出现后在导航里点本分节。都没有就静默放弃，
     * 用户仍可自己点左侧「设置」。
     */
    function openAppSettings() {
      const section = findSettingsSection()
      if (section) { try { section.click() } catch (error) { /* 点不动就放弃 */ } return }

      if (openSettingsStore()) return

      const trigger = findSettingsTrigger()
      if (trigger) { try { trigger.click() } catch (error) { /* 点不动就继续等分节 */ } }

      // 等设置窗出现，再点本插件的分节。
      const deadline = Date.now() + 1500
      const look = () => {
        const found = findSettingsSection()
        if (found) {
          try { found.click() } catch (error) { /* 点不动就放弃 */ }
          return
        }
        if (Date.now() < deadline) setTimeout(look, 120)
      }
      setTimeout(look, 120)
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
      position: 'fixed', width: '320px',
      maxHeight: '60vh', overflow: 'hidden',
      zIndex: 2147482000, display: 'flex', flexDirection: 'column', gap: '4px',
      padding: '10px 12px', borderRadius: '10px', boxSizing: 'border-box',
      background: 'transparent',
      border: '1px solid var(--dsw-alias-border-l1, rgba(255,255,255,0.14))',
      boxShadow: '0 12px 32px rgba(0,0,0,0.45)',
      color: 'var(--dsw-alias-label-primary, #e6e6e6)', fontSize: '12px',
    }
    // 底色单独一层：透明度设置（readAloudPanelOpacity）只调这层，文字、描边和
    // 阴影不受影响——就算拉到 0，面板也不会完全看不见（用户反馈：调的是
    // 「点开悬浮窗以后的播放列表的透明底」）。
    const PANEL_BACKDROP_STYLE = {
      position: 'absolute', inset: 0, borderRadius: 'inherit',
      background: 'var(--dsw-alias-bg-layer-1, #1f2124)',
      pointerEvents: 'none',
    }
    // 只有中间的列表区滚动；标题条与操作条钉在面板两端，不参与滚动。
    const PANEL_LIST_STYLE = {
      flex: 1, minHeight: 0, overflowY: 'auto', overscrollBehavior: 'contain',
      display: 'flex', flexDirection: 'column', gap: '4px',
    }
    const PANEL_ROW_STYLE = {
      display: 'flex', alignItems: 'baseline', gap: '8px', width: '100%',
      padding: '6px 8px', borderRadius: '6px', border: 'none',
      background: 'transparent', color: 'inherit', fontSize: '12px',
      textAlign: 'left', cursor: 'pointer', lineHeight: 1.5,
    }
    const PANEL_EDGE_STYLE = '1px solid rgba(255,255,255,0.10)'
    // 搜索行用的中性底色：给输入框和计数徽章垫一层浅底，面板半透明时文字
    // 仍看得清；灰阶叠加在明暗两套主题下都不抢眼。
    const SEARCH_FIELD_BACKGROUND = 'rgba(127,127,127,0.16)'
    const SEARCH_HINT_TEXT = '内容 / 序号 / 消息 id / 时间'

    // 传输键与搜索按钮共用的小按钮样式。
    const PANEL_TOOL_STYLE = {
      border: '1px solid rgba(255,255,255,0.14)', borderRadius: '6px',
      background: 'transparent', color: 'inherit', cursor: 'pointer',
      fontSize: '12px', padding: '3px 10px', lineHeight: 1.5,
    }
    // 标题条两个图标按钮（放大镜 / ×）共用同一尺寸：22×22 的盒子、内容居中。
    // 图2 反馈过两者高度不一致——放大镜带 padding、× 靠字号撑高，现在统一成盒子。
    const HEAD_TOOL_STYLE = {
      border: 'none', background: 'transparent', color: 'inherit', cursor: 'pointer',
      padding: '0', lineHeight: 1, width: '22px', height: '22px',
      display: 'inline-flex', alignItems: 'center', justifyContent: 'center',
    }
    const SEARCH_ICON = React.createElement('svg', {
      width: 14, height: 14, viewBox: '0 0 16 16', fill: 'none',
      stroke: 'currentColor', strokeWidth: 1.4, strokeLinecap: 'round',
      'aria-hidden': 'true',
    },
      React.createElement('circle', { cx: 7, cy: 7, r: 4.2 }),
      React.createElement('path', { d: 'M10.2 10.2l3 3' }),
    )
    function panelTool(key, label, ariaLabel, onClick, disabled) {
      const off = disabled === true
      return React.createElement('button', {
        key,
        type: 'button',
        onClick: off ? undefined : onClick,
        disabled: off,
        'aria-label': ariaLabel,
        style: { ...PANEL_TOOL_STYLE, opacity: off ? 0.45 : 1, cursor: off ? 'default' : 'pointer' },
      }, label)
    }

    function playlistPanelElement(context) {
      const list = context.list
      const body = []
      if (list === undefined) {
        body.push(React.createElement('p', { key: 'loading', style: { margin: 0, opacity: 0.8 } }, '正在读取会话…'))
      } else if (!list.supported) {
        body.push(React.createElement('p', { key: 'none', style: { margin: 0, opacity: 0.8 } }, '读不到这个会话的回复。'))
      } else if (context.visibleEntries.length === 0) {
        const note = context.searchDraft.trim() !== ''
          ? '没有匹配「' + context.searchDraft.trim() + '」的回复。'
          : '这个会话还没有可朗读的回复。'
        body.push(React.createElement('p', { key: 'empty', style: { margin: 0, opacity: 0.8 } }, note))
      } else {
        for (const entry of context.visibleEntries) {
          body.push(React.createElement('button', {
            key: entry.messageId,
            type: 'button',
            title: entry.messageId + (entry.time !== '' ? ' · ' + entry.time : ''),
            onClick: () => context.onPlay(entry),
            style: PANEL_ROW_STYLE,
          },
            React.createElement('span', { style: { opacity: 0.6, minWidth: '16px' } }, String(entry.seq === undefined ? '' : (list.entries.indexOf(entry) + 1)) + '.'),
            React.createElement('span', null, entry.preview),
          ))
        }
      }
      // 搜索行（放大镜展开后才出现）：按全文、序号、消息 id、时间过滤，
      // 右侧给出「匹配 N / 共 M」读数；Esc 由 onSearchKeyDown 清空。
      // 提示文字不走原生 placeholder——它比正文暗一截，面板调透明后更糊；
      // 改成自绘提示层（空输入时浮在框上，跟随主题前景色，亮一档）。
      const searchRow = context.searchOpen === true
        ? React.createElement('div', {
          key: 'search',
          style: { display: 'flex', alignItems: 'center', gap: '6px', flexShrink: 0 },
        },
          React.createElement('div', {
            key: 'field',
            style: {
              position: 'relative', flex: 1, minWidth: 0, display: 'flex',
            },
          },
            React.createElement('input', {
              type: 'search',
              'aria-label': '搜索可朗读的回复',
              value: context.searchDraft,
              onChange: (event) => context.onSearchInput(event.target.value),
              onKeyDown: context.onSearchKeyDown,
              style: {
                flex: 1, minWidth: 0, fontSize: '13px', padding: '4px 10px',
                borderRadius: '6px', border: PANEL_EDGE_STYLE,
                background: SEARCH_FIELD_BACKGROUND, color: 'inherit',
              },
            }),
            context.searchDraft === ''
              ? React.createElement('span', {
                'aria-hidden': 'true',
                style: {
                  position: 'absolute', left: '10px', top: 0, bottom: 0,
                  display: 'flex', alignItems: 'center', pointerEvents: 'none',
                  fontSize: '13px', color: 'inherit', opacity: 0.6, whiteSpace: 'nowrap',
                },
              }, SEARCH_HINT_TEXT)
              : null,
          ),
          context.searchDraft.trim() !== '' && list !== undefined && list.supported
            ? React.createElement('span', {
              style: {
                fontSize: '11px', lineHeight: 1.6, whiteSpace: 'nowrap',
                padding: '2px 8px', borderRadius: '999px',
                border: PANEL_EDGE_STYLE, background: SEARCH_FIELD_BACKGROUND,
              },
            },
              '匹配 ' + context.visibleEntries.length + ' / 共 ' + context.totalCount)
            : null,
        )
        : null
      // 传输行：上一条 / 播放·暂停 / 停止 / 下一条。空闲时「播放」从第一条可见
      // 回复开始；暂停挂着也允许直接停止。
      const paused = context.active.paused === true
      const idle = context.active.messageId === ''
      const transport = [
        panelTool('prev', '上一条', '上一条回复', context.onPrev, context.onPrevDisabled === true),
        panelTool('playpause', paused ? '继续' : (idle ? '播放' : '暂停'),
          paused ? '继续朗读' : (idle ? '播放第一条回复' : '暂停朗读'),
          context.onTogglePause, false),
        panelTool('stop', '停止', '停止朗读', context.onStop, idle),
        panelTool('next', '下一条', '下一条回复', context.onNext, context.onNextDisabled === true),
      ]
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
      // 标题条钉在顶部、操作条钉在底部，长列表从中间滚过去（图1/图2 反馈）。
      // 底色独立成层，透明度只作用在 backdrop 上（内容包一层 relative 抬到它上面）。
      const content = [
        React.createElement('div', {
          key: 'head',
          style: {
            display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '8px',
            flexShrink: 0, paddingBottom: '6px', borderBottom: PANEL_EDGE_STYLE,
          },
        },
          React.createElement('strong', null, '可朗读的回复'),
          React.createElement('span', { style: { display: 'inline-flex', alignItems: 'center', gap: '6px' } },
            // 两个头部按钮共用 HEAD_TOOL_STYLE：同一只 22×22 的盒子，高度不再漂。
            React.createElement('button', {
              type: 'button',
              onClick: context.onSearchToggle,
              'aria-label': '搜索可朗读的回复',
              style: HEAD_TOOL_STYLE,
            }, SEARCH_ICON),
            React.createElement('button', {
              type: 'button',
              onClick: context.onClose,
              'aria-label': '关闭可朗读的回复',
              style: { ...HEAD_TOOL_STYLE, fontSize: '14px' },
            }, '×'),
          ),
        ),
        searchRow,
        React.createElement('div', { key: 'list', style: PANEL_LIST_STYLE }, body),
        React.createElement('div', {
          key: 'foot',
          style: {
            display: 'flex', flexDirection: 'column', gap: '6px',
            flexShrink: 0, paddingTop: '6px', marginTop: '2px', borderTop: PANEL_EDGE_STYLE,
          },
        },
          React.createElement('div', { key: 'transport', style: { display: 'flex', alignItems: 'center', gap: '6px' } }, transport),
          React.createElement('div', { key: 'actions', style: { display: 'flex', alignItems: 'center', gap: '12px' } }, foot),
        ),
        context.continuous === true
          ? React.createElement('p', {
            key: 'billing',
            style: { margin: 0, fontSize: '11px', lineHeight: 1.6, opacity: 0.75, flexShrink: 0 },
          }, '连续播放会逐条合成，按条计费。')
          : null,
      ]
      return React.createElement('div', {
        [UI_ATTR]: 'true',
        role: 'dialog',
        'aria-label': '可朗读的回复',
        // 挂在面板根上：悬浮窗的「点外面自动收起」用它在 document 级判断落点
        // 是否在面板内（面板根是绝对定位层，contains 覆盖底色层与内容层）。
        ref: context.panelRef,
        style: {
          ...PANEL_STYLE,
          width: (context.panelWidth || 320) + 'px',
          ...(context.panelRect
            ? { left: context.panelRect.left + 'px', top: context.panelRect.top + 'px' }
            : { right: '16px', bottom: '88px' }),
        },
      },
        React.createElement('div', {
          key: 'backdrop',
          'aria-hidden': 'true',
          style: { ...PANEL_BACKDROP_STYLE, opacity: clampPanelOpacity(context.panelOpacity) / 100 },
        }),
        React.createElement('div', {
          key: 'content',
          style: {
            position: 'relative', flex: 1, minHeight: 0,
            display: 'flex', flexDirection: 'column', gap: '4px',
          },
        }, content),
      )
    }

    function ShortcutBadge(props) {
      const monitor = useMonitor()
      const soft = useSoftFeatures()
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
      const label = monitor.label
      const unbound = monitor.unbound
      const invalid = monitor.invalid
      const conflict = monitor.conflict
      const readAloudConflict = monitor.readAloudConflict
      const readAloudUnbound = monitor.readAloudUnbound
      const missing = monitor.voiceMissing
      const readAloudMissing = monitor.readAloudMissing
      const problem = monitor.problem
      const colour = monitor.colour
      // 两个功能都被软关闭时角标变灰：仍然显示（一眼看出插件在、只是被关了），
      // 但不再参与「哪边能用」的配色。
      const badgeButton = React.createElement('button', {
        ref: anchorRef,
        type: 'button',
        // 点图标一律去设置页：设置项都在「设置 → 语音输入与朗读」，详情页已经没有
        // 可改的东西了；缺上游时那一页顶部的状态清单里也能直接启用。
        onClick: openAppSettings,
        onFocus: () => noteComposer(props && props.sessionId),
        onMouseDown: () => noteComposer(props && props.sessionId),
        'data-unbound': unbound || invalid ? 'true' : undefined,
        onMouseEnter: () => setHover(true),
        onMouseLeave: () => setHover(false),
        title: '语音快捷键：' + label
          + (soft.voice ? '' : '；语音输入已关闭')
          + (soft.readAloud ? '' : '；语音朗读已关闭')
          + (missing ? '；「语音输入」组件未就绪' : '')
          + (readAloudMissing ? '；「语音朗读」组件未就绪' : '')
          + (conflict === '' ? '' : '；' + conflict)
          + (readAloudConflict === '' ? '' : '；' + readAloudConflict)
          + (unbound || invalid || readAloudUnbound ? '；有一处键位还没设好' : '')
          + '（点击打开设置）',
        'aria-label': '语音快捷键 ' + label + (problem === '' ? '' : '，' + problem) + '（点击设置）',
        style: {
          display: 'inline-flex', alignItems: 'center', justifyContent: 'center',
          gap: '4px', height: '22px', padding: '0 4px',
          border: 'none', borderRadius: '6px', cursor: 'pointer',
          background: hover ? 'var(--dsw-alias-bg-layer-2, rgba(255, 255, 255, 0.08))' : 'transparent',
          color: colour, fontSize: '12px', whiteSpace: 'nowrap',
        },
      }, React.createElement('svg', {
        width: 14, height: 14, viewBox: '0 0 16 16', fill: 'none',
        stroke: 'currentColor', strokeWidth: 1.4, strokeLinecap: 'round', strokeLinejoin: 'round',
        'aria-hidden': 'true',
      },
        React.createElement('rect', { x: 1.5, y: 3.5, width: 13, height: 9, rx: 1.6 }),
        React.createElement('path', { d: 'M4.2 6.6h0M6.6 6.6h0M9 6.6h0M11.4 6.6h0M4.2 9.4h0M11.4 9.4h0' }),
        React.createElement('path', { d: 'M6.2 9.4h3.6' }),
      ),
      // 有问题时在图标右侧点名（和旁边那些「图标 + 文字」的控件同一形态）。
      problem === '' ? null : React.createElement('span', null, problem))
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

    // 播放列表面板底色透明度（0–100）：设置页用滑块调，存 readAloudPanelOpacity；
    // 只调面板底色层，非法值一律回退为不透明。
    const PANEL_OPACITY_DEFAULT = 100
    function clampPanelOpacity(value) {
      const parsed = Math.round(Number(value))
      if (!Number.isFinite(parsed)) return PANEL_OPACITY_DEFAULT
      return Math.min(100, Math.max(0, parsed))
    }

    // 小球的位置：拖动后记在这里，下次打开还在原处。不存视口坐标，存「离哪条边
    // 多远」——窗口最大化/还原时视口尺寸变了，球跟着同一条边走，而不是停在旧
    // 像素位置（用户反馈：最大化后球停半路、盖住内容；还原时又被推回来）。
    const DOCK_STORAGE_KEY = 'dsh-voice-hotkey:dock-position'
    const DOCK_SIZE = 40
    const DOCK_MARGIN = 8
    // 面板挂在球正下方、左对齐；留一条缝，不压住球。
    const DOCK_PANEL_GAP = 8

    function dockViewport() {
      return {
        width: (typeof window !== 'undefined' && window.innerWidth) || 1280,
        height: (typeof window !== 'undefined' && window.innerHeight) || 800,
      }
    }

    function clampOffset(offset, extent) {
      const max = Math.max(DOCK_MARGIN, extent - DOCK_SIZE - DOCK_MARGIN)
      return Math.min(Math.max(DOCK_MARGIN, Math.round(offset)), max)
    }

    /** 左上角坐标 → 贴边锚点。按球心落在哪半边决定贴左/右、上/下。 */
    function dockAnchorOf(left, top, view) {
      const v = view || dockViewport()
      const x = clampOffset(left, v.width)
      const y = clampOffset(top, v.height)
      const side = x + DOCK_SIZE / 2 < v.width / 2 ? 'left' : 'right'
      const vside = y + DOCK_SIZE / 2 < v.height / 2 ? 'top' : 'bottom'
      return {
        side,
        dx: side === 'left' ? x : v.width - DOCK_SIZE - x,
        vside,
        dy: vside === 'top' ? y : v.height - DOCK_SIZE - y,
      }
    }

    /** 锚点 → 当前视口里的左上角坐标。没有锚点时落在旧的默认角落（右下 16/88）。 */
    function dockRect(anchor, view) {
      const v = view || dockViewport()
      if (!anchor) {
        return dockRect({ side: 'right', dx: 16, vside: 'bottom', dy: 88 }, v)
      }
      const left = anchor.side === 'left' ? anchor.dx : v.width - DOCK_SIZE - anchor.dx
      const top = anchor.vside === 'top' ? anchor.dy : v.height - DOCK_SIZE - anchor.dy
      return { left: clampOffset(left, v.width), top: clampOffset(top, v.height) }
    }

    function readDockAnchor() {
      try {
        const raw = window.localStorage.getItem(DOCK_STORAGE_KEY)
        if (typeof raw !== 'string' || raw === '') return undefined
        const parsed = JSON.parse(raw)
        if (!parsed) return undefined
        const v = dockViewport()
        if (parsed.v === 2
          && (parsed.side === 'left' || parsed.side === 'right')
          && (parsed.vside === 'top' || parsed.vside === 'bottom')
          && typeof parsed.dx === 'number' && Number.isFinite(parsed.dx)
          && typeof parsed.dy === 'number' && Number.isFinite(parsed.dy)) {
          return {
            side: parsed.side,
            dx: clampOffset(parsed.dx, v.width),
            vside: parsed.vside,
            dy: clampOffset(parsed.dy, v.height),
          }
        }
        // 旧版存的是左上角坐标：按当前视口折算成最近的一条边，无痛升级。
        if (typeof parsed.x === 'number' && Number.isFinite(parsed.x)
          && typeof parsed.y === 'number' && Number.isFinite(parsed.y)) {
          return dockAnchorOf(parsed.x, parsed.y, v)
        }
        return undefined
      } catch (error) {
        return undefined
      }
    }

    /**
     * 面板矩形超出视口时，球要反向平移多少（返回新锚点；不需要挪就返回
     * undefined）。面板与球左对齐、挂在球下方，所以平移球等于平移整个面板。
     */
    function dockPanelShift(anchor, box, view) {
      if (!box) return undefined
      const v = view || dockViewport()
      let shiftX = 0
      let shiftY = 0
      if (box.right > v.width - DOCK_MARGIN) shiftX = box.right - (v.width - DOCK_MARGIN)
      if (box.bottom > v.height - DOCK_MARGIN) shiftY = box.bottom - (v.height - DOCK_MARGIN)
      if (box.left < DOCK_MARGIN) shiftX = box.left - DOCK_MARGIN
      if (box.top < DOCK_MARGIN) shiftY = box.top - DOCK_MARGIN
      if (shiftX === 0 && shiftY === 0) return undefined
      const current = dockRect(anchor, v)
      const next = dockAnchorOf(current.left - shiftX, current.top - shiftY, v)
      const target = dockRect(next, v)
      // 已经贴着边、挪不动了就不再挪：窗口小到放不下时只能停在这里。
      if (target.left === current.left && target.top === current.top) return undefined
      return next
    }

    function writeDockAnchor(anchor) {
      try {
        const v = dockViewport()
        window.localStorage.setItem(DOCK_STORAGE_KEY, JSON.stringify({
          v: 2,
          side: anchor.side,
          dx: clampOffset(anchor.dx, v.width),
          vside: anchor.vside,
          dy: clampOffset(anchor.dy, v.height),
        }))
      } catch (error) {
        // 无痕/受限环境存不了就不存：位置只在本次会话里有效。
      }
    }

    // 拖动过程中也要落盘：宿主偶尔会在拖动期间重挂这个座位（比如输入区自己
    // 重排），只靠松手落盘的话，重挂之后小球就回到默认角落，看起来像「一拖
    // 就消失」。这里顺带把写入限流到 ~120ms，拖动时不用每一帧都碰 localStorage。
    let dockWriteAt = 0
    function writeDockAnchorThrottled(anchor) {
      const now = Date.now()
      if (now - dockWriteAt < 120) return
      dockWriteAt = now
      writeDockAnchor(anchor)
    }

    /**
     * 常驻的列表入口：可以拖到任意位置的小球，点开是列表面板。
     * 与工具条徽标里那颗小按钮共用同一份面板，区别只是「看得见」。
     */
    // 球与面板都浮在视口上，必须挂到 body 才不受槽位宿主的 containing block
    // 影响（挂回原座位就会 offscreen、翻页时跟着内容走）。没有 portal 能力时
    // 原样内联——只是旧外壳里球可能不可见，功能不受影响。
    function dockPortal(children) {
      if (ReactDOM && typeof ReactDOM.createPortal === 'function'
        && typeof document !== 'undefined' && document.body) {
        return ReactDOM.createPortal(children, document.body)
      }
      return React.createElement(React.Fragment, null, children)
    }

    function PlaylistDock() {
      const dep = useDependency('voice')
      const soft = useSoftFeatures()
      // 面板底色透明度跟着配置表单走：设置页保存后这里立刻重渲染。hook 必须无条件调用，
      // 所以取快照放在早退（missing / 软关）之前。
      const form = useSharedForm()
      let formSnap
      try { formSnap = form ? form.getSnapshot() : undefined } catch (error) { formSnap = undefined }
      const panelOpacity = clampPanelOpacity(formSnap && formSnap.value ? formSnap.value.readAloudPanelOpacity : undefined)
      const [open, setOpen] = React.useState(false)
      const [list, setList] = React.useState(undefined)
      const [busy, setBusy] = React.useState(false)
      const [continuous, setContinuous] = React.useState(false)
      const [anchor, setAnchor] = React.useState(readDockAnchor)
      // 视口尺寸单独存一份：resize 只重算显示，不改锚点本身。
      const [viewport, setViewport] = React.useState(dockViewport)
      // 拖动/溢出挪位要读最新的锚点，又不能把 state 读成闭包里的旧值：ref 跟着 state 走。
      const anchorRef = React.useRef(anchor)
      React.useEffect(() => {
        anchorRef.current = anchor
      }, [anchor])
      React.useEffect(() => {
        const onResize = () => setViewport(dockViewport())
        window.addEventListener('resize', onResize)
        return () => {
          window.removeEventListener('resize', onResize)
          if (anchorRef.current !== undefined) writeDockAnchor(anchorRef.current)
        }
      }, [])
      const ballRect = dockRect(anchor, viewport)
      // 传输键与搜索跟着播放引擎走：订阅朗读状态，暂停/继续/换条都会重渲染。
      const active = useReadAloudState()
      const [searchOpen, setSearchOpen] = React.useState(false)
      const [searchDraft, setSearchDraft] = React.useState('')
      const missing = dep.settled && dep.ready === false
      // 开启方式与面板读数同源（同一份表单快照）：auto=球常驻；hotkey=隐藏球，
      // 靠「悬浮窗开启键位」开关面板；never=整窗停用，面板强制收起（朗读键位
      // 不受影响，仍可朗读最新回复）。
      const dockModeRaw = formSnap && formSnap.value ? formSnap.value.readAloudDockOpenMode : undefined
      const dockMode = dockModeRaw === 'hotkey' || dockModeRaw === 'never' ? dockModeRaw : 'auto'
      // 「按键显示」但没绑开启键位时，球暂时按「始终显示」出现：设置页没有确认按钮，
      // 拦不住这种半配置。配置值不改，绑上键位后立刻切回按键显示，用户不用重选。
      const dockKeyText = resolveRaw(formSnap && formSnap.value ? formSnap.value.readAloudDockHotkey : undefined)
      const dockKeyParsed = dockKeyText === '' ? null : parseHotkey(dockKeyText)
      const dockKeyBound = dockKeyParsed !== null && dockKeyParsed !== undefined
      const effectiveDockMode = dockMode === 'hotkey' && !dockKeyBound ? 'auto' : dockMode
      React.useEffect(() => {
        if (dockMode !== 'never') return
        setOpen(false)
      }, [dockMode])
      // 模块层热键要驱动面板，但面板状态（列表/过滤/正在播）在组件里：这里把
      // 回调注册给模块层留好的槽位。开关用函数式 setState 免闭包旧值；跳条经
      // skipRef 转发——它的闭包在每次渲染后刷新（无依赖 effect），保证读到
      // 最新列表与过滤结果。
      React.useEffect(() => {
        readAloudDockToggle = () => setOpen((previous) => !previous)
        readAloudSkip = (offset) => {
          const skip = skipRef.current
          if (typeof skip === 'function') skip(offset)
        }
        return () => {
          readAloudDockToggle = null
          readAloudSkip = null
        }
      }, [])
      const skipRef = React.useRef(null)
      React.useEffect(() => {
        if (!open) return undefined
        setList(readAloudPlaylist())
        return () => releasePlaylist()
      }, [open])
      // 悬浮窗打开时，点在面板和悬浮球以外就自动收起（图2 反馈：之前只能点 ×）。
      // 球也排除：球自己的点击就是开/关切换，排除后不会出现「按下关、点击又开」
      // 的抖动，从球上按下去拖动也不会把面板收走。监听挂在 document 的捕获阶段：
      // 按在面板里、松在外面只算面板内操作；右键同样算「点外面」。
      const panelRef = React.useRef(null)
      const ballRef = React.useRef(null)
      React.useEffect(() => {
        if (open !== true) return undefined
        const onDocMouseDown = (event) => {
          const target = event && event.target
          if (!target || typeof target.contains !== 'function') return
          const panel = panelRef.current
          if (panel && (panel === target || panel.contains(target) === true)) return
          const ball = ballRef.current
          if (ball && (ball === target || ball.contains(target) === true)) return
          setOpen(false)
        }
        document.addEventListener('mousedown', onDocMouseDown, true)
        return () => document.removeEventListener('mousedown', onDocMouseDown, true)
      }, [open])
      // 面板跟着球走：左上角与球左对齐、贴在球正下方；窗口窄到放不下时收窄。
      const panelWidth = Math.max(200, Math.min(320, viewport.width - 2 * DOCK_MARGIN))
      const panelRect = { left: ballRect.left, top: ballRect.top + DOCK_SIZE + DOCK_PANEL_GAP }
      // 面板比球宽：贴右/贴底打开时会探出窗口。量一次实际矩形，把球反向平移同样
      // 的距离重新贴边（用户 2026-12-04：列表出了窗口就挪球，再在窗口内打开）。
      React.useEffect(() => {
        if (!open) return
        const panel = panelRef.current
        if (!panel || typeof panel.getBoundingClientRect !== 'function') return
        const box = panel.getBoundingClientRect()
        const v = dockViewport()
        const next = dockPanelShift(anchorRef.current, box, v)
        if (!next) return
        anchorRef.current = next
        setAnchor(next)
        writeDockAnchor(next)
      }, [open, list, viewport])
      // 语音组件整体不可用、或朗读这一半被关掉时不给入口：点开也只会是一句
      // 「读不到」。早退挪到跳条闭包同步之后：热键回调注册与列表计算都是
      // 无条件路径，hook 数量不随可用性变化。
      // 播放入口拆成两层：playFrom 是纯播放（列表与会话号由调用点给齐），
      // play 面板用（吃缓存的列表）。跳条热键在面板没开时也直接给 freshly
      // 读到的列表，见下方 skipRef 同步。
      const playFrom = (entries, sessionId, entry) => {
        const at = entries.indexOf(entry)
        const queue = continuous && at >= 0 ? entries.slice(at) : [entry]
        const target = { sessionId, messageId: entry.messageId }
        // 同一条正在读时再点是停（与热键的语义一致）。
        const active = readAloudState()
        if (active.messageId !== '' && active.messageId === target.messageId
          && active.sessionId === target.sessionId) {
          stopReadAloud()
          return
        }
        startReadAloud(target, queue)
      }
      const play = (entry) => {
        playFrom(list === undefined ? [] : list.entries, list && list.sessionId, entry)
      }
      // 拖动：按下后跟手移动，移动过就立刻落盘；没移动就算一次点击，
      // 不吞掉展开动作。位移不到 4px 一律当点击，免得手抖把小球挪走。
      const startDrag = (event) => {
        if (typeof event.button === 'number' && event.button !== 0) return
        const startX = event.clientX
        const startY = event.clientY
        const origin = ballRect
        const place = (clientX, clientY) => {
          const next = dockAnchorOf(
            origin.left + (clientX - startX),
            origin.top + (clientY - startY),
          )
          anchorRef.current = next
          setAnchor(next)
          return next
        }
        let moved = false
        const onMove = (moveEvent) => {
          const dx = moveEvent.clientX - startX
          const dy = moveEvent.clientY - startY
          if (!moved && Math.abs(dx) + Math.abs(dy) < 4) return
          moved = true
          writeDockAnchorThrottled(place(moveEvent.clientX, moveEvent.clientY))
        }
        const onUp = (upEvent) => {
          window.removeEventListener('mousemove', onMove, true)
          window.removeEventListener('mouseup', onUp, true)
          if (typeof document !== 'undefined' && document.body !== null) {
            document.body.style.userSelect = ''
          }
          if (!moved) return
          writeDockAnchor(place(upEvent.clientX, upEvent.clientY))
        }
        if (typeof document !== 'undefined' && document.body !== null) {
          document.body.style.userSelect = 'none'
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
      // 搜索过滤与传输定位都基于「当前可见的行」：过滤生效时上一条/下一条在
      // 匹配结果里跳，行首序号仍显示整份列表里的全局编号。
      const entries = list === undefined || !Array.isArray(list.entries) ? [] : list.entries
      const query = searchDraft.trim().toLowerCase()
      const visibleEntries = entries.filter((entry) => {
        if (query === '') return true
        const haystack = [entry.preview, entry.text, entry.messageId, entry.time,
          entry.seq === undefined ? '' : String(entry.seq)]
        return haystack.some((part) => typeof part === 'string' && part !== '' && part.toLowerCase().includes(query))
      })
      const sameSession = active.messageId !== '' && active.sessionId === (list && list.sessionId)
      const activeIndex = sameSession
        ? visibleEntries.findIndex((entry) => entry.messageId === active.messageId)
        : -1
      const jumpTo = (offset) => {
        const at = activeIndex + offset
        if (at < 0 || at >= visibleEntries.length) return
        play(visibleEntries[at])
      }
      React.useEffect(() => {
        // 与面板传输键同一套置灰规则：空闲/在别的会话播放、已到列表边界时
        // 不动作，热键按下去等于按钮置灰。面板开着跟随可见列表（继承搜索
        // 过滤）；面板没开（或还没拉过列表）时现读当前会话窗口——热键不该
        // 因为面板没展开过就失效。
        skipRef.current = (offset) => {
          if (active.messageId === '') return
          if (open) {
            if (activeIndex < 0) return
            if (offset < 0 && activeIndex <= 0) return
            if (offset > 0 && activeIndex >= visibleEntries.length - 1) return
            jumpTo(offset)
            return
          }
          const snapshot = readAloudPlaylist()
          if (snapshot.supported !== true || snapshot.sessionId !== active.sessionId) return
          const at = snapshot.entries.findIndex((entry) => entry.messageId === active.messageId)
          if (at < 0) return
          if (offset < 0 && at <= 0) return
          if (offset > 0 && at >= snapshot.entries.length - 1) return
          playFrom(snapshot.entries, snapshot.sessionId, snapshot.entries[at + offset])
        }
      })
      // 语音组件整体不可用、或朗读这一半被关掉时不给入口：点开也只会是一句「读不到」。
      if (missing || !soft.readAloud) return null
      // 球在「始终显示」常驻；「按键显示」靠键位开关面板，「不显示」整窗停用。
      // 按键显示但没绑键位时按 effectiveDockMode 退回始终显示，免得入口消失。
      return dockPortal([
        effectiveDockMode === 'auto'
          ? React.createElement('button', {
            type: 'button',
            ref: ballRef,
            onClick: () => setOpen(!open),
            onMouseDown: startDrag,
            'aria-label': open ? '收起可朗读的回复' : '可朗读的回复',
            title: '可朗读的回复（可拖动到别处）',
            style: {
              ...BALL_STYLE,
              left: ballRect.left + 'px',
              top: ballRect.top + 'px',
              right: 'auto',
              bottom: 'auto',
              cursor: 'grab',
            },
          }, BALL_ICON)
          : null,
        open
          ? playlistPanelElement({
            list,
            busy,
            continuous,
            panelOpacity,
            panelRef,
            panelRect,
            panelWidth,
            active,
            searchOpen,
            searchDraft,
            visibleEntries,
            totalCount: entries.length,
            onClose: () => setOpen(false),
            onPlay: play,
            onOlder: older,
            onContinuous: setContinuous,
            onSearchToggle: () => {
              setSearchOpen(!searchOpen)
              if (searchOpen) setSearchDraft('')
            },
            onSearchInput: (value) => setSearchDraft(value),
            onSearchKeyDown: (event) => {
              if (!event) return
              if (event.key === 'Escape') setSearchDraft('')
              else if (event.key === 'Enter' && visibleEntries.length > 0) play(visibleEntries[0])
            },
            onPrev: () => jumpTo(-1),
            onPrevDisabled: activeIndex <= 0,
            onNext: () => jumpTo(1),
            onNextDisabled: activeIndex < 0 || activeIndex >= visibleEntries.length - 1,
            onTogglePause: () => {
              if (active.messageId === '') {
                if (visibleEntries.length > 0) play(visibleEntries[0])
                return
              }
              if (active.paused === true) resumeReadAloud()
              else pauseReadAloud()
            },
            onStop: () => stopReadAloud(),
          })
          : null,
      ])
    }

    // 一次性提示行：只在真的发生了什么事（按了热键但依赖缺失、朗读失败、
    // 自动发送倒计时）时说一句，20 秒后自己消失。不做常驻状态展示——那归设置页。
    function ComposerHint() {
      const hint = useHint()
      const kindOfHint = useHintKind()
      if (hint === null) return null
      const bad = kindOfHint === 'dependency'
      return React.createElement('div', {
        role: 'status',
        style: {
          padding: '6px 12px', margin: '0 auto', maxWidth: '760px',
          color: bad ? DANGER : 'var(--dsw-alias-label-secondary, #a3a3a3)',
          fontSize: '12px', lineHeight: 1.6, textAlign: 'center',
        },
      }, hint)
    }

    let disposePreviousApply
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
      // 小球的贴边锚点：给测试与排查一个出口（纯函数，无副作用）。
      window.__voiceHotkeyDock = {
        anchorOf: dockAnchorOf,
        rect: dockRect,
        panelShift: dockPanelShift,
        read: readDockAnchor,
        write: writeDockAnchor,
      }
      window.__voiceHotkey = {
            mode: currentMode,
            hotkey: binding === null ? hotkeyLabel : displayHotkey(binding),
            readAloudHotkey: readAloudBinding === null ? '' : displayHotkey(readAloudBinding),
            dependency: state.ready === true,
            dependencyState: { ready: state.ready === true, settled: state.settled, changes: state.changes },
            readAloudDependency: layer.snapshot('readAloud').ready === true,
            readAloudDependencyState: (() => {
              const ra = layer.snapshot('readAloud')
              return { ready: ra.ready === true, settled: ra.settled, changes: ra.changes }
            })(),
            // 用 getter：诊断对象是 apply 时一次写入的，朗读状态却在变。
            get readAloudActive() { return readAloudRun !== null },
            readAloudState: () => readAloudState(),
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
          readAloudBinding = null
          stopReadAloud()
          setReadAloudConflict('')
          setSoftFeature('voice', true)
          setSoftFeature('readAloud', true)
          clearHint()
          if (detection === layer) detection = undefined
          if (appCtx === ctx) appCtx = undefined
          try { document.title = document.title.replace(/\s*·voice:[a-z-]+/u, '') } catch (error) { /* 静默忽略 */ }
          if (diagnosticOwner === owner) {
            try { delete window.__voiceHotkey } catch (error) { window.__voiceHotkey = undefined }
            diagnosticOwner = undefined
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
          // 朗读组件是「没装」还是「装了用不了」只能问插件管理器；服务一有变化
          // 或窗口重新获得焦点时重查一次，别把它当成一次性的探测。
          refreshReadAloudBundleKind()
          const offReadAloud = layer.subscribe('readAloud', () => {
            refreshReadAloudBundleKind()
            publish()
          })
          addCleanup(offReadAloud)
          addCleanup(() => setReadAloudBundleKind('unknown'))
          const onWindowFocus = () => refreshReadAloudBundleKind()
          if (typeof window !== 'undefined' && typeof window.addEventListener === 'function') {
            window.addEventListener('focus', onWindowFocus)
            addCleanup(() => window.removeEventListener('focus', onWindowFocus))
          }

    const runHotkey = (event) => {
      // 软关闭：功能被关掉时这个键位等于没绑，把组合键原样让给界面。
      if (!softFeatures.voice) return false
      if (!layer.available('voice')) {
              // 保持文档写明的非侵入行为：只解释原因，让原组合键继续传给应用/浏览器。
              showHint(HINT_TEXT)
              return false
            }
            event.preventDefault()
            event.stopPropagation()
            // 开始录音前先让朗读停下：两路音频不能同时占麦克风与扬声器。
            stopReadAloud()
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

          // 朗读键按下：先过闸门——不可用就不拦键（组合键继续传给应用，非侵入）；
          // 可用则拦下默认行为并起一个长按计时器。READ_ALOUD_HOLD_MS 内松手算
          // 短按，在松开事件里沿播放状态机执行（空闲读最新 / 播放中暂停 / 暂停中
          // 继续）；到点还没松就是长按，任何状态下直接停止。录音中不武装按压
          // （朗读与录音互斥，此时朗读必然已停，长短按都无意义）。
          const beginReadAloudPress = (event) => {
            if (!softFeatures.readAloud || !layer.available('readAloud')) {
              showHint(READ_ALOUD_HINT_TEXT)
              return false
            }
            if (readAloudPress !== undefined) return true
            event.preventDefault()
            event.stopPropagation()
            if (dictationRecording()) {
              showHint('正在录音，请先结束录音再朗读。', 'status')
              return true
            }
            const press = {
              code: typeof event.code === 'string' ? event.code : '',
              key: typeof event.key === 'string' ? event.key : '',
              button: typeof event.button === 'number' ? event.button : undefined,
              longFired: false,
              timer: undefined,
            }
            readAloudPress = press
            press.timer = setTimeout(() => {
              press.timer = undefined
              press.longFired = true
              stopReadAloud()
            }, READ_ALOUD_HOLD_MS)
            safeUnref(press.timer)
            return true
          }
          // 朗读键松开：只认同一条物理键（鼠标比 button，键盘比 code，缺 code
          // 的桩环境退回 key 大小写不敏感）。长按已经停过了，松手不再动作；
          // 短按在这里执行状态机的下一步。
          const finishReadAloudPress = (event) => {
            const press = readAloudPress
            if (press === undefined) return false
            const sameKey = press.button !== undefined
              ? event.button === press.button
              : (press.code !== ''
                ? event.code === press.code
                : (typeof event.key === 'string'
                  && event.key.toLowerCase() === press.key.toLowerCase()))
            if (!sameKey) return false
            readAloudPress = undefined
            if (press.timer !== undefined) { clearTimeout(press.timer); press.timer = undefined }
            if (press.longFired) return true
            event.preventDefault()
            event.stopPropagation()
            const target = readAloudTarget
            if (target === undefined) {
              showHint('当前会话还没有可朗读的回复。', 'status')
              return true
            }
            const active = readAloudState()
            if (active.messageId === '' || active.sessionId !== target.sessionId) {
              // 空闲直接读最新；别的会话还在播则切过来（startReadAloud 先停旧，单通道）。
              startReadAloud(target, [target])
              return true
            }
            if (active.paused === true) resumeReadAloud()
            else pauseReadAloud()
            return true
          }
          // 失焦/页面隐藏时按压作废：半路上被打断的手势既不算长按也不算短按。
          const cancelReadAloudPress = () => {
            const press = readAloudPress
            if (press === undefined) return
            readAloudPress = undefined
            if (press.timer !== undefined) clearTimeout(press.timer)
          }
          // 悬浮窗三个键位：按下即执行（无长按语义）。开启键位只在「按键开启」
          // 模式生效；上一条/下一条在「不开启」模式停用，行为等同面板上的对应
          // 按钮（PlaylistDock 注册的回调，继承搜索过滤与连续播放）。跳条等于
          // 开始朗读，与录音互斥先拒；开关面板只是展开界面，录音中也放行。
          const runDockKey = (action) => {
            if (!softFeatures.readAloud || !layer.available('readAloud')) {
              showHint(READ_ALOUD_HINT_TEXT)
              return true
            }
            if (action !== 'toggle' && dictationRecording()) {
              showHint('正在录音，请先结束录音再朗读。', 'status')
              return true
            }
            if (action === 'toggle') {
              if (typeof readAloudDockToggle === 'function') readAloudDockToggle()
            } else if (typeof readAloudSkip === 'function') {
              readAloudSkip(action === 'prev' ? -1 : 1)
            }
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
            // 朗读键位先判：它和听写键位互斥（保存时拦），运行时各自只认自己。
            if (readAloudBinding !== null && readAloudBinding.mouse === undefined
              && matches(event, readAloudBinding)) {
              beginReadAloudPress(event)
              return
            }
            // 悬浮窗三个键位：开启键位仅「按键开启」模式，上一条/下一条在
            // 「不开启」模式下停用；都只认键盘写法，鼠标写法走 onMouseDown。
            if (readAloudDockMode === 'hotkey' && readAloudDockBinding !== null
              && readAloudDockBinding.mouse === undefined && matches(event, readAloudDockBinding)) {
              event.preventDefault()
              event.stopPropagation()
              runDockKey('toggle')
              return
            }
            if (readAloudDockMode !== 'never') {
              if (readAloudPrevBinding !== null && readAloudPrevBinding.mouse === undefined
                && matches(event, readAloudPrevBinding)) {
                event.preventDefault()
                event.stopPropagation()
                runDockKey('prev')
                return
              }
              if (readAloudNextBinding !== null && readAloudNextBinding.mouse === undefined
                && matches(event, readAloudNextBinding)) {
                event.preventDefault()
                event.stopPropagation()
                runDockKey('next')
                return
              }
            }
            if (binding === null || binding.mouse !== undefined || !matches(event, binding)) return
            if (holdState) return
            runHotkey(event)
          }
          const onKeyUp = (event) => {
            // 朗读键的松开走短按通道（先于语音 hold 的松开判定）。
            finishReadAloudPress(event)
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
            if (readAloudBinding !== null && matchesMouse(event, readAloudBinding)) {
              suppressContextMenu = beginReadAloudPress(event) === true && event.button === 2
              return
            }
            // 悬浮窗三个键位的鼠标写法：与主键同一套「匹配即消费」的规则。
            if (readAloudDockMode === 'hotkey' && readAloudDockBinding !== null
              && readAloudDockBinding.mouse !== undefined && matchesMouse(event, readAloudDockBinding)) {
              suppressContextMenu = event.button === 2
              runDockKey('toggle')
              return
            }
            if (readAloudDockMode !== 'never') {
              const dockMouse = readAloudPrevBinding !== null && readAloudPrevBinding.mouse !== undefined
                && matchesMouse(event, readAloudPrevBinding)
                ? 'prev'
                : readAloudNextBinding !== null && readAloudNextBinding.mouse !== undefined
                  && matchesMouse(event, readAloudNextBinding)
                  ? 'next'
                  : undefined
              if (dockMouse !== undefined) {
                suppressContextMenu = event.button === 2
                runDockKey(dockMouse)
                return
              }
            }
            if (binding === null || !matchesMouse(event, binding)) return
            if (holdState) return
            suppressContextMenu = runHotkey(event) === true && event.button === 2
          }
          const onMouseUp = (event) => {
            // 朗读键的松开走短按通道；理由同 onKeyUp，不检查 recordingHotkey。
            finishReadAloudPress(event)
            // 松开不检查 recordingHotkey，理由同 onKeyUp。
            if (!holdState || holdState.button === undefined) return
            if (event.button !== holdState.button) return
            event.preventDefault()
            event.stopPropagation()
            stopHold(false)
          }
          const onWindowBlur = () => {
            cancelReadAloudPress()
            if (holdState) stopHold(true)
          }
          const onVisibilityChange = () => {
            if (typeof document.visibilityState === 'string' && document.visibilityState === 'hidden') {
              cancelReadAloudPress()
              if (holdState) stopHold(true)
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
            cancelReadAloudPress()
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
            slotsService = slots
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
            // 设置分节：整插件一页，导航里叫「语音输入与朗读」。row/key 两种
            // 配置座位都不再注册——插件详情页不显示设置，列表里也不该出现红字。
            const registerSection = (component) => {
              try {
                return slots.inject('settings.section', () => slots.register({
                  name: 'settings.section',
                  id: SETTINGS_SECTION_ID,
                  order: 120,
                  label: () => SETTINGS_SECTION_LABEL + (settingsAlertActive() ? ' ⚠' : ''),
                }, component))
              } catch (error) {
                return undefined
              }
            }
            setSelfCheck('slots', true)
            const disposers = [
              registerSection(ConfigView),
              register('plugins.bundle.activation', ActivationSetup, 'voice-hotkey-activation'),
              register('conversation.input.right', ShortcutBadge, 'voice-hotkey-badge'),
              register('conversation.composer.dock', PlaylistDock, 'voice-hotkey-playlist'),
              register('conversation.composer.dock', ComposerHint, 'voice-hotkey-hint'),
              register('conversation.chat.assistant-actions', ReadAloudTargetProbe, 'voice-hotkey-read-aloud-target'),
            ]
            return () => {
              slotsService = undefined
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
              // 已保存值的语义诊断（键位写法、组内重复）与运行时同步用同一份快照。
              setAudit(auditConfigFields(snap && snap.value))
              // 朗读键位在同一张表单里（readAloudHotkey），随听写那几项一起同步。
              const readAloudText = resolveRaw(snap && snap.value ? snap.value.readAloudHotkey : undefined)
              const readAloudParsed = readAloudText === '' ? null : parseHotkey(readAloudText)
              readAloudBinding = readAloudText === '' || readAloudParsed === undefined ? null : readAloudParsed
              // 悬浮窗三个键位与开启方式同批同步：解析失败当未绑定，模式下拉
              // 只认 auto/hotkey/never 三个值，其余按 auto 处理。
              const dockModeRaw = snap && snap.value ? snap.value.readAloudDockOpenMode : undefined
              readAloudDockMode = dockModeRaw === 'hotkey' || dockModeRaw === 'never' ? dockModeRaw : 'auto'
              const syncDockBinding = (raw) => {
                const text = resolveRaw(raw)
                if (text === '') return null
                const parsed = parseHotkey(text)
                return parsed === null || parsed === undefined ? null : parsed
              }
              readAloudDockBinding = syncDockBinding(snap && snap.value ? snap.value.readAloudDockHotkey : undefined)
              readAloudPrevBinding = syncDockBinding(snap && snap.value ? snap.value.readAloudPrevHotkey : undefined)
              readAloudNextBinding = syncDockBinding(snap && snap.value ? snap.value.readAloudNextHotkey : undefined)
              // 软关闭：两个功能各自可以被关掉而不卸载组件；关掉时立刻收摊，
              // 免得正在录的音频、或已经排好的自动发送在后面继续跑。
              const nextVoiceOn = !(snap && snap.value && snap.value.voiceEnabled === false)
              const nextReadAloudOn = !(snap && snap.value && snap.value.readAloudEnabled === false)
              setSoftFeature('voice', nextVoiceOn)
              setSoftFeature('readAloud', nextReadAloudOn)
              if (!nextVoiceOn) {
                stopVad()
                cancelAutoSend(false)
                if (holdState) stopHold(true)
              }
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
                setSoftFeature('voice', true)
                setSoftFeature('readAloud', true)
                autoSend = false
                autoSendBusy = 'queue'
                autoSendDelaySeconds = 0
                silenceAutoStop = false
                silenceMs = SILENCE_DEFAULT
                stopVad()
                cancelAutoSend(false)
                binding = null
                micBindingLive = null
                readAloudBinding = null
                readAloudDockBinding = null
                readAloudPrevBinding = null
                readAloudNextBinding = null
                readAloudDockMode = 'auto'
                setAudit(null)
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
            // 一份判定喂两个键位：官方目录冲突 + 两个键位是否撞在一起。
            const describeFor = (candidate) => {
              if (candidate === null) return ''
              const official = toOfficialBinding(candidate)
              if (official === null) return ''
              let described
              try {
                described = shortcuts.describeBinding(official)
              } catch (error) {
                return ''
              }
              const issue = described && described.issue
              const conflicts = described && Array.isArray(described.conflicts) ? described.conflicts : []
              if (conflicts.length === 0) {
                return issue ? '当前环境保留了这个组合，快捷键无法使用；请换一个键。' : ''
              }
              return '这个组合已被「' + officialConflictLabels(conflicts) + '」占用，两边会同时响应；建议换一个键。'
            }
            const recompute = () => {
              setConflictText(describeFor(binding))
              // 键位之间是否撞在一起由 AUDIT_FIELDS 的统一诊断负责（见 setAudit），
              // 这里只回答官方目录怎么说，免得两处各报一遍。
              setReadAloudConflict(describeFor(readAloudBinding))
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
