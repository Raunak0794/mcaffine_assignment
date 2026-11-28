# Multi-Listing Section — Architecture & Implementation Notes

## 1. How Template JSON References Sections

In Shopify Online Store 2.0 themes (like Dawn), templates under `templates/*.json` define a `sections` object and an `order` array:

- Each key in `sections` is a unique **section instance ID** (e.g., `"multi_listing_products"`).
- Its `"type"` property maps directly to the filename (without `.liquid`) inside `sections/` — here `"multi-listing"` resolves to `sections/multi-listing.liquid`.
- `"settings"` holds the configured values for the section's schema settings, and `"blocks"` / `"block_order"` store block instances (such as `page_item` blocks when `content_type` is `"pages"`).
- The top-level `"order"` array controls the exact vertical rendering order of those section IDs on the page.

Because multiple keys in `sections` can share `"type": "multi-listing"`, the same section can be placed multiple times on a single template (for example, `index.json` renders both a Products instance and a Collections instance).

---

## 2. How to Make the Section Available on Templates

Availability in the Theme Editor is controlled in the section's `{% schema %}` block:

- **`presets`**: Adding at least one entry in `"presets"` makes the section appear in the Theme Editor's **"Add section"** picker. `multi-listing.liquid` defines four presets (`Multi Listing — Products`, `Collections`, `Articles`, `Pages`) so merchants can add a pre-configured instance with one click.
- **`enabled_on` / `disabled_on`**:
  - `"enabled_on": { "templates": ["index", "collection", "product", "page", "blog"] }` restricts the section to those five template types.
  - `"disabled_on": { "groups": ["header", "footer"] }` prevents merchants from accidentally adding it into header or footer section groups.

---

## 3. How Unavailable / Unpublished Content Is Handled

Each content type applies defensive checks in Liquid before rendering a card:

- **Products**: Checks `product.available or product.published_at`; unpublished/draft products are skipped via `{% continue %}`. If `product_list` is blank, it falls back to `collections.all.products`.
- **Collections**: Skips the catch-all `all` collection when multiple collections are present, and falls back to `collections` when `collection_list` is blank.
- **Articles**: Verifies `blog_obj != blank` and skips any article where `article.published_at` is nil.
- **Pages**: Looks up `pages[block.settings.page]` and skips any block where `page_obj == blank` or `page_obj.published_at == nil`.
- **Missing images**: Every card snippet (`ml-card-product`, `ml-card-collection`, `ml-card-article`, `ml-card-page`) checks whether its image object is `blank` and falls back to `{% render 'ml-placeholder-svg', ratio: ... %}`.
- **Empty state**: When `items_count == 0`, nothing is rendered on the live storefront so shoppers never see an empty box. Only when `request.design_mode` is `true` (inside the Theme Editor) does `.ml-empty-state` appear to guide the merchant.

---

## 4. Image Optimization & Responsive Delivery

- **`image_url` + `srcset` + `sizes`**: All images use Shopify's CDN `image_url` filter at `400w`, `600w`, `900w`, and `1200w`, paired with a `sizes` attribute that accounts for mobile full-width vs. desktop `--ml-cols-desktop` column count. This ensures browsers download the smallest appropriate image for the device DPR and viewport.
- **Native lazy loading**: Every `<img>` sets `loading="lazy"` to defer off-screen image fetches until the user scrolls near the section.
- **Explicit `width` and `height`**: Outputting `width="{{ image.width }}"` and `height="{{ image.height }}"` alongside CSS `aspect-ratio: 4/3` prevents Cumulative Layout Shift (CLS) while images load.

---

## 5. Performance & Maintainability

- **Scoped CSS & JS**: Styles live in `assets/section-multi-listing.css` (loaded via `stylesheet_tag`) and behavior lives in `assets/section-multi-listing.js` (loaded with `defer`).
- **Multi-instance isolation**: The `<multi-listing-section>` custom element scopes all DOM queries (`this.querySelector(...)`) to its own subtree keyed by `data-section-id`, with zero global selectors. Multiple instances on the same page operate independently.
- **Theme Editor lifecycle**: Listeners for `shopify:section:load` and `shopify:section:unload` re-initialize or tear down `ResizeObserver` and scroll listeners cleanly so live edits in the Theme Editor never leak memory.
- **Scroll performance & accessibility**:
  - Horizontal scrolling uses native CSS `scroll-snap-type: x mandatory` and `scrollBy({ behavior: 'smooth' })` instead of heavy JS animation loops.
  - The scroll listener is registered `{ passive: true }`, and `ResizeObserver` updates `aria-disabled` on prev/next buttons without polling.
  - Semantic HTML (`<ul>`, `<li>`, `<article>`), `aria-label`, `aria-disabled`, keyboard `ArrowLeft`/`ArrowRight` navigation, `:focus-visible` rings, and `@media (prefers-reduced-motion: reduce)` ensure full accessibility.
