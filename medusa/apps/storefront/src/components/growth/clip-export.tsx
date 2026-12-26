"use client"

import { useState } from "react"

interface ClipExportProps {
  title: string
  caption: string | null
  hashtags: string[] | null
  coverUrl: string | null
  publicUrl: string
  platforms: string[] | null
}

function buildExportText(props: ClipExportProps): string {
  const lines = [
    `标题：${props.title}`,
    `文案：${props.caption ?? "（未填写）"}`,
    `话题：${(props.hashtags ?? []).map((tag) => `#${tag}`).join(" ") || "（未填写）"}`,
    `封面：${props.coverUrl ?? "（未填写）"}`,
    `公开页：${props.publicUrl}`,
    `目标平台：${(props.platforms ?? []).join(" / ") || "（未设置）"}`,
  ]
  return lines.join("\n")
}

/** 社媒导出包：复制 / 下载文本，不含任何自动发帖能力 */
export function ClipExport(props: ClipExportProps) {
  const [copied, setCopied] = useState(false)
  const text = buildExportText(props)

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(text)
      setCopied(true)
      setTimeout(() => setCopied(false), 2000)
    } catch {
      setCopied(false)
    }
  }

  const download = () => {
    const blob = new Blob([text], { type: "text/plain;charset=utf-8" })
    const url = URL.createObjectURL(blob)
    const anchor = document.createElement("a")
    anchor.href = url
    anchor.download = `growth-clip-${props.title.slice(0, 24).replace(/\s+/g, "-")}.txt`
    anchor.click()
    URL.revokeObjectURL(url)
  }

  return (
    <div className="border border-line bg-white p-4">
      <p className="font-mono text-[10px] uppercase tracking-[0.18em] text-slate">
        社媒导出包 / Export
      </p>
      <pre className="mt-3 whitespace-pre-wrap break-words bg-mist px-3 py-2 text-xs leading-relaxed text-ink">
        {text}
      </pre>
      <div className="mt-3 flex flex-wrap gap-2">
        <button
          type="button"
          onClick={copy}
          className="border border-ink px-3 py-1.5 text-xs font-semibold text-ink hover:bg-ink hover:text-white"
        >
          {copied ? "已复制" : "复制文案"}
        </button>
        <button
          type="button"
          onClick={download}
          className="border border-line px-3 py-1.5 text-xs font-semibold text-ink hover:border-ink"
        >
          下载 TXT
        </button>
      </div>
      <p className="mt-2 text-[10px] text-slate">
        仅提供可复制/下载素材，外部平台自动发布连接器不在本期范围。
      </p>
    </div>
  )
}
