import { resolve } from 'node:path'
import { writeSnapshot } from './snapshot.js'
import { generateTypes } from './typegen.js'

const USAGE = `usage: quillet-sdk types [--out <file>] [--draft]
       quillet-sdk snapshot --out <file> [--lake <name>]... [--key <key>]... [--locale <tag>]...

snapshot reads each --lake and --key once per --locale (the configured locale
when there is none) with the delivery key and the config's refs, and writes the
answers to <file>, the file fallback.snapshot names so that a client can answer
from it while Quillet is down. It needs at least one --lake or --key. If any
read fails, nothing is written and the exit code is 1.`

export interface BinIo {
  env: NodeJS.ProcessEnv
  cwd: string
  stdout: (line: string) => void
  stderr: (line: string) => void
  fetch?: typeof fetch
}

/** The command line, separated from `process` so it can be tested. Returns the exit code. */
export async function main(argv: string[], io: BinIo): Promise<number> {
  const [command, ...rest] = argv
  if (command === 'types') return types(rest, io)
  if (command === 'snapshot') return snapshot(rest, io)
  io.stderr(USAGE)
  return 1
}

async function types(rest: string[], io: BinIo): Promise<number> {
  let out = 'quillet.d.ts'
  let draft = false
  for (let i = 0; i < rest.length; i++) {
    const arg = rest[i]
    if (arg === '--out' && rest[i + 1]) out = rest[++i]
    else if (arg === '--draft') draft = true
    else {
      io.stderr(USAGE)
      return 1
    }
  }
  try {
    const result = await generateTypes({ out, draft, cwd: io.cwd, env: io.env, fetch: io.fetch })
    io.stdout(result.changed ? `wrote ${result.out}` : `${result.out} is up to date`)
    return 0
  } catch (error) {
    io.stderr((error as Error).message)
    return 1
  }
}

async function snapshot(rest: string[], io: BinIo): Promise<number> {
  let out: string | undefined
  const lists = { '--lake': [] as string[], '--key': [] as string[], '--locale': [] as string[] }
  for (let i = 0; i < rest.length; i++) {
    const arg = rest[i]
    const value = rest[i + 1]
    if (!value) {
      io.stderr(USAGE)
      return 1
    }
    if (arg === '--out') out = value
    else if (arg === '--lake' || arg === '--key' || arg === '--locale') lists[arg].push(value)
    else {
      io.stderr(USAGE)
      return 1
    }
    i++
  }
  if (!out || (!lists['--lake'].length && !lists['--key'].length)) {
    io.stderr(USAGE)
    return 1
  }
  try {
    const result = await writeSnapshot(
      { out, lakes: lists['--lake'], keys: lists['--key'], locales: lists['--locale'] },
      io,
    )
    const count = result.entries === 1 ? '1 entry' : `${result.entries} entries`
    io.stdout(`wrote ${resolve(io.cwd, out)} (${count})`)
    return 0
  } catch (error) {
    io.stderr((error as Error).message)
    return 1
  }
}
