"use client"

import { useSyncExternalStore } from "react"
import { speechPlayer } from "@/lib/live/speech-player"

/** 订阅直播语音播报状态（开关 + 当前朗读 key），并暴露命令式 API。 */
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
    toggle: () => speechPlayer.toggle(),
    setEnabled: (on: boolean) => speechPlayer.setEnabled(on),
    speak: (text: string, key?: string, opts?: { force?: boolean }) =>
      speechPlayer.speak(text, key, opts),
    stop: () => speechPlayer.stop(),
  }
}
