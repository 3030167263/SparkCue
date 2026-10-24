#!/usr/bin/env python3
"""Measure real-time FunASR latency over repeated audio streams."""

import argparse
import asyncio
import importlib.util
import json
import math
from pathlib import Path

spec = importlib.util.spec_from_file_location("funasr_smoke_client", Path(__file__).with_name("funasr-smoke-client.py"))
if spec is None or spec.loader is None:
    raise RuntimeError("FunASR smoke client is unavailable")
client = importlib.util.module_from_spec(spec)
spec.loader.exec_module(client)


def percentile(values: list[float], fraction: float) -> float | None:
    if not values:
        return None
    ordered = sorted(values)
    return round(ordered[math.ceil(len(ordered) * fraction) - 1], 3)


def summarize(samples: list[dict]) -> dict:
    first = [float(item["first_partial_after_voice_seconds"]) for item in samples if item["first_partial_after_voice_seconds"] is not None]
    lag = [float(item["final_lag_seconds"]) for item in samples if item["final_lag_seconds"] is not None]
    voiced_lag = [float(item["final_after_voice_end_seconds"]) for item in samples if item.get("final_after_voice_end_seconds") is not None]
    complete = bool(samples) and len(first) == len(lag) == len(samples) and all(item.get("completion_acknowledged") for item in samples)
    sender_drift = [float(item["sender_duration_drift_seconds"]) for item in samples if item.get("sender_duration_drift_seconds") is not None]
    lateness = [float(item["send_lateness_max_ms"]) for item in samples if item.get("send_lateness_max_ms") is not None]
    return {
        "runs": len(samples),
        "first_partial_measured_runs": len(first),
        "missing_first_partial_runs": len(samples) - len(first),
        "measurement_complete": complete,
        "first_partial_after_voice_p50_seconds": percentile(first, 0.50),
        "first_partial_after_voice_p95_seconds": percentile(first, 0.95),
        "final_lag_p95_seconds": percentile(lag, 0.95),
        "final_after_voice_end_p95_seconds": percentile(voiced_lag, 0.95),
        "distinct_final_texts": len({item["final_text"] for item in samples}),
        "pacing_modes": sorted({item.get("pacing", "legacy-relative-sleep") for item in samples}),
        "sender_duration_drift_p95_seconds": percentile(sender_drift, .95),
        "send_lateness_max_ms": max(lateness) if lateness else None,
    }


async def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("audio")
    parser.add_argument("--endpoint", default="ws://127.0.0.1:10095")
    parser.add_argument("--runs", type=int, default=10)
    parser.add_argument("--timeout", type=float, default=90)
    parser.add_argument("--chunk-size", nargs=3, type=int, default=[8, 8, 4])
    parser.add_argument("--frame-ms", type=int, default=20)
    args = parser.parse_args()
    if not 1 <= args.runs <= 100:
        parser.error("--runs must be between 1 and 100")
    if any(value <= 0 for value in args.chunk_size) or not 10 <= args.frame_ms <= 300:
        parser.error("chunk sizes must be positive and frame-ms must be 10..300")

    samples = []
    for index in range(args.runs):
        result = await client.run(args.endpoint, args.audio, args.timeout, True, tuple(args.chunk_size), args.frame_ms)
        samples.append(result)
        print(json.dumps({"run": index + 1, **result}, ensure_ascii=True), flush=True)

    summary = summarize(samples)
    print(json.dumps(summary, ensure_ascii=True), flush=True)
    if not summary["measurement_complete"]:
        raise RuntimeError("Incomplete latency measurement: missing usable partial, final time, or stream acknowledgement. Do not treat the remaining samples as a passing P95.")


if __name__ == "__main__":
    asyncio.run(main())
