# Planning Center API: conventions

Verified 2026-10-20 against the docs at https://api.planningcenteronline.com/docs/overview/getting-started and the Calendar OpenAPI spec (`spec/calendar-openapi-2026-06-22.json`). The per-resource Calendar reference is generated into `docs/calendar-api-map.md`.

## What the Calendar API can and cannot do

Events, event instances, and event times are **read-only**. Every published Calendar spec version (2018-08-01, 2020-04-08, 2021-07-20, 2022-07-07, 2026-06-22) has GET only on `/events`, `/event_instances` and their times. The spec defines an event create/update body (attributes `name`, `tags_ids`), but no path accepts it.

What you can write: tags and tag groups (including tagging an event or an event instance), event connections (linking an event to a signup, group, event or service type), resources, resource folders, resource questions, and report templates.

Events reach Calendar from the Calendar UI, or from **feeds**: the Feed resource has `feed_type` values `registrations`, `groups`, `ical`, `form`. An iCal feed that Calendar imports is the remaining automated way to put events in. How imported events behave in Calendar (editable, approval) has not been tested.

## Base URL and products

`https://api.planningcenteronline.com/<product>/v2`, for example `/calendar/v2`, `/people/v2`, `/services/v2`. Each product has its own OpenAPI spec at `/<product>/v2/open_api/<version>`.

## Authentication

- **Personal Access Token (this project):** HTTP Basic auth, Application ID as the username and the token's Secret as the password. Created at https://api.planningcenteronline.com/personal_access_tokens. Acts with the permissions of the user who created it. Not for browser-side use or multi-church integrations.
- **OAuth 2.0** (for apps used by other churches): authorize at `/oauth/authorize`, exchange at `/oauth/token`, revoke at `/oauth/revoke`, introspect at `/oauth/introspect`. Access tokens last 2 hours; refresh tokens are honored for 90 days. PKCE is supported (required for public apps). Scopes are per product: `calendar`, `people`, `services`, `groups`, `check_ins`, `giving`, `registrations`, `publishing`, `home`, `api`. OIDC is available with the `openid` scope.
- **User-Agent is required.** Name the app and a contact; requests without one can get 403.
- `GET /calendar/v2/me` returns the authenticated person within Calendar's permission rules; `GET /current/v2/me` returns it without any scope or permission rules.

## Versioning

Date-based versions, sent per request in `X-PCO-API-Version: YYYY-MM-DD` (overrides the app's default set in the developer account). The API picks the newest version on or before the date sent. `LATEST` exists but is not for production. Versions before 2018-08-01 return 400 `unsupported_version_error`. Current Calendar version: 2026-06-22. Its release note: booking and conflict endpoints return redacted `BookedEvent` stubs for events the user cannot see, and this applies to older versions too.

## Request and response shape (JSON:API)

- Responses wrap results in `data` (array for collections, object for one). Related records requested with `include` come back in a top-level `included` array.
- Create and update bodies use the same wrapper: `{"data": {"attributes": {...}}}`.
- `where[attr]=value` exact match, case-insensitive. A `%25` at either end of the value makes it a partial match where supported.
- `where[attr][gt|gte|lt|lte]=value` for dates and numbers.
- `where[association][attr]=value` filters by an included association.
- `filter=name` applies endpoint-specific filters (for example `future` on `/events`).
- `include=a,b.c` fetches related records; nesting stops at two levels.
- `order=attr` (prefix `-` for descending) where the endpoint lists `order` values.
- Paging: `per_page` (default 25, max 100) and `offset`; follow `links.next` until absent. `meta.total_count` gives the total.

## Dates and times

ISO 8601. Responses are always UTC. A bare date in a `where` filter is read in the **organization's** time zone and converted to the matching UTC span. Send a full timestamp with offset (`2026-10-20T00:00:00-04:00`) to avoid that conversion.

## Rate limits

100 requests per 20 seconds per user by default (75 per 20 seconds when `offset` is above 30,000). Endpoints may differ and the limits can change, so read the headers rather than hard-coding:

- `X-PCO-API-Request-Rate-Limit`, `X-PCO-API-Request-Rate-Period`, `X-PCO-API-Request-Rate-Count`
- On 429, wait `Retry-After` seconds. Auto-retry only idempotent requests.

## Errors

400 malformed, 401 bad or missing credentials, 403 no access or insufficient role (also a missing User-Agent), 404 not found, 409 uniqueness conflict on create, 422 validation (body names the attribute), 500 server, 503 maintenance. The error code can carry a hint: `PELICAN` missing OAuth scope, `BABOON` expired token, `CAPUCHIN` revoked token, `TRASH_PANDA` the person has no access to that product, `CHINCHILLA` client app not found.

## Webhooks

Subscriptions are managed at https://api.planningcenteronline.com/webhooks and only deliver what the subscribing user can see. Each delivery is a POST whose `data` array holds `EventDelivery` objects (`attributes.name` is the event name, `attributes.payload` is a JSON string of the changed record). Verify `X-PCO-Webhooks-Authenticity`: hex HMAC-SHA256 of the raw body, keyed with the subscription's authenticity value. Anything but 200 is a failure; retries back off from 30 seconds to daily, up to 16 attempts. Returning 410 deactivates the subscription. The Calendar event names have not been checked; read them from the subscription page.
