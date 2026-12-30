# Shared mobile/backend validation

- Web TypeScript and production Vite build passed under the required Node 22 runtime.
- Mobile TypeScript passed. Sixteen mobile adapter, billing, cookie/bearer transport, cancellation and stale-session tests passed.
- The targeted backend/auth regression run passed 88 tests; three optional hosted PostgreSQL checks were initially skipped.
- Added cross-client tests verify native/browser cart and profile sharing, native order creation, browser cancellation, and native MSG91 login into the already Google-linked account.
- An additional live Neon staging test passed the additive migration and full native/browser session/cart/profile/order flow using an isolated temporary schema. Its fixture occupied 753,664 bytes and was removed; existing staging catalog/accounts were untouched.
- The full legacy web suite reported 345 passes, eight optional skips and two bulk-import tests blocked by the Mac's existing 12 GiB free-space reserve. Their importer code and reserve were unchanged; the guard was not lowered.
- Local browser QA displayed the same existing account profile and order in both apps, and a mobile cart addition appeared in the web cart. The single test item was removed afterward, restoring the original cart.
- The native iOS bundle compiled successfully. On-device runtime verification remains pending until a phone/simulator connects; the smoke tool reported that phase as inconclusive, not passed.
- The mobile repository has no ESLint configuration. The required lint command attempted automatic setup; its incomplete dependency additions were reverted. TypeScript, bundle and focused integration checks provide the completed validation above.

No live SMS codes, provider credentials, private account data or production database copies were used in automated tests. Checkout remains the website's existing demo checkout.
