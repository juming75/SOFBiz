"use client"

import { useState } from "react"
import { ProductImage } from "@/components/product-image"

type GalleryImage = {
  id?: string
  url: string
}

/**
 * 淘宝详情式商品画廊：桌面端左侧竖排缩略图 + 右侧主图，移动端缩略图横滑。
 * 无图或图片加载失败统一走 ProductImage 的工业品占位，不出现裂图/塌陷。
 */
export function ProductGallery({
  images,
  title,
  code,
}: {
  images: GalleryImage[]
  title: string
  code: string
}) {
  const urls = images.map((image) => image.url).filter((url): url is string => Boolean(url))
  const [active, setActive] = useState(0)
  const current = urls[Math.min(active, Math.max(urls.length - 1, 0))] ?? null

  if (urls.length <= 1) {
    return (
      <div className="aspect-square overflow-hidden rounded-2xl border border-line/70 bg-mist">
        <ProductImage
          src={current}
          alt={title}
          code={code}
          loading="eager"
          className="h-full w-full object-cover"
        />
      </div>
    )
  }

  return (
    <div className="grid gap-3 lg:grid-cols-[68px_minmax(0,1fr)]">
      <div className="order-2 flex gap-2 overflow-x-auto pb-1 [scrollbar-width:none] lg:order-1 lg:flex-col lg:overflow-visible lg:pb-0 [&::-webkit-scrollbar]:hidden">
        {urls.map((url, index) => (
          <button
            key={`${url}-${index}`}
            type="button"
            onClick={() => setActive(index)}
            aria-label={`查看第 ${index + 1} 张图片`}
            aria-pressed={active === index}
            className={`h-16 w-16 shrink-0 overflow-hidden rounded-lg border bg-mist transition-colors ${
              active === index
                ? "border-accent ring-1 ring-accent"
                : "border-line hover:border-ink/40"
            }`}
          >
            <ProductImage
              src={url}
              alt={`${title} 缩略图 ${index + 1}`}
              code={code}
              className="h-full w-full object-cover"
            />
          </button>
        ))}
      </div>
      <div className="order-1 aspect-square overflow-hidden rounded-2xl border border-line/70 bg-mist lg:order-2">
        <ProductImage
          src={current}
          alt={title}
          code={code}
          loading="eager"
          className="h-full w-full object-cover"
        />
      </div>
    </div>
  )
}
