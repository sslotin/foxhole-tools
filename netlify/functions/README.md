# Same-origin site services

`share` stores the selected report workspace or calculator chain. Anyone with a report link can read **all selected inventories**, including hidden items, reserve names, coordinates, timestamps and any war/shard labels. The link also includes the active profile name and mode-specific settings (including custom formulas or filters), editing state and, for midline, the shopping list, autofill count and transfer state. It excludes original CSVs, local IDs, unselected history, other profiles and unrelated local settings.

Frontline accepts one target and up to one independent reference. Midline accepts 1–80 selected stockpiles across either role, even without a plan, but rejects conflicting scope labels and duplicate or ambiguous stockpiles. Sparse item maps use numeric counts; an empty map represents an all-zero inventory. Only frontline scans can include a latest-scan clock timestamp.

Public links are `/base/:id`, `/stock/:id`, or `/calc/:id`; reads bind the mode to the stored snapshot. IDs are five cryptographically random, case-sensitive Bitcoin Base58 characters. With 10,000 live links, a random guess hits at most 1.52×10⁻⁵ of the time. This is not a bound on repeated guesses; before making the service public, use read rate limits or longer IDs for sensitive data. Anyone with the link can read it. Shares are permanent; any legacy `expiresAt` field is ignored. Neither endpoint has CORS or sends cacheable responses.

`events` has no read route. Analytics is always on for supported page visits and valid scan submissions. The About page contains the disclosure. Events include a browser ID, server UTC time and Netlify's request-context IP. The `headers` object records only `user-agent`, `accept-language`, `sec-ch-ua`, `sec-ch-ua-platform` and `sec-ch-ua-mobile` when present (512 characters each at most). These are client-reported hints, not verified locale or device information. Scan events contain the original CSV, including any reserve label and contents. The server validates the full export and rejects unknown event fields and analytics routes; no full request headers, cookies, credentials or referrers are stored.

## Retention

We retain analytics events in `site-events-v1` indefinitely, including submitted CSVs and request metadata. Shared snapshots are stored separately in `site-shares-v1` and never expire. Neither store has scheduled cleanup.

The Vite-only `localSiteServices()` middleware uses `tmp/site-services/` instead of Netlify credentials, under both Vite dev and preview. It accepts loopback requests only, and the directory is excluded from Vite's normal file serving. The optional local OCR route serves only plain HTTP on `127.0.0.1`, passes a capped PNG/JPEG/WebP to the installed `tesseract` via stdin, and never saves the image. No OCR route exists on Netlify.

## Able casualties

Every five minutes `sample-casualties` reads cumulative public War API reports for all active maps during Conquest. Only complete counter polls with a stable war and roster update the rolling two-hour `able` record in `site-casualties-v1`. Parameterless `GET /.netlify/functions/casualties` serves the samples oldest first (epoch milliseconds, Warden then Colonial totals), or 204 without recent data. Netlify’s durable CDN cache holds responses for five minutes. Clients calculate rates. Vite forwards this parameterless GET and the two public history queries below to production without local headers. Shares and analytics remain local.

## War history

The same sampler stores each successful counter batch and public town, relic, storage, other stationary structure, industry and resource markers in `site-casualties-v1` under `history-v1/`. This uses the existing dynamic poll, with no extra War API requests. Missing or invalid dynamic layers produce a counter-only observation, never zero territory or a fabricated map. Each day starts from an independent snapshot; later rows store changes. Day numbers count 24-hour intervals from the verified conquest start. Conditional writes publish the partition before listing it. Older wars remain available when the rolling seed moves to a new conquest.

Days remain schema v1, capped at 2 MiB, 32,000 inserted markers and 384 observations. A map is limited to 4,096 markers and 256 per region. Extended appends reserve the last quarter of the byte and insertion budgets for counters and the original base/storage set. On overflow the sampler retries that original set across the entire roster before falling back to counters alone. `hasExtendedMarkers` checks a decoded observation across all regions: any marker beyond the original set establishes extended coverage. Treat older or fallback samples without such evidence as unknown for those additional types, not as destruction.

`GET /.netlify/functions/history?index=1` lists war IDs, numbers, conquest clocks and available days. `?war=N&day=D` reads one published partition. No other queries are supported. These endpoints read only Blobs (204 if absent); neither polls the game nor scrapes external sites. The CDN caches the index and active day for five minutes and closed days for a year. See `src/war-map/history-codec.mjs` for validation. Scheduled collection starts only after deployment; missing observations cannot be recovered from the current-state War API.
