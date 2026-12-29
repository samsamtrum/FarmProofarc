# FarmProofPassport: Design Doc

## 1. Metadata

- Status: Draft (awaiting your confirmation)
- Target chain: Arc mainnet (chain ID 5042, USDC is native gas). You deploy it yourself, outside Arc Studio.
- Toolchain: Solidity 0.8.28, Foundry, OpenZeppelin 5.6.1, EVM Cancun
- Review tracker: [ ] Design  [ ] Security  [ ] Ops (key custody for the scorer)

## 2. Action Items (living)

_Empty. Filled after each review round._

## 3. Goals / Non-Goals

Goals
- One non-transferable Contribution Passport per wallet, holding a contribution score and user class.
- Scores are computed offchain by the FarmProof backend and attested with an EIP-712 signature. The wallet owner submits the signature to mint or update their own Passport.
- Any project can read a Passport onchain and classify wallets in batch.
- The contract holds no funds and charges no fee.

Non-Goals
- No token, governance or fee logic.
- No onchain computation of gas, bridge or swap costs (done by the backend from explorer data).
- No Sybil clustering onchain (the backend only emits a class).
- Not an ERC-721 in v1. Wallet and marketplace visibility is a possible v2.
- Not upgradeable.

## 4. Requirements

Functional
- F1. A wallet can create or update only its own Passport, with a valid signed score.
- F2. Each update must be newer than the last and sequential (nonce).
- F3. Anyone can read a Passport, check eligibility, and batch-read many wallets.
- F4. Owner can rotate the scorer signer and pause updates.

Security (testable)
- S1. No path writes a Passport without a valid signature from the current signer.
- S2. A signature cannot be replayed (same wallet, other wallet, other chain, other contract).
- S3. A Passport can never be transferred or delegated to another address.
- S4. An expired signature is always rejected.
- S5. The contract never holds or moves ETH or tokens. Native value sent to it reverts.
- S6. Reads keep working while paused.

## 5. Terminology and Actors

- Score: integer 0 to 1000. Higher means more genuine contribution.
- Tier: `None` (no Passport), `Real`, `Mixed`, `SuspectedSybil`.
- Gas spent: total cost paid by the wallet, in USD with 6 decimals, as measured by the backend.
- Evidence hash: hash of the full offchain report (per-chain breakdown) so anyone can verify a report matches the attested score.

| Actor | Where | Trust | Powers |
| --- | --- | --- | --- |
| Owner | Onchain address | Trusted | Set signer, pause/unpause, two-step ownership transfer |
| Scorer (signer) | Backend key | Semi-trusted | Signs scores. Cannot write by itself, cannot pause |
| Wallet owner | Onchain | Untrusted | Submits a score signed for their own address |
| Projects / readers | Onchain | Untrusted | Read only |

## 6. Language and Runtime

Solidity 0.8.28 (checked arithmetic), Cancun EVM, Foundry. Built on OpenZeppelin `Ownable2Step`, `Pausable`, `EIP712`, `SignatureChecker` (supports EOA and ERC-1271 signers, so the scorer can later be a multisig or smart account).

## 7. Transaction Model

Every write is atomic. The only external call is the signature check, which may call an ERC-1271 signer via `staticcall` (no state change), so there is no reentrancy surface. State is written after all checks (checks, effects, then event).

## 8. Standards and Interfaces

EIP-712 typed data (domain: name "FarmProofPassport", version "1", chainId, verifying contract). ERC-1271 accepted for the signer. Ownable2Step for ownership.

## 9. Architecture

```mermaid
sequenceDiagram
  participant U as Wallet owner
  participant App as FarmProof web app
  participant B as Backend scorer
  participant C as FarmProofPassport
  participant P as Project
  U->>App: Connect wallet
  App->>B: Request score for wallet
  B->>B: Read explorer data, compute score, sign EIP-712
  B-->>App: Score + signature
  U->>C: submitScore(score, signature)
  C->>C: Verify signer, nonce, deadline, caller
  C-->>U: PassportUpdated
  P->>C: getPassport / isEligible / getPassports
```

Flow of funds: none. Resting invariant: the contract balance is always zero (no payable function, no receive).

Dependencies: OpenZeppelin only. Offchain: explorer APIs for Ethereum, Base, Arbitrum and Arc, plus a USD price source.

## 10. Contract Design

Roles

| Role | Holder | Permissions | Why |
| --- | --- | --- | --- |
| owner | One address you supply at deploy | `setSigner`, `pause`, `unpause`, `transferOwnership` (two-step) | Key rotation and emergency stop |

Storage

```
struct Passport {
  uint16 score;            // 0..1000
  Tier   tier;             // uint8 enum
  uint16 version;          // scoring model version
  uint40 issuedAt;         // backend timestamp of the attested score
  uint40 updatedAt;        // block time of last write
  uint64 gasSpentUsd6;     // USD, 6 decimals
  bytes32 evidenceHash;
}
mapping(address => Passport) _passports;
mapping(address => uint64)   public nonces;
address public signer;
```

Typed data
`Score(address wallet,uint16 score,uint8 tier,uint16 version,uint64 gasSpentUsd6,bytes32 evidenceHash,uint40 issuedAt,uint64 nonce,uint64 deadline)`

Write functions

| Function | Caller | State changed | Event | Reverts |
| --- | --- | --- | --- | --- |
| `submitScore(Score s, bytes sig)` | `s.wallet` only | Passport, nonce | `PassportUpdated` | paused, caller not wallet, nonce mismatch, deadline passed, `issuedAt` in the future or not newer than the stored one, score > 1000, tier `None`, bad signature |
| `setSigner(address)` | owner | signer | `SignerUpdated` | zero address |
| `pause()` / `unpause()` | owner | paused | `Paused` / `Unpaused` | already in state |
| `transferOwnership` / `acceptOwnership` | owner / pending | owner | OZ events | not pending owner |

`renounceOwnership` is disabled (reverts).

Read functions
- `getPassport(address) returns (Passport)`
- `hasPassport(address) returns (bool)`
- `isEligible(address, uint16 minScore, uint40 maxAge) returns (bool)`: true only if a Passport exists, tier is not `SuspectedSybil`, score >= minScore, and (maxAge == 0 or fresh within maxAge).
- `getPassports(address[]) returns (Passport[])` for project dashboards.
- `domainSeparator()`

Events
- `PassportUpdated(address indexed wallet, uint16 score, uint8 tier, uint64 nonce, bytes32 evidenceHash)`
- `SignerUpdated(address indexed oldSigner, address indexed newSigner)`

## 11. Specification Tables

Principles: a Passport is written only by its own wallet with a fresh signed score; scores only move forward in time; no value ever enters the contract.

| Functionality | Restriction | Event |
| --- | --- | --- |
| Create / update Passport | Wallet owner, not paused, valid signature | `PassportUpdated` |
| Read / batch read / eligibility | Anyone | none |
| Rotate signer | Owner | `SignerUpdated` |
| Pause / unpause | Owner | `Paused` / `Unpaused` |

## 12. Deployment and Initialization

Constructor `(address initialOwner, address initialSigner)`. Both must be non-zero. No initializer, no proxy. You supply both addresses at deploy time and deploy from your own wallet on Arc mainnet (RPC `https://rpc.mainnet.arc.io`). The signer is a dedicated backend key, never the owner key.

## 13. Upgradeability

Immutable. Migration story: deploy a new contract, run both in parallel, and projects re-point their reads. Passports can be re-created from fresh signatures. Because the signer is rotatable, a compromised scorer does not require a redeploy.

## 14. Key Management and Signing

- Owner key: cold or multisig recommended.
- Scorer key: hot, held only by the backend (`SCORER_PRIVATE_KEY` in `.env`, never in the browser).
- Replay protection: EIP-712 domain with chainId and verifying contract, per-wallet sequential nonce, deadline, wallet bound inside the signed data and checked against `msg.sender`.

## 15. Security Considerations

| Vulnerability | Applicable? | Mitigation |
| --- | --- | --- |
| Reentrancy | No state-changing external calls | Effects before event, signature check is a view call |
| Access control | Yes | Owner-only admin, wallet-only submit |
| Overflow | Checked 0.8 | No `unchecked` blocks |
| Unchecked external call | Only ERC-1271 staticcall | OZ `SignatureChecker` |
| Fee-on-transfer tokens | No | No token handling |
| Signature replay | Yes | Domain, nonce, deadline, wallet binding |
| Signature malleability | Yes | OZ ECDSA rejects high-s |
| Front-running | Low | Only `s.wallet` can submit, so no one can front-run for gain |
| Oracle manipulation | The scorer is the oracle | Trust model below, evidence hash, rotatable signer |
| DoS | `getPassports` is unbounded | View only, caller chooses batch size |
| Delegatecall / proxy | No | Immutable |
| Timestamp dependence | Deadline only | Minute-level tolerance is fine |
| Approvals | No | None |
| Centralization | Yes | Documented below |

## 16. Trust Model and Threat Analysis

| Key | Max damage if compromised | Mitigation | Detection |
| --- | --- | --- | --- |
| Scorer | Attacker can sign arbitrary scores for any wallet, polluting reputation | Owner rotates signer, projects can require `maxAge` and recheck `evidenceHash` | Monitor `PassportUpdated` rate and score distribution |
| Owner | Can swap signer to a malicious one, or pause forever | Two-step transfer, multisig advised | Monitor `SignerUpdated`, `Paused` |

Neither key can move funds, since the contract holds none.

## 17. Emergency Response

Owner calls `pause()` to stop all writes. Reads remain available. Recovery: rotate signer, then `unpause()`. No rescue function is needed because the contract cannot receive value.

## 18. Failure Scenarios

- Signature expires before submission: reverts, the user requests a new one. The nonce is unchanged.
- User holds two valid signatures for one nonce: the first submission consumes the nonce, the second reverts.
- Backend explorer API is down: no signature is issued, no onchain change.
- Signer is rotated while a signature is in flight: it fails verification and the user re-requests.

## 19. Priorities and Tradeoffs

| Decision | Tradeoff | Rationale |
| --- | --- | --- |
| Registry, not ERC-721 | Less wallet visibility | Smaller attack surface, soulbound by construction |
| Wallet submits own score | User pays gas | Backend holds no gas wallet, user consents to the publication |
| Single owner (Ownable2Step) | Concentrated control | Your choice. Two-step transfer added so a typo cannot lose ownership |
| Immutable | No bug fixes | Safer default, signer is rotatable |
| Sequential nonce | One in-flight signature per wallet | Simple and strict "newer only" |
| Offchain scoring | Trust in the backend | Gas and bridge history cannot be computed onchain |

## 20. Testing Strategy

Foundry unit tests for every revert and event, fuzz tests for score and tier bounds and for nonce progression, an invariant that the contract balance stays zero, a check that signatures for another wallet, chain or contract are rejected, and Slither. Command: `forge test`.

## 21. Libraries

OpenZeppelin Contracts 5.6.1 (already a dependency, widely audited): `Ownable2Step`, `Pausable`, `EIP712`, `ECDSA`, `SignatureChecker`.

## 22. Monitoring

| Signal | Threshold | Severity |
| --- | --- | --- |
| `SignerUpdated` | Any | High |
| `Paused` | Any | High |
| `PassportUpdated` volume | Sudden spike | Medium |

## 23. Stakeholders

You (owner, key custody), reviewers of the scoring model, and any project that relies on the tiers.

## 24 to 26. Message encoding, enums, worked example

N/A for message encoding (no cross-chain messages). Tier enum: 0 None, 1 Real, 2 Mixed, 3 SuspectedSybil.
Example: wallet `W` asks the backend, receives `{score: 812, tier: Real, nonce: 0, deadline: now+15m}` plus a signature, calls `submitScore` from `W`, and the Passport is stored with nonce incremented to 1.

## Companion app (not part of the contract review)

- Wallet connect, then a backend endpoint reads transactions from Ethereum, Base, Arbitrum and Arc explorers, computes gas, bridge and swap costs in USD, scores activity (account age, active days, protocol diversity, holding duration, repetitive-pattern penalty), and signs the score.
- Pages: connect and score, Passport profile, project dashboard (paste wallets, see tier and score, filter, export CSV).
- The backend needs `SCORER_PRIVATE_KEY` and an explorer API key in `.env`. It runs as a small server next to the web app, so a static-only host will not run the scoring endpoint.
