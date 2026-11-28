# Known Limitations

This document honestly documents what is fully implemented, what is simulated/proposed, and what cannot be done without a live Shopify dev store.

## Implementation Status

| Feature | Status | Notes |
|---------|--------|-------|
| Staff member name in actor | NOT IMPLEMENTED | Shopify Events API `attributeToUser` returns a Boolean only — the staff member's name or ID is never exposed. We store `"Staff (name unavailable)"` and `attribution_confidence: "low"`. |
| Theme asset file diffs | NOT IMPLEMENTED | `themes/update` webhooks fire only on metadata changes (name, role). Individual asset/file edits within a theme do not trigger webhooks — there is no Shopify topic for file-level changes. |
| Settings changes (settings/update) | PROPOSED | No `settings/update` webhook topic exists in Shopify's Admin API. Such events would require polling the Store Information endpoint or a custom storefront-side observer. |
| Staff & access events | PROPOSED | There is no Shopify webhook topic for staff additions, removals, or permission changes. Would require the Partners API or manual polling of the `staffMembers` query. |
| App install/uninstall events | PROPOSED | `app/uninstalled` is registered and handled for disconnect cleanup. Full install tracking (app/installed) is not a supported webhook topic. |
| Navigation changes | PROPOSED | No Shopify webhook topic covers menu or navigation changes. Would need periodic polling of `Menu` GQL nodes. |
| Collaborator attribution | NOT IMPLEMENTED | Same root limitation as staff member name — the Events API does not expose who within a Shopify account performed the action. |
| Bulk Operations for large imports | FUTURE WORK | Documented in `part2-api/README.md`. For > 250 products, `bulkOperationRunMutation` with JSONL uploads is the correct path. Current POST /api/products creates one product per request. |
| Real CI/CD integration | SIMULATED | A GitHub Actions YAML workflow is provided at `.github/workflows/ci.yml`. The `/api/deploy` endpoint in Part 3 is real and accepts the GitHub webhook payload. Actual deployment pipeline triggers require a live GitHub Actions runner connected to a real repository. |
| Shopify CLI theme check | REQUIRES STORE | `shopify theme check` and `shopify theme dev` require an authenticated Shopify CLI session with a live dev store. Cannot be run or verified offline. |
| Live screenshots | REQUIRES STORE | The HTML test harness in `part1-theme/assets/` supports local visual testing. Production screenshots of the section rendering in a real storefront require `shopify theme dev --store yourstorename.myshopify.com`. |

## Why These Limitations Exist

### Shopify Events API actor attribution
Shopify's `Event` interface deliberately does not expose the staff member's identity for privacy and compliance reasons. The only fields available are:
- `attributeToApp: Boolean!` — was this triggered by an app?
- `attributeToUser: Boolean!` — was this triggered by a human admin user?
- `appTitle: String` — name of the app (if app-triggered)

There is no `staffMember { name }` field or equivalent.

### Webhook topic coverage
Shopify publishes webhooks for a defined set of resource events. Many internal store management actions (navigation, staff, settings) are not exposed as webhook topics and cannot be subscribed to programmatically.

### Inventory decoupling
Shopify separates product catalog data from inventory data by design (supports multi-location, WMS integrations). `inventoryQuantity` cannot be set via `productCreate`/`productUpdate` — it must go through `inventorySetQuantities` with an explicit `locationId`.

### `compareQuantity` → `changeFromQuantity` (breaking change in 2026-04+)
The older `compareQuantity` / `ignoreCompareQuantity` fields were removed. The 2026-10 API requires `changeFromQuantity` (pass `null` to skip concurrency checks) and the `@idempotent` directive is mandatory on `inventorySetQuantities`.
