"""Optional student-facing blocks in the versioned Markdown of a topic."""
import json
import re
from urllib.parse import urlsplit

from django.core.exceptions import ValidationError


def _book(line):
    # A range refers to PDF positions. Printed numbers can differ and belong in the label.
    match = re.fullmatch(r":::book +([1-9]\d{0,4})(?:-([1-9]\d{0,4}))? +(\S+) +(.+)", line)
    if match:
        first, last, url, title = match.groups()
        start, end = int(first), int(last or first)
        try:
            parsed = urlsplit(url)
            valid = (url.startswith("https://") and parsed.hostname and not parsed.username
                     and not parsed.password and parsed.port in (443, None) and "#" not in url
                     and "\\" not in url and parsed.path.lower().endswith(".pdf"))
        except ValueError:
            valid = False
        if valid and start <= end and title.strip():
            return dict(title=title.strip(), first=start, last=end, href=f"{url}#page={start}")
    raise ValidationError("Для учебника нужны страницы PDF по возрастанию, HTTPS-адрес PDF и название.")


def _reference(source):
    """One searchable example. Code is plain text, never HTML or executable input."""
    fields = {"language", "group", "name", "syntax", "meaning", "example", "result"}
    try:
        row = json.loads(source)
    except (ValueError, RecursionError):
        row = None
    optional = {"tip"}
    if isinstance(row, dict) and row.get("language") == "Excel":
        optional.update(("english", "dataset"))
    if (not isinstance(row, dict) or not fields <= set(row) <= fields | optional
            or any(not isinstance(v, str) or not v.strip() or len(v) > 600 for v in row.values())
            or row["language"] not in ("Python", "SQL", "HTML", "CSS", "JavaScript", "PHP", "Excel", "Формулы")):
        raise ValidationError("Проверьте язык, название, группу, синтаксис, пояснение, пример и результат в шпаргалке.")
    return row


def lesson_data(markdown):
    """Separate exercise solutions and bibliography without changing C2/C3 revision hashes."""
    if not isinstance(markdown, str):
        raise ValidationError("Конспект должен быть текстом.")
    if ":::" not in markdown:
        return {"body": markdown, "exercises": [], "books": []}
    body, books, exercises = [], [], []
    references = {}
    chapter = ""
    current = None
    fence = ""
    for line in markdown.splitlines():
        if fence:
            if re.fullmatch(r" {0,3}" + fence[0] + "{" + str(len(fence)) + r",}\s*", line):
                fence = ""
        elif opening := re.match(r" {0,3}(`{3,}|~{3,})", line):
            fence = opening.group(1)
        elif line.startswith("## ") and not current:
            chapter = line[3:].strip()
        elif line.startswith(":::"):
            line = line.rstrip()
            if current is None and line.startswith(":::reference "):
                row = _reference(line.removeprefix(":::reference "))
                key = row["language"], row["name"].strip().casefold()
                if key in references:
                    raise ValidationError("Запись в шпаргалке повторяется.")
                references[key] = row
            elif current is None and line.startswith(":::book "):
                books.append({**_book(line), "chapter": chapter})
            elif current is None and line.startswith(":::exercise "):
                current = dict(title=line.removeprefix(":::exercise ").strip(), prompt=[], solution=[])
                part = "prompt"
            elif current and line == ":::solution" and part == "prompt":
                part = "solution"
            elif current and line == ":::":
                for field in ("prompt", "solution"):
                    current[field] = "\n".join(current[field]).strip()
                if not all(current.values()):
                    raise ValidationError("У задания должны быть название, условие и разбор.")
                exercises.append({**current, "chapter": chapter})
                current = None
            else:
                raise ValidationError("Проверьте границы блоков задания и учебника в конспекте.")
            continue
        if current:
            current[part].append(line)
        else:
            body.append(line)
    if current:
        raise ValidationError("Завершите задание строкой ::: после разбора.")
    text = "\n".join(body).strip()
    if (books or exercises or references) and not text:
        raise ValidationError("Добавьте сам конспект перед заданиями и учебниками.")
    result = {"body": text, "exercises": exercises, "books": books}
    if references:
        result["references"] = list(references.values())
    return result


def student_lesson(markdown):
    try:
        return lesson_data(markdown)
    except ValidationError:
        # Historic Markdown may use ::: for other purposes.
        return {"body": markdown, "exercises": [], "books": []}


def lesson_checklist(topic, pending):
    """Project the next release, including removals, over the current live catalogue."""
    body = topic.body if topic.published else ""
    live_cards = set(topic.cards.filter(published=True).values_list("pk", flat=True))
    counts = {"cards": len(live_cards), "quiz": 0, "test": 0}
    modes = dict(topic.questions.filter(published=True).values_list("pk", "mode"))
    for mode in modes.values():
        if mode in counts:
            counts[mode] += 1
    for draft in pending:
        data = draft.payload
        if draft.entity_type == "topic":
            body = data["body"] if data["published"] else ""
        elif draft.entity_type == "flashcard":
            counts["cards"] += int(data["published"]) - int(draft.live_id in live_cards)
        else:
            previous = modes.get(draft.live_id)
            if previous in counts:
                counts[previous] -= 1
            if data["published"] and data["mode"] in counts:
                counts[data["mode"]] += 1
    try:
        lesson = lesson_data(body)
    except ValidationError:
        return []
    return [("Конспект", int(bool(lesson["body"].strip()))), ("Карточки", counts["cards"]),
            ("Задания", len(lesson["exercises"])), ("Квиз", counts["quiz"]),
            ("Тест", counts["test"]), ("Учебники", len(lesson["books"]))]
