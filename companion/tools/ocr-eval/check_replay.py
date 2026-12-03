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
# Item labels and detail panels (whole-frame crops): accessories with stats, Gavels with stars.
def items(name): return next((s['items'] for s in r.get('screens', []) if s['file'] == name), None)
def gear(it): return [i['draft'] for i in it or [] if i.get('draft', {}).get('kind') == 'gear']
def gavel(it): return [i['draft'] for i in it or [] if i.get('draft', {}).get('kind') == 'gavel']
sash = gear(items('run2-f0359.png'))
if not (len(sash) == 1 and sash[0]['baseName'] == 'Bullet Sash' and sash[0]['stats']['arrowReduction'] == 28 and sash[0]['conditionPct'] == 75):
    problems.append(f'Bullet Sash label: {sash}')
radio = gear(items('run2-f0264.png'))
if not (len(radio) == 1 and radio[0]['stats']['energy'] == 19 and radio[0]['stats']['tip'] == -2 and radio[0]['conditionPct'] == 78):
    problems.append(f'Military Radio Backpack label: {radio}')
if items('run2-f0267.png') != []: problems.append(f'Military Camo Case is not a wearable: {items("run2-f0267.png")}')
g62 = gavel(items('run2-f0062.png'))
if not (len(g62) == 1 and g62[0]['stars'] == 2 and g62[0]['modifiers'] == [{'mutation': 'Secret', 'boostPct': 39}, {'mutation': 'Hologram', 'boostPct': 57}]):
    problems.append(f'Gavel f0062: {g62}')
elif not g62[0].get('noCharm') or 'charm' in g62[0]:
    problems.append(f'Gavel f0062 shows no charm (noCharm): {g62}')
g68 = gavel(items('run2-f0068.png'))
if not (len(g68) == 1 and g68[0]['stars'] == 1 and g68[0]['modifiers'] == [{'mutation': 'Void', 'boostPct': 86}]):
    problems.append(f'Gavel f0068: {g68}')
elif g68[0].get('charm') != {'type': 'Stopwatch', 'value': 25}:
    problems.append(f'Gavel f0068 charm (Stopwatch 25%): {g68}')
luck = [i for i in items('run1-f0267-luck.png') or [] if i['source'] == 'luck-panel']
if not (len(luck) == 1 and luck[0]['sources'].get('Collection Book') == 454 and luck[0]['sources'].get('Golden Hour') == 20.3 and luck[0]['sources'].get('Accessories') == 164):
    problems.append(f'Luck panel: {items("run1-f0267-luck.png")}')
hat = [i for i in items('run1-f0099.png') or [] if i['source'] == 'tooltip']
if not (len(hat) == 1 and hat[0]['draft']['baseName'] == 'Toxic Bucket Hat' and hat[0]['draft']['stats']['tip'] == 4.8 and hat[0]['draft']['stats']['walk'] == 16):
    problems.append(f'Toxic Bucket Hat tooltip: {hat}')
auth = [i for i in items('run2-f0032.png') or [] if i['source'] == 'auth-result']
if not (len(auth) == 1 and auth[0]['effect'] == 'Bid Arrow Speed' and auth[0]['value'] == -17):
    problems.append(f'authentication result: {auth}')
won = [i for i in items('run2-f0351-auction-won.png') or [] if i['source'] == 'auction-won']
if not (len(won) == 1 and won[0]['lot'] == 'Plastic Crate' and won[0]['bid'] == 95000):
    problems.append(f'AUCTION WON: {won}')
worn = [i for i in items('run1-f0098-totals.png') or [] if i['source'] == 'totals']
if not (len(worn) == 1 and worn[0]['luck'] == 164 and worn[0]['arrowReduction'] == 112):
    problems.append(f'TOTAL BONUSES: {worn}')
cert = [i['draft'] for i in items('run2-f0017.png') or [] if i.get('draft', {}).get('kind') == 'certificate'] if items('run2-f0017.png') else []
if not (len(cert) == 1 and cert[0]['type'] == 'Wooden Certificate of Authenticity' and cert[0]['stars'] == 3 and cert[0]['conditionPct'] == 74):
    problems.append(f'certificate panel: {items("run2-f0017.png")}')
hud = [i for i in items('run2-f0206-hud.png') or [] if i['source'] == 'hud']
if not (len(hud) == 1 and hud[0].get('luck') == 1319 and hud[0].get('clock') == '12:44' and hud[0].get('event') == 'Rain'):
    problems.append(f'main screen (Luck total, clock, event): {items("run2-f0206-hud.png")}')
# Where items are: Gavels on the crate side of a Storage Crate, and Gavels placed on the plot with their charms.
crate = [i for i in items('run2-f0011-crate.png') or [] if i['source'] == 'grid' and i['name'] == 'Gavel Trophy']
if not (any(i['area'] == 'storage' and i['boosts'] == [{'mutation': 'Hologram', 'boostPct': 124}, {'mutation': 'Chrome', 'boostPct': 123}, {'mutation': 'Diamond', 'boostPct': 34}]
            and i['value'] == 87091.2 for i in crate) and crate and all(i['area'] == 'storage' for i in crate)):
    problems.append(f'Storage Crate grid: {crate}')
placed = sorted((tuple(f"{b['mutation']}+{b['boostPct']}" for b in i['boosts']), (i.get('charm') or {}).get('type')) for i in items('run2-f0037-placed.png') or [] if i['source'] == 'placed')
if placed != [(('Rainbow+67',), 'Clover'), (('Secret+132', 'Corrupted+91'), 'Mosaic')]:
    problems.append(f'placed Gavels: {items("run2-f0037-placed.png")}')

print(f"{r.get('entryCount')} entries from {len(r.get('frames', []))} crops ({r.get('ocrLanguage')})")
for p in problems: print('PROBLEM:', p)
sys.exit(1 if problems else 0)
