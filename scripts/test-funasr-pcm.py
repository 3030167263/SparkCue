"""Verify raw PCM cannot enter FunASR's file-container sniffing path."""
import ast
from pathlib import Path
import threading
import numpy as np

names = {"pcm_waveform", "recognize_online", "recognize_offline", "normalized_hotwords", "result_text"}
source = ast.parse(Path(__file__).with_name("funasr-server.py").read_text(encoding="utf-8"))
tree = ast.Module(body=[node for node in source.body if isinstance(node, ast.FunctionDef) and node.name in names], type_ignores=[])
seen = []
class Model:
    def generate(self, *, input, **options):
        assert isinstance(input, np.ndarray) and input.dtype == np.float32
        seen.append(input.copy())
        return [{"text": "正确文字"}]
context = {"np": np, "online_model": Model(), "offline_model": Model(),
           "online_model_lock": threading.Lock(), "offline_model_lock": threading.Lock()}
exec(compile(tree, "funasr-pcm", "exec"), context)
# This byte prefix can look like an MPEG frame sync to a container sniffer.
pcm = bytes.fromhex("fffbffff00000080ff7f0100")
expected = np.frombuffer(pcm, dtype="<i2").astype(np.float32) / 32768.0
state = {"cache": {}, "chunk_size": [8, 8, 4], "encoder_chunk_look_back": 4, "decoder_chunk_look_back": 1}
assert context["recognize_online"](pcm, state) == "正确文字"
assert context["recognize_offline"](pcm, "") == "正确文字"
for actual in seen: np.testing.assert_array_equal(actual, expected)
assert context["pcm_waveform"](b"").size == 0
print({"passed": True, "samplesPreserved": True, "paidCalls": 0})
