import argparse
import asyncio
import json
import math
import threading
import time
import uuid
from collections import deque

import numpy as np
import torch
import websockets
from funasr import AutoModel
from websockets.exceptions import ConnectionClosed


# Read by the desktop manager and emitted to the renderer diagnostics. This
# makes it obvious when an existing AppData runtime is older than the packaged
# low-latency implementation.
RUNTIME_REVISION = "2026-10-25-voiceprint-cancel-v4"
VOICEPRINT_MODEL = "iic/speech_eres2netv2_sv_zh-cn_16k-common"
VOICEPRINT_MIN_ENROLL_MS = 5000
VOICEPRINT_VERIFY_WINDOW_MS = 1200
VOICEPRINT_VERIFY_INTERVAL_MS = 650
# VAD occasionally sees a click or a burst of phone speaker noise as speech.
# Below this duration there is not enough phonetic content to recognize, so
# skipping final correction removes expensive empty decodes without discarding
# a meaningful interview utterance.
MIN_VOICED_UTTERANCE_MS = 240


class SpeakerClusters:
    """Session-local anonymous grouping. It never infers jobs or social roles."""
    def __init__(self):
        self.centers = []

    @staticmethod
    def unit(vector):
        values = [float(value) for value in vector]
        norm = math.sqrt(sum(value * value for value in values))
        if not values or not math.isfinite(norm) or norm < 1e-8:
            raise ValueError("声纹向量无效")
        return [value / norm for value in values]

    def identify(self, vector):
        vector = self.unit(vector)
        if self.centers and len(vector) != len(self.centers[0]["vector"]):
            raise ValueError("声纹向量维度发生变化，不复用旧分组")
        ranked = sorted([(sum(a * b for a, b in zip(vector, item["vector"])), index)
                         for index, item in enumerate(self.centers)], reverse=True)
        if ranked and ranked[0][0] >= 0.68:
            score, index = ranked[0]
            if len(ranked) > 1 and score - ranked[1][0] < 0.08:
                return None, score, "相近声纹或混合发言，等待身份确认"
            item = self.centers[index]
            item["count"] += 1
            # Avoid absorbing low-margin/noisy windows into established speakers.
            if score >= 0.80:
                item["vector"] = self.unit([a * 0.85 + b * 0.15 for a, b in zip(item["vector"], vector)])
            return item["id"], score, "匿名声音分组；角色需本人确认"
        if ranked and ranked[0][0] > 0.40:
            return None, ranked[0][0], "声音不足以可靠归组；可能较短、噪声或重叠"
        if len(self.centers) >= 24:
            return None, None, "匿名声音分组达到本场上限，请合并误拆分组"
        identity = "speaker-" + str(len(self.centers) + 1)
        self.centers.append({"id": identity, "vector": vector, "count": 1})
        return identity, ranked[0][0] if ranked else None, "新匿名发言者；角色需本人确认"


group_rooms = {}


def acquire_group_room(session_id):
    room = group_rooms.setdefault(session_id, {"references": 0, "clusters": SpeakerClusters(), "generation": uuid.uuid4().hex})
    room["references"] += 1


def release_group_room(session_id):
    room = group_rooms.get(session_id)
    if room:
        room["references"] -= 1
        if room["references"] <= 0:
            room["clusters"].centers.clear()
            group_rooms.pop(session_id, None)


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
voiceprint_enrollments = {}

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
print("Loading streaming speech endpoint model...", flush=True)
endpoint_model = AutoModel(model="fsmn-vad", device="cpu", ncpu=1,
    disable_pbar=True, disable_log=True, disable_update=True)
endpoint_model_lock = threading.Lock()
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


def pcm_waveform(audio):
    # The wire protocol is mono S16LE PCM, not a file container. Passing bytes
    # lets FunASR sniff arbitrary sample values as MP3 headers on some versions.
    # An explicit waveform avoids that decode path without changing samples.
    return np.frombuffer(audio, dtype="<i2").astype(np.float32) / 32768.0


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
            result = online_model.generate(input=pcm_waveform(audio), **options)
        except Exception:
            # Some older locally cached streaming runtimes predate online
            # hotword support. Retry once without the bias instead of dropping
            # a latency-critical partial transcript.
            if "hotword" not in options:
                raise
            state["online_hotword_supported"] = False
            options.pop("hotword", None)
            print("Streaming model does not support hotwords; final correction keeps them enabled.", flush=True)
            result = online_model.generate(input=pcm_waveform(audio), **options)
    return result_text(result)


def recognize_offline(audio, hotwords):
    options = {"batch_size_s": 120}
    hotwords = normalized_hotwords(hotwords)
    if hotwords:
        options["hotword"] = hotwords
    with offline_model_lock:
        try:
            result = offline_model.generate(input=pcm_waveform(audio), **options)
        except Exception:
            # Preserve a usable final correction on legacy local runtimes even
            # if their AutoModel lacks contextual hotword decoding.
            if "hotword" not in options:
                raise
            options.pop("hotword", None)
            result = offline_model.generate(input=pcm_waveform(audio), **options)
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
        "online_queue": asyncio.Queue(),
        "decode_state": None,
        "final_tasks": set(),
        "pause_sent": False,
        "vad_queue": asyncio.Queue(),
        "vad_buffer": bytearray(),
        "endpoint_ranges": deque(maxlen=32),
        "endpoint_range": None,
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
        "received_samples": 0,
        "speech_end_sample": 0,
        "speech_start_sample": 0,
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
        "group_session": "",
        "group_closed": False,
        "group_pending": False,
        "group_tasks": set(),
        "group_next_at": 0.0,
        "group_utterance_speakers": {},
        "utterance_sequence": 0,
        "utterance_id": "",
    }


async def send_json(socket, payload):
    await socket.send(json.dumps(payload, ensure_ascii=False))


def utterance_metadata(state):
    return {"speech_end_sample": state.get("speech_end_sample", 0),
            "speech_start_sample": state.get("speech_start_sample", 0),
            "utterance_id": state["utterance_id"]}


async def online_worker(socket, queue):
    """One ordered cache writer. Receiving PCM never waits for this model."""
    while True:
        audio, decoder, metadata, is_final, completed = await queue.get()
        try:
            text = await asyncio.to_thread(recognize_online, audio, decoder, is_final)
            if text and not decoder.get("discard"):
                decoder["online_parts"].append(text)
                await send_json(socket, {"mode": "2pass-online", "text": text,
                    "is_final": False, "wav_name": decoder["wav_name"],
                    "latency_ms": speech_latency_ms(decoder), **metadata})
        except Exception as error:
            await send_json(socket, {"error": f"Streaming decode failed: {error}"})
        finally:
            if completed and not completed.done():
                completed.set_result(None)
            queue.task_done()


def recognize_endpoint(audio, cache):
    with endpoint_model_lock:
        return endpoint_model.generate(input=np.frombuffer(audio, dtype=np.int16).astype(np.float32) / 32768.0,
            cache=cache, is_final=False, chunk_size=100, max_end_silence_time=300)


async def endpoint_worker(socket, state):
    cache = {}
    while True:
        audio, sample_end = await state["vad_queue"].get()
        try:
            result = await asyncio.to_thread(recognize_endpoint, audio, cache)
            for item in result or []:
                for start, end in item.get("value", []):
                    if end >= 0:
                        # FSMN timestamps are relative to this transport, not decode completion.
                        end_sample = round(end * state["audio_fs"] / 1000)
                        matching = next((item for item in reversed(state["endpoint_ranges"]) if item["speech_start_sample"] <= end_sample), None)
                        if matching and end_sample <= sample_end:
                            await send_json(socket, {"type": "endpoint", "phase": "end", "method": "fsmn",
                                "silence_ms": max(0, round((sample_end - end_sample) * 1000 / state["audio_fs"])),
                                **matching, "speech_end_sample": end_sample})
        except Exception as error:
            await send_json(socket, {"type": "endpoint", "phase": "unavailable", "message": str(error)})
        finally:
            state["vad_queue"].task_done()


def enqueue_online(state, audio, is_final=False, completed=None):
    decoder = state["decode_state"]
    if decoder is not None:
        state["online_queue"].put_nowait((audio, decoder,
            {**voiceprint_result(state), **utterance_metadata(state)}, is_final, completed))


async def correct_detached(socket, snapshot, flushed):
    """A completed utterance owns its PCM, cache and identity while the next starts."""
    try:
        audio = bytes(snapshot["utterance"])
        failed = False
        try:
            final_text = await asyncio.to_thread(recognize_offline, audio, snapshot["hotwords"])
        except Exception as error:
            failed = True
            await send_json(socket, {"error": f"Final correction failed: {error}"})
            final_text = ""
        await flushed
        if failed:
            final_text = "".join(snapshot["decode_state"]["online_parts"])
        if final_text:
            await send_json(socket, {"mode": "2pass-offline", "text": final_text,
                "wav_name": snapshot["wav_name"], "is_final": True,
                "latency_ms": speech_latency_ms(snapshot),
                "audio_duration_ms": round(len(audio) / 2 / snapshot["audio_fs"] * 1000),
                "voiced_duration_ms": round(snapshot["voiced_samples"] / snapshot["audio_fs"] * 1000),
                "correction_failed": failed, **voiceprint_result(snapshot), **utterance_metadata(snapshot)})
            if snapshot["group_session"] and not snapshot["group_closed"]:
                schedule_group_identity(socket, snapshot, audio[-38400:], snapshot["utterance_id"])
    except ConnectionClosed:
        pass


async def classify_group_speaker(socket, state, pcm, utterance_id):
    session_id = state["group_session"]
    try:
        embedding = await asyncio.to_thread(extract_voiceprint_embedding, pcm)
        if state["group_closed"] or session_id not in group_rooms:
            return
        profile = voiceprint_profiles.get(state["voiceprint_profile_id"])
        is_self = False
        score = None
        if profile:
            score = float(np.dot(profile["embedding"], embedding))
            is_self = score >= profile["candidate_threshold"]
        if is_self:
            participant_id, message = "self", "已匹配本人声纹"
        elif profile and score > profile["interviewer_threshold"]:
            participant_id, message = None, "本人声纹区间不确定，不猜测身份"
        else:
            participant_id, score, message = group_rooms[session_id]["clusters"].identify(embedding.tolist())
            if participant_id:
                participant_id = "voice-" + group_rooms[session_id]["generation"] + "-" + participant_id
        seen = state["group_utterance_speakers"]
        prior = seen.get(utterance_id)
        if participant_id and prior and prior != participant_id:
            participant_id = None
            is_self = False
            message = "同一识别片段可能含多位发言者，请核对归属；不强行指定一人"
        elif participant_id:
            seen[utterance_id] = participant_id
            if len(seen) > 30:
                seen.pop(next(iter(seen)), None)
        await send_json(socket, {"type": "speaker-identity", "session_id": session_id,
            "utterance_id": utterance_id, "participant_id": participant_id,
            "identity_status": "confirmed" if is_self else "provisional" if participant_id else "unknown",
            "similarity": round(score, 3) if score is not None else None,
            "is_self": is_self, "message": message})
    except Exception as error:
        if not state["group_closed"]:
            try:
                await send_json(socket, {"type": "speaker-identity", "session_id": session_id,
                    "utterance_id": utterance_id, "identity_status": "unknown",
                    "message": "本场声音分组暂不可用：" + str(error)})
            except ConnectionClosed:
                pass
    finally:
        state["group_pending"] = False
        state["group_next_at"] = time.monotonic() + 0.65


def schedule_group_identity(socket, state, pcm, utterance_id):
    if state["group_pending"] or state["group_closed"] or len(pcm) < 32000:
        return
    state["group_pending"] = True
    task = asyncio.create_task(classify_group_speaker(socket, state, pcm, utterance_id))
    state["group_tasks"].add(task)
    task.add_done_callback(state["group_tasks"].discard)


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
    enrollment = {"cancelled": False}
    voiceprint_enrollments[profile_id] = enrollment
    try:
        embedding, stability, samples = await asyncio.to_thread(build_voiceprint_profile, pcm)
        if enrollment["cancelled"] or socket.close_code is not None:
            return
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
        voiceprint_enrollments.pop(profile_id, None)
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
        if state["decode_state"]:
            state["decode_state"]["discard"] = True
        state["decode_state"] = None
        state["pause_sent"] = False
        return
    snapshot = dict(state)
    snapshot["utterance"] = bytes(state["utterance"])
    flushed = asyncio.get_running_loop().create_future()
    if state["streaming_enabled"]:
        enqueue_online(state, bytes(state["online_buffer"]), True, flushed)
    else:
        flushed.set_result(None)
    task = asyncio.create_task(correct_detached(socket, snapshot, flushed))
    state["final_tasks"].add(task)
    task.add_done_callback(state["final_tasks"].discard)
    state["cache"] = {}
    state["is_speaking"] = False
    state["speech_started_at"] = 0.0
    state["online_buffer"].clear()
    state["utterance"].clear()
    state["online_parts"].clear()
    state["decode_state"] = None
    state["pause_sent"] = False
    state["voiced_samples"] = 0
    state["voiceprint_generation"] += 1
    state["voiceprint_role"] = "mixed"
    state["voiceprint_score"] = None


async def handle_audio(socket, state, frame):
    now = time.monotonic()
    # Counts all transport PCM including silence; do not reset between utterances.
    # Renderer maps this offset to capture time, independent of decoder backlog.
    state["received_samples"] = state.get("received_samples", 0) + len(frame) // 2
    if state["online_queue"].qsize() > 125 or state["vad_queue"].qsize() > 600:
        await send_json(socket, {"error": "本地解码积压超过一分钟，已停止本次连接；未静默丢弃音频，请检查运行设备后重连。"})
        await socket.close(code=1013, reason="Local decoder backlog")
        return
    state["vad_buffer"].extend(frame)
    vad_chunk_bytes = int(state["audio_fs"] * 2 / 10)
    while len(state["vad_buffer"]) >= vad_chunk_bytes:
        chunk = bytes(state["vad_buffer"][:vad_chunk_bytes])
        del state["vad_buffer"][:vad_chunk_bytes]
        state["vad_queue"].put_nowait((chunk, state["received_samples"] - len(state["vad_buffer"]) // 2))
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
        state["speech_start_sample"] = state["received_samples"] - len(frame) // 2 + 1
        state["utterance_sequence"] += 1
        state["utterance_id"] = state["wav_name"] + ":" + str(state["utterance_sequence"])
        state["endpoint_range"] = {"utterance_id": state["utterance_id"], "speech_start_sample": state["speech_start_sample"]}
        state["endpoint_ranges"].append(state["endpoint_range"])
        state["is_speaking"] = True
        state["last_voice"] = now
        state["speech_started_at"] = now
        state["decode_state"] = {**state, "cache": {}, "online_parts": []}
        state["pause_sent"] = False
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
        if state["pause_sent"]:
            await send_json(socket, {"type": "endpoint", "phase": "resumed",
                **voiceprint_result(state), **utterance_metadata(state)})
            state["pause_sent"] = False
        state["last_voice"] = now
        state["voiced_samples"] += len(frame) // 2
        state["speech_end_sample"] = state["received_samples"]
        state["endpoint_range"].update(voiceprint_result(state))

    # Do not make transcription wait for voiceprint inference. Once we have a
    # 1.2-second voiced window, scoring runs on its own model/lock. Until it
    # is confident the renderer keeps the phone text unassigned and will not
    # auto-trigger an answer.
    voiceprint_window = int(state["audio_fs"] * 2 * VOICEPRINT_VERIFY_WINDOW_MS / 1000)
    if (not state["group_session"] and state["voiceprint_profile_id"] and not state["voiceprint_pending"]
            and now >= state["voiceprint_next_verify_at"]
            and len(state["utterance"]) >= voiceprint_window):
        state["voiceprint_pending"] = True
        generation = state["voiceprint_generation"]
        snapshot = bytes(state["utterance"][-voiceprint_window:])
        asyncio.create_task(classify_voiceprint(socket, state, snapshot, generation))
    if (state["group_session"] and not state["group_pending"]
            and now >= state["group_next_at"] and len(state["utterance"]) >= 38400
            and state["voiced_samples"] >= 16000):
        schedule_group_identity(socket, state, bytes(state["utterance"][-38400:]), state["utterance_id"])

    chunk_ms = 60 * state["chunk_size"][1]
    chunk_bytes = int(state["audio_fs"] * 2 * chunk_ms / 1000)
    while state["streaming_enabled"] and len(state["online_buffer"]) >= chunk_bytes:
        chunk = bytes(state["online_buffer"][:chunk_bytes])
        del state["online_buffer"][:chunk_bytes]
        enqueue_online(state, chunk)

    # Use transported sample positions, not inference wall time, for silence.
    silence_ms = (state["received_samples"] - state["speech_end_sample"]) / state["audio_fs"] * 1000
    if not voiced and silence_ms >= 300 and not state["pause_sent"]:
        state["pause_sent"] = True
        await send_json(socket, {"type": "endpoint", "phase": "pause", "silence_ms": round(silence_ms),
            **voiceprint_result(state), **utterance_metadata(state)})
    if not voiced and silence_ms >= state["silence_ms"]:
        await finalize(socket, state)
    await maybe_send_diagnostic(socket, state, now)


async def handler(socket):
    state = new_state()
    worker = asyncio.create_task(online_worker(socket, state["online_queue"]))
    vad_worker = asyncio.create_task(endpoint_worker(socket, state))
    try:
        async for message in socket:
            if isinstance(message, str):
                config = json.loads(message)
                voiceprint = config.get("voiceprint")
                group = config.get("group_interview")
                if isinstance(group, dict) and not state["group_session"]:
                    session_id = str(group.get("session_id", "")).strip()
                    if session_id and len(session_id) <= 160:
                        state["group_session"] = session_id
                        acquire_group_room(session_id)
                        await send_json(socket, {"type": "speaker-identity", "session_id": session_id,
                            "utterance_id": "", "identity_status": "unknown", "message": "多人声音分组已启用；文字先显示，身份随后更新"})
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
                            pending = voiceprint_enrollments.get(profile_id)
                            if pending:
                                pending["cancelled"] = True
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
                    # Explicit stop/pause acknowledgement must follow all final results.
                    # Natural silence never waits here and reception keeps running.
                    await state["online_queue"].join()
                    if state["final_tasks"]:
                        await asyncio.gather(*list(state["final_tasks"]))
                if config.get("flush_online") is True and state["decode_state"] is not None:
                    # Explicit user fallback closes only this fragment. New audio starts a fresh one.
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
    finally:
        state["group_closed"] = True
        worker.cancel()
        vad_worker.cancel()
        for task in list(state["final_tasks"]):
            task.cancel()
        await asyncio.gather(worker, vad_worker, *state["final_tasks"], return_exceptions=True)
        for task in list(state["group_tasks"]):
            task.cancel()
        if state["group_session"]:
            release_group_room(state["group_session"])


async def main():
    print("Warming streaming inference kernels...", flush=True)
    # Private caches and synthetic silence. Nothing becomes user text or speaker data.
    warm = new_state()
    chunk = bytes(int(warm["audio_fs"] * 2 * .48))
    await asyncio.to_thread(recognize_online, chunk, warm, False)
    await asyncio.to_thread(recognize_online, chunk, warm, True)
    await asyncio.to_thread(recognize_endpoint, bytes(3200), {})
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
