# Pilot validation · 18 December 2026

Local Node 24.24, in-memory SQLite, synthetic mail, headless Chromium 158 and independent Playwright browser contexts on one Linux host. No deployed system, live email or printer was used. To repeat, install both lockfiles, run npm test in both repositories and run CHROME=/path/to/chrome node tests/browser.mjs from smart-print with port 3100 available. Only use disposable synthetic data.

| Area | Local evidence | Outstanding work |
|---|---|---|
| Identity | Verification, wrong password, wrong slug, suspension, reset, revocation, private directory fields, origin checks and QR rendering passed | SMTP, real restart persistence, renewal races, MFA, passkeys and admin hardening |
| Pricing | Page boundaries, mixed N-up, copies, duplex, oversize rejection, server total, snapshot and stale version checks passed | Booklet, GSM, coupons, photo and custom services, more printer-specific combinations |
| Upload and preview | Chromium-generated PDF plus 90,000-byte TXT submitted, source PDF preview and prepared one-page output parsed | Image formats, corrupted and protected files, crop and rotation, low-memory stress. Convert Office files to PDF |
| Delivery | Pending without token, sender reload, encrypted relay, interruption on third binary send, reconnect and final token passed | Direct WebRTC had no candidate on loopback. Test independent networks, TURN, packet loss, storage exhaustion and larger transfers |
| Queue and tenancy | Wrong tenant, invalid capability, premature acknowledgement, stale revision, six concurrent unique tokens and repeated acknowledgements tested | Shared-device security review, explicit device assignment, device handoff, multi-tab stress and high-volume pagination |
| Printing and billing | Start, explicit Ready, cash entry and collection passed | Physical print accuracy, manual UPI confirmation, refunds, payment QR, invoice features, duplicate physical print prevention |
| Cleanup | Two successive orders with authenticated cleanup and reload passed | Timed retention, browser eviction, closed-tab behavior and cleanup during writes require further tests |
| Presentation and reports | English UI, responsive customer viewport, system theme, selected Telugu and Hindi labels, summary and CSV implemented | Full translations, assistive tech, complete analytics, notification permissions and cross-browser tests |
| Deployment | Local service, syntax checks, npm tests and dependency audits ran. No known vulnerabilities reported by npm audit during the local run | Configure endpoints, quotas and SMTP. Verify hosted Actions, lint and type coverage, real-device acceptance, recovery and independent security review before launch |

One local run computed 10,000 simple quotes in 34 ms. From opening the merchant page to observing the token, the two browser runs took 5.86 s with direct negotiation timing out and 3.86 s with forced relay and an injected interruption. These include UI polling and are not internet transfer benchmarks.

The service worker caches only static shell assets. A connection is required for registration, submission, tracking and receiving. Automatic cleanup and background delivery cannot run reliably while browsers are closed. No remote document backup is configured.

## GitHub Actions results

The paired checks passed on both [auth](https://github.com/DNG0101/auth/actions/runs/50285146764) and [smart-print](https://github.com/DNG0101/smart-print/actions/runs/50285146478). The hosted Chrome runners established a direct WebRTC path that the local loopback environment could not provide.

| Run | Direct to token | Interrupted relay to token | 10,000 quotes |
|---|---:|---:|---:|
| auth | 1.939 s | 3.842 s | 18 ms |
| smart-print | 1.838 s | 3.829 s | 16 ms |

Both runs used separate browser contexts on one machine. Physical devices on independent mobile and shop networks still need acceptance testing. Both dependency audits returned zero known vulnerabilities at run time. Deployment jobs were skipped because these were push checks. No production endpoint was tested.
