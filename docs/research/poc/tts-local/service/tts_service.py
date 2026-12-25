# -*- coding: utf-8 -*-
"""
SOFBiz 直播 TTS 本地服务（Piper + FastAPI）—— T25 TR-25.3 服务化产物。

能力：
  - 启动时加载一次 ONNX 模型并 warmup（消除首句 ~4.8s 冷启动尖峰）；
  - 高频话术 LRU 内容缓存（key = 文本+音色+length_scale），命中零推理；
    启动时预热 corpus/hot-phrases.txt 中的直播高频话术；
  - POST /tts  {"text": "..."}            -> audio/wav
  - GET  /tts?text=...                    -> audio/wav（便于 <audio src> / Next 代理）
  - GET  /health                          -> 模型/预热/缓存指标
  - GET  /voices                          -> 可用音色列表

仅本地 PoC 用途：默认监听 127.0.0.1:8132，不做鉴权（由 Next 服务端代理暴露）。

运行（在 tts-local 目录）：
  python -m uvicorn service.tts_service:app --host 127.0.0.1 --port 8132
或：
  python service/tts_service.py
环境变量：
  TTS_MODEL_PATH   覆盖模型路径
  TTS_CACHE_SIZE   LRU 条数（默认 128）
  TTS_HOST/PORT    直跑模式监听地址（默认 127.0.0.1:8132）
"""
from __future__ import annotations

import hashlib
import io
import os
import time
import wave
from collections import OrderedDict
from pathlib import Path
from typing import Optional

from fastapi import FastAPI, HTTPException, Query, Response
from fastapi.middleware.cors import CORSMiddleware
from pydantic import BaseModel, Field

ROOT = Path(__file__).resolve().parents[1]
DEFAULT_MODEL = ROOT / "models" / "zh_CN-huayan-medium.onnx"
HOT_PHRASES = ROOT / "corpus" / "hot-phrases.txt"
CACHE_SIZE = int(os.environ.get("TTS_CACHE_SIZE", "128"))
MAX_TEXT_LEN = 500

# ── 运行期单例（lifespan 中初始化） ──
voice = None
model_path = Path(os.environ.get("TTS_MODEL_PATH", str(DEFAULT_MODEL)))
warmup_ms: Optional[float] = None
model_load_ms: Optional[float] = None
cache: "OrderedDict[str, bytes]" = OrderedDict()
cache_hits = 0
cache_misses = 0
synth_total_ms = 0.0
synth_count = 0


def synthesize_wav(text: str, length_scale: float = 1.0) -> tuple[bytes, int, float]:
    """返回 (wav_bytes, sample_rate, synth_ms)。调用方负责缓存。"""
    global synth_total_ms, synth_count
    import numpy as np
    from piper.config import SynthesisConfig

    syn_config = SynthesisConfig(length_scale=length_scale)
    t0 = time.perf_counter()
    chunks = list(voice.synthesize(text, syn_config=syn_config))
    synth_ms = round((time.perf_counter() - t0) * 1000, 1)
    if not chunks:
        raise RuntimeError("Piper 返回空音频")

    sample_rate = int(getattr(chunks[0], "sample_rate", 22050))
    channels = int(getattr(chunks[0], "sample_channels", 1))
    audio = np.concatenate([np.asarray(c.audio_float_array, dtype=np.float32) for c in chunks])
    pcm16 = (np.clip(audio, -1.0, 1.0) * 32767.0).astype("<i2")

    buf = io.BytesIO()
    with wave.open(buf, "wb") as wf:
        wf.setnchannels(channels)
        wf.setsampwidth(2)
        wf.setframerate(sample_rate)
        wf.writeframes(pcm16.tobytes())

    synth_total_ms += synth_ms
    synth_count += 1
    return buf.getvalue(), sample_rate, synth_ms


def cache_key(text: str, length_scale: float, voice_id: str) -> str:
    raw = f"{voice_id}|{length_scale:.2f}|{text}".encode("utf-8")
    return hashlib.sha1(raw).hexdigest()


def get_or_synth(text: str, length_scale: float = 1.0, use_cache: bool = True):
    global cache_hits, cache_misses
    voice_id = model_path.stem
    key = cache_key(text, length_scale, voice_id)
    if use_cache and key in cache:
        cache.move_to_end(key)
        cache_hits += 1
        return cache[key], 22050, 0.0, True

    wav_bytes, sr, synth_ms = synthesize_wav(text, length_scale)
    if use_cache:
        cache[key] = wav_bytes
        cache.move_to_end(key)
        while len(cache) > CACHE_SIZE:
            cache.popitem(last=False)
    cache_misses += 1
    return wav_bytes, sr, synth_ms, False


app = FastAPI(title="SOFBiz Live TTS Service (Piper PoC)", version="0.1.0")
app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],  # 本地 PoC；生产应收敛到 storefront 源
    allow_methods=["GET", "POST", "OPTIONS"],
    allow_headers=["*"],
)


@app.on_event("startup")
def _startup() -> None:
    global voice, warmup_ms, model_load_ms
    from piper import PiperVoice

    if not model_path.exists():
        raise RuntimeError(
            f"TTS 模型不存在: {model_path}；请按 README 4.2 下载或设置 TTS_MODEL_PATH"
        )
    t0 = time.perf_counter()
    voice = PiperVoice.load(str(model_path))
    model_load_ms = round((time.perf_counter() - t0) * 1000, 1)

    # warmup：消除 onnxruntime 首次推理图优化尖峰
    tw = time.perf_counter()
    list(voice.synthesize("预热。"))
    warmup_ms = round((time.perf_counter() - tw) * 1000, 1)

    # 高频话术预热进 LRU
    if HOT_PHRASES.exists():
        for line in HOT_PHRASES.read_text(encoding="utf-8").splitlines():
            line = line.strip()
            if line:
                get_or_synth(line)
    print(f"[tts-service] ready model={model_path.name} load={model_load_ms}ms "
          f"warmup={warmup_ms}ms cache={len(cache)}/{CACHE_SIZE}")


class TtsRequest(BaseModel):
    text: str = Field(..., min_length=1, max_length=MAX_TEXT_LEN)
    length_scale: float = Field(1.0, ge=0.5, le=2.0)
    use_cache: bool = True


def _validate_text(text: str) -> str:
    text = (text or "").strip()
    if not text:
        raise HTTPException(status_code=400, detail="text 不能为空")
    if len(text) > MAX_TEXT_LEN:
        raise HTTPException(status_code=400, detail=f"text 不能超过 {MAX_TEXT_LEN} 字")
    return text


@app.get("/health")
def health():
    return {
        "status": "ok" if voice is not None else "starting",
        "engine": "piper-tts",
        "model": model_path.name,
        "modelLoadMs": model_load_ms,
        "warmupMs": warmup_ms,
        "cache": {
            "size": len(cache),
            "maxSize": CACHE_SIZE,
            "hits": cache_hits,
            "misses": cache_misses,
            "hitRate": round(cache_hits / (cache_hits + cache_misses), 3)
            if (cache_hits + cache_misses) else None,
        },
        "synth": {"count": synth_count, "totalMs": round(synth_total_ms, 1),
                  "avgMs": round(synth_total_ms / synth_count, 1) if synth_count else None},
    }


@app.get("/voices")
def voices():
    models_dir = model_path.parent
    items = []
    for onnx in sorted(models_dir.glob("*.onnx")):
        items.append({
            "voiceId": onnx.stem,
            "modelFile": onnx.name,
            "sizeMb": round(onnx.stat().st_size / 1048576, 1),
            "active": onnx.resolve() == model_path.resolve(),
        })
    return {"items": items, "active": model_path.stem}


@app.post("/tts")
def tts_post(req: TtsRequest):
    text = _validate_text(req.text)
    wav_bytes, sr, synth_ms, hit = get_or_synth(text, req.length_scale, req.use_cache)
    return Response(
        content=wav_bytes,
        media_type="audio/wav",
        headers={
            "X-TTS-Cache": "HIT" if hit else "MISS",
            "X-TTS-Sample-Rate": str(sr),
            "X-TTS-Synth-Ms": str(synth_ms),
            "Cache-Control": "private, max-age=3600",
        },
    )


@app.get("/tts")
def tts_get(
    text: str = Query(..., min_length=1, max_length=MAX_TEXT_LEN),
    length_scale: float = Query(1.0, ge=0.5, le=2.0),
    use_cache: bool = Query(True),
):
    text = _validate_text(text)
    wav_bytes, sr, synth_ms, hit = get_or_synth(text, length_scale, use_cache)
    return Response(
        content=wav_bytes,
        media_type="audio/wav",
        headers={
            "X-TTS-Cache": "HIT" if hit else "MISS",
            "X-TTS-Sample-Rate": str(sr),
            "X-TTS-Synth-Ms": str(synth_ms),
            "Cache-Control": "private, max-age=3600",
        },
    )


if __name__ == "__main__":
    import uvicorn

    uvicorn.run(
        "service.tts_service:app",
        host=os.environ.get("TTS_HOST", "127.0.0.1"),
        port=int(os.environ.get("TTS_PORT", "8132")),
        log_level="info",
    )
