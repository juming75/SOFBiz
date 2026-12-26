/**
 * 受控 Markdown 子集渲染（服务端使用，防 XSS）。
 * 仅支持标题、段落、无序/有序列表、引用、围栏代码、加粗、行内代码与白名单链接；
 * 原始 HTML 一律转义，不进入输出。
 */

export function escapeHtml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;")
}

/** 链接白名单：http(s):// 或站内绝对路径（单个 / 开头），拒绝 javascript:/data: 等 */
export function isAllowedLink(url: string): boolean {
  const trimmed = url.trim()
  if (!trimmed || trimmed.length > 1024) return false
  if (/[\s\u0000-\u001f]/.test(trimmed)) return false
  if (trimmed.startsWith("/")) return !trimmed.startsWith("//")
  if (/^https?:\/\//i.test(trimmed)) {
    try {
      const parsed = new URL(trimmed)
      return parsed.protocol === "http:" || parsed.protocol === "https:"
    } catch {
      return false
    }
  }
  return false
}

function renderInline(escaped: string): string {
  const withCode = escaped.replace(/`([^`\n]{1,200})`/g, "<code>$1</code>")
  const withBold = withCode.replace(/\*\*([^*\n]{1,300})\*\*/g, "<strong>$1</strong>")
  return withBold.replace(/\[([^\]\n]{1,200})\]\(([^)\s]{1,1024})\)/g, (match, text, href) => {
    const decoded = String(href).replace(/&amp;/g, "&")
    if (!isAllowedLink(decoded)) return text
    return `<a href="${escapeHtml(decoded)}" rel="nofollow noopener" target="_blank">${text}</a>`
  })
}

export function renderMarkdown(markdown: string): string {
  const lines = (markdown ?? "").replace(/\r\n/g, "\n").split("\n")
  const blocks: string[] = []
  let paragraph: string[] = []
  let list: { type: "ul" | "ol"; items: string[] } | null = null
  let inCode = false
  let codeLines: string[] = []

  const flushParagraph = () => {
    if (!paragraph.length) return
    blocks.push(`<p>${renderInline(escapeHtml(paragraph.join("\n"))).replace(/\n/g, "<br />")}</p>`)
    paragraph = []
  }
  const flushList = () => {
    if (!list) return
    const items = list.items.map((item) => `<li>${renderInline(escapeHtml(item))}</li>`).join("")
    blocks.push(list.type === "ul" ? `<ul>${items}</ul>` : `<ol>${items}</ol>`)
    list = null
  }

  for (const line of lines) {
    if (line.trim().startsWith("```")) {
      if (inCode) {
        blocks.push(`<pre><code>${escapeHtml(codeLines.join("\n"))}</code></pre>`)
        inCode = false
        codeLines = []
      } else {
        flushParagraph()
        flushList()
        inCode = true
      }
      continue
    }
    if (inCode) {
      codeLines.push(line)
      continue
    }
    if (!line.trim()) {
      flushParagraph()
      flushList()
      continue
    }
    const heading = /^(#{2,3})\s+(.{1,200})$/.exec(line)
    if (heading) {
      flushParagraph()
      flushList()
      const level = heading[1].length
      blocks.push(`<h${level}>${renderInline(escapeHtml(heading[2].trim()))}</h${level}>`)
      continue
    }
    if (/^>\s?/.test(line)) {
      flushParagraph()
      flushList()
      blocks.push(`<blockquote>${renderInline(escapeHtml(line.replace(/^>\s?/, "")))}</blockquote>`)
      continue
    }
    const unordered = /^[-*]\s+(.{1,1000})$/.exec(line)
    if (unordered) {
      flushParagraph()
      if (!list || list.type !== "ul") {
        flushList()
        list = { type: "ul", items: [] }
      }
      list.items.push(unordered[1])
      continue
    }
    const ordered = /^\d+\.\s+(.{1,1000})$/.exec(line)
    if (ordered) {
      flushParagraph()
      if (!list || list.type !== "ol") {
        flushList()
        list = { type: "ol", items: [] }
      }
      list.items.push(ordered[1])
      continue
    }
    flushList()
    paragraph.push(line)
  }

  if (inCode && codeLines.length) {
    blocks.push(`<pre><code>${escapeHtml(codeLines.join("\n"))}</code></pre>`)
  }
  flushParagraph()
  flushList()
  return blocks.join("\n")
}

/** 从 Markdown 提取二级标题作为目录（已转义，可直接渲染） */
export function extractHeadings(markdown: string): Array<{ id: string; text: string }> {
  const result: Array<{ id: string; text: string }> = []
  for (const line of (markdown ?? "").split("\n")) {
    const match = /^##\s+(.{1,120})$/.exec(line.trim())
    if (!match) continue
    const text = match[1].trim()
    const id = `sec-${result.length + 1}-${encodeURIComponent(text).replace(/%/g, "").slice(0, 24)}`
    result.push({ id, text })
  }
  return result
}
