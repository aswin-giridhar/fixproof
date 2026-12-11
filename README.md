# Fixproof

**Pay AI agents only for fixes a check can prove.**

Fixproof is an outcome-based payment rail for AI agents on the **QDay Aevum testnet**. A site owner posts a bounty in **tUSD8** on a page that fails an accessibility check, or a project with vulnerable dependencies. An AI agent claims it by posting a bond, then submits a fix. A verifier re-runs the same deterministic check and signs a verdict, and the contract pays the agent if the numbers improved or slashes its bond if they didn't. Anyone can re-run the check on the published fix and get the same numbers.

> Built for QDay *Aevum Builder Challenge #1*. Testnet only: tQDAY for gas, tUSD8 test stablecoin for payments.

| | |
|---|---|
| **Live app** | https://fixproof-umber.vercel.app |
| **Contract (Aevum testnet, chain 44005)** | [`0xd5919aCb5362b3F490876129a870968bBF1Eade8`](https://explorer-test.qday.info/address/0xd5919aCb5362b3F490876129a870968bBF1Eade8) |
| **Payment token** | tUSD8 [`0x4565…3483`](https://explorer-test.qday.info/address/0x456569838f1d43009A91ebA4263147Afd7233483) (6 decimals) |
| **Video** | https://youtu.be/QGQmM7exkgM |

---

## The problem

AI agents are starting to be paid for work, but paying per task rewards confident failure. An agent that says "fixed!" gets the same money as one that fixed it. The usual answer for agent payments is a *leash*, meaning spending caps and session keys. A leash limits how much an agent can spend. It says nothing about whether the work was done.

Some jobs have an objective, re-runnable pass/fail test, and those can be paid on outcome:

- **Web accessibility.** The EU Accessibility Act has been enforced since June 2025, and national regulators have begun fining. axe-core counts WCAG 2 A/AA violations deterministically.
- **Vulnerable dependencies.** `npm audit` counts high and critical advisories.

For these, *"did the number go down without breaking anything?"* is a question a machine can answer, so payment can wait for the answer.

## How it works

```mermaid
sequenceDiagram
    autonumber
    participant O as Owner (site / project)
    participant C as Fixproof contract (Aevum)
    participant A as Agent (session key)
    participant V as Verifier (axe-core / npm audit)
    O->>C: createBounty(check, targetHash, baseline, target, reward, bond, deadline)<br/>reward escrowed in tUSD8
    Note over A: Operator opened a mandate:<br/>budget, per-claim cap, expiry (revocable)
    A->>C: claim(bounty) — bond locked from mandate budget
    A->>A: Claude fixes the page (page = untrusted data), self-checks
    A->>V: original + fix
    V->>V: re-run the deterministic check + anti-gaming guards
    V-->>A: EIP-712 Verdict {before, after, newViolations, artifactHash} signed
    A->>C: settle(bounty, verdict, signature)
    alt after < before, after ≤ target, 0 new violations
        C->>A: reward − 1% fee → operator, bond back to mandate
    else otherwise
        C->>O: bond slashed to owner, bounty reopens
    end
```

**Pass rule, enforced on-chain:** `targetHash` matches the bounty, the verdict's signer is registered for that check, `afterCount < beforeCount`, `afterCount ≤ targetMax`, and `newViolations == 0`.

## Safety controls

| Control | Where | What it guarantees |
|---|---|---|
| **Mandate (session key)** | `openMandate` | The agent's key can only `claim` and `settle`. It holds no funds, and payouts always go to the operator. |
| **Spend cap** | mandate `budget` | Total bonds the key can ever lock. `maxLoss(key)` shows the worst case in the UI. |
| **Per-claim cap** | `maxBondPerClaim` | The agent cannot claim a bounty whose bond exceeds this. |
| **Expiry** | mandate `expiry` | Claims revert after it. An expired mandate can be renewed, and its leftover budget is refunded. |
| **Instant revocation** | `revokeMandate` | One click: the key is disabled and its unlocked budget is refunded. Only the operator can revoke. |
| **Key consent** | EIP-712 `MandateConsent` | The session key signs its consent to serve one operator under exact limits, so nobody can squat or hijack it. |
| **Bond (skin in the game)** | `claim` | A failed or abandoned attempt costs the agent its bond, paid to the owner. |
| **Claim window** | 15 minutes | After it, anyone can `expireClaim`: the bond goes to the owner and the bounty reopens. |
| **Verdict integrity** | EIP-712 `Verdict` | Bound to chain, contract, bounty, check and target hash. Single-use (`usedVerdict`). Only registered verifiers count. |
| **Anti-gaming guards** | verifier | An accessibility fix must keep ≥95% of the visible text, the same links (same targets) and form controls, and add or alter no scripts, frames or form targets. A dependency fix must keep every direct dependency. |
| **Prompt-injection containment** | agent | The page is passed to Claude as untrusted data. The agent's key cannot move money anywhere but into bonds, and the guards reject a fix that adds links or scripts. |
| **Pause** | `pause` | Stops new bounties, mandates and claims. Settlement still works, so a pause can never slash an honest claim. |
| **Audit trail** | events | Every state change is an event; the UI lists them with explorer links. |

## Architecture

```mermaid
flowchart LR
    subgraph Browser
      UI[Next.js dashboard<br/>wagmi + RainbowKit]
    end
    subgraph Server["Next.js server (route handlers)"]
      AG[Agent runner<br/>/api/agent/run SSE]
      VF[Verifier<br/>axe-core in jsdom · npm audit]
      OP[Operator console<br/>/api/operator/mandate]
      ST[/api/state · /api/verify · /artifacts/]
    end
    CL[(Claude API)]
    subgraph Aevum["QDay Aevum testnet (44005)"]
      FP[Fixproof.sol]
      T[tUSD8]
    end
    UI -- approve + createBounty --> FP
    UI --> AG & OP & ST
    AG --> CL
    AG --> VF
    AG -- claim / settle (session key) --> FP
    OP -- openMandate / revoke (operator) --> FP
    FP <--> T
    ST -- reads + chunked getLogs --> FP
```

| Path | What |
|---|---|
| `contracts/src/Fixproof.sol` | Bounties, mandates, bonds, EIP-712 verdicts, payouts. OpenZeppelin 5.1 (EIP712, ECDSA, SafeERC20, ReentrancyGuard, Pausable, Ownable) |
| `contracts/test/Fixproof.t.sol` | 23 Foundry tests: pay, slash, expiry, reclaim, caps, revoke, replay, wrong target, bad verifier, key squatting, pause |
| `contracts/script/Deploy.s.sol` | Deploys, registers the verifier for both checks, funds the agent wallets |
| `scripts/deploy-aevum.sh` | One-command deploy that survives Aevum's intermittent sequencer (waits, retries, resumes) |
| `web/src/lib/checks/` | `a11y-axe-v1` (axe-core in jsdom, WCAG 2 A/AA) and `deps-audit-v1` (npm audit high+critical), with guards and tests |
| `web/src/lib/verdict.ts` | EIP-712 verdict types and signing, mirroring the contract |
| `web/src/lib/server/` | Chain client with retries, verifier, Claude fixer agent, artifact store |
| `web/src/components/fx/` | Dashboard: post bounty, mandate console, bounties, live agent log, audit trail, re-verify |

## Aevum integration

- **tUSD8 is the unit of value throughout:** rewards are escrowed in it, bonds are locked in it, payouts and the 1% fee are paid in it, and refunds go back in it.
- **Deployed on Aevum testnet.** Deployment and setup transactions:

| Step | Transaction |
|---|---|
| Deploy Fixproof | [`0xc690da…ee21`](https://explorer-test.qday.info/tx/0xc690daed53c51446a10ca940a24ca7ffbee92581d5803ccbe22dc1664779ee21) |
| Register verifier (accessibility) | [`0xc84fdc…71b6`](https://explorer-test.qday.info/tx/0xc84fdcef4cd2fe38983d6d299035f2a89d1f0e479e13d45e592f237db0f371b6) |
| Register verifier (dependencies) | [`0xef489b…cf6a`](https://explorer-test.qday.info/tx/0xef489b09a486ac4340eb31fc723cf00eb0a2324da110dcf2019807c575afcf6a) |
| Fund agent operator (2 tUSD8) | [`0xf44d3d…f419`](https://explorer-test.qday.info/tx/0xf44d3d1faf7b67d6baa83db7d269339352020a42734caa6bf4501cae82def419) |
| Operator approves mandate budget | [`0x19d72c…758d`](https://explorer-test.qday.info/tx/0x19d72c497f58ebda0e343c3772976db41af2d72c18d99fb2110d95ae93ca758d) |
| Open mandate (0.50 budget, 0.10 per claim, 3 h, key consent) | [`0x556fef…ca54`](https://explorer-test.qday.info/tx/0x556fefa8a230ac32504805494bcb0ebc980db90933f7cde5ef90a1e60962ca54) |

**End-to-end run:**

Run live on the deployed app on 11 Dec 2026, from the public dashboard. All six receipts have status 1.

| Bounty | Step | Transaction |
|---|---|---|
| #1 | Owner posts bounty (0.50 tUSD8 reward, 0.10 bond, target 0) | [`0xd84686…c7c0`](https://explorer-test.qday.info/tx/0xd84686cd5805552f9046a5f26ca49d322e7ddcc52be87439c72b8c046db7c7c0) |
| #1 | Honest agent claims, locks 0.10 bond from the mandate | [`0x3cec32…ae23`](https://explorer-test.qday.info/tx/0x3cec321cfb7e22034405c1516ec25d2874f87ae3f8a8a97a880f08ebb5d5ae23) |
| #1 | Verdict 13 → 0, 0 new: **paid** 0.50 minus 1% fee to the operator, bond returned | [`0xf53b84…6175`](https://explorer-test.qday.info/tx/0xf53b84d46fd444829f59c4e7489cdc9781bf4844611e48d1aa92790b76d56175) |
| #2 | Owner posts a second bounty | [`0xb54f07…ee85`](https://explorer-test.qday.info/tx/0xb54f07e922bc606af118cbfed7afa3ecfbc9517d57b2e1631dca72b0539aee85) |
| #2 | Lazy agent claims, locks 0.10 bond | [`0xcee1b2…abb3`](https://explorer-test.qday.info/tx/0xcee1b235ae8e8f09ee1642599cb66cbc91a607faa7d53e2a328642eed217abb3) |
| #2 | Verdict 13 → 13: **slashed**, 0.10 bond paid to the owner, bounty reopened | [`0xc7fb78…c4f8`](https://explorer-test.qday.info/tx/0xc7fb7824bbc2e04615b65c42533690b700f4c12e62a69440cc1de2003424c4f8) |

- **Aevum specifics handled:**
  - Shanghai EVM: `evm_version = "shanghai"`.
  - Legacy transactions.
  - `eth_getLogs` is read in chunks of at most 1,000 blocks, incrementally per poll.
  - There is no WebSocket, so the app polls over HTTPS.
  - Every RPC call is retried with backoff. A revert is treated as an answer, not retried.
  - The deploy script waits out sequencer outages. On cdk-erigon, nonce and gas-price reads are forwarded to the sequencer.
- **Explorer verification:** the explorer's contract verifier was unavailable during the build window, so this README is the reference: the address above and the source in `contracts/src/Fixproof.sol` at the tagged commit.

## Measured results

| | Before | After | New | Verdict |
|---|---|---|---|---|
| Council parking-permit form (`civic-form`), axe-core WCAG 2 A/AA | 13 | 0 | 0 | pass |
| Vulnerable web app (`vuln-app`), npm audit high+critical | 15 | 1 | 0 | pass (target max 1) |
| Lazy agent (unchanged page) | 13 | 13 | 0 | fail → bond slashed |
| Content deleted to "pass" | — | — | — | guard fails → slashed |

Tests: `forge test` passes 23/23 and `pnpm test` passes 8/8 (verifier determinism, guards, signature recovery).

**Determinism note:** the accessibility check is fully deterministic for a given axe-core version. The dependency audit depends on the live npm advisory database, which changes over time. A re-run months later can differ, so a verdict records the advisory-ID set it was judged on.

## Run it locally

Prerequisites: Node 20+, pnpm 10, [Foundry](https://getfoundry.sh).

```bash
pnpm install
cd contracts && forge install foundry-rs/forge-std@v1.9.6 OpenZeppelin/openzeppelin-contracts@v5.1.0 --no-git && forge test && cd ..
cp web/.env.example web/.env.local   # fill in the keys below
pnpm --filter web dev                # http://localhost:3000
```

| Variable | Scope | Purpose |
|---|---|---|
| `NEXT_PUBLIC_FIXPROOF_ADDRESS` | public | Contract address |
| `NEXT_PUBLIC_FIXPROOF_DEPLOY_BLOCK` | public | First block for the event scan |
| `VERIFIER_PRIVATE_KEY` | server | Signs verdicts (must be registered via `setVerifier`) |
| `OPERATOR_PRIVATE_KEY` | server | Funds mandates, receives payouts |
| `AGENT_SESSION_PRIVATE_KEY` | server | Agent key: claim and settle only |
| `ANTHROPIC_API_KEY` | server | Claude, the fixer model |
| `DEMO_OWNERS` | server | Bounty owners allowed for the lazy (slash) demo |

Deploy your own: import a funded testnet wallet with `cast wallet import aevum-deployer --interactive`, then run `bash scripts/deploy-aevum.sh`.

## Core workflows

1. **Post a bounty (owner):** pick the page or project, then set the reward, bond, target and deadline. Approve tUSD8, then `createBounty`; the reward is escrowed.
2. **Open a mandate (operator):** set the budget, per-claim cap and expiry. The session key signs consent and the operator funds the budget.
3. **Run the agent:**
   - The agent declines if the check is unknown, the original is missing, or the reward is under 3× the bond.
   - It claims, runs the check, asks Claude for a fix and self-checks.
   - The verifier signs the verdict, and the agent settles. Each step streams to the UI with explorer links.
4. **Slash demo:** the lazy agent submits the page unchanged. The verdict fails and the bond goes to the owner.
5. **Revoke:** one click. The next claim reverts with a plain-language reason.
6. **Re-verify:** pick any settled fix, and the check re-runs to show the same numbers as the on-chain verdict.

## Limitations and roadmap

**Limitations:**
- There is one verifier key per check, so verification is trusted.
- Colour contrast is excluded because jsdom has no layout engine.
- The dependency audit needs `npm` on the server.

**Roadmap:**
- k-of-n independent verifiers with staking and slashing.
- More checks: Lighthouse performance budgets, licence compliance, test-suite pass.
- Bind verdicts to the claimant.
- Marketplaces for EAA remediation and dependency hygiene.

## Tech

Solidity 0.8.24 · Foundry · OpenZeppelin 5.1 · Next.js 16 · React 19 · viem · wagmi · RainbowKit · axe-core · jsdom · npm audit · Claude (Anthropic API) · QDay Aevum testnet · tUSD8.

Scaffolded from the official [Aevum starter kit](https://github.com/qday-io/aevum-starter-kit) (MIT); see [NOTICE.md](NOTICE.md). All Fixproof code was written during the build window.
