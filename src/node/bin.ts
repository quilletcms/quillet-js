import { generateTypes } from './typegen.js'

const USAGE = 'usage: quillet-sdk types [--out <file>] [--draft]'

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
  if (command !== 'types') {
    io.stderr(USAGE)
    return 1
  }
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
