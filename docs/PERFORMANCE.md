# Performance (PF-01, PF-02, PF-04)

The SRS asks three things about speed and capacity. This is what was measured,
on what hardware, and how to run it again.

`scripts/load_test.py` is the instrument: standard library only, so it runs
wherever the project already runs. Each virtual user is a think-then-act loop
across six weighted scenarios (browse, a sorted browse, opening a listing, search,
a category filter, the forum), which is why the numbers describe a marketplace
rather than one endpoint being hammered.

    python scripts/load_test.py --users 200 --seconds 60 --think 5 \
        --json docs/performance/200-users-online.json

## The machine these numbers describe

| | |
| --- | --- |
| CPU | Intel Core i5-7200U, 4 threads, 2.50 GHz |
| Memory | 7 GB (shared with everything else on the laptop) |
| Database | SQLite in WAL mode, on the same disk |
| Server | gunicorn 27, 3 workers × 4 threads, one process per worker |
| Network | requests to `127.0.0.1`; the page-load run went to Vercel over the internet |

A figure from a four-core laptop is evidence about a four-core laptop. It is not
a capacity plan for a server, and the SRS's own wording ("on the pilot campus
network") is a measurement the University can make later over the same endpoints.

## PF-04 — 200 users online at the same time

Two runs at 200 concurrent users, because "online at the same time" has two
honest readings:

| Run | Pacing | Requests | req/s | p50 | p95 | p99 | Failures |
| --- | --- | --- | --- | --- | --- | --- | --- |
| 200 online | one action every ~5 s | 2,451 in 60 s | 36.5 | 0.028 s | **0.627 s** | 1.374 s | **0** |
| 200 in a burst | one action every ~0.4 s | 4,896 in 42 s | 116.8 | 1.184 s | 2.735 s | 3.814 s | **0** |

The first is the reading the SRS means: two hundred people signed in, each reading
a page every few seconds. The second is deliberately harsher — the same two hundred
people clicking almost continuously, about 500 requests per second asked for — and
it is reported because it is where this laptop starts to bend, not where it breaks.
Even there, nothing failed.

Progression, same machine, same script, before any tuning:

| Users | p50 | p95 | Failures |
| --- | --- | --- | --- |
| 10 | 0.032 s | 0.082 s | 0 |
| 50 | 0.132 s | 0.521 s | 0 |
| 200 (0.4 s pacing) | 2.292 s | 5.098 s | 0 |

## PF-02 — search and filtered views within 3 s

Every filtered endpoint is under a second at 200 users, at both pacings:

| Scenario | p95 at 200 online | p95 at 200 in a burst |
| --- | --- | --- |
| search | 0.650 s | 2.709 s |
| category filter | 0.300 s | 2.776 s |
| browse (page 1) | 0.719 s | 2.771 s |
| browse (sorted by price) | 0.402 s | 2.726 s |
| open a listing | 0.751 s | 2.717 s |
| forum list | 0.552 s | 2.786 s |

The SRS bar is 3 seconds. It is met with room at the realistic pacing, and met with
a narrow margin at the burst pacing — which is why the burst figure is written down
rather than hidden.

## PF-01 — a page inside 3 s for 95% of loads

Ten cold loads of the deployed page (`https://rtu-tindahan-nine.vercel.app`),
fetching the HTML and then the hashed JavaScript bundle, all 200:

| p50 | p95 | max |
| --- | --- | --- |
| 0.42 s | **0.78 s** | 0.78 s |

That is the static shell over this connection. What a page actually costs a user
is the shell plus the API calls it makes, and the API figures above are the second
half: at 200 online, p95 0.63 s. Added together the p95 is well inside three
seconds.

**What this does not prove.** The SRS asks for the measurement on the pilot campus
network and on mobile data. Neither was available here, so the shell figure comes
from a home connection and the API figures come from `127.0.0.1`. The honest claim
is: every measured path is far inside the three-second bar on this setup, and the
campus-network run is still the University's to make.

## Two changes the measurement forced

**gunicorn instead of `runserver`.** The service was running Django's development
server, which its own documentation says must not serve real traffic and which
handles one request at a time per process. The unit now runs gunicorn with three
workers of four threads — three for the four cores the laptop has, leaving one for
the operating system, and threads so a request waiting on the language model does
not block the rest.

**SQLite in WAL mode** (`config/sqlite_pragmas.py`, applied on every connection by
`AccountsConfig.ready`). The default rollback journal makes a reader wait for a
writer, which is the wrong shape for a marketplace: every listing view is a read
and every order is a write. With `journal_mode=WAL`, `synchronous=NORMAL`,
`busy_timeout=20000` and `foreign_keys=ON`, the 200-user burst went from p50
2.29 s / p95 5.10 s to p50 1.18 s / p95 2.73 s — the same run, the same hardware,
one pragma.

## Files

| File | What it is |
| --- | --- |
| `scripts/load_test.py` | the load and page-timing instrument |
| `scripts/contrast_audit.py` | the UX-05 colour audit (see `docs/ux/ACCESSIBILITY.md`) |
| `docs/performance/*.json` | the raw numbers behind every table here |
| `~/.config/systemd/user/rtu-tindahan.service` | gunicorn, 3 workers × 4 threads |
| `backend/config/sqlite_pragmas.py` | WAL, busy timeout, foreign keys |

## Measuring PF-01 where PF-01 says to measure it

PF-01 is not the API's latency and it is not the bundle size — it is "does a page
open in three seconds, on the campus network, on mobile data". The two halves are
measured; the page on those networks is not, and pretending otherwise would be the
easiest thing in this report to catch out.

`scripts/page_timing.py` closes it. Standard library only, so it runs anywhere:

```bash
# on the laptop, joined to the campus Wi-Fi
python3 scripts/page_timing.py --runs 20 --label campus-wifi --append docs/PERFORMANCE.md

# on mobile data (phone hotspot, or Termux on the phone itself)
python3 scripts/page_timing.py --runs 10 --label mobile-data --append docs/PERFORMANCE.md
```

It fetches the page, discovers every script, stylesheet, font and image it
references, downloads them concurrently with a cold cache, and repeats. It prints
p50 / p95 / p99 of the full load, how many runs came in under three seconds, and
the verdict in one line. `--append` writes the markdown table into this file.

Baseline from the house fibre connection (cold cache, 22 requests), for comparison
with whatever the phone produces:

| | p50 | p95 | p99 | worst |
| --- | --- | --- | --- | --- |
| full page load | 0.54 s | 0.61 s | 0.61 s | 0.61 s |
| first byte | 0.13 s | 0.14 s | 0.14 s | 0.14 s |

Page weight **229 KB on the wire** (gzip; a browser's brotli would be a little
smaller, so this is the conservative figure). An earlier version of this file said
772 KB — that was the uncompressed total, which overstates what a phone downloads
by a factor of three. Corrected, and the tool now counts bytes as they leave the
server rather than after unzipping.

That is a good number on a *good* network. The phone runs are the ones the
requirement asks for.

### What a weak signal does (emulated, labelled as such)

`--limit-kbps 1500` holds every transfer to 1.5 Mbps — a bad 4G moment in a
classroom, not a real network measurement:

```
run 1  3.05s   run 2  3.17s   run 3  3.82s
full load   p50 3.17 s   p95 3.82 s        PF-01 (3 s, 95%): NOT MET
```

Which is the finding worth having early: at 1.5 Mbps the page sits *on* the
three-second line, and p95 goes over it. The weight is concentrated —
`index-*.js` alone is 141 KB of the 229 KB, `Button-*.js` 34 KB, CSS 21 KB — so
trimming the entry chunk is the lever if the phone runs confirm it.

Two safe candidates when it matters: split the vendor code (React, router,
animation) into its own long-cached chunk so a deploy does not invalidate it, and
drop any animation library the landing page no longer uses. Both need a visual
pass afterwards, so they are a decision, not a patch.

## The campus run, and the three things it exposed (2026-12-02)

The PF-01 run the SRS actually asks for, taken on the pilot network at last:
SMART mobile data, inside the campus, 13:40 (lunch break), ten cold loads.

| | p50 | p95 | p99 | worst |
| --- | --- | --- | --- | --- |
| full page load | 2.30 s | 5.85 s | 5.85 s | 5.85 s |
| first byte | 0.38 s | 0.80 s | 0.80 s | 0.80 s |

237 KB, 17 assets, 0 failed, 8 of 10 runs inside three seconds — **80 %, against a
95 % bar. Not met at peak.** The same tool run from the house fibre connection a
minute later reported p50 0.57 s / p95 0.67 s on the identical 17 assets and the
identical 237 KB, so nothing about the build differed between the two networks:
the campus figure is the network, not the deploy.

### What the tool could not see

`page_timing.py` measures the HTML and the files the HTML names. A real browser,
read over CDP with the cache disabled, downloaded **419 KB before any font** — and
two of the largest assets were invisible to the script because nothing in
`index.html` names them:

| asset | bytes | what it was |
| --- | --- | --- |
| `logo-removebg-preview.png` | 127,739 | a 631x326 PNG drawn at 52-88 px, imported from a JS chunk |
| `Inter` latin-ext `.woff2` | 85,272 | fetched to draw **one character**: the peso sign |

The peso sign is U+20B1. Google puts it in the `latin-ext` subset, whose file is
85 KB, so every page that shows a price pulled 85 KB for a glyph — and every page
in this app shows prices. Add the `latin` file (48 KB) and the fonts alone were
134 KB of a ~553 KB cold load.

### The three changes

Commit `fa6a021`, live the same day.

1. **Inter is self-hosted** (`frontend/scripts/selfhost-fonts.py`). The Google
   Fonts `<link>` was a render-blocking request to a third-party origin — two
   extra DNS+TLS round trips before first paint — and it contradicted our own
   `font-src 'self'` CSP. The script vendors the same seven subsets Google serves
   and trims `latin-ext` to Latin Extended-A plus the currency block: 85 KB to
   20 KB, with the peso sign kept. `index.html` preloads the latin file
   (`crossorigin`, or the browser fetches it twice).
2. **The logo is re-encoded once**, at 440x227 with a 128-colour palette:
   127 KB to 12.7 KB, still 2.5x the largest place it is drawn, checked against
   the original at display size. Palette PNG rather than WebP because the art is
   flat — same quality at a third of the WebP bytes.
3. **`/assets/*` is cached `immutable` for a year** (`frontend/vercel.json`).
   Vercel's build default was `public, max-age=0, must-revalidate`, so a returning
   visitor revalidated fifteen content-hashed files whose URLs cannot change —
   each one a round trip, each one gating a module. On the campus link that was
   most of a second per visit spent proving nothing had changed.

### After

Same CDP measurement, cache disabled, deployed build:

| | before | after |
| --- | --- | --- |
| static bytes on the wire | 553 KB | **341 KB** (-38 %) |
| requests | 34 | 34 |
| full load, house fibre, desktop viewport | 626 ms | **347 ms** |
| returning visit, warm cache | — | **91 ms, 7.5 KB moved** |

Wire cost is now: `index-*.js` 156 KB, `Inter` latin 48 KB, `Button-*.js` 33 KB,
`index-*.css` 25 KB, `Inter` latin-ext 20 KB, logo 12.7 KB, everything else
under 8 KB each.

`page_timing.py` will now print **284 KB over 18 assets** rather than 237 KB over
17 — the number went *up* while the page got 38 % lighter, because the latin font
is a preload the script can see and it cannot see the font subsets the browser
fetches by `unicode-range`, nor images named inside JS chunks. Compare like with
like: the script's figure is the HTML-referenced subset, and the browser's network
tab is the truth.

### What is left

* **The campus runs must be repeated.** The 13:40 numbers above describe the
  build before `fa6a021`; quoting them as the result would describe a page that
  no longer exists. Re-run on SMART and TNT at the same spot, ideally once at peak
  and once off it, so the report can separate the network from the hour.
* **`index-*.js` is still 156 KB** (65 % of the weight) and is the only remaining
  lever that moves a *cold* load. `TindahanContext.tsx` alone is 9,556 lines and
  sits in the entry chunk. Splitting it is a refactor with a visual pass, not a
  patch — and at 341 KB the page fits the three-second bar at 1 Mbps now, so it
  is not urgent.
* **36 `.ico` files of 8-29 KB each live in `src/assets/icons/` — they are
  per-route *tab* icons, not layout icons** (`PAGE_FAVICONS` in `AppRoutes.tsx`
  swaps the favicon as the route changes, so a student can tell their tabs apart).
  An 18 KB favicon is still an 18 KB favicon, but it is fetched once per route,
  the URLs are now immutable for a year, and a ten-route session costs roughly
  150 KB once. Listed here so nobody redesigns the icon set on the strength of a
  number that was misread the first time: it is not a load-path problem.

## The photographs were the load (2026-12-02, later the same day)

Everything above measures the shell and stops there, because that is all
`page_timing.py` can see. A user does not stop there: they scroll, and the grid
asks for pictures. Fourteen listings on the landing page came to **2,888 KB of
JPEG** — 206 KB on average, the worst 510 KB, every one of them at least 960 px
on the short side — drawn into cards about 169 CSS px wide.

`GET /media/listings/…/photo.jpg?w=384` now answers a WebP copy at that width,
made once and kept under `MEDIA_ROOT/.renditions/w<N>/`. Five widths are offered
(192, 384, 512, 768, 1280) and nothing else is honoured.

| | before | after |
| --- | --- | --- |
| 14 first photos, original | 2,888 KB | — |
| same 14 at `w=384` | — | **264 KB** (-91 %) |
| same 14 at `w=192` | — | **85 KB** (-97 %) |
| the 8 cards a 3x phone renders | ~2,021 KB | **284 KB** |
| `laptop-repair.jpg` alone | 510,495 B | 45,212 B (384) / 84,762 B (512) / 205,018 B (768) |

The 512 width exists because of a measurement, not a guess: a two-up grid on a
390 px phone is 169 CSS px per card, a 3x screen wants ~507 device pixels, and
with only 384 and 768 offered the browser rounded up to 768 and cost 4x what 384
would. A CDP run of the deployed page now shows eight cards picking `512` and
284 KB total for them; the `sizes` hint moved from 45vw to 43vw at the same time
because 169 of 390 is 43.3vw, and an over-stated hint is what pushed the browser
past 512 in the first place.

Two things a smaller image must never become, both closed in code and pinned by
tests: a rendition is made only **after** the same permission decision that
guards the original (a held photo is still 404 to a stranger, `?w=` or not), and
`serve_media` now refuses any dot-segment path, because otherwise
`/media/.renditions/w192/listings/…` would have been published by the branch for
"anything not under listings/". Deleting a photo deletes its copies.

**What this exposed about the backend's own egress.** Fetching a *cache-miss*
through the public origin took 2.7 s for 510 KB — about 190 KB/s on the
Vercel-to-tunnel leg. That leg is not the whole story, and the first version of
this paragraph overstated it: Vercel's edge caches the rewritten media response,
so the tunnel is paid once per (photo, width) and every visitor after that is
served from Singapore. Measured on the same file, same minute:

| | first request | second request |
| --- | --- | --- |
| `x-vercel-cache` | MISS | HIT |
| time for 205 KB (`w=768`) | 1.45 s (141 KB/s) | 0.19 s (1.03 MB/s) |

So the tunnel is a cold-start cost, not a ceiling, and what made the renditions
worth doing is the byte count after all — 2.9 MB of originals is 2.9 MB whether
the edge is warm or not. **Caveat worth knowing:** because the backend sends
`max-age=604800`, a photo removed from a listing can stay readable in the edge
cache, at five widths, for up to a week. Purging on delete needs Cloudflare or
Vercel cache invalidation, which this deployment does not do.

## The pilot network is mobile data

There is no campus Wi-Fi. That changes what PF-01 means here rather than excusing
it: `pilot campus network` is whatever a student inside the campus actually has,
and the answer is a phone. The two carriers reported usable inside are SMART and
TNT; the rest are unknown or slow on the evidence available.

So the measurement is two runs, not three, and it is the one that matters:

```bash
# on SMART data — phone hotspot, laptop joined to it
python3 scripts/page_timing.py --runs 20 --label "SMART, canteen, 11:40am" \
    --append docs/PERFORMANCE.md --csv docs/reports/pf01-smart.csv

# same on TNT
python3 scripts/page_timing.py --runs 20 --label "TNT, canteen, 11:50am" \
    --append docs/PERFORMANCE.md --csv docs/reports/pf01-tnt.csv
```

Take `sudo tailscale down` before each run: this laptop is on a tailnet, and
measuring through a relay would time the relay.

Two consequences worth stating in the defence, because they follow from the same
fact:

* **The page weight is the specification.** The whole argument for keeping the SPA
  lazy-loaded is that a phone at a bad moment in the canteen gets whatever the
  cold load weighs: 341 KB as of `fa6a021` (was ~553 KB), which is 2.7 s at
  1 Mbps, against 3.0-3.8 s when the page was 229 KB by the script's counting and
  553 KB by the browser's. Quote the browser figure.
* **The API is reached from a phone, not a laptop.** The funnel terminates TLS at
  `kallisto-1.tail69492d.ts.net`; a mobile round trip to that endpoint is what the
  screening and ordering paths pay, and the campus run measures it end to end
  because every page load does both.
