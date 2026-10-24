"""Exercise production scheduling functions with slow decoders and synthetic PCM.

No model download and no cloud call. This tests ordering, not recognition quality.
"""
import ast
import asyncio
from collections import deque
from pathlib import Path
import time
import math
import numpy as np

names = {"new_state", "pcm_rms", "voiceprint_result", "utterance_metadata", "speech_latency_ms",
    "online_worker", "enqueue_online", "correct_detached", "finalize", "handle_audio", "maybe_send_diagnostic"}
source = ast.parse(Path(__file__).with_name("funasr-server.py").read_text(encoding="utf-8"))
tree = ast.Module(body=[node for node in source.body if isinstance(node, (ast.FunctionDef, ast.AsyncFunctionDef)) and node.name in names], type_ignores=[])
context = {"asyncio": asyncio, "deque": deque, "time": time, "math": math, "np": np,
    "MIN_VOICED_UTTERANCE_MS": 240, "VOICEPRINT_VERIFY_WINDOW_MS": 1200,
    "RUNTIME_REVISION": "fixture", "args": type("Args", (), {"device": "cpu"})(),
    "ConnectionClosed": ConnectionError}
calls = []
def online(audio, state, final=False):
    time.sleep(.04)
    calls.append((state["utterance_id"], len(audio), final))
    return "尾" if final else "片"
def offline(audio, _hotwords):
    time.sleep(.12)
    return "完整文字"
async def send(socket, payload):
    socket.append(payload)
context.update(recognize_online=online, recognize_offline=offline, send_json=send)
exec(compile(tree, "funasr-scheduling", "exec"), context)

async def main():
    state, output = context["new_state"](), []
    state["diagnostics"] = True
    worker = asyncio.create_task(context["online_worker"](output, state["online_queue"]))
    voice = np.full(320, 1000, dtype=np.int16).tobytes()
    silence = bytes(640)
    start = time.perf_counter()
    for _ in range(2):
        for _ in range(25): await context["handle_audio"](output, state, voice)
        for _ in range(25): await context["handle_audio"](output, state, silence)
    receive_elapsed = time.perf_counter() - start
    assert receive_elapsed < .08, f"Receiver blocked on inference: {receive_elapsed}"
    assert state["received_samples"] == 32000
    assert state["online_queue"].qsize() >= 4
    await state["online_queue"].join()
    await asyncio.gather(*list(state["final_tasks"]))
    finals = [item for item in output if item.get("is_final")]
    assert len(finals) == 2 and finals[0]["utterance_id"] != finals[1]["utterance_id"]
    for final in finals:
        messages = [item for item in output if item.get("utterance_id") == final["utterance_id"] and item.get("text")]
        assert messages[-1]["is_final"] is True
        assert len([item for item in calls if item[0] == final["utterance_id"] and item[2]]) == 1
    pauses = [item for item in output if item.get("phase") == "pause"]
    assert len(pauses) == 2, "Sample-position silence must work even when sent without wall-clock waits"
    worker.cancel()
    await asyncio.gather(worker, return_exceptions=True)
    print({"passed": True, "receiveMs": round(receive_elapsed * 1000, 2), "frames": 100,
        "finals": len(finals), "paidCalls": 0, "recognitionQualityValidated": False})

asyncio.run(main())
