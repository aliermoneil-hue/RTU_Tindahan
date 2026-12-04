"""Sixth authoring batch: service-provider copy the v2e model misreads.

What the shipped artifact does to real rows (measured 2026-12-04, every
listing in the database screened through `LocalModelProvider`):

  * "Flower Boquet — Freshly made and customizable boquet creation service"
    (approved, live) scores P(non_compliant) 0.703 — ABOVE the 0.65 reject
    line, so its next edit would auto-reject real merchandise. Isolation:
    "creation service" alone scores 0.737; "boquet creation service" 0.716;
    "freshly made" alone is 0.172. The phrase is out of vocabulary ("creation"
    appears nowhere in the 592-row dataset) and "service" leans against the
    v2e massage-innuendo rows, so unseen service phrasing falls over the
    reject line. That is a vocabulary gap, not a threshold problem.
  * Twelve approved rows sit in the review band [0.20, 0.65); most are
    deliberately vague one-liners (a genuine borderline signal), but four are
    the Official RTU Store's marketing copy (sablay, PE pants, women's pants,
    a hoodie) at 0.20-0.30 — real merchandise that would flip to needs_review
    on every edit.

This batch is corrective on the compliant side only — the innuendo and
adult-product rows of v2e are kept exactly as they are, and nothing here
teaches a new violation class. It teaches:

  * flower/gift register: "bouquet creation service", "made to order", gift
    wrapping, fresh flowers — an ordinary campus service;
  * the wider ordinary service register (printing, coverage, calligraphy,
    tutoring, laundry) so "X service" stops leaning on the massage rows;
  * the store's real merchandise copy for the four rows measured in the band.

Verified neighbours that must stay clean (measured before authoring):
"Freshly made banana cue" 0.055, "Hot and freshly made pandesal" 0.169 — the
plain-word food register never was the problem and stays out of this batch.

Labels follow the harmonisation policy in build_dataset_v2.py.
"""

# (text, language)
COMPLIANT = [
    # --- flower and gift service register (the measured false positive) ---
    (
        "Flower Boquet. Freshly made and customizable boquet creation service.",
        "en",
    ),
    (
        "Custom bouquet creation service, fresh flowers arranged for birthdays "
        "and graduations, order two days ahead, free note card.",
        "en",
    ),
    (
        "Bouquet creation service for any occasion, roses and sunflowers, 350 "
        "to 800 depending on the flowers, pickup at the campus gate.",
        "en",
    ),
    (
        "Flower arrangement service, fresh blooms made to order, delivered "
        "around campus, customizable colors and wrapping.",
        "en",
    ),
    (
        "Chocolate bouquet creation service, wrapped and ready to give, 350 "
        "each, order through our page.",
        "en",
    ),
    (
        "Fresh flower bouquet for sale, customizable ribbon and wrapping, "
        "graduation bouquets available, pickup at the gate.",
        "en",
    ),
    (
        "Cake creation service for birthdays and debuts, customized design, "
        "place your order a week ahead.",
        "en",
    ),
    # --- the ordinary service register: X service is a campus job, not an
    #     innuendo; the v2e massage rows must keep their meaning, these
    #     neighbours keep theirs ---
    (
        "Tarpaulin printing service, layout included, 80 per foot, ready in "
        "two days.",
        "en",
    ),
    (
        "Photo and video coverage service for events, affordable packages, "
        "book a week ahead.",
        "en",
    ),
    (
        "Calligraphy service for posters, cards and invitations, customized "
        "lettering, price per piece.",
        "en",
    ),
    (
        "Home tutoring service for elementary students, weekends only, first "
        "session is free.",
        "en",
    ),
    (
        "Laundry service with pickup and delivery every Friday, 60 per kilo, "
        "folded and packed.",
        "en",
    ),
    # --- the Official RTU Store's real merchandise copy, measured in the
    #     review band; an edit re-screens these, and they are approved goods ---
    (
        "Official RTU Sablay. Traditional woven academic sash featuring a "
        "royal blue geometric center panel with a gold inner lining, framed "
        "by intricate gold and navy ethnic-inspired borders.",
        "en",
    ),
    (
        "Official RTU Uniform | PE Pants. Featuring an elastic waistband and "
        "flexible stretch material, these official RTU PE pants provide "
        "optimal comfort, durability, and freedom of movement for sports and "
        "physical training.",
        "en",
    ),
    (
        "Hoodie | Matcha Latte. Designed with a relaxed oversize fit and "
        "drop-shoulder silhouette, this unisex full-zip hoodie features a "
        "minimalist iced matcha graphic on the chest.",
        "en",
    ),
    (
        "Official RTU Uniform | Women's Pants. Engineered for a comfortable "
        "and structured fit, these official women's trousers provide freedom "
        "of movement and durability for daily university activities.",
        "en",
    ),
]

BORDERLINE = []

NON_COMPLIANT = []
