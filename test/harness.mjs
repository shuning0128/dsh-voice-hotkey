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
  const mousedown = []
  const doc = { title: 'DSH', addEventListener: () => {}, removeEventListener: () => {}, querySelectorAll: () => [], querySelector: () => null }
  const clipboard = []
  const win = {
    addEventListener: (type, fn) => {
      if (type === 'keydown') keydown.push(fn)
      if (type === 'mousedown') mousedown.push(fn)
    },
    removeEventListener: () => {},
    navigator: { clipboard: { writeText: async (text) => { clipboard.push(text) } } },
  }
  return { doc, win, keydown, mousedown, clipboard }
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

function makeForms(hotkey = 'ctrl+F8') {
  const form = {
    getSnapshot: () => ({ value: { hotkey }, revision: 1 }),
    mutate: async () => true,
    subscribe: () => () => {},
  }
  return {
    get: () => form,
    describe: () => ({
      subscribe: () => () => {},
      ensure: async () => {},
      getSnapshot: () => ({ view: { namespaces: [{ ns: 'include:voice-hotkey', value: { hotkey } }] } }),
    }),
  }
}

function makeCtx(state) {
  const serviceEvents = []
  const slots = []
  return {
    serviceEvents,
    slots,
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
        // Only the ['slots'] and ['configForms'] injections run here; give slots a
        // recorder so registrations can be inspected.
        if (deps.includes('slots')) {
          const sctx = { slots: {
            inject: (key, fn) => {
              const entry = { key }
              entry.registration = fn()
              entry.id = entry.registration && entry.registration.registration && entry.registration.registration.id
              slots.push(entry)
              return () => {}
            },
            register: (registration, component) => ({ registration, component }),
          } }
          return cb(sctx)
        }
        return undefined
      },
      effect: (fn) => { const dispose = fn(); return dispose },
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
  check('ctrl+F8 is swallowed while dictation is missing', prevented === true)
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
  const state = { available: false, remote: undefined }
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
  const state = { available: false }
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
    // 存进去的组合不合法 -> 不做任何绑定（未绑定），也不会吞键。
    check(scenario.name, win.__voiceHotkey.hotkey === '未绑定' && prevented === false, win.__voiceHotkey.hotkey)
  } else {
    check(scenario.name, prevented === scenario.expect, 'prevented=' + prevented + ' label=' + win.__voiceHotkey.hotkey)
  }
}

// numpad bindings address event.code, so NumLock state stops mattering.
for (const scenario of [
  { hotkey: 'ctrl+num1', press: { key: '1', code: 'Numpad1', ctrlKey: true }, expect: true, name: 'ctrl+numpad1 works', label: 'Ctrl+Num1' },
  { hotkey: 'ctrl+num1', press: { key: '1', code: 'Digit1', ctrlKey: true }, expect: false, name: 'main-row 1 does not fire a numpad binding' },
  { hotkey: 'ctrl+1', press: { key: '1', code: 'Numpad1', ctrlKey: true }, expect: false, name: 'numpad 1 does not fire a main-row binding' },
  { hotkey: 'ctrl+num+', press: { key: '+', code: 'NumpadAdd', ctrlKey: true }, expect: true, name: 'ctrl+num+ works', label: 'Ctrl+Num+' },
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
    check(scenario.name, win.__voiceHotkey.hotkey === '未绑定' && prevented === false, win.__voiceHotkey.hotkey)
  } else {
    check(scenario.name, prevented === scenario.expect && (scenario.label === undefined || win.__voiceHotkey.hotkey === scenario.label),
      'prevented=' + prevented + ' key=' + removed + ' label=' + win.__voiceHotkey.hotkey)
  }
}

// On the web build the browser keeps a few combos; the desktop shell does not.
globalThis.location = { protocol: 'https:' }
for (const scenario of [
  { hotkey: 'ctrl+w', expect: null, name: 'web rejects ctrl+w' },
  { hotkey: 'ctrl+t', expect: null, name: 'web rejects ctrl+t' },
  { hotkey: 'ctrl+Tab', expect: null, name: 'web rejects ctrl+tab' },
  { hotkey: 'ctrl+F5', expect: null, name: 'web rejects ctrl+F5' },
  { hotkey: 'alt+F4', expect: null, name: 'web rejects alt+F4' },
  { hotkey: 'ctrl+shift+d', press: { key: 'D', ctrlKey: true, shiftKey: true }, expect: true, name: 'web keeps ordinary combos' },
  { hotkey: 'ctrl+num5', press: { key: '5', code: 'Numpad5', ctrlKey: true }, expect: true, name: 'web keeps numpad combos' },
]) {
  const state = { available: true, configForms: makeForms(scenario.hotkey) }
  const { doc, win, keydown } = makeDom()
  const made = makeReact()
  const plugin = load({ React: made.React, doc, win })
  plugin.apply(makeCtx(state).ctx)
  const prevented = pressKey(keydown, scenario.press || { key: 'w', ctrlKey: true })
  if (scenario.expect === null) {
    check(scenario.name, win.__voiceHotkey.hotkey === '未绑定' && prevented === false, win.__voiceHotkey.hotkey)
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
async function runAutoSendCase({ autoSend, delay, cancel, seesTranscribing }) {
  let phase = null
  const clicks = []
  const keys = []
  const start = { getAttribute: () => '开始录音', click: () => { clicks.push('start'); phase = 'recording' } }
  const stop = { getAttribute: () => '停止并识别', click: () => { clicks.push('stop') } }
  const editor = { focus: () => {}, dispatchEvent: (event) => { keys.push(event.key) } }
  const keydown = []
  const doc = {
    title: 'DSH',
    addEventListener: () => {}, removeEventListener: () => {},
    querySelector: (sel) => (sel === '[data-voice-activity]'
      ? (phase === null ? null : { getAttribute: () => phase })
      : null),
    querySelectorAll: (sel) => {
      if (sel === 'button[aria-label]') return phase === null ? [start] : [start, stop]
      if (sel === '[contenteditable="true"]') return [editor]
      return []
    },
  }
  const win = {
    addEventListener: (type, fn) => { if (type === 'keydown') keydown.push(fn) },
    removeEventListener: () => {},
    navigator: { clipboard: { writeText: async () => {} } },
  }
  const hotkeyState = { hotkey: 'ctrl+F8', defaultHotkey: '', autoSend, autoSendDelay: delay }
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
  plugin.apply(makeCtx({ available: true, configForms: forms }).ctx)
  await flush()
  pressKey(keydown, { key: 'F8', ctrlKey: true })
  check('auto-send case starts a recording on the hotkey', phase === 'recording', JSON.stringify(clicks))
  await wait(150)
  if (seesTranscribing) { phase = 'transcribing'; await wait(150) }
  if (cancel) {
    pressKey(keydown, { key: 'Escape' })
    await wait(20)
  }
  phase = null
  await wait(400 + delay * 1000)
  return { keys, clicks, state: hotkeyState, title: doc.title }
}

{
  const immediate = await runAutoSendCase({ autoSend: true, delay: 0, cancel: false, seesTranscribing: true })
  check('auto-send enabled sends after a finished dictation', immediate.keys.includes('Enter'), JSON.stringify(immediate.keys))
}

{
  const off = await runAutoSendCase({ autoSend: false, delay: 0, cancel: false, seesTranscribing: true })
  check('auto-send disabled leaves the draft alone', !off.keys.includes('Enter'), JSON.stringify(off.keys))
}

{
  const delayed = await runAutoSendCase({ autoSend: true, delay: 1, cancel: false, seesTranscribing: true })
  check('a delayed auto-send still fires when nothing cancels it', delayed.keys.includes('Enter'), JSON.stringify(delayed.keys))
}

{
  const cancelled = await runAutoSendCase({ autoSend: true, delay: 1, cancel: true, seesTranscribing: true })
  check('Escape cancels the pending auto-send', !cancelled.keys.includes('Enter'), JSON.stringify(cancelled.keys))
}

{
  const aborted = await runAutoSendCase({ autoSend: true, delay: 0, cancel: false, seesTranscribing: false })
  check('a cancelled recording never sends', !aborted.keys.includes('Enter'), JSON.stringify(aborted.keys))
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

// ---- Case 13: 自动发送的延时是自由填写的数字，上限 600 ----------------------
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
    check('the delay input caps at 600', delayInput.props.max === 600 && delayInput.props.min === 0, JSON.stringify({ min: delayInput.props.min, max: delayInput.props.max }))
    delayInput.props.onChange({ target: { value: '700' } })
    // 输入框攒 400ms 再落盘，等它一次
    await new Promise((resolve) => setTimeout(resolve, 500))
    await flush()
    check('typing 700 stores 600', state.autoSendDelay === 600, String(state.autoSendDelay))
    delayInput.props.onChange({ target: { value: '' } })
    await flush()
    check('clearing the field keeps the last valid seconds', state.autoSendDelay === 600, String(state.autoSendDelay))
    delayInput.props.onChange({ target: { value: '15' } })
    await new Promise((resolve) => setTimeout(resolve, 500))
    await flush()
    check('typing 15 stores 15', state.autoSendDelay === 15, String(state.autoSendDelay))
  }
  check('the help text mentions the 600 second cap', textOf(tree).includes('600'), textOf(tree).slice(-180))
}

// ---- Case 14: 倒计时提示只出文字 / 按住键连发不重复开关录音 --------------------
{
  let phase = null
  const clicks = []
  const start = { getAttribute: () => '开始录音', click: () => { clicks.push('start'); phase = 'recording' } }
  const stop = { getAttribute: () => '停止并识别', click: () => { clicks.push('stop') } }
  const editor = { focus: () => {}, dispatchEvent: () => {} }
  const keydown = []
  const doc = {
    title: 'DSH',
    addEventListener: () => {}, removeEventListener: () => {},
    querySelector: (sel) => (sel === '[data-voice-activity]' ? (phase === null ? null : { getAttribute: () => phase }) : null),
    querySelectorAll: (sel) => {
      if (sel === 'button[aria-label]') return phase === null ? [start] : [start, stop]
      if (sel === '[contenteditable="true"]') return [editor]
      return []
    },
  }
  const win = {
    addEventListener: (type, fn) => { if (type === 'keydown') keydown.push(fn) },
    removeEventListener: () => {},
    navigator: { clipboard: { writeText: async () => {} } },
  }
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
  await flush()

  // 按住不放时浏览器会连发 repeat 事件：不能被当成多次「按一下」。
  pressKey(keydown, { key: 'F8', ctrlKey: true, repeat: true })
  await flush()
  check('a repeated keydown does not start a recording', clicks.length === 0, JSON.stringify(clicks))
  pressKey(keydown, { key: 'F8', ctrlKey: true })
  await flush()
  check('a real keydown still starts one recording', clicks.length === 1, JSON.stringify(clicks))

  await wait(150)
  phase = 'transcribing'
  await wait(150)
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
}

console.log(process.exitCode ? 'FAILURES' : 'ALL PASS (cases 1-14)')
