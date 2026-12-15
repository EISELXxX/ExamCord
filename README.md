<p align="center">
  <img src="apps/web/public/entcord-192.png" width="76" alt="">
</p>

<h1 align="center">ENTcord</h1>
<p align="center"><strong>Independent study for Kazakhstan’s Unified National Testing (ЕНТ)</strong></p>
<p align="center">
  <a href="https://github.com/EISELXxX/orbit-ent/actions/workflows/ci.yml"><img alt="ENTcord CI" src="https://github.com/EISELXxX/orbit-ent/actions/workflows/ci.yml/badge.svg?branch=main"></a>
  &nbsp; <a href="LICENSE">MIT · source code</a>
  &nbsp; · &nbsp; <a href="README.ru.md"><b>По-русски</b></a>
  &nbsp; · &nbsp; <a href="#try-the-demo">Try the demo</a>
  &nbsp; · &nbsp; <a href="CONTRIBUTING.md">Contribute</a>
</p>

A student gets a binary conversion wrong. In ENTcord they can open the relevant note, check a worked example, try a quiz and save the concept for spaced review. They can jump straight to any topic and use it alongside school or tutoring.

**Classroom use.** A private educational institution uses ENTcord in its ЕНТ preparation classes.

**Local beta · Russian interface.** The public repository includes a working PWA, its Django backend and a standalone computer science lesson. Personal accounts, textbooks and the private question bank stay outside Git.

<p align="center">
  <a href="docs/assets/lesson.png"><img src="docs/assets/lesson.png" width="69%" alt="Desktop lesson showing how four lights represent a binary number"></a>
  <a href="docs/assets/quiz.png"><img src="docs/assets/quiz.png" width="28%" alt="Mobile quiz in dark mode showing why binary 1011 equals 11"></a>
</p>

## Try the demo

Use **Node.js 24** with npm and **Python 3.12**. No PostgreSQL service, API keys or student account required. The demo includes three worked exercises, six flashcards, a five-question quiz and a ten-question test.

```sh
git clone https://github.com/EISELXxX/orbit-ent.git
cd orbit-ent
npm ci
npm run build
```

**Windows · PowerShell** with Python 3.12 on PATH. If you use the Python launcher, replace the first `python` with `py -3.12`.

```powershell
python -m venv apps/api/.venv
.\apps\api\.venv\Scripts\python.exe -m pip install -r apps/api/requirements.txt
.\apps\api\.venv\Scripts\python.exe tools/demo.py
```

<details>
<summary><strong>Linux · Bash</strong></summary>

```sh
python3.12 -m venv apps/api/.venv
source apps/api/.venv/bin/activate
python -m pip install -r apps/api/requirements.txt
python tools/demo.py
```

</details>

1. Open the loopback URL printed in the terminal. Choose **Войти** (sign in) → **По ID · Бета** and paste the temporary ID.
2. Open **Материалы** → **Системы счисления** (number systems). Try **Задания** for a worked exercise.
3. Start **Квизы** for immediate feedback, or **Тесты** to see the answers only after submission. Starting practice or marking the lesson as read unlocks **Карточки** (flashcards).

Press **Ctrl+C** to stop. [The demo](tools/demo.py) uses a temporary SQLite database and an empty book directory. Restarting creates a new ID and resets server-side progress. For the persistent PostgreSQL installation, see the [Windows guide in Russian](docs/LOCAL.md).

## Engineering notes

| Question | How ENTcord handles it |
| --- | --- |
| What if a connection drops after a flashcard rating? | The [browser queue](apps/web/src/outbox.ts) retains pending events. The [server](apps/api/learning/views.py) checks the event ID before updating the FSRS schedule. |
| Can the same student switch subjects without mixing progress? | [Course access](apps/api/learning/access.py) scopes lessons, media and attempts to an authorized subject. [Tests](apps/api/learning/test_history.py) cover switching and revocation. |
| What if an answer key changes after a test? | The [correction flow](apps/api/learning/corrections.py) preserves the submitted answer and original score alongside the revised score. |
| How are assessments assembled? | [Practice sets](apps/api/learning/forms.py) distribute related question families. The [Z3 solver](apps/api/learning/assessment.py) checks whether a computer science bank can supply four independent forms. Full exams are disabled in the demo. |
| How does a scan become a lesson? | A [local pipeline](apps/api/learning/ingest) handles archives and OCR. The [editorial workflow](docs/C2.md) separates drafts from published revisions. OCR accuracy still needs a labeled evaluation set. |

## Development

The [React 19 and TypeScript client](apps/web) builds with Vite. The [Django application](apps/api) serves the bundle and API, with PostgreSQL 17 for persistent installations.

| Check | Command |
| --- | --- |
| Web tests and production build | `npm test` and `npm run build` |
| Disposable API walkthrough | `python tools/demo.py --check` in the virtual environment |
| Migrations and backend tests on Windows x64 | `npm.cmd run test:pg` |

[CI](.github/workflows/ci.yml) tests changes to main and pull requests. See [contributing](CONTRIBUTING.md) for reproducible tasks, the [roadmap](docs/ROADMAP.md) and [changelog](CHANGELOG.md) for project history, and [security](SECURITY.md) for private reports.

Maintained by [@EISELXxX](https://github.com/EISELXxX). Original code is available under [MIT](LICENSE). See [license scope](NOTICE.md) for branding, third-party assets and study materials.
