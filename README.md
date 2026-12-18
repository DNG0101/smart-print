# Smart Print

Two repositories, one Node 24 process, one private SQLite file. This is an integrated pilot. **Do not use real customer documents until deployment, printer and privacy checks pass.** [Merchant accounts and identity API](https://github.com/DNG0101/auth).

## Local launch

Use Node 24.24 or later in the Node 24 line. From an empty parent folder run

```sh
git clone https://github.com/DNG0101/auth.git
git clone https://github.com/DNG0101/smart-print.git
npm ci --prefix auth
npm ci --prefix smart-print
npm test --prefix auth
npm test --prefix smart-print
cd smart-print
npm start
```

Open [registration](http://127.0.0.1:3100/auth/?account=create), then sign in. Without SMTP, loopback development auto-verifies registrations. Use a new database for production. The profile gives you both links and downloadable QR codes. Use a separate browser profile to play the customer. Loopback links work only on the host. Use a dedicated HTTPS domain for phones or other devices.

1. Open /smart-print/?merchant=your-slug and leave receiving enabled. Configure rates in paise. Only the receiving browser has the files. Pause other devices when using multiple counters.
2. Open /smart-print/?customer=your-slug. Add PDF, JPEG, PNG, WebP or UTF-8 TXT files. Set pages, copies, paper and finishing. The displayed price is verified again at submission. Keep the private tracking link safe. Pending means the shop has not confirmed storage yet.
3. After delivery, preview files and click **Print directly**. The browser renders selected pages, layout, colour and copies in memory and opens its own print dialog. Select the requested paper size, one copy, one page per sheet, 100% scale, disable headers and footers and choose single-sided or the requested duplex edge. Check actual output and confirm physical success before Ready. No document download is required.
4. Record the **cumulative** cash or verified UPI amount in paise. Refund records the remaining amount received. No funds move through the app. Confirm collection. Use Local Storage Management to clear this shop's files without ending the session.

## Architecture

```mermaid
flowchart TD
 C[Customer browser] -->|Submit and track| P[Order API]
 M[Merchant browser] -->|Session cookie| A[Auth service]
 P -->|Validate session| A
 A --> S[(Private SQLite)]
 P --> S
 C -->|Direct data channel| M
 C -->|Encrypted chunks| R[WebSocket relay]
 R --> M
 M -->|Commit to IndexedDB then acknowledge| P
```

The server coordinates a single receiver per order. WebRTC attempts a direct route first. Both paths use ephemeral P-256 ECDH with AES-GCM, binding order, direction and chunk position to authenticated data. The signaling host is trusted for peer identity. The relay forwards ciphertext without file persistence. One outstanding 32 KiB request bounds in-flight data. Receiver progress lives in IndexedDB and the client retries with backoff. Documents are verified by SHA-256 and page count before acknowledgement. A merchant with a modified client could falsify its own acknowledgement. This system cannot prove physical printing.

The merchant vault encrypts stored blobs and chunks. Its key is served to authenticated sessions from private SQLite. Protect backups accordingly. Customer drafts are local plaintext. Use dedicated trusted browser profiles. Never share profiles with untrusted users. A copied tracking link grants viewing and eligible cancellation. Filenames stay local. Never include sensitive information in instructions. Clear external downloads and spool files separately.

### API and schema

Same-origin POST JSON to /api/v1/print/{operation}. Include slug except for health. Session validation is in [auth](https://github.com/DNG0101/auth). All amounts are integer paise.

| Operation | Contract |
|---|---|
| health / shop | Database version check or public shop, versioned rates and recent availability |
| submit | id UUID, secret of 32 random bytes encoded as hex, version, total, note and files as in public/pricing.js. Repeating the same capability returns the same order |
| track / cancel | id and secret. Cancellation allowed before printing |
| queue / settings | Authenticated receive heartbeat or version and rates update |
| vault / retired | Protected tenant vault key or confirmation that an order is absent |
| ack | Receiving session, id and ordered SHA-256 hashes. Allocates IST daily token inside a transaction |
| status / payment | id, revision and next status or cumulative paid plus method. Stale revisions return 409 |

WebSocket /link takes a first JSON frame with role and id, plus customer secret or existing merchant cookie. No tokens in request URLs. The state progression is Pending → Delivered → Accepted (optional) → Printing → Ready → Collected. Cancellation, expiry, return to queue and reprints are separately guarded.

Startup creates prices (tenant and version), jobs (id, tenant, capability digest, immutable quote and rates, status, timestamps, token, receiver, revision and payment), counters (tenant and IST day), vault (tenant material) and the auth tables. The jobs table enforces unique tenant tokens. Pending orders expire after 48 hours. Completed, cancelled and expired metadata ages out after 90 days. Collected files default to 24 hours, with immediate, 1, 6, 12, 24, 48 and 168 hour options. Manual mode (-1) keeps collected files until explicit removal, browser eviction or retirement of the corresponding order metadata. Browser cleanup needs the appropriate dashboard open. Reopen customer tracking to clear a finished draft. Local deletion cannot guarantee forensic erasure.

## Hosting and rollback

GitHub Pages alone cannot run this service. No live endpoint or paid resources are provisioned. Use one persistent Linux host with Node 24, a TLS reverse proxy, private disk and authenticated email delivery. Use separate demonstration and production hosts, data, SMTP credentials and release access. The included Caddyfile and systemd service assume sibling folders under /srv/print and a dedicated printapp user. Set PRINT_DOMAIN for Caddy. Create /etc/smart-print.env from .env.example with mode 0600, fill ORIGIN without a trailing slash, SMTP_URL, MAIL_FROM and ADMIN_EMAIL. Keep the DB outside both checkouts. Run npm ci --omit=dev in each folder. Start the service and proxy. Forward WebSocket upgrades, preserve Host and overwrite X-Real-IP. Never log request bodies, cookies, fragments, secrets or file contents.

Both Actions workflows exercise both projects locally on the runner. GitHub Pages publishes the two static sites from the main branches. External release hooks are disabled. For rollback, revert the paired changes in both repositories and recheck both builds. Back up SQLite before changing local versions.

## Capacity and troubleshooting

- No external object storage or mandatory paid API. Budget for hosting, SMTP, bandwidth, domain and backups. Monitor provider quotas. The relay uses roughly the file size in each direction plus overhead. A busy dashboard polls every three seconds. Use one instance only. Presence, rate buckets and sockets are process-local.
- Limit 20 documents, 25 MiB each and 100 MiB per order. Text up to 1.5 MB, 1000 pages per file and 32 megapixels per image. Flattening is limited to 80 selected pages and 1200 page copies. Use originals for larger jobs. Three simultaneous transfers per page, 160 sockets per process. These are safety limits, not measured capacity guarantees.
- No token yet? Keep both tabs online, check receiving, disk quota and /link upgrades. A stale online badge can last 30 seconds. Reopen on the original devices. Never clear pending documents to fix connectivity.
- Missing local file? Check the receiving browser profile. If evicted or cleared, contact the customer for a fresh order. For expired login, sign in again. For 409 refresh before retrying. For undelivered verification links check SMTP and use Resend.
- For release checks, limitations and measurements see [VALIDATION.md](VALIDATION.md).

## Container deployment

The public [walkthrough](https://dng0101.github.io/auth/) and [quote demo](https://dng0101.github.io/smart-print/) use only sample data. Only the sample sites are public. The following optional host configuration is for separate testing, outside the GitHub Pages deployment.

1. Deploy this repository's Dockerfile as a single service. It builds the matching auth revision pinned by IDENTITY_COMMIT. Update that pin after testing a new auth version. No third repository is required.
2. Mount a persistent volume at /data, writable by uid 1000. Back up the volume and test restoration. Do not start a live shop on ephemeral storage.
3. Set ORIGIN to the full public HTTPS origin without a trailing slash. Set MAIL_FROM to a verified sender and configure RESEND_API_KEY in the hosting provider's private variables, or SMTP_URL for hosts with SMTP support. Set ADMIN_EMAIL to the lowercase verified owner email. Keep secrets out of Git and build arguments.
4. Route HTTPS and WebSockets to the application port. Preserve Host, overwrite X-Real-IP and prevent direct ingress to the container. GET /healthz should return ok. Verify a real email link, merchant login and a synthetic cross-device order before advertising any shop.
5. Use the hosted /auth/ page and the QR codes generated there. The GitHub Pages preview never forwards credentials or documents.

### GitHub-only demo

GitHub Pages publishes index.html from main in both projects. The sample calculator uses public/pricing.js. Its QR codes encode only the example settings in the link fragment. The receiving browser recalculates the amount and asks before adding a sample to its local queue. Each tab has independent, temporary state. This is an educational simulation without authentication, document uploads, payments or real order delivery.

QR encoding uses qrcode-generator 1.4.4 by Kazuhiko Arase (MIT), vendored as qr.js with an ES module export. No third-party QR service is called.


### Updated test and operator notes

- From the parent of both repositories, run the two npm test commands above. Then set CHROME to a local Chrome executable and run node smart-print/tests/browser.mjs. It creates two isolated contexts, synthetic documents, an in-memory SQLite database and an in-memory mail sink.
- For the Pages tests, serve the parent on loopback port 8008 with python3 -m http.server 8008 --bind 127.0.0.1 and run node smart-print/tests/demo.mjs with CHROME set. These tests exercise practice shop creation, QR links and cross-context quote import.
- In the full dashboard, choose which services and paper sizes to offer, a file size cap and at least one payment method. A4, plain paper and monochrome are the base options. Prices are in paise. Use odd, even or numeric ranges for page selection. Set retention in the same panel. Use Today and This month in the business summary to filter both report and queue in Indian time.
- Enable sound after opening the receiving tab. Confirm physical printing and bank receipts manually. There is no automated bank settlement, UPI payee verification or live UPI payment QR. The QR in the account profile opens the shop. It never asks for payment.
- Verify physical printing, independent networks, accessibility, translations, production mail delivery, long retention windows and shared-device behavior separately. A passing CI run does not establish these outcomes.

### Live entry links and session continuity

Once a verified HTTPS host is available, set the public, non-secret `origin` in the auth repository's `deployment.json`. Both GitHub Pages previews then offer a link to the same live application, preserving the selected shop or account route. Until configured, the Pages URLs are sample-only; no real credentials or documents should be entered there. Merchant queue heartbeats renew eligible remembered sessions without changing the device ID or invalidating an in-progress WebSocket. Availability is tracked per receiving device, and interrupted transfers validate saved chunk checkpoints before resuming.

### Safe cleanup, price changes and receiving preferences

The receiving pause setting survives refreshes on the current browser. If a saved customer draft has an outdated price, the user must explicitly accept the new quote before retrying; unsupported changed options require a new draft. Clear All Local Data keeps a valid session but refuses to delete the only local files of active orders; complete or cancel those orders first. Completed-file cleanup is available independently. A newly authenticated session for the same merchant can explicitly take over a locally available order after the browser verifies all file hashes and the operator confirms that another counter is not printing it. The server updates the receiver atomically with the status; this remains an operator-controlled action, not proof of physical printing. The offline shell includes local PDF modules, but receiving and tracking still require a connection.

### Single-command HTTPS deployment on an existing host

A Docker Compose setup is included for a host you control. Set DNS for your domain to the host, ensure ports 80 and 443 are reachable, copy .env.example to .env and set PRINT_DOMAIN (host name only), MAIL_FROM, and either SMTP_URL or RESEND_API_KEY. Keep .env private (mode 0600). Run `docker compose up -d --build`. The app is internal to the Compose network and the Caddy proxy terminates HTTPS, forwards WebSocket upgrades, and overwrites X-Real-IP. Named volumes retain the database and TLS state. Verify `https://YOUR_DOMAIN/healthz`, mail, and a synthetic cross-device order before setting auth/deployment.json. Do not run `docker compose down -v` unless intentionally deleting data. Back up the database with a consistent SQLite backup, not a live-file copy. This setup does not create a domain, mail account or compute host and is not a deployed endpoint.

### Browser-only WebRTC lab on GitHub Pages

The customer and merchant sample URLs now offer a real WebRTC data-channel test. Use two browsers/devices: create a customer offer, copy it to the merchant, accept it, copy the answer back, connect and send the built-in synthetic text document. The receiver verifies SHA-256, writes the sample to IndexedDB, allocates a local daily token transactionally and acknowledges it to the sender. The merchant can print directly from the browser and clear received samples. Optional public STUN assists connection discovery; no TURN or automatic signaling is provisioned for this lab. Codes reveal network connection metadata, so exchange them privately. This is not real authentication, commercial printing, reliable internet-wide delivery or a shared account registry. Do not enter real passwords or documents. The complete service still needs a trusted HTTPS backend. The CI browser lab uses separate contexts on one runner, not independent physical networks.

### Optional automatic invitation signaling for the Pages lab

The manual WebRTC lab also supports exchanging offer/answer messages automatically through a trusted, explicitly enabled signaling host. Set `PRACTICE_SIGNAL=1` on the existing HTTPS backend and set `practiceSignalOrigin` in auth/deployment.json to that origin. Create a private invitation on the merchant sample page and paste the invitation on the customer sample page. The short-lived invitation is random, shop-scoped, single-use and kept only in memory. The server only forwards limited SDP messages; the fixed practice document travels directly through WebRTC. No actual credentials or documents are accepted by the lab. Manual pairing is still available; TURN is not provisioned, so restricted networks can still fail. The opt-in endpoint is disabled by default. Do not publish an invitation publicly.

### PeerJS Cloud discovery (adapted from Wi-Fi File Transfer Web)

The static sample portal now offers a private automatic pairing option using the same pinned PeerJS 1.5.5 version as [wifi-file-transfer-web](https://github.com/DNG0101/wifi-file-transfer-web). PeerJS is vendored locally with its MIT license. Explicitly open Automatic pairing, create an online invitation on the merchant side, copy its customer link, then choose Find invited merchant on the customer page. Merchant approval and a mutual HMAC challenge bind the channel to the high-entropy invitation and shop. Invitations are single use and expire after ten minutes for new connections. Google and Cloudflare STUN assist NAT traversal; retired PeerJS TURN defaults are excluded. Manual native WebRTC codes and the optional self-hosted signaling path remain available. This is not unrestricted LAN scanning, authenticated merchant discovery or production identity verification. The reference project also depends on external signaling; both peers must be online, and some networks need a configured TURN relay. Only synthetic documents are accepted in this Pages lab. No account credentials, real documents, or persistent cloud files are used. A live cloud test can be run separately because the public PeerJS service is an external dependency.

A private invitation QR is shown only when the merchant's PeerJS invitation is ready. It disappears after connection, reset or expiration. The connection compatibility check reports observed ICE candidate types, not a guaranteed usable path. It contacts the configured public STUN providers only after the operator requests the check.

The separate PeerJS live connectivity workflow checks the real external service with synthetic documents on relevant main-branch updates. Its result is independent of deterministic platform checks. The invitation QR and copy action are available only for an active invitation; consumed customer invitation fragments are removed from the browser URL. The test also checks that a received sample survives a reload and can be cleared.

### Workflow reliability and historical cancellations

Use the latest main-branch commit when evaluating readiness. GitHub's built-in branch-based Pages publishing may cancel older runs when rapid successive pushes supersede them; this is expected and prevents outdated publication. Avoid rerunning superseded deployments just to change historical status. Batch related fixes in one commit where practical. Pages contains static assets, so .nojekyll disables unnecessary Jekyll processing. Platform and live connectivity checks explicitly wait for the loopback preview server, retain real failures, and clean up on exit. The Docker smoke test allows bounded startup retries and emits container logs on failures, while always removing its disposable container and volume. No failure is treated as success. External PeerJS availability remains separately visible in the live connectivity workflow. The current tests use synthetic documents and a local service; production hosting and physical-device checks remain separate prerequisites.

### Direct merchant login and registered-account view
The live merchant URL now stays at /smart-print/?merchant=YOUR-SLUG during login, invalid-credential rejection, and successful dashboard access. Credentials are sent to the private Auth API at the same trusted origin, never to a public account list. The protected existing-account view is available at /auth/?account=existing. A valid session survives ordinary local document cleanup. These changes do not enable real credentials or customer documents on the GitHub Pages demonstration.

### Selected-document trial on GitHub Pages
The private PeerJS pairing lab now additionally accepts one user-created non-sensitive test PDF, TXT, PNG, JPEG or WebP file up to 1 MiB. It derives the actual page count and quote from the file, requires customer and receiver confirmation, sends 16 KiB frames one at a time after acknowledgement, verifies SHA-256 and page count at the receiver, commits the blob and token transactionally and returns the receipt. The receiver can preview and print the verified file directly, review settings and clear it. No account login or commercial order is authorized in this mode. Larger and real orders use the separate full app. The live PeerJS workflow now tests actual selected synthetic file bytes, pricing, persistence and cleanup. This public educational trial is not for private or customer documents.

### Permanent shop link pilot
The browser-local account created in Auth generates a self-certifying shop slug. The merchant signs in on the original browser, optionally remembers its key, and starts a shop-specific PeerJS listener. The customer opens the permanent shop URL, selects a non-sensitive test file, confirms the price and submits without manually exchanging a new invitation. The client checks a signed random challenge against the public-key fingerprint in the URL before sending. Each selected file still requires merchant approval. One receiving connection at a time; no unrestricted LAN scanning, global directory, remote account login or automatic offline delivery. Signaling is trusted and the public pilot is not suitable for real customer documents. Storage cleanup preserves the remembered local identity; clearing browser site data removes the identity. The integration test uses generated TXT data and isolated browser contexts.

Live connectivity runs three independent scenarios (sample, selected-document, and permanent-shop) with fail-fast disabled. Each uses a fresh runner and browser profile. If one fails, the other scenarios still report their actual outcomes. Superseded connection close events cannot terminate a new discovery retry.

### Direct browser printing
The hosted merchant dashboard and Pages educational receiver use the same print-only layout renderer. The print button applies selected pages, copies, colour or grayscale, N-up layout, paper size, orientation and inter-copy duplex blank sides. It opens the native browser print dialog without saving a document to Downloads or opening a popup. Printer selection, physical duplex edge, tray, scaling and headers/footers must be confirmed in the printer dialog; browsers cannot guarantee printer settings or physical success. Direct print is bounded to 80 selected pages and 1200 page copies per batch. The temporary print DOM and object URLs are removed after the dialog closes or on navigation. CI tests verify the rendered print pages and receipt bytes without a physical printer. PDF printing is available in both the full hosted application and the bounded educational Pages pilot.

### PDF and order completion on Pages
The permanent customer portal uses the actual file quote rather than the sample calculator. It supports test PDF, TXT and images under the existing 1 MiB limit, page selection, copies, paper size/type, orientation, duplex, colour/mixed mode, N-up and finishing. PDF.js 5.4.149 is vendored with its Apache 2.0 license for static Pages; the hosted server uses its locked npm dependency. Rendering disables evaluation and scripting, and the Pages CSP restricts scripts and workers. The merchant can track local Delivered, Printing, Ready, Collected and Cancelled states. Physical print completion remains manual; status changes are local, not synchronized after the customer disconnects. The deterministic Pages test verifies PDF count, price, exact selected source pages and copy count; the permanent-shop live test exercises the complete synthetic PDF flow. This remains a non-commercial pilot with browser-local identity and no shared account service.

The original requirements are tracked in [DELIVERY-ACCEPTANCE.md](DELIVERY-ACCEPTANCE.md). The permanent shop pilot supports a single bounded order of up to five generated test documents, each with independent settings and one combined token. The receiver verifies each individual file before committing the combined order. Existing single-file and sample routes remain compatible. This is not a production readiness declaration.

### Automatic customer-to-merchant pairing
A registered pilot customer's permanent URL identifies exactly one cryptographically bound merchant. On opening the URL the customer browser performs a lightweight signed presence check, shows verified online/busy or unavailable status, and automatically retries bounded discovery while open. Browsing customers do not reserve a transfer slot. When submitting, the browser re-verifies the same merchant and automatically establishes a data channel; no code, QR exchange or merchant selection is needed. QR remains a convenient way to open the permanent customer URL. No alternate merchant is ever selected if the target is offline or fails key verification. The merchant still approves test document receipt, and receives one transfer at a time. An inactive transfer closes after two minutes. Live CI covers two independent shops, automatic offline-to-online discovery, cross-shop rejection and delivery isolation. External PeerJS/STUN availability and browser lifetime remain dependencies; real merchant authentication and commercial use are not enabled by this pilot.

### Simplified registered-shop screens
The customer page starts with file selection, then copies, ink, sides and page range, a single order total and one submit action. Less common options are under More print settings. Discovery runs automatically and displays a simple shop availability status. Merchant view shows orders, direct printing, a shareable customer QR and an optional Shop settings panel for receiving controls, local data clearing and logout. Legacy demo routes remain separate; the public pilot warning is retained. Existing multi-document and cryptographic checks are unchanged.

### Immediate connection on customer URL load
Registered customer URLs now automatically establish and retain a verified WebRTC data channel before file selection. Heartbeats maintain the connection and bounded retries recover it when available. Submission reuses that channel rather than opening a fresh one. Each merchant supports up to 12 connected clients and three concurrent bounded test transfers, with independent transfer state; idle browsers do not reserve transfer slots. The customer uses one submit action. Legacy sample links are retained only for regression checks. The five primary routes remain the Auth root, create, existing, and Smart Print customer/merchant URLs. Registration still uses the local educational identity; a PAT-backed shared registry requires a trusted backend and cannot be implemented by embedding secrets in Pages.

### Cross-browser identity portability
A registered merchant can restore the same encrypted identity on another browser from the original private backup and test credentials. Customer URLs and public shop identity are unchanged. The shared Auth directory contains only signed public shop metadata, published by an authorized local PAT operation. The old receiver must be paused or closed before the replacement takes over. Order files and daily counters remain on the receiving browser; this is not a centrally synchronized account or order database. The integration test checks public listing in a clean browser, rejects a tampered record and wrong backup password, and restores the same merchant URL in another browser. The directory response in CI is simulated, not a real PAT publication.

The hosted application now tests merchant login from an independent browser using the same account and URL, remembered login after reload and per-device revocation. Shop online status ignores revoked or expired sessions. Docker uses the hardened Auth commit. The public Pages trial is not a substitute for the shared private database.
