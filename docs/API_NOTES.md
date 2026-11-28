# API Notes — Shopify Admin API (Verified Facts)

> All facts below were verified against official Shopify documentation on 2026-11-27.
> Where uncertainty exists, it is explicitly noted.

---

## 1. Latest Stable Admin API Version

**Pinned version: `2026-10`**

- Release date: October 1, 2026
- Supported until at least October 1, 2027
- Endpoint: `https://{shop}.myshopify.com/admin/api/2026-10/graphql.json`
- Constant in codebase: `SHOPIFY_API_VERSION = "2026-10"` (set in `.env`)

---

## 2. Authentication — How a Custom/Dev-Dashboard App Obtains an Admin API Token

**Mechanism: OAuth 2.0 Client Credentials Grant**

Legacy pre-generated `shpat_` tokens in the Partner/Dev Dashboard UI are no longer available for new custom apps. Apps built via the Dev Dashboard now authenticate programmatically via client credentials:

### Token Request
```
POST https://{store}.myshopify.com/admin/oauth/access_token
Content-Type: application/x-www-form-urlencoded

client_id=CLIENT_ID&client_secret=CLIENT_SECRET&grant_type=client_credentials
```

### Response
```json
{
  "access_token": "shpat_...",
  "expires_in": 86400,
  "scope": "read_products,write_products,..."
}
```

**Key facts:**
- Token lifespan: **24 hours** (86400 seconds)
- Must re-fetch before expiry or on `401 Unauthorized`
- Both app and store must belong to the **same Shopify organization** (`shop_not_permitted` error otherwise)
- Token passed as `X-Shopify-Access-Token: shpat_...` header on every API request
- **Never hardcode or log the token**

### Implementation in this codebase
See `part2-api/src/auth/tokenManager.js` — caches token with 5-minute pre-expiry buffer, re-fetches automatically.

---

## 3. Webhook HMAC Verification and Headers

### Headers sent by Shopify on every webhook delivery

| Header | Description |
|--------|-------------|
| `X-Shopify-Hmac-Sha256` | Base64-encoded HMAC-SHA256 of raw body, keyed with Client Secret |
| `X-Shopify-Topic` | Event topic, e.g. `products/update`, `themes/publish` |
| `X-Shopify-Shop-Domain` | Store domain, e.g. `my-store.myshopify.com` |
| `X-Shopify-Webhook-Id` | Unique delivery ID (use for deduplication) |
| `X-Shopify-API-Version` | API version used to serialize the payload |
| `X-Shopify-Triggered-At` | ISO 8601 UTC timestamp of when the event was triggered |

> **Note:** `X-Shopify-Event-Id` is NOT a separate header in 2026-10 — deduplication uses `X-Shopify-Webhook-Id`.
> The `X-Shopify-Triggered-At` header IS present and used for out-of-order detection.

### HMAC Verification Algorithm
1. Capture the **raw request body bytes** BEFORE any JSON parsing (use `express.raw()` on the webhook route)
2. Compute `HMAC-SHA256(rawBody, clientSecret)`, encode as Base64
3. Compare with `X-Shopify-Hmac-Sha256` using `crypto.timingSafeEqual()` to prevent timing attacks
4. Return `401` on mismatch, `200` on match

```javascript
const hmac = crypto.createHmac('sha256', process.env.SHOPIFY_CLIENT_SECRET)
  .update(rawBody, 'utf8')
  .digest('base64');
const isValid = crypto.timingSafeEqual(
  Buffer.from(hmac),
  Buffer.from(req.headers['x-shopify-hmac-sha256'] || '')
);
```

---

## 4. GraphQL Mutations — Verified for API Version 2026-10

### 4.1 Product Create
Two-step process:
1. `productCreate` — creates product with basic attributes and ONE default variant
2. `productVariantsBulkCreate` — adds additional variants (if product has options)

```graphql
mutation ProductCreate($input: ProductInput!) {
  productCreate(input: $input) {
    product {
      id
      variants(first: 1) {
        edges { node { id inventoryItem { id } } }
      }
    }
    userErrors { field message }
  }
}
```

### 4.2 Product Update
```graphql
mutation ProductUpdate($input: ProductInput!) {
  productUpdate(input: $input) {
    product { id title status }
    userErrors { field message }
  }
}
```

### 4.3 Variant Bulk Update
```graphql
mutation ProductVariantsBulkUpdate($productId: ID!, $variants: [ProductVariantsBulkInput!]!) {
  productVariantsBulkUpdate(productId: $productId, variants: $variants) {
    productVariants { id price compareAtPrice }
    userErrors { field message }
  }
}
```

### 4.4 Inventory Set Quantities (2026-10 — BREAKING CHANGES)

**Critical 2026-10 requirements:**
- `@idempotent(key: "...")` directive is **MANDATORY** — unique UUID per call
- `changeFromQuantity` is **MANDATORY** in every quantity entry:
  - Pass the expected current quantity for optimistic concurrency control
  - Pass `null` explicitly to skip the check (bypass concurrency)
  - Omitting the field causes an error
- Old `compareQuantity`/`ignoreCompareQuantity` fields are **removed**

```graphql
mutation SetInventory($input: InventorySetQuantitiesInput!) {
  inventorySetQuantities(input: $input) @idempotent(key: "UUID_HERE") {
    inventoryAdjustmentGroup {
      id
      reason
      changes { name delta quantityAfterChange }
    }
    userErrors { code field message }
  }
}
```

**Variables:**
```json
{
  "input": {
    "name": "available",
    "reason": "correction",
    "referenceDocumentUri": "gid://my-app/StockSet/001",
    "quantities": [{
      "inventoryItemId": "gid://shopify/InventoryItem/...",
      "locationId": "gid://shopify/Location/...",
      "quantity": 50,
      "changeFromQuantity": null
    }]
  }
}
```

**Why inventory is NOT set on the variant/product:**
> Per Shopify's data model, inventory is managed at the `InventoryItem` × `Location` level, not at the variant or product level. Variants hold a reference to an `inventoryItem.id`, but setting stock MUST go through `inventorySetQuantities` or `inventoryAdjustQuantities` with an explicit `locationId`. Setting `inventoryQuantity` directly on a variant in a mutation is not supported and silently ignored or errors.

### 4.5 Inventory Adjust Quantities
```graphql
mutation AdjustInventory($input: InventoryAdjustQuantitiesInput!) {
  inventoryAdjustQuantities(input: $input) @idempotent(key: "UUID_HERE") {
    inventoryAdjustmentGroup {
      id
      reason
    }
    userErrors { code field message }
  }
}
```

---

## 5. `events` Query / `Event` Object — Status in 2026-10

**Status: Available and not deprecated as of 2026-10.**

### Available fields on `Event` interface
- `id` — GID
- `createdAt` — ISO 8601 timestamp
- `message` — Human-readable event message
- `attributeToApp` (`Boolean!`) — `true` if triggered by an app
- `appTitle` (`String`) — Name of the app (null if not app-triggered)
- `attributeToUser` (`Boolean!`) — `true` if triggered by an admin user

### Implementations
- `BasicEvent` — adds `action`, `subjectType`, `subject`
- `CommentEvent` — blog/article comments

### Required scope: `read_orders` or broad store scopes

### Limitations (documented, not guessed)
- `attributeToUser` is a boolean — **it does NOT return the staff member's name or ID**
- `appTitle` returns the app name but NOT the app user or specific staff who initiated through the app
- There is NO way via the Events API to identify WHICH staff member performed an action — only whether it was a user vs an app
- Events are created slightly after the action occurs — a brief delay (typically <2 seconds) means the matching event may not exist immediately when a webhook arrives; the enrichment step must retry with backoff

### Actor Attribution Decision (Part 3)
Given the above limitations:
- If `attributeToApp = true` → `actor_type = "app"`, `actor_display = appTitle` (if available), `attribution_confidence = "medium"`
- If `attributeToUser = true` → `actor_type = "staff_user"`, `actor_display = "Staff (name unavailable)"`, `attribution_confidence = "low"` — the API does NOT expose who
- If neither → `actor_type = "unknown"`, `actor_display = "Unknown / not supplied by event source"`, `attribution_confidence = "none"`
- Deployment pipeline events → `actor_type = "deployment_system"`, actor from commit author field

---

## 6. Webhook Topics Used in This Project

### Products
- `products/create`, `products/update`, `products/delete`
- Required scope: `read_products`

### Collections
- `collections/create`, `collections/update`, `collections/delete`
- Required scope: `read_products` (collections fall under same scope)

### Discounts
- `discounts/create`, `discounts/update`, `discounts/delete`
- Additional: `discounts/redeemcode_added`, `discounts/redeemcode_removed`
- Required scope: `read_discounts`

### Themes
- `themes/create`, `themes/update`, `themes/delete`, `themes/publish`
- Required scope: `read_themes`
- **Verified:** `themes/create`, `themes/update`, `themes/delete`, `themes/publish` are all valid topics
- **Limitation:** These fire on metadata changes only. Individual asset/file changes within a theme do NOT trigger webhooks.

---

## 7. Scopes Required

```
read_products, write_products,
read_inventory, write_inventory,
read_locations,
read_discounts, write_discounts,
read_themes,
read_orders (for events query)
```

---

## 8. Metafield Definition Mutations

```graphql
mutation MetafieldDefinitionCreate($definition: MetafieldDefinitionInput!) {
  metafieldDefinitionCreate(definition: $definition) {
    createdDefinition { id name key namespace type { name } }
    userErrors { field message code }
  }
}
```

---

## 9. Things That Differ From the Brief's Assumptions

| Brief Claim | Actual (Verified) |
|-------------|-------------------|
| "client-credentials grant" | ✅ Confirmed — this IS the correct mechanism for custom apps |
| `X-Shopify-Event-Id` header | ⚠️ Not found as separate header in docs — deduplication uses `X-Shopify-Webhook-Id` |
| Inventory editable via variant field | ❌ Confirmed: NOT possible. Must use `inventorySetQuantities` with `locationId` |
| actor info in Events query | ⚠️ Partial: Boolean flags only, no staff name/ID |
| `compareQuantity` for inventory | ❌ Removed in 2026-04+: replaced by `changeFromQuantity` (null to skip) |
| `@idempotent` directive optional | ❌ Mandatory in 2026-10 for inventory mutations |
