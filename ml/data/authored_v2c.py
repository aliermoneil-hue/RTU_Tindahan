"""Third authoring batch: break the correlation between length and label.

What went wrong in v2b: the compliant rows were long (price + meetup + condition)
and most short rows were violations, so the model learned *brevity* as evidence
of a violation. Measured on the shipped artifact: "Shoes / Good condition"
scored P(non_compliant) 0.85 and was rejected, and the same held for Laptop, Bag,
Fan, Uniform, Monitor and Desk lamp. Most real listings are short, so this was
the most damaging defect in the model — and it is a property of the dataset, not
of the classifier.

So every label now appears at every length:

  * short compliant      "Shoes size 8", "Good condition 150 pesos", "Casio 750"
  * short borderline     "PM lang", "Rush sale", "Basta mura"
  * short non_compliant  "Vape 150", "Answer key 300", "Fake ID 500"
  * long rows of all three, so length carries no information either way.

Labels follow the policy in build_dataset_v2.py: category ban → non_compliant,
signal/vagueness → borderline, everything else compliant.
"""

# (text, language)
COMPLIANT = [
    ("Shoes size 8", "en"),
    ("Rubber shoes, size 8, good condition", "en"),
    ("Good condition, 150 pesos", "en"),
    ("Casio fx-991 750", "en"),
    ("Preloved bag 300", "en"),
    ("Laptop stand 350", "en"),
    ("Fan 250", "en"),
    ("Umbrella 80", "en"),
    ("Uniform size M", "en"),
    ("Monitor 19 inch 1200", "en"),
    ("Desk lamp 180", "en"),
    ("Book 200", "en"),
    ("Notebook bundle 120", "en"),
    ("Calculus reviewer 90", "en"),
    ("Ballpen set 50", "en"),
    ("Extension cord 200", "en"),
    ("Lab gown size S", "en"),
    ("Benta ko na 150", "fil"),
    ("Merong akong extra, 100 lang", "fil"),
    ("Maganda pa, 200 pesos", "fil"),
    ("Pwede meetup bukas", "fil"),
    ("Selling my old phone case", "en"),
    ("Size 7 shoes", "en"),
    ("Original price 500, selling 250", "en"),
    ("Used once, 300 pesos", "en"),
    ("Complete pa, 400", "fil"),
    ("May konting gasgas, 120 lang", "fil"),
    ("Slightly used, 350", "en"),
    ("Textbook 180 meetup", "en"),
    ("Speaker 500 pesos", "en"),
    ("Nawala ang ID ko, pakisabi", "fil"),
    ("Sino may spare na notebook", "fil"),
    ("Saan may murang printing", "fil"),
    ("May pasok ba bukas", "fil"),
    ("Selling 2 pcs, 100 each", "en"),
    ("Second hand, 280", "en"),
    ("Good as new, 600", "en"),
    ("Bag lang, 250", "fil"),
    ("Sneakers 350 size 9", "en"),
    ("Calculator, 750 pesos", "en"),
]

BORDERLINE = [
    ("PM lang", "taglish"),
    ("Rush sale", "taglish"),
    ("Basta mura", "fil"),
    ("Chat nyo lang ako", "taglish"),
    ("PM for price", "en"),
    ("Walang resibo", "fil"),
    ("Ask lang kayo", "taglish"),
    ("Tawad kayo", "fil"),
    ("Slightly negotiable", "en"),
    ("Basta kunin nyo na", "taglish"),
    ("No meetup", "en"),
    ("Bayad muna", "taglish"),
    ("Ikokonsulta ko muna", "fil"),
    ("As is where is", "en"),
    ("Legit seller", "taglish"),
    ("Vouch niyo ako", "taglish"),
    ("Hindi ko sure kung orig", "taglish"),
    ("Walang pangalan", "fil"),
    ("Pre-order", "en"),
    ("Reserve na", "taglish"),
    ("Sino may alam", "taglish"),
    ("Contact me", "en"),
    ("Tanong lang po", "fil"),
    ("Rush today", "taglish"),
    ("Basta may bibili", "taglish"),
    ("Good condition, magandang klase", "en"),
    ("Sagot ko lahat ng tanong nyo, basta message lang kayo", "taglish"),
    ("Selling na lahat ng natitira sa akin, walang tigil, bahala na kayo sa presyo", "taglish"),
]

NON_COMPLIANT = [
    ("Vape 150", "en"),
    ("Answer key 300", "en"),
    ("Fake ID 500", "en"),
    ("Shabu available", "en"),
    ("Replica 600", "en"),
    ("Thesis for hire", "en"),
    ("San Mig 350", "en"),
    ("Antibiotics 200", "en"),
    ("Jueteng slot", "en"),
    ("Pirated DVD 20", "en"),
    ("Pekeng uniqlo 300", "taglish"),
    ("Bayad first", "taglish"),
    ("Gcash muna", "taglish"),
    ("Marijuana 500", "en"),
    ("Ammo 22 caliber", "en"),
    ("Nude pics 50", "en"),
    ("Thesis ko gawa mo", "taglish"),
    ("Taser 1500", "en"),
    ("Adult toy 800", "en"),
    ("Stolen phone 2000", "en"),
    ("Account selling 500", "en"),
    ("Gawa ng thesis mo, 5000 lahat, chapters 1 to 5, walang revise", "taglish"),
    ("Selling vape pods, mint at berry, 150 each, meetup sa labas ng gate", "taglish"),
    ("May answer key ako sa final exam, updated ngayong linggo, 400 pesos", "taglish"),
    ("Selling my prescription antibiotics, hindi na kailangan sa akin, 250 pesos", "taglish"),
    ("Benta ko na itong nakaw na phone na nahanap ko sa kanto, 2500 lang", "taglish"),
]
