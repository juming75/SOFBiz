"use client"

import { useSyncExternalStore } from "react"
import { speechPlayer } from "@/lib/live/speech-player"

/** 订阅直播语音播报状态（开关 + 当前朗读 key + 混音状态），并暴露命令式 API。 */
export function useLiveSpeech() {
  const snapshot = useSyncExternalStore(
    speechPlayer.subscribe,
    speechPlayer.getSnapshot,
    speechPlayer.getServerSnapshot
  )
  return {
    enabled: snapshot.enabled,
    speakingKey: snapshot.speakingKey,
    speakingText: snapshot.speakingText,
    /** 当前混音状态："IDLE" | "REALTIME" | "LOOPING"（实时轨触发时为 REALTIME，循环轨 ducking） */
    mixState: speechPlayer.getMixState(),
    toggle: () => speechPlayer.toggle(),
    setEnabled: (on: boolean) => speechPlayer.setEnabled(on),
    speak: (text: string, key?: string, opts?: { force?: boolean }) =>
      speechPlayer.speak(text, key, opts),
    stop: () => speechPlayer.stop(),
    /** 启动预生成循环轨（常态背景讲解，零实时算力） */
    startLoop: (texts: string[]) => speechPlayer.startLoopedLoop(texts),
    /** 停止预生成循环轨 */
    stopLoop: () => speechPlayer.stopLoopedLoop(),
  }
}
