#!/usr/bin/env python3
"""End-to-end smoke test for the bundled FunASR WebSocket service."""

import argparse
import asyncio
import json
import math
import sys
import time
import wave

import numpy as np
import websockets


def read_pcm(path: str) -> tuple[bytes, int]:
    with wave.open(path, "rb") as source:
        channels = source.getnchannels()
        sample_width = source.getsampwidth()
        sample_rate = source.getframerate()
        if channels != 1 or sample_width != 2:
            raise ValueError("Smoke-test audio must be mono 16-bit PCM WAV.")
        return source.readframes(source.getnframes()), sample_rate


def detect_voice_onset(pcm: bytes, sample_rate: int, threshold: float = 180.0) -> float | None:
    samples = np.frombuffer(pcm, dtype=np.int16)
    window = max(1, int(sample_rate * 0.03))
    for offset in range(0, samples.size, window):
        frame = samples[offset:offset + window]
        if frame.size and float(np.sqrt(np.mean(frame.astype(np.float32) ** 2))) >= threshold:
            return offset / sample_rate
    return None


def detect_voice_end(pcm: bytes, sample_rate: int, threshold: float = 180.0) -> float | None:
    samples = np.frombuffer(pcm, dtype=np.int16)
    window = max(1, int(sample_rate * 0.03))
    for offset in reversed(range(0, samples.size, window)):
        frame = samples[offset:offset + window]
        if frame.size and float(np.sqrt(np.mean(frame.astype(np.float32) ** 2))) >= threshold:
            return min(offset + window, samples.size) / sample_rate
    return None


async def wait_for_frame_deadline(deadline: float, *, clock=time.perf_counter,
                                  sleep=asyncio.sleep) -> float:
    """Pace against the audio clock, not a relative sleep after every send.

    Windows timer rounding and send overhead must not accumulate across frames.
    Wait before sending a complete frame, like a real-time capture callback.
    Report lateness rather than subtracting it from measured ASR latency.
    """
    while (remaining := deadline - clock()) > 0:
        await sleep(remaining)
    return max(0.0, clock() - deadline)


async def run(endpoint: str, audio_path: str, timeout_seconds: float, realtime: bool,
              chunk_size: tuple[int, int, int] = (8, 8, 4), frame_ms: int = 20) -> dict:
    if not 10 <= frame_ms <= 300 or timeout_seconds <= 0:
        raise ValueError("frame-ms must be 10..300 and timeout must be positive.")
    pcm, sample_rate = read_pcm(audio_path)
    if not pcm:
        raise ValueError("Smoke-test audio must not be empty.")
    messages: list[dict] = []
    final_messages: list[dict] = []
    first_partial_elapsed: float | None = None
    final_elapsed: float | None = None
    # Match the renderer's low-latency PCM dispatch cadence. This changes only
    # transport granularity; the same full audio reaches the offline second pass.
    frame_bytes = int(sample_rate * 2 * frame_ms / 1000)
    expected_frames = math.ceil(len(pcm) / frame_bytes)
    audio_duration = len(pcm) / (sample_rate * 2)
    voice_onset = detect_voice_onset(pcm, sample_rate)
    voice_end = detect_voice_end(pcm, sample_rate)
    send_lateness: list[float] = []
    sender_elapsed: float | None = None

    # Bound the entire send/receive operation. A fixed two-second tail wait
    # truncates a slow final correction and can falsely accept an earlier
    # naturally finalized segment as the complete input.
    async with asyncio.timeout(timeout_seconds), websockets.connect(
        endpoint,
        subprotocols=["binary"],
        max_size=None,
        open_timeout=15,
        close_timeout=5,
    ) as socket:
        await socket.send(json.dumps({
            "mode": "2pass",
            "chunk_size": list(chunk_size),
            "chunk_interval": 8,
            "audio_fs": sample_rate,
            "wav_name": "p1-runtime-smoke",
            "is_speaking": True,
        }))
        stream_started = time.perf_counter()

        stop_sent = False
        completion_acknowledged = False

        async def receive_until_final() -> None:
            nonlocal first_partial_elapsed, final_elapsed
            nonlocal completion_acknowledged
            async for raw in socket:
                if not isinstance(raw, str):
                    continue
                message = json.loads(raw)
                messages.append(message)
                if message.get("error"):
                    raise RuntimeError(message["error"])
                text = message.get("text")
                readable = isinstance(text, str) and any(character.isalnum() for character in text)
                if message.get("mode") == "2pass-online" and readable and first_partial_elapsed is None:
                    first_partial_elapsed = time.perf_counter() - stream_started
                if message.get("mode") == "2pass-offline" and message.get("is_final"):
                    if not readable:
                        raise RuntimeError("FunASR final transcript is not readable text.")
                    final_messages.append(message)
                    final_elapsed = time.perf_counter() - stream_started
                # The bundled service processes messages in order and emits
                # this diagnostic AFTER finalize() for the explicit end marker.
                # No diagnostics were requested earlier in this connection.
                if (stop_sent and message.get("type") == "diagnostic"
                        and message.get("frames") == expected_frames
                        and message.get("speech_ms") == 0):
                    completion_acknowledged = True
                    return
            raise RuntimeError("FunASR closed before acknowledging the complete audio stream.")

        receiver = asyncio.create_task(receive_until_final())
        try:
            for offset in range(0, len(pcm), frame_bytes):
                if receiver.done():
                    await receiver
                frame = pcm[offset:offset + frame_bytes]
                if realtime:
                    deadline = stream_started + (offset + len(frame)) / (sample_rate * 2)
                    send_lateness.append(await wait_for_frame_deadline(deadline))
                await socket.send(frame)
                if not realtime:
                    await asyncio.sleep(0.01)
            sender_elapsed = time.perf_counter() - stream_started
            stop_sent = True
            await socket.send(json.dumps({"is_speaking": False, "diagnostics": True}))
            # Natural pauses may already have produced final segments. Wait
            # until the server acknowledges ALL frames plus the end marker;
            # collect the tail correction regardless of its compute duration.
            await receiver
        except Exception as send_error:
            if receiver.done():
                try:
                    await receiver
                except Exception as receive_error:
                    raise receive_error from send_error
            raise
        finally:
            if not receiver.done():
                receiver.cancel()
                try:
                    await receiver
                except asyncio.CancelledError:
                    pass

    final_text = "".join(str(item.get("text", "")) for item in final_messages)
    if not final_text.strip():
        raise RuntimeError("FunASR did not return a non-empty final transcript.")

    return {
        "endpoint": endpoint,
        "audio": audio_path,
        "chunk_size": list(chunk_size),
        "frame_ms": frame_ms,
        "partial_count": sum(item.get("mode") == "2pass-online" for item in messages),
        "final_text": final_text,
        "final_segment_count": len(final_messages),
        "message_count": len(messages),
        "completion_acknowledged": completion_acknowledged,
        "audio_frames": expected_frames,
        "audio_duration_seconds": round(audio_duration, 3),
        "pacing": "absolute-frame-end-deadline" if realtime else "accelerated-non-realtime",
        "sender_duration_seconds": round(sender_elapsed, 3),
        "sender_duration_drift_seconds": round(sender_elapsed - audio_duration, 3) if realtime else None,
        "send_lateness_p95_ms": round(sorted(send_lateness)[math.ceil(len(send_lateness) * .95) - 1] * 1000, 3) if send_lateness else None,
        "send_lateness_max_ms": round(max(send_lateness) * 1000, 3) if send_lateness else None,
        "voice_onset_seconds": round(voice_onset, 3) if voice_onset is not None else None,
        "voice_end_seconds": round(voice_end, 3) if voice_end is not None else None,
        "first_partial_seconds": round(first_partial_elapsed, 3) if first_partial_elapsed is not None else None,
        "first_partial_after_voice_seconds": round(first_partial_elapsed - voice_onset, 3) if first_partial_elapsed is not None and voice_onset is not None else None,
        "final_seconds": round(final_elapsed, 3) if final_elapsed is not None else None,
        "final_lag_seconds": round(final_elapsed - audio_duration, 3) if final_elapsed is not None else None,
        "final_after_voice_end_seconds": round(final_elapsed - voice_end, 3) if final_elapsed is not None and voice_end is not None else None,
    }


def main() -> int:
    parser = argparse.ArgumentParser()
    parser.add_argument("audio")
    parser.add_argument("--endpoint", default="ws://127.0.0.1:10095")
    parser.add_argument("--timeout", type=float, default=180.0)
    parser.add_argument("--realtime", action="store_true")
    parser.add_argument("--chunk-size", nargs=3, type=int, default=[8, 8, 4])
    parser.add_argument("--frame-ms", type=int, default=20)
    args = parser.parse_args()
    try:
        result = asyncio.run(run(args.endpoint, args.audio, args.timeout, args.realtime, tuple(args.chunk_size), args.frame_ms))
        print(json.dumps(result, ensure_ascii=False, indent=2))
        return 0
    except Exception as error:
        print(f"FunASR smoke test failed: {error}", file=sys.stderr)
        return 1


if __name__ == "__main__":
    raise SystemExit(main())
