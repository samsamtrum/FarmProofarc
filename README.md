# FarmProof

FarmProof gives Web3 users a non-transferable Contribution Passport. It scores a wallet on real usage (time, consistency, protocol variety, swaps, bridges and gas paid) across Ethereum, Base, Arbitrum and Arc. Projects can read Passports to separate real users from Sybil farmers before an airdrop.

Built with [Arc Studio](https://studio.arc.io)

## Tech stack

- Solidity 0.8.28, Foundry, OpenZeppelin (`contracts/FarmProofPassport.sol`)
- React, Vite, TypeScript, Tailwind, wagmi, viem, ConnectKit
- A scoring and signing API (`server/`) that reads explorer data and signs scores

## Development

Prerequisites: Bun, Foundry.

```bash
bun install
bun run dev          # web app and scoring API on http://localhost:5173
bun run check        # lint and typecheck
forge test           # contract tests
```

The app works on static hosting too: without the scoring API it scores wallets in the browser from public explorer data and reads Passports from the contract. Writing a Passport always needs the signing API.

To host the API on Vercel through its own Git or CLI pipeline, `api/[...path].ts` exposes it as a serverless function (not tested here). Otherwise run the scoring API separately with `bun run server/index.ts` (default port 8787) and serve the built app from a host that forwards `/api/*` to it.

### Deploying the contract

The contract takes two constructor arguments: the owner address and the scorer address. Deploy it from your own wallet, then set `PASSPORT_ADDRESS`. Review and test on testnet first.

### Environment variables

Set these in `.env` (see `.env.example`). They are read by the scoring server only.

- `CHAIN_ID`: chain the Passport lives on. Defaults to 5042 (Arc mainnet). Use 5042002 for Arc testnet.
- `PASSPORT_ADDRESS`: address of the deployed contract.
- `SCORER_PRIVATE_KEY`: key that signs scores. Its address must equal the contract's signer.
- `EXPLORER_API_KEY`: optional, sent to the explorer APIs.
- `EXPLORER_API_<chainId>`: optional, overrides the explorer API URL for a chain (1, 8453, 42161, 5042).
- `VITE_CHAIN_ID` and `VITE_PASSPORT_ADDRESS`: optional, public values baked into the build so a static host can still read Passports when the scoring API is unreachable.
- `ETH_PRICE_USD`: optional, fixes the ETH price used to convert fees instead of fetching it.

Restart the dev server after editing `.env`.
