# Medicine shopping interface

The medicine storefront follows the measured homepage layout reviewed on [Tata 1mg](https://www.1mg.com/) and its [medicine/category listing](https://www.1mg.com/categories/stomach-care/top-picks-stomach-care-1480), using Osudh24's branding and catalog.

## Homepage layout

At 1440px, the header rows total 157px. A full-width 200px banner starts immediately below it, followed by 56px carousel controls and an 86px centered title strip. The 90%-width welcome-offer strip starts at y523 and is 122px tall. The first rectangular category tiles start at x72/y749 and measure 148×187px. Typography uses Poppins.

The homepage presents category, concern, brand and compact horizontal product shelves. Browse, category or search actions open the catalog view with its filters and product grid. The bottom ordering bar opens the existing prescription/cart flows. About and FAQs expand from the footer area.

Ten illustrative category/concern photos are unmodified images from the user's existing downloaded catalog, totaling 97,125 bytes. Product-card images retain their original product assignments.

## Available features

| Area | Behavior |
| --- | --- |
| Header | Three compact rows with delivery PIN, category menus, brand directory, account/orders, offers, prescription upload and cart. Category menus close on selection, outside click or Escape. |
| Discovery | Flush manually controlled banners, prescription quick action, offer strip, rectangular category/concern rails, and actual catalog brands. |
| Search | Existing typo/composition search with a keyboard-accessible product and spelling-suggestion dropdown. No search history is stored. |
| Catalog | Breadcrumbs, real result count, category/brand filters, removable filter chips and pagination. |
| Browse controls | Full-catalog price bounds, available-to-order filter, price ascending/descending, name and percentage-discount sorting. Filtering and sorting happen before pagination. |
| Product shelves | Actual products with price savings and a session-only recently viewed shelf with a Clear action. Viewed items clear when the account changes. |
| Products | Shared product cards retain pack sizes, MRP-only/unknown-price handling, quantity controls, stock restrictions and the existing image/details dialog. |
| Mobile | Scrollable rails, expandable filters, search suggestions and a cart summary that opens the existing cart. |
| Existing services | Google/mobile authentication, prescription files, order history, checkout, PIN restrictions, help and privacy controls retain their existing backend actions. |

## Data boundaries

- Price, availability and custom sorting apply while browsing. Starting a text search resets those controls; category and brand filters continue to work with Elasticsearch relevance search. The API independently rejects unsupported combinations.
- Concern shortcuts launch catalog keyword searches or existing category filters. They do not classify products clinically or recommend treatment.
- Brand counts come from the existing global directory. They are not category-specific facet counts.
- Customer reviews/ratings, bestseller rankings, delivery ETAs, age/gender/country facets, membership, bank offers, prescription OCR and clinical substitute recommendations require additional data or services. The interface does not invent these values.
- The requested source-reference and catalog demo-order captions remain removed. Source metadata stays in the data layer; current prescription/stock restrictions and checkout behavior remain unchanged.

## Validation

- Production build and 93 targeted tests passed, covering search, input validation, pagination, decimal/null prices, quantity/checkout behavior and the new combobox interactions.
- Actual local SQLite requests verified global sorting, price ranges, availability, discount order, pagination and API rejection of unsupported combinations.
- Actual read-only staging PostgreSQL checks verified the same controls on 29,569 products. Narrow materialized price projections keep measured price/range/availability/discount checks within 1.0–2.6 seconds on first/repeat optimized runs, below the unchanged 10-second statement cap. No schema or data writes occurred.
- Browser checks covered desktop and mobile layouts, category/brand navigation, focus retention, keyboard suggestions, offers, prescription access, gallery/details and recently viewed clearing.
- The mobile cart was checked with a temporary sample item and restored to its initial quantity.
- Temporary responsive viewport overrides were reset. The local development server remains available at `http://localhost:5173/`.
