# Same-origin site services

`share` stores the selected report workspace or calculator chain. Anyone with a report link can read **all selected inventories**, including hidden items, reserve names, coordinates, timestamps and any war/shard labels. The link also includes the active profile name and mode-specific settings (including custom formulas or filters), editing state and, for midline, the shopping list, autofill count and transfer state. It excludes original CSVs, local IDs, unselected history, other profiles and unrelated local settings.

Frontline accepts one target and up to one independent reference. Midline accepts 1–80 selected stockpiles across either role, even without a plan, but rejects conflicting scope labels and duplicate or ambiguous stockpiles. Sparse item maps use numeric counts; an empty map represents an all-zero inventory. Only frontline scans can include a latest-scan clock timestamp.

Public links are `/base/:id`, `/stock/:id`, or `/calc/:id`; reads bind the mode to the stored snapshot. IDs are five cryptographically random, case-sensitive Bitcoin Base58 characters. With 10,000 live links, a random guess hits at most 1.52×10⁻⁵ of the time. This is not a bound on repeated guesses; before making the service public, use read rate limits or longer IDs for sensitive data. Anyone with the link can read it. Shares are permanent; any legacy `expiresAt` field is ignored. Neither endpoint has CORS or sends cacheable responses.

`events` has no read route. Analytics is always on for supported page visits and valid scan submissions. The About page contains the disclosure. Events include a browser ID, server UTC time and Netlify's request-context IP. The `headers` object records only `user-agent`, `accept-language`, `sec-ch-ua`, `sec-ch-ua-platform` and `sec-ch-ua-mobile` when present (512 characters each at most). These are client-reported hints, not verified locale or device information. Scan events contain the original CSV, including any reserve label and contents. The server validates the full export and rejects unknown event fields and analytics routes; no full request headers, cookies, credentials or referrers are stored.

## Retention before enabling production analytics

Netlify Blobs does not enforce analytics retention automatically. An authorized site operator must run cleanup at least weekly using Netlify's UI or authenticated Blobs tooling (no app endpoint):

- In `site-events-v1`, list all pages of keys and delete entries whose `YYYY-MM-DD/` UTC prefix is older than 30 days. Do not copy raw records to other storage for this operation.
- Do not apply event retention to `site-shares-v1`.

The Vite-only `localSiteServices()` middleware uses `tmp/site-services/` instead of Netlify credentials, under both Vite dev and preview. It accepts loopback requests only, and the directory is excluded from Vite's normal file serving. Preserve its `shares/` directory when cleaning up local `events/`. The optional local OCR route serves only plain HTTP on `127.0.0.1`, passes a capped PNG/JPEG/WebP to the installed `tesseract` via stdin, and never saves the image. No OCR route exists on Netlify.
