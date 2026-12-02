"""Checks the companion's replay of recorded Item History crops (SH-Companion --replay-roi).

Every crop must be recognised as Item History, and known entries (labelled by eye from the
same frames) must come out with their exact values. Usage: python check_replay.py replay.json
"""
import json, sys

r = json.load(open(sys.argv[1], encoding='utf-8-sig'))
problems = []
if r.get('error'): problems.append(r['error'])
missed = [f['file'] for f in r.get('frames', []) if not f['itemHistory']]
if missed: problems.append(f'not recognised as Item History: {missed}')
entries = r.get('entries', [])
expected = [
    ('2026-12-01T20:13Z', 'Military Hovercraft', 'Sold', 4089275.26),
    ('2026-12-01T19:57Z', 'Military Hovercraft', 'Sold', 6881128.93),
    ('2026-11-30T21:34Z', 'Cow Dominus', 'Sold', 107011.17),
    ('2026-12-01T18:47Z', 'Harvest Brew', 'Returned', None),
    ('2026-12-01T20:46Z', 'Gavel Trophy', 'Returned', None),
    ('2026-12-01T20:30Z', 'Kevlar Shield', 'Sold', 123249.09),  # from the sale toast
]
toast_added = {t['file']: t['added'] for t in r.get('toasts', [])}
if toast_added != {'run1-f0140.png': 0, 'run1-f0244.png': 1, 'run1-f0245.png': 0}:
    problems.append(f'sale toasts: {toast_added}')
for utc, name, action, price in expected:
    if not any(e['utc'] == utc and e['name'] == name and e['action'] == action and e['price'] == price for e in entries):
        problems.append(f'missing {utc} {name} {action} {price}')
print(f"{r.get('entryCount')} entries from {len(r.get('frames', []))} crops ({r.get('ocrLanguage')})")
for p in problems: print('PROBLEM:', p)
sys.exit(1 if problems else 0)
