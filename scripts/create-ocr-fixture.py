#!/usr/bin/env python3
"""Create deterministic local OCR smoke-test fixtures."""

import argparse
from pathlib import Path

from PIL import Image, ImageDraw, ImageFont


def main() -> int:
    parser = argparse.ArgumentParser()
    parser.add_argument("output_directory")
    args = parser.parse_args()
    output = Path(args.output_directory)
    output.mkdir(parents=True, exist_ok=True)

    image = Image.new("RGB", (1500, 720), "white")
    draw = ImageDraw.Draw(image)
    title = ImageFont.truetype(r"C:\Windows\Fonts\msyhbd.ttc", 66)
    body = ImageFont.truetype(r"C:\Windows\Fonts\msyh.ttc", 46)
    draw.text((90, 70), "求职者简历", fill="black", font=title)
    draw.text((90, 190), "姓名：张三", fill="black", font=body)
    draw.text((90, 285), "项目经历：实时语音面试助手", fill="black", font=body)
    draw.text((90, 380), "Built a low-latency ASR pipeline", fill="black", font=body)
    draw.text((90, 475), "识别目标：首段延迟控制在一秒以内", fill="black", font=body)
    draw.text((90, 570), "技术栈：Electron / TypeScript / WebSocket", fill="black", font=body)

    image.save(output / "ocr-fixture.png")
    image.save(output / "ocr-fixture.jpg", "JPEG", quality=94)
    image.save(output / "ocr-fixture-scanned.pdf", "PDF", resolution=150.0)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
