"""Local ENTcord backup and rehearsal. Called by tools/local.mjs on Windows.

Only pg_dump and the read-only snapshot see the source connection. Every write,
including the Django test database, targets a fresh loopback-only PG cluster.
"""
from contextlib import contextmanager
from datetime import UTC, datetime
from hashlib import sha256
import json
import os
from pathlib import Path
import re
import secrets
import shutil
import socket
import subprocess
import sys
import tempfile
import time

import psycopg
from psycopg import sql

ROOT = Path(__file__).resolve().parents[1]
RUNTIME = ROOT / ".local" / "runtime"
CLIENT = RUNTIME / "pg-tools-17.12"
BACKUPS = RUNTIME / "backups"
HOST = "127.0.0.1"
# Do not give a subprocess credentials inherited from the source connection.
SOURCE_PASSWORD = os.environ.pop("PGPASSWORD", None)
SOURCE_PORT = int(os.environ["ENT_DBPORT"])
PS = Path(os.environ["SystemRoot"]) / "System32/WindowsPowerShell/v1.0/powershell.exe"


def run(program, *args, env=None, **options):
    return subprocess.run([program, *args], env=env, check=True, **options)


def manage(env, *args):
    run(sys.executable, ROOT / "apps/api/manage.py", *args,
        env={**env, "DJANGO_SECRET_KEY": secrets.token_urlsafe(48)})


def ensure_local(parent, child):
    if child.parent != parent or child.resolve() != child or child.is_junction() or child.is_symlink():
        raise RuntimeError("Ожидалась обычная папка или файл внутри закрытого каталога ENTcord.")


@contextmanager
def temporary_postgres():
    """Start an independent instance. Never stop a server by port or by name."""
    ensure_local(ROOT, ROOT / ".local")
    ensure_local(ROOT / ".local", RUNTIME)
    folder = Path(tempfile.mkdtemp(dir=RUNTIME, prefix="rehearsal-"))
    ensure_local(RUNTIME, folder)
    data = folder / "data"
    password = secrets.token_urlsafe(40)
    pwfile = folder / "init.secret"
    ctl = os.environ["ENT_PG_CTL"]
    with socket.socket() as sock:
        sock.bind((HOST, 0))
        port = sock.getsockname()[1]
    if port == SOURCE_PORT:
        raise RuntimeError("Недопустимый порт временной БД.")
    env = dict(os.environ, PGHOST=HOST, PGPORT=str(port), PGCONNECT_TIMEOUT="5",
               PGUSER="postgres", PGDATABASE="postgres", PGPASSWORD=password)
    with (folder / "control.log").open("ab") as log:
        try:
            pwfile.write_text(password + "\n", encoding="ascii")
            run(os.environ["ENT_INITDB"], "-D", data, "--username=postgres", "--auth=scram-sha-256",
                "--pwfile=" + str(pwfile), "--encoding=UTF8", "--locale=C", "--data-checksums",
                stdout=log, stderr=log)
            pwfile.unlink()
            run(ctl, "start", "-w", "-t", "45", "-D", data, "-l", folder / "postgres.log",
                "-o", f"-h {HOST} -p {port}", stdout=log, stderr=log)
            with psycopg.connect(host=HOST, port=port, dbname="postgres", user="postgres",
                                 password=password, connect_timeout=5, autocommit=True) as db:
                if Path(db.execute("SHOW data_directory").fetchone()[0]).resolve() != data:
                    raise RuntimeError("Не удалось подтвердить изолированную БД.")
                role_password = secrets.token_urlsafe(40)
                db.execute(sql.SQL("CREATE ROLE ent_restore LOGIN CREATEDB NOSUPERUSER PASSWORD {}")
                           .format(sql.Literal(role_password)))
                db.execute("CREATE DATABASE verification OWNER ent_restore")
            yield dict(env, PGUSER="ent_restore", PGPASSWORD=role_password, PGDATABASE="verification")
        finally:
            if (data / "postmaster.pid").exists():
                run(ctl, "stop", "-w", "-t", "45", "-m", "fast", "-D", data, stdout=log, stderr=log)
            pwfile.unlink(missing_ok=True)
    # Only a successful run reaches here. Preserve private diagnostics on failure.
    ensure_local(RUNTIME, folder)
    if not folder.name.startswith("rehearsal-") or (data / "postmaster.pid").exists():
        raise RuntimeError("Временная БД не остановлена.")
    shutil.rmtree(folder)


def test_postgres():
    with temporary_postgres() as env:
        manage(env, "makemigrations", "--check", "--dry-run", "--noinput")
        manage(env, "test", "learning", "--noinput")
    print("PASS · тесты в отдельной PostgreSQL, временный кластер остановлен и удалён.")


def crypt(data, *, decrypt=False):
    """Use the Windows user's DPAPI key. No plaintext dump in files or CLI arguments."""
    op = "Unprotect" if decrypt else "Protect"
    script = r"""
        $ErrorActionPreference = 'Stop'
        Add-Type -AssemblyName System.Security
        $mem = [IO.MemoryStream]::new()
        [Console]::OpenStandardInput().CopyTo($mem)
        $bytes = [Security.Cryptography.ProtectedData]::OPERATION(
            $mem.ToArray(), $null, [Security.Cryptography.DataProtectionScope]::CurrentUser)
        [Console]::OpenStandardOutput().Write($bytes, 0, $bytes.Length)
    """.replace("OPERATION", op)
    result = run(PS, "-NoProfile", "-NonInteractive", "-Command", script,
                 input=data, stdout=subprocess.PIPE).stdout
    if not result:
        raise RuntimeError("Пустой ответ Windows DPAPI.")
    return result


def client(program):
    ensure_local(RUNTIME, CLIENT)
    path = CLIENT / (program + ".exe")
    ensure_local(CLIENT, path)
    if not path.is_file():
        sys.exit("Не найдены утилиты PostgreSQL 17. См. docs/C0.md.")
    version = run(path, "--version", stdout=subprocess.PIPE).stdout
    if b"(PostgreSQL) 17." not in version:
        sys.exit("Для ENTcord нужны утилиты PostgreSQL 17.")
    return path


def connect(env):
    return psycopg.connect(host=env["PGHOST"], port=env["PGPORT"], user=env["PGUSER"],
                           password=env["PGPASSWORD"], dbname=env["PGDATABASE"],
                           connect_timeout=5, options="-c default_transaction_read_only=on -c timezone=UTC")


def fingerprint(db):
    """Hash all application data, including PKs, password hashes and beta digests, without logging rows."""
    tables = {}
    for (name,) in db.execute("SELECT tablename FROM pg_tables WHERE schemaname='public' ORDER BY 1").fetchall():
        digest = sha256()
        query = sql.SQL('SELECT row_to_json(t)::text COLLATE "C" AS row FROM public.{} t ORDER BY 1').format(
            sql.Identifier(name))
        count = 0
        with db.cursor(name="rows_to_check") as cursor:
            for (row,) in cursor.execute(query):
                digest.update(row.encode("utf-8") + b"\n")
                count += 1
        tables[name] = [count, digest.hexdigest()]
    if not {"auth_user", "learning_betaaccess", "learning_attempt", "django_migrations"} <= tables.keys():
        raise RuntimeError("Не найдены обязательные таблицы ENTcord.")
    seq = {}
    for (name,) in db.execute("SELECT sequencename FROM pg_sequences WHERE schemaname='public'"):
        seq[name] = list(db.execute(sql.SQL("SELECT last_value, is_called FROM public.{}")
                                    .format(sql.Identifier(name))).fetchone())
    index_defs = db.execute("SELECT indexdef FROM pg_indexes WHERE schemaname='public' ORDER BY indexname").fetchall()
    return {"tables": tables, "sequences": seq, "indexes": sha256(json.dumps(index_defs).encode()).hexdigest()}


def create_backup():
    dump = client("pg_dump")
    client("pg_restore")
    if not SOURCE_PASSWORD or SOURCE_PORT != 55437:
        sys.exit("Используйте npm.cmd run backup при работающей БД.")
    ensure_local(RUNTIME, BACKUPS)
    BACKUPS.mkdir(exist_ok=True)
    env = dict(os.environ, PGHOST=HOST, PGPORT=str(SOURCE_PORT), PGDATABASE="ent",
               PGUSER="ent_app", PGPASSWORD=SOURCE_PASSWORD, PGCONNECT_TIMEOUT="5")
    with connect(env) as db:
        db.execute("SET TRANSACTION ISOLATION LEVEL REPEATABLE READ, READ ONLY")
        snapshot = db.execute("SELECT pg_export_snapshot()").fetchone()[0]
        if db.info.server_version // 10000 != 17:
            raise RuntimeError("Ожидалась PostgreSQL 17.")
        reference = fingerprint(db)
        archive = run(dump, "-w", "-Fc", "--snapshot", snapshot, "--lock-wait-timeout=10000",
                      env=env, stdout=subprocess.PIPE).stdout
    if not archive.startswith(b"PGDMP"):
        raise RuntimeError("Не получен архив pg_dump.")
    stamp = datetime.now(UTC).strftime("%Y%m%dT%H%M%S%fZ")
    name = f"orbit-{stamp}.dump.dpapi"
    manifest = {"data": reference, "dump_sha256": sha256(archive).hexdigest(), "utc": stamp}
    for path, payload in [(BACKUPS / (name + ".manifest"), json.dumps(manifest).encode()),
                          (BACKUPS / name, archive)]:
        encrypted = crypt(payload)
        with path.open("xb") as fp:
            fp.write(encrypted)
            fp.flush()
            os.fsync(fp.fileno())
    print(f"Сохранены {name} и защищённая ведомость в .local/runtime/backups", flush=True)
    return name


def verify(name):
    if not re.fullmatch(r"orbit-[0-9]{8}T[0-9]{12}Z\.dump\.dpapi", name):
        sys.exit("Укажите имя копии ENTcord без пути.")
    ensure_local(RUNTIME, BACKUPS)
    file = BACKUPS / name
    metadata = BACKUPS / (name + ".manifest")
    for entry in (file, metadata):
        ensure_local(BACKUPS, entry)
    reference = json.loads(crypt(metadata.read_bytes(), decrypt=True))
    archive = crypt(file.read_bytes(), decrypt=True)
    if sha256(archive).hexdigest() != reference["dump_sha256"]:
        raise RuntimeError("Контрольная сумма копии не совпадает.")
    restore = client("pg_restore")
    start = time.monotonic()
    with temporary_postgres() as env:
        run(restore, "-w", "--no-owner", "--no-acl", "--single-transaction", "--exit-on-error",
            "-d", "verification", input=archive, env=env)
        with connect(env) as db:
            restored = fingerprint(db)
            if restored != reference["data"]:
                raise RuntimeError("Таблицы, счётчики или индексы расходятся с оригиналом.")
            stats = {k: v[0] for k, v in restored["tables"].items() if k == "auth_user" or k.startswith("learning_")}
        manage(env, "check")
        # Restore fidelity is checked above, with the original schema. Rehearse pending
        # migrations only on this temporary cluster, never on the source database.
        manage(env, "migrate", "--noinput")
        manage(env, "migrate", "--check", "--noinput")
        if "learning_subject" not in restored["tables"]:
            manage(env, "check_curriculum")
            with connect(env) as db:
                upgraded = fingerprint(db)["tables"]
            for table in ("auth_user", "learning_betaaccess", "learning_topicstate",
                          "learning_review", "learning_schedule", "learning_localsetup"):
                if upgraded[table] != restored["tables"][table]:
                    raise RuntimeError(f"Миграция изменила прежние данные {table}.")
            for table in ("learning_attempt", "learning_contentrevision", "learning_question", "learning_flashcard"):
                if upgraded[table][0] != restored["tables"][table][0]:
                    raise RuntimeError(f"Изменилось число записей {table}.")
            if upgraded["learning_topic"][0] != restored["tables"]["learning_topic"][0] + 13:
                raise RuntimeError("Число тем после перехода на C1 не совпало.")
            print("PASS · переход C0 → C1 на копии, кабинеты, пары и прогресс сверены.")
    print(f"PASS · {name} · {len(restored['tables'])} таблиц, {len(restored['sequences'])} счётчиков, "
          f"индексы и SHA-256 совпали. Восстановление и сверка за {time.monotonic()-start:.1f} с.")
    print("Временный кластер удалён. Количество записей", stats)


if __name__ == "__main__":
    action, *arguments = sys.argv[1:]
    if action == "test-pg" and not arguments:
        test_postgres()
    elif action == "backup" and not arguments:
        verify(create_backup())
    elif action == "verify-backup" and len(arguments) == 1:
        verify(arguments[0])
    else:
        sys.exit("Используйте npm.cmd run backup, verify-backup -- ФАЙЛ или test:pg.")
