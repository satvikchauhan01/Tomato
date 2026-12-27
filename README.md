# Tomato Live

Tomato Live dispatches food deliveries and tracks them in real time. The challenge is to handle bursts of orders in a city doing 50,000 deliveries a day without assigning an order twice or overloading a rider.

**[Live app](https://tomato-web-production.up.railway.app/) · [Guest walkthrough](https://tomato-web-production.up.railway.app/guest#customer) · [Full app](https://tomato-web-production.up.railway.app/portals) · [Swagger UI](https://tomato-web-production.up.railway.app/docs) · [OpenAPI JSON](https://tomato-web-production.up.railway.app/docs/json) · [Health](https://tomato-web-production.up.railway.app/health)**

[Local setup](#run-locally) · [Environment template](.env.example) · [Architecture and data model](ARCHITECTURE.md) · [Verification](#verification) · [Feature status](#feature-status) · [AI usage log](#ai-usage-log)

When a restaurant marks a paid order READY, the Fastify API writes the status and a dispatch job in one PostgreSQL transaction. A separate TypeScript worker offers it to the nearest eligible rider and reserves a slot for 30 seconds. Excess orders wait for capacity. Customers follow the rider and ETA through server-sent events (SSE) in the React app. Support answers questions from the same order data.

## Two ways to evaluate Tomato

The links below open the public Railway demo. No installation is required. Both modes use the same Fastify API, PostgreSQL database, dispatch worker and live tracking stream. The nine Bengaluru kitchens, menus and delivery areas are sample data. Checkout simulates a signed payment. Use test addresses, unique test passwords and the rider’s **Test pin**.

| Mode | How to start | Who shares the orders |
| --- | --- | --- |
| [Guest walkthrough](https://tomato-web-production.up.railway.app/guest#customer) | No login. Switch roles in one tab to complete a delivery. | One browser profile, including all its demo kitchens and one rider. |
| [Full app](https://tomato-web-production.up.railway.app/portals) | Create a workspace and open each role in its own tab or browser. | Members of that workspace, subject to role and order ownership. |

**Testing the API directly?** Use [Swagger UI](https://tomato-web-production.up.railway.app/docs) and the [test logins and API contract](#test-logins-and-api-contract). The API base URL is `https://tomato-web-production.up.railway.app`. Standalone evaluation actors share a separate dispatch pool. Their orders stay off guest and workspace dashboards.

### Guest walkthrough

Open [Guest](https://tomato-web-production.up.railway.app/guest#customer) directly or choose **Start guest walkthrough** on the home page. Use the account menu beside the theme switch to change roles. A random browser key restores the group on refresh. Keep the same browser profile and hostname throughout a walkthrough.

1. **Customer** — choose a delivery area, search by dish, compare discounts, save favourites and add items from a single kitchen. Confirm the mock checkout. No real money changes hands.
2. **[Restaurant](https://tomato-web-production.up.railway.app/guest#restaurant)** — accept the paid ticket and mark it ready. The normal dispatch worker handles the queue.
3. **[Rider](https://tomato-web-production.up.railway.app/guest#rider)** — go online, accept the offer within 30 seconds and confirm pickup. If an offer expires, the worker excludes that rider for 60 seconds. Reset the map pin if it is outside the search radius.
4. Choose **Start demo trip** and **Track as customer**. The browser sends simulated GPS readings to the rider API every five seconds for a 30-second trip. The map receives updates via authenticated SSE. Alternatively, tap the map in Rider to send a manual position. Pickup and delivery place the demo pin at the corresponding stop. **Open in Google Maps** opens the current coordinates or directions through the remaining stops.
5. Return to Rider and mark the order delivered. The account menu under Customer contains **My orders**. **[Admin](https://tomato-web-production.up.railway.app/guest#admin)** displays totals, availability, the latest rider signal, offer history and delay diagnostics for this browser's demo group.

The tab running the trip should stay open. Switching roles within it keeps updates running. Reloading stops the sender. Go online again to resume sharing. Theme, cart, favourites and delivery notes persist locally. Use synthetic address details only.

### Full app with four portals

1. [Create a workspace](https://tomato-web-production.up.railway.app/portals) with a unique name and a password of 10–128 characters. Save both. You enter [Admin](https://tomato-web-production.up.railway.app/admin) immediately. Use the same name and password to return.
2. Under **Portal access**, choose `customer1`, **Create customer link** and **Open customer**. In that new tab, order from **Dum Biryani House** and complete mock checkout. Keep tracking open.
3. Back in Admin, select the same kitchen and create and open its restaurant link. Accept the paid ticket and mark it ready. A different kitchen cannot see or advance it.
4. In Admin create and open the `rider1` link. Leave **Test pin** selected and go online. Accept within 30 seconds, confirm pickup and start the demo trip. Watch the customer map and Admin diagnostics in the other tabs. Mark delivered in Rider.
5. To test competition, open `rider2` and `customer2` as well. Use **Add account** to create more customers or riders. Each rider has two slots. Pending offers reserve slots. Excess orders wait in the queue. Allow an offer to expire to see the worker try another nearby rider.

Each private link works once within five minutes. Replacing a link invalidates the previous unused link. The recipient may choose **Account → Set password** to retire temporary links and sign out their other sessions. The direct [Customer](https://tomato-web-production.up.railway.app/customer), [Restaurant](https://tomato-web-production.up.railway.app/restaurant) and [Rider](https://tomato-web-production.up.railway.app/rider) pages then accept workspace name, username or restaurant, and that member’s password. Until then, use a fresh link after signing out. There are no shared default passwords or password recovery flows.

Portal sessions last up to 12 hours and survive a refresh in the same tab when session storage is available. Signing in again as a rider retires the previous login and stops location sharing. **Go offline** or sign out to release pending offers. Accepted deliveries remain assigned. Reopen that rider and go online to finish them. Silent riders become ineligible after 60 seconds.

The Rider portal also offers **Device GPS** while offline. Going online requests location permission and shares the device position. It requires a secure browser context and proximity to the sample Bengaluru kitchens for dispatch. Use **Test pin** for remote walkthroughs. Keep the sender tab open. A refresh stops pings until you go online again.

## Run locally

For a local copy, use [the app](http://127.0.0.1:3000/), [guest mode](http://127.0.0.1:3000/guest#customer), [portals](http://127.0.0.1:3000/portals) and [Swagger UI](http://127.0.0.1:3000/docs) on loopback after starting the stack. The demo and load simulator target the local API.

Use Docker Compose v2 or later and Node.js 24.2+ with npm. Commands below use Windows PowerShell. On macOS or Linux use `npm` in place of `npm.cmd`.

```powershell
node scripts/init.mjs
npm.cmd ci
docker compose up -d --build
docker compose ps
npm.cmd run demo
```

Run the initializer only on first use. It generates a private `.env`, enables the local storefront and evaluation actors and refuses to overwrite an existing file. For an existing installation, add `ENABLE_STOREFRONT=true` to the private environment file and rebuild with `docker compose up -d --build`. The app and API listen on loopback port 3000. PostgreSQL listens on loopback port 15432. After the database becomes healthy the migration process exits successfully, then the API and worker start. Open [/docs](http://127.0.0.1:3000/docs) and execute `GET /health`. A successful response is `{"status":"ok"}`.

The quick demo creates synthetic actors, retries an order, checks the payment gate, signs a mock payment, takes a real offer, sends GPS readings and reads SSE through delivery. The script prints order details without tokens. Run `npm.cmd run demo -- --timeout` to let a real offer expire before the second rider takes it.

Use `docker compose stop` to pause the stack and `docker compose up -d` to resume. The named database volume retains data. Keep the generated password with that volume. For host development start just `docker compose up -d --wait db`, run `npm.cmd run build` and `npm.cmd run migrate`, then run `npm.cmd start` and `npm.cmd run worker` in separate terminals. Stop any Compose API and worker before running host copies.

## Configuration

[.env.example](.env.example) lists settings without credentials. Keep all actual secrets in an ignored environment file locally and in the hosting platform's secret store for deployment.

| Name | Purpose |
| --- | --- |
| `POSTGRES_PASSWORD` | Compose database password. The initializer generates a URL-safe value. |
| `DATABASE_URL` | Host connection for migrations, tests and host processes. Compose supplies the internal address separately. |
| `JWT_SECRET` | Private signing key of at least 32 characters. |
| `WEBHOOK_SECRET` | Independent HMAC secret of at least 16 characters. For judging, set the exact evaluator-provided value in the deployment environment. Local demos use a random key. |
| `ENABLE_STOREFRONT` | Enables both browser modes, workspace creation, portal authentication and the mock checkout adapter. The initializer sets it to true. Keep disabled for a public API unless intentionally providing an isolated demo. |
| `GOOGLE_MAPS_API_KEY` | Browser key for the embedded Google Maps JavaScript API. Leave empty to use the fallback street map. |
| `GOOGLE_MAPS_MAP_ID` | JavaScript map ID for advanced markers. Defaults to Google's `DEMO_MAP_ID` for testing. |
| `ENABLE_EVAL` | Registers the public test fixture endpoint only when set to `true`. Enable on the isolated judging instance. Disable on any real service. |
| `HOST` | API bind address. Host development defaults to `127.0.0.1`. Compose sets `0.0.0.0` inside the container. |
| `PORT` | Host API port, default 3000. Compose maps this to container port 3000. |
| `DISPATCH_RADIUS_M`, `SURGE_RADIUS_M` | Normal and overflow radii in metres. Local defaults are 5000 and 7500. Equal values disable expansion. |
| `WORKER_CONCURRENCY` | Independent queue consumers per process, default 4, range 1–16. |

### Railway deployment

The judging instance uses a public web service, a private dispatch worker and a private PostgreSQL database. The deployed build was uploaded manually. Pushing to GitHub does not update it automatically.

To reproduce the deployment, build both services from the root [Dockerfile](Dockerfile). Connect both to the same private `DATABASE_URL` with support for `cube`, `earthdistance` and persistent `LISTEN` sessions. Set a separate start command for each service.

| Service | Start command | Settings |
| --- | --- | --- |
| Web | `sh -c 'node dist/migrate.js && exec node dist/server.js'` | `HOST=0.0.0.0`, `PORT=3000`, `ENABLE_STOREFRONT=true`, `ENABLE_EVAL=true`. Supply `JWT_SECRET` and the evaluator’s `WEBHOOK_SECRET` as private variables. |
| Worker | `sh -c 'node dist/migrate.js && exec node dist/worker.js'` | `WORKER_CONCURRENCY=2`, `DISPATCH_RADIUS_M=5000`, `SURGE_RADIUS_M=7500`. No public port. |

Migrations take a PostgreSQL advisory lock so both services can start together. Route HTTPS to the web service on port 3000 and allow unbuffered SSE. [Health](https://tomato-web-production.up.railway.app/health) checks API and database connectivity. To verify the worker, mark a paid order READY with a nearby rider online and confirm that the rider receives an offer.

The public demo uses OpenStreetMap tiles and offers an **Open in Google Maps** link. Keep evaluation actors and open workspace creation confined to test data. Disable `ENABLE_EVAL` and `ENABLE_STOREFRONT` before repurposing the instance for a private API.

### Enable Google Maps

1. For a local prototype, get a [Maps Demo Key](https://developers.google.com/maps/documentation/javascript/demo-key) if eligible. For deployment, [enable the Maps JavaScript API](https://developers.google.com/maps/documentation/javascript/get-api-key) and create a [JavaScript map ID](https://developers.google.com/maps/documentation/javascript/advanced-markers/start).
2. Set `GOOGLE_MAPS_API_KEY` in the ignored root `.env`. Set `GOOGLE_MAPS_MAP_ID` to your own map ID for deployment. Browser keys are visible to visitors. [Restrict your key](https://developers.google.com/maps/api-security-best-practices) to the Maps JavaScript API and the appropriate website origins, such as `http://127.0.0.1:3000/*` and `http://localhost:3000/*` for local use. Use a separate restricted key for the deployed site.
3. Run `docker compose up -d --no-deps api`, refresh the browser and open [Rider](http://127.0.0.1:3000/guest#rider). Check for Google attribution and the rider pin. The API reads these settings at startup, so changing the key requires no frontend rebuild.

The customer, rider and admin views share the same map. With no key, or if the Google loader fails, the app uses Pigeon Maps with [OpenStreetMap tiles](https://operations.osmfoundation.org/policies/tiles/). Both street maps require network access. Dashed lines connect stops directly and Tomato calculates the ETA. The [Google Maps link](https://developers.google.com/maps/documentation/urls/get-started) works without a key and opens a snapshot of the route at the time of the click. Keep Tomato open to follow new GPS readings.

## Test logins and API contract

### Test logins

| Entry point | How to sign in |
| --- | --- |
| [Guest](https://tomato-web-production.up.railway.app/guest#customer) | No credentials. Use the role menu for customer, restaurant, rider and admin. |
| [Admin](https://tomato-web-production.up.railway.app/admin) | [Create a workspace](https://tomato-web-production.up.railway.app/portals) first. Sign back in with its name and the admin password you chose. |
| [Customer](https://tomato-web-production.up.railway.app/customer) | In Admin → **Portal access**, issue a link for `customer1` or `customer2`. |
| [Restaurant](https://tomato-web-production.up.railway.app/restaurant) | Issue a link for the kitchen that received the order, such as **Dum Biryani House** (API username `dum`). |
| [Rider](https://tomato-web-production.up.railway.app/rider) | Issue a link for `rider1` or `rider2`. Go online with **Test pin**. |

Open each member link within five minutes. It works once. Choose **Account → Set password** to use the direct sign-in page later.

### Standalone API actors

In [Swagger UI](https://tomato-web-production.up.railway.app/docs), execute `POST /api/eval/actors` with the following body.

```json
{
  "riders": 2,
  "restaurants": 1,
  "customers": 1,
  "near": { "lat": 12.976, "lng": 77.59 },
  "rider_capacity": 2
}
```

The response has `riders`, `restaurants` and `customers` arrays. Each entry has `id` and `token`, and riders also have `capacity`. All start at `near` with an initial rider ping. The customer address defaults to that point. Use the correct actor's token in **Authorize** and switch tokens between roles. HTTP clients send `Authorization: Bearer <token>`. Test tokens expire in 12 hours. For local admin access run `npm.cmd run admin` after building. The one-hour token goes to ignored `.local/admin.token`. The CLI admin handles only standalone API orders. The guest and workspace admins are each restricted to their own group.

### Portal API

With `ENABLE_STOREFRONT=true`, the browser uses the following endpoints under `/api/portal`. Public operations supply one session for one role. Keep access codes and tokens private.

| Request | Purpose |
| --- | --- |
| `POST /create` | Supply `workspace` and `password` to create an admin and initial members. |
| `POST /login` | Supply `workspace`, lowercase `role`, `username` and `password`. Admin username is `admin`. Restaurants use the catalog key. |
| `GET /members`, `POST /members` | Admin lists members or adds a `customer` or `rider` using `role` and `username`. |
| `POST /access`, `POST /redeem` | Admin submits `actor_id`. The member exchanges the resulting `code` and matching `role` once. |
| `GET /me`, `POST /password`, `POST /logout` | Restore the authenticated profile, set a first `password` or revoke this session. |

The private dashboard at `GET /api/store/board` returns every active ticket in scope and up to 200 recent closed tickets. Admin totals include the entire workspace. `POST /api/store/orders/:id/pay` initiates signed mock checkout for the owning browser customer. `POST /api/store/offline` stops rider sharing. `POST /api/store/session` is reserved for the combined guest walkthrough.

### Order lifecycle

1. As a customer, send `POST /api/orders` with a new `Idempotency-Key` header and the JSON below. Replace the restaurant ID with the one issued above. Money is in positive integer minor units. `dropoff` and `items` are optional. Provided line totals must sum to `total`.

```json
{
  "restaurant_id": "<restaurant UUID>",
  "total": 1450,
  "dropoff": { "lat": 12.988, "lng": 77.601 },
  "items": [{ "name": "Rice bowl", "quantity": 1, "unit_price": 1450 }]
}
```

2. The first request returns 201. An identical retry by the same customer returns 200 with the current order. A different payload using that key returns 409. `GET /api/orders/:id` returns the order including `id`, `status`, `total`, `paid` and `rider_id` to its participants or an admin.
3. Submit `POST /api/payments/webhook` with JSON `{"id":"<unique event ID>","type":"payment.succeeded","data":{"order_id":"<order UUID>","amount":1450}}`. Set `X-Signature: t=<unix seconds>,v1=<hex digest>`. Compute HMAC-SHA256 over the decimal timestamp, a dot and the exact bytes sent. [The mock sender](scripts/client.mjs) implements this. Signatures outside ±300 seconds and forged bodies get 401. A repeated event or second payment gets 409 without another effect.
4. Payment makes acceptance possible. The owning restaurant sends `POST /api/orders/:id/status` with `{"status":"ACCEPTED"}` then `{"status":"READY"}`. Each call must advance one step.
5. Riders send `POST /api/riders/:id/location` with `{"lat":12.976,"lng":77.59}` every five seconds. Poll `GET /api/riders/:id/offers` for `{"offers":[{"offer_id":"…","order_id":"…"}]}`. Within 30 seconds send `POST /api/riders/:id/offers/:offerId/accept` with `{}`. The order stays READY with a rider assigned. Late or competing claims return 409.
6. `GET /api/riders/:id/route` gives the rider an ordered stop list and a `batched` flag. The assigned rider posts `PICKED_UP` and then `DELIVERED` to the status endpoint.
7. The customer can set `CANCELLED` while PLACED. The restaurant and admin may cancel until pickup. Admin overrides role checks for legal status updates only. A rider cannot cancel. Delivered and cancelled orders are terminal.

Errors use `{"error":{"code":"…","message":"…"}}`. Invalid input returns 400, missing or invalid authentication 401, prohibited access 403, absent resources 404 and state conflicts 409. Rate limits return 429.

### Tracking and support

`GET /api/orders/:id/track` requires the owning customer or an admin. Use a streaming HTTP client with a bearer header, such as `fetch` in [the demo](scripts/demo.mjs). Native browser EventSource does not accept arbitrary authorization headers. Swagger may wait for a stream to end before showing its body.

The `text/event-stream` connection starts with a `snapshot` event. `status`, `location` and `update` events each carry a full JSON snapshot. Read `status`, `rider_location`, `online`, `remaining_m` and `eta_seconds`. ETA is null before assignment or when GPS is stale, and zero on delivery. Terminal orders close the stream. Reconnect for current state. Intermediate changes can coalesce.

Send `POST /api/support/ask` with `{"order_id":"<order UUID>","question":"Where is my order?"}` or ask “Why is it late?”. A local Naive Bayes model selects the intent. The server calls `get_order_status`, `get_rider_location`, `get_eta` and, for delays, `classify_delay` on the same authorized snapshot. The response includes `tool_calls` and evidence when applicable. Unsupported intents can return 422. Admins use `GET /api/admin/orders/:id/diagnostics` for distance, surge, offer expiry, acceptance history and the delay classification.

## Verification

**Hosted smoke test.** The public app opened in a signed-out browser. A separate API walkthrough checked order retries, rejection before payment, a signed payment, restaurant status changes, dispatch, rider acceptance, pickup, location updates, SSE, support and delivery. The ETA reached zero on delivery.

**Local results.** All 19 automated tests passed. In one compressed run, 100 riders with two slots each delivered 300 orders in 4.99 seconds. The first 200 occupied every slot and the remaining 100 waited for capacity. The simulator observed 300 distinct assignments, zero overloads and 30 rejected duplicate accepts. The 95th percentile from submitting READY to observing acceptance was 2.05 seconds. These figures describe a local burst. Sustained throughput at the target of 50,000 orders per day and public deployment capacity remain unmeasured.

Run the checks from the repository root after [local setup](#run-locally).

```powershell
npm.cmd run lint
npm.cmd run typecheck
npm.cmd run build
npm.cmd test
npm.cmd run simulate
npm.cmd run simulate -- 300
npm.cmd audit
```

Tests use temporary PostgreSQL schemas and remove them after the suites. Portal tests cover cross-workspace privacy, one-time link races, password claims, session revocation during SSE, concurrent checkout retries, rider handoff, sign-out during dispatch and large active boards. Use a local test database with schema creation rights. An intentional database outage test logs a connection failure code. Simulations use the running loopback API and leave synthetic records for inspection. They immediately report movement at pickup and dropoff and send periodic pings every five seconds while running. Travel time is compressed. They fail on duplicate assignment, overload, wrong final state or a run over two minutes.

The 300-order case holds the first 200 active to verify that 100 wait, then follows rider routes to free capacity. Reported latency starts just before the READY request and ends when the simulator observes acceptance. It includes polling and queueing.

## Feature status

| Area | Implementation |
| --- | --- |
| Portals | Guest switcher and separate authenticated customer, restaurant, rider and admin portals. Private workspaces, invitations, account passwords, fleet controls and optional device location. |
| Storefront | React and Vite, responsive light and dark themes, cart, customer history, order support, restaurant tickets, rider controls, Google Maps tracking with a keyless fallback and scoped administration |
| M1–M2 | JWT roles, participant checks, schema validation, error envelope, order state machine and retry safety |
| M3–M4 | Indexed GPS updates, 60-second freshness, durable async matching and reservation expiry |
| M5–M6 | Live SSE with route ETA, signed mock payments and event deduplication |
| M7 | Local intent classification, scoped order tools and operations diagnostics |
| G1–G2 | Integration races and a default 200-order, 100-rider simulator |
| Bonus | Two-order route planning, backlog-based radius expansion and per-process request limits |
| Hosting | [Live Railway demo](https://tomato-web-production.up.railway.app/) with separate web and worker services, PostgreSQL and [API docs](https://tomato-web-production.up.railway.app/docs). Docker Compose for local evaluation. |

## Limitations and next steps

The browser checkout validates each line against server menu prices. Standalone evaluator actors may submit their own totals. Both flows use a mock payment provider. A commercial service needs a maintained menu database, refund handling, verified account enrollment, recovery and a plan for riders who disappear during accepted deliveries. Workspace creation is open on the local and hosted evaluation stacks. Delivery areas are predefined. The ETA uses geometry and fixed service assumptions. Traffic and road restrictions require a routing provider. The small English classifier has limited coverage. API replicas would need shared rate counters. A sustained city-scale load test and a data retention policy are still needed.

## AI usage log

OpenAI Codex assisted with requirements analysis, schema and API design, implementation, tests, local simulation, debugging and documentation. Codex also helped implement the two evaluator modes and test the four-portal delivery flow, access controls and dispatch races. It assisted with Railway deployment, public API checks and the submission documentation. The runtime classifier uses the examples in [support.ts](src/support.ts) and makes no external model calls. Image generation supplied the promotional and food product images. Lucide provides interface icons. DM Sans is self-hosted via Fontsource. Synthetic orders and GPS points come from the storefront and test tools. The payment integration follows the hackathon's mock provider contract.
