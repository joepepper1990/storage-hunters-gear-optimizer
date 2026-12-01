"""Scores OCR results against companion/fixtures/ocr/labels.json.

Results files share one shape: {"engine": str, "results": [{"file": "x.png",
"scales": {"x1": {"ms": float, "lines": [{"Text": str}]}, ...}}]}.

A field counts as read only when it appears exactly (spaces collapsed) inside one line.
A numeric field that is missing but whose wording appears with different digits is
counted as a WRONG NUMBER: the dangerous case the companion must never commit.

Usage: python score.py labels.json results1.json [results2.json ...]
"""
import json, re, sys

def norm(s: str) -> str:
    s = s.replace('−', '-').replace('–', '-').replace('’', "'")
    return re.sub(r'\s+', ' ', s).strip()

def shape(s: str) -> str:
    return re.sub(r'[\d.,$%+\-]+', '#', norm(s)).lower()

def score(labels, result):
    by_file = {r['file'][:-4]: r for r in result['results']}
    out = {}
    for scale in sorted({s for r in result['results'] for s in r['scales']}):
        fields = numeric = ok = ok_num = wrong = loose = 0; ms = []; misses = []
        for crop, expected in labels['crops'].items():
            r = by_file.get(crop)
            lines = [norm(l['Text']) for l in (r['scales'].get(scale, {}).get('lines', []) if r else [])]
            if r and scale in r['scales']: ms.append(r['scales'][scale].get('ms', 0))
            for field in expected:
                f = norm(field); has_digit = any(c.isdigit() for c in f)
                fields += 1; numeric += has_digit
                if any(f in line for line in lines):
                    ok += 1; ok_num += has_digit; loose += 1; continue
                # Loose: ignoring spaces and line breaks (some engines split long names or drop spaces).
                if f.replace(' ', '') in ''.join(lines).replace(' ', ''):
                    loose += 1
                if has_digit and any(shape(f) in shape(line) for line in lines):
                    wrong += 1; misses.append(f'{crop}: "{f}" WRONG NUMBER')
                else:
                    misses.append(f'{crop}: "{f}" not found')
        out[scale] = dict(fields=fields, read=ok, readIgnoringSpaces=loose, numeric=numeric, numericRead=ok_num, wrongNumbers=wrong,
                          msAverage=round(sum(ms) / len(ms), 1) if ms else None, misses=misses)
    return out

if __name__ == '__main__':
    labels = json.load(open(sys.argv[1], encoding='utf-8'))
    report = {}
    for path in sys.argv[2:]:
        result = json.load(open(path, encoding='utf-8-sig'))
        report[result['engine']] = score(labels, result)
    for engine, scales in report.items():
        for scale, s in scales.items():
            print(f"{engine:28} {scale}: {s['read']}/{s['fields']} fields "
                  f"({100 * s['read'] / s['fields']:.1f}%; {s['readIgnoringSpaces']} ignoring spaces), numbers {s['numericRead']}/{s['numeric']}, "
                  f"wrong numbers {s['wrongNumbers']}, {s['msAverage']} ms/crop")
    json.dump(report, open('ocr-score.json', 'w'), indent=1)
