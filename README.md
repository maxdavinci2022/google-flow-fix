# Flow Unlocker — Google Flow и Google Labs

Tampermonkey-скрипт, который убирает экран «Flow ещё не работает в вашей стране» и патчит клиентские RPC-ответы Google Flow и Google Labs. Это форк [senkatto/google-flow-fix](https://github.com/senkatto/google-flow-fix) с переработанным ядром v8.

> **Важно.** Скрипт обходит клиентскую проверку доступности региона. Он не меняет IP-адрес, не создаёт аккаунт в другом регионе и не отменяет серверные ограничения. Если Google перенесёт проверку на сервер, скрипт перестанет помогать.

## Установка

1. Установите [Tampermonkey](https://www.tampermonkey.net/).
2. В Chrome/Edge с Manifest V3 может потребоваться включить «Режим разработчика» на `chrome://extensions/` и проверить, что в настройках Tampermonkey разрешены пользовательские скрипты.
3. Откройте [flow-unlocker.user.js](https://github.com/maxdavinci2022/google-flow-fix/blob/main/flow-unlocker.user.js) и нажмите **Raw**. Tampermonkey должен предложить установку. Если установка не перехватилась, создайте новый скрипт, удалите шаблон, вставьте содержимое файла и сохраните через `Ctrl+S`.
4. Отключите или удалите старые копии скрипта (upstream `fix.js`, v7, другой v8): два активных экземпляра могут конфликтовать.
5. Откройте [flow.google.com](https://flow.google.com/). Адреса `/unsupported-country` и `/unavailable` очищаются автоматически.

Заголовок содержит `@updateURL` и `@downloadURL` на ветку `main`; Tampermonkey может обновить скрипт сам. Для ручного обновления повторите шаг 3.

## Что нового в v8

- **Потоковый `fetch`** — патч ответов `batchecute` по мере чтения, а не после полной загрузки.
- **`schemaFirst`** — глубокий патч полей доступности по структуре JSON, а не только по списку RPC-ID.
- **Диагностика** — просмотр увиденных RPC, типов JSON, длин массивов и boolean-позиций.
- **Корректная UTF-8 длина** — пересчёт префикса длины для кириллицы и эмодзи.
- **XHR и `Response`** — перехват `JSON.parse`, `Response.json/text` и XHR-ответов.

## Настройки

По умолчанию включены `fetchStream`, `schemaFirst` и `diagnostics`.

```js
__flowUnlocker.flags()                 // текущие переключатели
__flowUnlocker.stats()                 // счётчики патчей
__flowUnlocker.diagnostics()           // увиденные RPC
__flowUnlocker.clearDiagnostics()
__flowUnlocker.setFlag('shapeFallback', true)
```

| Флаг | По умолчанию | Назначение |
|---|---|---|
| `fetchStream` | `true` | потоковый патч `fetch`-ответов `batchecute` |
| `schemaFirst` | `true` | глубокий патч JSON по полям доступности |
| `diagnostics` | `true` | сбор диагностики RPC в памяти |
| `shapeFallback` | `false` | эвристика для неизвестных массивов; экспериментально, возможны ложные срабатывания |
| `signOutBlock` | `false` | блокирует запрос `api/auth/signout`; не рекомендуется включать без необходимости |

`setFlag` сохраняет значение в `localStorage` и применяется без перезагрузки.

## Как это работает

Скрипт патчит ответы Flow, которые приходят в браузер: `batchecute`-ответы, отдельные JSON-поля вроде `is_country_supported` / `isCountrySupported` / `availabilityState` и глобал `WIZ_global_data`. Дополнительно он очищает адрес от `/unsupported-country` и `/unavailable`, чтобы Angular Route Guard не показал экран блокировки.

## Ограничения

- Это не VPN и не смена региона аккаунта.
- Google может изменить формат RPC или перенести проверку на сервер — тогда потребуется обновление скрипта.
- `shapeFallback` — эвристика для отладки, а не основной механизм.
- Скрипт не связан с Google и предоставляется как есть.

## Разработка

Нужен Node.js 18+; внешних зависимостей нет.

```bash
npm test
```

Тест проверяет разбор `batchecute`, оба варианта длины, кириллицу и эмодзи, дробление потока и `fetch`-hook. Проверка в реальном Flow остаётся ручной.

## Благодарности и лицензия

Исходный скрипт и идея — [senkatto](https://github.com/senkatto). Модернизация и версии v7–v8 — [maxdavinci2022](https://github.com/maxdavinci2022).

Изменения и дополнения maxdavinci2022 распространяются по лицензии MIT (см. `LICENSE`). В исходном проекте senkatto явная лицензия не указана; если планируете использовать исходную часть v6.1 вне этого репозитория, уточните условия у автора исходника.
