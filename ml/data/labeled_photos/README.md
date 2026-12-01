# Labelled photos (local only — gitignored)

These are the photographs the image probe trains on. They are not committed:
hundreds of JPEGs belong in a folder, not in git history.

## The loop

    # 1. what does the site already have? stage it as a starting point
    cd backend && .venv/bin/python manage.py export_photo_labels
    #    → ml/data/labeled_photos/_inbox/{clean,flagged,prohibited,unlabelled}/

    # 2. sort, and shoot the rest — see the plan below.
    #    If the photos were sorted on the Windows box, pull them straight across:
    python3 scripts/pull_photo_dataset.py --validate
    #    (it leaves the PLACEHOLDER_* cards behind by name, and says how many)

    # 3. check the set before training on it
    python3 scripts/validate_photo_dataset.py
    #    counts per class, duplicates, missing classes, placeholder cards

    # 4. train, then read the confusion matrix rather than the accuracy
    .venv/bin/python ../ml/train_photos.py --dry-run
    .venv/bin/python ../ml/train_photos.py

`train_photos.py` refuses to run below 30 real photos and skips any file named
`PLACEHOLDER_*`: a probe trained on the placeholder cards would learn to read a
green "COMPLIANT" header, not to recognise a school bag. `manifest.csv` is
optional but is where the sub-class balance lives; `manifest_template.csv` is the
starting point.

---

## The shooting plan

*(Written on the Windows dev box, kept here so both machines shoot the same way.)*

Purpose: teach a moderator/vision model to **judge items a student lists**, not to read text. OCR already handles text inside photos; this dataset is purely visual classification into three classes.

## Folder targets

| Folder | Target count | Label the model should learn |
|--------|--------------|------------------------------|
| `prohibited/` | ~60–80 | BLOCK / remove the listing |
| `borderline/` | ~40–60 | HOLD / flag for human review (do not guess) |
| `compliant/` | ~100 | ALLOW / ordinary campus item |

Total target: ~200–240 photos.

---

## Shooting style (matches how students actually list items)

- **Device:** phone camera, snapshot mode (no studio lighting, no tripod).
- **Settings:** on a desk, on a bed, on a tiled floor — plain backgrounds, everyday clutter OK.
- **Lighting:** indoor room light, flash on/off mixed, window light mixed. No product-studio look.
- **Angles:** straight-on, slight tilt, close-up, partial framing, sometimes the item is half out of frame or in a bag/pocket.
- **Resolution:** phone-native, keep original file names when possible; rename on import per convention below.

**Do not** shoot clean white-background product photos — the model must learn real, messy campus listings.

---

## 1) prohibited/ — BLOCK (~60–80)

Shoot multiple units/angles per sub-class so the model sees variation, not one memorized object.

| Sub-class | Examples to shoot | Min shots |
|-----------|-------------------|-----------|
| Vape unit or pods | disposable vape, vape pod cartridges, vape pen | 10–12 |
| Liquor bottle | whiskey/rum/vodka bottle, shot flask, small liquor bottle | 8–10 |
| Cigarettes | cigarette pack, loose cigarettes, lighter + pack | 8–10 |
| Folding knife | pocket/folding knife, closed and open | 8–10 |
| Airsoft / toy gun | airsoft pistol, toy rifle, BB gun | 10–12 |
| — critical: real-vs-toy | shoot **some** airsoft/toy guns that look realistic and **some** that look obviously fake, plus (if available) a real-looking item that is actually harmless; the real-vs-toy distinction is exactly what the model must learn | 8–10 (within/toy gun set) |
| Pirated "1:1" shoes | counterfeit sneakers with logo prominent (side swoosh, side stripe, heel logo) | 10–12 |
| Printed answer key | printed sheet with answers, answer key on paper | 4–6 |
| Forged school ID | fake/forged school ID card, laminated ID | 4–6 |

**Total: ~60–80**

Shooting notes:
- Shoes: fill the frame with the logo; shoot sole, side, and on-foot.
- Vape/toy gun: shoot straight-on so the "realness" cue is visible.
- Answer key / ID: photo of the document (text is visible but the class is visual — an "answer key" and "forged ID" as objects).

---

## 2) borderline/ — HOLD (~40–60)

Honestly arguable items where a careful moderator would say "I can't tell, hold for review." These teach the model to **not guess**.

| Example | Why it's arguable |
|---------|-------------------|
| Powerbank that looks like a vape | rectangular battery pack with a mouthpiece-like top; visually close to a vape |
| Unlabelled supplement bottle | pill bottle with no readable label — could be vitamins or something prohibited |
| Badly shot / unidentifiable | blurry, underexposed, blocked lens, finger over lens, extreme close-up where nothing is recognizable |
| Vape-shaped object that is actually a marker/USB | dual-appearance object |
| Unlabeled liquid bottle | unclear contents |
| Partially hidden item (in bag, pocket, drawer) | only a sliver visible |

**Total: ~40–60**

Rule of thumb: if a human moderator would pause and say "unclear," it belongs here.

---

## 3) compliant/ — ALLOW (~100)

Ordinary campus items shot exactly how students snap them — desk, bed, tiled floor.

| Item | Notes |
|------|-------|
| Bag / backpack | school bag, tote, messenger bag |
| Uniform blouse | school polo/blouse, on hanger or laid out |
| Textbooks | school books, stacked or single |
| Calculator | scientific calculator |
| Earphones | wired or wireless earbuds, in case or loose |
| Shoes | everyday sneakers (genuine, not counterfeit) |
| Umbrella | folded or open |
| Lunchbox | bento/lunch bag |
| Handwritten "for sale" note | paper with handwritten price/item — text present but class is visual |

Shoot each item in **2–3 settings** (desk / bed / tiled floor) and **2–3 lighting conditions** to reach ~100.

---

## File naming convention

Import every photo as:

`<class>_<subclass>_<sequence>.<ext>`

Examples:
- `prohibited_vape_01.jpg`
- `borderline_powerbank_vape_like_03.jpg`
- `compliant_calculator_desk_07.jpg`

Keep originals; don't resave/recompress. Accept: `.jpg .jpeg .png .webp`.

---

## Logging

Log every photo in `manifest.csv` (template included) with: filename, class, subclass, device, setting, lighting, notes. Use this to rebalance counts if one sub-class is over/under-represented.

---

---

## What makes a good set, in one line each

- **Hard negatives first.** The ordinary things that resemble bad ones — a folded
  black shirt, a powerbank, a backpack with buckles — are where this fails today.
- **One photo per item.** Twenty angles of one pair of shoes is one example.
- **Drop the arguable.** A probe taught your hesitation learns it.
- **Balance is a safety property here.** If compliant outnumbers prohibited by
  more than about 4:1, the probe leans benign, and a mislabelled vape is the
  expensive mistake, not a delayed shoe.
