"use client"

import Link from "next/link"
import { useEffect, useRef, useState } from "react"
import { chatWithAssistant, GrowthClientError, trackGrowthEvent } from "@/lib/growth/browser"

interface ChatMessage {
  role: "USER" | "ASSISTANT"
  content: string
  aiLabel?: string | null
  provider?: string | null
  actions?: Array<{ type: string; href: string; label: string }>
}

export interface AssistantContext {
  path?: string
  product_id?: string
  source?: string
}

interface AssistantChatProps {
  context?: AssistantContext
  compact?: boolean
}

const WELCOME: ChatMessage = {
  role: "ASSISTANT",
  content:
    "您好，我是 SOFBiz AI 导购助手。可以帮您查找站内商品、说明下单与询价流程；涉及价格、库存与交期时，请以商品详情与正式询价为准。",
  aiLabel: "本回答由 AI 生成，仅供参考",
  provider: "local",
}

export function AssistantChat({ context, compact = false }: AssistantChatProps) {
  const [messages, setMessages] = useState<ChatMessage[]>([WELCOME])
  const [input, setInput] = useState("")
  const [conversationId, setConversationId] = useState<string | undefined>()
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const scrollRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    scrollRef.current?.scrollTo({ top: scrollRef.current.scrollHeight, behavior: "smooth" })
  }, [messages, loading])

  const send = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    const message = input.trim()
    if (!message || loading) return
    setError(null)
    setInput("")
    setMessages((current) => [...current, { role: "USER", content: message }])
    setLoading(true)
    try {
      const result = await chatWithAssistant({
        message,
        conversation_id: conversationId,
        context,
      })
      setConversationId(result.conversation_id)
      trackGrowthEvent({
        event_name: "assistant_chat",
        object_type: "assistant",
        object_id: result.conversation_id,
        metadata: {
          provider: result.provider,
          degraded: result.degraded ? 1 : 0,
        },
      })
      setMessages((current) => [
        ...current,
        {
          role: "ASSISTANT",
          content: result.message.content,
          aiLabel: result.message.ai_label ?? result.ai_label,
          provider: result.provider,
          actions: result.suggested_actions,
        },
      ])
    } catch (caught) {
      const text =
        caught instanceof GrowthClientError
          ? caught.message
          : "助手暂时不可用，请稍后重试或直接提交询价。"
      setError(text)
    } finally {
      setLoading(false)
    }
  }

  return (
    <div className={compact ? "flex h-[420px] flex-col" : "flex min-h-[520px] flex-col border border-line bg-white"}>
      <div className="flex items-center justify-between border-b border-line px-4 py-3">
        <div>
          <p className="text-sm font-bold text-ink">AI 导购助手</p>
          <p className="mt-0.5 text-[11px] text-slate">本地知识库应答 · 不替代正式报价</p>
        </div>
        <span className="border border-ink/20 px-2 py-0.5 font-mono text-[10px] uppercase tracking-[0.14em] text-slate">
          AI
        </span>
      </div>

      <div ref={scrollRef} className="flex-1 space-y-4 overflow-y-auto px-4 py-4">
        {messages.map((message, index) => (
          <div key={index} className={message.role === "USER" ? "text-right" : "text-left"}>
            <div
              className={
                message.role === "USER"
                  ? "inline-block max-w-[85%] bg-ink px-3 py-2 text-left text-sm leading-relaxed text-white"
                  : "inline-block max-w-[92%] bg-mist px-3 py-2 text-sm leading-relaxed text-ink"
              }
            >
              <p className="whitespace-pre-line">{message.content}</p>
            </div>
            {message.role === "ASSISTANT" ? (
              <div className="mt-1 flex flex-wrap items-center gap-2 text-[10px] text-slate">
                {message.provider ? (
                  <span className="border border-line px-1.5 py-0.5">
                    provider: {message.provider === "local" ? "本地知识库" : message.provider}
                  </span>
                ) : null}
                {message.aiLabel ? <span>{message.aiLabel}</span> : null}
              </div>
            ) : null}
            {message.actions?.length ? (
              <div className="mt-2 flex flex-wrap gap-2">
                {message.actions.map((action) => (
                  <Link
                    key={`${action.type}-${action.href}`}
                    href={action.href}
                    className="border border-ink px-2.5 py-1 text-[11px] font-semibold text-ink hover:bg-ink hover:text-white"
                  >
                    {action.label}
                  </Link>
                ))}
              </div>
            ) : null}
          </div>
        ))}
        {loading ? <p className="text-xs text-slate">助手正在整理回答…</p> : null}
        {error ? (
          <p role="alert" className="border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-700">
            {error}
          </p>
        ) : null}
      </div>

      <form onSubmit={send} className="flex items-center gap-2 border-t border-line px-3 py-3">
        <input
          value={input}
          onChange={(event) => setInput(event.target.value)}
          maxLength={1000}
          placeholder="描述您需要的品类、规格或数量"
          className="h-10 flex-1 border border-line px-3 text-sm focus:border-ink focus:outline-none"
          aria-label="输入问题"
        />
        <button type="submit" className="h-10 bg-ink px-4 text-xs font-semibold text-white disabled:opacity-40" disabled={loading || !input.trim()}>
          发送
        </button>
      </form>
    </div>
  )
}
