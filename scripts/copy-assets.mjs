import { chmod, cp } from 'node:fs/promises'

await cp(new URL('../src/public/', import.meta.url), new URL('../dist/public/', import.meta.url), { recursive: true })
await chmod(new URL('../dist/cli.js', import.meta.url), 0o755)
