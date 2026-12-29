"use client"

import { useState } from "react"

/**
 * 店铺店招背景：优先加载生成的工业仓库氛围图；加载失败时降级为稳定的
 * 深色工业渐变 + 网格纹理，保证店招文字对比度，不出现裂图。
 */
export function ShopBanner({ src, alt }: { src: string; alt: string }) {
  const [failed, setFailed] = useState(false)

  return (
    <div className="absolute inset-0 overflow-hidden bg-steel">
      <div
        aria-hidden="true"
        className="absolute inset-0 opacity-[0.16]"
        style={{
          backgroundImage:
            "linear-gradient(rgba(255,255,255,.55) 1px, transparent 1px), linear-gradient(90deg, rgba(255,255,255,.55) 1px, transparent 1px)",
          backgroundSize: "44px 44px",
        }}
      />
      {!failed ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img
          src={src}
          alt={alt}
          onError={() => setFailed(true)}
          className="h-full w-full object-cover"
        />
      ) : null}
      <div className="absolute inset-0 bg-gradient-to-r from-ink/95 via-ink/78 to-ink/52" />
      <div className="absolute inset-0 bg-gradient-to-t from-ink/75 via-ink/10 to-transparent" />
    </div>
  )
}
