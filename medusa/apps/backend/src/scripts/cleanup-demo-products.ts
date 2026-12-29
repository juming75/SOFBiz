/**
 * 可逆清理 Medusa seed/演示商品：把未挂接 OFBiz（metadata.ofbiz_product_id 缺失）
 * 且标题不以 SOFBiz 开头的商品通过 updateProductsWorkflow 下架为 draft。
 *
 * 默认 dry-run，只打印候选商品；真正执行需显式开启：
 *
 *   npx medusa exec ./src/scripts/cleanup-demo-products.ts
 *   CLEANUP_APPLY=1 npx medusa exec ./src/scripts/cleanup-demo-products.ts
 *   或：npx medusa exec ./src/scripts/cleanup-demo-products.ts --apply
 *
 * 下架（status=draft）完全可逆，不删除商品、变体或价格数据；
 * Store API 默认只返回 published 商品，下架后首页与 /products 立即不再出现演示品。
 * 需要彻底删除时请在 Medusa Admin 中另行操作。
 */
import type { ExecArgs } from "@medusajs/framework/types"
import { ContainerRegistrationKeys, Modules, ProductStatus } from "@medusajs/framework/utils"
import { updateProductsWorkflow } from "@medusajs/medusa/core-flows"

export default async function cleanupDemoProducts({ container }: ExecArgs) {
  const logger = container.resolve(ContainerRegistrationKeys.LOGGER)
  const apply = process.argv.includes("--apply") || process.env.CLEANUP_APPLY === "1"
  const productModule = container.resolve(Modules.PRODUCT)

  const products = await productModule.listProducts({}, { take: 1000 })

  const candidates = products.filter((product) => {
    const metadata = (product.metadata ?? {}) as Record<string, unknown>
    // 已与 OFBiz 挂接的商品是正式工业品，绝不清。
    if (metadata.ofbiz_product_id) return false
    // 标题带 SOFBiz 前缀的是工业品演示种子（CTN/CBL/SEN 等），保留。
    if (typeof product.title === "string" && product.title.startsWith("SOFBiz")) return false
    return product.status !== ProductStatus.DRAFT
  })

  logger.info(
    `[cleanup-demo] mode=${apply ? "APPLY" : "DRY-RUN"}, total=${products.length}, candidates=${candidates.length}`
  )
  for (const product of candidates) {
    logger.info(
      `[cleanup-demo] candidate ${product.id} handle=${product.handle ?? "-"} status=${product.status} title=${product.title}`
    )
  }

  if (candidates.length === 0) {
    logger.info("[cleanup-demo] nothing to unpublish")
    return
  }

  if (!apply) {
    logger.info("[cleanup-demo] dry-run only; re-run with CLEANUP_APPLY=1 or --apply to unpublish")
    return
  }

  // 走核心工作流而非直接改库，保证商品更新事件、搜索索引与缓存失效一致。
  await updateProductsWorkflow(container).run({
    input: {
      selector: { id: candidates.map((product) => product.id) },
      update: { status: ProductStatus.DRAFT },
    },
  })

  logger.info(
    `[cleanup-demo] unpublished ${candidates.length} demo products (status=draft, reversible)`
  )
}
