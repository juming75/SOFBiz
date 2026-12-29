"use client"

import { useState } from "react"

type ProductImageProps = {
  src?: string | null
  alt: string
  /** 无图或加载失败时占位上展示的商品代号（通常传 handle 或 SKU）。 */
  code?: string | null
  className?: string
  loading?: "lazy" | "eager"
  sizes?: string
}

/**
 * 商品图统一降级组件：
 * 无 src 或远程图片 onError 时渲染稳定的工业品占位（代号 + 线性图标），
 * 占位始终铺满父容器，避免裂图图标、alt 文本溢出与图片区塌陷。
 */
export function ProductImage({
  src,
  alt,
  code,
  className,
  loading = "lazy",
  sizes,
}: ProductImageProps) {
  const [failed, setFailed] = useState(false)

  if (src && !failed) {
    return (
      <img
        src={src}
        alt={alt}
        loading={loading}
        sizes={sizes}
        onError={() => setFailed(true)}
        className={className ?? "h-full w-full object-cover"}
      />
    )
  }

  return (
    <div
      role="img"
      aria-label={alt}
      className={`flex h-full w-full flex-col items-center justify-center gap-3 bg-mist px-4 text-center ${
        className ?? ""
      }`}
    >
      <svg
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        strokeWidth={1.25}
        className="h-9 w-9 shrink-0 text-slate/35"
        aria-hidden="true"
      >
        <path d="M21 8 12 3 3 8v8l9 5 9-5V8Z" />
        <path d="m3 8 9 5 9-5" />
        <path d="M12 13v8" />
      </svg>
      <span className="max-w-full truncate font-mono text-[11px] font-semibold uppercase tracking-[0.28em] text-slate/70">
        {code || "SOFBiz"}
      </span>
      <span className="font-mono text-[9px] uppercase tracking-[0.22em] text-slate/40">
        Image unavailable
      </span>
    </div>
  )
}
