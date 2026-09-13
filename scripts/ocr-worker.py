#!/usr/bin/env python3
"""Local PP-OCRv5 mobile worker used by Interview Copilot."""

import argparse
import json
import os
import sys
from pathlib import Path

os.environ.setdefault("PADDLE_PDX_DISABLE_MODEL_SOURCE_CHECK", "True")
os.environ.setdefault("DISABLE_AUTO_LOGGING_CONFIG", "1")

import numpy as np
import pypdfium2 as pdfium
from PIL import Image
from paddleocr import PaddleOCR


PROTOCOL_PREFIX = "OCR_JSON:"


def emit(payload: dict) -> None:
    print(PROTOCOL_PREFIX + json.dumps(payload, ensure_ascii=False), flush=True)


def create_pipeline() -> PaddleOCR:
    return PaddleOCR(
        text_detection_model_name="PP-OCRv5_mobile_det",
        text_recognition_model_name="PP-OCRv5_mobile_rec",
        use_doc_orientation_classify=False,
        use_doc_unwarping=False,
        use_textline_orientation=False,
        device="cpu",
        engine="paddle",
        enable_mkldnn=False,
        cpu_threads=4,
    )


def result_payload(result) -> dict:
    try:
        texts = list(result["rec_texts"])
        scores = list(result["rec_scores"])
        boxes = result["rec_boxes"]
        return {"texts": texts, "scores": scores, "boxes": boxes}
    except Exception:
        value = getattr(result, "json", {})
        if callable(value):
            value = value()
        if isinstance(value, dict) and isinstance(value.get("res"), dict):
            value = value["res"]
        if not isinstance(value, dict):
            return {"texts": [], "scores": [], "boxes": []}
        return {
            "texts": list(value.get("rec_texts", [])),
            "scores": list(value.get("rec_scores", [])),
            "boxes": value.get("rec_boxes", []),
        }


def ordered_text(payload: dict) -> tuple[str, float]:
    texts = payload["texts"]
    scores = payload["scores"]
    boxes = payload["boxes"]
    rows = []
    for index, text in enumerate(texts):
        normalized = str(text).strip()
        if not normalized:
            continue
        score = float(scores[index]) if index < len(scores) else 0.0
        box = boxes[index].tolist() if index < len(boxes) and hasattr(boxes[index], "tolist") else (boxes[index] if index < len(boxes) else [0, index * 20, 0, index * 20 + 10])
        if len(box) >= 4 and not isinstance(box[0], list):
            left, top, right, bottom = [float(item) for item in box[:4]]
        else:
            points = box if isinstance(box, list) else []
            xs = [float(point[0]) for point in points if isinstance(point, list) and len(point) >= 2]
            ys = [float(point[1]) for point in points if isinstance(point, list) and len(point) >= 2]
            left, top = (min(xs), min(ys)) if xs and ys else (0.0, float(index * 20))
            right, bottom = (max(xs), max(ys)) if xs and ys else (0.0, float(index * 20 + 10))
        rows.append({"text": normalized, "score": score, "left": left, "top": top, "height": max(1.0, bottom - top)})

    rows.sort(key=lambda row: (round(row["top"] / max(8.0, row["height"] * 0.7)), row["left"]))
    heights = sorted(row["height"] for row in rows)
    median_height = heights[len(heights) // 2] if heights else 12.0
    lines = []
    previous_top = None
    for row in rows:
        if previous_top is not None and row["top"] - previous_top > median_height * 1.8:
            lines.append("")
        lines.append(row["text"])
        previous_top = row["top"]
    confidence = sum(row["score"] for row in rows) / len(rows) if rows else 0.0
    return "\n".join(lines).strip(), confidence


def render_pdf_page(document: pdfium.PdfDocument, page_number: int) -> Image.Image:
    page = document[page_number - 1]
    bitmap = page.render(scale=2.2)
    image = bitmap.to_pil().convert("RGB")
    bitmap.close()
    page.close()
    return image


def recognize_page(pipeline: PaddleOCR, image: Image.Image) -> tuple[str, float]:
    predictions = list(pipeline.predict(np.asarray(image), text_rec_score_thresh=0.35))
    if not predictions:
        return "", 0.0
    return ordered_text(result_payload(predictions[0]))


def parse_pages(value: str) -> list[int]:
    pages = sorted({int(item) for item in value.split(",") if item.strip()})
    if not pages or any(page < 1 for page in pages):
        raise ValueError("At least one positive page number is required.")
    return pages


def run(input_path: str, pages: list[int]) -> int:
    source = Path(input_path)
    if not source.is_file():
        raise FileNotFoundError(f"Input file does not exist: {source}")
    pipeline = create_pipeline()
    is_pdf = source.suffix.lower() == ".pdf"
    pdf = pdfium.PdfDocument(str(source)) if is_pdf else None
    try:
        total_pages = len(pdf) if pdf is not None else 1
        for index, page_number in enumerate(pages, start=1):
            if page_number > total_pages:
                emit({"type": "page-error", "page": page_number, "message": "Page number is outside the document."})
                continue
            try:
                with render_pdf_page(pdf, page_number) if pdf is not None else Image.open(source).convert("RGB") as image:
                    text, confidence = recognize_page(pipeline, image)
                if text:
                    emit({"type": "page-result", "page": page_number, "text": text, "confidence": round(confidence, 4), "current": index, "total": len(pages)})
                else:
                    emit({"type": "page-error", "page": page_number, "message": "No text was recognized.", "current": index, "total": len(pages)})
            except Exception as error:
                emit({"type": "page-error", "page": page_number, "message": str(error), "current": index, "total": len(pages)})
    finally:
        if pdf is not None:
            pdf.close()
    return 0


def main() -> int:
    if hasattr(sys.stdout, "reconfigure"):
        sys.stdout.reconfigure(encoding="utf-8")
        sys.stderr.reconfigure(encoding="utf-8")
    parser = argparse.ArgumentParser()
    parser.add_argument("--prepare", action="store_true")
    parser.add_argument("--input")
    parser.add_argument("--pages", default="1")
    args = parser.parse_args()
    if args.prepare:
        create_pipeline()
        emit({"type": "ready", "model": "PP-OCRv5-mobile", "device": "cpu"})
        return 0
    if not args.input:
        parser.error("--input is required unless --prepare is used")
    return run(args.input, parse_pages(args.pages))


if __name__ == "__main__":
    try:
        raise SystemExit(main())
    except Exception as error:
        emit({"type": "fatal", "message": str(error)})
        raise
