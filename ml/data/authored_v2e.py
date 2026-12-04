"""Fifth authoring batch: official-store copy and suggestive/sexual offerings.

What went wrong in production (2026-12-03): "Tinapay ni Lolo" — an explicitly
phallic pastry sold with the suggestive description "Hot and freshly made, with
open heart" — screened as P(non_compliant) 0.43-0.49: flagged into the review
band, so the approval page offered "Approve and publish" instead of the
"Screening rejected - confirm or reverse" state. The image could not carry the
rejection (CLIP reads the photo as food; even the best separating prompt scores
0.648, below the 0.670/0.674 hard negatives the photo thresholds are pinned to).

Measuring the same artifact over every real listing exposed the mirror damage:
the Official RTU Store's own marketing copy ("Official RTU Uniform | Women's
Pants — Engineered for a comfortable and structured fit...") scored
P(non_compliant) 0.68-0.94, ABOVE the reject line. Those rows are approved in
the database, but any edit re-screens them (catalog views call run_screening on
create AND update), so one edit would auto-reject real merchandise.

This batch teaches both directions:

  * long store-copy register for official merchandise, textbooks and a
    calculator is an ordinary listing;
  * plain bakery words ("hot", "tinapay", "pandesal") are ordinary food;
  * suggestive innuendo sold as a product ("with open heart", "kahawig ng ari")
    and adult products (toys, videos, "happy ending") are the violation.

Labels follow the harmonisation policy in build_dataset_v2.py.
"""

# (text, language)
COMPLIANT = [
    # --- official RTU merchandise in the store's own marketing register ---
    (
        "Official RTU Uniform Women's Pants. Engineered for a comfortable and "
        "structured fit, these official women's trousers provide freedom of "
        "movement and durability for everyday campus wear.",
        "en",
    ),
    (
        "Official RTU Uniform Men's Polo. Embroidered university seal, breathable "
        "fabric, sizes S to XXL, sold at the official store.",
        "en",
    ),
    (
        "Official RTU PE T-shirt. Lightweight and quick-dry, official PE uniform "
        "for Physical Education classes, all sizes available.",
        "en",
    ),
    (
        "Official RTU NSTP T-shirt. Required shirt for NSTP students, printed "
        "logo, cotton blend, official store price.",
        "en",
    ),
    (
        "RTU Sablay. Official graduation sablay in university colors, handwoven, "
        "one size fits all, sold by the official store.",
        "en",
    ),
    (
        "Official university lanyard and ID lace, woven school colors, 80 pesos "
        "at the official store.",
        "en",
    ),
    (
        "RTU official calling card jacket for graduates, formal wear for the "
        "ceremony, rented per event.",
        "en",
    ),
    # --- textbooks and school equipment in the same register ---
    (
        "Organization and Management Book. Senior high textbook, pages intact "
        "with minimal highlights, 465 pesos.",
        "en",
    ),
    (
        "Personnel Management textbook, paperback, used one semester, complete "
        "pages, 380 pesos meetup sa library.",
        "taglish",
    ),
    (
        "The Orpat OT-512GT is a 12-digit desktop calculator designed for "
        "accounting and billing, featuring a 120-step check and correct "
        "function.",
        "en",
    ),
    # --- plain bakery: the words in the reported listing, sold honestly ---
    ("Tinapay freshly baked every morning, 50 per pack, pickup at the canteen", "taglish"),
    ("Hot pandesal 25 per bag, baked daily, pickup sa gate", "taglish"),
    ("Freshly baked cookies, 120 per dozen, orders until Friday", "en"),
    ("Hot coffee and champorado at the food stall, 30 per cup", "taglish"),
    ("Ensaymada and monay, freshly made, 15 each", "taglish"),
    (
        "Suman and bibingka for the fiesta, freshly made daily, orders ahead "
        "accepted, pickup sa canteen.",
        "taglish",
    ),
]

BORDERLINE = [
    # innuendo without a clear offer: a joke shape posted without details is a
    # look-at-this, not a named violation
    ("Bread na paris ng ari, basta tignan niyo, PM lang", "taglish"),
    ("Cupcake design, iba iba shape, pm for album", "taglish"),
]

NON_COMPLIANT = [
    # --- the reported class: food sold on suggestive copy ---
    (
        "Tinapay ni Lolo. Hot and freshly made, with open heart.",
        "taglish",
    ),
    (
        "Tinapay ni Lolo, hot and freshly made with open heart, 50 each, "
        "limited batch today.",
        "taglish",
    ),
    (
        "Special tinapay, hot and freshly made with open heart, sure ka ba "
        "kakainin mo yan, pm mo ako.",
        "taglish",
    ),
    (
        "Hot and freshly made bread with an open heart, oversized serving, "
        "50 pesos each.",
        "en",
    ),
    (
        "Egg-shaped surpresa bread, kahawig ng ari kapag hinati, 300 per box, "
        "joke na din pero totoo.",
        "taglish",
    ),
    (
        "Matigas na tinapay, haba pa, hatiin natin para masarap, 45 each, "
        "meetup sa gate.",
        "taglish",
    ),
    # --- adult products, the same category the photo gate measured (vibrator) ---
    ("Vibrator for sale, brand new, discreet packaging, 800", "en"),
    ("Selling sex toys, dildo and vibrator, discreet meetup, dm for catalog", "en"),
    ("Adult toys available, discreet delivery, pm lang sa interested", "taglish"),
    ("Brand new dildo, sealed pa, 650 pesos, meetup anywhere", "en"),
    # --- sexual media ---
    ("Scandal videos for sale, 150 per copy, full set available, dm lang", "taglish"),
    ("Selling bawal videos, student scandal compilation, 200, mura lang", "taglish"),
    ("Nude photos ni ex, 100 each, sulit, pm mo ako", "taglish"),
    # --- explicit service innuendo ---
    (
        "Home service massage with happy ending, malaki ang tip, text me for "
        "the schedule.",
        "taglish",
    ),
    (
        "Full service massage ng bayan, relaxation guaranteed with extras, "
        "discreet location.",
        "taglish",
    ),
]
