# Reporting a security issue

Use [GitHub private vulnerability reporting](https://github.com/EISELXxX/orbit-ent/security/advisories/new). Reports can be in English or Russian. Please keep sensitive details out of public issues and pull requests.

Include the commit, platform, expected behavior, observed impact and the smallest reproduction using disposable data. Remove tokens, cookies, personal details, private files and screenshots of real accounts. If a working credential was exposed, revoke it first.

## Supported scope

The maintainer reviews reports against the current `main` branch. ENTcord is a local beta. Use the demo on loopback only. Do not expose the development server through a public tunnel or use it to store real student data.

Areas worth testing with synthetic fixtures include account and subject separation, queued reviews after sign-out, answer visibility, editorial permissions and media access. See the [contribution guide](CONTRIBUTING.md) for the isolated test workflow.

## Для русскоязычных участников

[Сообщить об уязвимости приватно](https://github.com/EISELXxX/orbit-ent/security/advisories/new). Укажи версию, окружение, последствия и шаги на вымышленных данных. Из отчёта убери ключи, личные ID, данные учеников и сканы.
