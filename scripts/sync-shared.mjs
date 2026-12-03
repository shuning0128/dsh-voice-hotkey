// 把 shared/hotkeys.js 内联进两个浏览器半的 client.js。
//
// 两个包不能互相 require（宿主只解析冻结模块表），所以键位写法只能是「同一份源码、
// 两处内联副本」。这个脚本就是那一步：按注释标记替换中间那段，标记以外的内容一个字不动。
//
//   node scripts/sync-shared.mjs           写入（改完 shared/hotkeys.js 后跑）
//   node scripts/sync-shared.mjs --check   只检查是否已同步；不同步时退出码 1
//
// 找不到标记、标记重复、两个半的内联块互相不一致，都直接失败，不做猜测性修复。

import { readFileSync, writeFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { dirname, join } from 'node:path'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const SOURCE = join(root, 'shared', 'hotkeys.js')

const START = '// >>> shared:hotkeys'
const END = '// <<< shared:hotkeys'
const INDENT = '    '

const TARGETS = [
  join(root, 'packages', 'voice', 'client.js'),
  join(root, 'packages', 'read-aloud', 'client.js'),
]

function fail(message) {
  console.error('sync-shared: ' + message)
  process.exit(1)
}

function sourceBody() {
  let text
  try {
    text = readFileSync(SOURCE, 'utf8')
  } catch (error) {
    fail('读不到 shared/hotkeys.js：' + error.message)
  }
  const lines = text.replace(/\r\n/gu, '\n').split('\n')
  while (lines.length > 0 && lines[lines.length - 1].trim() === '') lines.pop()
  if (lines.length === 0) fail('shared/hotkeys.js 是空的')
  return lines
}

// 把源文件的一行按目标文件的缩进重排：空行保持空行，其余统一加四格。
function indent(line) {
  return line.trim() === '' ? '' : INDENT + line
}

function locate(lines, file) {
  const starts = []
  const ends = []
  for (const [index, line] of lines.entries()) {
    const trimmed = line.trim()
    if (trimmed.startsWith(START)) starts.push(index)
    else if (trimmed.startsWith(END)) ends.push(index)
  }
  if (starts.length !== 1 || ends.length !== 1) {
    fail(`${file} 里应各有一对标记，实际找到 ${starts.length} 个开始、${ends.length} 个结束`)
  }
  if (ends[0] < starts[0]) fail(`${file} 的结束标记在开始标记之前`)
  return { start: starts[0], end: ends[0] }
}

function replaceBlock(file, bodyLines, check) {
  const original = readFileSync(file, 'utf8')
  const lines = original.replace(/\r\n/gu, '\n').split('\n')
  const { start, end } = locate(lines, file)
  const current = lines.slice(start + 1, end)
  const wanted = bodyLines.map(indent)

  const same = current.length === wanted.length && current.every((line, index) => line === wanted[index])
  if (same) return { file, changed: false }

  if (check) return { file, changed: true }

  const head = lines.slice(0, start + 1)
  const tail = lines.slice(end)
  writeFileSync(file, [...head, ...wanted, ...tail].join('\n'), 'utf8')
  return { file, changed: true }
}

const check = process.argv.includes('--check')
const body = sourceBody()

const results = TARGETS.map((file) => replaceBlock(file, body, check))
const stale = results.filter((result) => result.changed)

if (stale.length === 0) {
  console.log(`sync-shared: 已同步（${body.length} 行 × ${TARGETS.length} 处）`)
  process.exit(0)
}

if (check) {
  for (const result of stale) console.error('sync-shared: 未同步 → ' + result.file)
  console.error('sync-shared: 跑 `npm run sync:shared` 同步后再提交')
  process.exit(1)
}

for (const result of stale) console.log('sync-shared: 已写入 ' + result.file)
