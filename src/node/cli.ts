#!/usr/bin/env node
import { main } from './bin.js'

main(process.argv.slice(2), {
  env: process.env,
  cwd: process.cwd(),
  stdout: (line) => console.log(line),
  stderr: (line) => console.error(line),
}).then((code) => process.exit(code))
