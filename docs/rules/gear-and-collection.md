# Authoritative gear and collection rules

Owner-confirmed on 21 November 2026; Arrow minimum raised to 120% by the owner on 1 December 2026. This document supersedes older policy descriptions in the repository, including the old Arrow band/closest-target rules and the earlier 95% minimum. Version 3.4.0 implements these rules and the reviewed inventory through schema 23; destinations are recalculated after changes.

## Complete inventory and evidence

- **20 December 2026 (schema 25): the owner's complete gear inventory is 230 pieces: 97 Head, 84 Back, 49 Wrist.** It is evidenced in [the 20 December inventory](../audits/2026-12-20-gear-inventory.json): 246 photos, each checked against the transcription. Stored records that match a piece keep their id, favourite, location and any stars or condition the photos could not show. Records with no match are removed, as the owner confirmed. Backup restores keep their own gear. The 21 November notes below are history.
- Large inventories are pruned before every Head × Back × Wrist set is enumerated. A piece is dropped only when a same-slot piece is at least as good on every scored stat and Mutated Luck contribution, and strictly better on a stat that every ranking sees. A dropped piece never has a contextual effect. The Best Set, contextual sets, specialist sets and their ties are therefore unchanged, and Home's Luck range is still computed over every set.
- Certificate analysis tries each roll on a piece against only the companion pairs (one piece from each other slot) that no other pair beats outright. A pair is beaten only when another is identical or clearly larger on every scored stat, by more than 1e-6, so rounding can never turn a dropped pair into a tie. Auction sets compare Arrow band distance first, so only the sets closest to the band are ranked further. Both shortcuts are exact and are checked against brute force in `src/engine/enumerationPruning.test.ts`.

- Current records contain **85 distinct copies**: **40 Head, 29 Back, 16 Wrist**. The initial 80-copy report omitted five copies subsequently identified in the seven-accessory follow-up.
- Source: 78 photographs in `SHG1.zip`–`SHG8.zip`, two initial reported additions, and five copies in the [seven-accessory review](../audits/2026-11-21-seven-accessories.md). Different copies with the same name must remain separate.
- The two additions are Safe Wristband (14% Arrow reduction, +17% Bid Zone) and Gold Gem Backpack (11% Arrow reduction, +2.8% Tip Chance, -5% Luck).
- The new Safe Wristband is separate from both photographed Safe Wristbands. Its mutation, grade, condition and value are unspecified. The Gem Backpack's grade, condition and value are unspecified.
- Canonical evidence: [80-copy photo-era JSON](../audits/2026-11-21-inventory.json) plus [five additions and two corrections](../audits/2026-11-21-seven-accessories.json). Reviewed destinations: [CSV](../audits/2026-11-21-collection.csv), [assessment](../audits/2026-11-21-collection.md).
- Recommendations do not mean an item has been moved or disbanded. All 85 remain recorded as owned until the owner records an actual change.
- Gavels and charms are separate from these 85 accessories; the photos do not establish a new complete gavel/charm inventory.

## Best worn setup: unchanged auction priorities

1. Select one Head, one Back and one Wrist from confirmed accessory stats.
2. Arrow reduction is a **minimum threshold** of **120%**. It is not an exact target or a band. It is a floor: the Home slider may raise it to explore, but no setting, backup or restore can lower it below 120%.
3. Below the minimum, minimise the Arrow shortfall before considering other stats.
4. At or above the minimum, extra Arrow earns no reward and incurs no penalty. **Maximise Luck**.
5. Equal Luck: maximise **Bid Zone Width**, followed by **Bid Recovery**, **Energy Drink Time**, **Tip Chance**, then **NPC Offers Bonus**.
6. Walkspeed is never a selection/tie-break criterion. Fishing, fish tanks and bait are excluded.
7. All game passes are owned. Never assume a missing game pass limits the setup.
8. The optional Luck slider is an exploration tool; it must not bypass the Arrow minimum. The collection assessment's future-best protection refers to the auction policy above, rather than preserving every artificially lower Luck target.
9. Each UI view, optimiser and certificate comparison must use the same ordering. Do not change gear-selection priorities to favour collection rarity or monetary value.

## Luck, authenticating and displayed stats

- Fixed routine assumptions: **Golden Hour +100 Luck**, **Droughtbreaker 0 stacks**, **Intermission 0 Luck**. Golden Hour is its maximum, not guaranteed immediate session Luck. Its rolled number (0.5–2%) is only the charging rate: once charged it stays charged, and auctions do not use it up (owner-confirmed 20 Dec 2026), so the rate does not change its value in the optimiser. Intermission is a one-auction boost, not routine permanent Luck.
- Droughtbreaker can add its recorded Luck per stack, up to five stacks. Use active/sensitivity states to protect useful alternative items without claiming a published average.
- Gear Luck, conditional Luck and gavel/charm Luck must not be silently mixed in comparisons. Display comparisons on the same basis.
- The photographed numeric stats already include any displayed authentication changes. Keep native stats and authentication separate before importing into the runtime `GearItem` format.
- For blue numeric authentication, subtract its displayed contribution from native stats, then store that contribution once as authentication. In-game negative Arrow speed corresponds to positive internal Arrow reduction.
- Void Elegant Business Backpack shows Luck103, previously80, with Focused+28% to Luck. Preserve native80 and observed authentication delta23; do not add28 percentage points or count the change twice.
- Mutated Luck is a Head authentication that sums one bonus for each worn accessory's strongest eligible mutation: Silver5, Gold10, Corrupted15, Diamond20, Gem25, Chrome30, Hologram35, Void40, Secret45, Rainbow60, Onyx75 Luck.
- Mutated Luck uses only the strongest eligible mutation on each accessory, even though display selection considers combined mutation value. Diamond+Silver therefore contributes the Diamond bonus, not Diamond plus Silver.
- Emerald's Mutated Luck contribution is not established by the supplied table. Unknown contributions must remain explicitly unverified, not silently become confirmed zeroes in a safety proof.
- Condition and grading metadata must remain as observed. Do not invent missing digits, unpublished grading odds or stat multipliers.

## Display collection

1. Worn setup takes priority: never remove a necessary worn piece solely to display it.
2. Group by actual gear type/base name and slot. Different stat rolls, grades and mutation prefixes are copies of the same type, not separate collection types.
3. Reserve **one separate best remaining copy** per type for physical display. A worn copy does not also satisfy the display requirement.
4. Prefer the **best combined mutation value**, including stacked mutations. Do not simply select the highest single mutation tier or highest total item price.
5. For comparable, verified value multipliers, combine the mutation stack. Example: Diamond8 × Silver2 =16 outranks Chrome12 for display. These are value multipliers, not Luck bonuses or drop probabilities.
6. Use the higher observed item value to break equal mutation-stack choices. Price must not replace mutation ranking when grade/condition could explain a price difference.
7. Unverified stack multipliers or missing tie-break prices leave the affected choice provisional. Retain competing copies until resolved; never fabricate a multiplier or value.
8. Keep slot locks and quality/condition labels distinct from mutations. Exclusive/Limited labels or Mint condition must not automatically gain invented multipliers.
9. Diamond+Silver Steampunk Goggle is the reviewed display choice; the Chrome copy stays in storage for its useful Luck/Arrow combination.
10. Chrome Tactical Vest is reserved for wearing. Emerald Tactical Vest is the reviewed remaining display candidate; its uncertain mechanics must not justify removing another useful copy.
11. Jellyfish Wristband has no spare photographed copy. Wear the existing Diamond copy; another physical copy is needed to display that type separately.

## Storage chest

- Keep duplicates that could be useful in current, contextual or future best auction setups.
- Protect Luck/Arrow/Zone trade-offs, useful authentications, mutation benefits through Mutated Luck, worthwhile certificate targets and plausible grading potential.
- A cheap or lower-mutation copy is not automatically disposable. Grade, price and visual rarity do not substitute for its actual stats.
- Keep any item without a sound disposal proof. Not winning a sample of future scenarios is not proof of irrelevance.
- A display copy remains retained and may be reassigned to wear/storage if a later setup changes. Recalculate the display reserve when worn gear changes.

## Safe disbanding

An item can be recommended only if all applicable requirements hold:

1. It is not required for the worn setup or the separate display collection.
2. It has no unresolved information that could affect its safety and is not owner-locked.
3. It is not protected as a useful current/future alternative or meaningful certificate/grading candidate.
4. A specific **retained** same-slot replacement proves it unnecessary under the auction policy. Check both observed and native auction stats, authentication identity, mutation Luck contribution and grading potential.
5. For the reviewed seven copies, the retained witness has componentwise no-worse current/native auction stats, no-worse Mutated Luck, matching authentication, a compatible Focused target and equal/lower recorded grade. The witnesses' Walkspeed differences do not change Focused targeting in these seven pairs.
6. Disposal must remain safe when all recommended copies are removed together. A witness must not itself be discarded without an independently retained replacement.
7. Sampled loadouts support a proof but never replace it. Do not claim to guarantee unknown future game mechanics.
8. Sort eligible copies by their **current displayed item value, lowest first**. This is not the amount of a guaranteed disband reward.
9. Unknown prices remain unknown and prevent an unqualified complete price ordering. Do not assign zero to an unpriced item.
10. Recommendations never automatically delete inventory records or perform in-game actions. Keep all 85 until an actual owner-confirmed removal.

The reviewed order is Tactical Mask$2,948.82; Green Ghillie Vest$3,601.80; Tactical Mask$3,919.86; Bullet Sash$8,862; Military Stopwatch Wristband$11,215.26; Tactical Vest$15,872.76; Spec Ops Fedora$125,504. Exact copy identifiers and retained witnesses are in the assessment.

## Unknown evidence and provisional totals

- IMG_8407 is Witch Robe but shows the previous Tactical Vest tooltip. Do not transfer those stats to Witch Robe.
- IMG_8420 is Safe Wristband$700.44 but shows the previous Pickle Wristband tooltip. Do not transfer those stats.
- Keep both items; exclude their unconfirmed stats from any claim of a complete-inventory optimum. Missing condition digits alone do not erase otherwise readable stats.
- Current plan at the 120% minimum: **3 worn, 55 display, 20 storage, 7 recommended disbands =85** (the same 7 disbands as at 95%; the Chrome Tactical Vest moves from worn to display). One display copy and one storage copy still require stat verification. The new Safe Wristband's unspecified mutation/value can also affect its eventual display tie-break.
- Best setup at the 120% minimum: Spec Ops Dominus(-80% Arrow,+34% Recovery), Luxury Backpack(+104 Luck,+16% NPC, Arrow certificate -21%), Diamond Jellyfish Wristband(-32% Arrow,+54 Luck): **133% Arrow reduction,158% gear Luck,0% Bid Zone**. No owned set reaches 120% with more Luck.
- Previously worn at the 95% minimum (and seen in game on 1 December 2026): Spec Ops Dominus, Chrome Tactical Vest(+110 Luck,Golden Hour), Diamond Jellyfish Wristband: **112% Arrow reduction,264% gear Luck** under routine assumptions. It does not meet 120%. The previously recorded four-gavel arrangement adds52 charm Luck, giving316 total; it was not re-verified in the78 photos.

## Certificates, gavels and recording policy carried forward

- Prefer worthwhile improvements with modest risk; no paid certificate refills/rerolls. Compare keeping the current bonus against the full resulting setup, including losses from replacing existing authentication.
- Honour certificate family, tier and slot restrictions, including Premium, Limited and Carnival.
- Owner probability assumption (21November2026): each different mod type in the true certificate/slot pool has equal probability1/N. Improvement means a strict gain in the re-optimised current Neutral best set under selected fixed bonuses, not merely a wanted mod or Day/Night/Rain-only gain.
- Equal mod-type chances do not establish a distribution for numeric strengths. Sum1/N for guaranteed-improving types to get the lower bound, and for possibly-improving types to get the upper bound. A pointpercentage is valid only when bounds agree. Do not label this assumption as published game odds.
- Confirm a certificate record before deducting one owned unit, updating its item and recording history. Editing history alone must be clearly distinguished from correcting current gear.
- **21 December 2026 (schema 27): five gavels can be placed.** The owner's complete gavels are 14 (4 placed, 10 in the inventory) and the spare charms are Mosaic 15, 15, 13 and Clover 25, 19; earlier gavel/charm lists are replaced (owner confirmed). The placed Mosaic is 25%. A placed tooltip's "Rainbow +67% (Clover +27%)" is Rainbow 40 plus the Clover's 27.
- **24 December 2026 (schema 28): new items, added once.** Crypto Necklace (Head, Secret; Gold; Pure, 3★, +190% Luck, $2,168,496, 72%), Gingerbread Dominus (Head, Gold; Limited, 3★, +166% Luck, −82% Bid Arrow Speed, $233,856, 53%) and a Rainbow +153% gavel (3★, no charm, $8,120, 53%). Stats are the totals the tooltip shows; its "+N% from Secret/Gold" part is already included.
- **24 December 2026 (schema 29): Premium roll.** The Gingerbread Dominus (Luck 166, Arrow 82) rolled Mutated Luck; 5 Premium certificates are left.
- Recommend five owned gavels with their actual attached charms. Keep proposed rearrangements separate until the owner records making them in game.
- Clover adds percentage points on top of the gavel's mutation percentage:101+28=129.
- Mosaic counts itself; only the best placed Mosaic counts, granting its percentage for each different placed charm type. Previously recorded13 ×4=52 general Luck.
- Preserve existing gavel/charm records, certificate quantities, owner locks, history and subsequent corrections when implementing this inventory review. Schema 23 appends only missing reviewed copies and does not reset an existing store.

## Seven-accessory review clarification

- Two exact matches were already assessed: the $11,215.26 Stopwatch (disband recommendation, still owned) and $232,407 Hologram Jacket (display). Conditions 57% and 88% are now confirmed.
- Five distinct missing copies are added: Tip7.4 Tactical Vest, Limited Candy Corn Antlers, Gold Sailor Bag, Gold/Sapphire/Fortified Tactical Vest, and Luck58/NPC8.6 Stopwatch. All five are retained; two for display and three in the chest.
- The historical Antlers had condition76, Energy12 and NPC3.6. It is not evidence that the newly reported condition91, Tip2.2/NPC-1.5 copy was previously recorded.
- The high-value stacked Vest and Emerald Vest remain protected display contenders until their combined-value order is established. Research found conflicting stacking descriptions and no verified Fortified factor; do not silently change the existing display rule or fabricate a factor.
- Grading or regrading any item gives 1★ 36%, 2★ 54%, 3★ 10% (owner-reported, 21 Dec 2026). Grade ungraded and 1★ pieces (1★ improves 64% of the time and cannot get worse); keep 2★, because a regrade drops it to 1★ more often than it reaches 3★ and loses stats on average.
- Star colour and rarity are recorded as supplied, without inventing additional stat or price multipliers. “No stars displayed” is unknown grade, not a confirmed grade zero.
