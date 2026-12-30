# Mobile companion API

The Expo app shares this API, its catalog, account identities, carts, profiles and orders. Native requests send an opaque session via `Authorization: Bearer …` with cookies omitted. Website/browser-preview requests retain HttpOnly cookies. Credentials cannot be interchanged or combined.

| Endpoint | Transport | Result |
| --- | --- | --- |
| `POST /api/mobile/session` | No credential; empty body | New guest `{token,state}` |
| `POST /api/mobile/auth/start` | Guest bearer; optional `provider` hint | Five-minute `{requestId,approvalUrl,expiresAt,displayCode}` |
| `GET /api/mobile/auth/requests/:id` | Browser; session-free metadata | Status, code, provider hint and expiry only |
| `POST /api/mobile/auth/approve` | Authenticated cookie + matching `X-Account-Id` | Explicit approval of `{requestId}` |
| `POST /api/mobile/auth/claim` | Original guest bearer + `{requestId}` | Pending202, or rotated `{token,state}` after one-time approval |

Google and MSG91 verification remain in the existing web sign-in flow. The client cannot supply a user ID/email as identity proof. Claiming reuses guest-cart merging and invalidates the guest bearer; logout and direct provider sign-in also rotate native tokens. The existing API handles catalog, cart, profile, prescription and order operations for both transports.

The additive SQLite/PostgreSQL migration retains existing browser sessions as cookie sessions. Rate limits, expiry, device binding and browser-approval revocation are tested without external provider calls.

Production requires `MOBILE_WEB_ORIGIN=https://www.osudh24.in`. Native apps need no browser CORS origin. Explicit `MOBILE_CORS_ORIGINS` values enable credentialed browser previews; wildcards and insecure production origins are rejected. Local phone testing can opt into exact private `DEV_API_HOSTS` and `DEV_API_BIND=0.0.0.0`; production rejects these settings.

Local development uses SQLite; deployed Vercel functions continue using the existing Neon database. No catalog, provider or account migration is required.
