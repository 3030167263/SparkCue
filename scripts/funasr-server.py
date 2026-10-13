import argparse
import asyncio
import json
import math
import threading
import time
from collections import deque

import numpy as np
import torch
import websockets
from funasr import AutoModel
from websockets.exceptions import ConnectionClosed


# Read by the desktop manager and emitted to the renderer diagnostics. This
# makes it obvious when an existing AppData runtime is older than the packaged
# low-latency implementation.
RUNTIME_REVISION = "2026-09-13-realtime-v4"
VOICEPRINT_MODEL = "iic/speech_eres2netv2_sv_zh-cn_16k-common"
VOICEPRINT_MIN_ENROLL_MS = 5000
VOICEPRINT_VERIFY_WINDOW_MS = 1200
VOICEPRINT_VERIFY_INTERVAL_MS = 650
# VAD occasionally sees a click or a burst of phone speaker noise as speech.
# Below this duration there is not enough phonetic content to recognize, so
# skipping final correction removes expensive empty decodes without discarding
# a meaningful interview utterance.
MIN_VOICED_UTTERANCE_MS = 240


parser = argparse.ArgumentParser(description="Interview Copilot FunASR WebSocket service")
parser.add_argument("--host", default="127.0.0.1")
parser.add_argument("--port", type=int, default=10095)
parser.add_argument("--device", choices=["cpu", "gpu"], default="cpu")
parser.add_argument("--prepare-only", action="store_true")
args = parser.parse_args()

device = "cuda" if args.device == "gpu" else "cpu"
ngpu = 1 if args.device == "gpu" else 0
ncpu = 4 if args.device == "gpu" else 8
if args.device == "gpu" and not torch.cuda.is_available():
    raise RuntimeError(
        "GPU mode was selected but CUDA PyTorch is unavailable. "
        "Repair the local FunASR runtime instead of silently decoding on CPU."
    )
# Online interviewer recognition and final correction use different immutable
# model instances. Keeping separate locks prevents a candidate's final
# correction from blocking the latency-critical interviewer stream.
online_model_lock = threading.Lock()
offline_model_lock = threading.Lock()
# The speaker model is deliberately separate from the ASR locks. Voiceprint
# scoring therefore cannot queue behind final correction or delay streaming
# transcription. It is loaded lazily, only after the user explicitly starts
# local phone-mode registration.
voiceprint_model_lock = threading.Lock()
voiceprint_model_init_lock = threading.Lock()
voiceprint_model = None
voiceprint_profiles = {}

print("Loading FunASR streaming model...", flush=True)
online_model = AutoModel(
    model="paraformer-zh-streaming",
    device=device,
    ngpu=ngpu,
    ncpu=ncpu,
    disable_pbar=True,
    disable_log=True,
    disable_update=True,
)
print("Loading FunASR final correction model...", flush=True)
offline_model = AutoModel(
    model="paraformer-zh",
    vad_model="fsmn-vad",
    punc_model="ct-punc",
    device=device,
    ngpu=ngpu,
    ncpu=ncpu,
    disable_pbar=True,
    disable_log=True,
    disable_update=True,
)
print("FunASR models loaded.", flush=True)


def result_text(result):
    if isinstance(result, list) and result:
        item = result[0]
        if isinstance(item, dict):
            return str(item.get("text", "")).strip()
    if isinstance(result, dict):
        return str(result.get("text", "")).strip()
    return ""


def normalized_hotwords(value):
    """Keep client-provided bound terminology compatible with old runtimes.

    The renderer sends a whitespace-separated string. Accept a list too so a
    manually upgraded local service cannot fail just because it serializes the
    same vocabulary differently. Empty values remain a neutral decoder input.
    """
    if isinstance(value, (list, tuple)):
        return " ".join(str(item).strip() for item in value if str(item).strip())
    return str(value or "").strip()


def recognize_online(audio, state, is_final=False):
    options = {
        "cache": state["cache"],
        "is_final": is_final,
        "chunk_size": state["chunk_size"],
        "encoder_chunk_look_back": state["encoder_chunk_look_back"],
        "decoder_chunk_look_back": state["decoder_chunk_look_back"],
    }
    hotwords = normalized_hotwords(state.get("hotwords"))
    if hotwords and state.get("online_hotword_supported", True):
        options["hotword"] = hotwords
    with online_model_lock:
        try:
            result = online_model.generate(input=audio, **options)
        except Exception:
            # Some older locally cached streaming runtimes predate online
            # hotword support. Retry once without the bias instead of dropping
            # a latency-critical partial transcript.
            if "hotword" not in options:
                raise
            state["online_hotword_supported"] = False
            options.pop("hotword", None)
            print("Streaming model does not support hotwords; final correction keeps them enabled.", flush=True)
            result = online_model.generate(input=audio, **options)
    return result_text(result)


def recognize_offline(audio, hotwords):
    options = {"batch_size_s": 120}
    hotwords = normalized_hotwords(hotwords)
    if hotwords:
        options["hotword"] = hotwords
    with offline_model_lock:
        try:
            result = offline_model.generate(input=audio, **options)
        except Exception:
            # Preserve a usable final correction on legacy local runtimes even
            # if their AutoModel lacks contextual hotword decoding.
            if "hotword" not in options:
                raise
            options.pop("hotword", None)
            result = offline_model.generate(input=audio, **options)
    return result_text(result)


def pcm_rms(frame):
    samples = np.frombuffer(frame, dtype=np.int16)
    if samples.size == 0:
        return 0.0
    return math.sqrt(float(np.mean(samples.astype(np.float32) ** 2)))


def normalize_embedding(value):
    if hasattr(value, "detach"):
        value = value.detach().cpu().numpy()
    embedding = np.asarray(value, dtype=np.float32).reshape(-1)
    norm = float(np.linalg.norm(embedding))
    if not embedding.size or norm <= 1e-6:
        raise ValueError("声纹模型没有返回有效嵌入")
    return embedding / norm


def get_voiceprint_model():
    global voiceprint_model
    with voiceprint_model_init_lock:
        if voiceprint_model is None:
            print("Loading local ERes2NetV2 voiceprint model...", flush=True)
            voiceprint_model = AutoModel(
                model=VOICEPRINT_MODEL,
                device=device,
                ngpu=ngpu,
                ncpu=ncpu,
                disable_pbar=True,
                disable_log=True,
                disable_update=True,
            )
            print("Local voiceprint model loaded.", flush=True)
    return voiceprint_model


def extract_voiceprint_embedding(pcm):
    samples = np.frombuffer(pcm, dtype=np.int16).astype(np.float32) / 32768.0
    if samples.size < 16000:
        raise ValueError("有效人声不足 1 秒，无法进行可靠声纹判定")
    with voiceprint_model_lock:
        model = get_voiceprint_model()
        result = model.generate(input=samples, cache={}, is_final=True)
    if not isinstance(result, list) or not result or "spk_embedding" not in result[0]:
        raise ValueError("声纹模型没有返回嵌入")
    return normalize_embedding(result[0]["spk_embedding"])


def voiceprint_thresholds(stability):
    candidate = round(max(0.62, min(0.82, stability - 0.10)), 2)
    return candidate, round(max(0.38, candidate - 0.20), 2)


def build_voiceprint_profile(pcm):
    audio = np.frombuffer(pcm, dtype=np.int16)
    min_samples = int(VOICEPRINT_MIN_ENROLL_MS * 16)
    if audio.size < min_samples:
        raise ValueError("有效人声不足 5 秒，请在安静环境下连续朗读提示词后重试")
    parts = [part.astype(np.int16).tobytes() for part in np.array_split(audio, 3) if part.size >= 16000]
    if len(parts) < 2:
        raise ValueError("可用声纹片段不足，请延长朗读时间后重试")
    embeddings = [extract_voiceprint_embedding(part) for part in parts]
    similarities = [float(np.dot(left, right)) for index, left in enumerate(embeddings) for right in embeddings[index + 1:]]
    stability = round(float(np.mean(similarities)) if similarities else 0.0, 2)
    center = normalize_embedding(np.mean(np.stack(embeddings), axis=0))
    return center, stability, len(embeddings)


def voiceprint_result(state):
    payload = {}
    if state["voiceprint_profile_id"]:
        payload["speaker"] = state["voiceprint_role"]
        if state["voiceprint_score"] is not None:
            payload["speaker_confidence"] = round(float(state["voiceprint_score"]), 2)
    return payload


def new_state():
    return {
        "cache": {},
        # [8, 8, 4] emits an online result every 480 ms at 16 kHz. It keeps
        # enough lookback for stable Chinese recognition while removing the
        # old 600 ms waiting window from the first visible partial.
        "chunk_size": [8, 8, 4],
        "chunk_interval": 8,
        "encoder_chunk_look_back": 4,
        "decoder_chunk_look_back": 1,
        "audio_fs": 16000,
        # The answer pipeline already receives partials before this point.
        # A 500 ms finalisation window is quick enough for conversation while
        # retaining a margin against ordinary intra-sentence pauses.
        "silence_ms": 500,
        "energy_threshold": 60.0,
        "noise_floor": 20.0,
        "streaming_enabled": True,
        "is_speaking": False,
        "last_voice": 0.0,
        "online_buffer": bytearray(),
        "utterance": bytearray(),
        "online_parts": [],
        "prebuffer": deque(maxlen=3),
        "hotwords": "",
        "online_hotword_supported": True,
        "wav_name": "interview",
        # Diagnostics are compact and sent at most twice a second. They report
        # what the Python VAD actually sees, rather than merely whether the
        # browser's visual meter moved.
        "diagnostics": False,
        "last_diagnostic_at": 0.0,
        "last_rms": 0.0,
        "last_threshold": 0.0,
        "last_voiced": False,
        "frames": 0,
        "voiced_frames": 0,
        "voiced_samples": 0,
        "speech_started_at": 0.0,
        # Phone single-microphone verification is opt-in. Profiles are stored
        # only in this server process and disappear when it stops.
        "voiceprint_operation": "",
        "voiceprint_profile_id": "",
        "voiceprint_role": "mixed",
        "voiceprint_score": None,
        "voiceprint_buffer": bytearray(),
        "voiceprint_collected_ms": 0,
        "voiceprint_last_status_at": 0.0,
        "voiceprint_pending": False,
        "voiceprint_next_verify_at": 0.0,
        "voiceprint_generation": 0,
    }


async def send_json(socket, payload):
    await socket.send(json.dumps(payload, ensure_ascii=False))


async def maybe_send_diagnostic(socket, state, now):
    if not state["diagnostics"] or now - state["last_diagnostic_at"] < 0.5:
        return
    state["last_diagnostic_at"] = now
    speech_ms = 0
    if state["is_speaking"] and state["speech_started_at"]:
        speech_ms = round((now - state["speech_started_at"]) * 1000)
    await send_json(socket, {
        "type": "diagnostic",
        "runtime_revision": RUNTIME_REVISION,
        "vad_state": "speech" if state["last_voiced"] else "silence",
        "rms": round(state["last_rms"], 1),
        "threshold": round(state["last_threshold"], 1),
        "frames": state["frames"],
        "voiced_frames": state["voiced_frames"],
        "speech_ms": speech_ms,
        "streaming": state["streaming_enabled"],
        "runtime_device": args.device,
    })


def speech_latency_ms(state):
    if not state["speech_started_at"]:
        return 0
    return round((time.monotonic() - state["speech_started_at"]) * 1000)


async def send_voiceprint_status(socket, status, **payload):
    await send_json(socket, {"type": "voiceprint", "status": status, **payload})


async def handle_voiceprint_enrollment(socket, state, frame):
    now = time.monotonic()
    rms = pcm_rms(frame)
    if rms < state["energy_threshold"]:
        state["noise_floor"] = state["noise_floor"] * 0.96 + min(rms, 220.0) * 0.04
    threshold = max(state["energy_threshold"], min(240.0, state["noise_floor"] * 3.0))
    voiced = rms >= threshold
    state["last_rms"] = rms
    state["last_threshold"] = threshold
    state["last_voiced"] = voiced
    state["frames"] += 1
    if voiced:
        state["voiced_frames"] += 1
        state["voiceprint_buffer"].extend(frame)
        state["voiceprint_collected_ms"] = round(len(state["voiceprint_buffer"]) / 32)
    if now - state["voiceprint_last_status_at"] >= 0.45:
        state["voiceprint_last_status_at"] = now
        await send_voiceprint_status(socket, "recording",
            collected_ms=state["voiceprint_collected_ms"],
            required_ms=VOICEPRINT_MIN_ENROLL_MS,
            rms=round(rms, 1), threshold=round(threshold, 1),
            profile_id=state["voiceprint_profile_id"])


async def complete_voiceprint_enrollment(socket, state):
    profile_id = state["voiceprint_profile_id"]
    if not profile_id:
        await send_voiceprint_status(socket, "error", message="声纹注册缺少会话标识")
        return
    pcm = bytes(state["voiceprint_buffer"])
    if len(pcm) < VOICEPRINT_MIN_ENROLL_MS * 32:
        await send_voiceprint_status(socket, "error", profile_id=profile_id,
            message="有效人声不足 5 秒。请远离手机外放，在安静处连续朗读后重试。")
        return
    await send_voiceprint_status(socket, "analyzing", profile_id=profile_id,
        message="正在本机提取本人声纹特征…")
    try:
        embedding, stability, samples = await asyncio.to_thread(build_voiceprint_profile, pcm)
        if stability < 0.55:
            raise ValueError("三段样本差异较大，请保持相同距离和音量重新朗读")
        candidate_threshold, interviewer_threshold = voiceprint_thresholds(stability)
        voiceprint_profiles[profile_id] = {
            "embedding": embedding,
            "stability": stability,
            "candidate_threshold": candidate_threshold,
            "interviewer_threshold": interviewer_threshold,
        }
        await send_voiceprint_status(socket, "enrolled", profile_id=profile_id,
            confidence=stability, samples=samples, model="ERes2NetV2",
            candidate_threshold=candidate_threshold, interviewer_threshold=interviewer_threshold,
            message="本人声纹已仅在本地内存注册，本次服务运行期间有效。")
    except Exception as error:
        await send_voiceprint_status(socket, "error", profile_id=profile_id, message=str(error))
    finally:
        state["voiceprint_operation"] = ""
        state["voiceprint_buffer"].clear()
        state["voiceprint_collected_ms"] = 0


async def classify_voiceprint(socket, state, pcm, generation):
    try:
        embedding = await asyncio.to_thread(extract_voiceprint_embedding, pcm)
        profile = voiceprint_profiles.get(state["voiceprint_profile_id"])
        if profile is None or generation != state["voiceprint_generation"]:
            return
        score = round(float(np.dot(profile["embedding"], embedding)), 2)
        if score >= profile["candidate_threshold"]:
            role = "candidate"
        elif score <= profile["interviewer_threshold"]:
            role = "interviewer"
        else:
            role = "mixed"
        state["voiceprint_role"] = role
        state["voiceprint_score"] = score
        await send_voiceprint_status(socket, "classified", profile_id=state["voiceprint_profile_id"],
            speaker=role, confidence=score,
            message="本人匹配" if role == "candidate" else "面试官来源" if role == "interviewer" else "声纹不确定，等待更多语音")
    except Exception as error:
        if generation == state["voiceprint_generation"]:
            state["voiceprint_role"] = "mixed"
            await send_voiceprint_status(socket, "error", profile_id=state["voiceprint_profile_id"], message=f"声纹判定失败：{error}")
    finally:
        state["voiceprint_pending"] = False
        state["voiceprint_next_verify_at"] = time.monotonic() + VOICEPRINT_VERIFY_INTERVAL_MS / 1000


async def finalize(socket, state):
    if not state["utterance"]:
        state["is_speaking"] = False
        state["speech_started_at"] = 0.0
        return
    min_voiced_samples = int(state["audio_fs"] * MIN_VOICED_UTTERANCE_MS / 1000)
    if state["voiced_samples"] < min_voiced_samples:
        # Do not send clicks and very short noise bursts to the expensive
        # offline correction model. Reset the streaming cache so the next
        # real utterance starts cleanly.
        state["cache"] = {}
        state["is_speaking"] = False
        state["speech_started_at"] = 0.0
        state["online_buffer"].clear()
        state["utterance"].clear()
        state["online_parts"].clear()
        state["voiced_samples"] = 0
        state["voiceprint_generation"] += 1
        state["voiceprint_role"] = "mixed"
        state["voiceprint_score"] = None
        return
    latency_ms = speech_latency_ms(state)
    if state["streaming_enabled"] and state["online_buffer"]:
        tail = bytes(state["online_buffer"])
        state["online_buffer"].clear()
        try:
            text = await asyncio.to_thread(recognize_online, tail, state, True)
            if text:
                state["online_parts"].append(text)
        except Exception:
            pass
    audio = bytes(state["utterance"])
    correction_failed = False
    try:
        final_text = await asyncio.to_thread(recognize_offline, audio, state["hotwords"])
    except Exception as error:
        correction_failed = True
        final_text = "".join(state["online_parts"])
        await send_json(socket, {"error": f"Final correction failed: {error}"})
    if final_text:
        await send_json(socket, {
            "mode": "2pass-offline",
            "text": final_text,
            "wav_name": state["wav_name"],
            "is_final": True,
            "latency_ms": latency_ms,
            "audio_duration_ms": round(len(audio) / 2 / state["audio_fs"] * 1000),
            "voiced_duration_ms": round(state["voiced_samples"] / state["audio_fs"] * 1000),
            "correction_failed": correction_failed,
            **voiceprint_result(state),
        })
    state["cache"] = {}
    state["is_speaking"] = False
    state["speech_started_at"] = 0.0
    state["online_buffer"].clear()
    state["utterance"].clear()
    state["online_parts"].clear()
    state["voiced_samples"] = 0
    state["voiceprint_generation"] += 1
    state["voiceprint_role"] = "mixed"
    state["voiceprint_score"] = None


async def handle_audio(socket, state, frame):
    now = time.monotonic()
    rms = pcm_rms(frame)
    if not state["is_speaking"]:
        # Static thresholds miss quiet meeting audio and create repeated
        # "empty speech" segments. Keep a bounded, per-stream noise floor.
        state["noise_floor"] = state["noise_floor"] * 0.96 + min(rms, 220.0) * 0.04
    threshold = max(state["energy_threshold"], min(240.0, state["noise_floor"] * 3.0))
    voiced = rms >= threshold
    state["last_rms"] = rms
    state["last_threshold"] = threshold
    state["last_voiced"] = voiced
    state["frames"] += 1
    if voiced:
        state["voiced_frames"] += 1
    if voiced and not state["is_speaking"]:
        state["is_speaking"] = True
        state["last_voice"] = now
        state["speech_started_at"] = now
        state["voiceprint_generation"] += 1
        state["voiceprint_role"] = "mixed"
        state["voiceprint_score"] = None
        for buffered in state["prebuffer"]:
            state["utterance"].extend(buffered)
            if state["streaming_enabled"]:
                state["online_buffer"].extend(buffered)
        state["prebuffer"].clear()
    if not state["is_speaking"]:
        state["prebuffer"].append(frame)
        await maybe_send_diagnostic(socket, state, now)
        return
    state["utterance"].extend(frame)
    if state["streaming_enabled"]:
        state["online_buffer"].extend(frame)
    if voiced:
        state["last_voice"] = now
        state["voiced_samples"] += len(frame) // 2

    # Do not make transcription wait for voiceprint inference. Once we have a
    # 1.2-second voiced window, scoring runs on its own model/lock. Until it
    # is confident the renderer keeps the phone text unassigned and will not
    # auto-trigger an answer.
    voiceprint_window = int(state["audio_fs"] * 2 * VOICEPRINT_VERIFY_WINDOW_MS / 1000)
    if (state["voiceprint_profile_id"] and not state["voiceprint_pending"]
            and now >= state["voiceprint_next_verify_at"]
            and len(state["utterance"]) >= voiceprint_window):
        state["voiceprint_pending"] = True
        generation = state["voiceprint_generation"]
        snapshot = bytes(state["utterance"][-voiceprint_window:])
        asyncio.create_task(classify_voiceprint(socket, state, snapshot, generation))

    chunk_ms = 60 * state["chunk_size"][1]
    chunk_bytes = int(state["audio_fs"] * 2 * chunk_ms / 1000)
    while state["streaming_enabled"] and len(state["online_buffer"]) >= chunk_bytes:
        chunk = bytes(state["online_buffer"][:chunk_bytes])
        del state["online_buffer"][:chunk_bytes]
        text = await asyncio.to_thread(recognize_online, chunk, state, False)
        if text:
            state["online_parts"].append(text)
            await send_json(socket, {
                "mode": "2pass-online",
                "text": text,
                "wav_name": state["wav_name"],
                "is_final": False,
                "latency_ms": speech_latency_ms(state),
                **voiceprint_result(state),
            })

    if not voiced and state["last_voice"] and (now - state["last_voice"]) * 1000 >= state["silence_ms"]:
        await finalize(socket, state)
    await maybe_send_diagnostic(socket, state, now)


async def handler(socket):
    state = new_state()
    try:
        async for message in socket:
            if isinstance(message, str):
                config = json.loads(message)
                voiceprint = config.get("voiceprint")
                if isinstance(voiceprint, dict):
                    operation = str(voiceprint.get("operation", "")).strip().lower()
                    profile_id = str(voiceprint.get("profile_id", "")).strip()
                    if operation == "enroll":
                        if not profile_id:
                            await send_voiceprint_status(socket, "error", message="声纹注册缺少会话标识")
                        else:
                            state["voiceprint_operation"] = "enroll"
                            state["voiceprint_profile_id"] = profile_id
                            state["voiceprint_buffer"].clear()
                            state["voiceprint_collected_ms"] = 0
                            state["voiceprint_last_status_at"] = 0.0
                            await send_voiceprint_status(socket, "recording", profile_id=profile_id,
                                collected_ms=0, required_ms=VOICEPRINT_MIN_ENROLL_MS,
                                message="请在安静环境下连续朗读，正在仅本地采样。")
                        continue
                    if operation == "complete":
                        if state["voiceprint_operation"] == "enroll":
                            await complete_voiceprint_enrollment(socket, state)
                        continue
                    if operation == "verify":
                        if not profile_id or profile_id not in voiceprint_profiles:
                            await send_voiceprint_status(socket, "missing", profile_id=profile_id,
                                message="本机声纹资料不存在或服务已重启，请重新注册。")
                        else:
                            state["voiceprint_profile_id"] = profile_id
                            state["voiceprint_role"] = "mixed"
                            state["voiceprint_score"] = None
                            state["voiceprint_next_verify_at"] = 0.0
                            await send_voiceprint_status(socket, "ready", profile_id=profile_id,
                                model="ERes2NetV2", message="声纹验证已就绪，正在等待有效语音。")
                    if operation == "clear":
                        if profile_id:
                            voiceprint_profiles.pop(profile_id, None)
                        if state["voiceprint_profile_id"] == profile_id:
                            state["voiceprint_profile_id"] = ""
                            state["voiceprint_role"] = "mixed"
                            state["voiceprint_score"] = None
                        await send_voiceprint_status(socket, "cleared", profile_id=profile_id,
                            message="本次面试的本机声纹资料已清除。")
                        continue
                    if operation == "prepare":
                        await send_voiceprint_status(socket, "analyzing",
                            message="正在后台预热本地声纹模型；不会阻塞实时转写。")
                        try:
                            await asyncio.to_thread(get_voiceprint_model)
                            await send_voiceprint_status(socket, "ready", model="ERes2NetV2",
                                message="本地声纹模型已预热，注册时无需再次加载。")
                        except Exception as error:
                            await send_voiceprint_status(socket, "error", message=f"声纹模型预热失败：{error}")
                        continue
                if "chunk_size" in config:
                    state["chunk_size"] = [int(item) for item in config["chunk_size"]]
                state["chunk_interval"] = int(config.get("chunk_interval", state["chunk_interval"]))
                state["audio_fs"] = int(config.get("audio_fs", state["audio_fs"]))
                state["encoder_chunk_look_back"] = int(config.get("encoder_chunk_look_back", state["encoder_chunk_look_back"]))
                state["decoder_chunk_look_back"] = int(config.get("decoder_chunk_look_back", state["decoder_chunk_look_back"]))
                state["hotwords"] = config.get("hotwords", state["hotwords"])
                state["wav_name"] = config.get("wav_name", state["wav_name"])
                state["streaming_enabled"] = bool(config.get("streaming", state["streaming_enabled"]))
                state["diagnostics"] = bool(config.get("diagnostics", state["diagnostics"]))
                if config.get("is_speaking") is False:
                    await finalize(socket, state)
                if state["diagnostics"]:
                    state["last_diagnostic_at"] = 0.0
                    await maybe_send_diagnostic(socket, state, time.monotonic())
                continue
            if state["voiceprint_operation"] == "enroll":
                await handle_voiceprint_enrollment(socket, state, bytes(message))
            else:
                await handle_audio(socket, state, bytes(message))
    except ConnectionClosed:
        pass
    except Exception as error:
        try:
            await send_json(socket, {"error": str(error)})
        except Exception:
            pass


async def main():
    async with websockets.serve(handler, args.host, args.port, subprotocols=["binary"], ping_interval=20, max_size=None):
        print(f"FunASR WebSocket ready at ws://{args.host}:{args.port}", flush=True)
        await asyncio.Future()


if __name__ == "__main__":
    if args.prepare_only:
        print("FunASR models are ready.", flush=True)
    else:
        try:
            asyncio.run(main())
        except KeyboardInterrupt:
            print("FunASR WebSocket stopped.", flush=True)
