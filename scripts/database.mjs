// Usage: node scripts/database.mjs backup | restore <file.dump>
// Credentials come from DATABASE_URL (source) and RESTORE_DATABASE_URL (target) and are never printed.
import { spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { chmodSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

const fail = message => { console.error(message); process.exit(1) }
function connection(name) {
  if (!process.env[name]) fail(`Set ${name}.`)
  const url = new URL(process.env[name])
  return {
    ...process.env, PGHOST: url.hostname, PGPORT: url.port || '5432', PGDATABASE: decodeURIComponent(url.pathname.slice(1)),
    PGUSER: decodeURIComponent(url.username), PGPASSWORD: decodeURIComponent(url.password),
    ...(url.searchParams.get('sslmode') && { PGSSLMODE: url.searchParams.get('sslmode') }),
  }
}
function run(command, args, env) {
  const result = spawnSync(command, args, { env, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 })
  if (result.status !== 0) fail(`${command} failed: ${result.stderr || result.error?.message}`)
  return result.stdout
}
const query = (env, sql) => run('psql', ['-X', '-A', '-t', '-v', 'ON_ERROR_STOP=1', '-c', sql], env).trim()
const hash = file => createHash('sha256').update(readFileSync(file)).digest('hex')
function fingerprint(env) {
  const tables = query(env, "SELECT tablename FROM pg_tables WHERE schemaname = 'public' ORDER BY 1").split('\n').filter(Boolean)
  return Object.fromEntries(tables.map(table => [table, query(env, `SELECT count(*) || ':' || md5(coalesce(string_agg(t::text, '|' ORDER BY t::text), '')) FROM public."${table}" t`)]))
}

const [command, file] = process.argv.slice(2)
if (command === 'backup') {
  const env = connection('DATABASE_URL')
  const folder = process.env.BACKUP_DIR || 'backups'
  mkdirSync(folder, { recursive: true, mode: 0o700 })
  const output = join(folder, `nutri5d-${new Date().toISOString().replace(/[:.]/g, '-')}.dump`)
  run('pg_dump', ['-Fc', '--no-owner', '--no-privileges', '-f', output], env)
  chmodSync(output, 0o600)
  run('pg_restore', ['--list', output], env)
  writeFileSync(`${output}.sha256`, hash(output) + '\n')
  console.log(`Backup written: ${output}\nIt is not proven until it has been restored.`)
} else if (command === 'restore') {
  if (!file || !existsSync(file)) fail('Give the path of a .dump file.')
  if (existsSync(`${file}.sha256`) && readFileSync(`${file}.sha256`, 'utf8').trim() !== hash(file)) fail('Checksum mismatch: the backup file is damaged.')
  const target = connection('RESTORE_DATABASE_URL')
  // Restoring only into an empty database makes overwriting live records impossible.
  if (query(target, "SELECT count(*) FROM pg_tables WHERE schemaname = 'public'") !== '0') fail('The target database is not empty. Create a new, empty database.')
  run('pg_restore', ['--exit-on-error', '--single-transaction', '--no-owner', '--no-privileges', '-d', target.PGDATABASE, file], target)
  const restored = fingerprint(target)
  console.log('Restored rows:', Object.fromEntries(Object.entries(restored).map(([table, value]) => [table, Number(value.split(':')[0])])))
  if (process.env.DATABASE_URL) {
    const source = fingerprint(connection('DATABASE_URL'))
    const different = [...new Set([...Object.keys(source), ...Object.keys(restored)])].filter(table => source[table] !== restored[table])
    console.log(different.length ? `Differs from the source in: ${different.join(', ')} (expected if the shop traded after the backup)` : `All ${Object.keys(source).length} tables match the source exactly.`)
  }
} else fail('Usage: node scripts/database.mjs backup | restore <file.dump>')
