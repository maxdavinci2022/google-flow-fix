# Changelog

## [8.0.1] — 2026-12-24

### Changed

- Добавлен `@license MIT` для Greasy Fork и файл `LICENSE`.

## [8.0.0] — 2026-12-24

### Added

- Потоковый патч `fetch`-ответов `batchecute`: скрипт правит ответ по мере чтения, не дожидаясь загрузки всего тела.
- Корректный пересчёт UTF-8 длины для потоковых и полных ответов.
- `schemaFirst` — глубокий патч полей доступности по структуре JSON, а не только по известным RPC-ID.
- Диагностика RPC: `__flowUnlocker.diagnostics()`, `clearDiagnostics()`, `stats()`, `flags()`.
- Экспериментальный `shapeFallback` (по умолчанию выключен) для неизвестных массивов доступности.
- Node-тесты: `npm test`.

### Changed

- Файл скрипта переименован из `fix.js` в `flow-unlocker.user.js`.
- `@namespace`, `@homepageURL`, `@supportURL`, `@updateURL`, `@downloadURL` указывают на этот форк.
- Убран нестандартный заголовок `@all-frames`; Tampermonkey по умолчанию запускает скрипт во всех фреймах.
- Убрана пометка Experimental из названия и логов.

## [7.0.0] — 2026-12-24

- Модернизация исходного скрипта v6.1: перехват `JSON.parse`, `Response` и XHR, обработка редиректа `/unsupported-country`, WIZ-глобалы.

## [6.1.0] — 2026-10-28

- Исходная версия [senkatto/google-flow-fix](https://github.com/senkatto/google-flow-fix).
