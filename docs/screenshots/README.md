# Screenshots & Visual Verification

This directory is the designated location for visual verification screenshots of all three parts of the assignment.

> **Status:** Live store screenshots cannot be captured until a Shopify Partner Development Store is created and connected (see Human-Only Steps in [README.md](../../README.md)).

## Required Screenshots Checklist

| # | Screenshot | Status | How to Capture |
|---|-----------|--------|----------------|
| 1 | **Part 1 — All 4 content types (Desktop / Tablet / Mobile)** | 🔲 REQUIRES STORE | Run `shopify theme dev --store yourstorename.myshopify.com` from `part1-theme/`, configure the `Multi-Purpose Listing` section for Products, Collections, Articles, and Pages, and capture at `1440px`, `768px`, and `375px` viewports. |
| 2 | **Part 1 — Two instances on one page** | 🔲 REQUIRES STORE | Add two `Multi-Purpose Listing` sections to the homepage template (e.g., Products + Collections) and verify independent horizontal scrolling, arrow states, and styling. |
| 3 | **Part 2 — API endpoints via Postman / curl** | 🔲 REQUIRES STORE + CREDENTIALS | Start `part2-api`, run `GET /api/products`, `POST /api/products`, and `PUT /api/products/:id` against your dev store, and capture request/response payloads. |
| 4 | **Part 3 — Live webhook → dashboard with IST time & diff** | 🔲 REQUIRES STORE + TUNNEL | Start `part3-master-logs` + `cloudflared` tunnel, edit a product price in Shopify Admin, and capture the dashboard row showing the event timestamped in `IST (UTC+5:30)` and the before/after field diff. |

## Recommended Naming Convention

Once captured, save screenshots here using the following filenames:

- `part1-products-desktop.png`, `part1-products-tablet.png`, `part1-products-mobile.png`
- `part1-collections.png`, `part1-articles.png`, `part1-pages.png`
- `part1-two-instances.png`
- `part2-get-products.png`, `part2-post-product.png`, `part2-put-product.png`
- `part3-dashboard-ist-diff.png`
