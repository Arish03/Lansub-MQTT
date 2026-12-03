# Lansub MQTT — Complete Project Analysis & System Documentation

---

## 1. Executive Overview

**Lansub MQTT** is a full-stack IoT telemetry streaming, device monitoring, and automated fail-safe platform. It bridges edge devices (microcontrollers, industrial gateways, and simulators) with a browser-based operational dashboard using **Eclipse Mosquitto 2**, an asynchronous **FastAPI** backend (`aiomqtt`, `SQLAlchemy` + `asyncpg`), **PostgreSQL 16**, and a **Next.js 15 / React 18** frontend powered by **Zustand** and **WebSockets**.

```text
+-------------------------------------------------------------------------+
|                              EDGE TIER                                  |
|   ESP32 / Arduino / RPi        Industrial Sensors      Python Simulator |
|   (sensor/temperature)         (factory/machine1/power)  (scripts/sim)  |
+-------------------------------------------------------------------------+
                                    |
                                    | MQTT (TCP 1883 / host 7003)
                                    v
+-------------------------------------------------------------------------+
|                           BROKER TIER                                   |
|                        Eclipse Mosquitto 2.x                            |
|               (or external HiveMQ / EMQX / AWS IoT broker)              |
+-------------------------------------------------------------------------+
                                    |
                                    | aiomqtt (Async BrokerClientWorker)
                                    v
+-------------------------------------------------------------------------+
|                          BACKEND ENGINE                                 |
|                       FastAPI (Python 3.12)                             |
|  * MQTTManager (multi-broker workers, auto-reconnect, pub queue)        |
|  * IngestService (JSON/JSONPath/numeric/text parser + batch DB queue)   |
|  * RuleEngine (threshold evaluation, duration, cooldown, audit logs)    |
|  * WebSocketHub (/ws per-user isolated fan-out & topic filtering)       |
|  * RetentionWorker (hourly purge per topic retain_days)                 |
|  * Security (JWT HS256, Argon2/PBKDF2 passwords, Fernet broker secrets) |
+-------------------------------------------------------------------------+
           |                                             |
           | AsyncPG                                     | WebSocket (/ws)
           v                                             v
+-----------------------+              +----------------------------------+
|     DATABASE TIER     |              |          FRONTEND TIER           |
|    PostgreSQL 16      |              |     Next.js 15 / React 18        |
|  - users              |              |  - Zustand ring buffers (300 pts)|
|  - brokers            |              |  - StatCards, Gauges, LineCharts |
|  - topics             |              |  - Switch & Action Button widgets|
|  - messages (JSONB)   |              |  - Rules & Alarms builder + logs |
|  - dashboards/widgets |              |  - Live Data stream & History CSV|
|  - rules & rule_logs  |              |  - Next-Gen Labs (Twin / Copilot)|
+-----------------------+              +----------------------------------+
```

---

## 2. Repository & Directory Structure

```text
Lansub MQTT/
├── .env.example                 # Template environment variables and port mappings
├── docker-compose.yml           # 4-service stack: db, mosquitto, backend, frontend
├── Makefile                     # Build, dev, migration, and test automation targets
├── mosquitto/
│   └── config/mosquitto.conf    # Mosquitto listener (1883), anonymous auth, persistence
├── scripts/
│   └── simulator.py             # Bidirectional Paho MQTT telemetry & command responder
├── backend/
│   ├── Dockerfile               # Python 3.12-slim + uvicorn app.main:app
│   ├── requirements.txt         # FastAPI, SQLAlchemy[asyncio], asyncpg, aiomqtt, etc.
│   ├── alembic.ini              # Alembic migration configuration
│   ├── alembic/versions/        # 001_initial_schema, 002_add_thresholds, 003_add_rules
│   ├── tests/                   # Unit & schema tests (auth, ingest, matcher, rules, CRUD)
│   └── app/
│       ├── main.py              # FastAPI app, lifespan workers, CORS, /health, /ws
│       ├── config.py            # Pydantic BaseSettings (.env loading)
│       ├── db.py                # Async engine, session factory, init_db()
│       ├── api/                 # REST routers mounted under /api
│       ├── models/              # SQLAlchemy ORM models
│       ├── schemas/             # Pydantic v2 request/response schemas
│       ├── mqtt/                # MQTTManager, BrokerClientWorker, wildcard matcher
│       ├── services/            # IngestService, RuleEngine, RetentionWorker, security, seed
│       └── ws/                  # WebSocketHub connection & fan-out manager
└── frontend/
    ├── Dockerfile               # Multi-stage Node 20-alpine build
    ├── package.json             # Next.js 15.0.1, React 18.3.1, Zustand 5, Tailwind, Lucide
    ├── next.config.mjs          # reactStrictMode: false
    ├── app/                     # App Router pages (landing, dashboard, devices, etc.)
    ├── components/
    │   ├── layout/              # Sidebar, Topbar, Toaster
    │   └── widgets/             # StatCard, GaugeWidget, LineChart, MultiLineChart,
    │                            # MessageTable, SwitchWidget, ButtonWidget
    └── lib/                     # api.ts, store.ts, ws-client.ts, toast-store.ts
```

---

## 3. Tech Stack & Dependencies

| Layer | Technologies | Notes |
|---|---|---|
| **Frontend** | Next.js `^15.0.1`, React `^18.3.1`, TypeScript `^5.6.3`, Tailwind CSS `^3.4.14`, Zustand `^5.0.0`, `lucide-react`, `clsx`, `tailwind-merge` | App Router UI (`use client` pages), custom SVG charts/gauges, no external chart library |
| **Backend** | Python 3.12, FastAPI, Uvicorn, Pydantic / `pydantic-settings`, `email-validator` | Async API and background worker orchestration via FastAPI `lifespan` |
| **Database & ORM** | PostgreSQL 16 (`postgres:16-alpine`), SQLAlchemy (asyncio), `asyncpg`, Alembic | JSONB storage for payloads/layouts; `init_db()` runs `Base.metadata.create_all` on boot |
| **MQTT & Parsing** | Eclipse Mosquitto 2 (`eclipse-mosquitto:2`), `aiomqtt`, `jsonpath-ng` | Multi-broker async clients with exponential reconnect backoff (1s to 30s) |
| **Security** | `pyjwt` (HS256), `argon2-cffi` (with PBKDF2 fallback), `cryptography` (Fernet) | Passwords hashed with Argon2; broker passwords encrypted at rest with Fernet |
| **Testing** | `pytest`, `pytest-asyncio`, `httpx`, `unittest` | Unit tests covering schemas, security, matcher, ingest extraction, rule conditions |
| **Simulator** | `paho-mqtt` (`scripts/simulator.py`) | Standalone CLI script for streaming telemetry and responding to `control/#` & `switch/#` |

---

## 4. Data Persistence & Database Schema

### 4.1. PostgreSQL Tables

The ORM models in `backend/app/models/` and Alembic migrations (`001` through `003`) define 8 tables:

```text
  users (1) ──────< (*) brokers (1) ──────< (*) topics (1) ──────< (*) messages
    │                                              │
    ├──────< (*) dashboards (1) ──────< (*) widgets ┘ (SET NULL on topic delete)
    │
    └──────< (*) rules (1) ──────< (*) rule_execution_logs
```

1. **`users`** (`backend/app/models/user.py`)
   - `id` (`UUID`, PK), `email` (`String(255)`, unique, indexed), `password_hash` (`String(255)`), `created_at` (`DateTime(timezone=True)`).
2. **`brokers`** (`backend/app/models/broker.py`)
   - `id` (`UUID`, PK), `user_id` (FK -> `users.id`, cascade), `name`, `host`, `port` (default `1883`), `username`, `password_enc` (Fernet-encrypted), `tls` (`Boolean`), `client_id`, `enabled` (`Boolean`).
3. **`topics`** (`backend/app/models/topic.py`)
   - `id` (`UUID`, PK), `user_id` (FK), `broker_id` (FK -> `brokers.id`, cascade), `pattern` (supports `+` and `#` MQTT wildcards), `label`, `qos`, `payload_format` (`json` | `text` | `number`), `value_path` (e.g. `$.temp`), `unit`, `min_threshold`, `max_threshold`, `retain_days` (default `7`), `enabled`, `created_at`.
4. **`messages`** (`backend/app/models/message.py`)
   - `id` (`UUID`, PK), `topic_id` (FK -> `topics.id`, cascade), `topic` (`String(255)`), `ts` (`DateTime(timezone=True)`, indexed), `payload` (`JSONB`), `value` (`Float`).
   - Composite index: `idx_messages_topic_id_ts_desc` on `(topic_id, ts DESC)` for fast time-range history queries.
5. **`dashboards` & `widgets`** (`backend/app/models/dashboard.py`)
   - `dashboards`: `id`, `user_id`, `name`, `layout` (`JSONB`, e.g. `{"cols": 3}`).
   - `widgets`: `id`, `dashboard_id` (FK, cascade), `type` (`line` | `gauge` | `stat` | `table` | `switch` | `button`), `topic_id` (FK -> `topics.id`, `SET NULL`), `config` (`JSONB`), `position` (`JSONB`).
6. **`rules` & `rule_execution_logs`** (`backend/app/models/rule.py`)
   - `rules`: `id`, `user_id`, `name`, `enabled`, `condition_topic`, `operator` (`>`, `<`, `>=`, `<=`, `==`, `!=`), `threshold_value`, `duration_seconds`, `action_type` (`publish_mqtt` | `notify_only` | `both`), `target_broker_id` (FK -> `brokers.id`, `SET NULL`), `target_topic`, `target_payload`, `severity` (`info` | `warning` | `danger`), `enable_toast`, `enable_browser_push`, `cooldown_seconds`, `last_triggered_at`, `created_at`.
   - `rule_execution_logs`: `id`, `rule_id` (FK, cascade), `user_id` (FK, cascade), `rule_name`, `triggered_at`, `trigger_value`, `action_taken`.

### 4.2. Memory & Client-Side Buffers

- **Backend Ingestion Buffer (`IngestService`)**: `asyncio.Queue(maxsize=10000)` flushes to PostgreSQL via `session.add_all()` every **200 messages** or **0.5 seconds** (whichever occurs first), and drains on graceful shutdown.
- **Data Retention (`RetentionWorker`)**: Runs every **3600 seconds** (1 hour), deleting rows in `messages` older than `now - timedelta(days=topic.retain_days)` for enabled topics where `retain_days > 0`.
- **Frontend Zustand Store (`useAppStore`)**:
  - `topicData[topic]`: Keeps a **300-point** `ringBuffer` per topic (plus wildcard pattern matches).
  - `messages`: Keeps the latest **100** live packets for the `MessageTable`.
  - `activeAlerts` & `brokerStatuses`: Tracks threshold breaches (`high` / `low`) and live broker connection states.

---

## 5. Backend Architecture & API Reference

### 5.1. Startup Lifespan (`backend/app/main.py`)

On startup, FastAPI executes:
1. `init_db()` — creates missing tables via SQLAlchemy metadata.
2. `seed_initial_data()` (`backend/app/services/seed.py`) — ensures:
   - Default admin user (`ADMIN_EMAIL` / `ADMIN_PASSWORD`, syncing password if changed in `.env`).
   - Default `"Main Dashboard"` (`layout={"cols": 3}`).
   - Default `"Local Mosquitto"` broker (`MQTT_DEFAULT_HOST:MQTT_DEFAULT_PORT`).
   - Starter topics: `sensor/temperature` (`$.value`, `°C`) and `test/#` (`$.value`, `units`).
   - Starter widgets: `stat` ("Temperature Telemetry"), `switch` ("Main Relay Switch" -> `control/relay1`), and `line` ("Temperature Trend (Live)").
3. `ingest_service.start()` — starts batch DB writer.
4. `mqtt_manager.start()` — spawns a `BrokerClientWorker` for every enabled broker.
5. `retention_worker.start()` — starts hourly message pruning.

### 5.2. REST API Endpoints

All routes under `api_router` are prefixed with `/api`. Protected endpoints require `Authorization: Bearer <JWT>`.

| Router | Method & Path | Description |
|---|---|---|
| **Health** | `GET /health`, `GET /api/health` | Returns `status`, `active_mqtt_workers`, and `ws_connections` |
| **Auth** (`/api/auth`) | `POST /api/auth/register` | Creates user + default `"Main Dashboard"`, returns JWT |
| | `POST /api/auth/login` | Verifies Argon2/PBKDF2 password, returns JWT |
| | `GET /api/auth/me` | Returns authenticated user profile |
| | `PUT /api/auth/profile` | Updates password after verifying `current_password` |
| **Brokers** (`/api/brokers`) | `GET /api/brokers` | Lists user's brokers with live `mqtt_manager` status |
| | `POST /api/brokers` | Creates broker (encrypting password via Fernet) and starts worker |
| | `GET /api/brokers/{broker_id}` | Fetches single broker details + live status |
| | `PATCH /api/brokers/{broker_id}` | Updates broker config and restarts/removes worker |
| | `DELETE /api/brokers/{broker_id}` | Stops worker and deletes broker |
| | `POST /api/brokers/test` | Ephemeral `aiomqtt.Client` connection probe (5s timeout) |
| **Topics** (`/api/topics`) | `GET /api/topics` | Lists user's registered topics |
| | `POST /api/topics` | Creates topic and refreshes broker MQTT subscriptions |
| | `GET /api/topics/{topic_id}` | Fetches single topic |
| | `PATCH /api/topics/{topic_id}` | Updates topic extraction/thresholds/retention & refreshes subscriptions |
| | `DELETE /api/topics/{topic_id}` | Deletes topic and refreshes subscriptions |
| **History** (`/api/topics`) | `GET /api/topics/{topic_id}/history` | Queries `messages` (`range`: `1h` \| `24h` \| `7d` \| `all`, `limit`: `1..2000`) |
| | `GET /api/topics/{topic_id}/export-csv` | Streams `text/csv` attachment (`Timestamp (UTC), Topic, Extracted Value, Raw Payload`) |
| **Publish** (`/api/publish`) | `POST /api/publish` | Enqueues MQTT publish (`dict`/`list` -> JSON, `bool` -> `ON`/`OFF`, else `str`) |
| **Dashboards** (`/api/dashboards`) | `GET /api/dashboards` | Returns user's dashboard + widgets (auto-creates if missing) |
| | `POST /api/dashboards/widgets` | Adds a widget to the dashboard |
| | `PATCH /api/dashboards/widgets/{widget_id}` | Updates widget config/type/topic/position |
| | `DELETE /api/dashboards/widgets/{widget_id}` | Removes widget |
| **Rules** (`/api/rules`) | `GET /api/rules` | Lists user's automation rules |
| | `POST /api/rules` | Creates automation rule |
| | `GET /api/rules/logs` | Lists `RuleExecutionLog` entries (`limit` default `50`) |
| | `GET /api/rules/{rule_id}` | Fetches single rule |
| | `PUT /api/rules/{rule_id}` | Updates rule fields |
| | `POST /api/rules/{rule_id}/toggle` | Toggles rule `enabled` boolean |
| | `DELETE /api/rules/{rule_id}` | Deletes rule |

### 5.3. WebSocket Protocol (`/ws`)

- **Connection**: `ws://<backend-host>:<port>/ws?token=<JWT>` (rejects invalid tokens with `WS_1008_POLICY_VIOLATION`).
- **Client -> Server actions**:
  - `{"action": "subscribe", "topics": ["sensor/#", ...]}` -> replies `{"type": "subscribed", "topics": [...]}`
  - `{"action": "unsubscribe", "topics": [...]}` -> replies `{"type": "unsubscribed", "topics": [...]}`
  - `{"action": "ping"}` -> replies `{"type": "pong"}` (frontend heartbeat runs every 15s)
- **Server -> Client events** (strictly isolated by `user_id`):
  - `{"type": "message", "topic": ..., "payload": ..., "value": ..., "ts": ..., "alert": "high" | "low" | null}`
  - `{"type": "broker_status", "broker_id": ..., "status": "connecting" | "connected" | "disconnected"}`
  - `{"type": "rule_triggered", "title": ..., "message": ..., "severity": ..., "rule_id": ..., "trigger_value": ...}`

### 5.4. MQTT Ingestion, Wildcards & Payload Extraction

- **Wildcard Matcher** (`backend/app/mqtt/matcher.py` and `frontend/lib/store.ts`): Implements MQTT `+` (single-level) and `#` (multi-level) topic matching.
- **Extractor** (`extract_payload_and_value` in `backend/app/services/ingest.py`):
  1. Attempts JSON parsing when `payload_format == "json"` or payload starts with `{` / `[` (also unwraps double-encoded JSON strings once).
  2. Extracts numeric values using `value_path` (via `jsonpath-ng`, falling back to dot-notation traversal).
  3. Falls back to common telemetry keys (`value`, `temp`, `temperature`, `reading`, `val`, `data`, `metric`, `humidity`, `pressure`, `current`, `voltage`, `power`, `level`, `speed`), then first numeric value in the object, then raw float parsing.
  4. **Unmatched Topic Fallback** (`BrokerClientWorker._handle_incoming_message`): If an incoming MQTT topic does not match any configured `Topic` row, it is still parsed and broadcast over WebSocket for live inspection (though not persisted to `messages`).

---

## 6. Frontend Architecture (`frontend/`)

### 6.1. Pages & Routes

| Route | File | Purpose |
|---|---|---|
| `/` | `app/page.tsx` | Marketing & interactive live-demo landing page (CNC/Data Center/Agri scenarios) |
| `/login`, `/register` | `app/login/page.tsx`, `app/register/page.tsx` | JWT authentication flows (token stored in `localStorage`) |
| `/dashboard` | `app/dashboard/page.tsx` | Main real-time dashboard: KPI StatCards, MultiLineChart, widget CRUD modal, "Send Test Data" & "Simulate Stream" buttons |
| `/livedata` | `app/livedata/page.tsx` | Full-height live MQTT packet inspector (`MessageTable`) |
| `/history` | `app/history/page.tsx` | Historical `LineChart` viewer (`1h`, `24h`, `7d`) with CSV download |
| `/devices` | `app/devices/page.tsx` | Broker/device registration, connection tester, and status list |
| `/topics` | `app/topics/page.tsx` | Topic pattern registry, payload format/JSONPath, min/max thresholds, retention days |
| `/rules` | `app/rules/page.tsx` | Automation rule builder, enable/disable toggle, and execution audit logs |
| `/settings` | `app/settings/page.tsx` | Account overview, password update, broker/topic counts |
| `/settings/brokers` | `app/settings/brokers/page.tsx` | Dedicated broker management view |
| `/settings/topics` | `app/settings/topics/page.tsx` | Legacy route redirecting to `/topics` |
| `/digital-twin` | `app/digital-twin/page.tsx` | *Next-Gen Labs ("Soon")* interactive 3D hardware twin teaser & early-access mockup |
| `/chatbot` | `app/chatbot/page.tsx` | *Next-Gen Labs ("Soon")* conversational AI Copilot preview teaser |

### 6.2. Core UI Components & State

- **Layout (`components/layout/`)**: `Sidebar.tsx` (navigation + live MQTT connection status card), `Topbar.tsx`, and `Toaster.tsx` (renders toast notifications from `useToastStore`, max 5 active toasts, 5s default duration).
- **Widgets (`components/widgets/`)**:
  - `StatCard.tsx`: Live metric card with trend indicator and threshold alert styling.
  - `GaugeWidget.tsx`: Radial speedometer gauge with configurable `min`, `max`, `warningThreshold`, and `dangerThreshold`.
  - `LineChart.tsx` & `MultiLineChart.tsx`: SVG time-series plots fed from `topicData` ring buffers or historical API queries.
  - `MessageTable.tsx`: Live scrolling packet table with payload inspection.
  - `SwitchWidget.tsx`: Toggle switch publishing `"ON"` / `"OFF"` to a target broker/topic via `POST /api/publish`.
  - `ButtonWidget.tsx`: Custom action trigger button publishing configurable payloads (`primary`, `danger`, `emerald` variants).
- **Dynamic Host Resolution (`lib/api.ts` & `lib/ws-client.ts`)**: When `NEXT_PUBLIC_API_URL` / `NEXT_PUBLIC_WS_URL` points to `localhost`, the client automatically swaps in `window.location.hostname` for remote/VM access while preserving the configured backend port (default `7001`).

---

## 7. Known Implementation Notes & Caveats

1. **Rule Engine MQTT Publish Attribute Mismatch (`backend/app/services/rules.py`)**:
   - In `RuleEngine.evaluate()` (lines 94–98), the MQTT action lookup checks `mqtt_manager.brokers`, whereas `MQTTManager` (`backend/app/mqtt/manager.py`) stores active workers in `self.workers`. As a result, `publish_mqtt` / `both` rule actions will raise an `AttributeError` (caught by the outer `try/except`) until updated to `mqtt_manager.workers`.
2. **Mosquitto WebSocket Listener (`mosquitto/config/mosquitto.conf`)**:
   - `docker-compose.yml` publishes `MQTT_WS_PORT` (`9001`), while `mosquitto/config/mosquitto.conf` currently configures only `listener 1883` with `allow_anonymous true`. To use MQTT-over-WebSockets directly from a browser, add `listener 9001` and `protocol websockets` to `mosquitto.conf`.
3. **Database Migrations vs `init_db()`**:
   - `backend/app/main.py` calls `Base.metadata.create_all` on startup, while `backend/alembic/versions/` also maintains migrations (`001_initial_schema.py`, `002_add_thresholds.py`, `003_add_rules.py`). For existing databases with schema changes, run `make migrate`.
4. **Next-Gen Labs Pages**:
   - `/digital-twin` and `/chatbot` are UI preview/teaser pages ("Soon" badge in `Sidebar.tsx`) and are not yet wired to backend LLM or 3D twin APIs.

---

## 8. Environment Variables & Port Mapping

Defined in `.env.example` and consumed by `docker-compose.yml` and `backend/app/config.py`:

| Variable | `.env.example` Value | `docker-compose.yml` Default | Purpose |
|---|---|---|---|
| `POSTGRES_USER` | `app` | `app` | PostgreSQL username |
| `POSTGRES_PASSWORD` | `app_secret` | `app_secret` | PostgreSQL password |
| `POSTGRES_DB` | `mqtt` | `mqtt` | PostgreSQL database name |
| `DATABASE_URL` | `postgresql+asyncpg://app:app_secret@db:5432/mqtt` | same | Async SQLAlchemy connection string |
| `JWT_SECRET` | `super_secret_jwt_key_at_least_32_characters_long` | fallback in `config.py` | HS256 JWT signing secret |
| `JWT_ALGORITHM` | `HS256` | `HS256` | JWT signing algorithm |
| `ACCESS_TOKEN_EXPIRE_MINUTES` | `1440` | `1440` | JWT expiration (24 hours) |
| `FERNET_KEY` | `vX1K4-z8_hYQ3mK6_2j8b1n3P9q7xW4_k5M8r0T2y1A=` | same | Symmetric key for `brokers.password_enc` |
| `ADMIN_EMAIL` | `admin@example.com` | `admin@example.com` | Seeded admin login email |
| `ADMIN_PASSWORD` | `AdminSecurePassword123!` | `AdminSecurePassword123!` | Seeded admin password |
| `FRONTEND_PORT` | `7000` | `3000` | Host port mapped to frontend container `:3000` |
| `BACKEND_PORT` | `7001` | `8000` | Host port mapped to backend container `:8000` |
| `MQTT_PORT` | `7003` | `1883` | Host port mapped to Mosquitto TCP `:1883` |
| `MQTT_WS_PORT` | `7004` | `9001` | Host port mapped to Mosquitto `:9001` |
| `DB_PORT` | `7005` | `5432` | Host port mapped to PostgreSQL `:5432` |
| `MQTT_DEFAULT_HOST` | `mosquitto` | `mosquitto` | Default seeded broker host |
| `MQTT_DEFAULT_PORT` | `1883` | `1883` | Default seeded broker port |
| `NEXT_PUBLIC_API_URL` | `http://localhost:7001` | `http://localhost:${BACKEND_PORT:-8000}` | Frontend REST base URL |
| `NEXT_PUBLIC_WS_URL` | `ws://localhost:7001/ws` | `ws://localhost:${BACKEND_PORT:-8000}/ws` | Frontend WebSocket URL |

---

## 9. Development, Testing & Operations (`Makefile`)

### Common Commands
- **Start full Docker stack**: `make up` (copies `.env.example` to `.env` if missing, then runs `docker compose up -d --build`).
- **Start infra only (DB + Mosquitto)**: `make dev-infra`
- **Local backend / frontend hot-reload**: `make dev-backend` / `make dev-frontend`
- **Run DB migrations**: `make migrate` (or `make makemigrations MSG="..."`)
- **View logs / status**: `make logs` / `make status`
- **Teardown & remove volumes**: `make clean`

### Test Suite
- **Backend tests** (`backend/tests/`):
  - `test_api_crud.py`: Pydantic schema validation (`UserRegister`, `BrokerCreate`, `TopicCreate`, `PublishRequest`, `WidgetCreate`).
  - `test_auth.py`: Password hashing/verification, JWT creation/decoding, Fernet encryption/decryption.
  - `test_ingest.py`: `extract_payload_and_value` across JSON, dot/JSONPath, numeric, text, and fallback formats.
  - `test_matcher.py`: `topic_matches` exact, `+`, `#`, and edge cases.
  - `test_rules.py`: `RuleEngine._eval_condition` operators and `RuleCreate` / `ProfileUpdate` schemas.
  - Run via Docker: `make test-backend` (`docker compose exec backend pytest -v`).
- **Frontend lint**: `make test-frontend` (`cd frontend && npm run lint`).

---

## 10. Quick-Start: Devices, Demo Data & Simulator

### 10.1. Connecting a Device (UI or REST API)

1. Open **Devices** (`/devices`) or **Settings -> Brokers** (`/settings/brokers`):
   - Use host `mosquitto` and port `1883` for the bundled container broker, or an external broker domain/port (with optional TLS `mqtts://`).
   - Click **Test Connection** (`POST /api/brokers/test`), then **Add Device**.
2. Open **Topics & Thresholds** (`/topics`) to register topic patterns (e.g., `sensor/temperature`), payload format (`json`, `number`, `text`), `value_path` (`$.value`), units, min/max thresholds, and `retain_days`.
3. Open **Dashboard** (`/dashboard`) and click **+ Add Widget** to bind a `stat`, `gauge`, `line`, `switch`, or `button` widget.

### 10.2. Running the Built-in IoT Simulator (`scripts/simulator.py`)

```bash
python scripts/simulator.py --host localhost --port 7003 --interval 1.0
```

- Publishes periodic JSON telemetry to:
  - `sensor/temperature` (`value`, `temp`, `humidity`, `relay` state)
  - `sensor/humidity` (`value`, `humidity`)
  - `sensor/pressure` (`value`, `pressure` in `hPa`)
  - `test/sensor1` (`value`, `pressure` in `bar`)
  - `factory/machine1/power` (`value`, `kw`, `voltage`, occasional `spike: true`)
- Subscribes to `control/#` and `switch/#`, updates internal simulated actuator states (`relay1`, etc.), and publishes acknowledgments back to `control/ack`.

### 10.3. Alternative Telemetry Injection

- **Dashboard UI**: Use **Send Test Data** (one-shot) or **Simulate Stream** (every 2 seconds) in `/dashboard`.
- **CLI (`mosquitto_pub`)**:
  ```bash
  mosquitto_pub -h localhost -p 7003 -t "sensor/temperature" -m '{"value": 36.8, "temp": 36.8, "unit": "°C"}'
  ```
- **REST API**:
  ```bash
  curl -X POST http://localhost:7001/api/publish \
    -H "Authorization: Bearer <JWT_TOKEN>" \
    -H "Content-Type: application/json" \
    -d '{"broker_id": "<BROKER_UUID>", "topic": "control/relay1", "payload": "ON", "qos": 0, "retain": false}'
  ```

---

## 11. Deployment Verification Checklist

- [ ] Initialize `.env` (`make setup`) and verify `JWT_SECRET`, `FERNET_KEY`, and `ADMIN_PASSWORD`
- [ ] Start stack (`make up`) and check `GET http://localhost:7001/health`
- [ ] Log in at `http://localhost:7000/login` (default `.env.example`: `admin@example.com` / `AdminSecurePassword123!`)
- [ ] Confirm sidebar **MQTT Status** displays `Connected to broker`
- [ ] Run `python scripts/simulator.py --host localhost --port 7003` and verify live charts, widgets, and `/livedata` updates
