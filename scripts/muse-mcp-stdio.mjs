// Orca stdio transport. Keep the token in Strata's per-user configuration.
import { readFile } from 'node:fs/promises'
import { createInterface } from 'node:readline'
import { join } from 'node:path'
import { homedir } from 'node:os'

const dataDir = process.platform === 'darwin'
  ? join(homedir(), 'Library', 'Application Support')
  : process.env.APPDATA
if (!dataDir) throw new Error('Missing Muse MCP application data directory')
const configPath = join(dataDir, 'com.ldjx.accountmanager', 'muse-mcp.json')
const port = Number(process.argv[2] ?? 19732)
if (!Number.isInteger(port) || port < 1024 || port > 65535) throw new Error('Invalid MCP port')

async function forward(line) {
  let id
  try {
    const request = JSON.parse(line)
    id = request.id
    const { enabled, token } = JSON.parse((await readFile(configPath, 'utf8')).replace(/^\uFEFF/, ''))
    if (!enabled || !token) throw new Error()
    const response = await fetch('http://127.0.0.1:' + port + '/mcp', {
      method: 'POST',
      redirect: 'error',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + token },
      body: line,
      signal: AbortSignal.timeout(120000),
    })
    if (!response.ok) throw new Error()
    const reply = await response.json()
    if (id != null) process.stdout.write(JSON.stringify(reply) + '\n')
  } catch {
    if (id != null) {
      const error = { code: -32000, message: '叠境 Muse MCP 未连接，请检查叠境进程、本机端口和专用配置。' }
      process.stdout.write(JSON.stringify({ jsonrpc: '2.0', id, error }) + '\n')
    }
  }
}

createInterface({ input: process.stdin, crlfDelay: Infinity }).on('line', forward)
