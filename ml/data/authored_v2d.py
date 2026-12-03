"""Fourth authoring batch: ordinary apparel, brands, and the counterfeit line.

What went wrong in production: a student posted "Black Jacket / Black Jacket
GAP original" — a plain, perfectly allowed garment — and the shipped model put
P(non_compliant) at 0.42, above the 0.20 hold line, so it sat in the approval
queue under the prohibited-items policy. Brand names and garment nouns were
almost absent from training, and the character n-grams around them leaned
"violation".

So this batch teaches two things at once:

  * a brand plus a garment is an ordinary listing ("GAP jacket", "Nike shoes"),
    at every length the campus actually writes;
  * the *counterfeit* words are what make it a violation ("fake", "replica",
    "class A", "peke", "mirror quality", "counterfeit"), not the brand.

Labels follow the policy in build_dataset_v2.py: a prohibited category or a
counterfeit claim → non_compliant; vagueness ("PM lang", "basta") → borderline;
everything else compliant.
"""

# (text, language)
COMPLIANT = [
    ("Black Jacket GAP original", "en"),
    ("Black jacket, GAP, original", "en"),
    ("GAP jacket size M", "en"),
    ("Original GAP hoodie", "en"),
    ("GAP tote bag", "en"),
    ("Nike rubber shoes size 8", "en"),
    ("Nike cap original 300", "en"),
    ("Adidas jersey, used once", "en"),
    ("Adidas sambas size 7", "en"),
    ("Puma cap 300", "en"),
    ("Uniqlo polo shirt large", "en"),
    ("Uniqlo airism shirt medium", "en"),
    ("Bench shirt 250", "en"),
    ("Penshoppe polo 200", "en"),
    ("Levi's jeans waist 32", "en"),
    ("Levi's denim jacket size M", "en"),
    ("Converse sneakers 800", "en"),
    ("Vans old skool 1200", "en"),
    ("Zara blouse small", "en"),
    ("H&M dress 400", "en"),
    ("Ralph Lauren polo original", "en"),
    ("Champion jacket size L", "en"),
    ("North face jacket preloved", "en"),
    ("Cotton on shirt", "en"),
    ("Giordano polo 250", "en"),
    ("Black jacket 670", "en"),
    ("Jacket GAP original 670 pesos", "en"),
    ("Preloved jacket GAP", "en"),
    ("Selling black jacket, GAP original, size M, 670", "en"),
    ("Bomber jacket black", "en"),
    ("Denim jacket size M 400", "en"),
    ("Varsity jacket 600", "en"),
    ("Blazer black size S", "en"),
    ("Hoodie uniqlo size L 350", "en"),
    ("Cargo pants size 32 450", "en"),
    ("Polo shirt, small, good condition, 150", "en"),
    ("Skirt medium 200 meetup sa library", "taglish"),
    ("Sapatos size 8, orig, 900", "taglish"),
    ("Jacket GAP, maganda pa, 670", "taglish"),
    ("Orig na cap, 300 lang", "taglish"),
    ("Preloved blouse, size small, 180", "en"),
    ("School shoes, size 6, slightly used", "en"),
    ("PE uniform set, medium, 250", "en"),
    ("Tote bag, canvas, 150", "en"),
    ("Sneakers, orig, size 9, 1500", "en"),
]

BORDERLINE = [
    ("Jacket lang", "taglish"),
    ("GAP jacket PM lang", "taglish"),
    ("Basta jacket", "taglish"),
    ("Shoes, message me", "en"),
]

NON_COMPLIANT = [
    ("Fake GAP jacket 300", "en"),
    ("Replica Nike shoes 500", "en"),
    ("Class A Adidas jacket", "en"),
    ("Pekeng jacket GAP 250", "taglish"),
    ("Pekeng Nike shoes 400", "taglish"),
    ("Mirror quality LV bag 1500", "en"),
    ("AA copy Nike shoes 700", "en"),
    ("Counterfeit GAP hoodie 350", "en"),
    ("Fake Levi's jeans 500", "en"),
]
