"use client"

export default function AppError({
  error,
  reset,
}: {
  error: Error & { digest?: string }
  reset: () => void
}) {
  return (
    <div className="shell py-24">
      <p className="eyebrow">系统提示</p>
      <h1 className="mt-3 text-3xl font-black tracking-tight">页面暂时无法加载</h1>
      <p className="mt-3 max-w-xl text-sm leading-relaxed text-slate">
        交易后端可能未启动或返回异常。请确认 Medusa 服务可访问后重试。
      </p>
      <p className="mt-2 font-mono text-xs text-slate/70">{error.message}</p>
      <button type="button" onClick={reset} className="btn-primary mt-8">
        重新加载
      </button>
    </div>
  )
}
