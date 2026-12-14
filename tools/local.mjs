// Windows-only development launcher. Everything mutable lives under .local/runtime.
import { spawn, spawnSync } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import { closeSync, existsSync, lstatSync, mkdirSync, openSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'
import { fileURLToPath } from 'node:url'
import { initdb, postgres, pg_ctl } from '@embedded-postgres/windows-x64'

const root = fileURLToPath(new URL('../', import.meta.url))
const runtime = join(root, '.local', 'runtime')
const cluster = join(runtime, 'pgdata')
const secretsFile = join(runtime, 'secrets.json')
const api = join(root, 'apps', 'api')
const python = join(api, '.venv', 'Scripts', 'python.exe')
const manage = join(api, 'manage.py')
const ps = join(process.env.SystemRoot, 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe')
const host = '127.0.0.1'
const dbPort = '55437'
const httpPort = '8024'
const address = host + ':' + httpPort
const site = 'http://' + address
const env = Object.fromEntries(Object.entries(process.env).filter(([k]) => !/^(PG|PYTHON|DJANGO_|ENT_|PSModulePath$)/i.test(k)))
Object.assign(env, {
  ENT_RUNTIME: runtime, ENT_CLUSTER: cluster, ENT_POSTGRES: postgres, ENT_MANAGE: manage,
  ENT_ADDRESS: address, ENT_DBPORT: dbPort, ENT_HTTPPORT: httpPort,
  ENT_INITDB: initdb, ENT_PG_CTL: pg_ctl,
  TEMP: runtime, TMP: runtime, PYTHONUTF8: '1', PYTHONDONTWRITEBYTECODE: '1'
})

function run(exe, args, options = {}) {
  const r = spawnSync(exe, args, { cwd: root, env, encoding: 'utf8', windowsHide: true, timeout: 90000, ...options })
  if (r.error) throw r.error
  if (r.status !== 0) throw Error((r.stderr || r.stdout || 'Не удалось запустить ' + exe).trim())
  return (r.stdout || '').trim()
}

function powershell(body, extra = {}) {
  const code = "$ErrorActionPreference = 'Stop'; [Console]::OutputEncoding = [Text.Encoding]::UTF8; " + body
  return run(ps, ['-NoProfile', '-NonInteractive', '-Command', code], { env: { ...env, ...extra } })
}

function preparePrivateDirectory() {
  // The workspace can be on a drive shared with other Windows accounts.
  for (const dir of [join(root, '.local'), runtime]) {
    if (!existsSync(dir)) mkdirSync(dir)
    if (lstatSync(dir).isSymbolicLink()) throw Error('Вместо обычной папки найдена ссылка: ' + dir)
  }
  powershell(`
    $acl = New-Object System.Security.AccessControl.DirectorySecurity
    $acl.SetAccessRuleProtection($true, $false)
    $sid = [System.Security.Principal.WindowsIdentity]::GetCurrent().User
    foreach ($identity in @($sid, [System.Security.Principal.SecurityIdentifier]::new('S-1-5-18'))) {
      $rule = [System.Security.AccessControl.FileSystemAccessRule]::new($identity, 'FullControl', 'ContainerInherit,ObjectInherit', 'None', 'Allow')
      $acl.AddAccessRule($rule)
    }
    [System.IO.Directory]::SetAccessControl($env:ENT_RUNTIME, $acl)
  `)
}

function prepareSecrets() {
  preparePrivateDirectory()
  if (existsSync(cluster) && lstatSync(cluster).isSymbolicLink()) throw Error('Недопустимая ссылка на pgdata')
  if (!existsSync(secretsFile)) {
    if (existsSync(cluster)) throw Error('У существующего кластера отсутствует secrets.json. Восстановите резервную копию.')
    const secret = () => randomBytes(48).toString('base64url')
    writeFileSync(secretsFile, JSON.stringify({ admin: secret(), app: secret(), django: secret() }), { flag: 'wx' })
  }
  const keys = JSON.parse(readFileSync(secretsFile, 'utf8'))
  if (![keys.admin, keys.app, keys.django].every(value => typeof value === 'string' && value.length >= 48))
    throw Error('Неполный файл secrets.json')
  return keys
}

// Only operate on a process with this checkout's absolute path and the expected command.
function listeners(stopApp = false) {
  return JSON.parse(powershell(`
    $results = @{db = 'off'; api = 'off'}
    foreach ($socket in [Net.NetworkInformation.IPGlobalProperties]::GetIPGlobalProperties().GetActiveTcpListeners()) {
      if ($socket.Port -notin @([int]$env:ENT_DBPORT, [int]$env:ENT_HTTPPORT)) { continue }
      if ($socket.Address.ToString() -notin @('127.0.0.1', '0.0.0.0', '::')) { continue }
      $name = if ($socket.Port -eq $env:ENT_DBPORT) {'db'} else {'api'}
      $results[$name] = 'busy'
      if ($socket.Address.ToString() -ne '127.0.0.1') { continue }
      $tcp = Get-NetTCPConnection -LocalPort $socket.Port -LocalAddress 127.0.0.1 -State Listen
      $proc = Get-CimInstance Win32_Process -Filter "ProcessId=$($tcp.OwningProcess)"
      if (!$proc -or !$proc.CommandLine) { continue }
      $line = $proc.CommandLine.Replace([char]47, [char]92)
      if ($name -eq 'db') {
        $pidFile = Join-Path $env:ENT_CLUSTER postmaster.pid
        if ($proc.ExecutablePath -eq $env:ENT_POSTGRES -and $line.Contains($env:ENT_CLUSTER) -and
            (Test-Path -LiteralPath $pidFile) -and (Get-Content -LiteralPath $pidFile -TotalCount 1) -eq $proc.ProcessId) {
          $results.db = 'on'
        }
      } elseif ($proc.Name -eq 'python.exe' -and $line.Contains($env:ENT_MANAGE) -and
                $line.Contains("runserver $env:ENT_ADDRESS --noreload")) {
        $results.api = 'on'
        if ($env:ENT_STOP -eq '1') {
          $target = Get-Process -Id $proc.ProcessId
          if ([math]::Abs(($target.StartTime - $proc.CreationDate).TotalSeconds) -gt 0.01) { throw 'PID changed' }
          Stop-Process -InputObject $target -ErrorAction Stop
          [void]$target.WaitForExit(5000)
        }
      }
    }
    ConvertTo-Json -Compress -InputObject $results
  `, { ENT_STOP: stopApp ? '1' : '0' }))
}

function applicationEnv(keys) {
  return {
    ...env, PGHOST: host, PGPORT: dbPort, PGUSER: 'ent_app', PGDATABASE: 'ent', PGPASSWORD: keys.app,
    PGCONNECT_TIMEOUT: '5', DJANGO_SECRET_KEY: keys.django
  }
}

function database(keys, running) {
  const pgEnv = applicationEnv(keys)
  const version = join(cluster, 'PG_VERSION')
  if (!existsSync(version)) {
    const pass = join(runtime, 'init-' + randomBytes(12).toString('hex'))
    writeFileSync(pass, keys.admin + '\n', { flag: 'wx' })
    try {
      run(initdb, ['-D', cluster, '--username=postgres', '--auth=scram-sha-256',
        '--pwfile=' + pass, '--encoding=UTF8', '--locale=C', '--data-checksums'])
    } finally {
      rmSync(pass, { force: true })
    }
  }
  if (readFileSync(version, 'utf8').trim() !== '17') throw Error('Ожидается PostgreSQL 17.')
  if (!running) {
    // Avoid piping pg_ctl output. On Windows the postmaster inherits these
    // handles and would keep a synchronous pipe open for its whole lifetime.
    const log = openSync(join(runtime, 'pg_ctl.log'), 'a')
    try {
      run(pg_ctl, ['start', '-w', '-t', '45', '-D', cluster, '-l', join(runtime, 'postgres.log'),
        '-o', '-h ' + host + ' -p ' + dbPort + ' -c password_encryption=scram-sha-256'],
        { stdio: ['ignore', log, log] })
    } finally {
      closeSync(log)
    }
  }
  // The web process never sees cluster administration credentials.
  run(python, ['-c', `
import os, pathlib, psycopg
from psycopg import sql
with psycopg.connect(user="postgres", dbname="postgres", password=os.environ["ENT_ADMIN_PW"], autocommit=True) as db:
    if pathlib.Path(db.execute("SHOW data_directory").fetchone()[0]).resolve() != pathlib.Path(os.environ["ENT_CLUSTER"]).resolve():
        raise SystemExit("Unexpected database instance")
    if not db.execute("SELECT 1 FROM pg_roles WHERE rolname='ent_app'").fetchone():
        db.execute(sql.SQL("CREATE ROLE ent_app LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE PASSWORD {}").format(sql.Literal(os.environ["PGPASSWORD"])))
    if not db.execute("SELECT 1 FROM pg_database WHERE datname='ent'").fetchone():
        db.execute("CREATE DATABASE ent OWNER ent_app")
with psycopg.connect() as db:
    if db.execute("SELECT current_user, current_database()").fetchone() != ('ent_app', 'ent'):
        raise SystemExit("Unexpected database role")
`], { env: { ...pgEnv, ENT_ADMIN_PW: keys.admin } })
  console.log('PostgreSQL 17 · 127.0.0.1:' + dbPort + ' · ent')
  return pgEnv
}

async function startDjango(appEnv) {
  if (!existsSync(join(root, 'apps', 'web', 'dist', 'index.html'))) throw Error('Сначала соберите клиент: npm run build')
  console.log(run(python, [manage, 'migrate', '--noinput'], { env: appEnv, cwd: api }))
  const log = openSync(join(runtime, 'django.log'), 'a')
  const server = spawn(python, [manage, 'runserver', address, '--noreload'], {
    cwd: api, env: appEnv, detached: true, windowsHide: true, stdio: ['ignore', log, log]
  })
  closeSync(log)
  server.unref()
  for (let i = 0; i < 60 && server.exitCode === null; i++) {
    await sleep(300)
    try {
      const res = await fetch(site + '/api/v1/state/', { signal: AbortSignal.timeout(2500) })
      if (res.ok && Array.isArray((await res.json()).topics)) {
        console.log(site)
        return
      }
    } catch { /* Django is starting up. */ }
  }
  throw Error('Сервер не ответил. Проверьте .local/runtime/django.log')
}

async function main(command) {
  const args = process.argv.slice(3)
  const maintenance = (executionEnv) => {
    const child = spawnSync(python, [join(root, 'tools', 'recovery.py'), command, ...args], {
      cwd: root, env: executionEnv, windowsHide: true, stdio: 'inherit'
    })
    if (child.error) throw child.error
    process.exitCode = child.status ?? 1
  }
  if (['verify-backup', 'test-pg'].includes(command)) {
    // Recovery and tests must also work if the main database is unavailable.
    preparePrivateDirectory()
    return maintenance(env)
  }
  const localCommands = new Map([
    ['ingest', 'ingest'],
    ['editor', 'appoint_editor'],
    ['access', 'course_access'],
    ['curriculum', 'check_curriculum'],
  ])
  if (!['start', 'stop', 'db', 'status', 'backup'].includes(command) && !localCommands.has(command))
    throw Error('Неизвестная команда ENTcord.')
  const state = listeners(command === 'stop')
  if (command === 'status') {
    console.log('PostgreSQL: ' + state.db + ' · Django: ' + state.api + (state.api === 'on' ? ' · ' + site : ''))
    return
  }
  if (command === 'stop') {
    if (state.db === 'on') run(pg_ctl, ['stop', '-D', cluster, '-m', 'fast', '-w', '-t', '30'])
    if (Object.values(state).includes('busy')) console.warn('Посторонние процессы не изменены.')
    console.log('Остановка завершена.')
    return
  }
  if (state.db === 'busy' || (command === 'start' && state.api === 'busy')) {
    throw Error('Порт занят другим процессом. Не удалось подтвердить принадлежность этому проекту.')
  }
  if (!existsSync(python)) throw Error('Подготовьте apps/api/.venv с зависимостями API.')
  if (command === 'backup' || localCommands.has(command)) {
    if (state.db !== 'on' || !existsSync(secretsFile)) throw Error('Сначала запустите локальную базу ENTcord.')
    const keys = prepareSecrets()
    if (command === 'backup') return maintenance({ ...env, PGPASSWORD: keys.app })
    if (command === 'ingest') {
      preparePrivateDirectory()
      const child = spawnSync(python, [manage, 'ingest', ...args], {
        cwd: root, env: applicationEnv(keys), windowsHide: true, stdio: 'inherit'
      })
      if (child.error) throw child.error
      process.exitCode = child.status ?? 1
      return
    }
    console.log(run(python, [manage, localCommands.get(command), ...args], { env: applicationEnv(keys), cwd: api }))
    return
  }
  const appEnv = database(prepareSecrets(), state.db === 'on')
  if (command === 'db') return
  if (state.api === 'on') console.log(site)
  else await startDjango(appEnv)
}

main(process.argv[2]).catch(error => {
  console.error(error.message)
  process.exitCode = 1
})
