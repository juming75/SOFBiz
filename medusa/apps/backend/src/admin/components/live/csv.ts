/** 生成 CSV 文本（带 UTF-8 BOM，Excel 可直接打开中文；字段统一双引号转义） */
export function buildCsv(headers: string[], rows: Array<Array<string | number | null | undefined>>): string {
  const escape = (cell: string | number | null | undefined) => {
    const text = cell === null || cell === undefined ? "" : String(cell)
    return `"${text.replace(/"/g, '""')}"`
  }
  const lines = [headers.map(escape).join(","), ...rows.map((row) => row.map(escape).join(","))]
  return "\ufeff" + lines.join("\r\n")
}

/** 生成并下载 CSV */
export function downloadCsv(filename: string, headers: string[], rows: Array<Array<string | number | null | undefined>>) {
  const blob = new Blob([buildCsv(headers, rows)], { type: "text/csv;charset=utf-8" })
  const url = URL.createObjectURL(blob)
  const anchor = document.createElement("a")
  anchor.href = url
  anchor.download = filename
  document.body.appendChild(anchor)
  anchor.click()
  document.body.removeChild(anchor)
  URL.revokeObjectURL(url)
}
