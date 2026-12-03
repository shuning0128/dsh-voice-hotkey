// 语音输入快捷键客户端行为测试：让真实的 client.js 跑在桩件 Cordis ctx + DOM 上，
// 不用浏览器就能验证依赖探测与热键闸门。
import fs from 'node:fs'

// 每个组件实例的 hook 数量一旦变化，真实 React 会直接抛错（"Rendered fewer
// hooks than expected"）。桩件之前不检查这一点，配置页在共享表单消失时多/少
// 一个 hook 也照跑不误 —— 这里补上，任何变化都记进 HOOK_VIOLATIONS 供用例断言。
const HOOK_VIOLATIONS = []

// 两个浏览器半各住在一个包里：听写包（带配置页与面板）与朗读包（带朗读键位与引擎）。
const VOICE_FILE = new URL('../packages/voice/client.js', import.meta.url)
const READ_ALOUD_FILE = new URL('../packages/read-aloud/client.js', import.meta.url)
const VOICE_SOURCE = fs.readFileSync(VOICE_FILE, 'utf8')
const READ_ALOUD_SOURCE = fs.readFileSync(READ_ALOUD_FILE, 'utf8')
// 浏览器半注册到加载器时用的 id。宿主按它索引模块，必须等于承载它的那个包的包名，
// 否则整个浏览器半不会被组合——症状是配置卡与所有槽位消失。
let clientRegistrationIds = []

/**
 * 最小 hooks 运行时：状态单元在同一个组件实例的多次渲染之间保留，effect 在排下
 * 它的那次渲染之后执行，setter 会排一次重渲染——于是槽位组件可以像在应用里那样被
 * 驱动起来。
 */
function makeReact() {
  // 按组件实例隔离状态单元：同一个 makeReact 里渲染多个组件时，各自的状态
  // 与 effect 队列互不串扰，和真实 React 的可用性一致。
  const instances = new WeakMap()
  const hookCounts = new WeakMap()
  let frame
  let index = 0

  const render = (component, props) => {
    let record = instances.get(component)
    if (record === undefined) {
      record = { component, cells: [], pending: [], props: undefined }
      instances.set(component, record)
    }
    record.props = props
    frame = { component, props, cells: record.cells, pending: record.pending }
    index = 0
    const tree = component(props)
    const hooks = index
    const previous = hookCounts.get(component)
    if (previous !== undefined && hooks !== previous) {
      HOOK_VIOLATIONS.push('hook count changed ' + previous + ' -> ' + hooks
        + ' (' + (hooks < previous ? 'Rendered fewer hooks than expected' : 'Rendered more hooks than during the previous render')
        + ') in ' + ((component && component.name) || 'anonymous'))
    }
    hookCounts.set(component, hooks)
    frame = undefined
    for (const run of record.pending.splice(0)) run()
    return tree
  }
  const schedule = (owner) => {
    queueMicrotask(() => render(owner.component, owner.props))
  }

  const React = {
    createElement: (type, props, ...children) => ({ type, props: props || {}, children: children.flat(Infinity) }),
    useState(init) {
      const owner = frame
      const slot = index++
      if (!(slot in owner.cells)) owner.cells[slot] = typeof init === 'function' ? init() : init
      const set = (value) => {
        owner.cells[slot] = typeof value === 'function' ? value(owner.cells[slot]) : value
        schedule(owner)
      }
      return [owner.cells[slot], set]
    },
    useReducer(reducer, init) {
      const owner = frame
      const slot = index++
      if (!(slot in owner.cells)) owner.cells[slot] = typeof init === 'function' ? init() : init
      const dispatch = (action) => {
        owner.cells[slot] = reducer(owner.cells[slot], action)
        schedule(owner)
      }
      return [owner.cells[slot], dispatch]
    },
    useRef(init) {
      const owner = frame
      const slot = index++
      if (!(slot in owner.cells)) owner.cells[slot] = { current: init }
      return owner.cells[slot]
    },
    useEffect(effect, deps) {
      const owner = frame
      const slot = index++
      const previous = owner.cells[slot]
      const same = previous !== undefined && Array.isArray(deps) && Array.isArray(previous.deps)
        && deps.length === previous.deps.length && deps.every((item, at) => item === previous.deps[at])
      if (same) return
      const record = { deps }
      owner.cells[slot] = record
      owner.pending.push(() => {
        if (record.cleanup !== undefined) record.cleanup()
        const cleanup = effect()
        if (typeof cleanup === 'function') record.cleanup = cleanup
      })
    },
  }
  return { React, render }
}

function rowConfigEntry(list, rowId) {
  const wanted = '@shuning0128/dsh-voice-hotkey#' + rowId
  return (list || []).find((slot) => slot.key === 'plugins.row.config'
    && slot.registration && slot.registration.registration
    && slot.registration.registration.key === wanted)
}

function rowConfigComponent(list, rowId) {
  const entry = rowConfigEntry(list, rowId)
  return entry === undefined ? undefined : entry.registration.component
}

function makeDom() {
  const keydown = []
  const keyup = []
  const mousedown = []
  const mouseup = []
  const click = []
  const focusin = []
  const contextmenu = []
  const blur = []
  const focus = []
  const documentListeners = []
  const listeners = { keydown, keyup, mousedown, mouseup, click, focusin, contextmenu, blur, focus }
  const doc = {
    title: 'DSH',
    addEventListener: (type, fn) => { if (type === 'visibilitychange') documentListeners.push(fn) },
    removeEventListener: (type, fn) => {
      if (type !== 'visibilitychange') return
      const at = documentListeners.indexOf(fn)
      if (at >= 0) documentListeners.splice(at, 1)
    },
    querySelectorAll: () => [],
    querySelector: () => null,
  }
  const clipboard = []
  // 焦点与选区的最小模型：makeDom 的 doc 很薄，只有聚焦功能需要这两样。
  const ranges = []
  const selection = { removeAllRanges: () => {}, addRange: (range) => { ranges.push(range) } }
  doc.activeElement = null
  doc.createRange = () => ({ node: undefined, collapsed: false, selectNodeContents(node) { this.node = node }, collapse() { this.collapsed = true } })
  const win = {
    addEventListener: (type, fn) => { if (listeners[type]) listeners[type].push(fn) },
    removeEventListener: (type, fn) => {
      const list = listeners[type]
      if (!list) return
      const at = list.indexOf(fn)
      if (at >= 0) list.splice(at, 1)
    },
    getSelection: () => selection,
    // 模块级 IS_MAC 读的是 navigator.platform：给它一个固定平台，
    // 键位标签的断言才不会因为开发者本机是 macOS 而变红。
    navigator: { platform: 'Win32', userAgent: 'harness', clipboard: { writeText: async (text) => { clipboard.push(text) } } },
  }
  return { doc, win, keydown, keyup, mousedown, mouseup, click, focusin, contextmenu, blur, focus, documentListeners, clipboard, ranges }
}

function loadHalf(source, { React, doc, win }) {
  let plugin
  let id
  // 加载器按注册 id 索引浏览器半：宿主会检查「这个包里声明的 dsh.client 有没有
  // 用同一个 id 注册」，所以这里把 id 记下来，Case 36 拿它跟包名对一遍。
  win.__ModuleLoader__ = { load: (record) => { id = record.id; plugin = record.factory((name) => {
    if (name === 'react') return React
    throw new Error('not shared: ' + name)
  }) } }
  // eslint-disable-next-line no-new-func
  new Function('window', 'document', 'navigator', source)(win, doc, win.navigator)
  return { plugin, id }
}

function load({ React, doc, win }) {
  globalThis.window = win
  globalThis.document = doc
  // 测试可注入的宽限期覆盖：语音依赖探测正式环境等 3 秒，测试缩短到 100ms。
  win.__voiceHotkeyTestOverrides = { graceMs: 100, selfCheckMs: 120 }
  const voice = loadHalf(VOICE_SOURCE, { React, doc, win })
  const readAloud = loadHalf(READ_ALOUD_SOURCE, { React, doc, win })
  clientRegistrationIds = [voice.id, readAloud.id]
  // 两个半由各自的包里 dsh.client 声明，宿主会分别 apply 一次；这里合成一个入口，
  // 让既有用例照旧只调 plugin.apply(ctx)。
  return {
    ...voice.plugin,
    apply: (ctx) => {
      const cleanupVoice = voice.plugin.apply(ctx)
      const cleanupReadAloud = readAloud.plugin.apply(ctx)
      return () => {
        if (typeof cleanupReadAloud === 'function') cleanupReadAloud()
        if (typeof cleanupVoice === 'function') cleanupVoice()
      }
    },
  }
}

function makeForms(hotkey = 'ctrl+F8', overrides = {}) {
  // 两个组件各有一份配置：听写 8 个字段、朗读 2 个字段，命名空间互不相干。
  const { readAloudHotkey = '', defaultReadAloudHotkey = '', ...rest } = overrides
  const value = {
    hotkey,
    defaultHotkey: '',
    autoSend: false,
    autoSendDelay: 0,
    autoSendBusy: 'queue',
    triggerMode: 'toggle',
    holdMinMs: 200,
    silenceAutoStop: false,
    silenceMs: 2000,
    ...rest,
  }
  const readAloudValue = { hotkey: readAloudHotkey, defaultHotkey: defaultReadAloudHotkey }
  const formOf = (initial) => {
    const state = { ...initial }
    return {
      getSnapshot: () => ({ value: { ...state }, revision: 1 }),
      mutate: async (ops) => {
        for (const op of ops || []) state[op.path[0]] = op.value
        return true
      },
      subscribe: () => () => {},
    }
  }
  const form = formOf(value)
  const readAloudForm = formOf(readAloudValue)
  return {
    get: (ns) => (ns === 'include:voice-read-aloud' ? readAloudForm : form),
    describe: () => ({
      subscribe: () => () => {},
      ensure: async () => {},
      getSnapshot: () => ({
        view: {
          namespaces: [
            { ns: 'include:voice-hotkey', value: { ...value } },
            { ns: 'include:voice-read-aloud', value: { ...readAloudValue } },
          ],
        },
      }),
    }),
  }
}

function makeCtx(state) {
  const serviceEvents = []
  const slots = []
  const effects = []
  return {
    serviceEvents,
    slots,
    effects,
    ctx: {
      get: (name) => {
        if (name === 'remote.speech') return state.available ? { ok: true } : undefined
        // 朗读依赖：官方 read-aloud 包挂的服务；检测层可选读判定，
        // 通路用例直接把假服务对象放进来（引擎拿它当 remote.readAloud 用）。
        if (name === 'remote.readAloud') return state.readAloud || undefined
        if (name === 'remote.pluginManager') return state.remote && state.remote.pluginManager
        if (name === 'pluginNavigation') return state.navigation
        // 播放列表读数走客户端会话服务；未给桩时按“没有这个服务”降级。
        if (name === 'sessions') return state.sessions
        if (name === 'remote') return state.remote
        return undefined
      },
      on: (name, fn) => { if (name === 'internal/service') serviceEvents.push(fn); return () => {} },
      inject: (deps, cb) => {
        if (deps.includes('configForms')) {
          // 默认给一份已保存 Ctrl+F8 的档案，让已有用例继续测它们自己的对象；
          // 空串用例专门覆盖“未绑定”状态。
          return cb({ configForms: state.configForms === undefined ? makeForms() : state.configForms })
        }
        if (deps.includes('shortcuts')) {
          // 官方快捷键服务只在新版桌面外壳里存在；这里缺席意味着整段冲突
          // 探测保持沉默。
          if (!state.shortcuts) return undefined
          return cb({ shortcuts: state.shortcuts })
        }
        // 这里只跑 ['slots'] 与 ['configForms'] 两个注入；给 slots 一个记录器，
        // 方便检查注册结果。
        if (deps.includes('slots')) {
          // 自检用例要能模拟「座位服务根本不在」与「在但形状不对」两种页面。
          if (state.slotsService === false) return undefined
          if (state.slotsService === 'broken') return cb({ slots: {} })
          const sctx = { slots: {
            inject: (key, fn) => {
              const entry = { key }
              entry.registration = fn()
              entry.id = entry.registration && entry.registration.registration && entry.registration.registration.id
              slots.push(entry)
              return () => {
                const at = slots.indexOf(entry)
                if (at >= 0) slots.splice(at, 1)
              }
            },
            register: (registration, component) => ({ registration, component }),
          } }
          return cb(sctx)
        }
        return undefined
      },
      effect: (fn) => { const dispose = fn(); effects.push(dispose); return dispose },
    },
  }
}

const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms))
// 等排期的渲染与已解决的 promise 落定。
const flush = () => wait(10)

function pressMouse(mousedown, event) {
  let prevented = false
  const full = { ctrlKey: false, metaKey: false, altKey: false, shiftKey: false, ...event }
  for (const fn of mousedown) fn({ preventDefault: () => { prevented = true }, stopPropagation: () => {}, ...full })
  return prevented
}

function releaseMouse(mouseup, event) {
  let prevented = false
  for (const fn of mouseup) fn({ preventDefault: () => { prevented = true }, stopPropagation: () => {}, ...event })
  return prevented
}

function fireBlur(blur) {
  for (const fn of blur) fn()
}

function fireFocus(focus) {
  for (const fn of focus) fn()
}

function fireVisibility(documentListeners, state) {
  globalThis.document.visibilityState = state
  for (const fn of documentListeners) fn()
}

function pressContext(contextmenu) {
  let prevented = false
  for (const fn of contextmenu) fn({ preventDefault: () => { prevented = true }, stopPropagation: () => {} })
  return prevented
}

function pressKey(keydown, event) {
  let prevented = false
  const stop = () => {}
  const full = { ctrlKey: false, metaKey: false, altKey: false, shiftKey: false, code: '', ...event }
  if (full.code === '' && typeof full.key === 'string') {
    // 对齐浏览器行为：主键区数字上报 Digit1，字母上报 KeyD。
    if (/^[0-9]$/u.test(full.key)) full.code = 'Digit' + full.key
    else if (/^[a-z]$/iu.test(full.key)) full.code = 'Key' + full.key.toUpperCase()
    else if (/^F([1-9]|1[0-2])$/iu.test(full.key)) full.code = full.key.toUpperCase()
  }
  for (const fn of keydown) fn({ preventDefault: () => { prevented = true }, stopPropagation: stop, ...full })
  return prevented
}

function releaseKey(keyup, event) {
  let prevented = false
  const full = { ctrlKey: false, metaKey: false, altKey: false, shiftKey: false, code: '', ...event }
  if (full.code === '' && typeof full.key === 'string') {
    if (/^[0-9]$/u.test(full.key)) full.code = 'Digit' + full.key
    else if (/^[a-z]$/iu.test(full.key)) full.code = 'Key' + full.key.toUpperCase()
    else if (/^F([1-9]|1[0-2])$/iu.test(full.key)) full.code = full.key.toUpperCase()
  }
  for (const fn of keyup) fn({ preventDefault: () => { prevented = true }, stopPropagation: () => {}, ...full })
  return prevented
}

// 朗读通路测试共用：一段 1600 个 s16 样本（0.1s @16kHz）的静音帧，与一个
// currentTime 随真实时间前进的假 AudioContext（有 createBuffer/BufferSource）。
const READ_ALOUD_TEST_PCM = Buffer.from(new Uint8Array(3200)).toString('base64')
function makeFakeReadAloudAudio() {
  const started = []
  const stopped = []
  const closes = []
  const t0 = Date.now()
  const context = {
    state: 'running',
    destination: {},
    get currentTime() { return (Date.now() - t0) / 1000 },
    resume: async () => {},
    close: async () => { closes.push('close') },
    createBuffer: (channels, length, sampleRate) => ({
      length, sampleRate, duration: length / sampleRate, getChannelData: () => new Float32Array(length),
    }),
    createBufferSource: () => ({
      buffer: undefined,
      connect: () => {},
      start: (at) => { started.push(at) },
      stop: () => { stopped.push('stop') },
      addEventListener: () => {},
    }),
  }
  return { context, started, stopped, closes }
}

function check(name, condition, detail) {
  console.log((condition ? 'PASS ' : 'FAIL ') + name + (detail === undefined ? '' : ' — ' + detail))
  if (!condition) process.exitCode = 1
}

function findNode(node, predicate) {
  if (!node || typeof node !== 'object') return undefined
  if (Array.isArray(node)) {
    for (const child of node) {
      const hit = findNode(child, predicate)
      if (hit !== undefined) return hit
    }
    return undefined
  }
  if (predicate(node)) return node
  for (const child of node.children || []) {
    const hit = findNode(child, predicate)
    if (hit !== undefined) return hit
  }
  return undefined
}

// 时长行的「手动设置 / 选择档位」链接就贴在对应控件左边：按控件标签定位，
// 避免和键位行同名的「手动设置」按钮撞在一起，点到别的行。
function fieldLink(tree, label) {
  const holder = findNode(tree, (node) => node.props && node.props.style
    && node.props.style.display === 'inline-flex'
    && Array.isArray(node.children) && node.children.length === 2
    && node.children[0] && node.children[0].type === 'button'
    && node.children[1] && node.children[1].props
    && String(node.children[1].props['aria-label'] || '').indexOf(label) === 0)
  return holder === undefined ? undefined : holder.children[0]
}

const textOf = (node) => {
  if (typeof node === 'string') return node
  if (!node || typeof node !== 'object') return ''
  return (node.children || []).map(textOf).join('')
}

// 会话工具条上的键位徽标：外面套了一层 span（旁边还有「列表」按钮），
// 键位相关的断言都从里面那颗键盘按钮取属性。
const keyButtonOf = (tree) => findNode(tree, (node) => node && node.type === 'button'
  && String((node.props && node.props['aria-label']) || '').startsWith('语音快捷键'))

// 用 DSH 的 session 面挂载真实的输入框槽位。下面这小段 DOM 只模拟上游语音
// 条目和会话自带的编辑器。
function mountComposer({ made, applied, getPhase, setPhase, input, onSubmit, sessionId = 'session-1', decoy = false, dom = null }) {
  const clicks = []
  const focusCalls = []
  const order = []
  const submitted = []
  const enterEvents = []
  // decoy 模式：root 里排一个无关按钮（模拟附件移除），语音行里只放一个
  // 不在标签表里的按钮（'Discard recording' 不匹配 CANCEL 全词正则），
  // 用来逼出 cancelHoldTake 的“结构回退”路径，验证它不会点到行外按钮。
  const discard = {
    getAttribute: (name) => name === 'aria-label' ? 'Discard recording' : null,
    click: () => { clicks.push('cancel'); setPhase(null) },
  }
  const decoyBtn = {
    getAttribute: (name) => name === 'aria-label' ? '移除附件' : null,
    click: () => { clicks.push('decoy') },
  }
  const editor = {
    isConnected: true,
    contains: (target) => target === editor,
    getAttribute: (name) => name === 'contenteditable' ? 'true' : null,
    focus: () => { focusCalls.push(editor); order.push('focus'); if (dom) dom.activeElement = editor },
    dispatchEvent: (event) => { enterEvents.push(event) },
  }
  const rowButtons = () => (getPhase() === null ? [start] : [start, stop, cancel])
  const row = {
    getAttribute: (name) => name === 'data-voice-activity' ? getPhase() : null,
    querySelectorAll: (selector) => (selector === 'button[aria-label]' || selector === 'button')
      ? (decoy ? [discard] : rowButtons())
      : [],
  }
  const start = {
    getAttribute: (name) => name === 'aria-label' ? '开始录音' : null,
    click: () => { clicks.push('start'); order.push('start'); setPhase('recording') },
  }
  const stop = {
    getAttribute: (name) => name === 'aria-label' ? '停止并识别' : null,
    click: () => { clicks.push('stop') },
  }
  const cancel = {
    getAttribute: (name) => name === 'aria-label' ? '取消' : null,
    click: () => { clicks.push('cancel'); setPhase(null) },
  }
  start.closest = (selector) => selector === 'button' ? start : selector === '[data-voice-activity]' ? row : null
  stop.closest = (selector) => selector === 'button' ? stop : selector === '[data-voice-activity]' ? row : null
  cancel.closest = (selector) => selector === 'button' ? cancel : selector === '[data-voice-activity]' ? row : null
  const root = {
    querySelector: (selector) => {
      if (selector === '[data-composer-input]') return editor
      if (selector === '[data-voice-activity]') return getPhase() === null ? null : row
      return null
    },
    querySelectorAll: (selector) => {
      if (selector === 'button[aria-label]') {
        if (decoy) return [decoyBtn, ...(getPhase() === null ? [start] : [discard])]
        return getPhase() === null ? [start] : [start, stop, cancel]
      }
      if (selector === '[data-composer-input][contenteditable="true"]') return editor.isConnected ? [editor] : []
      return []
    },
  }
  const anchor = { parentElement: root, querySelector: () => null }
  const entry = applied.slots.find((slot) => slot.id === 'voice-hotkey-badge')
  const tree = made.render(entry.registration.component, {
    sessionId,
    useInput: (selector) => selector(input),
    inputActions: { submit: () => { submitted.push(input.draft); if (onSubmit) onSubmit() } },
  })
  keyButtonOf(tree).props.ref.current = anchor
  return { clicks, focusCalls, order, submitted, enterEvents, editor, root, row, start, stop, cancel, anchor }
}

function clickDom(listeners, target) {
  for (const fn of listeners) fn({ target })
}

const VOICE_BUNDLE = '@deepseek-ai/dsh-experimental-voice-input-bundle'
const OURS = '@shuning0128/dsh-voice-hotkey'

// ---- Case 1: 依赖存在 ----
{
  const state = { available: true }
  const { doc, win, keydown } = makeDom()
  const made = makeReact()
  const plugin = load({ React: made.React, doc, win })
  const { ctx, serviceEvents, slots } = makeCtx(state)
  plugin.apply(ctx)
  check('apply() with dependency does not throw',
    win.__voiceHotkey && win.__voiceHotkey.mode === 'default',
    win.__voiceHotkey && win.__voiceHotkey.mode)
  // 7 个座位：语音半 5 个（配置卡、激活提示、详情页角标、输入区徽标、输入框提示），
  // 朗读半 2 个（详情页角标、朗读目标探针）。
  check('ten slots registered', slots.length === 10, 'slots=' + slots.map((s) => s.key).join(','))
  const prevented = pressKey(keydown, { key: 'F8', ctrlKey: true, metaKey: false, altKey: false, shiftKey: false })
  check('ctrl+F8 consumed while the dictation UI is present', prevented === true)
  check('title marker carries no -nodep suffix', doc.title.includes('·voice:') && !doc.title.includes('-nodep'), doc.title)
  check('window.__voiceHotkey.dependency is true', win.__voiceHotkey && win.__voiceHotkey.dependency === true, JSON.stringify(win.__voiceHotkey && win.__voiceHotkey.dependency))
  check('each half subscribes to the service event once', serviceEvents.length === 2, String(serviceEvents.length))
  const badgeEntry = slots.find((s) => s.id === 'voice-hotkey-badge')
  const readyBadge = badgeEntry === undefined ? null : made.render(badgeEntry.registration.component, {})
  check('keyed composer badge opens this plugin page when dictation is fine', (() => {
    const opened = []
    state.navigation = { openBundle: (name) => opened.push(name), openList: () => opened.push('list') }
    const keyButton = keyButtonOf(readyBadge)
    if (keyButton && typeof keyButton.props.onClick === 'function') keyButton.props.onClick()
    return JSON.stringify(opened) === JSON.stringify([OURS])
  })())
}

// ---- Case 2: 依赖缺失 ----
{
  const state = { available: false }
  const { doc, win, keydown } = makeDom()
  const madeA = makeReact()
  const plugin = load({ React: madeA.React, doc, win })
  const { ctx, slots, serviceEvents } = makeCtx(state)
  plugin.apply(ctx)
  await wait(250)
  const prevented = pressKey(keydown, { key: 'F8', ctrlKey: true, metaKey: false, altKey: false, shiftKey: false })
  check('ctrl+F8 is left to the browser while dictation is missing', prevented === false)
  const hintEntry = slots.find((s) => s.id === 'voice-hotkey-hint')
  check('composer hint slot registered', hintEntry !== undefined)
  const render = madeA.render
  const hintTree = hintEntry === undefined ? null : render(hintEntry.registration.component, {})
  check('composer hint explains the missing plugin', textOf(hintTree).includes('快捷键暂不可用'), textOf(hintTree))
  check('title marker carries -nodep', doc.title.includes('-nodep'), doc.title)
  check('window.__voiceHotkey.dependency is false', win.__voiceHotkey && win.__voiceHotkey.dependency === false)
  state.available = true
  for (const fn of serviceEvents) fn('remote.speech', { ok: true })
  const afterRecovery = hintEntry === undefined ? null : render(hintEntry.registration.component, {})
  check('composer hint goes away when the plugin returns', afterRecovery === null, String(afterRecovery))
}

// ---- Case 3: 词典跟随显示语言 ----
{
  const state = { available: false }
  const { doc, win, keydown } = makeDom()
  const plugin = load({ React: makeReact().React, doc, win })
  const { ctx, serviceEvents } = makeCtx(state)
  plugin.apply(ctx)
  await wait(250)
  state.available = true
  for (const fn of serviceEvents) fn('remote.speech', { ok: true })
  const prevented = pressKey(keydown, { key: 'F8', ctrlKey: true, metaKey: false, altKey: false, shiftKey: false })
  check('ctrl+F8 works again after the dependency appears', prevented === true)
  check('title marker loses -nodep after recovery', !doc.title.includes('-nodep'), doc.title)
  check('monitor settled before reporting', win.__voiceHotkey.dependencyState.settled === true, JSON.stringify(win.__voiceHotkey.dependencyState))
  check('a different service name does not clear -nodep', (() => {
    state.available = false
    for (const fn of serviceEvents) fn('someOtherService', { ok: true })
    return win.__voiceHotkey.dependency === true
  })(), doc.title)
}

// ---- Case 4: 激活弹窗先等待，再按真实状态说话 ----
{
  const state = { available: false, remote: undefined, configForms: makeForms('ctrl+F8') }
  const { doc, win } = makeDom()
  const { React, render } = makeReact()
  const plugin = load({ React, doc, win })
  const { ctx, slots, serviceEvents } = makeCtx(state)
  plugin.apply(ctx)
  const entry = slots.find((s) => s.key === 'plugins.bundle.activation')
  const Component = entry.registration.component
  const dismissed = []
  const opened = []
  const dialog = () => render(Component, {
    packageName: OURS,
    onDismiss: () => dismissed.push(1),
    onOpenDetails: () => opened.push(1),
  })

  check('activation dialog stays silent while the probe is pending', dialog() === null)
  await wait(250)
  const unknownTree = dialog()
  check('activation dialog appears once the probe settles as missing', unknownTree !== null)
  const dialogNode = findNode(unknownTree, (node) => node.props && node.props.role === 'dialog')
  check('dialog node carries role="dialog" and aria-modal', dialogNode !== undefined && dialogNode.props['aria-modal'] === 'true')
  check('dialog without plugin-manager access falls back to the generic wording',
    textOf(unknownTree).includes('无法确认语音插件状态'), textOf(unknownTree))
  const dismissButton = findNode(unknownTree, (node) => node.props && typeof node.props.onClick === 'function' && textOf(node) === '稍后')
  check('dialog offers 稍后', dismissButton !== undefined)
  const openButton = findNode(unknownTree, (node) => node.props && typeof node.props.onClick === 'function' && textOf(node) === '打开插件列表')
  check('dialog offers 打开插件列表 when the slot passes it', openButton !== undefined)
  if (openButton) openButton.props.onClick()
  check('打开插件列表 calls onOpenDetails', opened.length === 1)
  dismissButton.props.onClick()
  await flush()
  check('稍后 closes the dialog and calls onDismiss', dismissed.length === 1 && dialog() === null)

  state.available = true
  for (const fn of serviceEvents) fn('remote.speech', { ok: true })
  check('activation dialog disappears once the dependency appears', dialog() === null)
}

// ---- Case 5: 未安装 与 已安装但被停用 ----
async function dialogText(bundleRow) {
  const state = {
    available: false,
    remote: {
      pluginManager: {
        async listBundles() { return { ok: true, value: bundleRow === undefined ? [] : [bundleRow] } },
        async setBundleEnabled() { return { ok: true, value: { changed: true, application: 'applied' } } },
      },
    },
  }
  const { doc, win } = makeDom()
  const { React, render } = makeReact()
  const plugin = load({ React, doc, win })
  const { ctx, slots } = makeCtx(state)
  plugin.apply(ctx)
  const entry = slots.find((s) => s.key === 'plugins.bundle.activation')
  const Component = entry.registration.component
  await wait(250)
  render(Component, { packageName: OURS, onDismiss: () => {}, onOpenDetails: () => {} })
  // 状态查询异步落地；它里面的 setState 会排一次重渲染。
  await flush()
  return textOf(render(Component, { packageName: OURS, onDismiss: () => {}, onOpenDetails: () => {} }))
}

{
  const notInstalled = await dialogText({ name: VOICE_BUNDLE, installed: false, availability: 'missing', enabled: false })
  const shippedOff = await dialogText({ name: VOICE_BUNDLE, installed: false, availability: 'installation', enabled: false })
  check('shipped but off (installed:false) still counts as installed-and-off', shippedOff.includes('是否启用「语音输入」插件'), shippedOff)
  check('not installed -> asks for a manual install, showing the spec',
    notInstalled.includes('请复制下方包名，在「插件 → 添加插件」中安装')
      && notInstalled.includes('@deepseek-ai/dsh-experimental-voice-input-bundle'),
    notInstalled)
  const installedOff = await dialogText({ name: VOICE_BUNDLE, installed: true, availability: 'profile', enabled: false })
  check('installed but off -> tells the user to enable it', installedOff.includes('是否启用「语音输入」插件'), installedOff)
  const unknownRow = await dialogText(undefined)
  check('bundle not listed -> generic wording', unknownRow.includes('无法确认语音插件状态'), unknownRow)
}

// ---- Case 5b: 输入框提示承载同一组动作 ----
async function hintTree(bundleRow, click) {
  const calls = []
  const state = {
    available: false,
    remote: {
      pluginManager: {
        async listBundles() { return { ok: true, value: bundleRow === undefined ? [] : [bundleRow] } },
        async setBundleEnabled(name, enabled) { calls.push([name, enabled]); return { ok: true, value: {} } },
      },
    },
  }
  const { doc, win, keydown } = makeDom()
  const { React, render } = makeReact()
  const plugin = load({ React, doc, win })
  const { ctx, slots } = makeCtx(state)
  plugin.apply(ctx)
  const entry = slots.find((s) => s.id === 'voice-hotkey-hint')
  await wait(250)
  pressKey(keydown, { key: 'F8', ctrlKey: true, metaKey: false, altKey: false, shiftKey: false })
  render(entry.registration.component, {})
  await flush()
  let tree = render(entry.registration.component, {})
  if (click !== undefined) {
    const target = findNode(tree, (node) => (node.type === 'button' || node.role === 'button') && textOf(node) === click)
    if (target && typeof target.props.onClick === 'function') target.props.onClick()
    await flush()
    tree = render(entry.registration.component, {})
  }
  return { text: textOf(tree), calls }
}

{
  const off = await hintTree({ name: VOICE_BUNDLE, installed: true, availability: 'profile', enabled: false })
  check('composer hint offers 启用 when the plugin is off', off.text.includes('启用'), off.text)
  const clicked = await hintTree({ name: VOICE_BUNDLE, installed: true, availability: 'profile', enabled: false }, '启用')
  check('composer hint enable button switches the bundle on',
    JSON.stringify(clicked.calls) === JSON.stringify([[VOICE_BUNDLE, true]]), JSON.stringify(clicked.calls))
  const missing = await hintTree({ name: VOICE_BUNDLE, installed: false, availability: 'missing', enabled: false })
  check('composer hint sends the missing case to the plugin list', missing.text.includes('打开插件'), missing.text)
}

// ---- Case 6: 详情角标只代表本 bundle ----
{
  const state = { available: false, configForms: makeForms('ctrl+F8') }
  const { doc, win } = makeDom()
  const { React, render } = makeReact()
  const plugin = load({ React, doc, win })
  const { ctx, slots, serviceEvents } = makeCtx(state)
  plugin.apply(ctx)
  const entry = slots.find((s) => s.key === 'plugins.detail.badge')
  const Component = entry.registration.component
  const badge = (subject) => render(Component, { subject })
  await wait(250)
  check('badge says the voice plugin is off on this bundle page', JSON.stringify(badge({ kind: 'bundle', pkg: { name: OURS } })).includes('语音插件未启用'))
  check('badge stays out of another bundle page', badge({ kind: 'bundle', pkg: { name: 'some-other-bundle' } }) === null)
  check('badge stays out of a row page', badge({ kind: 'row', pkg: { name: OURS }, row: { rowId: 'voice-hotkey' } }) === null)
  const badgeEntry = slots.find((s) => s.id === 'voice-hotkey-badge')
  check('composer badge registered', badgeEntry !== undefined)
  const badgeTree = badgeEntry === undefined ? null : render(badgeEntry.registration.component, {})
  const badgeButton = keyButtonOf(badgeTree)
  const badgeProps = badgeButton === undefined ? {} : badgeButton.props
  check('composer badge is an icon button that names the key',
    badgeButton !== undefined && String(badgeProps['aria-label']).includes('Ctrl+F8'),
    String(badgeProps['aria-label']))
  check('composer badge shows no bare key text', textOf(badgeTree) === '', textOf(badgeTree))
  check('composer badge asks for the plugin while it is missing',
    badgeButton !== undefined && String(badgeProps.title).includes('快捷键暂不可用'),
    String(badgeProps.title))
  check('red composer badge opens the voice plugin page instead', (() => {
    const opened = []
    state.navigation = { openBundle: (name) => opened.push(name), openList: () => opened.push('list') }
    badgeProps.onClick()
    return JSON.stringify(opened) === JSON.stringify([VOICE_BUNDLE])
  })())
  state.available = true
  for (const fn of serviceEvents) fn('remote.speech', { ok: true })
  check('badge disappears once the voice plugin is back', badge({ kind: 'bundle', pkg: { name: OURS } }) === null)
}


// ---- Case 7: “已停用”弹窗能把语音插件打开 ----
async function openOffDialog(answer) {
  const calls = []
  const state = {
    available: false,
    remote: {
      pluginManager: {
        async listBundles() {
          return { ok: true, value: [{ name: VOICE_BUNDLE, installed: true, availability: 'installed', enabled: false }] }
        },
        async setBundleEnabled(name, enabled) {
          calls.push([name, enabled])
          return answer
        },
      },
    },
  }
  const { doc, win } = makeDom()
  const { React, render } = makeReact()
  const plugin = load({ React, doc, win })
  const { ctx, slots } = makeCtx(state)
  plugin.apply(ctx)
  const Component = slots.find((s) => s.key === 'plugins.bundle.activation').registration.component
  await wait(250)
  const show = () => render(Component, { packageName: OURS, onDismiss: () => {}, onOpenDetails: () => {} })
  show()
  await flush()
  return { calls, tree: show(), show }
}

{
  const ok = await openOffDialog({ ok: true, value: { changed: true, application: 'applied' } })
  const enableButton = findNode(ok.tree, (node) => node.props && typeof node.props.onClick === 'function' && textOf(node) === '启用')
  check('off dialog offers an enable button', enableButton !== undefined, textOf(ok.tree))
  if (enableButton) enableButton.props.onClick()
  await flush()
  check('enable button asks the plugin manager to switch the bundle on',
    ok.calls.length === 1 && ok.calls[0][0] === VOICE_BUNDLE && ok.calls[0][1] === true, JSON.stringify(ok.calls))

  const dismissButton = findNode(ok.tree, (node) => node.props && typeof node.props.onClick === 'function' && textOf(node) === '稍后')
  check('off dialog offers a defer button labelled 稍后', dismissButton !== undefined, textOf(ok.tree))
  const closeX = findNode(ok.tree, (node) => node.props && node.props['aria-label'] === '关闭')
  check('dialog card carries a close X', closeX !== undefined, textOf(ok.tree))

  const bad = await openOffDialog({ ok: false, error: { message: 'no permission' } })
  const badButton = findNode(bad.tree, (node) => node.props && typeof node.props.onClick === 'function' && textOf(node) === '启用')
  if (badButton) badButton.props.onClick()
  await flush()
  const afterFailure = bad.show()
  check('a refused enable explains itself in the dialog',
    textOf(afterFailure).includes('启用失败：no permission'), textOf(afterFailure))
}

// ---- Case 8: “未安装”弹窗给出包名 ----
{
  const state = { available: false, remote: { pluginManager: { listBundles: async () => ({ ok: true, value: [
    { name: VOICE_BUNDLE, installed: false, availability: 'missing', enabled: false },
  ] }) } } }
  const { doc, win, clipboard } = makeDom()
  const { React, render } = makeReact()
  const plugin = load({ React, doc, win })
  const { ctx, slots } = makeCtx(state)
  plugin.apply(ctx)
  const Component = slots.find((s) => s.key === 'plugins.bundle.activation').registration.component
  await wait(250)
  let opened = 0
  const show = () => render(Component, { packageName: OURS, onDismiss: () => {}, onOpenDetails: () => { opened += 1 } })
  show(); await flush()
  const tree = show()
  const copyButton = findNode(tree, (node) => node.props && typeof node.props.onClick === 'function' && textOf(node) === VOICE_BUNDLE)
  check('missing dialog makes the spec a click-to-copy link', copyButton !== undefined, textOf(tree))
  if (copyButton) copyButton.props.onClick()
  await flush()
  check('clicking the spec puts it on the clipboard',
    clipboard.length === 1 && clipboard[0] === VOICE_BUNDLE, JSON.stringify(clipboard))
  check('copying stays in the dialog instead of navigating', opened === 0, String(opened))
  check('the link confirms the copy', textOf(show()).includes('已复制'), textOf(show()))
  check('missing dialog keeps only a defer button',
    textOf(tree).includes('稍后') && !textOf(tree).includes('打开插件列表'), textOf(tree))
  check('missing dialog says to paste the name into 插件 → 添加插件',
    textOf(tree).includes('请复制下方包名，在「插件 → 添加插件」中安装'), textOf(tree))
}

// ---- Case 9: 键位范围规则 ----
for (const scenario of [
  { hotkey: 'ctrl+ArrowUp', press: { key: 'ArrowUp', ctrlKey: true }, expect: true, name: 'named key with ctrl works' },
  { hotkey: 'ctrl+ArrowUp', press: { key: 'ArrowUp', ctrlKey: false }, expect: false, name: 'named key alone is ignored' },
  { hotkey: 'ctrl+PageDown', press: { key: 'PageDown', ctrlKey: true }, expect: true, name: 'PageDown alias works' },
  { hotkey: 'ctrl+space', press: { key: ' ', ctrlKey: true }, expect: true, name: 'space with ctrl works' },
  { hotkey: 'space', press: { key: ' ' }, expect: null, name: 'bare space is rejected' },
  { hotkey: 'd', press: { key: 'd' }, expect: null, name: 'bare letter is rejected' },
  { hotkey: '/', press: { key: '/' }, expect: null, name: 'bare symbol is rejected' },
  { hotkey: 'shift+/', press: { key: '?', shiftKey: true }, expect: null, name: 'shift-only symbol is rejected' },
  { hotkey: 'ctrl+/', press: { key: '/', ctrlKey: true }, expect: true, name: 'ctrl+symbol works' },
  // 主键区的「+」本身就是 Shift 后的字符：真实事件一定带 shiftKey，
  // 所以写法里没写 shift 时也要按「基础键 + shift」解析，否则永远不触发。
  { hotkey: 'ctrl++', press: { key: '+', code: 'Equal', ctrlKey: true, shiftKey: true }, expect: true, name: 'ctrl++ addresses the main-row plus', label: 'Ctrl+Shift+=' },
  { hotkey: 'ctrl+plus', press: { key: '+', code: 'Equal', ctrlKey: true, shiftKey: true }, expect: true, name: 'ctrl+plus is an alias for the main-row plus', label: 'Ctrl+Shift+=' },
  { hotkey: 'ctrl+', press: { key: '+', code: 'Equal', ctrlKey: true, shiftKey: true }, expect: false, name: 'a lone trailing plus is an error, not ctrl+plus', label: '配置无效' },
  // 方向键的 left/right 曾经被鼠标别名抢走，手写 ctrl+left 变成 Ctrl+Mouse1。
  { hotkey: 'ctrl+left', press: { key: 'ArrowLeft', code: 'ArrowLeft', ctrlKey: true }, expect: true, name: 'ctrl+left is the left arrow', label: 'Ctrl+←' },
  { hotkey: 'ctrl+left', press: { key: 'ArrowRight', code: 'ArrowRight', ctrlKey: true }, expect: false, name: 'the right arrow does not fire the left arrow' },
  { hotkey: 'ctrl+right', press: { key: 'ArrowRight', code: 'ArrowRight', ctrlKey: true }, expect: true, name: 'ctrl+right is the right arrow', label: 'Ctrl+→' },
  // 手写 shift+数字：浏览器报的是 Shift 后的符号，反查不到就永远不触发。
  { hotkey: 'ctrl+shift+1', press: { key: '!', code: 'Digit1', ctrlKey: true, shiftKey: true }, expect: true, name: 'ctrl+shift+1 matches the shifted digit', label: 'Ctrl+Shift+1' },
  { hotkey: 'ctrl+shift+1', press: { key: '1', code: 'Digit1', ctrlKey: true }, expect: false, name: 'plain 1 does not fire ctrl+shift+1' },
  { hotkey: 'ctrl+a+b', press: { key: 'a', ctrlKey: true }, expect: null, name: 'two non-modifier keys are rejected' },
  { hotkey: 'ctrl+shift+/', press: { key: '?', ctrlKey: true, shiftKey: true }, expect: true, name: 'ctrl+shift+symbol matches the shifted character' },
  { hotkey: 'F13', press: { key: 'F13' }, expect: null, name: 'F13 is rejected' },
  { hotkey: 'F14', press: { key: 'F14' }, expect: null, name: 'F14 is rejected' },
  { hotkey: 'ctrl+F24', press: { key: 'F24', ctrlKey: true }, expect: null, name: 'ctrl+F24 is rejected' },
  { hotkey: 'F12', press: { key: 'F12' }, expect: null, name: 'F12 alone is rejected now' },
  { hotkey: 'ctrl+F12', press: { key: 'F12', ctrlKey: true }, expect: true, name: 'ctrl+F12 works' },
]) {
  const state = { available: true, configForms: makeForms(scenario.hotkey) }
  const { doc, win, keydown } = makeDom()
  const made = makeReact()
  const plugin = load({ React: made.React, doc, win })
  const { ctx } = makeCtx(state)
  plugin.apply(ctx)
  const prevented = pressKey(keydown, { metaKey: false, altKey: false, shiftKey: false, ...scenario.press })
  if (scenario.expect === null) {
    // 存进去的组合不合法 -> 清掉旧绑定，也不会吞键。
    check(scenario.name, win.__voiceHotkey.hotkey === '配置无效' && prevented === false, win.__voiceHotkey.hotkey)
  } else {
    check(scenario.name, prevented === scenario.expect, 'prevented=' + prevented + ' label=' + win.__voiceHotkey.hotkey)
  }
}

// 小键盘键位按 event.code 匹配，NumLock 开关状态不再影响结果。
for (const scenario of [
  { hotkey: 'ctrl+num1', press: { key: '1', code: 'Numpad1', ctrlKey: true }, expect: true, name: 'ctrl+numpad1 works', label: 'Ctrl+Num1' },
  { hotkey: 'ctrl+num1', press: { key: '1', code: 'Digit1', ctrlKey: true }, expect: false, name: 'main-row 1 does not fire a numpad binding' },
  { hotkey: 'ctrl+numenter', press: { key: 'Enter', code: 'NumpadEnter', ctrlKey: true }, expect: true, name: 'ctrl+numpad Enter works', label: 'Ctrl+NumEnter' },
  { hotkey: 'ctrl+numenter', press: { key: 'Enter', code: 'Enter', ctrlKey: true }, expect: false, name: 'main-row Enter does not fire numpad Enter' },
  { hotkey: 'ctrl+Enter', press: { key: 'Enter', code: 'NumpadEnter', ctrlKey: true }, expect: false, name: 'numpad Enter does not fire main-row Enter' },
  { hotkey: 'ctrl+numequal', press: { key: '=', code: 'NumpadEqual', ctrlKey: true }, expect: true, name: 'ctrl+numpad equals works', label: 'Ctrl+Num=' },
  { hotkey: 'ctrl+numequal', press: { key: '=', code: 'Equal', ctrlKey: true }, expect: false, name: 'main-row equals does not fire numpad equals' },
  { hotkey: 'ctrl+1', press: { key: '1', code: 'Numpad1', ctrlKey: true }, expect: false, name: 'numpad 1 does not fire a main-row binding' },
  { hotkey: 'ctrl+num+', press: { key: '+', code: 'NumpadAdd', ctrlKey: true }, expect: true, name: 'ctrl+num+ works', label: 'Ctrl+Num+' },
  { hotkey: 'ctrl+numcomma', press: { key: ',', code: 'NumpadComma', ctrlKey: true }, expect: true, name: 'ctrl+numpad comma works', label: 'Ctrl+Num,' },
  { hotkey: 'ctrl+shift+num1', press: { key: '1', code: 'Numpad1', ctrlKey: true, shiftKey: true }, expect: true, name: 'ctrl+shift+numpad1 works', label: 'Ctrl+Shift+Num1' },
  { hotkey: 'ctrl+shift+num1', press: { key: '1', code: 'Digit1', ctrlKey: true, shiftKey: true }, expect: false, name: 'shifted main-row 1 does not fire a numpad binding' },
  { hotkey: 'ctrl+alt+numdiv', press: { key: '/', code: 'NumpadDivide', ctrlKey: true, altKey: true }, expect: true, name: 'ctrl+alt+numpad divide works', label: 'Ctrl+Alt+Num/' },
  { hotkey: 'ctrl+numcomma', press: { key: ',', code: 'Comma', ctrlKey: true }, expect: false, name: 'main-row comma does not fire numpad comma' },
  { hotkey: 'ctrl+,', press: { key: ',', code: 'NumpadComma', ctrlKey: true }, expect: false, name: 'numpad comma does not fire main-row comma' },
]) {
  const state = { available: true, configForms: makeForms(scenario.hotkey) }
  const { doc, win, keydown } = makeDom()
  const made = makeReact()
  const plugin = load({ React: made.React, doc, win })
  plugin.apply(makeCtx(state).ctx)
  const prevented = pressKey(keydown, scenario.press)
  check(scenario.name, prevented === scenario.expect && (scenario.label === undefined || win.__voiceHotkey.hotkey === scenario.label),
    'prevented=' + prevented + ' label=' + win.__voiceHotkey.hotkey)
}

// 鼠标侧键是独立的输入来源，走同一套闸门。
for (const scenario of [
  { hotkey: 'ctrl+mouse4', press: { button: 3, ctrlKey: true }, expect: true, name: 'ctrl+mouse4 works', label: 'Ctrl+鼠标下侧键' },
  { hotkey: 'ctrl+mouse4', press: { button: 0, ctrlKey: true }, expect: false, name: 'left click does not fire ctrl+mouse4' },
  { hotkey: 'mouse4', press: { button: 3 }, expect: true, name: 'bare side button works', label: '鼠标下侧键' },
  { hotkey: 'mouse5', press: { button: 4 }, expect: true, name: 'bare forward button works', label: '鼠标上侧键' },
  { hotkey: 'mouse3', press: { button: 2 }, expect: true, name: 'desktop bare right button works', label: '鼠标右键' },
  // 鼠标别名只剩 middle/back/forward：left/right 归方向键（见上面的键盘用例）。
  { hotkey: 'ctrl+left', press: { button: 0, ctrlKey: true }, expect: false, name: 'the left arrow binding does not swallow the left click' },
  { hotkey: 'mouse3', press: { button: 0 }, expect: false, name: 'left click does not fire bare mouse3' },
  { hotkey: 'mouse2', press: { button: 1 }, expect: null, name: 'bare middle button is rejected' },
  { hotkey: 'mouse1', press: { button: 0 }, expect: null, name: 'bare left click is rejected' },
  { hotkey: 'ctrl+back', press: { button: 3, ctrlKey: true }, expect: true, name: 'back alias works', label: 'Ctrl+鼠标下侧键' },
  { hotkey: 'ctrl+mouse2', press: { button: 1, ctrlKey: true }, expect: true, name: 'middle click works', label: 'Ctrl+鼠标中键（滚轮）' },
  { hotkey: 'ctrl+F8', press: { button: 3, ctrlKey: true }, expect: false, name: 'keyboard binding ignores mouse events' },
]) {
  const state = { available: true, configForms: makeForms(scenario.hotkey) }
  const { doc, win, keydown, mousedown } = makeDom()
  const made = makeReact()
  const plugin = load({ React: made.React, doc, win })
  plugin.apply(makeCtx(state).ctx)
  const removed = pressKey(keydown, { key: 'F8', ctrlKey: true, ...(scenario.keyEvent || {}) })
  const prevented = pressMouse(mousedown, scenario.press)
  if (scenario.expect === null) {
    check(scenario.name, win.__voiceHotkey.hotkey === '配置无效' && prevented === false, win.__voiceHotkey.hotkey)
  } else {
    check(scenario.name, prevented === scenario.expect && (scenario.label === undefined || win.__voiceHotkey.hotkey === scenario.label),
      'prevented=' + prevented + ' key=' + removed + ' label=' + win.__voiceHotkey.hotkey)
  }
}

// 网页版不再自己维护浏览器保留键位清单：解析层照常接受组合，能不能保存由
// 官方目录判定。这些用例钉住“解析/处理”这一半。
globalThis.location = { protocol: 'https:' }
for (const scenario of [
  { hotkey: 'ctrl+w', press: { key: 'w', ctrlKey: true }, name: 'web accepts ctrl+w for official review' },
  { hotkey: 'ctrl+t', press: { key: 't', ctrlKey: true }, name: 'web accepts ctrl+t for official review' },
  { hotkey: 'ctrl+Tab', press: { key: 'Tab', code: 'Tab', ctrlKey: true }, name: 'web accepts ctrl+tab for official review' },
  { hotkey: 'ctrl+F5', press: { key: 'F5', code: 'F5', ctrlKey: true }, name: 'web accepts ctrl+F5 for official review' },
  { hotkey: 'alt+F4', press: { key: 'F4', code: 'F4', altKey: true }, name: 'web accepts alt+F4 for official review' },
  { hotkey: 'mouse3', press: { button: 2 }, expect: null, name: 'web rejects bare right button' },
  { hotkey: 'ctrl+mouse3', press: { button: 2, ctrlKey: true }, mouse: true, expect: true, name: 'web keeps ctrl+mouse3', label: 'Ctrl+Mouse3' },
  { hotkey: 'ctrl+shift+d', press: { key: 'D', ctrlKey: true, shiftKey: true }, expect: true, name: 'web keeps ordinary combos' },
  { hotkey: 'ctrl+num5', press: { key: '5', code: 'Numpad5', ctrlKey: true }, expect: true, name: 'web keeps numpad combos' },
]) {
  const state = { available: true, configForms: makeForms(scenario.hotkey) }
  const { doc, win, keydown, mousedown } = makeDom()
  const made = makeReact()
  const plugin = load({ React: made.React, doc, win })
  plugin.apply(makeCtx(state).ctx)
  const prevented = scenario.mouse
    ? pressMouse(mousedown, scenario.press)
    : pressKey(keydown, scenario.press)
  if (scenario.expect === null) {
    check(scenario.name, win.__voiceHotkey.hotkey === '配置无效' && prevented === false, win.__voiceHotkey.hotkey)
  } else {
    check(scenario.name, prevented === true, 'prevented=' + prevented + ' label=' + win.__voiceHotkey.hotkey)
  }
}
// 网页版的默认是「不绑定」：没有存过值时不占任何键。
{
  const state = { available: true, configForms: makeForms('') }
  const { doc, win, keydown } = makeDom()
  const made = makeReact()
  const plugin = load({ React: made.React, doc, win })
  plugin.apply(makeCtx(state).ctx)
  const prevented = pressKey(keydown, { key: 'F8', ctrlKey: true })
  check('web default is unbound', win.__voiceHotkey.hotkey === '未绑定' && prevented === false, win.__voiceHotkey.hotkey)
}

delete globalThis.location

// 桌面端也不再给默认键位：留空就是未绑定，按什么都不响应。
{
  const state = { available: true, configForms: makeForms('') }
  const { doc, win, keydown } = makeDom()
  const made = makeReact()
  const plugin = load({ React: made.React, doc, win })
  plugin.apply(makeCtx(state).ctx)
  const prevented = pressKey(keydown, { key: 'F8', ctrlKey: true })
  check('desktop default is unbound too', win.__voiceHotkey.hotkey === '未绑定' && prevented === false, win.__voiceHotkey.hotkey)
}

// ---- 右键热键与 contextmenu：真的消费了这次右键才吞菜单，缺依赖时照常弹 ----
{
  const state = { available: true, configForms: makeForms('mouse3') }
  const { doc, win, mousedown, contextmenu } = makeDom()
  const made = makeReact()
  const plugin = load({ React: made.React, doc, win })
  plugin.apply(makeCtx(state).ctx)
  const clickPrevented = pressMouse(mousedown, { button: 2 })
  const menuPrevented = pressContext(contextmenu)
  check('right-click hotkey runs and suppresses the context menu',
    clickPrevented === true && menuPrevented === true,
    'mousedown=' + clickPrevented + ' contextmenu=' + menuPrevented)
}
{
  const state = { available: false, configForms: makeForms('mouse3') }
  const { doc, win, mousedown, contextmenu } = makeDom()
  const made = makeReact()
  const plugin = load({ React: made.React, doc, win })
  plugin.apply(makeCtx(state).ctx)
  const clickPrevented = pressMouse(mousedown, { button: 2 })
  const menuPrevented = pressContext(contextmenu)
  check('missing dependency keeps the context menu',
    clickPrevented === false && menuPrevented === false,
    'mousedown=' + clickPrevented + ' contextmenu=' + menuPrevented)
}
{
  const state = { available: true, configForms: makeForms('ctrl+F8') }
  const { doc, win, keydown, mousedown, contextmenu } = makeDom()
  const made = makeReact()
  const plugin = load({ React: made.React, doc, win })
  plugin.apply(makeCtx(state).ctx)
  // 键盘热键触发不该影响右键菜单（suppress 标志只认 mouse 事件）。
  pressKey(keydown, { key: 'F8', ctrlKey: true })
  const menuPrevented = pressContext(contextmenu)
  const rightOnKeyboardBinding = pressMouse(mousedown, { button: 3 })
  check('keyboard hotkey does not swallow the context menu', menuPrevented === false && rightOnKeyboardBinding === false,
    'contextmenu=' + menuPrevented + ' mouse4=' + rightOnKeyboardBinding)
}


// ---- Case 10: 未绑定键位时的启用提示（只说明，不放录制框） ----
{
  const forms = makeForms('')
  const saved = []
  const underlying = forms.get()
  underlying.mutate = async (ops) => { saved.push(ops[0].value); return true }
  const { doc, win } = makeDom()
  const { React, render } = makeReact()
  const plugin = load({ React, doc, win })
  const { ctx, slots } = makeCtx({ available: true, configForms: forms })
  plugin.apply(ctx)
  await wait(250)
  const entry = slots.find((s) => s.key === 'plugins.bundle.activation')
  const Component = entry.registration.component
  const dismissed = []
  const show = () => render(Component, { packageName: OURS, onDismiss: () => dismissed.push(1), onOpenDetails: () => {} })
  const tree = show()
  const text = textOf(tree)
  check('unbound shows the setup notice', text.includes('语音输入还没设快捷键'), text.slice(0, 80))
  check('the notice names the row to configure', text.includes('「语音输入快捷键」那一行'), text.slice(0, 220))
  check('the notice points read-aloud at its own row', text.includes('「语音朗读快捷键」'), text.slice(0, 280))
  check('the notice has no capture field', findNode(tree, (node) => node.props && node.props['aria-label'] === '快捷键录制框') === undefined)
  check('the notice has no save button', findNode(tree, (node) => node.props && typeof node.props.onClick === 'function' && textOf(node) === '保存') === undefined)
  const ack = findNode(tree, (node) => node.props && typeof node.props.onClick === 'function' && textOf(node) === '知道了')
  check('the notice has a single acknowledgement', ack !== undefined)
  if (ack) {
    ack.props.onClick()
    await flush()
    check('acknowledging closes the notice', show() === null && dismissed.length === 1)
  }
  check('the notice never writes config', saved.length === 0, JSON.stringify(saved))
}


// ---- Case 11: 设为默认 + 恢复默认读这个值 ----
{
  const state = { hotkey: 'ctrl+F8', defaultHotkey: '' }
  const forms = {
    get: () => ({
      getSnapshot: () => ({ value: { hotkey: state.hotkey, defaultHotkey: state.defaultHotkey }, revision: 1 }),
      mutate: async (ops) => {
        for (const op of ops) {
          if (op.path[0] === 'hotkey') state.hotkey = op.value
          if (op.path[0] === 'defaultHotkey') state.defaultHotkey = op.value
        }
        return true
      },
      subscribe: () => () => {},
    }),
    describe: () => ({
      subscribe: () => () => {},
      ensure: async () => {},
      getSnapshot: () => ({ view: { namespaces: [{ ns: 'include:voice-hotkey', value: { hotkey: state.hotkey, defaultHotkey: state.defaultHotkey } }] } }),
    }),
  }
  const ctxState = { available: true, configForms: forms }
  const { doc, win } = makeDom()
  const { React, render } = makeReact()
  const plugin = load({ React, doc, win })
  const { ctx, slots } = makeCtx(ctxState)
  plugin.apply(ctx)
  await flush()
  const Component = rowConfigComponent(slots, 'voice-hotkey')
  // ConfigView 返回的是真实页面组件，所以再往里渲染一层。
  const outer = render(Component, {})
  const tree = outer && typeof outer.type === 'function' ? render(outer.type, outer.props) : outer
  check('config page shows the saved default', textOf(tree).includes('默认键位：') && textOf(tree).includes('未设置'), textOf(tree).slice(0, 120))
  const setBtn = findNode(tree, (node) => node.props && typeof node.props.onClick === 'function' && textOf(node) === '设为默认')
  check('config page offers 设为默认', setBtn !== undefined)
  if (setBtn) {
    setBtn.props.onClick()
    await flush()
    check('设为默认 stores the current key', String(state.defaultHotkey).toLowerCase() === 'ctrl+f8', JSON.stringify(state))
  }
  state.hotkey = 'mouse4'
  const outer2 = render(Component, {})
  const tree2 = outer2 && typeof outer2.type === 'function' ? render(outer2.type, outer2.props) : outer2
  const resetBtn = findNode(tree2, (node) => node.props && typeof node.props.onClick === 'function' && textOf(node) === '恢复默认')
  check('config page offers 恢复默认', resetBtn !== undefined)
  if (resetBtn) {
    resetBtn.props.onClick()
    await flush()
    check('恢复默认 restores the saved default', String(state.hotkey).toLowerCase() === 'ctrl+f8', JSON.stringify(state))
  }
  // 没有默认值时，恢复默认等于清空（未绑定）。
  const state2 = { hotkey: 'mouse4', defaultHotkey: '' }
  const forms2 = {
    get: () => ({
      getSnapshot: () => ({ value: { hotkey: state2.hotkey, defaultHotkey: state2.defaultHotkey }, revision: 1 }),
      mutate: async (ops) => { state2.hotkey = ops[0].value; return true },
      subscribe: () => () => {},
    }),
    describe: () => ({ subscribe: () => () => {}, ensure: async () => {}, getSnapshot: () => ({ view: { namespaces: [{ ns: 'include:voice-hotkey', value: { hotkey: state2.hotkey, defaultHotkey: '' } }] } }) }),
  }
  const { doc: doc2, win: win2 } = makeDom()
  const made2 = makeReact()
  const plugin2 = load({ React: made2.React, doc: doc2, win: win2 })
  const ctx2 = makeCtx({ available: true, configForms: forms2 })
  plugin2.apply(ctx2.ctx)
  await flush()
  const comp2 = rowConfigComponent(ctx2.slots, 'voice-hotkey')
  const outer3 = made2.render(comp2, {})
  const tree3 = outer3 && typeof outer3.type === 'function' ? made2.render(outer3.type, outer3.props) : outer3
  const reset2 = findNode(tree3, (node) => node.props && typeof node.props.onClick === 'function' && textOf(node) === '恢复默认')
  if (reset2) {
    reset2.props.onClick()
    await flush()
    check('without a saved default, 恢复默认 clears the key', state2.hotkey === '', JSON.stringify(state2))
  }
}


// 提示槽渲染出的文本（取决于客户端模块级的 hint 状态）。
function readHint(applied, render, sessionId = 'session-1') {
  const entry = applied.slots.find((slot) => slot.id === 'voice-hotkey-hint')
  if (entry === undefined) return ''
  const tree = render(entry.registration.component, { sessionId })
  return tree === null ? '' : textOf(tree)
}

// ---- Case 12: 识别完成后自动发送 ----
async function runAutoSendCase({ autoSend, delay, cancel, seesTranscribing, outcome = 'success', editDuringDelay = false, disableDuringDelay = false, restartDuringDelay = false, switchSession = false, disconnectTarget = false, insertDuringTranscribing = false, busy = 'queue', shellBusyEnter = 'queue', draftPhase = 'plain', attachments = [], draftInitially = 'existing draft', insertText = true, attachmentChangeDuringDelay = false, clickStopDuringRecording = false, clickCancelDuringRecording = false }) {
  let phase = null
  const input = { draft: draftInitially, draftRev: 1, phase: draftPhase, attachmentIds: [...attachments] }
  const { doc, win, keydown, click, focusin } = makeDom()
  const hotkeyState = { hotkey: 'ctrl+F8', defaultHotkey: '', autoSend, autoSendDelay: delay, autoSendBusy: busy }
  const shellState = shellBusyEnter === null ? {} : { busyEnter: shellBusyEnter }
  let pull
  const form = {
    getSnapshot: () => ({ value: { ...hotkeyState }, revision: 1 }),
    mutate: async (ops) => { for (const op of ops) hotkeyState[op.path[0]] = op.value; return true },
    subscribe: (fn) => { pull = fn; return () => {} },
  }
  const shellForm = {
    getSnapshot: () => ({ value: { ...shellState }, revision: 1 }),
    subscribe: () => () => {},
  }
  const forms = {
    get: (ns) => ns === 'ui-conversation' ? shellForm : form,
    describe: () => ({
      subscribe: () => () => {},
      ensure: async () => {},
      getSnapshot: () => ({ view: { namespaces: [{ ns: 'include:voice-hotkey', value: { ...hotkeyState } }] } }),
    }),
  }
  const made = makeReact()
  const plugin = load({ React: made.React, doc, win })
  const applied = makeCtx({ available: true, configForms: forms })
  plugin.apply(applied.ctx)
  const composer = mountComposer({
    made, applied, input,
    getPhase: () => phase,
    setPhase: (next) => { phase = next },
  })
  await flush()
  pressKey(keydown, { key: 'F8', ctrlKey: true })
  check('auto-send case starts a recording on the hotkey', phase === 'recording', JSON.stringify(composer.clicks))
  await wait(150)
  // 工具条上的按钮点击会经过 window 的捕获监听：只有「停止并识别」被允许
  // 保留自动发送会话，其余动作都要立刻取消。
  if (clickStopDuringRecording) { clickDom(click, composer.stop); composer.stop.click() }
  if (clickCancelDuringRecording) { clickDom(click, composer.cancel); composer.cancel.click() }
  if (seesTranscribing) {
    phase = 'transcribing'
    await wait(150)
    if (insertDuringTranscribing) {
      input.draft += ' transcript'
      input.draftRev += 1
      // 让轮询多看到几次新版本号，再让语音条目消失。
      await wait(250)
    }
  }
  if (cancel) {
    pressKey(keydown, { key: 'Escape' })
    await wait(20)
  }
  if (switchSession) {
    const otherInput = { draft: 'other', draftRev: 4, phase: 'plain', attachmentIds: [] }
    // 模拟受支持的“单槽位 sessionId 变更”；并不声称同时挂载了两个 React
    // 输入框。
    const other = mountComposer({
      made, applied, input: otherInput, sessionId: 'session-2',
      getPhase: () => null, setPhase: () => {},
    })
    for (const fn of focusin) fn({ target: other.editor })
  }
  if (disconnectTarget) composer.editor.isConnected = false
  if (outcome === 'feedback') {
    phase = 'feedback'
    await wait(150)
    phase = null
  } else if (outcome === 'cancel-click') {
    // 取消前的用户编辑同样会推进 draftRev；真正拦住这次发送的必须是取消
    // 守卫，而不是版本号。
    input.draft += ' edited'
    input.draftRev += 1
    clickDom(click, composer.cancel)
    composer.cancel.click()
    await wait(150)
  } else {
    if (outcome === 'success' && !insertDuringTranscribing) {
      if (insertText) input.draft += ' transcript'
      input.draftRev += 1
    }
    phase = null
  }
  await wait(150)
  if (editDuringDelay) { input.draft += ' edited again'; input.draftRev += 1 }
  if (attachmentChangeDuringDelay) input.attachmentIds.push('late-attachment')
  if (disableDuringDelay) { hotkeyState.autoSend = false; pull() }
  if (restartDuringDelay) pressKey(keydown, { key: 'F8', ctrlKey: true })
  await wait(350 + delay * 1000)
  return { submitted: composer.submitted, enterEvents: composer.enterEvents, clicks: composer.clicks, state: hotkeyState, title: doc.title, input, hint: readHint(applied, made.render) }
}

{
  const immediate = await runAutoSendCase({ autoSend: true, delay: 0, cancel: false, seesTranscribing: true })
  check('auto-send enabled submits after a verified draft insertion', immediate.submitted.length === 1, JSON.stringify(immediate.submitted))
}

{
  const off = await runAutoSendCase({ autoSend: false, delay: 0, cancel: false, seesTranscribing: true })
  check('auto-send disabled leaves the draft alone', off.submitted.length === 0, JSON.stringify(off.submitted))
}

{
  const delayed = await runAutoSendCase({ autoSend: true, delay: 1, cancel: false, seesTranscribing: true })
  check('a delayed auto-send still fires when nothing cancels it', delayed.submitted.length === 1, JSON.stringify(delayed.submitted))
}

{
  const cancelled = await runAutoSendCase({ autoSend: true, delay: 1, cancel: true, seesTranscribing: true })
  check('Escape cancels the pending auto-send', cancelled.submitted.length === 0, JSON.stringify(cancelled.submitted))
}

{
  const aborted = await runAutoSendCase({ autoSend: true, delay: 0, cancel: false, seesTranscribing: false })
  check('a recording that never transcribes never sends', aborted.submitted.length === 0, JSON.stringify(aborted.submitted))
}

let lastResult
for (const scenario of [
  { name: 'feedback after transcribing never sends', options: { outcome: 'feedback' } },
  { name: 'idle without a draft revision advance never sends', options: { outcome: 'empty' } },
  { name: 'clicking cancel wins even when the draft changed', options: { outcome: 'cancel-click', delay: 1 } },
  { name: 'editing during the delay cancels auto-send', options: { editDuringDelay: true, delay: 1 } },
  { name: 'turning auto-send off cancels the pending timer', options: { disableDuringDelay: true, delay: 1 } },
  { name: 'a new recording cancels the previous pending send', options: { restartDuringDelay: true, delay: 1 } },
  { name: 'switching sessions cancels auto-send', options: { switchSession: true, delay: 1 } },
  { name: 'a disconnected editor never submits', options: { disconnectTarget: true } },
]) {
  const result = await runAutoSendCase({ autoSend: true, delay: 0, cancel: false, seesTranscribing: true, ...scenario.options })
  check(scenario.name, result.submitted.length === 0, JSON.stringify(result.submitted))
  lastResult = result
}

// 自动发送各场景只动 autoSend 字段，键位本身应原样保留。
check('Ctrl+F8 is still the label after a valid change', String(lastResult.state.hotkey).toLowerCase() === 'ctrl+f8', JSON.stringify(lastResult.state))
check('display uses friendly names', (() => {
  const state = { available: true, configForms: makeForms('ctrl+ArrowUp') }
  const { doc, win } = makeDom()
  const made = makeReact()
  const plugin = load({ React: made.React, doc, win })
  plugin.apply(makeCtx(state).ctx)
  return win.__voiceHotkey.hotkey === 'Ctrl+↑'
})(), 'label check')

// ---- Case 13: 发送延时是档位下拉加「手动设置」，上限 120 --------------------
{
  const state = { hotkey: 'mouse4', defaultHotkey: 'mouse4', autoSend: true, autoSendDelay: 42 }
  const forms = {
    get: () => ({
      getSnapshot: () => ({ value: { ...state }, revision: 1 }),
      mutate: async (ops) => { for (const op of ops) state[op.path[0]] = op.value; return true },
      subscribe: () => () => {},
    }),
    describe: () => ({
      subscribe: () => () => {},
      ensure: async () => {},
      getSnapshot: () => ({ view: { namespaces: [{ ns: 'include:voice-hotkey', value: { ...state } }] } }),
    }),
  }
  const { doc, win } = makeDom()
  const { React, render } = makeReact()
  const plugin = load({ React, doc, win })
  const { ctx, slots } = makeCtx({ available: true, configForms: forms })
  plugin.apply(ctx)
  await flush()
  const Component = rowConfigComponent(slots, 'voice-hotkey')
  const redraw = () => {
    const outer = render(Component, {})
    return outer && typeof outer.type === 'function' ? render(outer.type, outer.props) : outer
  }
  const link = (tree, text) => findNode(tree, (node) => node.type === 'button'
    && Array.isArray(node.children) && node.children.join('') === text)
  const delayInput = (tree) => findNode(tree, (node) => node.props && node.props['aria-label'] === '自动发送延时（秒）')

  check('a delay outside the presets opens in manual mode',
    fieldLink(redraw(), '自动发送延时') !== undefined && delayInput(redraw()) !== undefined)
  check('the manual delay input shows the saved seconds',
    delayInput(redraw()).props.value === '42', String(delayInput(redraw()).props.value))
  check('the manual delay input allows 0–120 seconds',
    delayInput(redraw()).props.min === 0 && delayInput(redraw()).props.max === 120,
    JSON.stringify({ min: delayInput(redraw()).props.min, max: delayInput(redraw()).props.max }))
  delayInput(redraw()).props.onChange({ target: { value: '130' } })
  await flush()
  delayInput(redraw()).props.onBlur()
  await flush()
  check('typing 130 stores 120', state.autoSendDelay === 120, String(state.autoSendDelay))
  delayInput(redraw()).props.onChange({ target: { value: '' } })
  await flush()
  delayInput(redraw()).props.onBlur()
  await flush()
  check('clearing the field keeps the last valid seconds', state.autoSendDelay === 120, String(state.autoSendDelay))

  fieldLink(redraw(), '自动发送延时').props.onClick()
  await flush()
  const delaySelect = findNode(redraw(), (node) => node.props && node.props['aria-label'] === '自动发送延时')
  check('the delay presets are 立即 plus 1/3/5/7/10 seconds',
    delaySelect !== undefined
      && delaySelect.children.map((option) => option.children.join('')).join(',') === '立即,1,3,5,7,10',
    JSON.stringify(delaySelect && delaySelect.children.map((option) => option.children)))
  delaySelect.props.onChange({ target: { value: '3000' } })
  await flush()
  check('picking a preset stores its seconds', state.autoSendDelay === 3, String(state.autoSendDelay))

  const delayHelp = findNode(redraw(), (node) => node.props && node.props['aria-label'] === '发送延时说明')
  check('send delay has its own help button', delayHelp !== undefined)
  if (delayHelp) {
    delayHelp.props.onClick({ preventDefault() {}, stopPropagation() {} })
    await flush()
    check('the delay help mentions the 120 second cap',
      textOf(redraw()).includes('0–120 秒') && textOf(redraw()).includes('Esc'), textOf(redraw()).slice(-220))
  }
}

// ---- Case 14: 倒计时提示只出文字 / 按住键连发不重复开关录音 ----
{
  let phase = null
  const input = { draft: 'existing draft', draftRev: 1, phase: 'plain', attachmentIds: [] }
  const { doc, win, keydown } = makeDom()
  const hotkeyState = { hotkey: 'ctrl+F8', defaultHotkey: '', autoSend: true, autoSendDelay: 5 }
  const form = {
    getSnapshot: () => ({ value: { ...hotkeyState }, revision: 1 }),
    mutate: async (ops) => { for (const op of ops) hotkeyState[op.path[0]] = op.value; return true },
    subscribe: () => () => {},
  }
  const forms = {
    get: () => form,
    describe: () => ({
      subscribe: () => () => {},
      ensure: async () => {},
      getSnapshot: () => ({ view: { namespaces: [{ ns: 'include:voice-hotkey', value: { ...hotkeyState } }] } }),
    }),
  }
  const made = makeReact()
  const plugin = load({ React: made.React, doc, win })
  const applied = makeCtx({ available: true, configForms: forms })
  plugin.apply(applied.ctx)
  const composer = mountComposer({
    made, applied, input,
    getPhase: () => phase,
    setPhase: (next) => { phase = next },
  })
  await flush()

  // 按住不放时浏览器会连发 repeat 事件：不能被当成多次「按一下」。
  pressKey(keydown, { key: 'F8', ctrlKey: true, repeat: true })
  await flush()
  check('a repeated keydown does not start a recording', composer.clicks.length === 0, JSON.stringify(composer.clicks))
  pressKey(keydown, { key: 'F8', ctrlKey: true })
  await flush()
  check('a real keydown still starts one recording', composer.clicks.length === 1, JSON.stringify(composer.clicks))

  await wait(150)
  phase = 'transcribing'
  await wait(150)
  input.draft += ' transcript'
  input.draftRev += 1
  phase = null
  await wait(300)
  const dockEntry = applied.slots.find((entry) => entry.id === 'voice-hotkey-hint')
  const countdown = dockEntry === undefined ? null : made.render(dockEntry.registration.component, {})
  const countdownText = textOf(countdown)
  check('the auto-send countdown is shown in the composer line', countdownText.includes('秒后自动发送'), countdownText)
  check('the countdown carries no plugin actions', !countdownText.includes('打开插件') && !countdownText.includes('启用'), countdownText)

  pressKey(keydown, { key: 'Escape' })
  await flush()
  const afterCancel = dockEntry === undefined ? null : made.render(dockEntry.registration.component, {})
  check('Escape clears the countdown line', textOf(afterCancel).includes('已取消自动发送'), textOf(afterCancel))
  check('cancelling the countdown never submits', composer.submitted.length === 0, JSON.stringify(composer.submitted))
}

// ---- Case 15: 存档坏掉时清掉之前的键位 ----
{
  const value = { hotkey: 'ctrl+F8', defaultHotkey: '', autoSend: false, autoSendDelay: 0 }
  let pull
  const form = {
    getSnapshot: () => ({ value: { ...value }, revision: 1 }),
    mutate: async () => true,
    subscribe: (fn) => { pull = fn; return () => {} },
  }
  const forms = {
    get: () => form,
    describe: () => ({
      subscribe: () => () => {}, ensure: async () => {},
      getSnapshot: () => ({ view: { namespaces: [{ ns: 'include:voice-hotkey', value: { ...value } }] } }),
    }),
  }
  const { doc, win, keydown } = makeDom()
  const plugin = load({ React: makeReact().React, doc, win })
  plugin.apply(makeCtx({ available: true, configForms: forms }).ctx)
  check('the original binding works before a live config change', pressKey(keydown, { key: 'F8', ctrlKey: true }))
  value.hotkey = 'ctrl+a+b'
  pull()
  check('an invalid live config disables the old binding', !pressKey(keydown, { key: 'F8', ctrlKey: true }) && win.__voiceHotkey.hotkey === '配置无效', win.__voiceHotkey.hotkey)
  value.hotkey = 'ctrl+F9'
  pull()
  check('a later valid config installs only the new binding', !pressKey(keydown, { key: 'F8', ctrlKey: true }) && pressKey(keydown, { key: 'F9', ctrlKey: true }))
}

// ---- Case 16: 配置写入被拒时编辑器保持原样 ----
{
  const value = { hotkey: 'ctrl+F8', defaultHotkey: '', autoSend: false, autoSendDelay: 0 }
  const form = {
    getSnapshot: () => ({ value: { ...value }, revision: 7 }),
    mutate: async () => { throw new Error('transport unavailable') },
    subscribe: () => () => {},
  }
  const forms = {
    get: () => form,
    describe: () => ({
      subscribe: () => () => {}, ensure: async () => {},
      getSnapshot: () => ({ view: { namespaces: [{ ns: 'include:voice-hotkey', value: { ...value } }] } }),
    }),
  }
  const { doc, win } = makeDom()
  const { React, render } = makeReact()
  const plugin = load({ React, doc, win })
  const { ctx, slots } = makeCtx({ available: true, configForms: forms })
  plugin.apply(ctx)
  const Component = rowConfigComponent(slots, 'voice-hotkey')
  const page = () => {
    const outer = render(Component, {})
    return outer && typeof outer.type === 'function' ? render(outer.type, outer.props) : outer
  }
  let tree = page()
  const before = findNode(tree, (node) => node.props && node.props['aria-label'] === '快捷键录制框').props.value
  const reset = findNode(tree, (node) => node.props && typeof node.props.onClick === 'function' && textOf(node) === '恢复默认')
  await reset.props.onClick()
  await flush()
  tree = page()
  const after = findNode(tree, (node) => node.props && node.props['aria-label'] === '快捷键录制框').props.value
  check('a rejected reset keeps the current text', String(before).toLowerCase() === 'ctrl+f8' && after === before, JSON.stringify({ before, after }))
  check('a rejected reset surfaces a readable error', textOf(tree).includes('保存失败，请重试'), textOf(tree))
}

// ---- Case 17: Esc 可以关掉启用提示 ----
{
  const { doc, win, keydown } = makeDom()
  const { React, render } = makeReact()
  const plugin = load({ React, doc, win })
  const { ctx, slots } = makeCtx({ available: true, configForms: makeForms('') })
  plugin.apply(ctx)
  // 启用提示会故意等依赖探测的宽限期走完。
  await wait(250)
  await flush()
  const Component = slots.find((entry) => entry.key === 'plugins.bundle.activation').registration.component
  const dismissed = []
  const show = () => render(Component, { packageName: OURS, onDismiss: () => dismissed.push(1), onOpenDetails: () => {} })
  check('the notice is visible before the test', textOf(show()).includes('语音输入还没设快捷键'))
  pressKey(keydown, { key: 'Escape' })
  await flush()
  check('Escape closes the setup notice', show() === null && dismissed.length === 1, JSON.stringify(dismissed))
}

// ---- Case 18: 重复 apply 与迟到的旧清理互不干扰 ----
{
  const { doc, win, keydown } = makeDom()
  const plugin = load({ React: makeReact().React, doc, win })
  const first = makeCtx({ available: true, configForms: makeForms('ctrl+F8') })
  const second = makeCtx({ available: true, configForms: makeForms('ctrl+F8') })
  plugin.apply(first.ctx)
  plugin.apply(second.ctx)
  // 两个浏览器半各挂自己的监听：语音半 2 个（派发 + 录制），朗读半 1 个。
  check('repeat apply leaves one set of keydown listeners per half', keydown.length === 3, String(keydown.length))
  check('repeat apply disposes the old slot registrations', first.slots.length === 0 && second.slots.length === 10, JSON.stringify([first.slots.length, second.slots.length]))
  first.effects[0]()
  check('late old cleanup cannot remove the new diagnostic or listeners', keydown.length === 3 && win.__voiceHotkey !== undefined)
  for (const dispose of second.effects) if (typeof dispose === 'function') dispose()
  check('final cleanup removes listeners and the title marker',
    keydown.length === 0 && !doc.title.includes('·voice:') && win.__voiceHotkey === undefined, doc.title)
}

// ---- Case 19: 插入可能早于“识别中”条目消失 ----
{
  const early = await runAutoSendCase({
    autoSend: true, delay: 0, cancel: false, seesTranscribing: true,
    insertDuringTranscribing: true,
  })
  check('an insertion during transcribing is not swallowed by later polls', early.submitted.length === 1, JSON.stringify(early.submitted))
}

// ---- Case 20: 官方快捷键目录校验（保存时拦截，已保存键只提示） ----
{
  // 一个最小的官方 shortcuts 服务桩：catalog 行形状照抄 dsh-client-shortcuts，
  // describeBinding 的冲突判定与 overlappingBindings 的单键分支同构。
  const makeShortcuts = (initialRows, issue = null) => {
    let rows = initialRows
    const listeners = new Set()
    return {
      catalog: {
        getSnapshot: () => rows,
        subscribe: (fn) => { listeners.add(fn); return () => listeners.delete(fn) },
      },
      describeCalls: [],
      describeBinding(binding) {
        this.describeCalls.push(JSON.parse(JSON.stringify(binding)))
        const conflicts = rows
          .filter((row) => row.binding
            && row.binding.modifiers.join('+') === binding.modifiers.join('+')
            && row.binding.code === binding.code)
          .map((row) => row.id)
        return { binding, keys: [binding.code], issue, conflicts }
      },
      replaceRows(next) { rows = next; for (const fn of listeners) fn() },
    }
  }
  const catalog = [
    { id: 'settings.open', label: '打开设置', binding: { code: 'F8', modifiers: ['control'] } },
    { id: 'session.new', label: '新建会话', binding: { code: 'KeyT', modifiers: ['control'] } },
  ]

  // 冲突：ctrl+F8 撞上 settings.open，配置页给出提示，徽标标题带同一句话。
  {
    const shortcuts = makeShortcuts(catalog)
    const { doc, win } = makeDom()
    const { React, render } = makeReact()
    const plugin = load({ React, doc, win })
    const { ctx, slots } = makeCtx({ available: true, configForms: makeForms('ctrl+F8'), shortcuts })
    plugin.apply(ctx)
    await flush()
    check('conflict probe asked the official service once with the physical code',
      JSON.stringify(shortcuts.describeCalls) === JSON.stringify([{ code: 'F8', modifiers: ['control'] }]),
      JSON.stringify(shortcuts.describeCalls))
    const Component = rowConfigComponent(slots, 'voice-hotkey')
    const page = () => {
      const outer = render(Component, {})
      return outer && typeof outer.type === 'function' ? render(outer.type, outer.props) : outer
    }
    const tree = page()
    check('config page shows the conflict and the rival label',
      textOf(tree).includes('打开设置') && textOf(tree).includes('占用'), textOf(tree).slice(0, 220))
    const conflictInput = findNode(tree, (node) => node.props && node.props['aria-label'] === '快捷键录制框')
    const conflictSave = findNode(tree, (node) => node.props && typeof node.props.onClick === 'function' && textOf(node) === '保存')
    check('a saved official conflict marks the field invalid and disables save',
      conflictInput && conflictInput.props['aria-invalid'] === true
        && String(conflictInput.props.style && conflictInput.props.style.borderColor).includes('state-error')
        && conflictSave && conflictSave.props.disabled === true,
      JSON.stringify({ invalid: conflictInput && conflictInput.props['aria-invalid'], disabled: conflictSave && conflictSave.props.disabled }))
    const badgeEntry = slots.find((s) => s.key === 'conversation.input.right')
    const badge = render(badgeEntry.registration.component, {})
    const badgeKey = keyButtonOf(badge)
    check('composer badge title carries the same conflict note',
      ((badgeKey && badgeKey.props.title) || '').includes('打开设置'), String(badgeKey && badgeKey.props.title))
    // 目录变化后提示随之消失：移除冲突行并通知订阅者。
    shortcuts.replaceRows(catalog.filter((row) => row.id !== 'settings.open'))
    const tree2 = page()
    check('conflict note clears when the catalog stops overlapping',
      !textOf(tree2).includes('占用'), textOf(tree2).slice(0, 220))
    const badge2 = render(badgeEntry.registration.component, {})
    // 徽标标题里的冲突文案是“已被「…」占用”，这里必须查“占用”才算真的验过清空。
    check('badge title clears with the catalog', !((badge2.props && badge2.props.title) || '').includes('占用'),
      String(badge2.props && badge2.props.title))
  }

  // 保存被官方 issue / conflicts 拦住；服务缺失时才放行并明确说“没查成”。
  {
    const makeTrackingForms = (initialHotkey, service) => {
      const state = { hotkey: initialHotkey }
      const form = {
        getSnapshot: () => ({ value: { hotkey: state.hotkey }, revision: 1 }),
        mutate: async (ops) => {
          for (const op of ops) if (op.path[0] === 'hotkey') state.hotkey = op.value
          return true
        },
        subscribe: () => () => {},
      }
      return {
        state,
        service,
        get: () => form,
        describe: () => ({
          subscribe: () => () => {},
          ensure: async () => {},
          getSnapshot: () => ({ view: { namespaces: [{ ns: 'include:voice-hotkey', value: { hotkey: state.hotkey } }] } }),
        }),
      }
    }
    const renderSave = async (forms, shortcuts) => {
      const { doc, win } = makeDom()
      const { React, render } = makeReact()
      const plugin = load({ React, doc, win })
      const ctxState = { available: true, configForms: forms }
      if (shortcuts) ctxState.shortcuts = shortcuts
      const { ctx, slots } = makeCtx(ctxState)
      plugin.apply(ctx)
      await flush()
      const Component = rowConfigComponent(slots, 'voice-hotkey')
      const outer = render(Component, {})
      let tree = outer && typeof outer.type === 'function' ? render(outer.type, outer.props) : outer
      const save = findNode(tree, (node) => node.props && typeof node.props.onClick === 'function' && textOf(node) === '保存')
      await save.props.onClick()
      await flush()
      const latestOuter = render(Component, {})
      tree = latestOuter && typeof latestOuter.type === 'function' ? render(latestOuter.type, latestOuter.props) : latestOuter
      return tree
    }

    {
      const forms = makeTrackingForms('ctrl+F8')
      const tree = await renderSave(forms, makeShortcuts(catalog))
      check('official conflict blocks saving', String(forms.state.hotkey).toLowerCase() === 'ctrl+f8' && textOf(tree).includes('无法保存'),
        JSON.stringify(forms.state) + ' ' + textOf(tree).slice(-160))
    }
    {
      const forms = makeTrackingForms('ctrl+w')
      const tree = await renderSave(forms, makeShortcuts([], 'reserved'))
      check('official issue blocks saving', String(forms.state.hotkey).toLowerCase() === 'ctrl+w' && textOf(tree).includes('无法保存'),
        JSON.stringify(forms.state) + ' ' + textOf(tree).slice(-160))
    }
    {
      const forms = makeTrackingForms('ctrl+F8')
      const tree = await renderSave(forms, undefined)
      check('missing official service allows saving with a warning',
        String(forms.state.hotkey).toLowerCase() === 'ctrl+f8' && textOf(tree).includes('当前无法检查官方快捷键目录'),
        JSON.stringify(forms.state) + ' ' + textOf(tree).slice(-160))
    }
  }

  // 鼠标键不送官方校验（官方目录只管键盘）。
  {
    const shortcuts = makeShortcuts(catalog)
    const { doc, win } = makeDom()
    const { React } = makeReact()
    const plugin = load({ React, doc, win })
    const { ctx } = makeCtx({ available: true, configForms: makeForms('mouse4'), shortcuts })
    plugin.apply(ctx)
    await flush()
    check('mouse hotkeys skip the official conflict probe', shortcuts.describeCalls.length === 0,
      JSON.stringify(shortcuts.describeCalls))
  }

  // 官方目录没有的物理键（Home）同样跳过，不编造结论；服务不在则整段沉默。
  {
    const shortcuts = makeShortcuts(catalog)
    const { doc, win } = makeDom()
    const { React } = makeReact()
    const plugin = load({ React, doc, win })
    const { ctx } = makeCtx({ available: true, configForms: makeForms('ctrl+home'), shortcuts })
    plugin.apply(ctx)
    await flush()
    check('keys the official catalog cannot name are left alone', shortcuts.describeCalls.length === 0,
      JSON.stringify(shortcuts.describeCalls))
    const { doc: doc2, win: win2 } = makeDom()
    const made2 = makeReact()
    const plugin2 = load({ React: made2.React, doc: doc2, win: win2 })
    const ctx2 = makeCtx({ available: true, configForms: makeForms('ctrl+F8') })
    plugin2.apply(ctx2.ctx)
    await flush()
    check('without the shortcuts service everything stays silent and intact',
      win2.__voiceHotkey !== undefined && win2.__voiceHotkey.hotkey === 'Ctrl+F8',
      win2.__voiceHotkey && win2.__voiceHotkey.hotkey)
  }
}

// ---- Case 21: 手动设置模式、鼠标规则提示与清空按钮 ----
{
  const state = { hotkey: 'ctrl+F8', defaultHotkey: '' }
  const forms = {
    get: () => ({
      getSnapshot: () => ({ value: { hotkey: state.hotkey, defaultHotkey: state.defaultHotkey }, revision: 1 }),
      mutate: async (ops) => {
        for (const op of ops) {
          if (op.path[0] === 'hotkey') state.hotkey = op.value
          if (op.path[0] === 'defaultHotkey') state.defaultHotkey = op.value
        }
        return true
      },
      subscribe: () => () => {},
    }),
    describe: () => ({
      subscribe: () => () => {},
      ensure: async () => {},
      getSnapshot: () => ({ view: { namespaces: [{ ns: 'include:voice-hotkey', value: { hotkey: state.hotkey, defaultHotkey: state.defaultHotkey } }] } }),
    }),
  }
  const { doc, win } = makeDom()
  const { React, render } = makeReact()
  const plugin = load({ React, doc, win })
  const { ctx, slots } = makeCtx({ available: true, configForms: forms })
  plugin.apply(ctx)
  await flush()
  const Component = rowConfigComponent(slots, 'voice-hotkey')
  const page = () => {
    const outer = render(Component, {})
    return outer && typeof outer.type === 'function' ? render(outer.type, outer.props) : outer
  }
  const findButton = (tree, label) => findNode(tree, (node) => node.props && typeof node.props.onClick === 'function' && textOf(node) === label)
  const input = (tree) => findNode(tree, (node) => node.props && node.props['aria-label'] === '快捷键录制框')
  let tree = page()
  check('mouse rule line is gone; key help is a round button',
    !textOf(tree).includes('鼠标键规则')
      && findNode(tree, (node) => node.props && node.props['aria-label'] === '键位设置说明') !== undefined,
    textOf(tree).slice(0, 160))
  check('the capture field starts read-only', input(tree).props.readOnly === true)

  // 切到手动设置：可以直接写键位，写错当场说，保存写进配置。
  const toggle = findButton(tree, '手动设置')
  check('manual mode toggle is offered', toggle !== undefined)
  if (toggle) {
    toggle.props.onClick()
    await flush()
    tree = page()
    const field = input(tree)
    check('manual mode makes the field editable', field.props.readOnly === false)
    field.props.onChange({ target: { value: 'ctrl+alt+P' } })
    await flush()
    tree = page()
    check('manual input validates as it is typed', textOf(tree).includes('写法可用'), textOf(tree).slice(-160))
    const save = findButton(tree, '保存')
    await save.props.onClick()
    await flush()
    check('manual input saves into the config', String(state.hotkey).toLowerCase() === 'ctrl+alt+p', JSON.stringify(state))
    const field2 = input(tree)
    field2.props.onChange({ target: { value: 'ctrl+a+b' } })
    await flush()
    tree = page()
    check('an invalid manual input is reported immediately', textOf(tree).includes('无法使用'), textOf(tree).slice(-160))
    const back = findButton(tree, '回到录制')
    check('the toggle offers the way back to capture', back !== undefined)
    if (back) {
      back.props.onClick()
      await flush()
      tree = page()
      check('switching back restores the read-only capture field', input(tree).props.readOnly === true)
    }
  }

  // 清空按钮：一键回到未绑定。
  const clearBtn = findButton(tree, '清空')
  check('a clear button is offered', clearBtn !== undefined)
  if (clearBtn) {
    await clearBtn.props.onClick()
    await flush()
    tree = page()
    check('clear saves an empty hotkey and says so', state.hotkey === '' && textOf(tree).includes('已清空'), JSON.stringify({ hotkey: state.hotkey, text: textOf(tree).slice(-120) }))
    check('cleared field shows the empty value', input(tree).props.value === '')
  }

  // 录制中裸左键：不再静默，给红字说明；成功提示保持非红。
  {
    const fresh = { hotkey: 'ctrl+F8', defaultHotkey: '' }
    const forms3 = {
      get: () => ({
        getSnapshot: () => ({ value: { hotkey: fresh.hotkey, defaultHotkey: fresh.defaultHotkey }, revision: 1 }),
        mutate: async (ops) => { for (const op of ops) fresh[op.path[0]] = op.value; return true },
        subscribe: () => () => {},
      }),
      describe: () => ({ subscribe: () => () => {}, ensure: async () => {}, getSnapshot: () => ({ view: { namespaces: [{ ns: 'include:voice-hotkey', value: { hotkey: fresh.hotkey, defaultHotkey: '' } }] } }) }),
    }
    const made3 = makeReact()
    const { doc: doc3, win: win3, mousedown } = makeDom()
    const plugin3 = load({ React: made3.React, doc: doc3, win: win3 })
    const ctx3 = makeCtx({ available: true, configForms: forms3 })
    plugin3.apply(ctx3.ctx)
    await flush()
    const comp3 = rowConfigComponent(ctx3.slots, 'voice-hotkey')
    const page3 = () => {
      const outer = made3.render(comp3, {})
      return outer && typeof outer.type === 'function' ? made3.render(outer.type, outer.props) : outer
    }
    let tree3 = page3()
    const field = findNode(tree3, (node) => node.props && node.props['aria-label'] === '快捷键录制框')
    field.props.onFocus()
    await flush()
    pressMouse(mousedown, { button: 0 })
    await flush()
    tree3 = page3()
    const note = findNode(tree3, (node) => node.props && node.props.role === 'alert')
    check('a bare left click during recording explains itself', note !== undefined && textOf(note).includes('左键留给界面'), textOf(tree3).slice(-160))
    check('the refused-input note renders in red', Boolean(note && note.props.style && note.props.style.color), note && JSON.stringify(note.props.style))
    // 成功提示不带红字：模拟一次成功保存后的提示行。
    const save3 = findNode(tree3, (node) => node.props && typeof node.props.onClick === 'function' && textOf(node) === '保存')
    await save3.props.onClick()
    await flush()
    tree3 = page3()
    const okNote = findNode(tree3, (node) => node.props && node.props.role === 'status' && textOf(node).includes('已保存'))
    check('a success note stays non-red', okNote !== undefined && !(okNote.props.style && okNote.props.style.color), okNote && JSON.stringify(okNote.props.style))
  }
}

// ---- Case 22: 繁忙时的发送行为（排队 / 插队=合成回车） ----
{
  // UI：Linear 风格行布局，繁忙时发送/发送延时各占一行，切换写配置；行为说明随选项变化。
  {
    const state = { hotkey: 'ctrl+F8', defaultHotkey: '', autoSend: true, autoSendDelay: 3, autoSendBusy: 'queue', triggerMode: 'toggle', holdMinMs: 200 }
    const forms = {
      get: () => ({
        getSnapshot: () => ({ value: { ...state }, revision: 1 }),
        mutate: async (ops) => { for (const op of ops) state[op.path[0]] = op.value; return true },
        subscribe: () => () => {},
      }),
      describe: () => ({ subscribe: () => () => {}, ensure: async () => {}, getSnapshot: () => ({ view: { namespaces: [{ ns: 'include:voice-hotkey', value: { ...state } }] } }) }),
    }
    const made = makeReact()
    const { doc, win } = makeDom()
    const plugin = load({ React: made.React, doc, win })
    const applied = makeCtx({ available: true, configForms: forms })
    plugin.apply(applied.ctx)
    await flush()
    const comp = rowConfigComponent(applied.slots, 'voice-hotkey')
    const page = () => {
      const outer = made.render(comp, {})
      return outer && typeof outer.type === 'function' ? made.render(outer.type, outer.props) : outer
    }
    const tree = page()
    const nodes = []
    const parentOf = new Map()
    const walk = (node, parent) => {
      if (!node || typeof node !== 'object') return
      nodes.push(node)
      parentOf.set(node, parent)
      for (const child of node.children || []) walk(child, node)
    }
    walk(tree, null)
    const statusIndex = nodes.findIndex((node) => node.type === 'span' && textOf(node).includes('当前生效'))
    const keyInputIndex = nodes.findIndex((node) => node.props && node.props['aria-label'] === '快捷键录制框')
    check('status sits in the key row before the input',
      statusIndex >= 0 && keyInputIndex > statusIndex
        && textOf(nodes[statusIndex]).includes('默认键位')
        && textOf(nodes[statusIndex]).indexOf('默认键位') < textOf(nodes[statusIndex]).indexOf('当前生效'),
      JSON.stringify({ statusIndex, keyInputIndex }))
    const statusText = statusIndex >= 0 ? textOf(nodes[statusIndex]) : ''
    const linkNames = ['设为默认', '恢复默认', '清空']
    const links = linkNames.map((name) => findNode(nodes[statusIndex], (node) => node.props && typeof node.props.onClick === 'function' && textOf(node) === name))
    check('default actions are underlined links beside their labels',
      statusText.indexOf('默认键位') < statusText.indexOf('设为默认')
        && statusText.indexOf('设为默认') < statusText.indexOf('恢复默认')
        && statusText.indexOf('恢复默认') < statusText.indexOf('当前生效')
        && statusText.indexOf('当前生效') < statusText.indexOf('清空')
        && links.every((link) => link !== undefined && String(link.props.style.textDecoration).includes('underline')),
      JSON.stringify({
        order: ['默认键位', '设为默认', '恢复默认', '当前生效', '清空'].map((key) => statusText.indexOf(key)),
        links: links.map((link) => link !== undefined && String(link.props.style.textDecoration)),
      }))
    const saveIndex = nodes.findIndex((node) => node.props && typeof node.props.onClick === 'function' && textOf(node) === '保存')
    const helpIndex = nodes.findIndex((node) => node.props && node.props['aria-label'] === '键位设置说明')
    check('保存 follows the input in the key row, then the ? button',
      saveIndex > keyInputIndex && helpIndex > saveIndex
        && parentOf.get(nodes[saveIndex]) === parentOf.get(nodes[keyInputIndex]),
      JSON.stringify({ keyInputIndex, saveIndex, helpIndex }))
    const activeCode = nodes.find((node) => node.type === 'code' && textOf(node) === 'Ctrl+F8')
    check('the effective key is green', activeCode !== undefined && String(activeCode.props.style && activeCode.props.style.color).includes('label-success'),
      activeCode && JSON.stringify(activeCode.props.style))
    const keyHelp = findNode(tree, (node) => node.props && node.props['aria-label'] === '键位设置说明')
    check('key section offers a help button', keyHelp !== undefined)
    if (keyHelp) {
      keyHelp.props.onClick()
      await flush()
      const helpTree = page()
      check('key help dialog explains mouse restrictions',
        textOf(helpTree).includes('键位设置说明') && textOf(helpTree).includes('mouse1–mouse5')
          && textOf(helpTree).includes('官方快捷键目录'), textOf(helpTree).slice(-320))
      const closeHelp = findNode(helpTree, (node) => node.props && typeof node.props.onClick === 'function' && node.props['aria-label'] === '关闭')
      await closeHelp.props.onClick()
      await flush()
      check('help dialog closes', findNode(page(), (node) => node.props && node.props['aria-modal'] === 'true') === undefined)
    }
    const inputHelp = findNode(tree, (node) => node.props && node.props['aria-label'] === '键位设置说明')
    check('the single ? opens the merged help dialog', inputHelp !== undefined)
    if (inputHelp) {
      inputHelp.props.onClick()
      await flush()
      const inputHelpTree = page()
      check('merged help still explains recording and manual input',
        textOf(inputHelpTree).includes('键位录入说明') && textOf(inputHelpTree).includes('手动设置'), textOf(inputHelpTree).slice(-280))
      const closeInputHelp = findNode(inputHelpTree, (node) => node.props && typeof node.props.onClick === 'function' && node.props['aria-label'] === '关闭')
      await closeInputHelp.props.onClick()
      await flush()
    }
    const triggerSelect = findNode(tree, (node) => node.props && node.props['aria-label'] === '触发方式')
    check('trigger select offers toggle then hold',
      triggerSelect !== undefined && (triggerSelect.children || []).map((option) => option.children && option.children[0]).join('|') === '按一次切换|按住说话',
      triggerSelect && JSON.stringify((triggerSelect.children || []).map((option) => option.children && option.children[0])))
    check('hold settings are hidden in toggle mode', !textOf(tree).includes('最短按住时长'))
    if (triggerSelect) {
      await triggerSelect.props.onChange({ target: { value: 'hold' } })
      await flush()
      check('choosing hold saves triggerMode=hold and keeps auto-send on',
        state.triggerMode === 'hold' && state.autoSend === true, JSON.stringify(state))
      const holdTree = page()
      check('hold mode reveals the minimum hold time', textOf(holdTree).includes('最短按住时长'), textOf(holdTree).slice(-220))
      const holdSelect = findNode(holdTree, (node) => node.props && node.props['aria-label'] === '最短按住时长')
      check('minimum hold time is a preset list with a manual-settings link',
        holdSelect !== undefined && holdSelect.props.value === '200'
          && (holdSelect.children || []).map((option) => option.props && option.props.value).join(',') === '200,300,400,500,600,800,1000'
          && fieldLink(holdTree, '最短按住时长') !== undefined,
        holdSelect && JSON.stringify((holdSelect.children || []).map((option) => option.props && option.props.value)))
      const holdLink = fieldLink(holdTree, '最短按住时长')
      if (holdLink) {
        holdLink.props.onClick()
        await flush()
        const holdInput = () => findNode(page(), (node) => node.props && node.props['aria-label'] === '最短按住时长（毫秒）')
        check('the hold time link opens a milliseconds input',
          holdInput() !== undefined && holdInput().props.value === '200',
          JSON.stringify(holdInput() && holdInput().props.value))
        holdInput().props.onChange({ target: { value: '250' } })
        await flush()
        holdInput().props.onBlur()
        await flush()
        check('a manual hold time is saved in milliseconds', state.holdMinMs === 250, String(state.holdMinMs))
        holdInput().props.onChange({ target: { value: '50' } })
        await flush()
        holdInput().props.onBlur()
        await flush()
        check('a manual hold time below 100ms is raised to 100ms', state.holdMinMs === 100, String(state.holdMinMs))
      }
      check('trigger mode is not gated by the auto-send checkbox',
        state.autoSend === true && findNode(holdTree, (node) => node.props && node.props['aria-label'] === '触发方式说明') !== undefined)
      const triggerHelp = findNode(holdTree, (node) => node.props && node.props['aria-label'] === '触发方式说明')
      if (triggerHelp) {
        triggerHelp.props.onClick({ preventDefault() {}, stopPropagation() {} })
        await flush()
        check('trigger help explains hold mode', textOf(page()).includes('按住触发键录音，松开结束并识别'), textOf(page()).slice(-220))
      }
      const holdHelp = findNode(page(), (node) => node.props && node.props['aria-label'] === '最短按住时长说明')
      check('minimum hold time has its own help button', holdHelp !== undefined)
      if (holdHelp) {
        holdHelp.props.onClick({ preventDefault() {}, stopPropagation() {} })
        await flush()
        check('hold-min help only states the cancellation restriction',
          textOf(page()).includes('短于该时长的按压会取消本次录音，不插入、不发送'), textOf(page()).slice(-220))
      }
    }
    const treeAfterTrigger = page()
    const busySelect = findNode(treeAfterTrigger, (node) => node.props && node.props['aria-label'] === '自动发送方式')
    check('busy-behaviour select sits next to the delay input', busySelect !== undefined && busySelect.props.value === 'queue')
    if (busySelect) {
      const options = (busySelect.children || []).map((option) => option.children && option.children[0])
      check('busy select offers queue then steer', options[0] === '排队发送' && options[1] === '插队发送', JSON.stringify(options))
      await busySelect.props.onChange({ target: { value: 'enter' } })
      await flush()
      check('choosing steer saves autoSendBusy=enter', state.autoSendBusy === 'enter', JSON.stringify(state))
      const tree2 = page()
      const select2 = findNode(tree2, (node) => node.props && node.props['aria-label'] === '自动发送方式')
      const busyHelp = findNode(tree2, (node) => node.props && node.props['aria-label'] === '繁忙时发送说明')
      check('busy send has its own help button', busyHelp !== undefined)
      if (busyHelp) {
        busyHelp.props.onClick({ preventDefault() {}, stopPropagation() {} })
        await flush()
        check('steer help explains the automatic busy-setting probe',
          textOf(page()).includes('读取 DSH 的「繁忙时的发送行为」'), textOf(page()).slice(-260))
      }
      await select2.props.onChange({ target: { value: 'queue' } })
      await flush()
      check('choosing queue saves autoSendBusy=queue', state.autoSendBusy === 'queue')
      const tree3 = page()
      check('queue help mentions the queue and the insert restriction',
        textOf(tree3).includes('消息队列') && textOf(tree3).includes('确认插入草稿'), textOf(tree3).slice(-260))
    }
    check('the long key-format help paragraph is gone', !textOf(tree).includes('写法为修饰键加一个按键'))
  }
  // 行为：插队=按壳设置合成 Enter 或 Ctrl/⌘+Enter（不调用 submit）；
  // 读取不到壳设置时不猜；排队=官方提交接口（不合成按键）。
  {
    const steered = await runAutoSendCase({ autoSend: true, delay: 0, cancel: false, seesTranscribing: true, busy: 'enter', shellBusyEnter: 'steer' })
    check('steer mode presses plain Enter when the shell already steers', steered.enterEvents.length === 1 && steered.submitted.length === 0, JSON.stringify({ enter: steered.enterEvents.length, submitted: steered.submitted.length }))
    const plain = steered.enterEvents[0]
    check('plain Enter carries no modifier', plain && plain.key === 'Enter' && plain.cancelable === true && !plain.ctrlKey && !plain.metaKey, JSON.stringify(plain && { key: plain.key, ctrlKey: plain.ctrlKey, metaKey: plain.metaKey }))

    const reversed = await runAutoSendCase({ autoSend: true, delay: 0, cancel: false, seesTranscribing: true, busy: 'enter', shellBusyEnter: 'queue' })
    check('steer mode presses Ctrl/⌘+Enter when the shell would queue', reversed.enterEvents.length === 1 && reversed.submitted.length === 0, JSON.stringify({ enter: reversed.enterEvents.length, submitted: reversed.submitted.length }))
    const accelerated = reversed.enterEvents[0]
    check('accelerated Enter sets exactly one platform modifier', accelerated && accelerated.key === 'Enter'
      && Boolean(accelerated.ctrlKey) !== Boolean(accelerated.metaKey), JSON.stringify(accelerated && { ctrlKey: accelerated.ctrlKey, metaKey: accelerated.metaKey }))

    const unknown = await runAutoSendCase({ autoSend: true, delay: 0, cancel: false, seesTranscribing: true, busy: 'enter', shellBusyEnter: null })
    check('an unreadable shell setting sends nothing', unknown.enterEvents.length === 0 && unknown.submitted.length === 0, JSON.stringify({ enter: unknown.enterEvents.length, submitted: unknown.submitted.length }))

    const queued = await runAutoSendCase({ autoSend: true, delay: 0, cancel: false, seesTranscribing: true, busy: 'queue' })
    check('queue mode keeps the official submit path', queued.submitted.length >= 1 && queued.enterEvents.length === 0, JSON.stringify({ enter: queued.enterEvents.length, submitted: queued.submitted.length }))
  }
}

// ---- Case 23: 按住说话（松开结束、短按取消、失焦兜底） ----
async function makeHoldCase({ hotkey = 'ctrl+F8', holdMinMs = 200, decoy = false } = {}) {
  const { doc, win, keydown, keyup, blur } = makeDom()
  const made = makeReact()
  let phase = null
  const input = { draft: 'existing draft', draftRev: 1, phase: 'plain', attachmentIds: [] }
  const plugin = load({ React: made.React, doc, win })
  const applied = makeCtx({
    available: true,
    configForms: makeForms(hotkey, { triggerMode: 'hold', holdMinMs }),
  })
  plugin.apply(applied.ctx)
  const composer = mountComposer({
    made, applied, input,
    getPhase: () => phase,
    setPhase: (next) => { phase = next },
    decoy,
  })
  await flush()
  return { doc, win, keydown, keyup, blur, composer, applied, made, getPhase: () => phase, setPhase: (next) => { phase = next } }
}
{
  const short = await makeHoldCase()
  pressKey(short.keydown, { key: 'F8', ctrlKey: true })
  check('hold mode starts recording on keydown', short.getPhase() === 'recording', JSON.stringify(short.composer.clicks))
  releaseKey(short.keyup, { key: 'F8', ctrlKey: true })
  await wait(40)
  check('a too-short hold cancels instead of transcribing',
    short.getPhase() === null && short.composer.clicks.includes('cancel') && !short.composer.clicks.includes('stop'),
    JSON.stringify(short.composer.clicks))

  const long = await makeHoldCase()
  pressKey(long.keydown, { key: 'F8', ctrlKey: true })
  await wait(250)
  releaseKey(long.keyup, { key: 'F8', ctrlKey: true })
  check('releasing after the threshold stops and transcribes',
    long.composer.clicks.includes('stop') && !long.composer.clicks.includes('cancel'),
    JSON.stringify(long.composer.clicks))

  const blurred = await makeHoldCase()
  pressKey(blurred.keydown, { key: 'F8', ctrlKey: true })
  await wait(250)
  fireBlur(blurred.blur)
  check('window blur stops a held recording instead of leaving it on',
    blurred.composer.clicks.includes('stop'), JSON.stringify(blurred.composer.clicks))

  const strict = await makeHoldCase({ holdMinMs: 1000 })
  pressKey(strict.keydown, { key: 'F8', ctrlKey: true })
  await wait(250)
  releaseKey(strict.keyup, { key: 'F8', ctrlKey: true })
  check('a full-second threshold still treats a 250ms press as accidental',
    strict.composer.clicks.includes('cancel') && !strict.composer.clicks.includes('stop'),
    JSON.stringify(strict.composer.clicks))

  const numpad = await makeHoldCase({ hotkey: 'ctrl+numenter' })
  check('numpad Enter is a distinct recorded binding', numpad.win.__voiceHotkey.hotkey === 'Ctrl+NumEnter',
    String(numpad.win.__voiceHotkey.hotkey))
  pressKey(numpad.keydown, { key: 'Enter', code: 'NumpadEnter', ctrlKey: true })
  await wait(250)
  releaseKey(numpad.keyup, { key: 'Enter', code: 'NumpadEnter', ctrlKey: true })
  check('numpad Enter holds and releases into stop',
    numpad.composer.clicks.includes('stop') && !numpad.composer.clicks.includes('cancel'),
    JSON.stringify(numpad.composer.clicks))

  const mainRow = await makeHoldCase({ hotkey: 'ctrl+numenter' })
  pressKey(mainRow.keydown, { key: 'Enter', code: 'Enter', ctrlKey: true })
  check('main-row Enter does not start a numpad hold', mainRow.getPhase() === null,
    JSON.stringify(mainRow.composer.clicks))

  const mistarget = await makeHoldCase({ decoy: true })
  pressKey(mistarget.keydown, { key: 'F8', ctrlKey: true })
  releaseKey(mistarget.keyup, { key: 'F8', ctrlKey: true })
  await wait(40)
  check('a short hold clicks the voice-row button, never an unrelated composer button',
    mistarget.composer.clicks.includes('cancel') && !mistarget.composer.clicks.includes('decoy'),
    JSON.stringify(mistarget.composer.clicks))

  const shifted = await makeHoldCase({ hotkey: 'ctrl+shift+p' })
  pressKey(shifted.keydown, { key: 'P', shiftKey: true, ctrlKey: true, code: undefined })
  check('a shifted key starts a hold', shifted.getPhase() === 'recording',
    JSON.stringify(shifted.composer.clicks))
  releaseKey(shifted.keyup, { key: 'p', code: undefined })
  await wait(40)
  check('releasing Shift first still ends the hold (key fallback is case-insensitive)',
    shifted.getPhase() === null && shifted.composer.clicks.includes('cancel'),
    JSON.stringify(shifted.composer.clicks))
}

// ---- Case 24: 开录前自动聚焦输入框（0.2.4 §6） ----
async function makeFocusCase({ hotkey = 'ctrl+F8', triggerMode = 'toggle', active } = {}) {
  const { doc, win, keydown, keyup, ranges } = makeDom()
  const made = makeReact()
  let phase = null
  const input = { draft: 'existing draft', draftRev: 1, phase: 'plain', attachmentIds: [] }
  const plugin = load({ React: made.React, doc, win })
  const applied = makeCtx({
    available: true,
    configForms: makeForms(hotkey, { triggerMode }),
  })
  plugin.apply(applied.ctx)
  const composer = mountComposer({
    made, applied, input, dom: doc,
    getPhase: () => phase,
    setPhase: (next) => { phase = next },
  })
  await flush()
  if (active === 'editor') doc.activeElement = composer.editor
  else if (active === 'elsewhere') doc.activeElement = { kind: 'send-button' }
  return { doc, win, keydown, keyup, ranges, composer, getPhase: () => phase }
}
{
  const away = await makeFocusCase({ active: 'elsewhere' })
  pressKey(away.keydown, { key: 'F8', ctrlKey: true })
  check('a hotkey pressed outside the editor focuses it and starts recording',
    away.composer.focusCalls.length === 1 && away.getPhase() === 'recording',
    JSON.stringify({ focus: away.composer.focusCalls.length, order: away.composer.order }))
  check('focus lands before the start button is clicked',
    JSON.stringify(away.composer.order) === JSON.stringify(['focus', 'start']),
    JSON.stringify(away.composer.order))
  check('the caret is collapsed to the end of the editor',
    away.ranges.length === 1 && away.ranges[0].node === away.composer.editor && away.ranges[0].collapsed === true,
    JSON.stringify(away.ranges.map((range) => ({ node: range.node === away.composer.editor, collapsed: range.collapsed }))))

  const inside = await makeFocusCase({ active: 'editor' })
  pressKey(inside.keydown, { key: 'F8', ctrlKey: true })
  check('an already focused editor is left untouched (no focus call, no range rewrite)',
    inside.composer.focusCalls.length === 0 && inside.ranges.length === 0 && inside.getPhase() === 'recording',
    JSON.stringify({ focus: inside.composer.focusCalls.length, ranges: inside.ranges.length }))

  const hold = await makeFocusCase({ triggerMode: 'hold', active: 'elsewhere' })
  pressKey(hold.keydown, { key: 'F8', ctrlKey: true })
  check('hold mode focuses before recording as well',
    hold.composer.focusCalls.length === 1 && hold.getPhase() === 'recording',
    JSON.stringify({ focus: hold.composer.focusCalls.length, order: hold.composer.order }))
  releaseKey(hold.keyup, { key: 'F8', ctrlKey: true })
  await wait(40)

  const gone = await makeFocusCase({ active: 'elsewhere' })
  gone.composer.editor.isConnected = false
  pressKey(gone.keydown, { key: 'F8', ctrlKey: true })
  check('an unreachable editor reports a hint instead of throwing',
    gone.composer.focusCalls.length === 0 && gone.getPhase() === null,
    JSON.stringify({ focus: gone.composer.focusCalls.length, phase: gone.getPhase() }))
}

// ---- Case 25: 静音自动停止（VAD） ----
function makeAudioStub({ deny = false, ctorThrows = false, startSuspended = false } = {}) {
  const calls = { getUserMedia: 0, frames: 0, trackStops: 0, closes: 0, resumes: 0 }
  let loudLeft = 0
  let level = 128
  let sequence = []
  let broken = false
  const analyser = {
    fftSize: 1024,
    getByteTimeDomainData(buffer) {
      if (broken) throw new Error('analyser unavailable')
      calls.frames += 1
      let value = level
      if (sequence.length > 0) value = sequence.shift()
      else if (loudLeft > 0) { loudLeft -= 1; value = 200 }
      for (let at = 0; at < buffer.length; at += 1) buffer[at] = value
    },
    connect: () => {},
    disconnect: () => {},
  }
  const source = { connect: () => {}, disconnect: () => {} }
  function FakeAudioContext() {
    if (ctorThrows) throw new Error('audio context unavailable')
    this.state = startSuspended ? 'suspended' : 'running'
    this.createMediaStreamSource = () => source
    this.createAnalyser = () => analyser
    this.createMediaStreamDestination = () => ({ disconnect: () => {} })
    this.resume = () => { calls.resumes += 1; this.state = 'running'; return Promise.resolve() }
    this.close = () => { calls.closes += 1 }
  }
  const media = {
    getUserMedia: async () => {
      calls.getUserMedia += 1
      if (deny) throw new Error('denied')
      return { getTracks: () => [{ stop: () => { calls.trackStops += 1 } }] }
    },
  }
  return {
    calls,
    analyser,
    media,
    FakeAudioContext,
    setLoud: (frames) => { loudLeft = frames },
    setLevel: (next) => { level = next },
    setSequence: (values) => { sequence = values.slice() },
    breakAnalyser: () => { broken = true },
  }
}

async function makeVadCase({ silenceAutoStop = true, silenceMs = 1000, deny = false, triggerMode = 'toggle', autoSend = false, autoSendDelay = 0, audioOptions = {} } = {}) {
  const { doc, win, keydown, keyup } = makeDom()
  const audio = makeAudioStub({ deny, ...audioOptions })
  win.AudioContext = audio.FakeAudioContext
  win.navigator.mediaDevices = audio.media
  const made = makeReact()
  let phase = null
  const input = { draft: '', draftRev: 1, phase: 'plain', attachmentIds: [] }
  const plugin = load({ React: made.React, doc, win })
  const applied = makeCtx({
    available: true,
    configForms: makeForms('ctrl+F8', { silenceAutoStop, silenceMs, triggerMode, autoSend, autoSendDelay }),
  })
  plugin.apply(applied.ctx)
  const composer = mountComposer({
    made, applied, input,
    getPhase: () => phase,
    setPhase: (next) => { phase = next },
  })
  await flush()
  return { doc, win, keydown, keyup, composer, audio, input, applied, getPhase: () => phase, setPhase: (next) => { phase = next } }
}
{
  const off = await makeVadCase({ silenceAutoStop: false })
  pressKey(off.keydown, { key: 'F8', ctrlKey: true })
  await wait(40)
  check('silence detection opens no second microphone while the option is off',
    off.audio.calls.getUserMedia === 0 && off.getPhase() === 'recording',
    JSON.stringify({ gUM: off.audio.calls.getUserMedia, phase: off.getPhase() }))

  const quiet = await makeVadCase()
  // 第一帧就是说话声：VAD 不能把这一帧当成底噪，否则第一句永远不触发。
  quiet.audio.setLoud(5)
  pressKey(quiet.keydown, { key: 'F8', ctrlKey: true })
  await wait(60)
  check('turning it on opens one analysis microphone when recording starts',
    quiet.audio.calls.getUserMedia === 1,
    String(quiet.audio.calls.getUserMedia))
  await wait(2200)
  check('after speech plus a sustained pause the recording stops itself',
    quiet.composer.clicks.includes('stop'),
    JSON.stringify(quiet.composer.clicks))

  const silent = await makeVadCase()
  pressKey(silent.keydown, { key: 'F8', ctrlKey: true })
  await wait(60)
  silent.audio.setLoud(0)
  await wait(1600)
  check('background noise without any speech never auto-stops',
    !silent.composer.clicks.includes('stop'),
    JSON.stringify(silent.composer.clicks))

  const noisy = await makeVadCase()
  // ±1 是 8-bit 时域数据的最低一档抖动，不能当成说话。
  noisy.audio.setLevel(129)
  pressKey(noisy.keydown, { key: 'F8', ctrlKey: true })
  await wait(650)
  noisy.audio.setLevel(128)
  await wait(1200)
  check('low-level sampling jitter never counts as speech',
    !noisy.composer.clicks.includes('stop'),
    JSON.stringify(noisy.composer.clicks))

  const flicker = await makeVadCase()
  // 越过开口门限的帧必须连续：响一帧、降回迟滞区、再响，不能累计成说话。
  flicker.audio.setSequence([200, 129, 200, 129, 200])
  pressKey(flicker.keydown, { key: 'F8', ctrlKey: true })
  await wait(1400)
  check('non-consecutive loud frames do not confirm speech',
    !flicker.composer.clicks.includes('stop'),
    JSON.stringify(flicker.composer.clicks))

  const blocked = await makeVadCase()
  blocked.composer.start.disabled = true
  pressKey(blocked.keydown, { key: 'F8', ctrlKey: true })
  await wait(80)
  check('a disabled start button never opens the analysis microphone',
    blocked.audio.calls.getUserMedia === 0 && !blocked.composer.clicks.includes('start'),
    JSON.stringify({ gUM: blocked.audio.calls.getUserMedia, clicks: blocked.composer.clicks }))

  const brokenAudio = await makeVadCase({ audioOptions: { ctorThrows: true } })
  pressKey(brokenAudio.keydown, { key: 'F8', ctrlKey: true })
  await wait(100)
  check('an AudioContext constructor failure never opens the analysis microphone',
    brokenAudio.audio.calls.getUserMedia === 0
      && brokenAudio.audio.calls.trackStops === 0
      && brokenAudio.getPhase() === 'recording',
    JSON.stringify({ gUM: brokenAudio.audio.calls.getUserMedia, phase: brokenAudio.getPhase() }))

  const brokenFrames = await makeVadCase()
  pressKey(brokenFrames.keydown, { key: 'F8', ctrlKey: true })
  await wait(60)
  brokenFrames.audio.breakAnalyser()
  await wait(180)
  check('an analyser read failure releases the microphone and leaves recording alone',
    brokenFrames.audio.calls.trackStops >= 1
      && brokenFrames.getPhase() === 'recording'
      && !brokenFrames.composer.clicks.includes('stop'),
    JSON.stringify({ stops: brokenFrames.audio.calls.trackStops, phase: brokenFrames.getPhase() }))

  const paused = await makeVadCase({ audioOptions: { startSuspended: true } })
  pressKey(paused.keydown, { key: 'F8', ctrlKey: true })
  await wait(100)
  check('a suspended AudioContext is resumed before sampling',
    paused.audio.calls.resumes === 1 && paused.getPhase() === 'recording',
    JSON.stringify({ resumes: paused.audio.calls.resumes, phase: paused.getPhase() }))

  const left = await makeVadCase()
  pressKey(left.keydown, { key: 'F8', ctrlKey: true })
  await wait(60)
  left.composer.editor.isConnected = false
  await wait(180)
  check('leaving the composer releases the analysis microphone without touching recording',
    left.audio.calls.trackStops >= 1 && !left.composer.clicks.includes('stop'),
    JSON.stringify({ stops: left.audio.calls.trackStops, clicks: left.composer.clicks }))

  const denied = await makeVadCase({ deny: true })
  pressKey(denied.keydown, { key: 'F8', ctrlKey: true })
  await wait(80)
  check('a refused microphone leaves the recording running instead of throwing',
    denied.getPhase() === 'recording' && denied.audio.calls.getUserMedia === 1,
    JSON.stringify({ phase: denied.getPhase(), gUM: denied.audio.calls.getUserMedia }))

  const manual = await makeVadCase()
  pressKey(manual.keydown, { key: 'F8', ctrlKey: true })
  await wait(60)
  pressKey(manual.keydown, { key: 'F8', ctrlKey: true })
  await wait(60)
  check('stopping by hand releases the analysis microphone',
    manual.composer.clicks.includes('stop') && manual.audio.calls.trackStops >= 1,
    JSON.stringify({ clicks: manual.composer.clicks, stops: manual.audio.calls.trackStops }))

  const hold = await makeVadCase({ triggerMode: 'hold' })
  pressKey(hold.keydown, { key: 'F8', ctrlKey: true })
  await wait(60)
  check('hold mode never opens the analysis microphone (release already ends it)',
    hold.audio.calls.getUserMedia === 0 && hold.getPhase() === 'recording',
    JSON.stringify({ gUM: hold.audio.calls.getUserMedia, phase: hold.getPhase() }))
  releaseKey(hold.keyup, { key: 'F8', ctrlKey: true })
  await wait(60)
}


// ---- P0 回归：共享表单消失后配置页必须保持 hook 顺序 --------------------------
{
  const { doc, win } = makeDom()
  const made = makeReact()
  const plugin = load({ React: made.React, doc, win })
  const first = makeCtx({ available: true })
  plugin.apply(first.ctx)
  await flush()
  const comp = rowConfigComponent(first.slots, 'voice-hotkey')
  const mounted = made.render(comp, {})
  made.render(mounted.type, mounted.props)
  // 表单消失（插件重新 apply / 命名空间被切走）时页面还挂在界面上，要重渲染。
  const emptyForms = {
    describe: () => ({ subscribe: () => () => {}, ensure: async () => {}, getSnapshot: () => ({ view: { namespaces: [] } }) }),
    get: () => undefined,
  }
  const before = HOOK_VIOLATIONS.length
  plugin.apply(makeCtx({ available: true, configForms: emptyForms }).ctx)
  await flush()
  const again = made.render(comp, {})
  const tree = again && typeof again.type === 'function' ? made.render(again.type, again.props) : again
  check('the config page keeps a constant hook count when the shared form goes away',
    HOOK_VIOLATIONS.length === before, JSON.stringify(HOOK_VIOLATIONS.slice(before)))
  check('the config page falls back to its placeholder once the form is gone',
    textOf(tree).includes('配置尚未就绪'), textOf(tree))
}

// ---- P1#6：点了开始但语音工具条始终没出现，要明确提示 --------------------------
{
  const hold = await makeHoldCase({ holdMinMs: 200 })
  const clicked = hold.composer.start.click
  let clickedOnce = false
  hold.composer.start.click = () => { clickedOnce = true }
  pressKey(hold.keydown, { key: 'F8', ctrlKey: true })
  await wait(250)
  releaseKey(hold.keyup, { key: 'F8', ctrlKey: true })
  await wait(4000)
  check('a hold click reaching the start button is what makes the row expected', clickedOnce)
  check('a hold whose toolstrip never renders reports it instead of staying silent',
    hold.getPhase() === null && readHint(hold.applied, hold.made.render).includes('找不到语音工具条'), readHint(hold.applied, hold.made.render))
  hold.composer.start.click = clicked
}

// ---- 自动发送必须排除斜杠命令草稿（claimed = Enter 会执行命令）-----------------
{
  const claimed = await runAutoSendCase({ autoSend: true, delay: 0, cancel: false, seesTranscribing: true, draftPhase: 'claimed' })
  check('a draft that starts with a slash command is never auto-sent',
    claimed.submitted.length === 0 && claimed.enterEvents.length === 0,
    JSON.stringify({ submitted: claimed.submitted, enter: claimed.enterEvents }))
  check('the blocked slash-command auto-send says why',
    claimed.hint.includes('斜杠命令'), claimed.hint)
}

// ---- 输入法组词期间不触发录音 ------------------------------------------------
{
  const ime = await makeHoldCase({ holdMinMs: 200 })
  pressKey(ime.keydown, { key: 'F8', ctrlKey: true, isComposing: true })
  await wait(60)
  check('a key pressed while an IME is composing never starts recording',
    ime.getPhase() === null && ime.composer.clicks.length === 0,
    JSON.stringify({ phase: ime.getPhase(), clicks: ime.composer.clicks }))

  const legacy = await makeHoldCase({ holdMinMs: 200 })
  pressKey(legacy.keydown, { key: 'F8', ctrlKey: true, keyCode: 229 })
  await wait(60)
  check('legacy keyCode 229 is treated as composition too',
    legacy.getPhase() === null, JSON.stringify(legacy.composer.clicks))
}

// ---- 静音自动停止之后的整条链路：转写、插入、自动发送 ----------------------
{
  const chain = await makeVadCase({ autoSend: true })
  chain.audio.setLoud(5)
  pressKey(chain.keydown, { key: 'F8', ctrlKey: true })
  await wait(60)
  await wait(2200)
  check('VAD turns a long pause into the stop the auto-send path waits for',
    chain.composer.clicks.includes('stop'), JSON.stringify(chain.composer.clicks))
  chain.setPhase('transcribing')
  await wait(150)
  chain.input.draft += ' transcript'
  chain.input.draftRev += 1
  chain.setPhase(null)
  await wait(600)
  check('a VAD-stopped recording is auto-sent once the transcript lands',
    chain.composer.submitted.length === 1, JSON.stringify(chain.composer.submitted))
}

// ---- 工具条点击：只有「停止并识别」保留自动发送会话 --------------------------
{
  const keep = await runAutoSendCase({ autoSend: true, delay: 0, cancel: false, seesTranscribing: true, clickStopDuringRecording: true })
  check('clicking 停止并识别 keeps the auto-send session alive',
    keep.submitted.length === 1, JSON.stringify({ submitted: keep.submitted, clicks: keep.clicks }))

  const drop = await runAutoSendCase({ autoSend: true, delay: 0, cancel: false, seesTranscribing: true, clickCancelDuringRecording: true })
  check('clicking 取消 drops the auto-send session',
    drop.submitted.length === 0, JSON.stringify({ submitted: drop.submitted, clicks: drop.clicks }))
}

// ---- 延时期间附件变化取消发送；纯附件草稿照常发送 ----------------------------
{
  const changed = await runAutoSendCase({ autoSend: true, delay: 1, cancel: false, seesTranscribing: true, attachments: ['file-a'], attachmentChangeDuringDelay: true })
  check('an attachment added during the delay cancels auto-send',
    changed.submitted.length === 0 && changed.hint.includes('发生变化'),
    JSON.stringify({ submitted: changed.submitted, hint: changed.hint }))
}

{
  const attachmentOnly = await runAutoSendCase({
    autoSend: true, delay: 0, cancel: false, seesTranscribing: true,
    draftInitially: '', insertText: false, attachments: ['file-a'],
  })
  check('a draft holding only attachments is still auto-sent',
    attachmentOnly.submitted.length === 1 && attachmentOnly.submitted[0] === '',
    JSON.stringify(attachmentOnly.submitted))
}

// ---- 录制小键盘键位：写回必须和解析层用同一种写法 ----------------------------
{
  const forms = makeForms('')
  const saved = []
  const underlying = forms.get()
  underlying.mutate = async (ops) => { saved.push(ops[0].value); return true }
  const { doc, win, keydown } = makeDom()
  const made = makeReact()
  const plugin = load({ React: made.React, doc, win })
  const { ctx, slots } = makeCtx({ available: true, configForms: forms })
  plugin.apply(ctx)
  await wait(250)
  // 录制框在行级设置页里（启用提示不再放录制框）。
  const Component = rowConfigComponent(slots, 'voice-hotkey')
  const show = () => {
    const outer = made.render(Component, {})
    return outer && typeof outer.type === 'function' ? made.render(outer.type, outer.props) : outer
  }
  const field = (tree) => findNode(tree, (node) => node.props && node.props['aria-label'] === '快捷键录制框')
  const recorded = [
    { key: '+', code: 'NumpadAdd', expected: 'Ctrl+Num+' },
    { key: '*', code: 'NumpadMultiply', expected: 'Ctrl+Num*' },
    { key: '/', code: 'NumpadDivide', expected: 'Ctrl+Num/' },
    { key: '.', code: 'NumpadDecimal', expected: 'Ctrl+Num.' },
  ]
  for (const item of recorded) {
    field(show()).props.onFocus()
    await flush()
    pressKey(keydown, { key: item.key, code: item.code, ctrlKey: true })
    await flush()
    const value = field(show()).props.value
    check('recording a numpad key writes ' + item.expected, value === item.expected, value)
  }
  const saveBtn = findNode(show(), (node) => node.props && typeof node.props.onClick === 'function' && textOf(node) === '保存')
  await saveBtn.props.onClick()
  await flush()
  check('the recorded numpad combo is saved as written', saved.length === 1 && saved[0] === 'Ctrl+Num.', JSON.stringify(saved))
}

// ---- 录制层拒绝 F13 及以上 ---------------------------------------------------
{
  const { doc, win, keydown } = makeDom()
  const made = makeReact()
  const plugin = load({ React: made.React, doc, win })
  const { ctx, slots } = makeCtx({ available: true, configForms: makeForms('') })
  plugin.apply(ctx)
  await wait(250)
  const Component = rowConfigComponent(slots, 'voice-hotkey')
  const show = () => {
    const outer = made.render(Component, {})
    return outer && typeof outer.type === 'function' ? made.render(outer.type, outer.props) : outer
  }
  const field = (tree) => findNode(tree, (node) => node.props && node.props['aria-label'] === '快捷键录制框')
  field(show()).props.onFocus()
  await flush()
  pressKey(keydown, { key: 'F13' })
  await flush()
  const tree = show()
  check('the recorder refuses F13 instead of writing it',
    textOf(tree).includes('这个键不能用作快捷键'), textOf(tree).slice(-120))
  check('refusing F13 leaves the capture field empty', field(tree).props.value === '', JSON.stringify(field(tree).props.value))
}

// ---- Case 26: 按住说话时静音自动停止置灰并关掉配置 -------------------------
{
  // 静音自动停止只在「按一次切换」模式下有意义：切到按住说话时开关与判定时长
  // 置灰禁用，同时把配置写成关闭，避免切回来时又悄悄变成开启。
  const mountPage = async (overrides, only) => {
    const readAloudState = { hotkey: '', defaultHotkey: '' }
    const state = {
      hotkey: 'ctrl+F8', defaultHotkey: '', autoSend: false, autoSendDelay: 0, autoSendBusy: 'queue',
      triggerMode: 'toggle', holdMinMs: 200, silenceAutoStop: false, silenceMs: 2000,
      ...overrides,
    }
    const ops = []
    const readAloudOps = []
    const form = {
      getSnapshot: () => ({ value: { ...state }, revision: 1 }),
      mutate: async (next) => {
        for (const op of next) { ops.push(op); state[op.path[0]] = op.value }
        return true
      },
      subscribe: () => () => {},
    }
    const readAloudForm = {
      getSnapshot: () => ({ value: { ...readAloudState }, revision: 1 }),
      mutate: async (next) => {
        for (const op of next) { readAloudOps.push(op); readAloudState[op.path[0]] = op.value }
        return true
      },
      subscribe: () => () => {},
    }
    const forms = {
      get: (ns) => (ns === 'include:voice-read-aloud' ? readAloudForm : form),
      describe: () => ({
        subscribe: () => () => {},
        ensure: async () => {},
        getSnapshot: () => ({
          view: {
            namespaces: [
              ...(only === 'read-aloud' ? [] : [{ ns: 'include:voice-hotkey', value: { ...state } }]),
              ...(only === 'voice' ? [] : [{ ns: 'include:voice-read-aloud', value: { ...readAloudState } }]),
            ],
          },
        }),
      }),
    }
    const { doc, win } = makeDom()
    const made = makeReact()
    const plugin = load({ React: made.React, doc, win })
    const { ctx, slots } = makeCtx({ available: true, configForms: forms })
    plugin.apply(ctx)
    await wait(120)
    const Component = rowConfigComponent(slots, 'voice-hotkey')
    // 朗读卡由朗读半的组件渲染、经小桥嵌进本页，桩件不会自动展开函数子组件；
    // 这里手工递归展开，得到和用户看到的同一棵树。
    const expand = (node) => {
      if (node === null || typeof node !== 'object') return node
      if (Array.isArray(node)) return node.flat(Infinity).map(expand)
      if (typeof node.type === 'function') return expand(made.render(node.type, node.props || {}))
      if (!Array.isArray(node.children)) return node
      return { ...node, children: node.children.flat(Infinity).map(expand) }
    }
    const redraw = () => expand(made.render(Component, {}))
    // 表单要等 useEffect 跑完才挂上，先渲染一次再取树。
    redraw()
    await flush()
    return { tree: redraw(), redraw, state, ops }
  }
  const pick = (tree, label) => findNode(tree, (node) => node.props && node.props['aria-label'] === label)

  const toggle = await mountPage()
  const toggleSelect = pick(toggle.tree, '静音自动停止')
  check('press-once mode keeps silence auto-stop editable',
    toggleSelect !== undefined && toggleSelect.props.disabled !== true,
    JSON.stringify({ found: toggleSelect !== undefined, disabled: toggleSelect && toggleSelect.props.disabled }))

  const judgeOptions = pick(toggle.tree, '静音判定时长').children
  check('the silence threshold presets are shown in seconds while the config keeps milliseconds',
    judgeOptions.map((option) => option.children.join('')).join(',') === '1,1.5,2,3,4,5'
      && judgeOptions.every((option) => /^[0-9]+$/u.test(option.props.value)),
    JSON.stringify(judgeOptions.map((option) => [option.props.value, option.children])))
  check('the silence row offers a manual-settings link before the presets',
    findNode(toggle.tree, (node) => node.type === 'button'
      && Array.isArray(node.children) && node.children.join('') === '手动设置') !== undefined)
  const unitTexts = (node, out = []) => {
    if (Array.isArray(node.children)) {
      for (const child of node.children) {
        if (typeof child === 'string') out.push(child)
        else if (child && typeof child === 'object') unitTexts(child, out)
      }
    }
    return out
  }
  check('the silence threshold unit reads seconds instead of milliseconds',
    !unitTexts(toggle.tree).includes('毫秒') && unitTexts(toggle.tree).includes('秒'),
    JSON.stringify(unitTexts(toggle.tree).filter((text) => text === '秒' || text === '毫秒')))

  const hold = await mountPage({ triggerMode: 'hold', silenceAutoStop: true })
  const holdSwitch = pick(hold.tree, '静音自动停止')
  check('hold-to-talk disables the silence auto-stop switch',
    holdSwitch !== undefined && holdSwitch.props.disabled === true,
    JSON.stringify({ found: holdSwitch !== undefined, disabled: holdSwitch && holdSwitch.props.disabled }))
  const holdJudge = pick(hold.tree, '静音判定时长')
  check('hold-to-talk disables the silence threshold select',
    holdJudge !== undefined && holdJudge.props.disabled === true,
    JSON.stringify({ found: holdJudge !== undefined, disabled: holdJudge && holdJudge.props.disabled }))
  const dimRow = findNode(hold.tree, (node) => Boolean(node.props && node.props.style && node.props.style.opacity === 0.5
    && textOf(node).includes('静音自动停止')))
  check('the silence row is dimmed in hold mode', dimRow !== undefined)

  const switching = await mountPage({ silenceAutoStop: true })
  pick(switching.tree, '触发方式').props.onChange({ target: { value: 'hold' } })
  await flush()
  check('switching to hold-to-talk writes silence auto-stop off in the same save',
    switching.ops.some((op) => op.path[0] === 'triggerMode' && op.value === 'hold')
    && switching.ops.some((op) => op.path[0] === 'silenceAutoStop' && op.value === false),
    JSON.stringify(switching.ops))
  const switched = pick(switching.redraw(), '静音自动停止')
  check('after switching to hold-to-talk the switch shows 关闭',
    switched !== undefined && switched.props.value === '关闭', JSON.stringify(switched && switched.props.value))
}

// ---- Case 27: 静音判定支持「手动设置」 -------------------------------------
{
  // 静音判定与发送延时共用同一套交互：下拉选档，点「手动设置」把下拉换成
  // 数字输入框（单位秒），失焦或回车按 1–30 秒收敛、保留一位小数，写进配置
  // 仍是毫秒。发送延时的那一份在 Case 13 覆盖。
  const mountPage = async (overrides) => {
    const state = {
      hotkey: 'ctrl+F8', defaultHotkey: '', autoSend: false, autoSendDelay: 0, autoSendBusy: 'queue',
      triggerMode: 'toggle', holdMinMs: 200, silenceAutoStop: true, silenceMs: 2000,
      ...overrides,
    }
    const ops = []
    const form = {
      getSnapshot: () => ({ value: { ...state }, revision: 1 }),
      mutate: async (next) => {
        for (const op of next) { ops.push(op); state[op.path[0]] = op.value }
        return true
      },
      subscribe: () => () => {},
    }
    const forms = {
      get: () => form,
      describe: () => ({
        subscribe: () => () => {},
        ensure: async () => {},
        getSnapshot: () => ({ view: { namespaces: [{ ns: 'include:voice-hotkey', value: { ...state } }] } }),
      }),
    }
    const { doc, win } = makeDom()
    const made = makeReact()
    const plugin = load({ React: made.React, doc, win })
    const { ctx, slots } = makeCtx({ available: true, configForms: forms })
    plugin.apply(ctx)
    await wait(120)
    const Component = rowConfigComponent(slots, 'voice-hotkey')
    // 朗读卡由朗读半的组件渲染、经小桥嵌进本页；桩件不会自动展开函数子组件，
    // 这里手工递归展开，得到和用户看到的同一棵树。
    const expand = (node) => {
      if (node === null || typeof node !== 'object') return node
      if (Array.isArray(node)) return node.flat(Infinity).map(expand)
      if (typeof node.type === 'function') return expand(made.render(node.type, node.props || {}))
      if (!Array.isArray(node.children)) return node
      return { ...node, children: node.children.flat(Infinity).map(expand) }
    }
    const redraw = () => {
      const outer = made.render(Component, {})
      const one = outer && typeof outer.type === 'function' ? made.render(outer.type, outer.props) : outer
      return expand(one)
    }
    return { tree: redraw(), redraw, state, ops }
  }
  const pick = (tree, label) => findNode(tree, (node) => node.props && node.props['aria-label'] === label)
  const link = (tree, text) => findNode(tree, (node) => node.type === 'button'
    && Array.isArray(node.children) && node.children.join('') === text)
  const typeSeconds = async (page, text) => {
    fieldLink(page.tree, '静音判定时长').props.onClick()
    await flush()
    pick(page.redraw(), '静音判定时长（秒）').props.onChange({ target: { value: text } })
    await flush()
    pick(page.redraw(), '静音判定时长（秒）').props.onBlur()
    await flush()
    return page.redraw()
  }

  const fresh = await mountPage({ silenceMs: 2000 })
  check('a preset silence value starts with the preset list, not the input',
    pick(fresh.tree, '静音判定时长') !== undefined && pick(fresh.tree, '静音判定时长（秒）') === undefined
      && fieldLink(fresh.tree, '静音判定时长') !== undefined)
  fieldLink(fresh.tree, '静音判定时长').props.onClick()
  await flush()
  check('clicking 手动设置 replaces the list with a seconds input',
    pick(fresh.redraw(), '静音判定时长') === undefined
      && pick(fresh.redraw(), '静音判定时长（秒）').props.value === '2'
      && fieldLink(fresh.redraw(), '静音判定时长') !== undefined,
    JSON.stringify(pick(fresh.redraw(), '静音判定时长（秒）').props.value))

  const linkRow = findNode(fresh.redraw(), (node) => node.props && node.props.style
    && node.props.style.gap === '10px'
    && Array.isArray(node.children)
    && node.children.some((child) => child && child.type === 'button'
      && Array.isArray(child.children) && child.children.join('') === '选择档位'))
  check('the manual-settings link keeps the same gap as the key row link', linkRow !== undefined)

  const custom = await mountPage({ silenceMs: 2500 })
  check('a custom silence value opens directly in manual mode',
    pick(custom.tree, '静音判定时长（秒）').props.value === '2.5'
      && fieldLink(custom.tree, '静音判定时长') !== undefined,
    JSON.stringify(pick(custom.tree, '静音判定时长（秒）').props.value))

  const saved = await mountPage({ silenceMs: 2000 })
  const afterSave = await typeSeconds(saved, '7.5')
  check('a manual silence value is saved in milliseconds',
    saved.ops.some((op) => op.path[0] === 'silenceMs' && op.value === 7500), JSON.stringify(saved.ops))
  check('a saved manual value stays in manual mode instead of snapping back to a preset',
    pick(afterSave, '静音判定时长（秒）').props.value === '7.5' && fieldLink(afterSave, '静音判定时长') !== undefined)

  const below = await mountPage({ silenceMs: 2000 })
  const afterLow = await typeSeconds(below, '0.2')
  check('a manual value below one second is raised to one second',
    below.ops.some((op) => op.path[0] === 'silenceMs' && op.value === 1000)
      && pick(afterLow, '静音判定时长').props.value === '1000', JSON.stringify(below.ops))

  const above = await mountPage({ silenceMs: 2000 })
  const afterHigh = await typeSeconds(above, '45')
  check('a manual value above thirty seconds is capped at thirty seconds',
    above.ops.some((op) => op.path[0] === 'silenceMs' && op.value === 30000)
      && pick(afterHigh, '静音判定时长（秒）').props.value === '30', JSON.stringify(above.ops))

  const invalid = await mountPage({ silenceMs: 2000 })
  const afterInvalid = await typeSeconds(invalid, '')
  check('an empty manual value is dropped and the saved value restored',
    !invalid.ops.some((op) => op.path[0] === 'silenceMs')
      && pick(afterInvalid, '静音判定时长（秒）').props.value === '2', JSON.stringify(invalid.ops))
}

// ---- Case 28: 独立检测层（探测表 + 共享事件路由） ------------------------------
{
  // 检测层是独立组件：每个功能在 DEPENDENCY_PROBES 里登记「键名 → 依赖服务」，
  // 结论统一从这层读，组件不各自探测。两个探测共享一个 internal/service 监听，
  // 事件按服务名路由到各自的检测单元；宽限期每单元独立，服务撤下也发事件，无需轮询。
  const mount = async (stateOverrides) => {
    const state = { available: true, ...stateOverrides }
    const { doc, win } = makeDom()
    const { React, render } = makeReact()
    const plugin = load({ React, doc, win })
    const { ctx, slots, serviceEvents } = makeCtx(state)
    plugin.apply(ctx)
    await wait(250)
    return { win, serviceEvents, slots, state }
  }

  // 拆包后每个浏览器半只判自己的依赖：语音半看 remote.speech，朗读半看
  // remote.readAloud，各自有自己的诊断对象与自己的服务事件监听。
  const both = await mount({ readAloud: true })
  check('the voice half reports its own dependency as ready',
    both.win.__voiceHotkey.dependency === true,
    JSON.stringify(both.win.__voiceHotkey.dependency))
  check('the read-aloud half reports its own dependency as ready',
    both.win.__voiceReadAloud !== undefined && both.win.__voiceReadAloud.dependency === true,
    JSON.stringify(both.win.__voiceReadAloud))
  check('each half subscribes to the service event on its own',
    both.serviceEvents.length === 2, String(both.serviceEvents.length))
  check('the detection layer keeps the ten slots', both.slots.length === 10, String(both.slots.length))

  const onlyVoice = await mount({})
  check('a missing read-aloud service leaves the voice verdict alone',
    onlyVoice.win.__voiceHotkey.dependency === true && onlyVoice.win.__voiceReadAloud.dependency === false,
    JSON.stringify({ voice: onlyVoice.win.__voiceHotkey.dependency, readAloud: onlyVoice.win.__voiceReadAloud.dependency }))
  for (const fn of onlyVoice.serviceEvents) fn('remote.speech', { ok: true })
  await flush()
  check('a voice service event does not flip the read-aloud verdict',
    onlyVoice.win.__voiceReadAloud.dependency === false,
    JSON.stringify(onlyVoice.win.__voiceReadAloud))
  // 事件按服务名路由：read-aloud 服务迟到时（get 先返回、事件再通知），
  // 朗读半立刻翻转，语音半不动。
  onlyVoice.state.readAloud = true
  for (const fn of onlyVoice.serviceEvents) fn('remote.readAloud', { ok: true })
  await flush()
  check('a late read-aloud service event flips only the read-aloud half',
    onlyVoice.win.__voiceReadAloud.dependency === true,
    JSON.stringify(onlyVoice.win.__voiceReadAloud))
}

// ---- Case 29: 朗读键位设置行（组件 3）：行级页面 + 双向键位互斥 -------------------
{
  // 两个组件各自注册行级配置页，所以「朗读键位」只出现在「语音朗读快捷键」那一行；
  // 行结构与语音键位行同构，保存时官方目录校验照旧，另加插件内部互斥：
  // 朗读键位不得与语音键位相同，两个方向都拦截（两份表单在同一个 profile 里，
  // 所以页面分开渲染、互斥仍然成立）。
  const mountPage = async (overrides, extraCtx) => {
    const { readAloudHotkey = '', readAloudDefaultHotkey = '', ...voiceOverrides } = overrides || {}
    const readAloudState = { hotkey: readAloudHotkey, defaultHotkey: readAloudDefaultHotkey }
    const state = {
      hotkey: 'ctrl+F8', defaultHotkey: '', autoSend: false, autoSendDelay: 0, autoSendBusy: 'queue',
      triggerMode: 'toggle', holdMinMs: 200, silenceAutoStop: false, silenceMs: 2000,
      ...voiceOverrides,
    }
    const ops = []
    const readAloudOps = []
    const form = {
      getSnapshot: () => ({ value: { ...state }, revision: 1 }),
      mutate: async (next) => {
        for (const op of next) { ops.push(op); state[op.path[0]] = op.value }
        return true
      },
      subscribe: () => () => {},
    }
    const readAloudForm = {
      getSnapshot: () => ({ value: { ...readAloudState }, revision: 1 }),
      mutate: async (next) => {
        for (const op of next) { readAloudOps.push(op); readAloudState[op.path[0]] = op.value }
        return true
      },
      subscribe: () => () => {},
    }
    const forms = {
      get: (ns) => (ns === 'include:voice-read-aloud' ? readAloudForm : form),
      describe: () => ({
        subscribe: () => () => {},
        ensure: async () => {},
        getSnapshot: () => ({
          view: {
            namespaces: [
              { ns: 'include:voice-hotkey', value: { ...state } },
              { ns: 'include:voice-read-aloud', value: { ...readAloudState } },
            ],
          },
        }),
      }),
    }
    const { doc, win, keydown } = makeDom()
    const made = makeReact()
    const plugin = load({ React: made.React, doc, win })
    const { ctx, slots } = makeCtx({ available: true, configForms: forms, ...(extraCtx || {}) })
    plugin.apply(ctx)
    await wait(120)
    // 朗读卡由朗读半渲染（另一个包的浏览器半），桩件不会自动展开函数子组件。
    const expand = (node) => {
      if (node === null || typeof node !== 'object') return node
      if (Array.isArray(node)) return node.flat(Infinity).map(expand)
      if (typeof node.type === 'function') return expand(made.render(node.type, node.props || {}))
      if (!Array.isArray(node.children)) return node
      return { ...node, children: node.children.flat(Infinity).map(expand) }
    }
    const voiceComponent = rowConfigComponent(slots, 'voice-hotkey')
    const readAloudComponent = rowConfigComponent(slots, 'voice-read-aloud')
    const redrawVoice = () => (voiceComponent === undefined ? null : expand(made.render(voiceComponent, {})))
    const redrawReadAloud = () => (readAloudComponent === undefined ? null : expand(made.render(readAloudComponent, {})))
    // 两个卡片的表单 hook 都要等自己的 effect 跑完才有值：先渲染一次挂上，flush 后再取树。
    redrawVoice()
    redrawReadAloud()
    await flush()
    return {
      voice: redrawVoice(), ra: redrawReadAloud(), redrawVoice, redrawReadAloud,
      state, ops, readAloudOps, keydown,
    }
  }
  const pick = (tree, label) => findNode(tree, (node) => node.props && node.props['aria-label'] === label)
  const allNodes = (node, out = []) => {
    out.push(node)
    if (Array.isArray(node.children)) {
      for (const child of node.children) if (child && typeof child === 'object') allNodes(child, out)
    }
    return out
  }
  const raRow = (tree) => allNodes(tree).find((node) => node.props && node.props['data-row'] === 'readaloud-keys')
  const rowButton = (tree, text) => {
    const row = raRow(tree)
    return row && allNodes(row).find((node) => node.type === 'button'
      && Array.isArray(node.children) && node.children.join('') === text)
  }
  const record = async (page, side, label, event) => {
    const tree = side === 'ra' ? page.ra : page.voice
    const target = pick(tree, label)
    if (target === undefined) throw new Error('capture field missing: ' + label)
    target.props.onFocus()
    await flush()
    const mid = side === 'ra' ? page.redrawReadAloud() : page.redrawVoice()
    pressKey(page.keydown, event)
    await flush()
    const after = side === 'ra' ? page.redrawReadAloud() : page.redrawVoice()
    return after
  }

  const shown = await mountPage({ readAloudHotkey: 'ctrl+F9' })
  check('the read-aloud key row renders on its own page with the saved binding',
    raRow(shown.ra) !== undefined
      && pick(shown.ra, '朗读键位录制框') !== undefined
      && pick(shown.ra, '朗读键位录制框').props.value === 'Ctrl+F9',
    JSON.stringify({ row: raRow(shown.ra) !== undefined, value: pick(shown.ra, '朗读键位录制框') && pick(shown.ra, '朗读键位录制框').props.value }))
  check('the read-aloud row shows title and the effective binding like the voice row',
    textOf(raRow(shown.ra)).includes('朗读键位') && textOf(raRow(shown.ra)).includes('默认键位：')
      && textOf(raRow(shown.ra)).includes('Ctrl+F9')
      && textOf(raRow(shown.ra)).includes('当前生效'),
    textOf(raRow(shown.ra)).slice(0, 200))

  const clashRa = await mountPage({ hotkey: 'ctrl+F8', readAloudHotkey: '' })
  const clashRaTree = await record(clashRa, 'ra', '朗读键位录制框', { key: 'F8', code: 'F8', ctrlKey: true, metaKey: false, altKey: false, shiftKey: false })
  await rowButton(clashRaTree, '保存').props.onClick()
  await flush()
  const clashRaAfter = clashRa.redrawReadAloud()
  check('saving a read-aloud key equal to the voice key is blocked',
    clashRa.readAloudOps.length === 0
      && textOf(clashRaAfter).includes('无法保存：这个组合已配给语音键位，请换一个键。'),
    JSON.stringify({ rao: clashRa.readAloudOps, text: textOf(clashRaAfter).slice(-200) }))

  const clashMic = await mountPage({ hotkey: '', readAloudHotkey: 'ctrl+F8' })
  const clashMicTree = await record(clashMic, 'voice', '快捷键录制框', { key: 'F8', code: 'F8', ctrlKey: true, metaKey: false, altKey: false, shiftKey: false })
  const micSave = findNode(clashMicTree, (node) => node.props && typeof node.props.onClick === 'function' && textOf(node) === '保存')
  await micSave.props.onClick()
  await flush()
  check('saving a voice key equal to the read-aloud key is blocked from the other side',
    !clashMic.ops.some((op) => op.path[0] === 'hotkey')
      && textOf(clashMic.redrawVoice()).includes('无法保存：这个组合已配给朗读键位，请换一个键。'),
    JSON.stringify(clashMic.ops))

  const valid = await mountPage({ hotkey: 'ctrl+F8', readAloudHotkey: '' })
  const validTree = await record(valid, 'ra', '朗读键位录制框', { key: 'F9', code: 'F9', ctrlKey: true, metaKey: false, altKey: false, shiftKey: false })
  await rowButton(validTree, '保存').props.onClick()
  await flush()
  check('a distinct read-aloud key saves into its own field',
    valid.readAloudOps.some((op) => op.path[0] === 'hotkey' && String(op.value).toLowerCase() === 'ctrl+f9')
      && textOf(valid.redrawReadAloud()).includes('已保存'),
    JSON.stringify({ ops: valid.ops, readAloudOps: valid.readAloudOps }))

  const restore = await mountPage({ readAloudHotkey: '', readAloudDefaultHotkey: 'ctrl+F7' })
  await rowButton(restore.ra, '恢复默认').props.onClick()
  await flush()
  check('restoring the read-aloud default writes the read-aloud field',
    restore.readAloudOps.some((op) => op.path[0] === 'hotkey' && String(op.value).toLowerCase() === 'ctrl+f7'),
    JSON.stringify(restore.readAloudOps))

  const asDefault = await mountPage({ readAloudHotkey: 'ctrl+F9', readAloudDefaultHotkey: '' })
  await rowButton(asDefault.ra, '设为默认').props.onClick()
  await flush()
  check('set-as-default writes the read-aloud default field',
    asDefault.readAloudOps.some((op) => op.path[0] === 'defaultHotkey' && String(op.value).toLowerCase() === 'ctrl+f9'),
    JSON.stringify(asDefault.readAloudOps))

  const wipe = await mountPage({ readAloudHotkey: 'ctrl+F9' })
  await rowButton(wipe.ra, '清空').props.onClick()
  await flush()
  check('clearing the read-aloud key writes an empty binding',
    wipe.readAloudOps.some((op) => op.path[0] === 'hotkey' && op.value === ''), JSON.stringify(wipe.readAloudOps))

  const bothSame = await mountPage({ hotkey: 'ctrl+F8', readAloudHotkey: 'ctrl+F8' })
  check('a saved read-aloud key equal to the voice key shows a persistent warning',
    textOf(bothSame.ra).includes('朗读键位与语音键位相同，两个功能会同时响应；请改掉其中一个。'),
    textOf(bothSame.ra).slice(0, 300))

  const officialRa = await mountPage({ hotkey: 'ctrl+F9', readAloudHotkey: 'ctrl+F8' }, {
    shortcuts: {
      catalog: {
        getSnapshot: () => [{ id: 'settings.open', label: '打开设置', binding: { code: 'F8', modifiers: ['control'] } }],
        subscribe: () => () => {},
      },
      describeBinding(binding) {
        const conflicts = binding.code === 'F8' && binding.modifiers.join('+') === 'control' ? ['settings.open'] : []
        return { binding, keys: [binding.code], issue: null, conflicts }
      },
    },
  })
  check('a saved read-aloud key conflicting with the official catalog shows the occupation note',
    textOf(officialRa.ra).includes('打开设置') && textOf(officialRa.ra).includes('占用'),
    textOf(officialRa.ra).slice(0, 300))

  // 组件拆分：朗读是独立组件，对应命名空间缺席（组件被禁用）时它的表整个消失，
  // 语音表不受影响；反过来亦然。
  // 行级配置页：宿主按 `<bundle>#<行 id>` 取组件，两行各挂各的卡。
  const mountRow = async (rowId) => {
    const made = makeReact()
    const { doc, win } = makeDom()
    const plugin = load({ React: made.React, doc, win })
    const { ctx, slots } = makeCtx({ available: true })
    plugin.apply(ctx)
    await wait(120)
    const wanted = '@shuning0128/dsh-voice-hotkey#' + rowId
    const entry = slots.find((slot) => slot.key === 'plugins.row.config'
      && slot.registration && slot.registration.registration
      && slot.registration.registration.key === wanted)
    const expand = (node) => {
      if (node === null || typeof node !== 'object') return node
      if (Array.isArray(node)) return node.flat(Infinity).map(expand)
      if (typeof node.type === 'function') return expand(made.render(node.type, node.props || {}))
      if (!Array.isArray(node.children)) return node
      return { ...node, children: node.children.flat(Infinity).map(expand) }
    }
    const redraw = () => (entry === undefined ? null : expand(made.render(entry.registration.component, {})))
    redraw()
    await flush()
    return { tree: redraw(), redraw }
  }

  // 行级配置页：点语音那一行只看到语音的设置，点朗读那一行只看到朗读的设置。
  const voiceRow = await mountRow('voice-hotkey')
  check('the voice row page shows only the voice settings',
    pick(voiceRow.tree, '快捷键录制框') !== undefined
      && textOf(voiceRow.tree).includes('触发方式')
      && pick(voiceRow.tree, '朗读键位录制框') === undefined,
    textOf(voiceRow.tree).slice(0, 200))
  const readAloudRow = await mountRow('voice-read-aloud')
  check('the read-aloud row page shows only the read-aloud settings',
    pick(readAloudRow.tree, '朗读键位录制框') !== undefined
      && pick(readAloudRow.tree, '快捷键录制框') === undefined
      && !textOf(readAloudRow.tree).includes('触发方式'),
    textOf(readAloudRow.tree).slice(0, 200))
}

// ---- Case 30: 检测层补测（focus / visible）与无轮询回归 -------------------------
{
  // Cordis 在服务挂载和撤下时都发 internal/service，所以不再 1.5 秒轮询；
  // 服务事件兜不住的场景（如外壳恢复窗口才补挂服务）由窗口 focus 与页面
  // 重新可见这两个时机补测；measure 只在结论真变化时通知，正常启动不闪红字。
  const mount = async (stateOverrides) => {
    const state = { available: true, ...stateOverrides }
    const { doc, win, focus, documentListeners } = makeDom()
    const { React } = makeReact()
    const plugin = load({ React, doc, win })
    const { ctx, serviceEvents } = makeCtx(state)
    plugin.apply(ctx)
    await wait(250)
    return { win, focus, documentListeners, serviceEvents, state }
  }

  const late = await mount({ available: false })
  check('a settled missing dependency stays false until something re-measures',
    late.win.__voiceHotkey.dependency === false, String(late.win.__voiceHotkey.dependency))
  late.state.available = true
  fireFocus(late.focus)
  await flush()
  check('a window focus re-measure flips a late-mounted voice service',
    late.win.__voiceHotkey.dependency === true, String(late.win.__voiceHotkey.dependency))

  const shown = await mount({ available: false })
  shown.state.available = true
  fireVisibility(shown.documentListeners, 'visible')
  await flush()
  check('a page-visible re-measure flips a late-mounted voice service',
    shown.win.__voiceHotkey.dependency === true, String(shown.win.__voiceHotkey.dependency))

  const idle = await mount({ available: true, readAloud: true })
  check('a settled ready pair reports both verdicts before the idle probe',
    idle.win.__voiceHotkey.dependency === true && idle.win.__voiceReadAloud.dependency === true,
    JSON.stringify([idle.win.__voiceHotkey.dependency, idle.win.__voiceReadAloud.dependency]))
  idle.state.available = false
  await wait(1700)
  check('no polling flips the verdict when the service disappears without an event',
    idle.win.__voiceHotkey.dependency === true, String(idle.win.__voiceHotkey.dependency))

  const stack = await (async () => {
    const { doc, win, focus, documentListeners } = makeDom()
    const plugin = load({ React: makeReact().React, doc, win })
    const first = makeCtx({ available: true })
    const second = makeCtx({ available: true })
    plugin.apply(first.ctx)
    plugin.apply(second.ctx)
    const counts = { focus: focus.length, visibility: documentListeners.length }
    for (const dispose of second.effects) dispose()
    for (const dispose of first.effects) dispose()
    return { counts, after: { focus: focus.length, visibility: documentListeners.length } }
  })()
  // 两个浏览器半各挂一个 focus 补测；语音半另有自己的 visibilitychange（工具条跟随），
  // 加上检测层的补测，一共三条。
  check('repeat apply leaves one set of re-measure listeners per half',
    stack.counts.focus === 2 && stack.counts.visibility === 3, JSON.stringify(stack.counts))
  check('final cleanup removes the re-measure listeners too',
    stack.after.focus === 0 && stack.after.visibility === 0, JSON.stringify(stack.after))
}

// ---- Case 31: 朗读通路：目标登记 → plan/synthesize → 播放与停止 ------------------
{
  // 热键读「当前会话最近一条已定稿回复」：assistant-actions 槽位上的隐身探针
  // 把 (sessionId, messageId) 登记进目标表；触发时 plan() 拿切段，synthesize()
  // 逐段取 base64 PCM 帧排队播放；同一目标再按一次即停止，中止后不再拉段。
  const pcmBase64 = READ_ALOUD_TEST_PCM
  const mountReadAloud = async (service) => {
    const audio = makeFakeReadAloudAudio()
    const { doc, win, keydown } = makeDom()
    const made = makeReact()
    const plugin = load({ React: made.React, doc, win })
    // 播放引擎在按键手势回调里同步 new AudioContext；桩直接给一份假件。
    win.AudioContext = function () { return audio.context }
    const { ctx, slots } = makeCtx({
      available: true,
      readAloud: service,
      configForms: makeForms('ctrl+F8', { readAloudHotkey: 'ctrl+F9' }),
    })
    plugin.apply(ctx)
    await wait(120)
    mountComposer({ made, applied: { slots }, dom: doc, getPhase: () => null, setPhase: () => {},
      input: { draft: '', draftRev: 1, phase: 'plain', attachments: [] } })
    const probeEntry = slots.find((slot) => slot.id === 'voice-hotkey-read-aloud-target')
    made.render(probeEntry.registration.component, { sessionId: 'session-1', messageId: 'msg-9' })
    await flush()
    return { audio, keydown, win }
  }
  const pressReadAloud = (keydown) => pressKey(keydown, { key: 'F9', code: 'F9', ctrlKey: true, metaKey: false, altKey: false, shiftKey: false })

  const plans = []
  const synth = []
  const streaming = {
    plan: async (request) => {
      plans.push(request)
      return { ok: true, value: { seq: 7, voice: 'zh_female', sampleRate: 16000,
        segments: [{ start: 0, end: 100 }, { start: 100, end: 200 }], dispatchBelowMs: 60000 } }
    },
    synthesize: async function* (request) {
      synth.push(request)
      yield { pcm: pcmBase64 }
    },
  }
  const full = await mountReadAloud(streaming)
  const prevented = pressReadAloud(full.keydown)
  check('the read-aloud hotkey is consumed once a target is registered', prevented === true)
  await wait(60)
  check('the trigger plans the registered finalized reply',
    plans.length === 1 && plans[0].sessionId === 'session-1' && plans[0].messageId === 'msg-9',
    JSON.stringify(plans))
  check('both segments are synthesized in reading order',
    synth.length === 2 && synth[0].seq === 7 && synth[0].voice === 'zh_female'
      && synth[0].start === 0 && synth[1].start === 100 && synth[1].end === 200,
    JSON.stringify(synth))
  check('decoded frames are queued into the audio player', full.audio.started.length === 2, String(full.audio.started.length))
  check('playback is marked active while audio is pending',
    full.win.__voiceReadAloud.reading === true, String(full.win.__voiceReadAloud.reading))
  await wait(450)
  check('playback drains and closes the player when the reading finishes',
    full.audio.closes.length === 1 && full.win.__voiceReadAloud.reading === false,
    JSON.stringify({ closes: full.audio.closes.length, active: full.win.__voiceReadAloud.reading }))

  let releaseFirst
  const gate = new Promise((resolve) => { releaseFirst = resolve })
  const gatedSynth = []
  const gated = {
    plan: async () => ({ ok: true, value: { seq: 3, voice: 'v', sampleRate: 16000,
      segments: [{ start: 0, end: 100 }, { start: 100, end: 200 }], dispatchBelowMs: 60000 } }),
    synthesize: async function* (request, signal) {
      gatedSynth.push(request)
      if (request.start === 0) await gate
      if (signal && signal.aborted) return
      yield { pcm: pcmBase64 }
    },
  }
  const stopCase = await mountReadAloud(gated)
  pressReadAloud(stopCase.keydown)
  await wait(40)
  check('a gated stream keeps the reading active mid-flight',
    gatedSynth.length === 1 && stopCase.win.__voiceReadAloud.reading === true,
    JSON.stringify({ synth: gatedSynth.length, active: stopCase.win.__voiceReadAloud.reading }))
  pressReadAloud(stopCase.keydown)
  await wait(40)
  check('pressing the read-aloud key again stops the ongoing reading',
    stopCase.win.__voiceReadAloud.reading === false && stopCase.audio.closes.length === 1,
    JSON.stringify({ active: stopCase.win.__voiceReadAloud.reading, closes: stopCase.audio.closes.length }))
  releaseFirst()
  await wait(60)
  check('an aborted reading does not request further segments or enqueue stale frames',
    gatedSynth.length === 1 && stopCase.audio.started.length === 0,
    JSON.stringify({ synth: gatedSynth.length, started: stopCase.audio.started.length }))
}

// ---- Case 32: 朗读门控与录音互斥 ------------------------------------------------
{
  // 缺依赖时朗读键不拦键（与语音键一致）；没有可朗读目标、录音中触发都给出
  // 原因；朗读播放中按语音键先停朗读再开始录音。
  const hintOf = (made, slots, id = 'voice-read-aloud-hint') => {
    const entry = slots.find((slot) => slot.id === id)
    return entry === undefined ? '' : textOf(made.render(entry.registration.component, {}))
  }
  const pressReadAloud = (keydown) => pressKey(keydown, { key: 'F9', ctrlKey: true, metaKey: false, altKey: false, shiftKey: false })
  const composerInput = { draft: '', draftRev: 1, phase: 'plain', attachments: [] }
  const mountGate = async (readAloud) => {
    const { doc, win, keydown } = makeDom()
    const made = makeReact()
    const plugin = load({ React: made.React, doc, win })
    const { ctx, slots } = makeCtx({
      available: true,
      readAloud,
      configForms: makeForms('ctrl+F8', { readAloudHotkey: 'ctrl+F9' }),
    })
    plugin.apply(ctx)
    await wait(120)
    return { doc, win, keydown, made, slots }
  }

  const missing = await mountGate(false)
  const missingPrevented = pressReadAloud(missing.keydown)
  check('the read-aloud hotkey stays with the browser while the plugin is missing',
    missingPrevented === false && hintOf(missing.made, missing.slots).includes('朗读插件未启用'),
    hintOf(missing.made, missing.slots))

  const idlePlans = []
  const idle = await mountGate({ plan: async (request) => { idlePlans.push(request); return { ok: false, error: new Error('never') } } })
  const idlePrevented = pressReadAloud(idle.keydown)
  check('a session without a finalized reply explains itself and consumes the key',
    idlePrevented === true && idlePlans.length === 0
      && hintOf(idle.made, idle.slots).includes('当前会话还没有可朗读的回复'),
    hintOf(idle.made, idle.slots))

  const busyPlans = []
  const busy = await mountGate({ plan: async (request) => { busyPlans.push(request); return { ok: false, error: new Error('never') } } })
  mountComposer({ made: busy.made, applied: { slots: busy.slots }, dom: busy.doc, getPhase: () => 'recording',
    setPhase: () => {}, input: composerInput })
  busy.made.render(busy.slots.find((slot) => slot.id === 'voice-hotkey-read-aloud-target').registration.component,
    { sessionId: 'session-1', messageId: 'msg-9' })
  await flush()
  const busyPrevented = pressReadAloud(busy.keydown)
  await flush()
  check('a read-aloud trigger during recording is refused without planning',
    busyPrevented === true && busyPlans.length === 0
      && hintOf(busy.made, busy.slots).includes('正在录音，请先结束录音再朗读'),
    hintOf(busy.made, busy.slots))

  let release
  const gate = new Promise((resolve) => { release = resolve })
  const audio = makeFakeReadAloudAudio()
  const gated = {
    plan: async () => ({ ok: true, value: { seq: 5, voice: 'v', sampleRate: 16000,
      segments: [{ start: 0, end: 100 }], dispatchBelowMs: 60000 } }),
    synthesize: async function* (request, signal) {
      await gate
      if (signal && signal.aborted) return
      yield { pcm: READ_ALOUD_TEST_PCM }
    },
  }
  const interrupt = await mountGate(gated)
  interrupt.win.AudioContext = function () { return audio.context }
  const composer = mountComposer({ made: interrupt.made, applied: { slots: interrupt.slots }, dom: interrupt.doc,
    getPhase: () => null, setPhase: () => {}, input: composerInput })
  interrupt.made.render(interrupt.slots.find((slot) => slot.id === 'voice-hotkey-read-aloud-target').registration.component,
    { sessionId: 'session-1', messageId: 'msg-2' })
  await flush()
  pressReadAloud(interrupt.keydown)
  await wait(40)
  check('the reading is active before the voice key arrives',
    interrupt.win.__voiceReadAloud.reading === true, String(interrupt.win.__voiceReadAloud.reading))
  pressKey(interrupt.keydown, { key: 'F8', ctrlKey: true, metaKey: false, altKey: false, shiftKey: false })
  await flush()
  check('the voice key stops the reading first and then starts recording',
    interrupt.win.__voiceReadAloud.reading === false && composer.clicks.includes('start')
      && audio.closes.length === 1,
    JSON.stringify({ active: interrupt.win.__voiceReadAloud.reading, clicks: composer.clicks, closes: audio.closes.length }))
  release()
  await wait(40)
}

// ---- Case 33: 配置页自检（挂不上时说人话）与识别方式说明 ------------------------
{
  // 同一次加载里先正常挂载拿到配置组件，再用「缺座位 / 表单形状不对」的上下文
  // 重新 apply：旧组件还挂在界面上，重渲染时应该把自检结论说出来。
  const mountConfig = async (second, settleMs = 0) => {
    const { doc, win } = makeDom()
    const made = makeReact()
    const plugin = load({ React: made.React, doc, win })
    const healthy = makeCtx({ available: true })
    plugin.apply(healthy.ctx)
    await flush()
    const entry = rowConfigEntry(healthy.slots, 'voice-hotkey')
    const component = entry.registration.component
    const before = HOOK_VIOLATIONS.length
    plugin.apply(makeCtx({ available: true, ...second }).ctx)
    await flush()
    // 自检有等待窗口：缺服务的场景要等窗口过去才会有结论。
    if (settleMs > 0) await wait(settleMs)
    const view = made.render(component, {})
    const tree = view && typeof view.type === 'function' ? made.render(view.type, view.props) : view
    return { text: textOf(tree), hookViolations: HOOK_VIOLATIONS.length - before }
  }

  const healthy = await mountConfig({})
  check('a page with seats and forms shows the recognition note',
    healthy.text.includes('本页不改变它') && healthy.text.includes('会产生费用'), healthy.text)
  check('a healthy page says nothing about a failed self-check',
    !healthy.text.includes('没挂载成功') && !healthy.text.includes('读不到设置表单'), healthy.text)

  const noSeats = await mountConfig({ slotsService: false }, 220)
  check('a page without the slot service reports the missing seats in plain words',
    noSeats.text.includes('界面组件没挂载成功'), noSeats.text)
  check('the missing-seat report keeps the config page hook count stable',
    noSeats.hookViolations === 0, String(noSeats.hookViolations))

  const badForms = await mountConfig({ configForms: null })
  check('a config service with the wrong shape is reported next to the placeholder',
    badForms.text.includes('读不到设置表单') && badForms.text.includes('配置尚未就绪'), badForms.text)
}

// ---- Case 34: 朗读播放器关闭被拒时不得冒出未处理的 Promise rejection --------------
{
  const rejections = []
  const onRejection = (reason) => rejections.push(reason && reason.message)
  process.on('unhandledRejection', onRejection)
  try {
    const { doc, win, keydown } = makeDom()
    const made = makeReact()
    const plugin = load({ React: made.React, doc, win })
    const audio = makeFakeReadAloudAudio()
    // Safari 的 close() 会异步 reject；这里让它真的 reject，检查客户端接不接得住。
    audio.context.close = async () => { throw new Error('safari close') }
    win.AudioContext = function () { return audio.context }
    const remote = {
      plan: async () => ({ ok: true, value: { seq: 1, voice: 'v', sampleRate: 16000,
        segments: [{ start: 0, end: 100 }], dispatchBelowMs: 0 } }),
      synthesize: async function* () { yield { pcm: READ_ALOUD_TEST_PCM } },
    }
    const applied = makeCtx({ available: true, readAloud: remote, configForms: makeForms('ctrl+F8', { readAloudHotkey: 'ctrl+F9' }) })
    plugin.apply(applied.ctx)
    await wait(120)
    mountComposer({ made, applied, dom: doc, getPhase: () => null, setPhase: () => {},
      input: { draft: '', draftRev: 1, phase: 'plain', attachments: [] } })
    made.render(applied.slots.find((slot) => slot.id === 'voice-hotkey-read-aloud-target').registration.component,
      { sessionId: 'session-1', messageId: 'msg-1' })
    await flush()
    pressKey(keydown, { key: 'F9', ctrlKey: true })
    await wait(60)
    pressKey(keydown, { key: 'F9', ctrlKey: true })
    await wait(80)
    check('a rejected AudioContext.close() does not surface as an unhandled rejection',
      rejections.length === 0, JSON.stringify(rejections))
  } finally {
    process.removeListener('unhandledRejection', onRejection)
  }
}

// ---- Case 35: 形状回退不得认领别的插件的命名空间 --------------------------------
{
  // describe() 列的是整个 profile 的命名空间；只按字段形状回退的话，
  // 本包两个命名空间都缺席时会把别人同形状的配置绑过来并写进别人家里。
  const foreign = {
    hotkey: 'ctrl+F8',
    defaultHotkey: '',
    autoSend: false,
    autoSendDelay: 0,
    autoSendBusy: 'queue',
    triggerMode: 'toggle',
    holdMinMs: 200,
  }
  const mixed = {
    get: () => undefined,
    describe: () => ({
      subscribe: () => () => {},
      ensure: async () => {},
      getSnapshot: () => ({ view: { namespaces: [{ ns: 'include:some-other-plugin', value: foreign }] } }),
    }),
  }
  const { doc, win } = makeDom()
  const made = makeReact()
  const plugin = load({ React: made.React, doc, win })
  const applied = makeCtx({ available: true, configForms: mixed })
  plugin.apply(applied.ctx)
  await flush()
  const entry = rowConfigEntry(applied.slots, 'voice-hotkey')
  const view = made.render(entry.registration.component, {})
  const tree = view && typeof view.type === 'function' ? made.render(view.type, view.props) : view
  check('a same-shaped namespace from another plugin is never claimed',
    textOf(tree).includes('配置尚未就绪') && !textOf(tree).includes('触发方式'), textOf(tree))
}

// ---- Case 36: Host 半的三个包 -------------------------------------------------
{
  // 客户端代码全靠这几个 Host 半的字段名对齐；以前只测 browser 半，
  // Host 半写错字段名要等到真机上才会暴露。
  const carrier = await import(new URL('../index.js', import.meta.url))
  const voice = await import(new URL('../packages/voice/index.js', import.meta.url))
  const readAloud = await import(new URL('../packages/read-aloud/index.js', import.meta.url))
  check('the bundle package declares its own package name',
    carrier.name === '@shuning0128/dsh-voice-hotkey', carrier.name)
  check('the bundle package declares no config surface of its own',
    carrier.Config === undefined, String(carrier.Config))
  check('voice host half declares its own package name',
    voice.name === '@shuning0128/dsh-voice-hotkey-voice', voice.name)
  const voicePkg = JSON.parse(fs.readFileSync(new URL('../packages/voice/package.json', import.meta.url), 'utf8'))
  check('the voice package is the one that ships the browser half',
    voicePkg.dsh !== undefined && voicePkg.dsh.client !== undefined, JSON.stringify(voicePkg.dsh))
  check('each browser half registers under its own package name',
    JSON.stringify(clientRegistrationIds) === JSON.stringify([voicePkg.name, '@shuning0128/dsh-voice-hotkey-read-aloud']),
    JSON.stringify(clientRegistrationIds))
  check('read-aloud host half declares its own package name',
    readAloud.name === '@shuning0128/dsh-voice-hotkey-read-aloud', readAloud.name)
  check('every host half exposes a default export with apply',
    typeof carrier.default.apply === 'function' && typeof voice.default.apply === 'function'
      && typeof readAloud.default.apply === 'function')
  const voiceDefaults = voice.Config({}).get()
  check('voice host half defaults',
    JSON.stringify(voiceDefaults) === JSON.stringify({
      hotkey: '',
      defaultHotkey: '',
      triggerMode: 'toggle',
      holdMinMs: 200,
      silenceAutoStop: false,
      silenceMs: 2000,
      autoSend: false,
      autoSendDelay: 0,
      autoSendBusy: 'queue',
    }), JSON.stringify(voiceDefaults))
  check('voice host half keeps the values it is given',
    JSON.stringify(voice.Config({ triggerMode: 'hold', silenceMs: 3500 }).get()) === JSON.stringify({
      hotkey: '',
      defaultHotkey: '',
      triggerMode: 'hold',
      holdMinMs: 200,
      silenceAutoStop: false,
      silenceMs: 3500,
      autoSend: false,
      autoSendDelay: 0,
      autoSendBusy: 'queue',
    }))
  const readAloudDefaults = readAloud.Config({}).get()
  check('read-aloud host half only has the two key fields',
    JSON.stringify(readAloudDefaults) === JSON.stringify({ hotkey: '', defaultHotkey: '' }),
    JSON.stringify(readAloudDefaults))
  const rejected = (schema, value) => {
    try {
      schema(value)
      return false
    } catch {
      return true
    }
  }
  check('a wrong enum value is rejected by the host schema', rejected(voice.Config, { triggerMode: 'bogus' }))
  check('a non-numeric duration is rejected by the host schema', rejected(voice.Config, { holdMinMs: 'soon' }))
}

// ---- Case 37: 播放列表只读事件窗口 ---------------------------------------------
{
  // 事件窗口是整段会话的原始事件，插件只读它、不滚会话。这里把各种“不该进列表”
  // 的事件都塞进去：实时流块、用户消息、纯推理、被中断的回复、工具结果，
  // 以及同一 (turn, step) 的旧版本。
  const sessionWindow = {
    hasMore: true,
    entries: [
      { type: 'transient', event: { type: 'assistant/chunk', seq: 3 } },
      { type: 'event', event: { type: 'user/message', seq: 4, data: { message: { content: [{ type: 'text', text: '问题' }] } } } },
      { type: 'event', event: { type: 'assistant/message', seq: 10, data: { turn: 1, step: 1, message: { id: 'old', content: [{ type: 'text', text: '旧版本' }] } } } },
      { type: 'event', event: { type: 'assistant/message', seq: 12, data: { turn: 1, step: 1, message: { id: 'new', content: [{ type: 'text', text: '新版本的回答' }] } } } },
      { type: 'event', event: { type: 'assistant/message', seq: 14, data: { turn: 1, step: 2, message: { id: 'think', content: [{ type: 'reasoning', text: '想一想' }] } } } },
      { type: 'event', event: { type: 'assistant/message', seq: 18, data: { turn: 2, step: 1, message: { id: 'long', content: [{ type: 'text', text: '第二段回答内容很长很长很长很长很长很长' }] } } } },
      { type: 'event', event: { type: 'assistant/message', seq: 22, data: { turn: 3, step: 1, interrupted: true, message: { id: 'cut', content: [{ type: 'text', text: '被打断的半句' }] } } } },
      { type: 'event', event: { type: 'tool/result', seq: 26, data: { message: { content: [{ type: 'text', text: '工具输出' }] } } } },
      { type: 'event', event: { type: 'assistant/message', seq: 30, data: { turn: 4, step: 1, message: { id: 'plain', content: '字符串形态的内容' } } } },
    ],
  }
  const retained = []
  const released = []
  let olderPages = 0
  const sessions = {
    retain: (sessionId) => {
      const binding = {
        sessionId,
        session: { loadOlder: async () => { olderPages += 1 } },
        eventSource: { getSnapshot: () => sessionWindow },
      }
      retained.push(sessionId)
      return {
        sessionId,
        binding,
        ready: Promise.resolve(binding),
        release: () => { released.push(sessionId) },
      }
    },
  }
  const { doc, win } = makeDom()
  const plugin = load({ React: makeReact().React, doc, win })
  const applied = makeCtx({ available: true, configForms: makeForms('ctrl+F8'), sessions })
  plugin.apply(applied.ctx)
  const first = win.__voiceHotkey.playlist('s1')
  const second = win.__voiceHotkey.playlist('s1')
  check('the playlist only keeps finalized assistant text, newest version per step',
    first.entries.map((entry) => entry.messageId).join(',') === 'new,long,plain',
    JSON.stringify(first.entries))
  check('the playlist preview is the first 20 characters',
    first.entries[1].preview === '第二段回答内容很长很长很长很长很长很长'.slice(0, 20)
      && first.entries.every((entry) => entry.preview.length <= 20),
    JSON.stringify(first.entries[1]))
  check('the playlist reports more history from the event window',
    first.hasMore === true && first.supported === true, JSON.stringify(first))
  check('reading the same session twice keeps one reference',
    retained.length === 1 && second.entries.length === first.entries.length, JSON.stringify(retained))
  const older = await win.__voiceHotkey.playlistOlder('s1')
  check('loading older pages goes through the retained session',
    olderPages === 1 && older.entries.length === first.entries.length, String(olderPages))
  applied.effects[0]()
  check('the playlist releases its session reference when the plugin is disposed',
    released.join(',') === 's1', JSON.stringify(released))
}

// ---- Case 38: 配置页的播放列表读数（不打开 devtools 也能确认列表是通的）-----------
{
  // 配置页没有 composer，会话号由输入区角标登记；这里先挂角标再开配置页，
  // 走的是桌面端真实的顺序（先有会话，再点详情页）。
  const sessionWindow = {
    hasMore: false,
    entries: [
      { type: 'event', event: { type: 'assistant/message', seq: 4, data: { turn: 1, step: 1, message: { id: 'a', content: '第一条回答' } } } },
      { type: 'event', event: { type: 'assistant/message', seq: 8, data: { turn: 2, step: 1, message: { id: 'b', content: [{ type: 'text', text: '第二条回答' }] } } } },
    ],
  }
  const sessions = {
    retain: (sessionId) => {
      const binding = {
        sessionId,
        session: { loadOlder: async () => {} },
        eventSource: { getSnapshot: () => sessionWindow },
      }
      return { sessionId, binding, ready: Promise.resolve(binding), release: () => {} }
    },
  }
  const { doc, win } = makeDom()
  const made = makeReact()
  const plugin = load({ React: made.React, doc, win })
  const applied = makeCtx({ available: true, configForms: makeForms('ctrl+F8'), sessions })
  plugin.apply(applied.ctx)
  await flush()
  const badge = applied.slots.find((slot) => slot.key === 'conversation.input.right').registration.component
  made.render(badge, { sessionId: 's1', useInput: () => undefined, inputActions: {} })
  await flush()
  const renderConfig = () => {
    const view = made.render(rowConfigComponent(applied.slots, 'voice-hotkey'), {})
    return view && typeof view.type === 'function' ? made.render(view.type, view.props) : view
  }
  renderConfig()
  await flush()
  const text = textOf(renderConfig())
  check('the read-aloud card counts the replies that can be read',
    text.includes('这个会话可朗读 2 条回复'), text)
  check('the count is a note, not an alert', !text.includes('⚠ 这个会话可朗读'), text)
  applied.effects[0]()
}

// ---- Case 39: 播放列表面板 ------------------------------------------------------
{
  // 面板挂在会话工具条的徽标里：展开读一次事件窗口，行点击读那一条，
  // 打开「连续播放」后从该条一路读到最后；面板内部的热键一律放行。
  const window1 = {
    hasMore: true,
    entries: [
      { type: 'event', event: { type: 'assistant/message', seq: 10, data: { turn: 1, step: 1, message: { id: 'a1', content: [{ type: 'text', text: '第一条回答' }] } } } },
      { type: 'event', event: { type: 'assistant/message', seq: 12, data: { turn: 2, step: 1, message: { id: 'a2', content: [{ type: 'text', text: '第二条回答' }] } } } },
    ],
  }
  const plans = []
  const service = {
    async plan(request) {
      plans.push(request)
      return { ok: true, value: { seq: 1, voice: 'v', sampleRate: 16000, segments: [{ start: 0, end: 40 }], dispatchBelowMs: 0 } }
    },
    async *synthesize() {
      yield { pcm: READ_ALOUD_TEST_PCM }
    },
  }
  const sessions = {
    retain: (sessionId) => {
      const binding = { sessionId, session: { loadOlder: async () => {} }, eventSource: { getSnapshot: () => window1 } }
      return { sessionId, binding, ready: Promise.resolve(binding), release: () => {} }
    },
  }
  const audio = makeFakeReadAloudAudio()
  const { doc, win, keydown } = makeDom()
  win.AudioContext = function () { return audio.context }
  const made = makeReact()
  const plugin = load({ React: made.React, doc, win })
  const applied = makeCtx({ available: true, readAloud: service, sessions, configForms: makeForms('ctrl+F8') })
  plugin.apply(applied.ctx)
  await wait(80)
  mountComposer({ made, applied, dom: doc, getPhase: () => null, setPhase: () => {},
    input: { draft: '', draftRev: 1, phase: 'plain', attachments: [] }, sessionId: 's1' })
  const badgeEntry = applied.slots.find((slot) => slot.id === 'voice-hotkey-badge')
  const badgeProps = { sessionId: 's1' }
  // 输入区只留状态角标：列表入口收敛到右下角的悬浮球。
  const badgeTree = made.render(badgeEntry.registration.component, badgeProps)
  check('the toolbar badge is only the status icon', findNode(badgeTree, (node) => node.type === 'button'
    && (node.props['aria-label'] === '可朗读的回复' || node.props['aria-label'] === '收起可朗读的回复')) === undefined)
  const toggleOf = (tree) => findNode(tree, (node) => node.type === 'button'
    && (node.props['aria-label'] === '可朗读的回复' || node.props['aria-label'] === '收起可朗读的回复'))
  // 悬浮球：不点任何东西也该看得见，点开就是列表面板。
  const dockEntry = applied.slots.find((slot) => slot.id === 'voice-hotkey-playlist')
  const closed = made.render(dockEntry.registration.component, {})
  check('the floating dock is visible without any click', toggleOf(closed) !== undefined)
  check('the panel starts closed', !textOf(closed).includes('第一条回答'))
  toggleOf(closed).props.onClick()
  await flush()
  const open = made.render(dockEntry.registration.component, {})
  check('the panel lists readable replies in reading order',
    textOf(open).includes('1.') && textOf(open).includes('第一条回答') && textOf(open).includes('第二条回答'),
    textOf(open))
  check('the panel offers older history while the window has more', textOf(open).includes('加载更早'), textOf(open))
  const secondRow = findNode(open, (node) => node.type === 'button' && textOf(node).includes('第二条回答'))
  check('each row is a play button', secondRow !== undefined && typeof secondRow.props.onClick === 'function')
  secondRow.props.onClick()
  await wait(80)
  check('clicking a row reads exactly that reply',
    plans.length === 1 && plans[0].messageId === 'a2', JSON.stringify(plans))
  const checkbox = findNode(open, (node) => node.type === 'input' && node.props.type === 'checkbox')
  check('the panel offers a continuous playback switch', checkbox !== undefined)
  checkbox.props.onChange({ target: { checked: true } })
  await flush()
  const withQueue = made.render(dockEntry.registration.component, {})
  check('enabling continuous playback explains the per-reply billing',
    textOf(withQueue).includes('按条计费'), textOf(withQueue))
  const firstRow = findNode(withQueue, (node) => node.type === 'button' && textOf(node).includes('第一条回答'))
  firstRow.props.onClick()
  await wait(160)
  check('continuous playback queues the rest of the list',
    plans.length === 3 && plans[1].messageId === 'a1' && plans[2].messageId === 'a2', JSON.stringify(plans))
  // 面板内部的键鼠事件属于面板本身：不能开启录音、也不该被热键吞掉。
  const panelNode = {
    nodeType: 1,
    parentNode: null,
    hasAttribute: (name) => name === 'data-voice-hotkey-ui',
  }
  const preventedInside = pressKey(keydown, { key: 'F8', ctrlKey: true, target: panelNode })
  check('hotkeys do not fire from inside the plugin panel', preventedInside === false, String(preventedInside))
  const preventedOutside = pressKey(keydown, { key: 'F8', ctrlKey: true, target: { nodeType: 1, parentNode: null, hasAttribute: () => false } })
  check('the same hotkey still fires elsewhere', preventedOutside === true, String(preventedOutside))
  applied.effects[0]()
}

// ---- Case 40: 悬浮球的位置记在本地，且永远夹在视口内 ----
{
  const { doc, win } = makeDom()
  win.innerWidth = 1000
  win.innerHeight = 700
  const store = new Map()
  win.localStorage = {
    getItem: (key) => (store.has(key) ? store.get(key) : null),
    setItem: (key, value) => store.set(key, String(value)),
  }
  const made = makeReact()
  const plugin = load({ React: made.React, doc, win })
  const applied = makeCtx({ available: true, configForms: makeForms('mouse4'), win })
  plugin.apply(applied.ctx)
  await flush()
  const dock = win.__voiceHotkeyDock
  check('the dock clamps a position into the viewport', JSON.stringify(dock.clamp(5000, 5000)) === JSON.stringify({ x: 952, y: 652 }), JSON.stringify(dock.clamp(5000, 5000)))
  check('the dock keeps a small margin at the top left', JSON.stringify(dock.clamp(-40, -40)) === JSON.stringify({ x: 8, y: 8 }), JSON.stringify(dock.clamp(-40, -40)))
  dock.write({ x: 300, y: 200 })
  check('the dock remembers where it was dropped', JSON.stringify(dock.read()) === JSON.stringify({ x: 300, y: 200 }), JSON.stringify(dock.read()))
  applied.effects[0]()
}

// ---- Case 41: 两个半的键位解析必须逐项一致 ----
{
  const { doc, win } = makeDom()
  const made = makeReact()
  const plugin = load({ React: made.React, doc, win })
  const applied = makeCtx({ available: true, configForms: makeForms('ctrl+F8'), win })
  plugin.apply(applied.ctx)
  await flush()
  const voiceKeys = win.__voiceHotkeyKeys
  const readKeys = win.__voiceReadAloudKeys
  const samples = [
    '', 'ctrl+F8', 'primary+F8', 'ctrl+shift+f8', 'alt+mouse4', 'mouse4', 'middle',
    'ctrl+left', 'ctrl+right', 'ctrl+shift+1', 'ctrl++', 'ctrl+plus', 'ctrl+?',
    'num+', 'num1', 'F13', 'ctrl+', 'ctrl+alt+shift+z', 'shift+F8', 'ctrl+space',
    '鼠标下侧键', '鼠标中键（滚轮）', 'ctrl+鼠标上侧键', 'PgUp', 'ctrl+Del',
  ]
  const diffs = []
  for (const sample of samples) {
    const a = voiceKeys.parse(sample)
    const b = readKeys.parse(sample)
    const shapeA = a.error === undefined ? 'binding:' + (a.binding === null ? 'null' : voiceKeys.display(a.binding)) : 'error:' + a.error
    const shapeB = b.error === undefined ? 'binding:' + (b.binding === null ? 'null' : readKeys.display(b.binding)) : 'error:' + b.error
    if (shapeA !== shapeB) diffs.push(sample + ' → ' + shapeA + ' / ' + shapeB)
  }
  check('both halves parse every key the same way', diffs.length === 0, JSON.stringify(diffs))

  const events = [
    ['ctrl+F8', { key: 'F8', code: 'F8', ctrlKey: true, metaKey: false, altKey: false, shiftKey: false }],
    ['mouse4', { button: 3, ctrlKey: false, metaKey: false, altKey: false, shiftKey: false }],
    ['ctrl+left', { key: 'ArrowLeft', code: 'ArrowLeft', ctrlKey: true, metaKey: false, altKey: false, shiftKey: false }],
    ['ctrl+shift+1', { key: '!', code: 'Digit1', ctrlKey: true, metaKey: false, altKey: false, shiftKey: true }],
  ]
  const matchDiffs = []
  for (const [text, event] of events) {
    const a = voiceKeys.parse(text)
    const b = readKeys.parse(text)
    if (a.error !== undefined || b.error !== undefined) { matchDiffs.push(text + ' unparsable'); continue }
    const va = voiceKeys.matches(event, a.binding)
    const rb = readKeys.matches(event, b.binding)
    if (va !== rb) matchDiffs.push(text + ' → ' + va + ' / ' + rb)
  }
  check('both halves match the same physical events', matchDiffs.length === 0, JSON.stringify(matchDiffs))
  applied.effects[0]()
}

// 42. 键位写法的两份内联副本必须与 shared/hotkeys.js 逐字一致。
//     这条守的是「改了源忘了同步」：脚本负责写入，这条负责证明写入发生过。
{
  const START = '// >>> shared:hotkeys'
  const END = '// <<< shared:hotkeys'
  const readText = (path) => fs.readFileSync(new URL(path, import.meta.url), 'utf8').replace(/\r\n/gu, '\n')

  const sourceLines = readText('../shared/hotkeys.js').split('\n')
  while (sourceLines.length > 0 && sourceLines[sourceLines.length - 1].trim() === '') sourceLines.pop()

  const blocks = []
  for (const path of ['../packages/voice/client.js', '../packages/read-aloud/client.js']) {
    const lines = readText(path).split('\n')
    const starts = []
    const ends = []
    for (const [index, line] of lines.entries()) {
      const trimmed = line.trim()
      if (trimmed.startsWith(START)) starts.push(index)
      else if (trimmed.startsWith(END)) ends.push(index)
    }
    const name = path.replace('../packages/', '').replace('/client.js', '')
    check(`${name} has exactly one shared block`, starts.length === 1 && ends.length === 1, JSON.stringify({ starts, ends }))
    if (starts.length !== 1 || ends.length !== 1) continue
    const body = lines
      .slice(starts[0] + 1, ends[0])
      .map((line) => (line.startsWith('    ') ? line.slice(4) : line))
    blocks.push({ name, body })
  }

  for (const { name, body } of blocks) {
    const same = body.length === sourceLines.length && body.every((line, index) => line === sourceLines[index])
    const firstDiff = same ? -1 : body.findIndex((line, index) => line !== sourceLines[index])
    check(
      `${name} inlines shared/hotkeys.js verbatim`,
      same,
      same ? '' : `first difference at line ${firstDiff + 1}: ${JSON.stringify(body[firstDiff])} / ${JSON.stringify(sourceLines[firstDiff])}`,
    )
  }
}

// 全套跑完，任何组件的 hook 数量都不得在中途变化。
check('no component ever changed its hook count', HOOK_VIOLATIONS.length === 0, JSON.stringify(HOOK_VIOLATIONS))

console.log(process.exitCode ? 'FAILURES' : 'ALL PASS (cases 1-42)')
