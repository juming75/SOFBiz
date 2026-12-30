"use client"

/**
 * 直播域 RTL 方向同步（/live 广场/回放/切片页共用，房间页的 LiveLocaleProvider 自带同套件）。
 *
 * 这些页面是纯服务端中文组件，不消费直播 i18n 字典；唯一诉求是让 `?lang=ar/fa` 等 RTL 语种
 * 下整页方向正确（避免中文内容与 RTL 全局 chrome 混排错位）。因此只同步 <html> 的
 * lang/dir，离开页面时还原进入前属性；不做字典翻译。
 */
import { useEffect } from "react"
import { isRtlLiveLocale, parseLiveLocale } from "./locale"

export function LiveDirSync({ urlLang }: { urlLang?: string | null }) {
  useEffect(() => {
    if (typeof document === "undefined") return
    const locale = parseLiveLocale(urlLang)
    const html = document.documentElement
    const prevLang = html.getAttribute("lang")
    const prevDir = html.getAttribute("dir")
    html.setAttribute("lang", locale ?? "zh-CN")
    html.setAttribute("dir", locale && isRtlLiveLocale(locale) ? "rtl" : "ltr")
    return () => {
      if (prevLang === null) html.removeAttribute("lang")
      else html.setAttribute("lang", prevLang)
      if (prevDir === null) html.removeAttribute("dir")
      else html.setAttribute("dir", prevDir)
    }
  }, [urlLang])
  return null
}