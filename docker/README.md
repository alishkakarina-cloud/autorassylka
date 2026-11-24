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
Evolution закреплён на `v2.3.8` (последняя стабильная на момент настройки). n8n — `latest`.
