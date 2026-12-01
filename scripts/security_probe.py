"""Live security probes against a running RTU Tindahan API.

Not a scanner: a short list of the failures that actually matter for this app —
anonymous writes, reading someone else's order, a normal account reaching a
moderator route, a PHP file wearing a .jpg name, login throttling, headers, CORS.

    cd backend
    .venv/bin/python ../scripts/security_probe.py
    BASE=https://kallisto-1.tail69492d.ts.net/api/v1 .venv/bin/python ../scripts/security_probe.py

It needs the database (it makes two probe accounts and one order, then removes
them again), so run it on the host, not from a laptop against the public URL —
the last section deliberately trips the login throttle, which would lock out
whoever shares that address for a minute.
"""

import io
import json
import os
import sys
import time
import urllib.error
import urllib.request

sys.path.insert(0, os.getenv("DJANGO_DIR", "/home/kallisto/RTU_Tindahan/backend"))
os.environ.setdefault("DJANGO_SETTINGS_MODULE", "config.settings")
import django  # noqa: E402

django.setup()

from django.utils import timezone  # noqa: E402
from rest_framework.authtoken.models import Token  # noqa: E402

from apps.accounts.models import TokenActivity, User  # noqa: E402
from apps.catalog.models import Category, Listing  # noqa: E402
from apps.orders.models import Order  # noqa: E402

BASE = os.getenv("BASE", "http://127.0.0.1:8000/api/v1")
RESULTS = []


def call(method, path, token=None, data=None, origin=None, raw=None, ctype=None):
    url = BASE + path
    body = None
    headers = {}
    if raw is not None:
        body = raw
        headers["Content-Type"] = ctype or "application/octet-stream"
    elif data is not None:
        body = json.dumps(data).encode()
        headers["Content-Type"] = "application/json"
    if token:
        headers["Authorization"] = f"Token {token}"
    if origin:
        headers["Origin"] = origin
    request = urllib.request.Request(url, data=body, headers=headers, method=method)
    try:
        with urllib.request.urlopen(request, timeout=20) as response:
            return response.status, response.read().decode("utf-8", "replace"), dict(response.headers)
    except urllib.error.HTTPError as error:
        return error.code, error.read().decode("utf-8", "replace"), dict(error.headers)
    except Exception as error:  # noqa: BLE001
        return 0, repr(error), {}


def check(name, expected, got, note=""):
    ok = got in expected if isinstance(expected, (tuple, set)) else got == expected
    RESULTS.append((ok, name, got, expected, note))
    print(f"  [{'PASS' if ok else 'FINDING'}] {name}: {got}" + (f" {note}" if note else ""))


def token_for(email, verify=True):
    user, created = User.objects.get_or_create(
        email=email,
        defaults={
            "display_name": email.split("@")[0],
            "member_type": User.MemberType.STUDENT,
            "college": "College of ICT",
            "year_level": 2,
        },
    )
    if created:
        user.set_password("ProbePass123!")
        user.save()
    if verify and user.verified_at is None:
        user.verify()
    token, _ = Token.objects.get_or_create(user=user)
    TokenActivity.objects.update_or_create(token=token, defaults={"last_seen": timezone.now()})
    return user, token.key


print("preparing two ordinary accounts and one order")
alice, alice_token = token_for("secprobe-alice@rtu.edu.ph")
bob, bob_token = token_for("secprobe-bob@rtu.edu.ph")
category = Category.objects.filter(parent__isnull=False).first()
listing = Listing.objects.create(
    seller=alice, category=category, title="Probe item", description="Probe listing body text.",
    listing_type="product", condition="used", price="50.00", quantity=1, meetup_place="Main gate",
)
order, _ = Order.objects.get_or_create(
    reference="ORD-SECPROBE-1",
    defaults={"buyer": bob, "seller": alice, "status": "requested"},
)

print("\nA. anonymous writes")
status, _, _ = call("POST", "/listings/", data={"title": "x"})
check("anonymous listing create", 401, status)
status, _, _ = call("POST", "/orders/", data={"listing": listing.id})
check("anonymous order create", 401, status)
status, _, _ = call("GET", "/screening-rules/")
check("anonymous read of screening rules", (401, 403), status)

print("\nB. one member reaching another member's data")
status, body, _ = call("GET", f"/orders/{order.id}/", token=alice_token)
check("alice reads bob's order", (403, 404), status)
# Status changes go through actions, not PATCH; either refusal is acceptable.
status, body, _ = call("PATCH", f"/orders/{order.id}/", token=alice_token, data={"status": "completed"})
check("alice patches bob's order", (403, 404, 405), status)
status, body, _ = call("DELETE", "/listings/%d/" % Listing.objects.create(
    seller=bob, category=category, title="Bob only", description="Bob's listing body text.",
    listing_type="product", condition="used", price="10.00", quantity=1, meetup_place="Main gate").id,
    token=alice_token)
check("alice deletes bob's listing", (403, 404), status)

carol, carol_token = token_for("secprobe-carol@rtu.edu.ph")
status, _, _ = call("GET", f"/orders/{order.id}/", token=carol_token)
check("a third party reads the order", (403, 404), status)
status, _, _ = call("POST", f"/orders/{order.id}/accept/", token=carol_token)
check("a third party accepts the order", (403, 404), status)
status, body, _ = call("GET", "/orders/", token=carol_token)
check("carol's order list is scoped to carol", True, order.reference not in body,
      "(her list does not contain ORD-SECPROBE-1)")
status, body, _ = call("GET", "/orders/", token=bob_token)
check("bob's list contains his own order", True, order.reference in body)

print("\nC. a member reaching moderator/admin routes")
status, _, _ = call("POST", "/screening-rules/", token=alice_token, data={"term": "smuggled", "kind": "prohibited"})
check("member writes a screening rule", 403, status)
status, _, _ = call("GET", "/admin/audit/", token=alice_token)
check("member reads the audit log", (403, 404), status)
status, _, _ = call("POST", "/admin/backup/json/", token=alice_token)
check("member triggers a backup", (403, 404), status)

print("\nD. uploads")
status, _, _ = call(
    "POST", "/listings/", token=alice_token,
    raw=b"<?php system($_GET['c']); ?>",
    ctype="image/jpeg",
)
check("php body declared as a listing upload (no multipart)", (400, 415), status)
boundary = "----probe"
payload = (
    f"--{boundary}\r\nContent-Disposition: form-data; name=\"photos\"; filename=\"shell.jpg\"\r\n"
    "Content-Type: image/jpeg\r\n\r\n<?php system($_GET['c']); ?>\r\n"
    f"--{boundary}--\r\n"
).encode()
status, body, _ = call(
    "POST", f"/listings/{listing.id}/photos/", token=alice_token,
    raw=payload, ctype=f"multipart/form-data; boundary={boundary}",
)
check("php file named shell.jpg uploaded as a photo", (400, 404, 405), status)

print("\nE. throttling and headers")
codes = []
for _ in range(24):
    status, _, _ = call("POST", "/auth/login/", data={"email": "secprobe-alice@rtu.edu.ph", "password": "wrong"})
    codes.append(status)
check("login throttled after repeated failures", 429, 429 if 429 in codes else codes[-1],
      f"(saw {sorted(set(codes))})")
status, _, headers = call("GET", "/listings/?page=1")
check("X-Content-Type-Options", "nosniff", headers.get("X-Content-Type-Options"))
check("X-Frame-Options", "DENY", headers.get("X-Frame-Options"))
status, _, headers = call("GET", "/listings/?page=1", origin="https://evil.example")
check("CORS refuses an unknown origin", None, headers.get("Access-Control-Allow-Origin"))
status, body, _ = call("GET", "/listings/99999999/")
check("missing object does not leak a traceback", True, "Traceback" not in body and status == 404)

print("\nF. tokens")
status, body, _ = call("GET", "/auth/me/", token="deadbeef" * 5)
check("a made-up token is refused", 401, status)

# tidy up
Order.objects.filter(reference="ORD-SECPROBE-1").delete()
Listing.objects.filter(seller__email__startswith="secprobe-").delete()

passed = sum(1 for ok, *_ in RESULTS if ok)
print(f"\n{passed}/{len(RESULTS)} probes passed")
sys.exit(0 if passed == len(RESULTS) else 1)
