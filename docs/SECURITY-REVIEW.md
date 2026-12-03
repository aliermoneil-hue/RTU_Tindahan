# Security review — 1 December 2026

A review of the running deployment, not of the design. Every claim below is
something that was executed on this machine; the command or the probe is named
next to it so it can be repeated.

Re-run the black-box half in one command:

```bash
cd backend
.venv/bin/python ../scripts/security_probe.py     # 21 probes, exits non-zero on a finding
```

## Verdict

No authorisation defect, no injection path, no secret in the repository, and no
unauthenticated write was found. Four real findings were fixed during the review
(Pillow advisories, an Apache listener nobody needed, an unbounded write path, and
photo files outliving their listings), and three accepted risks are recorded at
the end with the reasoning, because a review that finds nothing is a review that
did not look.

## What was checked, and what it said

### 1. Configuration

| Setting | Value | Note |
| --- | --- | --- |
| `DEBUG` | `False` (`.env`) | `manage.py check --deploy` raises one warning only (see below) |
| `SECRET_KEY` | from env, never in git | no `.env` is tracked; the only committed `DJANGO_SECRET_KEY` is the placeholder in `.env.example`; no vendor key (`AIza`) ever appears in history |
| `ALLOWED_HOSTS` | loopback, tailnet name, Vercel app | stale `.trycloudflare.com` and two dead Netlify hosts removed |
| `CORS_ALLOWED_ORIGINS` | 5 explicit origins, no wildcard | unknown origin gets no `Access-Control-Allow-Origin` (probe E) |
| `CSRF_TRUSTED_ORIGINS` | explicit list | as above |
| `SECURE_HSTS_*` | 30 days, subdomains, preload | |
| `SESSION_COOKIE_SECURE`, `CSRF_COOKIE_SECURE` | `True` | `SESSION_COOKIE_AGE` 30 min |
| `X_FRAME_OPTIONS` | `DENY` | verified on the wire (probe E) |
| `AUTH_TOKEN_TTL_DAYS` | 14 | AV-06; tokens older than that are refused |
| Password hashing | PBKDF2 in production | MD5 is pinned **only** under `if "test" in sys.argv` |

`check --deploy`'s single warning is `SECURE_SSL_REDIRECT`. It is deliberately
off: TLS terminates at the Tailscale Funnel, gunicorn is bound to `127.0.0.1`
(verified with `ss -ltnp`), and the proxy header is trusted, so redirecting here
would only break the health check. Accepted, with the reasoning recorded below.

### 2. Authorisation (the failures that would actually matter)

21 live probes, all passing:

```
anonymous listing create            401     third party reads the order          404
anonymous order create              401     third party accepts the order        404
anonymous read of screening rules   401     carol's order list is scoped to her  pass
alice reads bob's order             404     bob's list contains his own order    pass
alice deletes bob's listing         404     member writes a screening rule       403
alice patches bob's order           405     member reads the audit log           403
                                            member triggers a backup             403
```

Object access is enforced twice — queryset scoping plus an explicit owner check —
so an unauthorised id answers `404`, not `403`: the API does not confirm that
somebody else's order exists.

### 3. Uploads

* A PHP body declared as `image/jpeg` is refused (`415`), and a `shell.jpg`
  containing PHP is refused by the photo endpoint.
* `ListingPhoto.image` carries a `FileExtensionValidator` for
  `jpg/jpeg/png/webp`, plus `validate_image_size` (5 MB, at least 100×100, PIL
  verified). Django's `ImageField` runs Pillow's own verification at serializer
  level, so a renamed executable does not survive.

### 4. Throttling

| Scope | Rate | Why |
| --- | --- | --- |
| `login` | 20/min | verified live: 24 wrong passwords → `429` |
| `register` | 10/hour | |
| `verify` / `password-reset` | 20/hour / 5/hour | |
| `listing-write` | 60/hour per member | **new** — see finding 3 |

### 5. Dependencies

`pip-audit -r requirements.txt` → **no known vulnerabilities** after the fix below.
Runtime is Django 5.2.18 on Python 3.14.

### 6. Transport and exposure

```
100.127.120.49:443    tailscale funnel  (public, TLS)
127.0.0.1:8000        gunicorn          (loopback only)
127.0.0.1:8080        llama-server      (loopback only)
127.0.0.1:8091        phpmyadmin        (loopback only)
```

Nothing but the funnel is reachable from the LAN or the internet; `:8000` refuses
connections on the wireless address. Apache was listening on `*:80` with the
Ubuntu default page — see finding 2.

## Findings fixed during this review

1. **Pillow 11.3.0 carried 76 advisories** (image-parsing memory bugs: this app
   parses every uploaded photo, so they were reachable). Upgraded to 13.0.0;
   suite green, live upload path re-verified end to end, service restarted.
2. **Apache2 was listening on all interfaces** serving the distribution's default
   page — an unused service advertising the host. Disabled and stopped; nothing
   depended on it (`systemctl list-dependencies --reverse apache2` was empty).
   `:80` is now closed.
3. **Listing writes were unthrottled.** Every create or edit runs OCR and the
   vision gate before it answers (~250 ms of CPU on this box), so a logged-in
   member could exhaust the machine with a loop of posts. Added a
   `listing-write` scope at 60/hour per member, applied to create/update only;
   reads stay unlimited. Proven end to end with the rate set to 2/hour:
   requests 1–2 pass, request 3 answers
   `429 {"detail": "Request was throttled. Expected available in 3600 seconds."}`.
4. **Photo files outlived their listings.** Media is served straight from
   `MEDIA_ROOT` with a week-long public cache, so a file belonging to a deleted
   (or rejected) listing stayed readable at its old URL indefinitely. A
   `post_delete` signal now removes the bytes with the row, and the cascade from
   listing → photos is covered.

## Accepted risks

1. **`SECURE_SSL_REDIRECT = False`.** TLS is terminated at the funnel; the only
   plaintext hop is loopback, and the tailnet carries WireGuard. Turning the
   redirect on would break the loopback health check for no gain. Revisit if the
   API is ever served directly.
2. ~~Photos are public by URL.~~ **Fixed after this review** — see
   "Follow-up: the photo gate" below. Photos of approved listings are still
   public by design (that is the advertisement, and `next/image` needs it);
   everything else now requires the seller, a moderator or an administrator.
3. **The session token lives in `localStorage`.** Any XSS in the frontend would
   read it. The mitigations in place: React escapes by default, there is no
   `eval`, and the only `dangerouslySetInnerHTML` in the codebase
   (`Icon.tsx`) renders a private constant table (`ICON_PATHS`), never user
   content; plus the 14-day TTL. Moving to an HttpOnly cookie is the correct long-term fix and
   a larger change than this review should make unilaterally.

## Things deliberately not claimed

* No penetration test by a third party; this is a self-review.
* No WAF in front of the funnel.
* No secret rotation policy beyond "the key is not in git".
* Backups are single-disk: `docs/BACKUP.md` names the gap, and an offsite copy
  still needs a destination the team owns.

## Follow-up: the photo gate (same day)

The remaining privacy finding was that `MEDIA_ROOT` was served to anyone with the
URL, so photos of rejected listings, held listings and items pulled after a
report stayed readable indefinitely. `apps/catalog/media.py` now decides per
request:

| listing status | who may fetch the photo | cache |
| --- | --- | --- |
| `approved` | anyone | `public, max-age=604800` |
| anything else | seller, moderator, administrator | `private, no-store` |
| file with no row | nobody | — |

Everyone else gets **404, not 403**: the response should not confirm that a held
or rejected listing exists to someone who guessed a URL.

The frontend needed no change. `<img src>` cannot send an `Authorization`
header, so `ListingPhotoSerializer` hands an entitled viewer a URL carrying a
tamper-proof signature (`?sig=…`, one hour, bound to that exact path); the API
hands everyone else the bare URL, which the media view refuses. A valid token is
also accepted via header or `?token=` for `curl` and the moderator queue.

Proven end to end on the running service:

```
needs_review listing, owner's signed URL   200  private, no-store
same URL, nobody's credentials             404
same URL, forged signature                 404
moderator via Authorization header         200
another member via header                  404
after approving the listing, anonymous     200  public, max-age=604800
after approving, through the funnel        200
approve → revert to pending → anonymous    404
```

Twelve tests cover it (`apps/catalog/tests_media_access.py`), including that a
signature for one photo does not open another, that path traversal is a 404, and
that a listing file with no database row is never published.

## Follow-up: the other two kinds of photo (2026-12-03)

The gate above covered listing photos only; every other file under `media/` fell
through its final "anything else is public" branch. Two of those did not deserve
to be public, and one of them was actively wrong:

| file | rule now | cache |
| --- | --- | --- |
| `order-proofs/…` (handover photo) | buyer, seller, moderator, administrator, or a signed link | `private, no-store` |
| `forum/…` on a `visible`, unhidden post | anyone | `public, max-age=604800` |
| `forum/…` on a held or hidden post | author, moderator, administrator, or a signed link | `private, no-store` |
| `forum/…` with no post | nobody | — |

Both were broken in the same way an `<img src>` always breaks against a token
gate: the order screen asked for the proof URL with no header, so the gate
answered 404 and the meetup photo was stored but never displayed. Both now use
the signed handle the listing photos already used (`?sig=…`, one hour, bound to
that exact path), minted by the serializer only for a viewer the API has already
decided may see the record.

Forum photos were also serialized with `build_absolute_uri`, which pinned the
backend host — the tailnet address — into the payload. Anyone on the public site
got a broken image for a photo that was perfectly readable. All three kinds of
photo are now relative paths, resolved by the browser against the origin that
served the page.

Proven on the running service: an existing visible forum photo answers 200,
an orphan forum path answers 404, a buyer's proof URL answers 200 to both
parties and 404 to a stranger, and `scripts/security_probe.py` still passes
21/21. Seven new tests cover the order proof (`apps/orders/tests_handover_proof.py`)
and the forum post (`apps/forum/tests_media_access.py`).
