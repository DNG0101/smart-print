# Original idea — delivery acceptance

Status of the **public GitHub.io pilot**, not the hosted server. No release is declared complete merely because CI is green.

| Requirement | Pages status | Acceptance test / blocker |
|---|---|---|
| Advertisement and account creation routes | Local educational pilot, signed public directory and portable identity | Auth create and existing routes; owner publication needed |
| Central merchant registry, verified email, password reset, revocation, cross-device login | BLOCKED | Requires trusted deployed identity backend; never publish credentials or PAT |
| Unique customer and merchant links and QR | Implemented | Permanent shop test |
| Automatic shop-specific pairing | Implemented; new live test pending | URL-bound signature, immediate persistent verified data channel, reuse on submit, automatic retry, two-shop isolation; no manual invitations |
| Customer without login | Implemented | Separate browser context |
| Multiple documents, independent settings, one total and token | Implemented; previous CI passed | PDF + TXT permanent shop test |
| Merchant-specific prices | BLOCKED | Public pilot uses fixed rates; hosted app uses stored merchant settings |
| Complete verified delivery before daily token | Implemented locally | Receiver checks every file and commits one transaction |
| Offline queue and resume | Partial | Merchant must be online; hosted backend implements resumable delivery |
| Preview and direct print, no document download | Implemented | Print DOM test; physical printer validation outstanding |
| Payment and customer status synchronization | BLOCKED | Hosted application required |
| Clear documents without logout | Implemented locally | Reload after cleanup |
| Commercial release on GitHub.io | BLOCKED | GitHub Pages usage restrictions; commercial service needs suitable hosting |

Do not use actual customer files or credentials in the pilot. Both repositories remain the source of truth; no additional repository required. The existing hosted implementation is the production code path, not the browser-local pilot. Production requires persistent private storage, a trusted HTTPS host, mail service configuration, and independent-device/printer acceptance tests.
