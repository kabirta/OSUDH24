# Osudh24 interface refresh

Applied [unslop-ui](https://github.com/felipebasurto/unslop-ui/blob/main/skills/unslop-ui/SKILL.md) to the existing web app, using the supplied Osudh24 palette. The storefront needed a heavy cleanup; the customer forms needed a light cleanup.

## Design changes

| Rules | Result |
| --- | --- |
| U1, U3, U8, U27 | Removed repeated eyebrows, slogans and captions. Headings describe the screen or action. |
| U9, U10, U11 | Removed fixed status dots, redundant badges and decorative icon boxes. Real savings, loading and stock states remain. |
| U18, U19, U20, U25 | Standardized spacing, softer type weights, aligned controls and restrained corners. Sections render without scroll reveals. |
| U28, U29, U31 | Reduced nested boxes and competing colors. Royal blue leads navigation and primary actions; saffron marks cart counts and Add actions. |
| U33, U34 | Corrected sticky-header scroll offsets and added static product-shaped loading placeholders. |
| U35, U37 | Product names and card areas open details. Brand browsing uses a native disclosure with the existing search and pagination controls. |

## Selected copy changes

| Previous | Updated |
| --- | --- |
| Everyday healthcare, designed with care. | Find medicines by name or composition. |
| Explore Medicines | Browse medicines |
| Explore Wellness | Browse products |
| Sample products & demo orders | Prices and product details |
| Shop by Health Category | Shop by category |
| Popular Medicines & Wellness | Medicines & wellness |
| Have a Prescription? Upload & Relax. | Keep your prescriptions in one place. |
| Explore Sample Doctor Profiles | Demo doctor appointments |
| Not just an order. A little peace of mind. | About Osudh24 |
| The Osudh24 mobile app is on its way. | Osudh24 app updates |
| Good questions. Simple answers. | Common questions |
| Welcome to Osudh24 | Sign in to Osudh24 |
| Where should care reach you? | Check your delivery PIN |
| Brand directory | Browse brands |
| Your care bag | Your cart |
| Add to Care Bag | Add to cart |
| Click to choose your prescription | Choose prescription file |

## Behavior verified

- The Brands navigation opens the directory before scrolling. Selecting a brand opens it and retains its clear/search/load controls.
- Search inputs keep visible labels while typing. Existing search, category filters, spelling guidance and pagination remain.
- Product images, names and card areas open details. Brand and quantity controls remain separate targets.
- Imported medicine galleries change images; products awaiting stock review remain disabled.
- Cart, delivery, profile and prescription handlers, file constraints, links and authentication callbacks are retained.
- The existing logo, demo-order disclosures, prescription constraints, privacy text and source references remain.
- The supplied soft blue/peach hero wash and blue login treatment are intentional brand choices. Small green labels use a darker green for readability.

## Validation

- 70 frontend tests passed.
- TypeScript and the production build passed.
- Rendered at 1440 × 800 and 375 × 812 with no horizontal page overflow.
- Checked loaded, loading and empty search states, brand filtering, product galleries, delivery controls, cart and profile layouts.
- Temporary browser viewport changes were reset.

## Follow-up items

- Confirm the existing “Real people. Real support.” statement with the business owner. It was retained rather than inventing support availability.
- Filters still reset after a refresh. Persisting navigation state would be a separate behavior change; medical search text should not be added to URLs by this styling pass.
- The existing Google text mark was retained. A supplied official provider asset can replace it without drawing a logo from memory.
