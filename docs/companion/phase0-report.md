# Companion Phase 0: feasibility findings (run 1)

This report covers only what was measured. Nothing here comes from a live companion; the probe watched the screen and never sent input to the game.

The source is probe run 1 on the owner's ROG Ally, 1 December 2026: 20 minutes and 368 kept frames. The raw zip is attached to the `probe-run-1` release.

## Device

| | |
|---|---|
| OS | Windows 11 build 26300 |
| CPU | 8 logical processors |
| Game window | `RobloxPlayerBeta`, full screen |
| Resolution | 1920×1080 at 150% scaling |
| OCR language | en-GB |

## Capture

| Method | Copy avg / p95 | Frame-rate proxy, listening → copying at 10/s |
|---|---|---|
| Desktop Duplication | 9.5 / 16.5 ms | n/a |
| Windows Graphics Capture (window) | 16.5 / 27.4 ms | 41.3 → 38.4 |
| Windows Graphics Capture (monitor) | 21.8 / 23.9 ms | 45.0 → 46.5 |
| GDI BitBlt | 48.2 / 62.3 ms | n/a |

Every method returned non-blank frames.

The recording used WGC (window). Over 20 minutes the probe's CPU use averaged 1.9% (p95 3.8%, maximum 5.9%), and the compositor frame rate averaged 42.8 (p5 36.8).

Not yet confirmed:
- **FPS impact.** The compositor rate is not Roblox's own FPS, and no probe-off/probe-on comparison was made. Run 2 records both from Roblox's counter.
- **Memory.** The probe used 368 MB at the median, 1.2 GB at p95 and 1.7 GB at peak. The cause was a new 8 MB buffer for every grab. Probe v0.2 reuses one buffer per capture method and logs the managed heap.

## OCR accuracy

The scoring set is 24 crops from run-1 frames with 107 fields, 78 of them numeric, labelled by eye. It is stored in `companion/fixtures/ocr/`.

The scorer is `companion/tools/ocr-eval/score.py`. A field counts as read only when it appears exactly inside one line. A **wrong number** means the field's wording was read but with different digits. That is the dangerous case: it would be committed silently unless something else catches it.

| Engine | Scale | Fields exact | Ignoring spaces | Numbers exact | Wrong numbers |
|---|---|---|---|---|---|
| Windows OCR, run 1 in-frame | 1× | 95 | 100 | 66/78 | 4 |
| RapidOCR (PP-OCR, ONNX) | 1× | 74 | 95 | 55/78 | 1 |
| RapidOCR | 2× | 91 | 100 | 70/78 | 1 |
| RapidOCR | 3× | 92 | 103 | 70/78 | 1 |
| Tesseract 5 (psm 6) | 1× | 90 | 90 | 63/78 | 9 |
| Tesseract 5 | 3× | 94 | 94 | 66/78 | 7 |

The Windows OCR 2× and 3× rows come from CI. The workflow step "Windows OCR on the labelled crops" runs it, and its output is in the build artifact.

### Windows OCR, run 1 in-frame (wrong numbers)

| Field | Read as |
|---|---|
| "+8.2% Tip Chance" in TOTAL BONUSES | "+82%", in every frame where it appeared |
| "+103% Luck (was +80%) (+75% from Void)" | misread number |
| "$950,000,000" | misread number |

Windows OCR also missed:
- coloured mutation names on dark backgrounds, such as [Diamond], [Gem], [Void], [Secret] and [Rainbow];
- the blue "Focused: +28% to Luck" line;
- the "1" in "Sold 1 item".

### RapidOCR

- Its numbers are the most reliable.
- It splits long names over two lines and sometimes drops spaces, for example "TOTALBONUSES".
- Its one wrong number was "+l1%" for "+11%". A numeric validator rejects that, so it would not be committed silently.

### Tesseract

Tesseract produced the most silently wrong numbers, so it is not considered further.

### What did not depend on the engine

- Star grades are glyphs; they need the existing bright-column pixel method.
- An authentication line is shown only by its blue colour, so each line needs colour sampling.
- The gamepad cursor ring hides text on the hovered card.

## Screens

Readable in run 1:
- **Inventory:**
  - Items grid and Accessories grid;
  - hover tooltips, which show stats, the mutation contribution ("+54% from Chrome"), the Focused before-value ("was +80%") and the authentication line;
  - TOTAL BONUSES and loadouts.
- **Storage and placement:** Storage Crate; placed-item hover stats; "Item returned to inventory".
- **Selling:** Quick Sell (grid, Confirm Sale with price, "Sold 1 item for $5,720.58") and the named sale toast ("Sold Kevlar Shield for $123,249.09 (+65%)!").
- **Grading:**
  - slot names;
  - result star, % value (1★ 105%, 2★ 135%, 3★ 200%), new value and the new stats;
  - Replica;
  - reroll cost;
  - "Grading complete!".
- **Auctions:** entry fee, bids, "AUCTION WON!" with the winning bid, pickup labels, "You picked up a wearable", "Added to vehicle!".
- **Other screens:** Lost & Found, Net Worth breakdown, Shop, Mastery, Collection Book.
- **Luck panel:** overall Luck plus each source (Collection Book, Net Worth with its next tier, Friends, Accessories, Golden Hour, Museum, Club).
- **Settings:** including Luck Limit and an Item History entry.
- **The game's own help pages:**
  - the Mutated Luck table;
  - "a 3 Star boosts passives by 50% and a Replica halves them";
  - Droughtbreaker's Luck Limit condition.

Research context on screen:
- the in-game clock;
- event banners (rain, fishing season) and the Rain badge;
- the HUD Luck total;
- Golden Hour in the Luck panel.

Grading before and after was captured for one item and can be linked:

| Toxic Bucket Hat | Tip | Walk |
|---|---|---|
| Before | +4.8% | +16% |
| After, 1★ | +5.5% | +18% |

Not captured yet (run 2):
- certificate panels and authentication before/after;
- Gavel panels;
- Item History;
- trading/listings;
- a won accessory's detail panel.

## Next (Phase 0b)

1. Probe v0.2:
   - longer limits (45 min, 1,000 frames, 1.5 GB) and a beep 5 minutes before the limit;
   - reused buffers and below-normal priority;
   - 2× and 3× re-reads of small-text regions;
   - Roblox FPS boxes for probe off and on;
   - the run-2 screen list.
2. CI scores Windows OCR at 1×, 2× and 3× on the same crops.
3. Run 2 on the Ally, and the iPhone ↔ Ally link test.
4. Then choose the OCR stack. The leading option is Windows OCR for speed with RapidOCR on enlarged numeric regions, committing a value only when both engines agree. Everything else goes to review.
