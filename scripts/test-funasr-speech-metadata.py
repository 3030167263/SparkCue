"""Exercise the real finalize implementation without loading torch or ASR models.

Only PCM metadata and correction-failure labeling are under test. This is not
speech-quality or physical-microphone evidence and never starts/downloads ASR.
"""
import ast
import asyncio
from collections import defaultdict, deque
from pathlib import Path
import unittest


SOURCE = Path(__file__).with_name("funasr-server.py")
TREE = ast.parse(SOURCE.read_text(encoding="utf-8"), filename=str(SOURCE))
FINALIZE = next(node for node in TREE.body if isinstance(node, ast.AsyncFunctionDef) and node.name == "finalize")


class FinalizeMetadataTest(unittest.IsolatedAsyncioTestCase):
    async def test_endpoint_offsets_count_silence_and_do_not_use_processing_clock(self):
        names = {"new_state", "handle_audio", "utterance_metadata"}
        nodes = [node for node in TREE.body if isinstance(node, (ast.FunctionDef, ast.AsyncFunctionDef)) and node.name in names]
        async def noop(*_args):
            pass
        class Clock:
            now = 100
            @classmethod
            def monotonic(cls):
                cls.now += 5  # Simulate arbitrarily slow inference/callback delivery.
                return cls.now
        namespace = {"deque": deque, "time": Clock, "pcm_rms": lambda frame: 500 if frame[0] else 0,
                     "maybe_send_diagnostic": noop, "finalize": noop, "VOICEPRINT_VERIFY_WINDOW_MS": 1200}
        exec(compile(ast.Module(body=nodes, type_ignores=[]), str(SOURCE), "exec"), namespace)
        state = namespace["new_state"]()
        state["streaming_enabled"] = False
        await namespace["handle_audio"](None, state, bytes(2048))
        await namespace["handle_audio"](None, state, bytes([1]) * 2048)
        self.assertEqual(namespace["utterance_metadata"](state)["speech_end_sample"], 2048)
        self.assertEqual(namespace["utterance_metadata"](state)["speech_start_sample"], 1025)
        await namespace["handle_audio"](None, state, bytes(2048))
        self.assertEqual(state["received_samples"], 3072)
        self.assertEqual(namespace["utterance_metadata"](state)["speech_end_sample"], 2048)
        state["is_speaking"] = False
        await namespace["handle_audio"](None, state, bytes([1]) * 2048)
        self.assertEqual(namespace["utterance_metadata"](state)["speech_end_sample"], 4096)

    async def run_finalize(self, fail=False):
        output = []

        async def send_json(_socket, value):
            output.append(value)

        def recognize_offline(_audio, _hotwords):
            if fail:
                raise RuntimeError("offline fixture failure")
            return "这是一段有效的本人表达。"

        namespace = {
            "asyncio": asyncio,
            "MIN_VOICED_UTTERANCE_MS": 200,
            "speech_latency_ms": lambda _state: 5000,
            "recognize_offline": recognize_offline,
            "voiceprint_result": lambda _state: {},
            "utterance_metadata": lambda _state: {},
            "send_json": send_json,
        }
        exec(compile(ast.Module(body=[FINALIZE], type_ignores=[]), str(SOURCE), "exec"), namespace)
        state = defaultdict(lambda: 0, {
            "utterance": bytearray(32000),
            "audio_fs": 16000,
            "voiced_samples": 12000,
            "streaming_enabled": False,
            "online_buffer": bytearray(),
            "online_parts": ["这是一段未完成最终校正的文字。"],
            "hotwords": "",
            "wav_name": "fixture",
        })
        await namespace["finalize"](None, state)
        return output, state

    async def test_pcm_counts_not_asr_latency_define_rhythm(self):
        output, state = await self.run_finalize()
        final = next(item for item in output if item.get("is_final"))
        self.assertEqual(final["latency_ms"], 5000)
        self.assertEqual(final["audio_duration_ms"], 1000)
        self.assertEqual(final["voiced_duration_ms"], 750)
        self.assertFalse(final["correction_failed"])
        self.assertFalse(state["utterance"])
        self.assertEqual(state["voiced_samples"], 0)

    async def test_failed_correction_keeps_text_but_marks_it_unfit_for_learning(self):
        output, _state = await self.run_finalize(True)
        self.assertTrue(any(item.get("error") for item in output))
        final = next(item for item in output if item.get("is_final"))
        self.assertTrue(final["correction_failed"])
        self.assertEqual(final["text"], "这是一段未完成最终校正的文字。")
        self.assertEqual(final["audio_duration_ms"], 1000)


if __name__ == "__main__":
    unittest.main()
