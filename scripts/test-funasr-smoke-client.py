"""Test the measurement client against a controlled transport (not ASR proof)."""
import asyncio
import importlib.util
import json
import tempfile
import unittest
import wave
from pathlib import Path

import websockets

spec = importlib.util.spec_from_file_location("smoke_client", Path(__file__).with_name("funasr-smoke-client.py"))
client = importlib.util.module_from_spec(spec)
spec.loader.exec_module(client)
benchmark_spec = importlib.util.spec_from_file_location("latency_benchmark", Path(__file__).with_name("funasr-latency-benchmark.py"))
benchmark = importlib.util.module_from_spec(benchmark_spec)
benchmark_spec.loader.exec_module(benchmark)


class SummaryTests(unittest.TestCase):
    def test_missing_partial_is_not_silently_dropped_from_acceptance(self):
        sample = {"first_partial_after_voice_seconds": .8, "final_lag_seconds": .5,
                  "completion_acknowledged": True, "final_text": "测试"}
        samples = [dict(sample) for _ in range(10)]
        samples[-1]["first_partial_after_voice_seconds"] = None
        result = benchmark.summarize(samples)
        self.assertFalse(result["measurement_complete"])
        self.assertEqual(result["missing_first_partial_runs"], 1)
        self.assertEqual(result["first_partial_measured_runs"], 9)

    def test_complete_samples_keep_nearest_rank_p95(self):
        result = benchmark.summarize([
            {"first_partial_after_voice_seconds": value, "final_lag_seconds": .5,
             "completion_acknowledged": True, "final_text": "测试"}
            for value in [.8, .9, 1.2]
        ])
        self.assertTrue(result["measurement_complete"])
        self.assertEqual(result["first_partial_after_voice_p95_seconds"], 1.2)

    def test_summary_keeps_sender_delay_separate_from_raw_asr_latency(self):
        result = benchmark.summarize([{
            "first_partial_after_voice_seconds": 1.060, "final_lag_seconds": .339,
            "completion_acknowledged": True, "final_text": "测试",
            "pacing": "absolute-frame-end-deadline", "sender_duration_drift_seconds": .012,
            "send_lateness_max_ms": 27.929
        }])
        self.assertEqual(result["first_partial_after_voice_p95_seconds"], 1.060)
        self.assertEqual(result["sender_duration_drift_p95_seconds"], .012)
        self.assertEqual(result["send_lateness_max_ms"], 27.929)
        self.assertEqual(result["pacing_modes"], ["absolute-frame-end-deadline"])


class PacingTests(unittest.IsolatedAsyncioTestCase):
    async def test_timer_rounding_does_not_accumulate_per_frame(self):
        now = 0.0
        async def sleep(seconds):
            nonlocal now
            now += max(.032, seconds)
        lateness = []
        for index in range(1, 101):
            lateness.append(await client.wait_for_frame_deadline(index * .02, clock=lambda: now, sleep=sleep))
        self.assertLessEqual(now, 2.032)
        self.assertLessEqual(max(lateness), .032)
        self.assertGreater(now, 2.0)  # Actual timer overhead remains visible.

    async def test_send_overhead_is_not_added_to_every_deadline(self):
        now = 0.0
        async def sleep(seconds):
            nonlocal now
            now += seconds
        for index in range(1, 101):
            await client.wait_for_frame_deadline(index * .02, clock=lambda: now, sleep=sleep)
            now += .005  # Simulated socket send cost.
        self.assertAlmostEqual(now, 2.005)

    async def test_early_timer_wakeup_is_rechecked(self):
        now = 0.0
        calls = 0
        async def sleep(seconds):
            nonlocal now, calls
            calls += 1
            now += seconds / 2 if calls == 1 else seconds
        self.assertEqual(await client.wait_for_frame_deadline(.02, clock=lambda: now, sleep=sleep), 0)
        self.assertEqual(calls, 2)

    async def test_late_frame_reports_delay_without_extra_sleep(self):
        async def sleep(seconds):
            self.fail("An overdue frame must not wait again.")
        lateness = await client.wait_for_frame_deadline(.02, clock=lambda: .05, sleep=sleep)
        self.assertAlmostEqual(lateness, .03)


class CompletionTests(unittest.IsolatedAsyncioTestCase):
    async def asyncSetUp(self):
        self.temp = tempfile.TemporaryDirectory(prefix="sparkcue-smoke-client-unit-")
        self.audio = Path(self.temp.name) / "sample.wav"
        with wave.open(str(self.audio), "wb") as output:
            output.setnchannels(1)
            output.setsampwidth(2)
            output.setframerate(16000)
            output.writeframes(b"\x10\x01" * 640)
        self.frames = 0
        self.finished = False
        self.received_audio = b""

    async def asyncTearDown(self):
        self.temp.cleanup()

    async def run_case(self, *, delay=0, acknowledge=True, wrong_count=False, fail=False, close=False, empty=False, invalid_partials=False, timeout=5, realtime=False):
        async def handler(socket):
            frames = 0
            try:
                async for payload in socket:
                    if isinstance(payload, bytes):
                        frames += 1
                        self.received_audio += payload
                        if frames == 1:
                            await socket.send(json.dumps({"mode": "2pass-online", "text": ""}))
                            if invalid_partials:
                                for invalid in [None, {"text": "对象不能作为识别文字"}, "?。!"]:
                                    await socket.send(json.dumps({"mode": "2pass-online", "text": invalid}))
                            else:
                                await socket.send(json.dumps({"mode": "2pass-online", "text": "有效"}))
                            if not empty:
                                await socket.send(json.dumps({"mode": "2pass-offline", "text": "前段", "is_final": True}))
                        continue
                    config = json.loads(payload)
                    if config.get("is_speaking") is False:
                        self.frames = frames
                        self.assertTrue(config["diagnostics"])
                        if close:
                            await socket.close()
                            return
                        if fail:
                            await socket.send(json.dumps({"error": "final correction failed"}))
                            return
                        await asyncio.sleep(delay)
                        if not empty:
                            await socket.send(json.dumps({"mode": "2pass-offline", "text": "尾段", "is_final": True}))
                        if acknowledge:
                            await socket.send(json.dumps({"type": "diagnostic", "frames": frames + (1 if wrong_count else 0), "speech_ms": 0}))
                        self.finished = True
            except websockets.exceptions.ConnectionClosed:
                pass
        async with websockets.serve(handler, "127.0.0.1", 0) as server:
            port = server.sockets[0].getsockname()[1]
            return await client.run(f"ws://127.0.0.1:{port}", str(self.audio), timeout, realtime)

    async def test_realtime_pacing_preserves_every_audio_byte_and_reports_actual_send_time(self):
        result = await self.run_case(realtime=True)
        pcm, _ = client.read_pcm(str(self.audio))
        self.assertEqual(self.received_audio, pcm)
        self.assertEqual(result["pacing"], "absolute-frame-end-deadline")
        self.assertGreaterEqual(result["sender_duration_seconds"], result["audio_duration_seconds"])
        self.assertGreaterEqual(result["sender_duration_drift_seconds"], 0)
        self.assertGreaterEqual(result["send_lateness_max_ms"], result["send_lateness_p95_ms"])

    async def test_delayed_tail_beyond_two_seconds_is_not_lost(self):
        result = await self.run_case(delay=2.2)
        self.assertEqual(result["final_text"], "前段尾段")
        self.assertEqual(result["final_segment_count"], 2)
        self.assertTrue(result["completion_acknowledged"])
        self.assertEqual(result["audio_frames"], self.frames)
        self.assertGreaterEqual(result["final_seconds"], 2.2)
        self.assertIsNotNone(result["first_partial_seconds"])

    async def test_missing_ack_times_out_not_false_success(self):
        with self.assertRaises(TimeoutError):
            await self.run_case(acknowledge=False, timeout=.2)

    async def test_wrong_frame_count_does_not_confirm_completion(self):
        with self.assertRaises(TimeoutError):
            await self.run_case(wrong_count=True, timeout=.2)

    async def test_error_does_not_accept_earlier_final(self):
        with self.assertRaisesRegex(RuntimeError, "final correction failed"):
            await self.run_case(fail=True)

    async def test_early_close_does_not_accept_earlier_final(self):
        with self.assertRaisesRegex(RuntimeError, "before acknowledging"):
            await self.run_case(close=True)

    async def test_ack_without_final_text_is_not_success(self):
        with self.assertRaisesRegex(RuntimeError, "non-empty final transcript"):
            await self.run_case(empty=True)

    async def test_non_text_or_punctuation_is_not_first_usable_partial(self):
        result = await self.run_case(invalid_partials=True)
        self.assertIsNone(result["first_partial_seconds"])
        self.assertEqual(result["final_text"], "前段尾段")

    async def test_invalid_parameters_rejected_before_network(self):
        with self.assertRaises(ValueError):
            await client.run("ws://127.0.0.1:1", str(self.audio), 1, False, frame_ms=0)


if __name__ == "__main__":
    unittest.main(verbosity=2)
