"""Runs RapidOCR (ONNX) and Tesseract on the labelled crops at 1x, 2x and 3x (bicubic).

Writes rapidocr.json and tesseract.json in the shape score.py reads. Needs
`pip install rapidocr-onnxruntime pillow` and the `tesseract` command.
Usage: python run_local.py companion/fixtures/ocr/images out_dir
"""
import json, os, subprocess, sys, tempfile, time
from PIL import Image

def scaled(path, scale):
    im = Image.open(path).convert('RGB')
    return im if scale == 1 else im.resize((im.width * scale, im.height * scale), Image.BICUBIC)

def rapid(engine, im):
    import numpy as np
    t = time.perf_counter(); result, _ = engine(np.array(im)[:, :, ::-1])
    return (time.perf_counter() - t) * 1000, [{'Text': text} for _, text, _ in (result or [])]

def tesseract(im):
    with tempfile.TemporaryDirectory() as d:
        p = os.path.join(d, 'in.png'); im.save(p)
        t = time.perf_counter()
        text = subprocess.run(['tesseract', p, 'stdout', '--psm', '6'], capture_output=True, text=True).stdout
        return (time.perf_counter() - t) * 1000, [{'Text': l} for l in text.splitlines() if l.strip()]

def main(folder, out):
    from rapidocr_onnxruntime import RapidOCR
    engine = RapidOCR()
    files = sorted(f for f in os.listdir(folder) if f.endswith('.png'))
    for name, read in [('RapidOCR (PP-OCR, ONNX)', lambda im: rapid(engine, im)), ('Tesseract 5 (psm 6)', tesseract)]:
        results = []
        for f in files:
            scales = {}
            for s in (1, 2, 3):
                ms, lines = read(scaled(os.path.join(folder, f), s))
                scales[f'x{s}'] = {'ms': round(ms, 1), 'lines': lines}
            results.append({'file': f, 'scales': scales})
        key = 'rapidocr' if name.startswith('Rapid') else 'tesseract'
        json.dump({'engine': name, 'results': results}, open(os.path.join(out, key + '.json'), 'w'), indent=1)

if __name__ == '__main__':
    main(sys.argv[1], sys.argv[2])
