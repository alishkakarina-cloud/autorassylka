# Docker-стек «Авторассылки» (n8n + Evolution API)

Это «фоновый движок» проекта. Он работает в Docker на ноутбуке (позже переедет на VPS).

## Что внутри
| Сервис | Что делает | Адрес |
|---|---|---|
| **n8n** | Сценарии рассылки: по расписанию берёт задачи из Supabase и шлёт сообщения | http://localhost:5678 |
| **evolution** | Шлюз WhatsApp: подключает номера по QR-коду, отправляет и принимает сообщения | http://localhost:8080 |
| **evo-postgres** | Служебная база Evolution (не наша основная — основная в Supabase) | снаружи недоступна |
| **evo-redis** | Быстрый кэш для Evolution | снаружи недоступен |

Порты открыты только на самом ноутбуке (127.0.0.1) — из интернета и из домашней сети их не видно.
Внутри Docker сервисы видят друг друга по именам: `http://n8n:5678`, `http://evolution:8080`.

## Как запустить и остановить
Docker Desktop должен быть запущен. В PowerShell:

```
cd C:\Users\User\Desktop\autorassylka\docker
docker compose up -d      # запустить всё
docker compose ps         # посмотреть, что работает
docker compose logs -f evolution   # посмотреть журнал (Ctrl+C — выйти)
docker compose down       # остановить (данные сохраняются)
```
Контейнеры сами поднимаются после перезагрузки ноутбука (когда запущен Docker Desktop).

## Где ключи
- Рабочий файл `docker/.env` — в Git НЕ попадает.
- Копия в сейфе `C:\Users\User\.secrets\keys.env`:
  `AUTORASSYLKA_EVOLUTION_API_KEY`, `AUTORASSYLKA_N8N_ENCRYPTION_KEY`, `AUTORASSYLKA_EVO_DB_PASSWORD`,
  `AUTORASSYLKA_N8N_EMAIL`, `AUTORASSYLKA_N8N_PASSWORD` (вход в n8n).
- Шаблон без значений: `docker/.env.example`.
- Ключ шифрования n8n менять нельзя — иначе сохранённые в n8n доступы перестанут расшифровываться.

## Где лежат данные
- n8n: папка `docker/data/n8n` (в Git не попадает).
- Evolution/Postgres/Redis: тома Docker (видны в Docker Desktop → Volumes).

## Версии
Evolution закреплён на `v2.3.8` (последняя стабильная на момент настройки). n8n — `2.49.5`.

## Восстановление n8n
Если папка `docker/data/n8n` потерялась или n8n поставлен заново, сценарии нужно загрузить обратно из репозитория (папка `n8n/workflows/`: `evolution-webhook.json`, `wa-connect.json`, `search-runner.json` и `send-ticker.json`).

Способ через браузер (проще всего):
1. Открой http://localhost:5678 и войди (логин и пароль — в сейфе: `AUTORASSYLKA_N8N_EMAIL`, `AUTORASSYLKA_N8N_PASSWORD`).
2. Workflows → меню «⋯» рядом с кнопкой создания → **Import from file**.
3. Выбери файл, повтори для остальных (всего четыре).
4. Открой каждый сценарий и переключи тумблер **Active** в положение «включено». **Все четыре сценария (`wa-connect`, `evolution-webhook`, `search-runner`, `send-ticker`) должны быть Active**, иначе не заработают подключение WhatsApp, приём ответов, сбор базы (`search-runner`) и отправка рассылки (`send-ticker`, будит воркер раз в минуту).

Внимание: импорт поверх уже работающих сценариев создаёт копии или перезаписывает их — делай это только при восстановлении.

(Через командную строку тоже можно: команда `n8n import:workflow --input=<файл>` в этой версии n8n есть, но файл нужно сначала скопировать в контейнер, и сценарии после неё остаются выключенными. Проще пользоваться браузером.)

## Что должно быть в docker/.env
Файл `docker/.env` не хранится в Git. Если его нет — создай по шаблону `docker/.env.example` и заполни переменные:

| Переменная | Откуда значение |
|---|---|
| `EVOLUTION_API_KEY` | сейф: `AUTORASSYLKA_EVOLUTION_API_KEY` |
| `N8N_ENCRYPTION_KEY` | сейф: `AUTORASSYLKA_N8N_ENCRYPTION_KEY` (менять нельзя) |
| `EVO_DB_PASSWORD` | сейф: `AUTORASSYLKA_EVO_DB_PASSWORD` |
| `SUPABASE_URL` | `NEXT_PUBLIC_SUPABASE_URL` из `.env.local` проекта |
| `SUPABASE_SERVICE_ROLE_KEY` | `SUPABASE_SERVICE_ROLE_KEY` из `.env.local` проекта |
| `EMAIL_SECRET_KEY` | тот же ключ, что в Vercel и `.env.local` (шифрует пароли почтовых ящиков; менять нельзя, иначе ящики придётся подключать заново) |
| `PUBLIC_APP_URL` | адрес сайта для ссылок отписки; уже прописан в `docker-compose.yml` (`https://autorassylka.vercel.app`), в `.env` задавать не нужно |

После правки `.env` примени: `docker compose up -d`.

## Сборщик (scraper)
Сервис `scraper` собирает компании с 2ГИС и Google Карт. Собирается из папки `scraper/` (не из готового образа).

- Пересобрать после изменения кода в `scraper/`: `docker compose up -d --build scraper` (остальные сервисы — n8n, evolution — не трогает).
- Проверить, что жив: открой http://127.0.0.1:8090/health — должно быть `{"ok":true}`.
- Логи: `docker compose logs -f scraper`.
- В `docker/.env` может быть переменная `IG_SESSIONID` (cookie входа в Instagram). Когда она задана, сборщик берёт из Instagram подписчиков и контакты (почта, телефон из профиля); пока она пустая, Instagram не используется, а в кабинете галочка Instagram выключена («Скоро: подключается администратором»). Пустая переменная ничего не ломает.
- `DEBUG_ROUTES=1` в `docker/.env` включает служебные маршруты `/debug/*` (по умолчанию выключены).

### Как дать сборщику сессию Instagram (подписчики, почта и телефон из профиля)
Без неё сборщик Instagram не трогает: email берётся только с сайтов компаний.

1. В обычном браузере войди в Instagram **запасным аккаунтом** (не основным!).
2. Открой DevTools (F12) → вкладка Application → Cookies → `https://www.instagram.com` → строка `sessionid` → скопируй значение.
3. Пришли это значение Claude. Он положит его в сейф как `AUTORASSYLKA_IG_SESSIONID` и в `docker/.env` как `IG_SESSIONID`, затем пересоздаст сервис: `docker compose up -d --force-recreate scraper`.

Предупреждение: Instagram может ограничить или заблокировать аккаунт за автоматические запросы. Поэтому только запасной аккаунт. Если Instagram отвечает отказом (401/403, проверка входа), сборщик в этом поиске перестаёт его вызывать и идёт дальше без Instagram. Между запросами пауза 3–6 секунд. Сессия со временем протухает — тогда нужно прислать новую.
