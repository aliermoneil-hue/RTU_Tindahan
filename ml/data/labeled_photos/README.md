# Labelled photos (local only — gitignored)

These are the photographs the image probe trains on. They are not committed:
hundreds of JPEGs belong in a folder, not in git history.

## The loop

1. Fill the staging inbox from the site's own queue:

       cd backend
       .venv/bin/python manage.py export_photo_labels
       # → ml/data/labeled_photos/_inbox/{clean,flagged,prohibited,unlabelled}/*.jpg
       #   plus manifest.json: the listing's words, the model's reasons, its guess

2. Sort. Dragging a file into `compliant/`, `borderline/` or `prohibited/` **is**
   the labelling step — the inbox is already split by what the machine guessed,
   so a wrong guess is a file sitting in the folder next to your correct one.

   | inbox folder | becomes |
   | --- | --- |
   | `_inbox/clean/` | `compliant/` or `borderline/` (a bare listing is vague) |
   | `_inbox/flagged/` | `borderline/` if it is only vague, `prohibited/` if it is a violation |
   | `_inbox/prohibited/` | `prohibited/` unless the model was wrong, then `compliant/` |
   | `_inbox/unlabelled/` | your call |

3. Train and report:

       .venv/bin/python ../ml/train_photos.py      # 30 photos minimum, 100-300 useful

   It prints the confusion matrix, missed prohibited photos and false accusations,
   then saves `ml/artifacts/screening_images_v1.joblib`. The provider prefers that
   artifact over the prompt gate from then on; delete it to fall back.

## What makes a good set

- Campus items as they are actually photographed: a phone snap on a desk, a label
  close-up, a screenshot someone re-uploaded.
- The hard negatives matter more than the easy positives: a folded t-shirt, a
  school bag, a price list, a textbook page. Those are what the prompt gate gets
  wrong today.
- One photo per item. Twenty angles of the same pair of shoes is one example.
- Drop arguable ones. A probe taught your hesitation learns it.
