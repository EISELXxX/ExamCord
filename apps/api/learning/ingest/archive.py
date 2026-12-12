"""Bounded ZIP reader. ZIP paths never become filesystem paths."""
import hashlib
import json
import os
import re
import stat
import struct
import subprocess
import sys
import tempfile
import time
import unicodedata
import zipfile
import zlib
from collections import Counter
from pathlib import Path

import psutil
from django.conf import settings
from rapidfuzz.fuzz import ratio

from . import recognition

MAX_ZIP, MAX_TOTAL, MAX_FILE = 2_000_000_000, 10_000_000_000, 500_000_000
MAX_PAGES, MAX_FILES, CHUNK = 100, 2000, 256 * 1024
PROCESSOR = "orbit-c3-v1"
FORMATS = {"jpg": "jpeg", "jpeg": "jpeg", "png": "png", "webp": "webp", "heic": "heic", "pdf": "pdf"}


def digest(path):
    with path.open("rb") as stream:
        return hashlib.file_digest(stream, "sha256").hexdigest()


def write_json(path, data):
    path.parent.mkdir(parents=True, exist_ok=True)
    with tempfile.NamedTemporaryFile(dir=path.parent, mode="w", encoding="utf8", delete=False) as stream:
        json.dump(data, stream, indent=2, ensure_ascii=False, allow_nan=False)
    os.replace(stream.name, path)


def store(path, folder, sha):
    target = settings.INGEST_ROOT / folder / sha
    target.parent.mkdir(parents=True, exist_ok=True)
    try:
        os.link(path, target)
    except FileExistsError:
        if digest(target) != sha:
            raise ValueError("Ошибка проверки сохранённого оригинала")
    return target


def natural(name):
    return [int(part) if part.isdecimal() else part.casefold() for part in re.split(r"(\d+)", name)]


def normalized(info):
    return unicodedata.normalize("NFKC", info.orig_filename).rstrip("/").casefold()


def unsafe(info, names):
    key = normalized(info)
    if (info.flag_bits & (1 | 64) or info.compress_type not in (0, 8) or info.external_attr & 0x400
            or stat.S_IFMT(info.external_attr >> 16) not in (0, stat.S_IFREG, stat.S_IFDIR)
            or stat.S_ISDIR(info.external_attr >> 16) != info.is_dir() and stat.S_IFMT(info.external_attr >> 16)
            or info.is_dir() and info.file_size):
        return "Ссылка, шифрование или неподдерживаемый тип ZIP"
    if (names[key] != 1 or len(info.orig_filename) > 512 or re.search(r'[\\:*?"<>|\x00-\x1f]', key)
            or any(not p or p.endswith((" ", ".")) or re.match(r"^(con|aux|prn|nul|com\d|lpt\d)(\.|$)", p)
                   for p in key.split("/"))):
        return "Недопустимый или повторяющийся путь"
    if not info.is_dir() and (Path(key).suffix[1:] not in FORMATS or not 0 < info.file_size <= MAX_FILE):
        return "Недопустимый формат или размер"
    return ""


def unpack(zip_file, info, path, budget):
    # ZipExtFile can stop at a forged uncompressed size. Read the compressed range
    # directly after ZipFile has validated the local name, offset and overlap.
    fp = zip_file.fp
    with zip_file.open(info):
        offset = fp.tell()
    fp.seek(offset)
    left, total, crc = info.compress_size, 0, 0
    inflater = zlib.decompressobj(-15) if info.compress_type else None
    with path.open("xb") as out:
        while left:
            buf = fp.read(min(left, CHUNK))
            if not buf:
                raise ValueError("Обрыв ZIP")
            left -= len(buf)
            while buf:
                raw = inflater.decompress(buf, CHUNK) if inflater else buf
                buf = inflater.unconsumed_tail if inflater else b""
                total += len(raw)
                budget[0] += len(raw)
                if total > min(MAX_FILE, info.file_size) or budget[0] > MAX_TOTAL:
                    raise ValueError("Превышен лимит распаковки")
                if inflater and inflater.unused_data:
                    raise ValueError("Лишние байты в потоке")
                out.write(raw)
                crc = zlib.crc32(raw, crc)
    if total != info.file_size or crc != info.CRC or inflater and not inflater.eof:
        raise ValueError("Ошибка размера или CRC")
    return digest(path)


def worker(source, kind, number, manual, folder):
    preview, result = folder / "preview", folder / "result"
    # Initialize ctypes before loading PDFium in the embedded Windows interpreter.
    bootstrap = ("import ctypes,runpy,sys; sys.argv=sys.argv[1:]; "
                 "runpy.run_path(sys.argv[0],run_name='__main__')")
    cmd = [sys.executable, "-I", "-c", bootstrap, recognition.__file__, str(source), kind, str(number), str(preview),
           str(settings.INGEST_ROOT / "tessdata"), "manual" if manual else "ocr", str(result)]
    start = time.monotonic()
    env = {k: v for k, v in os.environ.items() if k in (
        "SYSTEMROOT", "WINDIR", "PATH", "TEMP", "TMP", "LANG", "HOME", "USERPROFILE")}
    with subprocess.Popen(cmd, stderr=subprocess.DEVNULL, stdout=subprocess.DEVNULL, env=env,
                          creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0)) as child:
        try:
            proc = psutil.Process(child.pid)
            while child.poll() is None:
                try:
                    if proc.memory_info().rss > 768 * 1024**2:
                        raise ValueError("Превышен лимит памяти")
                except psutil.NoSuchProcess:
                    break
                if time.monotonic() - start > 60:
                    raise TimeoutError("Превышено время обработки")
                time.sleep(.05)
        finally:
            if child.poll() is None:
                child.kill()
            child.wait()
    if child.returncode or not result.exists() or result.stat().st_size > 8_000_000:
        raise ValueError("Ошибка декодера или превышен объём текста")
    data = json.loads(result.read_text(encoding="utf8"))
    if "error" in data:
        raise ValueError(f"{data['error']} {data['hint']}".strip())
    store(preview, "previews", data["preview_sha256"])
    return data


def recognize(source, kind, number, processor, manual):
    root = settings.INGEST_ROOT
    cache = root / "pages" / processor / source.name / f"{kind}-{number}.json"
    if cache.exists():
        data = json.loads(cache.read_text(encoding="utf8"))
        preview = root / "previews" / data["preview_sha256"]
        if preview.is_file() and digest(preview) == data["preview_sha256"]:
            return dict(data, cached=True, attempts=0)
    for attempt in range(1, 5):
        try:
            with tempfile.TemporaryDirectory(dir=root) as tmp:
                data = worker(source, kind, number, manual, Path(tmp))
            data["attempts"] = attempt
            write_json(cache, data)
            return dict(data, cached=False)
        except OSError:
            if attempt == 4:
                raise
            time.sleep(.15 * 2**attempt)


def preflight(path):
    size = path.stat().st_size
    if size > MAX_ZIP:
        raise ValueError("ZIP больше 2 ГБ")
    with path.open("rb") as f:
        f.seek(max(0, size - 65557))
        tail = f.read()
    end = tail.rfind(b"PK\x05\x06")
    if end == -1 or end + 22 > len(tail):
        raise ValueError("Повреждённый ZIP")
    disk, first, count, total, length, offset, comment = struct.unpack_from("<4H2IH", tail, end + 4)
    if (disk or first or count != total or not 1 <= total <= MAX_FILES or length > 8_000_000
            or offset + length + 22 + comment != size or end + 22 + comment != len(tail)):
        raise ValueError("Недопустимый каталог ZIP или превышены лимиты")


def process(path, *, manual=False, inspect=False, stop_after=None, progress=None):
    root = settings.INGEST_ROOT
    root.mkdir(parents=True, exist_ok=True)
    preflight(path)
    signature = digest(path)
    processor = PROCESSOR + ("-manual" if manual else "-ocr")
    report = progress if progress is not None else {}
    report.update(input_sha256=signature, processor=processor, files=[], ok=False, usd=0, tokens=0)
    with zipfile.ZipFile(path) as z:
        entries = z.infolist()
        if len(entries) > MAX_FILES:
            raise ValueError("Слишком много файлов")
        names = Counter(map(normalized, entries))
        entries.sort(key=lambda f: natural(f.filename[:512]))
        files = report["files"]
        for entry in entries:
            error = unsafe(entry, names)
            status = "rejected" if error else "directory" if entry.is_dir() else "pending"
            files.append(dict(name=entry.orig_filename.replace("\x00", "�"), status=status, error=error, pages=[]))
        if any(row["error"] for row in files) or sum(f.file_size for f in entries) > MAX_TOTAL:
            for row in files:
                if row["status"] == "pending":
                    row.update(status="blocked", error="Архив отклонён")
            return report
        budget, seen, completed, count = [0], {}, 0, 0
        for info, row in zip(entries, files):
            if info.is_dir():
                continue
            try:
                if count >= MAX_PAGES or budget[0] > MAX_TOTAL:
                    raise ValueError("Лимит партии")
                with tempfile.TemporaryDirectory(dir=root) as tmp:
                    tmpfile = Path(tmp) / "input"
                    sha = unpack(z, info, tmpfile, budget)
                    row["sha256"] = sha
                    kind = FORMATS[Path(info.filename).suffix[1:].lower()]
                    with tmpfile.open("rb") as f:
                        head = f.read(16)
                    if not {"pdf": head.startswith(b"%PDF-"), "jpeg": head.startswith(b"\xff\xd8\xff"),
                            "png": head.startswith(b"\x89PNG\r\n\x1a\n"), "webp": head[8:12] == b"WEBP",
                            "heic": head[4:8] == b"ftyp"}[kind]:
                        raise ValueError("Формат не совпадает с расширением")
                    if sha in seen:
                        count += len(seen[sha]["pages"])
                        if count > MAX_PAGES:
                            raise ValueError("Лимит страниц")
                        row.update(status="duplicate", duplicate=seen[sha]["name"])
                        continue
                    source = tmpfile if inspect else store(tmpfile, "originals", sha)
                    if inspect:
                        count += 1
                        row["status"] = "inspected"
                        seen[sha] = row
                        continue
                for n in range(1, MAX_PAGES + 1):
                    page = recognize(source, kind, n, processor, manual)
                    if n == 1:
                        count += page["count"]
                        if count > MAX_PAGES:
                            raise ValueError("Лимит страниц")
                    row["pages"].append(page)
                    completed += 1
                    if stop_after and completed == stop_after:
                        raise KeyboardInterrupt
                    if n == page["count"]:
                        break
                row["status"] = "ready"
                seen[sha] = row
            except KeyboardInterrupt:
                row["status"] = "interrupted"
                raise
            except (OSError, ValueError, zipfile.BadZipFile, zlib.error, RuntimeError, KeyError) as error:
                row.update(status="failed", error=str(error)[:200] or type(error).__name__)
    pages = [p for f in files for p in f["pages"]]
    for i, p in enumerate(pages):
        if len(p["text"]) >= 40:
            p["similar"] = [j+1 for j, q in enumerate(pages[:i])
                            if ratio(p["text"][:2500], q["text"][:2500], score_cutoff=92)]
    report.update(ok=bool(seen) and all(not f["error"] for f in files), pages=len(pages),
                  review=sum(p["review"] for p in pages), bytes=budget[0])
    return report
