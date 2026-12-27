# Tomato Live architecture

One TypeScript codebase produces an HTTP process and a worker process. PostgreSQL stores the orders, geospatial index, queue and reservation history. A worker restart leaves due work in the database.

```mermaid
flowchart LR
    UI[React entry] --> G[Guest role switcher]
    UI --> T[Individual portal sessions]
    T -->|Workspace and session checks| API
    G -->|Scoped guest accounts| API
    C[Customer] -->|JWT · place, read, ask| API[Fastify API]
    K[Restaurant] -->|JWT · accept, ready| API
    R[Rider] -->|JWT · GPS, offers, accept, route| API
    P[Mock payment provider] -->|Signed raw JSON| API
    A[Admin] -->|JWT · invitations and diagnostics| API
    API -->|Transactional updates| DB[(PostgreSQL)]
    API -->|READY in same transaction| Q[dispatch_jobs]
    Q -->|Due rows| W[Dispatch worker]
    W -->|Lock order and rider, reserve slot| DB
    W -->|Reschedule on expiry or retry| Q
    DB -->|Committed order IDs| S[SSE gateway in API]
    S -->|Authorized snapshots and ETA| C
    subgraph PostgreSQL
      Q
      DB
    end
```

## Deployment

The [Railway demo](https://tomato-web-production.up.railway.app/) exposes one HTTPS origin. The web service serves the React bundle, Fastify API, Swagger UI and SSE streams. The private worker polls the same PostgreSQL database over the private network. Both services run migrations under a transaction-scoped advisory lock before starting. Local Compose runs one migration container before starting either process. See [service commands and configuration](README.md#railway-deployment).

The [health endpoint](https://tomato-web-production.up.railway.app/health) checks the web service and database. A healthy response alone cannot establish that dispatch is running. A READY order with a nearby eligible rider should produce a pending offer. If it does not, inspect due jobs, worker logs, rider freshness, group membership and reserved capacity.

## Storefront and isolation

Fastify serves the Vite build when `ENABLE_STOREFRONT` is enabled. The root page lets a tester choose a combined guest walkthrough or a private workspace. Both use the same order, payment, dispatch, support and tracking services. Roles are enforced by the API.

| Entry | Authentication | Order and dispatch boundary |
| --- | --- | --- |
| `/guest` | Random browser key, stored as a digest on the server. The client receives in-memory tokens for all demo roles. | A private group keyed by its single customer. All demo kitchens share a board. Updates use the affected kitchen’s token. |
| `/portals` then `/admin`, `/customer`, `/restaurant` or `/rider` | Each sign-in returns a single role-bound JWT and the public kitchen IDs. | A workspace UUID groups multiple customers, restaurants and riders. Admin sees the group. Each other role sees only its own orders and a rider sees only its own offers. |
| `/api/eval/actors` | Flag-gated API tokens. | Standalone actors share the null group. The command-line admin has access to this pool only. |

Workspace creation provisions an admin, nine kitchens, two customers and two riders. Admins can add more customers and riders. Usernames are case-insensitive within a workspace. Passwords use a random salt and asynchronous scrypt. Admins issue a one-time, five-minute link for an account without a password. The code travels in a URL fragment, is removed on opening and is sent in a POST body. Only its digest is stored. The exchange deletes the matching unexpired row and creates the session in one transaction. Reissue replaces any unused code. Setting a password revokes other sessions and prevents further invitations.

Each portal keeps the JWT in tab session storage. The API validates its signature and expiry and checks its session ID in PostgreSQL. Session rows expire after 12 hours. Sign-out removes the row and signals live streams to end. Tracking also rechecks session validity with each snapshot in case a notification was missed. A new rider sign-in serializes on the account, revokes previous logins and stops the old position feed. Portal pings hold a shared lock on the session through the position upsert, so a delayed ping cannot resurrect a signed-out rider.

The API checks the workspace, kitchen, distinct menu items, quantity and discounted unit price on browser orders. Checkout loads the stored amount and sends a server-signed mock event through the raw webhook handler. Concurrent payment retries converge on the same paid order. The signing secret stays on the server.

The API copies the customer group onto each order. The worker considers riders and surge demand in the same group as the restaurant. Boards poll every 2.5 seconds and show all active orders plus the 200 most recently created closed orders in scope. Admin totals use the full group. Live tracking uses SSE. The rider tab publishes either a test pin or, on explicit opt-in in a rider portal, browser GPS. Demo trips interpolate for 30 seconds. Neither mode automates the final delivery confirmation.

The storefront session supplies a website-restricted Google Maps browser key and map ID at runtime when configured. The browser loads the Maps JavaScript API on the first map view and updates advanced markers and a dashed polyline as GPS readings change. Without a key, or on authentication or loading failure, the view switches to Pigeon Maps and OpenStreetMap tiles. Both providers use the same coordinates and manual rider controls. The Google Maps link includes only coordinates and directions parameters. External maps have no role in dispatch, ETA calculation or the SSE connection.

## Data model

```mermaid
erDiagram
    WORKSPACES ||--|{ ACCOUNTS : includes
    ACTORS ||--o| ACCOUNTS : identity
    ACCOUNTS ||--o{ PORTAL_SESSIONS : authenticates
    ACCOUNTS ||--o| ACCESS_LINKS : invites
    ACTORS ||--o| STOREFRONTS : guest
    ACTORS ||--o| RIDERS : rider
    ACTORS ||--o{ ORDERS : customer
    ACTORS ||--o{ ORDERS : restaurant
    RIDERS ||--o| POSITIONS : latest
    RIDERS o|--o{ ORDERS : assigned
    RIDERS ||--o{ OFFERS : receives
    ORDERS ||--o{ OFFERS : history
    ORDERS ||--o| PAYMENTS : settles
    ORDERS ||--o| DISPATCH_JOBS : queues
```

| Table | Identity and invariant |
| --- | --- |
| `actors` | UUID, role and initial coordinates. Test actors are issued by a flag-gated fixture. Standalone admins use an operator-signed JWT. Store actors carry group and catalog keys. |
| `storefronts` | Browser key digest mapped to one guest customer and its isolated group. |
| `workspaces`, `accounts` | Unique workspace name and unique username within each workspace. Each account maps to one actor. |
| `portal_sessions`, `access_links` | Revocable session IDs and a single expiring invitation digest per account. |
| `riders` | One row per rider. `0 <= reserved <= capacity`. Both pending offers and active deliveries consume a slot. |
| `positions` | Rider primary key, latitude, longitude and server receipt time. GiST index on `ll_to_earth(lat,lng)`. |
| `orders` | One customer, one restaurant, zero or one rider. Unique customer and idempotency key. Payment, assignment and status times are separate. |
| `payments` | Provider event ID primary key and unique order ID. A payment fixes the expected amount exactly once. |
| `dispatch_jobs` | Order ID primary key, indexed `run_at`. An outstanding offer schedules its own expiry. |
| `offers` | Immutable order and rider pair per offer, state, expiry, acceptance time, distance and surge flag. Two partial unique indexes protect the active offer and lifetime successful claim per order. |

[Initial schema](db/001.sql), [surge migration](db/002.sql), [storefront migration](db/003.sql) and [workspace migration](db/004.sql) run under one transaction and an advisory lock. A migration version is recorded only if the transaction commits.

## Writes and state transitions

An order fingerprint covers restaurant, total, optional destination, delivery note and ordered item values. A competing insert waits for the unique customer/key decision. A matching retry reads the existing order. A changed payload returns 409. Retries do not recreate the initial response after the order advances.

The payment route checks a timestamped HMAC over the exact buffer before parsing JSON. It compares equal-length byte arrays in constant time. It locks the order, checks PLACED and amount, inserts the event and marks the order paid in one transaction. Duplicate event IDs and repeated payments on the same order cannot both commit. The timestamp and raw-byte checks follow the pattern in the [webhook verification guide](https://docs.stripe.com/webhooks).

```mermaid
stateDiagram-v2
    [*] --> PLACED
    PLACED --> ACCEPTED : paid and restaurant accepts
    ACCEPTED --> READY : enqueue
    READY --> PICKED_UP : assigned rider confirms
    PICKED_UP --> DELIVERED : release slot
    PLACED --> CANCELLED
    ACCEPTED --> CANCELLED
    READY --> CANCELLED : close offer and release slot
    DELIVERED --> [*]
    CANCELLED --> [*]
```

Order status and assignment are independent. An accepted rider offer leaves the order READY until pickup. All transitions take the order row lock and validate current state inside the transaction. The database also prevents unpaid progression and pickup without an assigned rider.

## Dispatch and concurrency

1. The HTTP transaction marks READY and inserts one due job. No distance query or rider selection runs in this request.
2. A worker selects the oldest due job and locks its **order** with `FOR UPDATE OF o SKIP LOCKED`. It rechecks due time after acquiring the lock. This lets separate consumers work on separate orders. PostgreSQL documents [the queue use case for SKIP LOCKED](https://www.postgresql.org/docs/current/sql-select.html).
3. An expired pending offer changes to EXPIRED and releases exactly one reserved slot. The previous rider is excluded from this order for 60 seconds. At zero availability the worker moves the job one second into the future.
4. The nearest query filters offline and full riders, uses a GiST bounding box and an exact great-circle cutoff, then sorts by distance, lower load and UUID. A locked candidate counts as temporarily unavailable. The worker locks the selected rider for update and its position for share. Busy workers may therefore select the next nearest unlocked rider.
5. If no rider qualifies within 5 km and at least 20 jobs lack pending offers in that dispatch pool, search again up to 7.5 km. Distances and surge decisions are recorded. This threshold is configurable in code and the radii are environment settings.
6. Increment `reserved`, insert a PENDING offer and set `run_at` to its exact expiration, all atomically. The rider row serializes increments. A check constraint rejects overflow. A unique live-offer index rejects a second pending or accepted offer.
7. Claiming also locks the order first. The conditional offer update requires the same rider, a fresh position, PENDING state and `expires_at > clock_timestamp()`. At the deadline the claim fails even if a worker has not swept the row. A valid claim records the rider and removes the job. It keeps the existing reservation. A second successful acceptance is prevented by the lifetime unique index.
8. Cancellation or delivery closes the live offer and decrements its rider exactly once via `UPDATE ... RETURNING`. A failed transaction rolls back the reservation, state and job together.

Taking a rider offline deletes the position before scanning pending offers. This synchronizes with the worker’s shared position lock. The worker either skips the rider or commits before the offline scan. That scan locks affected orders in UUID order, expires still-pending offers and makes their jobs due immediately. Accepted deliveries stay reserved for the same rider across disconnects. This preserves the single-acceptance invariant, at the cost of manual intervention if that rider never returns.

When 100 riders carry two orders each, 300 simultaneously ready orders require at least 100 deliveries or cancellations before every order can be assigned. Preserving capacity takes priority over clearing the queue.

## Location and tracking

At one ping every five seconds, 100 riders produce about 20 writes per second. Each upsert replaces one row and updates its spatial index. A rider becomes ineligible at 60 seconds of silence according to database time, without a cleanup job. [PostgreSQL earthdistance](https://www.postgresql.org/docs/current/earthdistance.html) supplies the indexed box and exact distance functions. Rider capacity and location are separate rows so GPS writes do not normally lock the dispatch counter.

On change, `pg_notify` carries an order ID or a session revocation signal. [PostgreSQL notifications](https://www.postgresql.org/docs/current/sql-notify.html) are delivered after commit. A single listener per API process fans out to local streams. A snapshot joins current state, last location and relevant route stops. Only the requested order is exposed. Riders lose tracking visibility after delivery. The gateway authenticates each subscription, closes it at JWT expiry, resynchronizes on listener recovery, sends ten-second heartbeats and ends slow streams when the output buffer grows beyond 64 KiB. A reconnect fetches current state. There is no durable replay of missed GPS events.

### Route and ETA

For two active deliveries, interleave the pickup and dropoff chains in all legal orders. There are at most six sequences. Measure the great-circle legs from the latest rider location and pick the shortest rounded total. A route counts as batched if the rider carries both orders at once. Already collected items omit pickup. For more than two orders the fallback is assignment order.

An ETA sums distance to the relevant dropoff, multiplies by 1.25 for road detours, divides by an assumed 5 m/s and adds service time. Pickup takes 90 seconds, co-located consecutive pickups share this allowance and a preceding delivery adds 30 seconds. All are explicit heuristics. There is no traffic feed. Stale GPS suppresses estimates. The customer never receives other route stops.

## Support and operations

[Support](src/support.ts) uses a local multinomial Naive Bayes classifier with additive smoothing and equal priors. It selects tracking, delay or unsupported intent. The server reads one authorized order snapshot and calls a fixed set of typed functions. Order identifiers and permissions come from validated arguments and JWT claims. The question cannot redirect the tools to another order.

The delay classifier distinguishes unconfirmed payment, restaurant response, preparation, rider silence, expired offers, waiting for a rider, pending pickup, long transit and closed orders. These are observations and time thresholds. It returns UNCONFIRMED when evidence is insufficient. Admin diagnostics include the offer trail so operations can check what happened.

## Trade-offs

| Decision | Benefit | Cost |
| --- | --- | --- |
| Keep jobs and reservations in PostgreSQL | READY and enqueue commit together. Row locks and unique indexes protect assignments across workers. | Dispatch, order writes and location updates share database capacity and availability. |
| Store only the latest rider position | One row per rider bounds storage and supports indexed distance queries. | Every moving rider updates the spatial index. Historical routes cannot be replayed. |
| Stream snapshots over SSE | The customer receives fresh state on reconnect. A single listener serves many subscribers per API process. | Intermediate positions may be skipped. Proxies must forward events without buffering. |
| Estimate routes from coordinates | Dispatch and ETA work without a routing API or map credentials. | Road layout and traffic can change the fastest route and arrival time. |

## Limits, operations and growth

- Fastify validates bodies up to 64 KiB. HS256 JWTs identify actors. The webhook uses its own secret. The evaluation fixture is an unauthenticated issuer. Open workspace creation and the mock checkout adapter are also intended for isolated testing.
- Rate limits are in memory per API process. Support allows 30 requests per account per minute and evaluation allows 60 per IP per minute. General limits are 1,200 per authenticated account and 3,000 per IP per minute. Move counters to a shared store before relying on cluster-wide limits.
- The API health endpoint checks PostgreSQL access. Inspect worker logs and overdue queue age separately. A stopped worker leaves durable jobs for restart. A database outage stops both writes and dispatch. HTTP failures return sanitized errors.
- A single database simplifies transactional dispatch. At higher loads, monitor index churn, autovacuum, connection pool waits, oldest due job, time to first offer and SSE fan-out. Partition historical data by time and split queue work by service area if measurements warrant it. A dedicated location store is a future option if GPS writes dominate.
- For deployment, separate migration privileges from runtime database privileges, use a private database network, provision HTTPS, disable request-body logging and verify streaming through the actual proxy. Retain only necessary location and test data.
