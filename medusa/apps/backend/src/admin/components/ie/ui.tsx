/** IE 看板各 section 共用的迷你 UI 组件（与 mes 域 StatCell 同风格）。 */

import { Alert, Skeleton, Text } from "@medusajs/ui"

export function StatCell({ label, value, tone }: { label: string; value: string; tone?: "error" | "positive" | "warning" }) {
  const toneClass =
    tone === "error"
      ? "text-ui-fg-error"
      : tone === "positive"
        ? "text-ui-fg-positive"
        : tone === "warning"
          ? "text-ui-fg-warning"
          : ""
  return (
    <div className="rounded-md border border-ui-border-base px-4 py-3">
      <Text size="small" className="text-ui-fg-subtle">
        {label}
      </Text>
      <Text size="large" className={`font-semibold ${toneClass}`.trim()}>
        {value}
      </Text>
    </div>
  )
}

export function SectionError({ error }: { error: string | null }) {
  if (!error) {
    return null
  }
  return (
    <div className="px-6 py-3">
      <Alert variant="error" dismissible>
        {error}
      </Alert>
    </div>
  )
}

export function SectionSkeleton() {
  return <Skeleton className="h-24 w-full" />
}

export function SectionEmpty() {
  return (
    <Text size="small" className="text-ui-fg-subtle">
      暂无数据，点击「刷新」加载
    </Text>
  )
}
