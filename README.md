# Storage Hunters Optimiser

Mobile-first offline PWA for Storage Hunters: Open World.

[Open the app](https://joepepper1990.github.io/storage-hunters-gear-optimizer/)

## Current authoritative inventory and rules — 20 December 2026

The current records contain **230 accessories** (97 Head, 84 Back, 49 Wrist): the owner's complete gear inventory, transcribed from 246 photos and then checked photo by photo. That check corrected 37 values, two stats, two tag sets and two names to what the game shows. It also added stars for 205 pieces and condition for 157. Pieces that are not in this inventory are no longer recorded as owned.

- [20 December complete gear inventory](docs/audits/2026-12-20-gear-inventory.json)

The 21 November records below are kept as history.

- [Full agreed rules](docs/rules/gear-and-collection.md)
- [Seven-accessory comparison and decisions](docs/audits/2026-11-21-seven-accessories.md)
- [Five additions and two existing-copy corrections](docs/audits/2026-11-21-seven-accessories.json)
- [Original 80-copy evidence, with confirmed metadata corrections](docs/audits/2026-11-21-inventory.json)
- [Current collection assessment](docs/audits/2026-11-21-collection.md)
- [85-item spreadsheet](docs/audits/2026-11-21-collection.csv)

The current rule is **120% minimum Arrow reduction → maximum Luck → Bid Zone**, with no overshoot penalty. Wear the best setup first; display a separate remaining copy based on combined mutation value; retain useful future copies; disband only proven surplus, lowest displayed value first. Current destinations: **3 worn, 55 display, 20 chest, 7 discard recommendations**.

Version 3.3.1 appends the five additions once through schema 23, preserving saved edits and matching manually entered copies. Witch Robe and one photographed Safe Wristband still have unconfirmed stats and remain protected. Earlier version descriptions below are historical.

## Version 3.1

- Home: saved Arrow reduction target slider (100% default), best Head/Back/Wrist and faster/slower alternatives.
- Rank every trio by closest Arrow target, highest Luck, widest Bid Zone, then Recovery, Energy, Tip and NPC. Walkspeed and fishing are excluded. These priorities are user preferences, not game drop probabilities.
- Golden Hour defaults to +100 Luck; Droughtbreaker defaults to zero stacks with 0–5 control. Intermission defaults to zero with 0–125 control because it is spent on one auction.
- Equipment: best set, expandable Keep list, conservative discard review, editable inventory and Gavels.
- Gavels: four explicit recommendations with current charms, preserving Mosaic Luck before a heuristic mutation-value comparison. Descriptive names, attached charm editing, listed spare charms and optional 50-gem single-attachment opportunities. Destination charm unlock is required; no in-game action is performed automatically.
- Certificates: possible improvements and backup protection; no published chance figures or paid reroll prompts. Unknown ranges stay unknown. Carnival slot restrictions and five effects come from owner-supplied in-game screenshots. The Thanksgiving certificate is the game's Certificate of Alienticity (owner-confirmed): it rolls Haggler, Anti-Gravity Field, Safecracker, Grade Re-Roll, Exhibitor or Rush on any slot. None adds auction Luck, Arrow or Bid Zone, and their strengths are unknown.
- Settings: theme, backups, optional existing cloud sync and maintenance.

## Historical inventory and confirmed mechanics (3.1)

The 3.1 inventory was 41 Head, 13 Back, 9 Wrist, 5 Gavels and the 10 best listed spare charms. The accessory inventory is superseded by the 80-copy snapshot above. Grade and condition remain absent when unknown; neither is inferred from value. Displayed values are metadata.

Base stats and blue certificate bonuses stay separate. The Void Elegant Business Backpack has original Luck 80 plus an observed Focused delta of 23, displaying 103. Replacing the certificate removes that delta.

The in-game Mutated Luck screen confirms: each worn accessory contributes only its strongest listed mutation. Silver 5, Gold 10, Corrupted 15, Diamond 20, Gem 25, Chrome 30, Hologram 35, Void 40, Secret 45, Rainbow 60 and Onyx 75. The effect itself is head-only; the contribution sums Head, Back and Wrist.

Mosaic counts itself, applies only the strongest placed Mosaic and grants its roll per distinct placed charm type. The owner's current four distinct types give 4 ×13 =52 Luck. Clover adds percentage points to a gavel's best native mutation boost; Secret101 +Clover28 =129.

## Certificate limits and discard protection

Effect selection probabilities and several roll-strength ranges are unpublished. Internal sample comparisons are opportunities, not official odds or guarantees. A Use requires either an unaffected complete backup for every checked context/state or a proof that every possible effect adds only nonnegative value to a clean item. Existing blue bonuses are still evaluated as replacement costs. Recommendation order compares the resulting Arrow/Luck/Zone sets, without assuming outcome probabilities. Consider requires no sampled loss and no unresolved downside. Current blue bonuses are removed before evaluating replacements. Carnival unknown magnitudes are not invented.

Discard requires a same-slot replacement proof with equal native/effective Arrow, no worse relevant native/effective stats or mutation contribution, compatible effects and strict improvement. A strongest-native-stat guard protects future Focused opportunities. Favourites, unresolved effects and current certificate targets are kept. Missing a sampled future role is never proof of disposal.

Schema21 applies the owner's complete new inventory once on startup. Matching items retain identity/favourites, and explicit backup restores preserve their inventory. Later edits are not reseeded. Existing certificate quantities and roll history are retained.

## Development

```sh
npm ci
npm test
npm run build
npm run dev
```

Historical algorithm tests use explicit pre-November fixtures; current requirements and inventory are covered separately. GitHub Actions tests, builds and deploys main to GitHub Pages.


### 3.2: compact auction workspace

- Teal/slate mobile layout, grouped auction stats, compact gear cards and expandable detail.
- Navigation stays outside the scrolling content pane. Switching pages starts at the top.
- Linked Arrow and gear Luck sliders: the last slider moved controls the closest-match goal. Arrow ties maximise Luck; Luck ties favour the chosen Arrow target, then Bid Zone and secondary auction stats.
- Fixed passive assumptions: Golden Hour +100%, Droughtbreaker 0 stacks, Intermission 0%. Charm Luck is shown separately from the gear Luck slider.
- Certificate summaries show potential, unknown exact odds, replacement risk and possible set. Unpublished probabilities are never presented as measured chances.
- Discard proofs preserve different Luck contributions so later slider choices remain possible. Inventory search and short batches reduce scrolling.
- Saved inventory, charms, certificate quantities and history are preserved.


### 3.2.1: Arrow minimum

Arrow is a minimum threshold of 120% (raised from 95% on 1 December 2026); it can be raised on Home but never set lower. Below the minimum, the smallest shortfall wins. At or above it, maximise Luck, then Bid Zone and other auction tie-breaks. Extra Arrow receives no reward or penalty. The Luck slider explores only sets with the best attainable Arrow shortfall. Older closest-target preferences and saved minimums below 120% are raised to 120%; inventory and history are preserved.


### 3.2.2: mobile dialog actions

Shared dialogs render above the app scroll layer. Form fields scroll independently while Save/Cancel stay visible at the bottom of the dialog, including on short mobile viewports. Mobile input text avoids Safari focus zoom. Inventory and history remain unchanged by the update.


### 3.3.0: live 80-item collection and improvement probability

- Loads all 80 accessories with a once-only schema 22 migration, preserving matching identities, favourites, history, certificate quantities, gavels and charms. Later edits, removals and explicit backup restores are not reseeded.
- Equipment shows Best Set, Display, Chest Storage and Discard, followed by the existing gavel section. Display reserves a separate copy by combined mutation value. Discard requires a retained replacement proof and sorts by known item value.
- Certificate cards show the probability of improving the re-optimised current Neutral best set, assuming equal chances for each mod type (1/N). Unknown strength distributions produce conservative bounds; contextual-only gains do not inflate this probability.
- Unconfirmed stats are excluded from selection and certificate targets. Verification is required before those records can be used. Carnival results retain their correct certificate family.

### 3.3.1: seven-accessory reconciliation

- Adds five missing copies, confirms two existing copies without duplication, and preserves exact rarity, star colour, condition and discovery metadata.
- Keeps the best setup and existing discard recommendations; retains the five additions for display or chest alternatives.
- Schema 23 appends only missing reviewed copies. Existing edits, certificate history, favourites and explicit imports remain intact; subsequent removals are not reseeded.
