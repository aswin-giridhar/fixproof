#!/usr/bin/env bash
# Deploys Fixproof to Aevum testnet from the `aevum-deployer` keystore, registers the verifier,
# funds the agent operator (2 tUSD8 + gas) and session key (gas), then records the address
# and deploy block in web/.env.local.
#
# The public Aevum RPC intermittently stops answering state reads (nonce, gas price) while still
# serving block numbers. So: ask for the keystore password once, wait until the RPC answers a
# nonce read, and retry — resuming already-sent transactions instead of redeploying.
set -uo pipefail
cd "$(dirname "$0")/.."
export PATH="$HOME/.foundry/bin:$PATH"
RPC=https://rpc-test.qday.info
ENV=web/.env.local
SENDER=${DEPLOYER:-0x7b326d0d81811319e25ba54403992dcac729d700}
RUN=contracts/broadcast/Deploy.s.sol/44005/run-latest.json
addr() { cast wallet address --private-key "$(grep "^$1_PRIVATE_KEY=" "$ENV" | cut -d= -f2)"; }

export TOKEN=0x456569838f1d43009A91ebA4263147Afd7233483
export VERIFIER=$(addr VERIFIER) OPERATOR=$(addr OPERATOR) AGENT_SESSION=$(addr AGENT_SESSION)
export OPERATOR_TUSD8=2000000 FEE_BPS=100
echo "Deployer $SENDER | verifier $VERIFIER | operator $OPERATOR | session $AGENT_SESSION"

# Password goes to a private temp file (not argv, not the environment) and is deleted on exit.
PWFILE=$(mktemp)
chmod 600 "$PWFILE"
trap 'rm -f "$PWFILE"' EXIT
PWARGS=()
if [ -z "${FORGE_PROMPT:-}" ] && { exec 3</dev/tty; } 2>/dev/null; then
  read -r -s -p "Keystore password for aevum-deployer: " PW <&3; echo
  PW=${PW%$'\r'}   # Windows consoles send CR with Enter; it is not part of the password
  printf '%s' "$PW" > "$PWFILE"; unset PW
  PWARGS=(--password-file "$PWFILE")
else
  echo "(No terminal for a single prompt: forge will ask for the keystore password on each attempt.)"
fi

nonce() {
  curl -s -m 8 -X POST $RPC -H 'content-type: application/json' \
    -d "{\"jsonrpc\":\"2.0\",\"id\":1,\"method\":\"eth_getTransactionCount\",\"params\":[\"$SENDER\",\"latest\"]}" |
    sed -n 's/.*"result":"\(0x[0-9a-fA-F]*\)".*/\1/p'
}
wait_healthy() {
  for _ in $(seq 1 60); do n=$(nonce); [ -n "$n" ] && { echo "$n"; return 0; }; sleep 5; done
  return 1
}

START_NONCE=$(wait_healthy) || { echo "RPC did not answer nonce reads for 5 minutes. Try again later."; exit 1; }
START=$(cast block-number --rpc-url $RPC)
echo "RPC healthy (nonce $START_NONCE, block $START). Broadcasting…"

ok=0
for attempt in 1 2 3 4 5 6 7 8; do
  extra=()
  cur=$(wait_healthy) || { echo "RPC unhealthy, waiting…"; continue; }
  if [ "$attempt" -gt 1 ] && [ "$cur" != "$START_NONCE" ] && [ -f "$RUN" ]; then extra=(--resume); fi
  echo "Attempt $attempt ${extra[*]:-}"
  LOG=$(mktemp)
  if (cd contracts && forge script script/Deploy.s.sol:Deploy --rpc-url $RPC --broadcast --legacy \
      --with-gas-price 1gwei --account aevum-deployer "${PWARGS[@]}" --sender "$SENDER" \
      --slow --timeout 120 "${extra[@]}") 2>&1 | tee "$LOG"; [ "${PIPESTATUS[0]}" = 0 ]; then ok=1; rm -f "$LOG"; break; fi
  if grep -qiE "decrypt keystore|Mac Mismatch" "$LOG"; then
    rm -f "$LOG"; echo "Wrong keystore password (nothing was sent). Run the script again."; exit 1
  fi
  rm -f "$LOG"
  echo "Attempt $attempt failed (RPC flaked); retrying in 10 s…"; sleep 10
done
[ "$ok" = 1 ] || { echo "Deploy did not complete after 8 attempts. Nothing is lost; run this script again."; exit 1; }

FP=$(node -e 'const r=require("./'$RUN'");console.log(r.transactions.find(t=>t.transactionType==="CREATE").contractAddress)')
sed -i '/^NEXT_PUBLIC_FIXPROOF_ADDRESS=/d;/^NEXT_PUBLIC_FIXPROOF_DEPLOY_BLOCK=/d' "$ENV"
printf 'NEXT_PUBLIC_FIXPROOF_ADDRESS=%s\nNEXT_PUBLIC_FIXPROOF_DEPLOY_BLOCK=%s\n' "$FP" "$START" >> "$ENV"
echo "Fixproof deployed at $FP (scan from block $START)"
echo "Explorer: https://explorer-test.qday.info/address/$FP"
