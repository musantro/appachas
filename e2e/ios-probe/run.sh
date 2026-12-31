#!/bin/bash
set -euo pipefail
[[ "$GITHUB_ACTIONS" = true && "$GITHUB_EVENT_NAME" = pull_request ]]
mkdir -p .local
node scripts/local-db.mjs >.local/server.log 2>&1 &
pg=$!
trap 'kill "$pg" 2>/dev/null || true' EXIT
for i in {1..60}; do
  grep -q 'Local PostgreSQL ready' .local/server.log && break
  kill -0 "$pg" || exit 1
  sleep 1
done
grep -q 'Local PostgreSQL ready' .local/server.log
npm run db:migrate

# Issue a short-lived leaf for the loopback test site. Trust it only on a brand new simulator.
umask 077
ssl="$(brew --prefix openssl@3)/bin/openssl"
"$ssl" req -x509 -newkey rsa:2048 -nodes -days 1 -sha256 -subj '/CN=Appachas disposable test CA' \
  -addext "basicConstraints=critical,CA:TRUE,pathlen:0" -addext "keyUsage=critical,keyCertSign,cRLSign" \
  -keyout .local/ca.key -out .local/ca.pem 2>.local/ca.log
"$ssl" req -new -newkey rsa:2048 -nodes -subj '/CN=localhost' \
  -keyout .local/site.key -out .local/site.csr 2>.local/leaf.log
cat >.local/leaf.cnf <<'EXT'
basicConstraints=critical,CA:FALSE
keyUsage=critical,digitalSignature,keyEncipherment
extendedKeyUsage=serverAuth
subjectAltName=DNS:localhost,IP:127.0.0.1
EXT
"$ssl" x509 -req -in .local/site.csr -days 1 -CA .local/ca.pem -CAkey .local/ca.key \
  -CAcreateserial -out .local/site.pem -sha256 -extfile .local/leaf.cnf
"$ssl" verify -CAfile .local/ca.pem .local/site.pem
runtime="$(xcrun simctl list runtimes -j | node -e '
  const {runtimes}=JSON.parse(require("fs").readFileSync(0,"utf8"));
  const ios=runtimes.filter(r=>r.isAvailable&&r.identifier.includes("SimRuntime.iOS-"+process.env.IOS+"-"));
  console.log(ios.sort((a,b)=>a.version.localeCompare(b.version,"en",{numeric:true})).at(-1).identifier);
')"
echo "Testing $PHONE on $runtime"
QA_DEVICE="$(xcrun simctl create AppachasQA "com.apple.CoreSimulator.SimDeviceType.$PHONE" "$runtime")"
export QA_DEVICE
[[ "$QA_DEVICE" =~ ^[a-fA-F0-9-]{36}$ ]]
trap 'xcrun simctl shutdown "$QA_DEVICE" >/dev/null 2>&1 || true; xcrun simctl delete "$QA_DEVICE"; kill "$pg" 2>/dev/null || true' EXIT
xcrun simctl bootstatus "$QA_DEVICE" -b
xcrun simctl keychain "$QA_DEVICE" add-root-cert .local/ca.pem
export DATABASE_URL="$DATABASE_URL?options=-crole%3Dappachas_runtime"
backend/.venv/bin/python -u e2e/ios-probe/check.py
