import Link from "next/link"
import type { LiveRoom, LiveSession } from "@/lib/live/types"
import { formatDateTime } from "@/lib/live/labels"
import { AiBadge, LiveStatusPill } from "./live-badges"

export function LiveSquareCard({ room, session }: { room: LiveRoom; session?: LiveSession | null }) {
  const live = room.statusId === "LR_LIVE" || session?.statusId === "LS_LIVE"
  const href = session ? `/live/${session.liveSessionId}?from=square` : "/live"

  return (
    <Link
      href={href}
      className="group flex flex-col overflow-hidden border border-line bg-white transition-all hover:-translate-y-0.5 hover:border-ink/40 hover:shadow-lg"
    >
      {/* 封面位：无封面时用工业品渐变占位，后续可替换为 coverUrl 图片 */}
      <div className="relative flex aspect-[16/9] items-center justify-center overflow-hidden bg-gradient-to-br from-ink via-[#232a36] to-[#3a2f23]">
        {room.coverUrl ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img src={room.coverUrl} alt={room.roomName} className="h-full w-full object-cover" />
        ) : (
          <div className="flex flex-col items-center gap-2 text-white/35">
            <span className="text-4xl" aria-hidden>
              🎥
            </span>
            <span className="font-mono text-[10px] uppercase tracking-[0.3em]">SOFBiz LIVE</span>
          </div>
        )}
        <div className="absolute left-3 top-3">
          <LiveStatusPill status={session?.statusId ?? room.statusId} />
        </div>
        {room.hostType === "ROBOT" && (
          <div className="absolute right-3 top-3">
            <AiBadge size="sm" />
          </div>
        )}
        {live && (
          <div className="absolute bottom-3 left-3 flex items-center gap-1.5 bg-black/55 px-2 py-1 text-[11px] text-white">
            <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-red-500" aria-hidden />
            {session?.peakViewerCount ?? 0} 人在看
          </div>
        )}
      </div>

      <div className="flex flex-1 flex-col gap-2 p-4">
        <h3 className="line-clamp-2 text-[15px] font-bold leading-snug text-ink group-hover:text-accent-dark">
          {room.roomName}
        </h3>
        <p className="line-clamp-2 text-xs leading-relaxed text-slate">{room.intro}</p>
        <div className="mt-auto flex items-center justify-between pt-2 text-[11px] text-slate/80">
          <span>店铺 {room.storeId}</span>
          <span>
            {live
              ? "进入直播间 →"
              : room.scheduledStartDate
                ? `开播 ${formatDateTime(room.scheduledStartDate)}`
                : "敬请期待"}
          </span>
        </div>
      </div>
    </Link>
  )
}
