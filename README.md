# SwiftCart

A runnable quick-commerce starter inspired by instant grocery delivery. It includes a responsive storefront and independently deployable catalog, cart, order, payment, notification, and API gateway services.

> **Demo, not production:** checkout uses a simulated payment processor, the demo identity is fixed, catalog stock is illustrative (not reserved), and SQLite is used to keep the local setup small. Do not send real payment credentials or expose the included development setup to the internet.

## Run locally

Requirements: Docker Desktop with Compose. Node.js 24+ is needed only for development outside Docker.

```powershell
Copy-Item .env.example .env
# Edit .env and set fresh AUTH_SECRET and URL-safe random RABBITMQ_PASSWORD values.
# Optionally add GEMINI_API_KEY to enable live AI replies; local replies work without it.
docker compose up --build
```

Open [http://localhost:8080](http://localhost:8080). On an Azure VM, visit `http://<VM-public-IP>:8080` and allow inbound TCP port 8080 in the VM's network security group and host firewall. The web container listens on all host interfaces; use HTTPS and a reverse proxy before exposing a production deployment publicly. The API gateway readiness probe is available at `http://localhost:8080/api/v1/health/ready`. RabbitMQ's management UI is available at `http://localhost:15672` with the credentials in `.env` and binds to loopback only.

The storefront signs in as a fixed demo shopper. Add products, open the bag, enter a delivery address, and place a simulated order. The order first appears as `PAYMENT_PENDING`, then changes asynchronously to `CONFIRMED` or `PAYMENT_FAILED`. Choose “Test a declined payment” to exercise the failure path. Payment and order updates also appear in notifications.

Useful commands:

```powershell
docker compose ps
docker compose logs -f gateway orders payments notifications
docker compose down
```

Persistent named volumes keep each service's SQLite database separate. `docker compose down -v` deletes all local service data.

## Architecture and boundaries

```mermaid
flowchart LR
  Browser -->|HTTPS /api/v1| Gateway
  Gateway --> Catalog
  Gateway --> Cart
  Gateway --> Orders
  Gateway --> Payments
  Gateway --> Notifications
  Gateway --> Chatbot
  Chatbot -->|catalogue context| Catalog
  Orders -->|synchronous checkout reads| Cart
  Orders -->|synchronous price / stock read| Catalog
  Orders -->|OrderPlaced| RabbitMQ
  RabbitMQ --> Payments
  Payments -->|PaymentSucceeded / PaymentFailed| RabbitMQ
  RabbitMQ --> Orders
  RabbitMQ --> Notifications
  Catalog --- CatalogDB[(Catalog DB)]
  Cart --- CartDB[(Cart DB)]
  Orders --- OrdersDB[(Orders DB + outbox)]
  Payments --- PaymentsDB[(Payments DB + outbox)]
  Notifications --- NotificationsDB[(Notifications DB)]
```

Each service is a single-responsibility bounded context with its own domain language, API, and persistence. Order line prices are snapshots owned by Orders; the Catalog is only consulted during checkout. Data is never read by querying another service's database. The shared `services/shared` code is limited to transport, token verification, SQLite setup, and event transport; it contains no cross-domain business rules.

| Service | Owns | Example API / behavior |
|---|---|---|
| Catalog | Product descriptions, category, display price, indicative stock | `GET /api/v1/catalog/products` |
| Cart | Shopper's selected product IDs and quantities | `GET /api/v1/cart`, `POST /api/v1/cart/items` |
| Orders | Address snapshot, priced line items, order lifecycle | `POST /api/v1/orders` |
| Payments | Payment attempt and result (simulated in this starter) | `GET /api/v1/payments` |
| Notifications | Durable shopper-facing order/payment messages | `GET /api/v1/notifications` |
| Chatbot | Shopping-assistant conversations and Gemini integration | `POST /api/v1/chat/messages` |
| Gateway | Public API, token enforcement, routing, request IDs, resilience | `/api/v1/*` |

Services are stateless at the process level: durable state lives in that service's SQLite database volume and messages in RabbitMQ. No session state is held in the gateway. The browser sends a short-lived bearer token on each API request.

### Consistency and messaging

Checkout makes synchronous, timeout-bounded reads from Cart and Catalog so it can validate a non-empty cart and capture current prices into the order. The Orders service stores the order and `OrderPlaced` outbox row atomically in its own DB, returning `202 Accepted`. An outbox worker publishes the event to RabbitMQ and marks it sent after broker confirmation. Payment consumes it, persists the simulated result and its own outbox event atomically, then publishes `PaymentSucceeded` or `PaymentFailed`. Orders updates its state; Notifications records a message. The browser polls pending orders and notifications.

This is eventual consistency by design: a successful checkout response means the order was accepted, not that payment has completed. Outbox delivery is at-least-once; payment and notification consumers use unique event/order keys for idempotency. Failed consumer messages are routed to durable per-queue dead-letter queues for inspection; production operations must alert on and replay these queues.

Use synchronous HTTP for user-facing reads and validation requiring an immediate answer; use events for cross-service state changes that can complete later. Do not use a distributed transaction across service databases.

### Resilience, versioning, and security

- Public routes are versioned under `/api/v1`; make incompatible contracts a new major path (`/api/v2`) and keep old consumers supported during migration.
- Gateway requests time out after 1.8 seconds. Three failed upstream requests open that service's in-memory circuit for 10 seconds, followed by one half-open probe. Catalog GETs may serve a 30-second cached response during an outage and are marked `x-service-degraded: true`; checkout and other writes fail explicitly with `503`, never a fake success.
- Orders bounds Cart and Catalog calls to 1.2 seconds. Services return explicit errors; request IDs are propagated and logged without logging tokens, payment data, or request bodies.
- The gateway and each service validate bearer-token signatures. Demo tokens are signed using HS256 and expire after one hour. `POST /api/v1/auth/demo` is enabled only in the Compose demo. Replace it with an OIDC/OAuth authorization-code flow and asymmetric issuer keys for real users; do not share an HMAC signing secret with every service in production.
- Apply zero-trust boundaries even on the private network: each service authenticates requests independently, and internal checkout calls forward the shopper token instead of trusting their source network. Production should also use service identities/mTLS and narrowly scoped authorization.
- The Chatbot sends bounded conversation history and current catalogue facts to Gemini using the server-only `GEMINI_API_KEY`. Without a key (or if Gemini is unavailable), it provides built-in, catalogue-aware recipe instructions and grocery help locally. It enforces input limits and a per-user request limit. Store the key in `.env` or a production secret manager; never place it in frontend code or a `VITE_*` variable.
- `.env` holds local-only secrets and is git-ignored. Compose refuses to start without explicit secrets. In deployment use the platform's secret manager, rotation, least-privilege service identities, TLS/mTLS, private service networking, and short-lived scoped tokens. Do not use the example credentials or demo secret outside a local demo.
- Only the web UI is publicly published by Compose; RabbitMQ's optional management UI binds to loopback, while service APIs and the AMQP port remain private to the Compose network. A production deployment also needs HTTPS ingress, rate limits, authorization scopes, audit/abuse controls, secret rotation, data retention, backups, and monitoring.

## Development

```powershell
npm install
$env:AUTH_SECRET = "local-development-only-change-this"
$env:ALLOW_DEMO_AUTH = "true"
# Start RabbitMQ separately and set AMQP_URL, or use Docker Compose for all services.
npm run dev
npm run build
npm test
```

The web development server proxies `/api` to `localhost:8080`. To run services directly, first start RabbitMQ with `docker compose up rabbitmq`, then set `PORT`, `DB_PATH`, service URLs, `AMQP_URL`, `AUTH_SECRET`, and `ALLOW_DEMO_AUTH` in the service shell before running `npm run dev:services`. For a representative deployment with isolated service volumes and broker wiring, use Compose.

## Deliberate next steps for production

1. Replace demo auth and simulated payment with an OIDC provider and a PCI-compliant payment provider/tokenization flow.
2. Replace SQLite with separate managed PostgreSQL databases; add migrations, backup/restore drills, and data retention.
3. Add inventory reservation with expiry and idempotent release; the displayed stock here is intentionally not reserved.
4. Add transactional saga compensation, retry policies, event schema registry/compatibility, outbox monitoring, and DLQ replay tooling.
5. Add service-level authorization, request quotas, observability/tracing, metrics, and deployment health/readiness policies.
