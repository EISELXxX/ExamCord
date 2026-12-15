# Contributing to ENTcord

English and Russian are welcome. You can [report a bug](https://github.com/EISELXxX/orbit-ent/issues/new/choose), improve the [Russian guide](README.ru.md), or try the [demo](README.md#try-the-demo) on a different device. For a potential security issue, use the [private channel](SECURITY.md).

## First contribution

Choose a small, reproducible change. For a new feature, describe the study problem in an issue before investing time. Fork the repository, make a branch and include the reason for the change and a test in your pull request.

Here are three useful ways to test a first checkout.

| Try | What to check | Where to start |
| --- | --- | --- |
| Open the lesson at 360px and navigate with a keyboard | Table, exercise and answer controls stay readable and reachable | [Lesson UI](apps/web/src/LessonMaterials.tsx) |
| Rate a card after marking a topic as read | A retry of the same review counts once | [Browser queue](apps/web/src/outbox.ts) and [demo check](tools/demo.py) |
| Add a synthetic question family to a test | A resumed attempt keeps its original questions | [Form allocation](apps/api/learning/forms.py) and [study tests](apps/api/learning/test_study.py) |

## Checks

From the repository root, with the [demo dependencies](README.md#try-the-demo) installed, run the following. Use the Python interpreter from your virtual environment.

```sh
npm test
npm run build
python tools/demo.py --check
```

The demo check creates a temporary SQLite database, signs in through the beta endpoint with CSRF checks, opens the lesson, retries a review and solves both practice formats. It needs no web build.

For server changes, run `npm.cmd run test:pg` on Windows x64 with the environment at `apps/api/.venv`. This creates its own PostgreSQL cluster. On Linux, use the isolated PostgreSQL 17 service and environment in [CI](.github/workflows/ci.yml) to check migrations and run `python apps/api/manage.py test learning --noinput`. Always use a disposable database.

## Before submitting

- Keep a pull request focused. Mention what you ran and anything still unverified.
- For interface changes, show the result with the demo account. For scoring or scheduling changes, include a regression test.
- Review staged files with `git diff --cached`. Keep databases, backups, private import scripts, credentials and course materials local. Follow the [license and data boundaries](NOTICE.md).
- Use original examples. Contributions to the software are submitted under the [MIT license](LICENSE).
