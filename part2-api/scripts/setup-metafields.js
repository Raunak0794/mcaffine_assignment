'use strict';

const fs = require('fs');
const path = require('path');
require('dotenv').config({ path: path.resolve(__dirname, '../.env') });

const { getAccessToken } = require('../src/auth/tokenManager');
const { shopifyGraphQL } = require('../src/shopify/graphqlClient');

const METAFIELD_DEFINITION_CREATE = fs.readFileSync(
  path.resolve(__dirname, '../graphql/metafieldDefinitionCreate.graphql'),
  'utf8',
);

const DEFINITIONS = [
  {
    name: 'Material',
    namespace: 'custom',
    key: 'material',
    type: 'single_line_text_field',
    ownerType: 'PRODUCT',
    description: 'Primary material or ingredient shown as a badge on product cards.',
    access: { storefront: 'PUBLIC_READ' },
  },
  {
    name: 'Badge Text',
    namespace: 'custom',
    key: 'badge_text',
    type: 'single_line_text_field',
    ownerType: 'PRODUCT',
    description: 'Optional promotional badge text for product cards.',
    access: { storefront: 'PUBLIC_READ' },
  },
  {
    name: 'Badge Text',
    namespace: 'custom',
    key: 'badge_text',
    type: 'single_line_text_field',
    ownerType: 'COLLECTION',
    description: 'Optional promotional badge text for collection cards.',
    access: { storefront: 'PUBLIC_READ' },
  },
  {
    name: 'Featured Image',
    namespace: 'custom',
    key: 'featured_image',
    type: 'file_reference',
    ownerType: 'PAGE',
    description: 'Featured image displayed on page cards in the Multi Listing section.',
    access: { storefront: 'PUBLIC_READ' },
  },
];

async function main() {
  console.log('Verifying Admin API authentication...');
  await getAccessToken();
  console.log('Authentication ready.\n');

  let created = 0;
  let skipped = 0;
  let failed = 0;

  for (const definition of DEFINITIONS) {
    const label = `${definition.ownerType} ${definition.namespace}.${definition.key} (${definition.type})`;
    try {
      const data = await shopifyGraphQL(METAFIELD_DEFINITION_CREATE, { definition });
      const result = data.metafieldDefinitionCreate;

      if (result?.userErrors?.length > 0) {
        const alreadyExists = result.userErrors.some(
          (e) => e.code === 'TAKEN' || /already exists|in use/i.test(e.message),
        );
        if (alreadyExists) {
          console.log(`[SKIP] ${label} — already exists`);
          skipped++;
        } else {
          console.error(`[FAIL] ${label} — ${JSON.stringify(result.userErrors)}`);
          failed++;
        }
      } else if (result?.createdDefinition) {
        console.log(`[OK]   ${label} -> ${result.createdDefinition.id}`);
        created++;
      } else {
        console.warn(`[WARN] ${label} — unexpected response`);
      }
    } catch (err) {
      if (/TAKEN|already exists|in use/i.test(err.message)) {
        console.log(`[SKIP] ${label} — already exists`);
        skipped++;
      } else {
        console.error(`[ERR]  ${label} — ${err.message}`);
        failed++;
      }
    }
  }

  console.log(`\nDone. Created: ${created}, Skipped: ${skipped}, Failed: ${failed}`);
  if (failed > 0) {
    process.exitCode = 1;
  }
}

main().catch((err) => {
  console.error('Fatal error:', err.message);
  process.exit(1);
});
