"""Two-engine agreement: a numeric field is committed only when both engines read a line
of the same wording with the same numbers. Anything else goes to review.

Usage: python agree.py labels.json a.json SCALE_A b.json SCALE_B
"""
import json, re, sys
from score import norm, shape

def numbers(s): return re.findall(r'\d[\d.,]*', s)

def candidates(lines, field):
    """Lines whose wording matches the field, with their numbers."""
    want = shape(field).replace(' ', '')
    return [tuple(numbers(l)) for l in lines if want in shape(l).replace(' ', '')]

labels = json.load(open(sys.argv[1], encoding='utf-8'))
engines = [(json.load(open(sys.argv[2], encoding='utf-8-sig')), sys.argv[3]),
           (json.load(open(sys.argv[4], encoding='utf-8-sig')), sys.argv[5])]
lines = [{r['file'][:-4]: [norm(l['Text']) for l in r['scales'][scale]['lines']] for r in e['results']} for e, scale in engines]
committed_right = committed_wrong = review = total = 0
for crop, fields in labels['crops'].items():
    for field in map(norm, fields):
        if not any(c.isdigit() for c in field): continue
        total += 1
        a, b = (candidates(l.get(crop, []), field) for l in lines)
        agreed = set(a) & set(b)
        if len(agreed) == 1 and len(set(a)) == 1 and len(set(b)) == 1:
            line, want = agreed.pop(), tuple(numbers(field))
            # A field can be part of a longer line ("Listed at $X • Final offer [+Y%]"):
            # it is right when its numbers appear in the agreed line, in order and adjacent.
            if any(line[i:i + len(want)] == want for i in range(len(line) - len(want) + 1)): committed_right += 1
            else: committed_wrong += 1; print('COMMITTED WRONG', crop, field, a, b)
        else:
            review += 1
            if "-v" in sys.argv: print("REVIEW", crop, field, a, b)
print(f"{engines[0][0]['engine']} {engines[0][1]} + {engines[1][0]['engine']} {engines[1][1]}: "
      f"{committed_right}/{total} numbers committed correctly, {committed_wrong} committed wrong, {review} sent to review")
