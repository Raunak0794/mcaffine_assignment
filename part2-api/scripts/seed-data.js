'use strict';

const path = require('path');
require('dotenv').config({ path: path.resolve(__dirname, '../.env') });

const { getAccessToken } = require('../src/auth/tokenManager');
const { shopifyGraphQL } = require('../src/shopify/graphqlClient');

const PRODUCT_CREATE = `
  mutation ProductCreate($input: ProductInput!) {
    productCreate(input: $input) {
      product {
        id
        title
        handle
        variants(first: 1) {
          edges {
            node {
              id
            }
          }
        }
      }
      userErrors {
        field
        message
      }
    }
  }
`;

const PRODUCT_VARIANTS_BULK_UPDATE = `
  mutation ProductVariantsBulkUpdate($productId: ID!, $variants: [ProductVariantsBulkInput!]!) {
    productVariantsBulkUpdate(productId: $productId, variants: $variants) {
      productVariants {
        id
        price
        compareAtPrice
      }
      userErrors {
        field
        message
      }
    }
  }
`;

const COLLECTION_CREATE = `
  mutation CollectionCreate($input: CollectionInput!) {
    collectionCreate(input: $input) {
      collection {
        id
        title
        handle
      }
      userErrors {
        field
        message
      }
    }
  }
`;

const BLOGS_QUERY = `
  query GetBlogs {
    blogs(first: 5) {
      edges {
        node {
          id
          title
          handle
        }
      }
    }
  }
`;

const BLOG_CREATE = `
  mutation BlogCreate($blog: BlogCreateInput!) {
    blogCreate(blog: $blog) {
      blog {
        id
        title
        handle
      }
      userErrors {
        field
        message
      }
    }
  }
`;

const ARTICLE_CREATE = `
  mutation ArticleCreate($article: ArticleCreateInput!) {
    articleCreate(article: $article) {
      article {
        id
        title
        handle
      }
      userErrors {
        field
        message
      }
    }
  }
`;

const PAGE_CREATE = `
  mutation PageCreate($page: PageCreateInput!) {
    pageCreate(page: $page) {
      page {
        id
        title
        handle
      }
      userErrors {
        field
        message
      }
    }
  }
`;

const PRODUCTS_DATA = [
  { title: 'Espresso Coffee Body Scrub', vendor: 'mCaffeine', productType: 'Body Care', price: '449.00', compareAtPrice: '499.00', material: 'Arabica Coffee' },
  { title: 'Naked & Raw Coffee Face Wash', vendor: 'mCaffeine', productType: 'Face Care', price: '349.00', compareAtPrice: null, material: 'Pure Arabica' },
  { title: 'Green Tea Night Gel', vendor: 'mCaffeine', productType: 'Face Care', price: '575.00', compareAtPrice: '650.00', material: 'Green Tea' },
  { title: 'Choco Body Butter', vendor: 'mCaffeine', productType: 'Body Care', price: '645.00', compareAtPrice: null, material: 'Cocoa & Shea' },
  { title: 'Coffee Scalp Scrub', vendor: 'mCaffeine', productType: 'Hair Care', price: '599.00', compareAtPrice: '699.00', material: 'Roasted Coffee' },
  { title: 'Kombucha Hydra Repair Moisturizer', vendor: 'mCaffeine', productType: 'Face Care', price: '499.00', compareAtPrice: null, material: 'Kombucha Extract' },
  { title: 'Coffee Under Eye Cream', vendor: 'mCaffeine', productType: 'Eye Care', price: '429.00', compareAtPrice: '479.00', material: null },
  { title: 'Berries Brightening Lip Balm', vendor: 'mCaffeine', productType: 'Lip Care', price: '299.00', compareAtPrice: null, material: 'Cranberry' },
  { title: 'Coffee Body Polishing Oil', vendor: 'mCaffeine', productType: 'Body Care', price: '445.00', compareAtPrice: '495.00', material: null },
  { title: 'Matcha Green Tea Face Mask', vendor: 'mCaffeine', productType: 'Face Care', price: '549.00', compareAtPrice: null, material: 'Matcha' },
];

const COLLECTIONS_DATA = [
  { title: 'Coffee Skincare Essentials', descriptionHtml: '<p>Energizing Arabica coffee formulas for glowing skin.</p>', badgeText: 'Bestseller', productSlice: [0, 4] },
  { title: 'Green Tea & Hydration', descriptionHtml: '<p>Antioxidant-rich hydration for daily barrier care.</p>', badgeText: 'New', productSlice: [2, 6] },
  { title: 'Body & Hair Rituals', descriptionHtml: '<p>Exfoliating scrubs, oils, and rich body butters.</p>', badgeText: null, productSlice: [0, 5] },
  { title: 'Daily Lip & Eye Care', descriptionHtml: '<p>Targeted care for delicate skin around eyes and lips.</p>', badgeText: 'Trending', productSlice: [6, 10] },
];

const ARTICLES_DATA = [
  { title: 'Why Arabica Coffee Belongs in Your Skincare Routine', summary: 'Discover how caffeine and antioxidants help brighten and tone skin.', body: '<p>Arabica coffee grounds provide gentle physical exfoliation while caffeine helps reduce puffiness and boost microcirculation.</p>' },
  { title: 'Morning vs. Night Skincare: Building a Simple Routine', summary: 'A practical 3-step guide for busy mornings and restorative nights.', body: '<p>Focus on cleansing and sun protection in the morning, and targeted hydration and barrier repair at night.</p>' },
  { title: 'Green Tea Benefits for Combination Skin', summary: 'How polyphenols calm redness and balance excess sebum.', body: '<p>Green tea extract is packed with EGCG, a powerful antioxidant that soothes stressed skin without clogging pores.</p>' },
  { title: 'How Often Should You Exfoliate Your Scalp?', summary: 'Healthy hair starts at the root—learn the ideal exfoliation cadence.', body: '<p>Exfoliating your scalp once a week removes product buildup and dead skin cells, leaving roots refreshed.</p>' },
  { title: 'Decoding Body Butter vs. Body Oil', summary: 'Choosing the right moisturizer texture for your climate and skin type.', body: '<p>Body oils lock in moisture right after a shower, while whipped body butters provide rich occlusion for dry patches.</p>' },
  { title: 'Ingredient Spotlight: Cocoa & Shea Butter', summary: 'Why natural emollients keep skin supple through seasonal shifts.', body: '<p>Rich in fatty acids, cocoa and shea butter soften rough areas and support long-lasting hydration.</p>' },
];

const PAGES_DATA = [
  { title: 'Our Ingredients Philosophy', body: '<p>We source 100% vegan, cruelty-free botanical actives including pure Arabica coffee, green tea, and cocoa butter.</p>' },
  { title: 'Sustainability & Packaging', body: '<p>Learn about our plastic-neutral initiatives, recyclable glass jars, and responsible sourcing commitments.</p>' },
  { title: 'Skincare Quiz & Routine Guide', body: '<p>Find the right cleanser, scrub, and moisturizer tailored to your skin type and daily goals.</p>' },
  { title: 'Shipping, Returns & FAQ', body: '<p>Everything you need to know about order tracking, delivery timelines, and our hassle-free return policy.</p>' },
];

async function seedProducts() {
  console.log('\n--- Seeding Products ---');
  const createdIds = [];

  for (const item of PRODUCTS_DATA) {
    const input = {
      title: item.title,
      vendor: item.vendor,
      productType: item.productType,
      status: 'ACTIVE',
      descriptionHtml: `<p>${item.title} crafted for daily skincare rituals.</p>`,
    };

    if (item.material) {
      input.metafields = [
        {
          namespace: 'custom',
          key: 'material',
          type: 'single_line_text_field',
          value: item.material,
        },
      ];
    }

    try {
      const data = await shopifyGraphQL(PRODUCT_CREATE, { input });
      const res = data.productCreate;
      if (res?.userErrors?.length) {
        console.error(`[FAIL] Product "${item.title}":`, res.userErrors);
        continue;
      }

      const product = res.product;
      createdIds.push(product.id);
      const defaultVariantId = product.variants?.edges?.[0]?.node?.id;

      if (defaultVariantId) {
        const variantInput = {
          id: defaultVariantId,
          price: item.price,
        };
        if (item.compareAtPrice) {
          variantInput.compareAtPrice = item.compareAtPrice;
        }
        const varRes = await shopifyGraphQL(PRODUCT_VARIANTS_BULK_UPDATE, {
          productId: product.id,
          variants: [variantInput],
        });
        if (varRes.productVariantsBulkUpdate?.userErrors?.length) {
          console.warn(`[WARN] Price update for "${item.title}":`, varRes.productVariantsBulkUpdate.userErrors);
        }
      }

      console.log(`[OK]   Product "${item.title}" -> ${product.id}`);
    } catch (err) {
      console.error(`[ERR]  Product "${item.title}": ${err.message}`);
    }
  }

  return createdIds;
}

async function seedCollections(productIds) {
  console.log('\n--- Seeding Collections ---');
  let created = 0;

  for (const col of COLLECTIONS_DATA) {
    const [start, end] = col.productSlice;
    const assignedProducts = productIds.slice(start, end);

    const input = {
      title: col.title,
      descriptionHtml: col.descriptionHtml,
      ...(assignedProducts.length > 0 ? { products: assignedProducts } : {}),
      ...(col.badgeText
        ? {
            metafields: [
              {
                namespace: 'custom',
                key: 'badge_text',
                type: 'single_line_text_field',
                value: col.badgeText,
              },
            ],
          }
        : {}),
    };

    try {
      const data = await shopifyGraphQL(COLLECTION_CREATE, { input });
      const res = data.collectionCreate;
      if (res?.userErrors?.length) {
        console.error(`[FAIL] Collection "${col.title}":`, res.userErrors);
        continue;
      }
      created++;
      console.log(`[OK]   Collection "${col.title}" (${assignedProducts.length} products) -> ${res.collection.id}`);
    } catch (err) {
      console.error(`[ERR]  Collection "${col.title}": ${err.message}`);
    }
  }

  return created;
}

async function ensureBlog() {
  const data = await shopifyGraphQL(BLOGS_QUERY);
  const existing = data.blogs?.edges?.[0]?.node;
  if (existing) {
    console.log(`[OK]   Using existing blog "${existing.title}" -> ${existing.id}`);
    return existing.id;
  }

  const created = await shopifyGraphQL(BLOG_CREATE, {
    blog: { title: 'Journal', handle: 'journal' },
  });
  const res = created.blogCreate;
  if (res?.userErrors?.length) {
    throw new Error(`Blog creation failed: ${JSON.stringify(res.userErrors)}`);
  }
  console.log(`[OK]   Created blog "${res.blog.title}" -> ${res.blog.id}`);
  return res.blog.id;
}

async function seedArticles() {
  console.log('\n--- Seeding Blog & Articles ---');
  let created = 0;

  let blogId;
  try {
    blogId = await ensureBlog();
  } catch (err) {
    console.error(`[ERR]  Could not resolve or create blog: ${err.message}`);
    return 0;
  }

  for (const art of ARTICLES_DATA) {
    try {
      const data = await shopifyGraphQL(ARTICLE_CREATE, {
        article: {
          blogId,
          title: art.title,
          author: { name: 'Editorial Team' },
          summary: art.summary,
          body: art.body,
          isPublished: true,
        },
      });
      const res = data.articleCreate;
      if (res?.userErrors?.length) {
        console.error(`[FAIL] Article "${art.title}":`, res.userErrors);
        continue;
      }
      created++;
      console.log(`[OK]   Article "${art.title}" -> ${res.article.id}`);
    } catch (err) {
      console.error(`[ERR]  Article "${art.title}": ${err.message}`);
    }
  }

  return created;
}

async function seedPages() {
  console.log('\n--- Seeding Pages ---');
  let created = 0;

  for (const page of PAGES_DATA) {
    try {
      const data = await shopifyGraphQL(PAGE_CREATE, {
        page: {
          title: page.title,
          body: page.body,
          isPublished: true,
        },
      });
      const res = data.pageCreate;
      if (res?.userErrors?.length) {
        console.error(`[FAIL] Page "${page.title}":`, res.userErrors);
        continue;
      }
      created++;
      console.log(`[OK]   Page "${page.title}" -> ${res.page.id}`);
    } catch (err) {
      console.error(`[ERR]  Page "${page.title}": ${err.message}`);
    }
  }

  return created;
}

async function main() {
  console.log('Verifying Admin API authentication...');
  await getAccessToken();
  console.log('Authentication ready.');

  const onlyContent = process.argv.includes('--only-content');
  const productIds = onlyContent ? [] : await seedProducts();
  const collectionsCreated = onlyContent ? 0 : await seedCollections(productIds);
  const articlesCreated = await seedArticles();
  const pagesCreated = await seedPages();

  console.log('\n=== Seed Summary ===');
  console.log(`Products:    ${productIds.length}/${PRODUCTS_DATA.length}`);
  console.log(`Collections: ${collectionsCreated}/${COLLECTIONS_DATA.length}`);
  console.log(`Articles:    ${articlesCreated}/${ARTICLES_DATA.length}`);
  console.log(`Pages:       ${pagesCreated}/${PAGES_DATA.length}`);
}

main().catch((err) => {
  console.error('Fatal error:', err.message);
  process.exit(1);
});
