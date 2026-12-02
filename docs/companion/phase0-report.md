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
| Windows OCR, crop only (CI, en-US) | 1× | 95 | 100 | 66/78 | 4 |
| Windows OCR, crop only | 2× | 88 | 93 | 60/78 | 7 |
| Windows OCR, crop only | 3× | 76 | 83 | 49/78 | 15 |
| Tesseract 5 (psm 6) | 1× | 90 | 90 | 63/78 | 9 |
| Tesseract 5 | 3× | 94 | 94 | 66/78 | 7 |

The Windows crop rows come from CI: the workflow step "Windows OCR on the labelled crops" runs it, and its output is in the build artifact. CI timings are about 20 ms per crop at 1× and 40 ms at 3×. RapidOCR timings here come from a Linux container, so they are not Ally figures.

### Cropping helps Windows OCR; enlarging hurts it

- **Cropping fixed the decimal point.** On the crop alone at 1×, Windows OCR reads "+8.2% Tip Chance" correctly. In the full frame it read "+82%" every time. So the fix is region-of-interest reading, not enlarging.
- **Enlarging made Windows OCR worse.** At 2× and 3×, "%" turns into "96" or "0/0" ("+11296", "+410/0", "1350/0"), and wrong numbers rise from 4 to 15. Windows OCR should only ever read crops at 1×.
- **Windows OCR 1× still misses some large or coloured text.** Examples: "$1,407,000", "1,225%" on the HUD, and the coloured mutation names.

### Two engines agreeing

The script is `companion/tools/ocr-eval/agree.py`. A number is committed only when Windows OCR (crop, 1×) and RapidOCR (3×) read a line of the same wording with the same numbers. Anything else goes to review.

| | Result |
|---|---|
| Numbers committed correctly | 51 of 78 |
| Numbers committed wrong | **0** |
| Sent to review | 27 |

Most of the 27 are bare values such as "+454%" or "+0%". This test can't tie those to their label, so they count as ambiguous. The real pipeline ties a value to its label by position, which is Phase 2 work.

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
- Gavel and charm panels (both are synced automatically like accessories, owner decision 1 Dec 2026);
- Item History;
- trading/listings;
- a won accessory's detail panel.

## Run 2 (probe v0.2, 1 December 2026)

The second recording ran for 24 minutes and kept 386 frames. The zip is attached to the `probe-run-2` release.

### Cost on the Ally

| | Run 1 (v0.1) | Run 2 (v0.2) |
|---|---|---|
| Probe working set (median / max) | 368 MB / 1.7 GB | **265 MB / 269 MB** |
| Private memory / managed heap | not recorded | 131 MB / 16 MB |
| Probe CPU (average / p95) | 1.9% / 3.8% | 2.1% / 4.2% (below-normal priority) |
| Roblox FPS, Ally overlay, standing still | not recorded | **65 probe off; 58–70 probe on** |

At this precision the probe has no measurable FPS cost.

### Distribution: Smart App Control

Windows Smart App Control blocked the unsigned v0.2 exe. Run 1 got through, probably because Smart App Control was still in its evaluation mode. The companion will need to be **code-signed**, with Microsoft Artifact Signing or a CA certificate; the owner is deciding which. Until it is signed, the only alternative is to turn Smart App Control off.

### Screens added in run 2

- **Certificate detail panel:** name, stars, rarity, value and condition, plus found date and weight.
- **Authentication:**
  - the spin, then the result ("-17% Bid Arrow Speed") together with the **possible range bar (13%–60%)** and the rolled position;
  - Reroll, Reroll Number and Claim. Paid rerolls stay excluded by policy.
- **Gavel detail panels:** each mutation with its percentage ("[Secret +39%] [Hologram +57%]"), stars, rarity, value and condition. Charm effects appear as crate tooltips. Gavels and charms are synced automatically like accessories (owner decision, 1 December 2026).
- **Item History, a complete change log:**
  - the last **600 actions**, 25 per page over 24 pages;
  - each entry has mutation and name, price, action, exact **UTC timestamp**, stars and condition;
  - sales also show the buyer type, listed price and final offer %.
  - Actions seen: Sold (Quick Sell, Shelf Sale), Returned, Moved (to the storage box or Lost & Found), Listed on shelf, Updated, Unloaded to inventory, Sent for / Returned from grading, Returned from washing, Opened safe, Used (authentication, mixing cauldron), Handed in for quest, Picked up from plot.
  - On this account the 600 actions covered only about **24 hours** of play (30 Nov 20:40 to 1 Dec 20:46 UTC).
- **Unload Vehicle:** bulk acquisition, for example "Unloaded 18 items to inventory".
- **Also captured:** pickups, AUCTION WON, named sale toasts and fishing catches.
- **Still not captured:**
  - a trading/listings screen; only "Listed on shelf" entries appear in Item History;
  - a won accessory's full detail panel straight after pickup.

### OCR on run-2 screens

The labelled set now has 35 crops and 207 fields (136 numeric). The 11 run-2 crops cover the certificate panel, Gavel panels, the authentication result and Item History rows. They contain no player names: the "Found by" lines and username toasts are excluded.

| Engine (all 35 crops) | Scale | Fields exact | Ignoring spaces | Numbers exact | Wrong numbers |
|---|---|---|---|---|---|
| Windows OCR, crop only (CI) | 1× | 180 | 186 | 111/136 | 12 |
| Windows OCR, crop only | 2× | 172 | 177 | 106/136 | 18 |
| Windows OCR, crop only | 3× | 157 | 165 | 92/136 | 23 |
| RapidOCR | 2× | 158 | 191 | 105/136 | 4 |
| RapidOCR | 3× | 154 | 190 | 105/136 | 2 |
| Tesseract 5 | 1× | 178 | 180 | 110/136 | 12 |
| Tesseract 5 | 3× | 178 | 181 | 110/136 | 11 |

**Two engines agreeing** (`agree.py`, Windows OCR 1× and RapidOCR 2× or 3×, all 35 crops):

| | Result |
|---|---|
| Numbers committed correctly | 62 of 136 |
| Numbers committed wrong | **0** |
| Sent to review | 74 |

Windows OCR still produces silently wrong numbers on its own, 12 at 1×. That is why no single-engine value is committed.

The high review count comes from the metric, not from misreads. Item History crops hold several entries with the same wording ("76% condition", "1 Star"), and this test matches lines by wording only. The Phase 1 reader parses each Item History row on its fixed layout; its own accuracy is measured on these crops before it is used.

**In-frame Windows OCR on the Ally:**
- **Item History:** the main lines were correct. Timestamps had consistent character errors, such as "49s" read as "495", "UTC" as "LJTC" or "uTC", and "1h" as "lh". One "Listed at" amount was dropped.
- **Authentication result:** the minus sign was lost on the one frame where the cursor overlapped it, and the next frame read it correctly. The range labels (13%, 60%) were never read, so they need a fixed region for that screen.
- **Small-text re-reads:** at 2× some timestamps were fixed ("34m 49s"); at 3× others were corrupted ("19:57" read as "1987").

RapidOCR splits Item History lines and drops spaces, which costs it many exact matches while its numbers stay reliable. Tesseract misreads the coloured mutation tags and timestamps.

## Decision

- **Capture:** Windows Graphics Capture on the Roblox window. Copy regions of interest only, at an adaptive rate.
- **OCR:**
  - Windows OCR at 1× on fixed regions for each screen, never on the full frame and never enlarged;
  - RapidOCR at 2–3× on the numeric regions;
  - commit a value only when both engines agree across several frames;
  - read stars from pixels, and read signs and authentication lines from colour;
  - send everything else to review.
- **Primary sync source: Item History.**
  - Read it at every companion start and on Reconcile.
  - Deduplicate on (UTC time, name, mutation, action, price).
  - The 600-action window holds about a day of heavy play, so the companion must catch up at least daily.
  - If the oldest visible entry is newer than the last one synced, raise a gap review item.
  - Live screens give immediate updates in between: pickups, unloads, sales, grading and authentication.
- **iPhone ↔ Ally link test:** passed on 1 December 2026; each device saw the other over Supabase Realtime.
- **Code signing:** not needed. The owner keeps Smart App Control off on the Ally (decision of 1 December 2026), and Microsoft Defender stays on.

## Phase 1, step 1: Item History reader

`src/companion/itemHistory.ts` is exported to the companion as `SHCore.readItemHistory`:
- **`readItemHistory`** turns the OCR lines of one Item History screen into entries:
  - time (UTC minute, plus the age in seconds when it is readable);
  - mutations, name and action;
  - channel, buyer, price, listed price and final offer;
  - copies, stars and condition.
- **`mergeReading`** adds a reading to the log without double counting.
- **`historyGap`** flags lost actions.

What it does with doubtful input:
- Rows cut off at the list edge are skipped.
- A field that does not parse cleanly is left out and named in `issues`, never guessed. For example, "100%" read as "00%" gives "condition unreadable".
- Only complete entries are merged; incomplete ones go to review.

Tested on all 60 Item History frames from run 2 (`src/test/itemHistoryReads.json`):
- 176 rows read, 165 of them complete.
- Every field on the five hand-labelled pages matches the game, and the relative ages agree with the timestamps.
- The .NET companion replays six of these pages through the shared bundle with identical results.

## Phase 0b (done)

1. Probe v0.2:
   - longer limits (45 min, 1,000 frames, 1.5 GB) and a beep 5 minutes before the limit;
   - reused buffers and below-normal priority;
   - 2× and 3× re-reads of small-text regions (CI has since shown that enlarging hurts Windows OCR; run 2 confirms it on the Ally's en-GB engine);
   - Roblox FPS boxes for probe off and on;
   - the run-2 screen list.
2. CI scores Windows OCR at 1×, 2× and 3× on the same crops.
3. Run 2 on the Ally, and the iPhone ↔ Ally link test.
4. Then choose the OCR stack. The leading option is:
   - Windows OCR at 1× on cropped regions, never on the full frame and never enlarged;
   - RapidOCR at 2–3× on the same regions;
   - commit a value only when both agree, and send everything else to review.

   This combination committed no wrong numbers on the run-1 set. RapidOCR's speed on the Ally still needs measuring; run 2 can't measure it, so the Phase 1 build must.

## Phase 1, step 2: proposals, phone review list, companion v0.1

- **Proposals** (`src/companion/historyChanges.ts`): complete Item History entries about accessories, Gavels and charms become proposals:
  - **remove**: sold, handed in, or used for authentication;
  - **grade**: returned from grading at N★;
  - **new item**: unloaded or picked up.

  Each proposal is matched to an owned copy by name, mutations, stars and condition. The result is *matched*, *ambiguous* (the owner chooses) or *not owned* (nothing to change). Moves and listings are not proposed, and nothing is applied automatically.
- **Phone review list:** proposals live in an optional `companionInbox` in the synced data. Settings → **Ally companion** lists them with Confirm or Dismiss, and Home shows how many are waiting. Confirming uses the normal save, and resolved ids are never proposed again.
- **Companion v0.1** (`companion/src/Companion.Windows`, `SH-Companion.exe`):
  - **Sign-in:** the app's own Cloud sync account. Only the refresh token is stored, encrypted for the Windows user (DPAPI).
  - **Shared core:** downloaded from the website, checked against its SHA-256, and cached for offline use.
  - **Live loop:** Windows Graphics Capture on the Roblox window. Windows OCR at 1× reads only the Item History panel region, once it has changed and settled. Readings are merged into a saved log.
  - **Delivery to the phone:** a conditional write of the inventory row, starting from the latest cloud copy and adding only review items. If another device writes first, it retries. It never writes data from a newer website version.
- **Tests:**
  - `Companion.Tests` covers sign-in and token rotation against a fake Supabase, and conditional delivery with a race against the phone.
  - It also checks two refusals: data from a newer schema, and a missing cloud copy.
  - The history tracker is replayed over all 60 recorded pages, including across a restart.
  - Windows CI replays 8 recorded Item History panel crops through the real pipeline (Windows OCR, shared core, log) and checks that known entries come out exactly.
- **Not done yet:**
  - live presence on the phone (the link-test channel);
  - remote Start and Stop;
  - a tray icon.
- **Not yet run on the Ally:** everything live in v0.1 is untested on the device until the owner runs it.

## Companion v0.2: hands-off

- **Runs in the tray:**
  - The first manual start adds a start-with-Windows entry (HKCU Run, `--tray`); the tray menu can turn it off.
  - Closing the window keeps the companion running; Quit is in the tray menu.
  - Only one copy runs at a time.
- **Watches by itself** whenever Roblox is open; there is no Start button. Pause and Resume are on the tray menu and the window.
- **Sales while playing:**
  - The bottom-right toast region is read when it changes and settles (`readSaleToasts`).
  - A named sale ("Sold Kevlar Shield for $123,249.09 (+65%)!") becomes a removal proposal, matched by name only because toasts show no mutation.
  - The Item History row for the same sale has the same proposal id (item name plus exact price). While the proposal is pending, that row replaces the toast's version with the exact copy. Once resolved, neither source proposes it again.
  - Nameless sales ("Sold 1 item…") and toasts whose price was not read are skipped.
- **Item History is now a short catch-up:**
  - "You're caught up" appears as soon as a page shows readable rows that were all logged already. The time is saved.
  - A reminder appears when the last catch-up is older than 20 hours, because the game keeps only 600 actions.
- **The window fits the screen**, fixing the cut-off seen on the Ally at 150% scaling.
- **Tests:**
  - sale toasts against the real Ally OCR from runs 1 and 2;
  - toast and Item History merging into one proposal;
  - caught-up detection;
  - CI replays three recorded toast crops through Windows OCR.
- **Still manual:** opening Item History. The companion never presses anything in the game.
- **Not yet run on the Ally.**

## Companion v0.3: items straight from the screen

- **Auction pickups and other item labels.** A wearable's label shows its stats in a box above the name: for example "-28% Bid Arrow Speed" over "Bullet Sash / 2kg / Condition: 75% / Epic / $9,000".
  - `readItemLabels` reads each label through the website's `parsePanel`. The line colour gives the sign: green helps, red hurts. A name clipped by the icon ("Military Radio Backpac•") snaps to a known name.
  - The companion reads the whole frame when it settles, at most every 1.5 s, and measures each line's colour from the pixels.
  - Run 2 included 17 labels. Both wearables were read exactly. None of the 15 non-wearables (cases, drones, slime, lamps) was read as an item.
- **Gavel detail panels in the inventory.** `readDetailPanel` reads every `[Mutation +N%]` boost, the condition and the stars. The stars are counted from pixels: bronze, silver and gold all count. All 5 recorded Gavels were exact, at 1★ and 2★.
  - Certificates are not proposed, because seeing one again cannot tell whether it is new.
- **On the phone.**
  - A new item shows "New: Bullet Sash (75% condition): +28% Bid Arrow reduction. Add it to your inventory?", with a line that says whether it would go into the best set under the 120% rule.
  - An unknown wearable asks which slot it is (Head, Back or Wrist).
  - An item that matches a recorded copy but differs (for example in condition) asks "Another copy" or "Mine changed".
  - An item already recorded exactly is not proposed.
- **Still from Item History only:** grading results, because the grading result screen's item name is covered by other text, and Quick Sells.
- **Not yet run on the Ally.**

## Companion v0.4: live status and Pause/Resume from the phone

- The companion joins the account's live channel (`sh-link:<user>`, Supabase Realtime, Phoenix JSON 1.0.0) using `RealtimeLink`. Its presence says what it is doing: watching, paused or waiting for Roblox, with the log count.
- On the phone, Settings → **Ally companion** shows "Ally companion: watching · …" or "not running", with **Pause watching** or **Resume watching**. The companion acknowledges each command. Unknown commands are ignored, nothing is stored, and no inventory data uses this channel.
- It reconnects after a drop and before the access token expires. Session refreshes are serialised, because refresh tokens rotate.
- **Tested** against a fake socket (join, presence, commands, acknowledgement, a refused join) and a fake channel on the website side. **Not yet run against the live service from the Ally.**
- **Fix:** a label never shows the grade. A label matched to a graded copy now keeps that copy's stars, and "Another copy" adds the new copy at 0★.

## Companion v0.5: verdicts and stats after grading

- **Verdict on new items.** Each new accessory card shows one line from the Equipment screen's own Keep analysis, run with the whole inventory and the item added (120% Arrow minimum, then Luck). The line is one of:
  - "Equip: it goes into your best set."
  - "Keep: <why>."
  - "Safe to sell: <why>."
- **Stats after grading.** `readTooltips` reads accessory hover tooltips in the inventory: name, stat lines with colour, and the authentication.
  - When exactly one recorded copy has the same stats moved by one common factor, as grading does, the phone offers "<name>: stats changed, as after grading (Tip Chance +4% → +4.8%; …). Update them?". Only the stats change.
  - Nothing is proposed when a copy already matches exactly, when copies cannot be told apart, or when the change is not one factor.
  - Focused tooltips ("was +80%") are skipped, because they show boosted stats.
  - Tested on 12 real Ally tooltips from run 1; CI replays one tooltip crop.
- **Still not covered:**
  - grading result screens: the item name is covered by other text;
  - authentication results: the item is not named on that screen, so the research log gets no authentication evidence from the screen yet;
  - certificates seen in panels;
  - Quick Sells: Item History covers these.

## Companion v0.6: authentications and certificates

- `readAuthResult` reads the authentication result screen ("AUTHENTICATED!" … "-17% Bid Arrow Speed").
  - A reading is used only when its sign is shown. In run 2 the cursor hid the minus sign and a digit on one frame ("7%"), and the next frame read "−17%".
  - It must also fall inside the certificate's known range: a Wooden certificate rolls Bid Arrow Speed between −60% and −12%.
- Item History names the certificate and the item ("Wooden Certificate Of Authenticity — Used to authenticate Military Bullet Wristband", with the certificate's stars). Paired with the result seen within 2 minutes, it becomes one proposal: "… authenticated with a Wooden certificate (3★): −17% Bid Arrow Speed. Update its authentication, take one Wooden certificate off and log the roll?"
  - Confirming uses the Certificates screen's own code (`applyRollToItem`, `buildRecordedRoll`, `applyRecordedCertificateRoll`, now in `src/engine/certificateRolls.ts`). The roll therefore joins the history and the empirical model exactly as if entered by hand.
  - When several copies fit, the owner chooses which.
  - With no readable result, or two different readings, it only offers to take the certificate off and asks for the result to be recorded by hand.
- Tested on the real run-2 authentication. CI replays the result screen crop through Windows OCR.

## Companion v0.7: automatic changes, notifications, locations, worn set, research

**Automatic changes**
- Changes the companion is sure of are applied without asking (`src/companion/autoApply.ts`), each with an Undo on the phone:
  - Item History sales, grades and moves that match one recorded copy by name, mutations, stars and condition;
  - Gavels read in full from inventory panels;
  - accessories read in full from item labels, but only once Item History shows the item arriving (same name, mutations and condition, within 3 hours). A label can float over an item that is not yours, such as an auction before it is won or another player's plot;
  - stat refreshes after grading;
  - authentications paired with one copy and one certificate stack.
- Undo keeps only the records a change touched. Ids are derived from the proposal, so they are stable.
- Everything else still waits on the phone:
  - toasts without mutations or condition;
  - several copies that fit;
  - a condition that differs, since condition wears down after recording;
  - an unknown slot;
  - a certificate whose result was not seen.
- The toggle is in Settings → Ally companion.
- Matching reads hand-written mutations with `+`, `;` or spaces between tags.

**Notifications**
- The phone subscribes to Web Push in Settings. On an iPhone this needs the Home Screen app, iOS 16.4 or later.
- The `ally-push` Edge Function sends to the owner's own subscriptions (`sh_push_subscriptions`, own rows only).
  - Encryption and VAPID signing use WebCrypto. They are checked against independent libraries and unit tests.
  - The VAPID key pair is created on first use and stored where only the service role can read it.
- The companion notifies when a delivery adds review items, and when the daily Item History catch-up is due.

**Locations**
- Item History moves set `location`: storage box, shelf, Lost & Found, and back to the inventory.
- Washing sets the new condition.
- A plot pickup of a recorded copy is a move, not a new item.
- Equipment shows the location.

**Home**
- *What to grade:* Best Set pieces, ungraded first, then 1★, then 2★, with the learned star value.
- Cleaning is described only by what is known: condition, and sale value.

**Worn set**
- `readTotalBonuses` reads the Arrow and Luck lines of TOTAL BONUSES. Both must read cleanly, from the same Windows OCR seen in run 1.
- Home says whether the set you are wearing is the Best Set, and if it is not, which three pieces to wear. The companion still never equips anything.

**Research**
- Every Item History action (non-wearables too), every item read in full, and every authentication result paired with its certificate are uploaded once to `sh_research_observations` (own rows only).
- Auctions won (lot and winning bid, from the AUCTION WON screen) are recorded too.
- Summary views (`sh_research_counts`, `_mutations`, `_auth`) feed a Research section in Settings.
- These are observations, not findings. The optimiser rules do not change.

**Not yet read** (no recorded frames to test against):
- inventory and storage-crate grids;
- the HUD Luck total and weather/event banners;

- trading/listing screens.
