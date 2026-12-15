"""离线评估 U²-NetP 商品抠图，参数依次为模型、样图目录、输出目录。"""
from pathlib import Path
import json
import sys
from time import perf_counter

import numpy as np
import onnxruntime
from PIL import Image, ImageDraw, ImageOps
import psutil


def evaluate(model, samples, output):
    """按原分辨率合成透明前景和白底图，检查完全不透明区域，生成对照表。"""
    output.mkdir(parents=True, exist_ok=True)
    session = onnxruntime.InferenceSession(str(model), providers=["CPUExecutionProvider"])
    files = sorted(p for p in samples.iterdir() if p.suffix.lower() in {".webp", ".png", ".jpg", ".jpeg"})
    sheet = Image.new("RGB", (1000, ((len(files) + 3) // 4) * 145), "white")
    draw = ImageDraw.Draw(sheet)
    results = []
    for index, path in enumerate(files):
        image = ImageOps.exif_transpose(Image.open(path)).convert("RGB")
        pixels = np.asarray(image.resize((320, 320)), dtype=np.float32)
        pixels /= max(pixels.max(), 1)
        pixels = (pixels - [0.485, 0.456, 0.406]) / [0.229, 0.224, 0.225]
        tensor = pixels.transpose(2, 0, 1)[None].astype(np.float32)
        start = perf_counter()
        mask = session.run(None, {session.get_inputs()[0].name: tensor})[0][0, 0]
        elapsed = round((perf_counter() - start) * 1000, 1)
        alpha = (mask - mask.min()) / max(float(np.ptp(mask)), 1e-7)
        matte = Image.fromarray((alpha * 255).astype(np.uint8)).resize(image.size, Image.Resampling.LANCZOS)
        white = Image.composite(image, Image.new("RGB", image.size, "white"), matte)
        dark = Image.composite(image, Image.new("RGB", image.size, "#26334a"), matte)
        white.save(output / (path.stem + "-white.png"))
        foreground = image.copy()
        foreground.putalpha(matte)
        foreground.save(output / (path.stem + "-alpha.png"))
        kept = np.asarray(matte) == 255
        changed = (np.asarray(image) != np.asarray(white)).any(axis=2) & kept
        results.append(dict(name=path.name, size=image.size, inferenceMs=elapsed,
                            opaque=int(kept.sum()), changed=int(changed.sum())))
        x, y = index % 4 * 250, index // 4 * 145
        for offset, preview in enumerate([image, dark]):
            sheet.paste(ImageOps.contain(preview, (120, 120)), (x + 122 * offset, y))
        draw.text((x, y + 123), path.stem, fill="black")
    sheet.save(output / "comparison.jpg", quality=92)
    report = dict(samples=results, processMemoryMiB=round(psutil.Process().memory_info().rss / 1048576, 1))
    (output / "report.json").write_text(json.dumps(report, indent=2), encoding="utf8")
    print("样本数", len(results), "推理中位毫秒", np.median([item["inferenceMs"] for item in results]),
          "保留区变化像素", sum(item["changed"] for item in results), "进程内存", report["processMemoryMiB"])


if __name__ == "__main__":
    evaluate(*map(Path, sys.argv[1:]))
