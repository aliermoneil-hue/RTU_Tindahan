#!/usr/bin/env python3
"""Measure what PF-01 actually asks for: how long a page takes to load.

PF-01 says "normal pages shall load within 3 seconds for at least 95% of page
loads, measured on the pilot campus network and on mobile data". The app's own
numbers (API p95, bundle size) are not that measurement — they are the two halves
of it. This runs the whole page: HTML, then every script, stylesheet and image it
references, downloaded concurrently the way a browser does it, with a cold cache
on every run.

    # on campus Wi-Fi, on the laptop
    python3 scripts/page_timing.py --runs 20 --label campus-wifi

    # on mobile data, tethered or on the phone via Termux
    python3 scripts/page_timing.py --runs 10 --label mobile-data

    # the backend on this machine, for comparison
    python3 scripts/page_timing.py --url http://127.0.0.1:8000/health/

It reports p50, p95 and p99 of "all critical assets finished" and says plainly
whether the 95% target is met. `--append docs/PERFORMANCE.md` writes a table you
can paste into the report.

No dependencies: standard library only, so it runs on a fresh machine.
"""

from __future__ import annotations

import argparse
import concurrent.futures
import re
import statistics
import sys
import time
import urllib.error
import urllib.parse
import urllib.request

# What a page needs before it is usable: the HTML, its blocking scripts and
# styles, its fonts, and the images in the first screenful. Without a browser we
# approximate "first screenful" as every asset the HTML references, which is the
# conservative choice.
ASSET_RE = re.compile(
    r"""(?:src|href)\s*=\s*["']([^"'<>\s]+)["']""",
    re.IGNORECASE,
)
# Not every asset announces itself with an extension — a Google Fonts stylesheet
# ends in `&display=swap` — so the filter keeps anything that looks like a
# resource a browser would block on.
ASSET_HINTS = re.compile(
    r"(\.(?:js|mjs|css|woff2?|ttf|png|jpe?g|webp|avif|svg|ico)(?:[?#].*)?$)"
    r"|(/assets/)"
    r"|(fonts\.(?:googleapis|gstatic)\.com)",
    re.IGNORECASE,
)

HEADERS = {
    "User-Agent": "Mozilla/5.0 (PF-01 page timing; RTU Tindahan capstone)",
    "Accept": "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
    # urllib does not uncompress on its own, and Brotli would arrive as bytes we
    # decode into nonsense, so ask for identity and handle gzip if it comes back
    # anyway.
    "Accept-Encoding": "identity",
}


def fetch(url: str, timeout: float = 30.0) -> tuple[bytes, float]:
    """One request, no reuse: a cold cache is the point."""
    request = urllib.request.Request(url, headers={"Cache-Control": "no-cache", **HEADERS})
    started = time.perf_counter()
    with urllib.request.urlopen(request, timeout=timeout) as response:
        body = response.read()
        encoding = (response.headers.get("Content-Encoding") or "").lower()
    if encoding == "gzip":
        import gzip

        body = gzip.decompress(body)
    elif encoding == "deflate":
        import zlib

        body = zlib.decompress(body)
    return body, time.perf_counter() - started


def one_run(page: str, workers: int = 8) -> dict:
    """Load the page and its assets the way a browser would, and time it."""
    body, html_seconds = fetch(page)
    html = body.decode("utf-8", "replace")
    base = urllib.parse.urljoin(page, ".")

    assets = []
    for match in ASSET_RE.findall(html):
        if not ASSET_HINTS.search(match):
            continue
        absolute = urllib.parse.urljoin(base, match)
        # <link rel="preconnect" href="https://fonts.gstatic.com"> is a hint, not
        # a download: a bare origin has nothing to fetch.
        if urllib.parse.urlsplit(absolute).path in ("", "/"):
            continue
        if absolute.startswith(("http://", "https://")) and absolute != page:
            if absolute not in assets:
                assets.append(absolute)

    started = time.perf_counter()
    failed: list[str] = []
    total_bytes = len(body)
    with concurrent.futures.ThreadPoolExecutor(max_workers=workers) as pool:
        futures = {pool.submit(fetch, asset): asset for asset in assets}
        for future in concurrent.futures.as_completed(futures):
            try:
                payload, _ = future.result()
                total_bytes += len(payload)
            except (urllib.error.URLError, TimeoutError, OSError):
                failed.append(futures[future])
    assets_seconds = time.perf_counter() - started

    return {
        "ttfb": html_seconds,
        "load": html_seconds + assets_seconds,
        "assets": len(assets),
        "failures": len(failed),
        "failed": failed,
        "kb": total_bytes / 1024,
    }


def percentile(values: list[float], fraction: float) -> float:
    if not values:
        return 0.0
    ordered = sorted(values)
    index = min(len(ordered) - 1, int(round(fraction * (len(ordered) - 1))))
    return ordered[index]


def main() -> int:
    parser = argparse.ArgumentParser(description="Time a full page load, cold cache, N times.")
    parser.add_argument("--url", default="https://rtu-tindahan-nine.vercel.app/")
    parser.add_argument("--runs", type=int, default=20)
    parser.add_argument("--label", default="", help="Where this was run, e.g. campus-wifi.")
    parser.add_argument("--target", type=float, default=3.0, help="PF-01's three seconds.")
    parser.add_argument("--append", help="Write the result as a markdown table into this file.")
    parser.add_argument("--csv", help="Write every run to this CSV (the appendix a panel may ask for).")
    args = parser.parse_args()

    print(f"page   {args.url}")
    if args.label:
        print(f"where  {args.label}")
    print(f"runs   {args.runs} (cold cache each time)\n")

    loads, ttfb, runs, failures, sizes = [], [], 0, 0, []
    raw_runs: list[dict] = []
    for index in range(args.runs):
        try:
            result = one_run(args.url)
        except (urllib.error.URLError, TimeoutError, OSError) as error:
            print(f"  run {index + 1:2d}  FAILED  {error}")
            failures += 1
            continue
        runs += 1
        raw_runs.append({"run": index + 1, "html_s": round(result["ttfb"], 3),
                         "load_s": round(result["load"], 3), "assets": result["assets"],
                         "asset_failures": result["failures"], "kb": round(result["kb"], 1)})
        loads.append(result["load"])
        ttfb.append(result["ttfb"])
        sizes.append(result["kb"])
        print(
            f"  run {index + 1:2d}  load {result['load']:.2f}s  "
            f"html {result['ttfb']:.2f}s  assets {result['assets']:2d}  "
            f"{result['kb']:7.0f} KB"
            + (f"  ({result['failures']} asset failures)" if result["failures"] else "")
        )
        if result["failed"] and index == 0:
            for url in result["failed"]:
                print(f"        could not fetch {url}")

    if not loads:
        print("\nevery run failed — nothing to report")
        return 1

    p50, p95, p99 = (percentile(loads, f) for f in (0.50, 0.95, 0.99))
    under = sum(1 for value in loads if value <= args.target)
    share = under / len(loads)
    worst = max(loads)

    print(f"\n{'':14}{'p50':>8}{'p95':>8}{'p99':>8}{'worst':>8}")
    print(f"{'full load':14}{p50:8.2f}{p95:8.2f}{p99:8.2f}{worst:8.2f}")
    print(f"{'first byte':14}{percentile(ttfb, 0.5):8.2f}{percentile(ttfb, 0.95):8.2f}"
          f"{percentile(ttfb, 0.99):8.2f}{max(ttfb):8.2f}")
    print(f"\npage weight    {statistics.mean(sizes):.0f} KB on average")
    print(f"runs failed    {failures}")
    print(
        f"\nPF-01 ({args.target:.0f} s, 95% of loads): "
        f"{under}/{len(loads)} runs inside it ({share:.0%}) — "
        + ("MET" if share >= 0.95 else "NOT MET")
    )
    if share < 0.95:
        print("  The p95 above is the number to quote either way: a requirement that")
        print("  misses is still evidence, and a panel prefers it to a claim.")

    if args.csv:
        import csv

        with open(args.csv, "w", newline="", encoding="utf-8") as handle:
            writer = csv.DictWriter(handle, fieldnames=list(raw_runs[0]))
            writer.writeheader()
            writer.writerows(raw_runs)
        print(f"wrote every run to {args.csv}")

    if args.append:
        block = [
            "",
            f"### {args.label or 'measurement'} — {time.strftime('%Y-%m-%d %H:%M')}",
            "",
            f"`{args.url}` — {len(loads)} cold-cache runs",
            "",
            "| | p50 | p95 | p99 | worst |",
            "| --- | --- | --- | --- | --- |",
            f"| full page load | {p50:.2f} s | {p95:.2f} s | {p99:.2f} s | {worst:.2f} s |",
            f"| first byte | {percentile(ttfb, 0.5):.2f} s | {percentile(ttfb, 0.95):.2f} s "
            f"| {percentile(ttfb, 0.99):.2f} s | {max(ttfb):.2f} s |",
            "",
            f"{under}/{len(loads)} runs inside {args.target:.0f} s ({share:.0%}) — "
            + ("PF-01 met." if share >= 0.95 else "PF-01 not met."),
            "",
        ]
        with open(args.append, "a", encoding="utf-8") as handle:
            handle.write("\n".join(block))
        print(f"\nappended a table to {args.append}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
