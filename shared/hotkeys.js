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
