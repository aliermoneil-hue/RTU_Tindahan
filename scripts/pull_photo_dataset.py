#!/usr/bin/env python3
"""Pull the photo dataset off the Windows box over SSH, skipping the placeholder cards.

The photos are shot and sorted on kallisto2 (Windows), the probe is trained here,
and the only thing that ever goes wrong in that handoff is somebody copying the
generated `PLACEHOLDER_*.jpg` cards along with the real photographs. So the transfer
drops them by name and says how many it dropped.

    python3 scripts/pull_photo_dataset.py --dry-run     # what would come across
    python3 scripts/pull_photo_dataset.py               # fetch it
    python3 scripts/pull_photo_dataset.py --validate    # fetch, then check the set

Needs nothing but OpenSSH (the same key the rest of the tooling uses) and SFTP,
which ships with it. One connection carries every file: the script writes a batch
of `get` lines and pipes it to `sftp`, because 200 separate connections is 200
handshakes for no reason.
"""

from __future__ import annotations

import argparse
import os
import shutil
import subprocess
import sys
import tempfile
from pathlib import Path

REPO = Path(__file__).resolve().parent.parent
DEFAULT_DEST = REPO / "ml" / "data" / "labeled_photos"
DEFAULT_REMOTE = (
    r"C:\Users\Kallisto\Documents\Google ClassRoom\System Integration\CapStone"
    r"\moderation_photo_dataset"
)
CLASSES = ("compliant", "borderline", "prohibited")
SUFFIXES = {".jpg", ".jpeg", ".png", ".webp"}


def sftp_path(windows: str) -> str:
    """`C:\\a\\b` → `/C:/a/b`, quoted because the path has a space in it.

    SFTP on Windows OpenSSH wants forward slashes after the drive letter; giving
    it backslashes produces "Can't ls: not found", which reads like a permissions
    problem and is not one.
    """
    path = windows.replace("\\", "/")
    drive, _, rest = path.partition(":")
    return f'"/{drive}:{rest}"'


def run_sftp(host: str, batch: str, timeout: int = 900) -> str:
    with tempfile.NamedTemporaryFile("w", suffix=".sftp", delete=False, encoding="utf-8") as handle:
        handle.write(batch)
        batch_path = handle.name
    try:
        result = subprocess.run(
            ["sftp", "-o", "BatchMode=yes", "-o", f"ConnectTimeout=10", "-b", batch_path, host],
            capture_output=True,
            text=True,
            timeout=timeout,
        )
    finally:
        os.unlink(batch_path)
    noise = ("WARNING: connection is not using", "store now, decrypt later", "openssh.com/pq.html")
    lines = [line for line in (result.stdout + result.stderr).splitlines() if line.strip()]
    return "\n".join(line for line in lines if not any(n in line for n in noise))


def remote_paths(host: str, remote: str, dry_run: bool) -> dict[str, list[str]]:
    """One `ls` per class, in a single connection, with a marker between them.

    `sftp -b` does not echo a prompt before each reply, so the batch prints a
    local marker (`!echo`) before every listing; the parser splits on those
    instead of guessing where one class's output ends.
    """
    batch = ""
    for label in CLASSES:
        batch += "!echo ===" + label + "===" + chr(10)
        batch += "ls " + sftp_path(os.path.join(remote, label)) + chr(10)
    batch += "bye" + chr(10)
    output = run_sftp(host, batch, timeout=180)

    found: dict[str, list[str]] = {label: [] for label in CLASSES}
    placeholders = 0
    current = None
    for line in output.splitlines():
        stripped = line.strip()
        if stripped.startswith("===") and stripped.endswith("==="):
            current = stripped.strip("=")
            continue
        if current is None or not stripped.startswith("/"):
            continue
        name = stripped.rsplit("/", 1)[-1]
        if Path(name).suffix.lower() not in SUFFIXES:
            continue
        if name.upper().startswith("PLACEHOLDER_"):
            placeholders += 1
            continue
        found[current].append(name)

    found["_placeholders"] = [str(placeholders)]  # type: ignore[assignment]
    return found


def main() -> int:
    parser = argparse.ArgumentParser(description="Fetch labelled photos from the Windows dev box.")
    parser.add_argument("--host", default="kallisto@100.68.100.49")
    parser.add_argument("--remote", default=DEFAULT_REMOTE)
    parser.add_argument("--dest", default=str(DEFAULT_DEST))
    parser.add_argument("--dry-run", action="store_true", help="List what would come across.")
    parser.add_argument("--validate", action="store_true", help="Run the validator when finished.")
    args = parser.parse_args()

    if not shutil.which("sftp"):
        print("sftp not found — install OpenSSH client", file=sys.stderr)
        return 2

    print(f"host   {args.host}")
    print(f"remote {args.remote}")
    print(f"dest   {args.dest}\n")

    found = remote_paths(args.host, args.remote, args.dry_run)
    placeholders = int(found.pop("_placeholders", ["0"])[0])
    total = sum(len(names) for names in found.values())

    for label in CLASSES:
        print(f"  {label:12} {len(found[label]):4d} real photo(s)")

    if placeholders:
        print(f"\n  {placeholders} placeholder card(s) will be left behind — they exist to")
        print("  show the layout, and training on them teaches the card, not the object.")

    if total == 0:
        print("\nNothing to pull yet: no real photograph is in the folder.")
        print("Replace the PLACEHOLDER_* cards on the Windows box, then run this again.")
        return 1

    if args.dry_run:
        print(f"\n--dry-run: {total} file(s) would be copied into {args.dest}")
        return 0

    dest = Path(args.dest)
    batch_lines = []
    for label in CLASSES:
        (dest / label).mkdir(parents=True, exist_ok=True)
        for name in found[label]:
            remote_file = sftp_path(os.path.join(args.remote, label, name))
            local_file = str(dest / label / name).replace(" ", r"\ ")
            batch_lines.append(f"get {remote_file} {local_file}")
    batch_lines.append("bye\n")

    print(f"\nfetching {total} file(s) …")
    run_sftp(args.host, "\n".join(batch_lines))

    arrived = {label: len([p for p in (dest / label).glob("*") if p.suffix.lower() in SUFFIXES
                           and not p.name.upper().startswith("PLACEHOLDER_")]) for label in CLASSES}
    print("\n  now on this machine:")
    for label in CLASSES:
        print(f"    {label:12} {arrived[label]:4d}")

    if args.validate:
        print()
        return subprocess.run(
            [sys.executable, str(REPO / "scripts" / "validate_photo_dataset.py"), "--photos", str(dest)]
        ).returncode

    print(f"\nnext: python3 scripts/validate_photo_dataset.py --photos {dest}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
