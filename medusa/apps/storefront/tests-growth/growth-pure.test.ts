import test from "node:test"
import assert from "node:assert/strict"

import {
  absoluteUrl,
  articleJsonLd,
  breadcrumbJsonLd,
  buildPageMetadata,
  faqJsonLd,
  productJsonLd,
  videoObjectJsonLd,
} from "../src/lib/seo"
import {
  catalogHref,
  filterCatalogProducts,
  normalizeCatalogQuery,
  productErpCode,
  shopCategoryOf,
  sortProductList,
} from "../src/lib/growth/catalog"
import { extractHeadings, isAllowedLink, renderMarkdown } from "../src/lib/growth/markdown"

test("seo: canonical / open graph / noindex", () => {
  const metadata = buildPageMetadata({
    title: "商品 A",
    description: "描述",
    path: "/products/a",
    image: "https://cdn.example.com/a.png",
    noindex: true,
  })
  assert.equal(metadata.alternates?.canonical, "/products/a")
  assert.deepEqual(metadata.robots, { index: false, follow: false })
  assert.equal(metadata.openGraph?.url, "/products/a")
  assert.deepEqual(metadata.openGraph?.images, [
    { url: "https://cdn.example.com/a.png", alt: "商品 A" },
  ])
  assert.equal(metadata.description, "描述")
})

test("seo: json-ld builders stay valid and omit missing fields", () => {
  const product = productJsonLd({
    name: "五层瓦楞纸箱",
    handle: "ctn-5",
    price: null,
    currency: null,
  })
  assert.equal(product["@type"], "Product")
  assert.equal(product.offers, undefined)
  assert.match(String(product.url), /\/products\/ctn-5$/)

  const withPrice = productJsonLd({
    name: "五层瓦楞纸箱",
    handle: "ctn-5",
    price: 12.5,
    currency: "cny",
  })
  assert.deepEqual(withPrice.offers, {
    "@type": "Offer",
    price: 12.5,
    priceCurrency: "CNY",
    availability: "https://schema.org/InStock",
    url: absoluteUrl("/products/ctn-5"),
  })

  const faq = faqJsonLd([{ question: "起订量?", answer: "500 个" }])
  assert.equal(faq["@type"], "FAQPage")
  assert.equal((faq.mainEntity as unknown[]).length, 1)

  const article = articleJsonLd({ title: "指南", path: "/guides/a" })
  assert.equal(article["@type"], "Article")
  assert.equal(article.datePublished, undefined)

  const video = videoObjectJsonLd({
    name: "切片",
    contentUrl: "/live/s1/clips/c1",
    durationSec: 30,
  })
  assert.equal(video.duration, "PT30S")

  const breadcrumb = breadcrumbJsonLd([{ name: "首页", path: "/" }])
  assert.equal((breadcrumb.itemListElement as unknown[]).length, 1)
})

test("catalog: invalid params fall back to safe defaults", () => {
  const query = normalizeCatalogQuery({
    q: "  纸箱  ",
    page: "-3",
    sort: "price_hack",
    collection: "Bad Handle!",
    type: "blog",
  })
  assert.equal(query.q, "纸箱")
  assert.equal(query.page, 1)
  assert.equal(query.sort, "newest")
  assert.equal(query.collection, undefined)
  assert.equal(query.type, undefined)

  const ok = normalizeCatalogQuery({ page: "3", sort: "price_desc", collection: "carton-box", type: "guide" })
  assert.equal(ok.page, 3)
  assert.equal(ok.sort, "price_desc")
  assert.equal(ok.collection, "carton-box")
  assert.equal(ok.type, "GUIDE")
})

test("catalog: sorting puts missing prices last and keeps filters in hrefs", () => {
  const products = [
    { title: "B", variants: [{ calculated_price: { calculated_amount: 20 } }] },
    { title: "A", variants: [{ calculated_price: { calculated_amount: 10 } }] },
    { title: "C", variants: [] },
  ]
  assert.deepEqual(sortProductList(products, "price_asc").map((item) => item.title), ["A", "B", "C"])
  assert.deepEqual(sortProductList(products, "price_desc").map((item) => item.title), ["B", "A", "C"])
  assert.deepEqual(sortProductList(products, "name").map((item) => item.title), ["A", "B", "C"])

  assert.equal(
    catalogHref({ q: "纸箱", page: 2, sort: "price_asc", collection: "carton" }, { page: 3 }),
    "/products?q=%E7%BA%B8%E7%AE%B1&collection=carton&sort=price_asc&page=3"
  )
})

test("catalog: shop category and price-band query normalization", () => {
  const parsed = normalizeCatalogQuery({ category: "Cable", band: "50to200" })
  assert.equal(parsed.category, "cable")
  assert.equal(parsed.band, "50to200")

  const fallback = normalizeCatalogQuery({ category: "hack", band: "9999" })
  assert.equal(fallback.category, "all")
  assert.equal(fallback.band, "all")
})

test("catalog: erp code resolution order and category inference", () => {
  assert.equal(
    productErpCode({
      title: "x",
      handle: "ctn-001",
      metadata: { ofbiz_product_id: "CTN-001" },
      variants: [{ sku: "SHOULD-NOT-WIN" }],
    }),
    "CTN-001"
  )
  assert.equal(
    productErpCode({ title: "x", handle: "cbl-001", variants: [{ sku: "CBL-SKU" }] }),
    "CBL-SKU"
  )
  assert.equal(productErpCode({ title: "x", handle: "sen-001" }), "SEN-001")

  assert.equal(shopCategoryOf({ title: "x", metadata: { ofbiz_product_id: "CTN-001" } }), "packaging")
  assert.equal(shopCategoryOf({ title: "x", metadata: { ofbiz_product_id: "CBL-001" } }), "cable")
  assert.equal(shopCategoryOf({ title: "x", metadata: { ofbiz_product_id: "SEN-001" } }), "sensor")
  assert.equal(shopCategoryOf({ title: "x", metadata: { ofbiz_product_id: "STL-001" } }), "steel")
  assert.equal(
    shopCategoryOf({ title: "x", metadata: { shop_category: "sensor", ofbiz_product_id: "CTN-001" } }),
    "sensor"
  )
  assert.equal(shopCategoryOf({ title: "x", handle: "mystery" }), "industrial")
})

test("catalog: category and price-band filtering with missing prices", () => {
  const products = [
    { title: "纸箱", handle: "ctn-001", metadata: { ofbiz_product_id: "CTN-001" }, variants: [{ calculated_price: { calculated_amount: 4.8 } }] },
    { title: "线缆", handle: "cbl-001", metadata: { ofbiz_product_id: "CBL-001" }, variants: [{ calculated_price: { calculated_amount: 110 } }] },
    { title: "传感器", handle: "sen-001", metadata: { ofbiz_product_id: "SEN-001" }, variants: [{ calculated_price: { calculated_amount: 880 } }] },
    { title: "待定价", handle: "new-001", metadata: { ofbiz_product_id: "NEW-001" }, variants: [] },
  ]

  assert.deepEqual(
    filterCatalogProducts(products, { category: "packaging" }).map((p) => p.handle),
    ["ctn-001"]
  )
  assert.deepEqual(
    filterCatalogProducts(products, { band: "under50" }).map((p) => p.handle),
    ["ctn-001"]
  )
  assert.deepEqual(
    filterCatalogProducts(products, { band: "50to200" }).map((p) => p.handle),
    ["cbl-001"]
  )
  assert.deepEqual(
    filterCatalogProducts(products, { band: "over200" }).map((p) => p.handle),
    ["sen-001"]
  )
  // 具体价格带排除无价商品，但“全部价格”保留。
  assert.equal(filterCatalogProducts(products, { band: "all" }).length, 4)
  assert.equal(filterCatalogProducts(products, { band: "under50" }).some((p) => p.handle === "new-001"), false)
  assert.deepEqual(
    filterCatalogProducts(products, { category: "sensor", band: "over200" }).map((p) => p.handle),
    ["sen-001"]
  )
})

test("catalog: shop href keeps category and band on /shop base path", () => {
  const href = catalogHref(
    { q: "", page: 1, sort: "newest", category: "cable", band: "50to200" },
    { page: 2 },
    { basePath: "/shop" }
  )
  assert.equal(href, "/shop?category=cable&band=50to200&page=2")
})

test("markdown: raw html and unsafe links are neutralized", () => {
  const html = renderMarkdown("## 标题\n\n<script>alert(1)</script>\n\n[点我](javascript:alert(1))\n\n[官网](https://example.com/a)")
  assert.ok(!html.includes("<script>"))
  assert.ok(html.includes("&lt;script&gt;"))
  assert.ok(!html.includes("javascript:"))
  assert.ok(html.includes('href="https://example.com/a"'))
  assert.ok(html.includes('rel="nofollow noopener"'))
  assert.ok(html.includes("<h2>标题</h2>"))
})

test("markdown: lists, code blocks and headings", () => {
  const html = renderMarkdown("- 一\n- 二\n\n```\n<b>x</b>\n```\n\n### 小节")
  assert.ok(html.includes("<ul><li>一</li><li>二</li></ul>"))
  assert.ok(html.includes("&lt;b&gt;x&lt;/b&gt;"))
  assert.ok(html.includes("<h3>小节</h3>"))
  assert.equal(extractHeadings("## 甲\n### 乙\n## 丙").length, 2)
  assert.equal(isAllowedLink("//evil.example/x"), false)
  assert.equal(isAllowedLink("/guides/a"), true)
})
