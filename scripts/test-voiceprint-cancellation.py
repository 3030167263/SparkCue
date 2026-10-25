"""Run the production enrollment coroutine without loading speech models."""
import ast
import asyncio
from pathlib import Path
import threading
import unittest

source = ast.parse(Path(__file__).with_name("funasr-server.py").read_text(encoding="utf-8"))
coroutine = next(node for node in source.body if isinstance(node, ast.AsyncFunctionDef) and node.name == "complete_voiceprint_enrollment")


class EnrollmentCancellation(unittest.IsolatedAsyncioTestCase):
    async def run_enrollment(self, cancel=False, disconnected=False):
        started, release = threading.Event(), threading.Event()
        events = []

        def extract(_pcm):
            started.set()
            release.wait(3)
            return [1.0], .9, 3

        async def send(_socket, status, **_kwargs):
            events.append(status)

        scope = {"asyncio": asyncio, "VOICEPRINT_MIN_ENROLL_MS": 5000, "voiceprint_enrollments": {}, "voiceprint_profiles": {}, "build_voiceprint_profile": extract, "send_voiceprint_status": send, "voiceprint_thresholds": lambda stability: (.7, .4)}
        exec(compile(ast.Module(body=[coroutine], type_ignores=[]), "production-enrollment", "exec"), scope)
        state = {"voiceprint_profile_id": "test", "voiceprint_buffer": bytearray(160000), "voiceprint_collected_ms": 5000, "voiceprint_operation": "enroll"}
        socket = type("Socket", (), {"close_code": 1000 if disconnected else None})()
        task = asyncio.create_task(scope["complete_voiceprint_enrollment"](socket, state))
        await asyncio.to_thread(started.wait, 3)
        if cancel:
            scope["voiceprint_enrollments"]["test"]["cancelled"] = True
        release.set()
        await task
        self.assertEqual(scope["voiceprint_enrollments"], {})
        self.assertEqual(state["voiceprint_buffer"], bytearray())
        return scope["voiceprint_profiles"], events

    async def test_cancelled_inference_cannot_recreate_a_cleared_profile(self):
        profiles, events = await self.run_enrollment(cancel=True)
        self.assertEqual(profiles, {})
        self.assertNotIn("enrolled", events)

    async def test_disconnected_enrollment_does_not_leave_a_profile(self):
        profiles, _ = await self.run_enrollment(disconnected=True)
        self.assertEqual(profiles, {})

    async def test_successful_enrollment_still_creates_profile(self):
        profiles, events = await self.run_enrollment()
        self.assertIn("test", profiles)
        self.assertIn("enrolled", events)


if __name__ == "__main__":
    unittest.main()
