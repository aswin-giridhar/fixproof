#!/usr/bin/env bash
# Deploys Fixproof to Aevum testnet from the `aevum-deployer` keystore, registers the verifier,
# funds the agent operator (2 tUSD8 + gas) and session key (gas), then records the address
# and deploy block in web/.env.local. Asks for the keystore password once.
set -euo pipefail
cd "$(dirname "$0")/.."
export PATH="$HOME/.foundry/bin:$PATH"
RPC=https://rpc-test.qday.info
ENV=web/.env.local
addr() { cast wallet address --private-key "$(grep "^$1_PRIVATE_KEY=" "$ENV" | cut -d= -f2)"; }

export TOKEN=0x456569838f1d43009A91ebA4263147Afd7233483
export VERIFIER=$(addr VERIFIER) OPERATOR=$(addr OPERATOR) AGENT_SESSION=$(addr AGENT_SESSION)
export OPERATOR_TUSD8=2000000 FEE_BPS=100
SENDER=${DEPLOYER:-0x7b326d0d81811319e25ba54403992dcac729d700}  # avoids a second password prompt
echo "Deployer $SENDER | verifier $VERIFIER | operator $OPERATOR | session $AGENT_SESSION"

START=$(cast block-number --rpc-url $RPC)
(cd contracts && forge script script/Deploy.s.sol:Deploy --rpc-url $RPC --broadcast --legacy \
  --account aevum-deployer --sender "$SENDER" --slow)

RUN=contracts/broadcast/Deploy.s.sol/44005/run-latest.json
FP=$(node -e 'const r=require("./'$RUN'");console.log(r.transactions.find(t=>t.transactionType==="CREATE").contractAddress)')
sed -i '/^NEXT_PUBLIC_FIXPROOF_ADDRESS=/d;/^NEXT_PUBLIC_FIXPROOF_DEPLOY_BLOCK=/d' "$ENV"
printf 'NEXT_PUBLIC_FIXPROOF_ADDRESS=%s\nNEXT_PUBLIC_FIXPROOF_DEPLOY_BLOCK=%s\n' "$FP" "$START" >> "$ENV"
echo "Fixproof deployed at $FP (scan from block $START)"
echo "Explorer: https://explorer-test.qday.info/address/$FP"
