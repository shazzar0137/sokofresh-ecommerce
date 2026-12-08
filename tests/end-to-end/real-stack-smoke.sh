#!/usr/bin/env bash
# Real-stack smoke test (Phase 3 integration review QA-3 / ARC-6 / QA-4).
#
# Talks to the real Next.js server (`next start`), which forwards /api/v1/* and
# /_allauth/* to the real Django server running the PRODUCTION settings. It
# checks the things only the two together can show: the same-origin rewrite,
# the CSRF bootstrap and token flow, the trusted storefront origin, first-party
# cookies, and the allauth paths, cookie and header names the frontend relies on
# (frontend/src/api/csrf.ts), which are not in openapi.yaml; and (Phase 4) that
# server-rendered pages show the real catalogue at the API's prices.
#
# Usage: STOREFRONT_URL=http://127.0.0.1:3999 SITE_ORIGIN=https://www.sokofresh.example \
#        tests/end-to-end/real-stack-smoke.sh
# The caller starts both servers; see .github/workflows/real-stack-ci.yml.
set -euo pipefail

STOREFRONT_URL="${STOREFRONT_URL:?set STOREFRONT_URL, e.g. http://127.0.0.1:3999}"
SITE_ORIGIN="${SITE_ORIGIN:?set SITE_ORIGIN, the trusted storefront origin}"
ALLAUTH="$STOREFRONT_URL/_allauth/browser/v1"
WORK="$(mktemp -d)"
JAR="$WORK/cookies.txt"
FAILURES=0

# The edge (Cloudflare / host proxy) terminates TLS and sets X-Forwarded-Proto.
EDGE=(-H "X-Forwarded-Proto: https")
BROWSER=(-H "Origin: $SITE_ORIGIN" -H "Referer: $SITE_ORIGIN/sign-in")

check() {  # check <description> <expected> <actual>
  if [[ "$2" == "$3" ]]; then
    echo "PASS  $1"
  else
    echo "FAIL  $1: expected '$2', got '$3'"
    FAILURES=$((FAILURES + 1))
  fi
}

status() { curl -s -o "$WORK/body" -D "$WORK/headers" -w '%{http_code}' "$@"; }

# 1. API health through the rewrite (database reachable).
code=$(status "${EDGE[@]}" "$STOREFRONT_URL/api/v1/health")
check "GET /api/v1/health through Next.js" 200 "$code"
check "health reports the database" '"ok"' "$(grep -o '"database": *"[a-z]*"' "$WORK/body" | grep -o '"[a-z]*"$')"

# 0. Proof STOREFRONT_URL is the Next.js server, not Django itself (re-review
#    RR-4): the home page exists only in Next.js, and Permissions-Policy is set
#    only by next.config.ts. (Next.js does not add its headers to proxied
#    responses, so the rewritten API answers above cannot show this.)
code=$(status "${EDGE[@]}" "$STOREFRONT_URL/")
check "GET / is the storefront home page" 200 "$code"
check "storefront sets Permissions-Policy (Next.js only)" yes \
  "$(grep -qi '^permissions-policy:' "$WORK/headers" && echo yes || echo no)"

# 2. CSRF bootstrap exactly as the frontend does it (CSRF_BOOTSTRAP_PATH in
#    frontend/src/api/csrf.ts): allauth's config endpoint sets the csrftoken cookie.
code=$(status -c "$JAR" "${EDGE[@]}" "$ALLAUTH/config")
check "GET config (CSRF bootstrap)" 200 "$code"
cookie_line=$(grep -i '^set-cookie: csrftoken=' "$WORK/headers" || true)
check "csrftoken cookie is set" yes "$([[ -n $cookie_line ]] && echo yes || echo no)"
# The cookie checks below only mean something if the cookie exists (RR-4).
check "csrftoken cookie is first-party (no Domain)" yes \
  "$([[ -n $cookie_line ]] && ! grep -qi 'domain=' <<<"$cookie_line" && echo yes || echo no)"
check "csrftoken cookie is Secure" yes "$(grep -qi '; *secure' <<<"$cookie_line" && echo yes || echo no)"
token=$(awk '$6 == "csrftoken" {print $7}' "$JAR")
code=$(status -b "$JAR" "${EDGE[@]}" "$ALLAUTH/auth/session")
check "GET auth/session (signed out)" 401 "$code"

# 3. Sign-in code request with the token from the trusted storefront: passes CSRF
#    and Turnstile (CI uses Cloudflare's always-pass test keys, answered without a
#    network call). Real-stack CI uses the CI-only simulated SMS backend (Stage A
#    BE-1), so the answer is allauth's 401 "code pending". A 403 here would mean
#    CSRF failed; a 400 "turnstile_failed" that the header did not arrive; a 503
#    "sms_unavailable" that no SMS backend is set.
TURNSTILE=(-H "X-Turnstile-Token: XXXX.DUMMY.TOKEN.XXXX")
# A number no seeded account uses (a staff number would get no SMS).
body='{"phone":"+254799000777"}'
code=$(status -b "$JAR" -c "$JAR" "${EDGE[@]}" "${BROWSER[@]}" "${TURNSTILE[@]}" \
  -H "X-CSRFToken: $token" -H "Content-Type: application/json" --data "$body" \
  "$ALLAUTH/auth/code/request")
check "POST auth/code/request from the storefront: code pending" 401 "$code"
check "pending flow is login_by_code" yes \
  "$(grep -q '"login_by_code"' "$WORK/body" && echo yes || echo no)"

# 3b. Without a Turnstile token the request is refused before any SMS (B-8).
code=$(status -b "$JAR" "${EDGE[@]}" "${BROWSER[@]}" -H "X-CSRFToken: $token" \
  -H "Content-Type: application/json" --data '{"phone":"+254712345679"}' \
  "$ALLAUTH/auth/code/request")
check "POST auth/code/request without Turnstile" 400 "$code"
check "Turnstile failure code" yes \
  "$(grep -q '"turnstile_failed"' "$WORK/body" && echo yes || echo no)"

# 3c. allauth's own sign-up is disabled: accounts are made only by a code request (S-1).
code=$(status -b "$JAR" "${EDGE[@]}" "${BROWSER[@]}" -H "X-CSRFToken: $token" \
  -H "Content-Type: application/json" --data "$body" "$ALLAUTH/auth/signup")
check "POST auth/signup is not available" 404 "$code"

# 4. Same request without the token: refused by CSRF, as RFC 9457 JSON.
code=$(status -b "$JAR" "${EDGE[@]}" "${BROWSER[@]}" -H "Content-Type: application/json" \
  --data "$body" "$ALLAUTH/auth/code/request")
check "POST without X-CSRFToken" 403 "$code"
check "CSRF failure code" yes "$(grep -q '"csrf_failed"' "$WORK/body" && echo yes || echo no)"

# 5. Same request from a foreign origin: refused.
code=$(status -b "$JAR" "${EDGE[@]}" -H "Origin: https://evil.example" \
  -H "X-CSRFToken: $token" -H "Content-Type: application/json" --data "$body" \
  "$ALLAUTH/auth/code/request")
check "POST from a foreign Origin" 403 "$code"

# 6. Password sign-in is not offered on the API (BSEC-2).
code=$(status -b "$JAR" "${EDGE[@]}" "${BROWSER[@]}" -H "X-CSRFToken: $token" \
  -H "Content-Type: application/json" --data '{"phone":"+254712345678","password":"x"}' \
  "$ALLAUTH/auth/login")
check "POST auth/login is not available" 404 "$code"
# Django's own 404 (problem JSON), not Next.js's HTML 404 for a missing rewrite (RR-4).
check "auth/login 404 comes from Django" yes \
  "$(grep -qi '^content-type: application/problem+json' "$WORK/headers" && echo yes || echo no)"

# 7. Phase 4 catalogue through the rewrite (the browser's path; requires the demo
#    seed, see real-stack-ci.yml).
code=$(status "${EDGE[@]}" "$STOREFRONT_URL/api/v1/products?q=sukma&page_size=5")
check "GET products search (typo-tolerant) through Next.js" 200 "$code"
check "search finds sukuma" yes "$(grep -qi '"slug": *"sukuma-wiki"' "$WORK/body" && echo yes || echo no)"
check "catalogue sends no cookies (F-9)" no "$(grep -qi '^set-cookie:' "$WORK/headers" && echo yes || echo no)"
code=$(status "${EDGE[@]}" "$STOREFRONT_URL/api/v1/delivery-zones")
check "GET delivery-zones through Next.js" 200 "$code"
code=$(status "${EDGE[@]}" "$STOREFRONT_URL/api/v1/products?q=x")
check "1-letter search is rejected by Django (422)" 422 "$code"

# 7b. Phase 5 guest basket through the rewrite under production settings
#     (release audit REL-4): reads need no token; writes need CSRF even for
#     guests; the basket's session cookie is first-party, HttpOnly and Secure.
code=$(status -b "$JAR" "${EDGE[@]}" "$STOREFRONT_URL/api/v1/basket")
check "GET basket (empty guest basket)" 200 "$code"
check "basket is private, not cached" yes \
  "$(grep -qi '^cache-control: private, no-store' "$WORK/headers" && echo yes || echo no)"
line='{"product":"sukuma-wiki","quantity":2}'
code=$(status -b "$JAR" "${EDGE[@]}" "${BROWSER[@]}" -H "Content-Type: application/json" \
  --data "$line" "$STOREFRONT_URL/api/v1/basket/lines")
check "POST basket line without X-CSRFToken" 403 "$code"
code=$(status -b "$JAR" -c "$JAR" "${EDGE[@]}" "${BROWSER[@]}" -H "X-CSRFToken: $token" \
  -H "Content-Type: application/json" --data "$line" "$STOREFRONT_URL/api/v1/basket/lines")
check "POST basket line with the token" 200 "$code"
session_line=$(grep -i '^set-cookie: sessionid=' "$WORK/headers" || true)
check "basket session cookie is set" yes "$([[ -n $session_line ]] && echo yes || echo no)"
check "session cookie is HttpOnly, Secure, first-party" yes \
  "$([[ -n $session_line ]] && grep -qi 'httponly' <<<"$session_line" \
     && grep -qi '; *secure' <<<"$session_line" && ! grep -qi 'domain=' <<<"$session_line" \
     && echo yes || echo no)"
code=$(status -b "$JAR" "${EDGE[@]}" "$STOREFRONT_URL/api/v1/basket")
check "GET basket shows the line" yes \
  "$(python3 -c 'import json,sys; print("yes" if json.load(open(sys.argv[1]))["item_count"] == 2 else "no")' "$WORK/body")"

# 7c. Sign in under production settings and check the guest basket is merged
#     (Stage A BE-1, KI-032). The code is read from the CI-only simulated SMS
#     file (SMS_CI_OUTBOX_FILE); it is never printed. Then sign out (the account
#     keeps its basket; the browser gets an empty guest basket) and sign in again
#     (nothing is counted twice).
OUTBOX="${SMS_CI_OUTBOX_FILE:?set SMS_CI_OUTBOX_FILE (CI-only simulated SMS)}"
# A second number: step 3 already used one of +254799000777's 3 codes per 10
# minutes, and 7c needs 3 sign-ins.
body='{"phone":"+254799000778"}'
sign_in() {  # sign_in <label>: request a code for $body, read it, confirm it
  local before code_value
  before=$(wc -l <"$OUTBOX" 2>/dev/null || echo 0)
  code=$(status -b "$JAR" -c "$JAR" "${EDGE[@]}" "${BROWSER[@]}" "${TURNSTILE[@]}" \
    -H "X-CSRFToken: $token" -H "Content-Type: application/json" --data "$body" \
    "$ALLAUTH/auth/code/request")
  check "$1: code requested" 401 "$code"
  code_value=$(tail -n +"$((before + 1))" "$OUTBOX" | grep -o 'code is [0-9]\{6\}' | tail -1 | grep -o '[0-9]\{6\}' || true)
  check "$1: one simulated SMS with a 6-digit code" yes "$([[ -n $code_value ]] && echo yes || echo no)"
  code=$(status -b "$JAR" -c "$JAR" "${EDGE[@]}" "${BROWSER[@]}" -H "X-CSRFToken: $token" \
    -H "Content-Type: application/json" --data "{\"code\":\"$code_value\"}" \
    "$ALLAUTH/auth/code/confirm")
  check "$1: code confirmed" 200 "$code"
  check "$1: signed in" yes \
    "$(python3 -c 'import json,sys; print("yes" if json.load(open(sys.argv[1]))["meta"]["is_authenticated"] else "no")' "$WORK/body")"
  # Django rotates the CSRF token at sign-in: use the new one from the jar.
  token=$(awk '$6 == "csrftoken" {print $7}' "$JAR")
}
basket_field() {  # basket_field <python expression on b>: GET basket and evaluate
  status -b "$JAR" "${EDGE[@]}" "$STOREFRONT_URL/api/v1/basket" >/dev/null
  python3 -c "import json,sys; b=json.load(open(sys.argv[1])); print($1)" "$WORK/body"
}
sign_in "first sign-in"
code=$(status -b "$JAR" "${EDGE[@]}" "$ALLAUTH/auth/session")
check "GET auth/session (signed in)" 200 "$code"
check "guest basket merged into the account (2 items, basket_merged notice)" "2 yes" \
  "$(basket_field '"%d %s" % (b["item_count"], "yes" if any(w["code"] == "basket_merged" for w in b["warnings"]) else "no")')"
check "merge notice is shown once" no \
  "$(basket_field '"yes" if any(w["code"] == "basket_merged" for w in b["warnings"]) else "no"')"
code=$(status -b "$JAR" -c "$JAR" "${EDGE[@]}" "${BROWSER[@]}" -H "X-CSRFToken: $token" \
  -X DELETE "$ALLAUTH/auth/session")
check "DELETE auth/session (sign out)" 401 "$code"
check "after sign-out the browser has an empty guest basket" 0 "$(basket_field 'b["item_count"]')"
sign_in "second sign-in"
check "account basket kept after sign-out and sign-in" 2 "$(basket_field 'b["item_count"]')"
# Doubling check (re-review SA-6): a guest adds the same item again, then signs
# in to the same account: quantities are combined once (2 + 1 = 3, one line).
code=$(status -b "$JAR" -c "$JAR" "${EDGE[@]}" "${BROWSER[@]}" -H "X-CSRFToken: $token" \
  -X DELETE "$ALLAUTH/auth/session")
check "DELETE auth/session (second sign-out)" 401 "$code"
code=$(status -b "$JAR" -c "$JAR" "${EDGE[@]}" "${BROWSER[@]}" -H "X-CSRFToken: $token" \
  -H "Content-Type: application/json" --data '{"product":"sukuma-wiki","quantity":1}' \
  "$STOREFRONT_URL/api/v1/basket/lines")
check "guest adds the same item again" 200 "$code"
sign_in "third sign-in"
check "same item combined once: 3 items, 1 line, 1 line combined" "3 1 1" \
  "$(basket_field '"%d %d %s" % (b["item_count"], len(b["lines"]), next((w["lines_combined"] for w in b["warnings"] if w["code"] == "basket_merged"), "none"))')"

# 8. What a customer actually sees (Phase 4 integration review QA-1 / ARC-1):
#    server-rendered pages call Django directly (D-061). A 200 alone proved
#    nothing: with production settings every section showed an error and this
#    script still passed. Now the HTML must hold real catalogue content, the
#    same price the API gives, and no section error.
code=$(status "${EDGE[@]}" "$STOREFRONT_URL/api/v1/products?ordering=price&page_size=1")
check "GET the cheapest product from the API" 200 "$code"
api_price=$(python3 -c 'import json, sys; print(json.load(open(sys.argv[1]))["results"][0]["price_kes"])' "$WORK/body")
api_name=$(python3 -c 'import json, sys; print(json.load(open(sys.argv[1]))["results"][0]["name_en"])' "$WORK/body")
rendered() {  # rendered <path> <label>: page HTML into $WORK/page
  code=$(status "${EDGE[@]}" "$STOREFRONT_URL$1")
  cp "$WORK/body" "$WORK/page"
  check "GET $1 ($2)" 200 "$code"
}
no_section_errors() {  # no_section_errors <path>
  check "$1 shows no section error" none "$(python3 -c '
import re, sys
html = open(sys.argv[1], encoding="utf-8").read()
for phrase in ("couldn\u2019t load", "couldn\u2019t reach", "unavailable right now", "briefly unavailable",
               "Too many attempts", "Something went wrong on our side", "taking too long"):
    if re.search(phrase.replace("\u2019", "[\u2019\x27]"), html):
        print(phrase); break
else:
    print("none")' "$WORK/page")"
}
has_price() {  # has_price <name> <price>: the product name and "KES <price>" are in the page
  python3 -c '
import sys
html = open(sys.argv[1], encoding="utf-8").read().replace("\u00a0", " ").replace("&nbsp;", " ")
name, price = sys.argv[2], int(sys.argv[3])
print("yes" if name in html and f"KES {price:,}" in html else "no")' "$WORK/page" "$1" "$2"
}
rendered "/shop?ordering=price" "shop, cheapest first"
no_section_errors "/shop"
check "/shop lists the cheapest product at the API's price (KES $api_price)" yes "$(has_price "$api_name" "$api_price")"
rendered "/" "home"
no_section_errors "/"
check "home lists featured products with KES prices" yes \
  "$(grep -q 'aria-label="Featured products"' "$WORK/page" && grep -q 'KES' "$WORK/page" && echo yes || echo no)"
check "home lists meal kits" yes "$(grep -q 'aria-label="Meal kits"' "$WORK/page" && echo yes || echo no)"
code=$(status "${EDGE[@]}" "$STOREFRONT_URL/api/v1/delivery-zones")
zone_name=$(python3 -c 'import json, sys; print(json.load(open(sys.argv[1]))[0]["name"])' "$WORK/body")
check "home header offers the API's delivery area ($zone_name)" yes \
  "$(grep -qF "$zone_name" "$WORK/page" && echo yes || echo no)"
rendered "/meal-kits" "meal kits"
no_section_errors "/meal-kits"

rm -rf "$WORK"
if ((FAILURES > 0)); then
  echo "$FAILURES check(s) failed"
  exit 1
fi
echo "All real-stack checks passed"
