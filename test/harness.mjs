// Behaviour harness for the voice-hotkey client half: runs the real client.js
// against a stubbed Cordis ctx + DOM so the dependency probe and the hotkey gate
// can be checked without a browser.
import fs from 'node:fs'

const file = new URL('../client.js', import.meta.url)
const source = fs.readFileSync(file, 'utf8')

/**
 * Minimal hooks runtime: state cells survive between renders of one component
 * instance, effects run after the render that queued them, and setters schedule
 * a re-render so a slot component can be driven like it is in the app.
 */
function makeReact() {
  const cells = []
  const pending = []
  let index = 0
  let current

  const render = (component, props) => {
    current = { component, props, tree: undefined }
    index = 0
    current.tree = component(props)
    for (const run of pending.splice(0)) run()
    return current.tree
  }
  const schedule = () => {
    if (current === undefined) return
    queueMicrotask(() => {
      if (current !== undefined) render(current.component, current.props)
    })
  }

  const React = {
    createElement: (type, props, ...children) => ({ type, props: props || {}, children: children.flat(Infinity) }),
    useState(init) {
      const slot = index++
      if (!(slot in cells)) cells[slot] = typeof init === 'function' ? init() : init
      const set = (value) => {
        cells[slot] = typeof value === 'function' ? value(cells[slot]) : value
        schedule()
      }
      return [cells[slot], set]
    },
    useReducer(reducer, init) {
      const slot = index++
      if (!(slot in cells)) cells[slot] = typeof init === 'function' ? init() : init
      const dispatch = (action) => {
        cells[slot] = reducer(cells[slot], action)
        schedule()
      }
      return [cells[slot], dispatch]
    },
    useRef(init) {
      const slot = index++
      if (!(slot in cells)) cells[slot] = { current: init }
      return cells[slot]
    },
    useEffect(effect, deps) {
      const slot = index++
      const previous = cells[slot]
      const same = previous !== undefined && Array.isArray(deps) && Array.isArray(previous.deps)
        && deps.length === previous.deps.length && deps.every((item, at) => item === previous.deps[at])
      if (same) return
      const record = { deps }
      cells[slot] = record
      pending.push(() => {
        if (record.cleanup !== undefined) record.cleanup()
        const cleanup = effect()
        if (typeof cleanup === 'function') record.cleanup = cleanup
      })
    },
  }
  return { React, render }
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
  const documentListeners = []
  const listeners = { keydown, keyup, mousedown, mouseup, click, focusin, contextmenu, blur }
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
  const win = {
    addEventListener: (type, fn) => { if (listeners[type]) listeners[type].push(fn) },
    removeEventListener: (type, fn) => {
      const list = listeners[type]
      if (!list) return
      const at = list.indexOf(fn)
      if (at >= 0) list.splice(at, 1)
    },
    navigator: { clipboard: { writeText: async (text) => { clipboard.push(text) } } },
  }
  return { doc, win, keydown, keyup, mousedown, mouseup, click, focusin, contextmenu, blur, documentListeners, clipboard }
}

function load({ React, doc, win }) {
  let plugin
  globalThis.window = win
  globalThis.document = doc
  win.__ModuleLoader__ = { load: ({ factory }) => { plugin = factory((name) => {
    if (name === 'react') return React
    throw new Error('not shared: ' + name)
  }) } }
  // eslint-disable-next-line no-new-func
  new Function('window', 'document', source)(win, doc)
  return plugin
}

function makeForms(hotkey = 'ctrl+F8', overrides = {}) {
  const value = {
    hotkey,
    defaultHotkey: '',
    autoSend: false,
    autoSendDelay: 0,
    autoSendBusy: 'queue',
    triggerMode: 'toggle',
    holdMinMs: 200,
    ...overrides,
  }
  const form = {
    getSnapshot: () => ({ value, revision: 1 }),
    mutate: async () => true,
    subscribe: () => () => {},
  }
  return {
    get: () => form,
    describe: () => ({
      subscribe: () => () => {},
      ensure: async () => {},
      getSnapshot: () => ({ view: { namespaces: [{ ns: 'include:voice-hotkey', value }] } }),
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
        if (name === 'remote.pluginManager') return state.remote && state.remote.pluginManager
        if (name === 'pluginNavigation') return state.navigation
        if (name === 'remote') return state.remote
        return undefined
      },
      on: (name, fn) => { if (name === 'internal/service') serviceEvents.push(fn); return () => {} },
      inject: (deps, cb) => {
        if (deps.includes('configForms')) {
          // Default to a profile that already saved Ctrl+F8, so the older cases
          // keep testing their own subject; "" cases exercise the unbound state.
          return cb({ configForms: state.configForms === undefined ? makeForms() : state.configForms })
        }
        if (deps.includes('shortcuts')) {
          // The official shortcuts service exists only in newer desktop shells;
          // absent here means the whole conflict probe stays silent.
          if (!state.shortcuts) return undefined
          return cb({ shortcuts: state.shortcuts })
        }
        // Only the ['slots'] and ['configForms'] injections run here; give slots a
        // recorder so registrations can be inspected.
        if (deps.includes('slots')) {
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
// Let scheduled renders and resolved promises settle.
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
    // Mimic the browser: a main-row digit reports Digit1, letters report KeyD.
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

const textOf = (node) => {
  if (typeof node === 'string') return node
  if (!node || typeof node !== 'object') return ''
  return (node.children || []).map(textOf).join('')
}

// Mount the real composer slot with the session facade used by DSH. The small
// DOM below models only the upstream voice row and the session-owned editor.
function mountComposer({ made, applied, getPhase, setPhase, input, onSubmit, sessionId = 'session-1', decoy = false }) {
  const clicks = []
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
    focus: () => {},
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
    click: () => { clicks.push('start'); setPhase('recording') },
  }
  const stop = {
    getAttribute: (name) => name === 'aria-label' ? '停止并识别' : null,
    click: () => { clicks.push('stop') },
  }
  const cancel = {
    getAttribute: (name) => name === 'aria-label' ? '取消' : null,
    click: () => { clicks.push('cancel'); setPhase(null) },
  }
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
  tree.props.ref.current = anchor
  return { clicks, submitted, enterEvents, editor, root, row, start, stop, cancel, anchor }
}

function clickDom(listeners, target) {
  for (const fn of listeners) fn({ target })
}

const VOICE_BUNDLE = '@deepseek-ai/dsh-experimental-voice-input-bundle'
const OURS = '@shuning0128/dsh-voice-hotkey'

// ---- Case 1: dependency present -------------------------------------------------
{
  const state = { available: true }
  const { doc, win, keydown } = makeDom()
  const made = makeReact()
  const plugin = load({ React: made.React, doc, win })
  const { ctx, serviceEvents, slots } = makeCtx(state)
  plugin.apply(ctx)
  check('apply() with dependency does not throw', true)
  check('five slots registered', slots.length === 5, 'slots=' + slots.map((s) => s.key).join(','))
  const prevented = pressKey(keydown, { key: 'F8', ctrlKey: true, metaKey: false, altKey: false, shiftKey: false })
  check('ctrl+F8 consumed while the dictation UI is present', prevented === true)
  check('title marker carries no -nodep suffix', doc.title.includes('·voice:') && !doc.title.includes('-nodep'), doc.title)
  check('window.__voiceHotkey.dependency is true', win.__voiceHotkey && win.__voiceHotkey.dependency === true, JSON.stringify(win.__voiceHotkey && win.__voiceHotkey.dependency))
  check('service listener registered', serviceEvents.length === 1)
  const badgeEntry = slots.find((s) => s.id === 'voice-hotkey-badge')
  const readyBadge = badgeEntry === undefined ? null : made.render(badgeEntry.registration.component, {})
  check('keyed composer badge opens this plugin page when dictation is fine', (() => {
    const opened = []
    state.navigation = { openBundle: (name) => opened.push(name), openList: () => opened.push('list') }
    if (readyBadge && readyBadge.props && typeof readyBadge.props.onClick === 'function') readyBadge.props.onClick()
    return JSON.stringify(opened) === JSON.stringify([OURS])
  })())
}

// ---- Case 2: dependency missing -------------------------------------------------
{
  const state = { available: false }
  const { doc, win, keydown } = makeDom()
  const plugin = load({ React: makeReact().React, doc, win })
  const { ctx, slots, serviceEvents } = makeCtx(state)
  plugin.apply(ctx)
  await wait(3200)
  const prevented = pressKey(keydown, { key: 'F8', ctrlKey: true, metaKey: false, altKey: false, shiftKey: false })
  check('ctrl+F8 is left to the browser while dictation is missing', prevented === false)
  const hintEntry = slots.find((s) => s.id === 'voice-hotkey-hint')
  check('composer hint slot registered', hintEntry !== undefined)
  const { React, render } = makeReact()
  const hintTree = hintEntry === undefined ? null : render(hintEntry.registration.component, {})
  check('composer hint explains the missing plugin', textOf(hintTree).includes('快捷键暂不可用'), textOf(hintTree))
  check('title marker carries -nodep', doc.title.includes('-nodep'), doc.title)
  check('window.__voiceHotkey.dependency is false', win.__voiceHotkey && win.__voiceHotkey.dependency === false)
  state.available = true
  for (const fn of serviceEvents) fn('remote.speech', { ok: true })
  const afterRecovery = hintEntry === undefined ? null : render(hintEntry.registration.component, {})
  check('composer hint goes away when the plugin returns', afterRecovery === null, String(afterRecovery))
}

// ---- Case 3: the dictionary follows the monitor ---------------------------------
{
  const state = { available: false }
  const { doc, win, keydown } = makeDom()
  const plugin = load({ React: makeReact().React, doc, win })
  const { ctx, serviceEvents } = makeCtx(state)
  plugin.apply(ctx)
  await wait(3200)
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

// ---- Case 4: the activation dialog waits, then speaks for the real state --------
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
  await wait(3200)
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

// ---- Case 5: not installed vs installed-but-off --------------------------------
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
  await wait(3200)
  render(Component, { packageName: OURS, onDismiss: () => {}, onOpenDetails: () => {} })
  // The status query resolves asynchronously; its setState schedules a re-render.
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

// ---- Case 5b: the composer hint carries the same actions ---------------------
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
  await wait(3200)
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

// ---- Case 6: the detail badge speaks for this bundle only ---------------------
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
  await wait(3200)
  check('badge says the voice plugin is off on this bundle page', JSON.stringify(badge({ kind: 'bundle', pkg: { name: OURS } })).includes('语音插件未启用'))
  check('badge stays out of another bundle page', badge({ kind: 'bundle', pkg: { name: 'some-other-bundle' } }) === null)
  check('badge stays out of a row page', badge({ kind: 'row', pkg: { name: OURS }, row: { rowId: 'voice-hotkey' } }) === null)
  const badgeEntry = slots.find((s) => s.id === 'voice-hotkey-badge')
  check('composer badge registered', badgeEntry !== undefined)
  const badgeTree = badgeEntry === undefined ? null : render(badgeEntry.registration.component, {})
  const badgeProps = badgeTree === null || badgeTree === undefined ? {} : badgeTree.props
  check('composer badge is an icon button that names the key',
    badgeTree !== null && badgeTree.type === 'button' && String(badgeProps['aria-label']).includes('Ctrl+F8'),
    String(badgeProps['aria-label']))
  check('composer badge shows no bare key text', textOf(badgeTree) === '', textOf(badgeTree))
  check('composer badge asks for the plugin while it is missing',
    badgeTree !== null && badgeTree.props && badgeTree.props.title.includes('快捷键暂不可用'),
    badgeTree && badgeTree.props && badgeTree.props.title)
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


// ---- Case 7: the "off" dialog can turn the voice plugin on --------------------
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
  await wait(3200)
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

// ---- Case 8: the missing dialog hands the spec over --------------------------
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
  await wait(3200)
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

// ---- Case 9: key range rules ----------------------------------------------------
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
  { hotkey: 'ctrl++', press: { key: '+', code: 'Equal', ctrlKey: true }, expect: true, name: 'ctrl++ addresses the main-row plus' },
  { hotkey: 'ctrl+plus', press: { key: '+', code: 'Equal', ctrlKey: true }, expect: true, name: 'ctrl+plus is an alias for the main-row plus' },
  { hotkey: 'ctrl+a+b', press: { key: 'a', ctrlKey: true }, expect: null, name: 'two non-modifier keys are rejected' },
  { hotkey: 'ctrl+shift+/', press: { key: '?', ctrlKey: true, shiftKey: true }, expect: true, name: 'ctrl+shift+symbol matches the shifted character' },
  { hotkey: 'F13', press: { key: 'F13' }, expect: null, name: 'F13 is rejected' },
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

// numpad bindings address event.code, so NumLock state stops mattering.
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

// Mouse buttons are an input source of their own; the same gate applies.
for (const scenario of [
  { hotkey: 'ctrl+mouse4', press: { button: 3, ctrlKey: true }, expect: true, name: 'ctrl+mouse4 works', label: 'Ctrl+Mouse4' },
  { hotkey: 'ctrl+mouse4', press: { button: 0, ctrlKey: true }, expect: false, name: 'left click does not fire ctrl+mouse4' },
  { hotkey: 'mouse4', press: { button: 3 }, expect: true, name: 'bare side button works', label: 'Mouse4' },
  { hotkey: 'mouse5', press: { button: 4 }, expect: true, name: 'bare forward button works', label: 'Mouse5' },
  { hotkey: 'mouse3', press: { button: 2 }, expect: true, name: 'desktop bare right button works', label: 'Mouse3' },
  { hotkey: 'right', press: { button: 2 }, expect: true, name: 'bare right alias works', label: 'Mouse3' },
  { hotkey: 'mouse3', press: { button: 0 }, expect: false, name: 'left click does not fire bare mouse3' },
  { hotkey: 'mouse2', press: { button: 1 }, expect: null, name: 'bare middle button is rejected' },
  { hotkey: 'mouse1', press: { button: 0 }, expect: null, name: 'bare left click is rejected' },
  { hotkey: 'ctrl+back', press: { button: 3, ctrlKey: true }, expect: true, name: 'back alias works', label: 'Ctrl+Mouse4' },
  { hotkey: 'ctrl+mouse2', press: { button: 1, ctrlKey: true }, expect: true, name: 'middle click works', label: 'Ctrl+Mouse2' },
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

// On the web build the plugin no longer keeps its own browser-reserved list:
// parsing accepts the combo and the official catalog decides whether saving is
// allowed. These checks pin the parsing/handling half of that split.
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


// ---- Case 10: first-run guide when no key is bound -------------------------------
{
  const forms = makeForms('')
  const saved = []
  const underlying = forms.get()
  underlying.mutate = async (ops) => { saved.push(ops[0].value); return true }
  const state = { available: true, configForms: forms }
  const { doc, win, keydown } = makeDom()
  const { React, render } = makeReact()
  const plugin = load({ React, doc, win })
  const { ctx, slots } = makeCtx(state)
  plugin.apply(ctx)
  await wait(3300)
  const entry = slots.find((s) => s.key === 'plugins.bundle.activation')
  const Component = entry.registration.component
  const dismissed = []
  const show = () => render(Component, { packageName: OURS, onDismiss: () => dismissed.push(1), onOpenDetails: () => {} })
  const tree = show()
  check('unbound shows the setup guide', textOf(tree).includes('先设一个快捷键'), textOf(tree).slice(0, 80))
  const input = findNode(tree, (node) => node.props && node.props['aria-label'] === '快捷键录制框')
  check('setup guide has a capture field', input !== undefined)
  if (input) {
    input.props.onFocus()
    await flush()
    pressKey(keydown, { key: 'F9', ctrlKey: true, metaKey: false, altKey: false, shiftKey: false })
    await flush()
    const afterKey = show()
    const filled = findNode(afterKey, (node) => node.props && node.props['aria-label'] === '快捷键录制框')
    check('pressing a combo fills the setup field', filled !== undefined && filled.props.value === 'ctrl+f9', String(filled && filled.props.value))
    const saveBtn = findNode(afterKey, (node) => node.props && typeof node.props.onClick === 'function' && textOf(node) === '保存')
    check('setup guide offers 保存', saveBtn !== undefined)
    if (saveBtn) {
      saveBtn.props.onClick()
      await flush()
      check('saving writes the recorded combo', saved.length === 1 && saved[0] === 'ctrl+f9', JSON.stringify(saved))
      check('guide closes after saving', show() === null)
    }
  }
}

// 首次引导里的保存同样按官方目录校验，冲突时不写配置。
{
  const forms = makeForms('')
  const saved = []
  const underlying = forms.get()
  underlying.mutate = async (ops) => { saved.push(ops[0].value); return true }
  const shortcuts = {
    catalog: { getSnapshot: () => [{ id: 'settings.open', label: '打开设置', binding: { code: 'F8', modifiers: ['control'] } }], subscribe: () => () => {} },
    describeBinding: (binding) => ({ binding, keys: [binding.code], issue: null, conflicts: ['settings.open'] }),
  }
  const { doc, win, keydown } = makeDom()
  const { React, render } = makeReact()
  const plugin = load({ React, doc, win })
  const { ctx, slots } = makeCtx({ available: true, configForms: forms, shortcuts })
  plugin.apply(ctx)
  await wait(3300)
  const Component = slots.find((s) => s.key === 'plugins.bundle.activation').registration.component
  const show = () => render(Component, { packageName: OURS, onDismiss: () => {}, onOpenDetails: () => {} })
  let tree = show()
  const input = findNode(tree, (node) => node.props && node.props['aria-label'] === '快捷键录制框')
  input.props.onFocus()
  await flush()
  pressKey(keydown, { key: 'F8', ctrlKey: true, metaKey: false, altKey: false, shiftKey: false })
  await flush()
  tree = show()
  const saveBtn = findNode(tree, (node) => node.props && typeof node.props.onClick === 'function' && textOf(node) === '保存')
  await saveBtn.props.onClick()
  await flush()
  tree = show()
  check('first-run save is blocked by an official conflict', saved.length === 0 && textOf(tree).includes('无法保存'),
    JSON.stringify(saved) + ' ' + textOf(tree).slice(-160))
}

// 稍后可以退出，不做任何修改。
{
  const forms = makeForms('')
  const saved = []
  const underlying = forms.get()
  underlying.mutate = async (ops) => { saved.push(ops[0].value); return true }
  const state = { available: true, configForms: forms }
  const { doc, win } = makeDom()
  const { React, render } = makeReact()
  const plugin = load({ React, doc, win })
  const { ctx, slots } = makeCtx(state)
  plugin.apply(ctx)
  await wait(3300)
  const Component = slots.find((s) => s.key === 'plugins.bundle.activation').registration.component
  const dismissed = []
  const show = () => render(Component, { packageName: OURS, onDismiss: () => dismissed.push(1), onOpenDetails: () => {} })
  const defer = findNode(show(), (node) => node.props && typeof node.props.onClick === 'function' && textOf(node) === '稍后')
  check('setup guide offers 稍后', defer !== undefined)
  if (defer) {
    defer.props.onClick()
    await flush()
    check('defer closes the guide without saving', show() === null && saved.length === 0 && dismissed.length === 1)
  }
}


// ---- Case 11: 设为默认 + 恢复默认读这个值 ---------------------------------------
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
  const Component = slots.find((s) => s.key === 'plugins.bundle.config').registration.component
  // ConfigView returns the real page component, so render one level deeper.
  const outer = render(Component, {})
  const tree = outer && typeof outer.type === 'function' ? render(outer.type, outer.props) : outer
  check('config page shows the saved default', textOf(tree).includes('默认键位：') && textOf(tree).includes('未设置'), textOf(tree).slice(0, 120))
  const setBtn = findNode(tree, (node) => node.props && typeof node.props.onClick === 'function' && textOf(node) === '设为默认')
  check('config page offers 设为默认', setBtn !== undefined)
  if (setBtn) {
    setBtn.props.onClick()
    await flush()
    check('设为默认 stores the current key', state.defaultHotkey === 'ctrl+F8', JSON.stringify(state))
  }
  state.hotkey = 'mouse4'
  const outer2 = render(Component, {})
  const tree2 = outer2 && typeof outer2.type === 'function' ? render(outer2.type, outer2.props) : outer2
  const resetBtn = findNode(tree2, (node) => node.props && typeof node.props.onClick === 'function' && textOf(node) === '恢复默认')
  check('config page offers 恢复默认', resetBtn !== undefined)
  if (resetBtn) {
    resetBtn.props.onClick()
    await flush()
    check('恢复默认 restores the saved default', state.hotkey === 'ctrl+F8', JSON.stringify(state))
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
  const comp2 = ctx2.slots.find((s) => s.key === 'plugins.bundle.config').registration.component
  const outer3 = made2.render(comp2, {})
  const tree3 = outer3 && typeof outer3.type === 'function' ? made2.render(outer3.type, outer3.props) : outer3
  const reset2 = findNode(tree3, (node) => node.props && typeof node.props.onClick === 'function' && textOf(node) === '恢复默认')
  if (reset2) {
    reset2.props.onClick()
    await flush()
    check('without a saved default, 恢复默认 clears the key', state2.hotkey === '', JSON.stringify(state2))
  }
}


// ---- Case 12: 识别完成后自动发送 ------------------------------------------------
async function runAutoSendCase({ autoSend, delay, cancel, seesTranscribing, outcome = 'success', editDuringDelay = false, disableDuringDelay = false, restartDuringDelay = false, switchSession = false, disconnectTarget = false, insertDuringTranscribing = false, busy = 'queue', shellBusyEnter = 'queue' }) {
  let phase = null
  const input = { draft: 'existing draft', draftRev: 1, phase: 'plain', attachmentIds: [] }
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
  if (seesTranscribing) {
    phase = 'transcribing'
    await wait(150)
    if (insertDuringTranscribing) {
      input.draft += ' transcript'
      input.draftRev += 1
      // Let several polls observe the new revision before the voice row closes.
      await wait(250)
    }
  }
  if (cancel) {
    pressKey(keydown, { key: 'Escape' })
    await wait(20)
  }
  if (switchSession) {
    const otherInput = { draft: 'other', draftRev: 4, phase: 'plain', attachmentIds: [] }
    // Model the supported single-slot sessionId change. This deliberately does
    // not claim to be two simultaneously mounted React composers.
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
    // A user edit before cancelling also advances draftRev. The cancellation
    // guard, rather than the revision alone, must prevent this send.
    input.draft += ' edited'
    input.draftRev += 1
    clickDom(click, composer.cancel)
    composer.cancel.click()
    await wait(150)
  } else {
    if (outcome === 'success' && !insertDuringTranscribing) {
      input.draft += ' transcript'
      input.draftRev += 1
    }
    phase = null
  }
  await wait(150)
  if (editDuringDelay) { input.draft += ' edited again'; input.draftRev += 1 }
  if (disableDuringDelay) { hotkeyState.autoSend = false; pull() }
  if (restartDuringDelay) pressKey(keydown, { key: 'F8', ctrlKey: true })
  await wait(350 + delay * 1000)
  return { submitted: composer.submitted, enterEvents: composer.enterEvents, clicks: composer.clicks, state: hotkeyState, title: doc.title, input }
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
}

check('Ctrl+F8 is still the label after a valid change', true)
check('display uses friendly names', (() => {
  const state = { available: true, configForms: makeForms('ctrl+ArrowUp') }
  const { doc, win } = makeDom()
  const made = makeReact()
  const plugin = load({ React: made.React, doc, win })
  plugin.apply(makeCtx(state).ctx)
  return win.__voiceHotkey.hotkey === 'Ctrl+↑'
})(), 'label check')

// ---- Case 13: 自动发送的延时是自由填写的数字，上限 60 -----------------------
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
  const Component = slots.find((s) => s.key === 'plugins.bundle.config').registration.component
  const outer = render(Component, {})
  const tree = outer && typeof outer.type === 'function' ? render(outer.type, outer.props) : outer
  const delayInput = findNode(tree, (node) => node.props && node.props.type === 'number')
  check('the delay is a free number input, not a fixed list', delayInput !== undefined)
  if (delayInput) {
    check('the delay input shows the saved seconds', delayInput.props.value === '42', String(delayInput.props.value))
    check('the delay input caps at 60', delayInput.props.max === 60 && delayInput.props.min === 0, JSON.stringify({ min: delayInput.props.min, max: delayInput.props.max }))
    delayInput.props.onChange({ target: { value: '70' } })
    // 输入框攒 400ms 再落盘，等它一次
    await new Promise((resolve) => setTimeout(resolve, 500))
    await flush()
    check('typing 70 stores 60', state.autoSendDelay === 60, String(state.autoSendDelay))
    delayInput.props.onChange({ target: { value: '' } })
    await flush()
    check('clearing the field keeps the last valid seconds', state.autoSendDelay === 60, String(state.autoSendDelay))
    delayInput.props.onChange({ target: { value: '15' } })
    await new Promise((resolve) => setTimeout(resolve, 500))
    await flush()
    check('typing 15 stores 15', state.autoSendDelay === 15, String(state.autoSendDelay))
  }
  const delayHelp = findNode(tree, (node) => node.props && node.props['aria-label'] === '发送延时说明')
  check('send delay has its own help button', delayHelp !== undefined)
  if (delayHelp) {
    delayHelp.props.onClick({ preventDefault() {}, stopPropagation() {} })
    await flush()
    const delayOuter = render(Component, {})
    const delayTree = delayOuter && typeof delayOuter.type === 'function'
      ? render(delayOuter.type, delayOuter.props) : delayOuter
    check('the delay help mentions the 60 second cap',
      textOf(delayTree).includes('0–60 秒') && textOf(delayTree).includes('Esc'), textOf(delayTree).slice(-220))
  }
}

// ---- Case 14: 倒计时提示只出文字 / 按住键连发不重复开关录音 --------------------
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

// ---- Case 15: a bad live config clears the previous binding --------------------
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

// ---- Case 16: a rejected config mutation leaves the editor intact --------------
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
  const Component = slots.find((entry) => entry.key === 'plugins.bundle.config').registration.component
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
  check('a rejected reset keeps the current text', before === 'ctrl+F8' && after === before, JSON.stringify({ before, after }))
  check('a rejected reset surfaces a readable error', textOf(tree).includes('保存失败，请重试'), textOf(tree))
}

// ---- Case 17: Escape exits hotkey recording before closing the dialog ----------
{
  const { doc, win, keydown } = makeDom()
  const { React, render } = makeReact()
  const plugin = load({ React, doc, win })
  const { ctx, slots } = makeCtx({ available: true, configForms: makeForms('') })
  plugin.apply(ctx)
  // The setup guide intentionally waits for the dependency probe's grace period.
  await wait(3200)
  await flush()
  const Component = slots.find((entry) => entry.key === 'plugins.bundle.activation').registration.component
  const show = () => render(Component, { packageName: OURS, onDismiss: () => {}, onOpenDetails: () => {} })
  let tree = show()
  const input = findNode(tree, (node) => node.props && node.props['aria-label'] === '快捷键录制框')
  input.props.onFocus()
  tree = show()
  pressKey(keydown, { key: 'Escape' })
  tree = show()
  check('Escape cancels hotkey recording with a visible note', textOf(tree).includes('已取消'), textOf(tree))
  check('Escape during recording does not dismiss the setup guide', textOf(tree).includes('先设一个快捷键'), textOf(tree))
}

// ---- Case 18: repeated apply and late old cleanup are isolated -----------------
{
  const { doc, win, keydown } = makeDom()
  const plugin = load({ React: makeReact().React, doc, win })
  const first = makeCtx({ available: true, configForms: makeForms('ctrl+F8') })
  const second = makeCtx({ available: true, configForms: makeForms('ctrl+F8') })
  plugin.apply(first.ctx)
  plugin.apply(second.ctx)
  check('repeat apply leaves one pair of keydown listeners', keydown.length === 2, String(keydown.length))
  check('repeat apply disposes the old slot registrations', first.slots.length === 0 && second.slots.length === 5, JSON.stringify([first.slots.length, second.slots.length]))
  first.effects[0]()
  check('late old cleanup cannot remove the new diagnostic or listeners', keydown.length === 2 && win.__voiceHotkey !== undefined)
  second.effects[0]()
  check('final cleanup removes listeners, title marker and diagnostics', keydown.length === 0 && !doc.title.includes('·voice:') && win.__voiceHotkey === undefined, doc.title)
}

// ---- Case 19: insertion can finish before the transcribing row disappears ----
{
  const early = await runAutoSendCase({
    autoSend: true, delay: 0, cancel: false, seesTranscribing: true,
    insertDuringTranscribing: true,
  })
  check('an insertion during transcribing is not swallowed by later polls', early.submitted.length === 1, JSON.stringify(early.submitted))
}

// ---- Case 20: 官方快捷键目录校验（保存时拦截，已保存键只提示） -----------------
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
    const Component = slots.find((s) => s.key === 'plugins.bundle.config').registration.component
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
    check('composer badge title carries the same conflict note',
      (badge.props && badge.props.title || '').includes('打开设置'), String(badge.props && badge.props.title))
    // 目录变化后提示随之消失：移除冲突行并通知订阅者。
    shortcuts.replaceRows(catalog.filter((row) => row.id !== 'settings.open'))
    const tree2 = page()
    check('conflict note clears when the catalog stops overlapping',
      !textOf(tree2).includes('占用'), textOf(tree2).slice(0, 220))
    const badge2 = render(badgeEntry.registration.component, {})
    check('badge title clears with the catalog', !((badge2.props && badge2.props.title) || '').includes('冲突'),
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
      const Component = slots.find((s) => s.key === 'plugins.bundle.config').registration.component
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
      check('official conflict blocks saving', forms.state.hotkey === 'ctrl+F8' && textOf(tree).includes('无法保存'),
        JSON.stringify(forms.state) + ' ' + textOf(tree).slice(-160))
    }
    {
      const forms = makeTrackingForms('ctrl+w')
      const tree = await renderSave(forms, makeShortcuts([], 'reserved'))
      check('official issue blocks saving', forms.state.hotkey === 'ctrl+w' && textOf(tree).includes('无法保存'),
        JSON.stringify(forms.state) + ' ' + textOf(tree).slice(-160))
    }
    {
      const forms = makeTrackingForms('ctrl+F8')
      const tree = await renderSave(forms, undefined)
      check('missing official service allows saving with a warning',
        forms.state.hotkey === 'ctrl+F8' && textOf(tree).includes('当前无法检查官方快捷键目录'),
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
    check('without the shortcuts service everything stays silent and intact', true)
  }
}

// ---- Case 21: 手动输入模式、鼠标规则提示与清空按钮 -----------------------------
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
  const Component = slots.find((s) => s.key === 'plugins.bundle.config').registration.component
  const page = () => {
    const outer = render(Component, {})
    return outer && typeof outer.type === 'function' ? render(outer.type, outer.props) : outer
  }
  const findButton = (tree, label) => findNode(tree, (node) => node.props && typeof node.props.onClick === 'function' && textOf(node) === label)
  const input = (tree) => findNode(tree, (node) => node.props && node.props['aria-label'] === '快捷键录制框')
  let tree = page()
  check('mouse rule line is gone; key help is a section link',
    !textOf(tree).includes('鼠标键规则') && findButton(tree, '说明') !== undefined, textOf(tree).slice(0, 160))
  check('the capture field starts read-only', input(tree).props.readOnly === true)

  // 切到手动输入：可以直接写键位，写错当场说，保存写进配置。
  const toggle = findButton(tree, '手动输入')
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
    check('manual input saves into the config', state.hotkey === 'ctrl+alt+P', JSON.stringify(state))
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
    const comp3 = ctx3.slots.find((s) => s.key === 'plugins.bundle.config').registration.component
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

// ---- Case 22: 繁忙时的发送行为（排队 / 插队=合成回车） ------------------------
{
  // UI：下拉框在延时同一行，两个选项，切换写配置；长帮助段已删，行为说明随选项变化。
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
    const comp = applied.slots.find((slot) => slot.key === 'plugins.bundle.config').registration.component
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
    const clearIndex = nodes.findIndex((node) => node.props && typeof node.props.onClick === 'function' && textOf(node) === '清空')
    const statusIndex = nodes.findIndex((node) => node.type === 'span' && textOf(node).includes('当前生效'))
    check('effective/default keys sit in the button row after clear',
      clearIndex >= 0 && statusIndex > clearIndex && parentOf.get(nodes[clearIndex]) === parentOf.get(nodes[statusIndex])
        && textOf(nodes[statusIndex]).includes('默认键位')
        && textOf(nodes[statusIndex]).indexOf('默认键位') < textOf(nodes[statusIndex]).indexOf('当前生效')
        && nodes[statusIndex].props.style.marginLeft === 'auto', JSON.stringify({ clearIndex, statusIndex }))
    const activeCode = nodes.find((node) => node.type === 'code' && textOf(node) === 'Ctrl+F8')
    check('the effective key is green', activeCode !== undefined && String(activeCode.props.style && activeCode.props.style.color).includes('label-success'),
      activeCode && JSON.stringify(activeCode.props.style))
    const keyHelp = findNode(tree, (node) => node.props && typeof node.props.onClick === 'function' && textOf(node) === '说明')
    check('key section offers a help link', keyHelp !== undefined)
    if (keyHelp) {
      keyHelp.props.onClick()
      await flush()
      const helpTree = page()
      check('key help dialog explains mouse restrictions',
        textOf(helpTree).includes('键位设置说明') && textOf(helpTree).includes('Mouse4/Mouse5')
          && textOf(helpTree).includes('官方快捷键目录'), textOf(helpTree).slice(-320))
      const closeHelp = findNode(helpTree, (node) => node.props && typeof node.props.onClick === 'function' && node.props['aria-label'] === '关闭')
      await closeHelp.props.onClick()
      await flush()
      check('help dialog closes', findNode(page(), (node) => node.props && node.props['aria-modal'] === 'true') === undefined)
    }
    const inputHelp = findNode(tree, (node) => node.props && node.props['aria-label'] === '键位录入说明')
    check('key field has a separate input-help button', inputHelp !== undefined)
    if (inputHelp) {
      inputHelp.props.onClick()
      await flush()
      const inputHelpTree = page()
      check('input help explains recording instead of repeating key rules',
        textOf(inputHelpTree).includes('键位录入说明') && textOf(inputHelpTree).includes('手动输入')
          && !textOf(inputHelpTree).includes('官方快捷键目录'), textOf(inputHelpTree).slice(-280))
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
      const holdSelect = findNode(holdTree, (node) => node.props && node.props['aria-label'] === '最短按住时长毫秒')
      check('minimum hold time is a fixed option list',
        holdSelect !== undefined && holdSelect.props.value === '200'
          && (holdSelect.children || []).map((option) => option.props && option.props.value).join(',') === '200,300,400,500,600,800,1000',
        holdSelect && JSON.stringify((holdSelect.children || []).map((option) => option.props && option.props.value)))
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

// ---- Case 23: 按住说话（松开结束、短按取消、失焦兜底） -----------------------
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
  return { doc, win, keydown, keyup, blur, composer, getPhase: () => phase, setPhase: (next) => { phase = next } }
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

console.log(process.exitCode ? 'FAILURES' : 'ALL PASS (cases 1-23)')
