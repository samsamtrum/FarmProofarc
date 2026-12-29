/**
 * Local end-to-end check: TypeScript EIP-712 signing (same domain/types the server uses)
 * against the compiled FarmProofPassport on a local anvil node.
 *
 * Run: anvil & bun run contracts/test-integration/passport-e2e.ts
 */
import { createPublicClient, createWalletClient, http, keccak256, toHex, type Hex } from 'viem'
import { privateKeyToAccount } from 'viem/accounts'
import { foundry } from 'viem/chains'
import artifact from '../out/FarmProofPassport.sol/FarmProofPassport.json'
import { DOMAIN_NAME, DOMAIN_VERSION, passportAbi, scoreTypes } from '../../src/lib/passport'
import { computeReport, type ChainData } from '../../src/lib/scoring/scoring'

const OWNER_KEY = '0xac0974bec39a17e36ba4a6b4d238ff944bacb478cbed5efcae784d7bf4f2ff80' as Hex
const SCORER_KEY = '0x59c6995e998f97a5a0044966f0945389dc9e86dae88c7a8412f4603b6b78690d' as Hex
const USER_KEY = '0x5de4111afa1a4b94908f83103eb1f1706367c2e68ca870fc3fb9a804cdab365a' as Hex

const owner = privateKeyToAccount(OWNER_KEY)
const scorer = privateKeyToAccount(SCORER_KEY)
const user = privateKeyToAccount(USER_KEY)

const publicClient = createPublicClient({ chain: foundry, transport: http('http://127.0.0.1:8545') })
const ownerWallet = createWalletClient({ account: owner, chain: foundry, transport: http('http://127.0.0.1:8545') })
const userWallet = createWalletClient({ account: user, chain: foundry, transport: http('http://127.0.0.1:8545') })

function assert(cond: unknown, msg: string): asserts cond {
  if (!cond) throw new Error(`FAIL: ${msg}`)
  console.log(`ok   ${msg}`)
}

// Scoring sanity: a long, varied history beats a one-day repetitive burst.
const DAY = 86_400
const t0 = 1_700_000_000
const mk = (n: number, spacing: number, to: (i: number) => string, kind: 'call' | 'swap' | 'bridge', chainId = 1): ChainData['outgoing'] =>
  Array.from({ length: n }, (_, i) => ({ ts: t0 + i * spacing, to: to(i), selector: '0xabcdef01', feeWei: 2n * 10n ** 15n, kind }))

const real = computeReport(
  '0x0000000000000000000000000000000000000001',
  [
    { chainId: 1, name: 'Ethereum', nativeUsd: 3000, available: true, truncated: false, incomingCount: 3, outgoing: mk(40, 5 * DAY, (i) => `0x${(i % 15).toString(16).padStart(40, '0')}`, 'call') },
    { chainId: 8453, name: 'Base', nativeUsd: 3000, available: true, truncated: false, incomingCount: 1, outgoing: mk(20, 9 * DAY, (i) => `0x${(i % 7).toString(16).padStart(40, 'a')}`, 'swap') },
    { chainId: 5042, name: 'Arc', nativeUsd: 1, available: true, truncated: false, incomingCount: 0, outgoing: mk(5, 20 * DAY, () => `0x${'b'.repeat(40)}`, 'bridge') },
  ],
  t0 + 400 * DAY,
)
const farm = computeReport(
  '0x0000000000000000000000000000000000000002',
  [{ chainId: 1, name: 'Ethereum', nativeUsd: 3000, available: true, truncated: false, incomingCount: 0, outgoing: mk(60, 600, () => `0x${'c'.repeat(40)}`, 'call') }],
  t0 + 5 * DAY,
)
console.log('real', real.score, real.tier, 'farm', farm.score, farm.tier, farm.flags)
assert(real.tier === 1 && real.score > farm.score, 'long varied history scores Real and above a burst')
assert(farm.tier === 3, 'repetitive one-day burst is SuspectedSybil')

// Onchain round trip.
const deployHash = await ownerWallet.deployContract({
  abi: artifact.abi,
  bytecode: artifact.bytecode.object as Hex,
  args: [owner.address, scorer.address],
})
const deployed = await publicClient.waitForTransactionReceipt({ hash: deployHash })
const contract = deployed.contractAddress!
assert(contract, 'contract deployed')

const chainId = await publicClient.getChainId()
const block = await publicClient.getBlock()
const now = Number(block.timestamp)

const evidenceHash = keccak256(toHex('{"demo":true}'))
const message = {
  wallet: user.address,
  score: real.score,
  tier: real.tier,
  version: 1,
  gasSpentUsd6: BigInt(real.gasSpentUsd6),
  evidenceHash,
  issuedAt: now,
  nonce: 0n,
  deadline: BigInt(now + 900),
} as const

const signature = await scorer.signTypedData({
  domain: { name: DOMAIN_NAME, version: DOMAIN_VERSION, chainId, verifyingContract: contract },
  types: scoreTypes,
  primaryType: 'Score',
  message,
})

const hash = await userWallet.writeContract({ address: contract, abi: passportAbi, functionName: 'submitScore', args: [message, signature] })
await publicClient.waitForTransactionReceipt({ hash })
const stored = await publicClient.readContract({ address: contract, abi: passportAbi, functionName: 'getPassport', args: [user.address] })
assert(stored.score === real.score && stored.tier === real.tier, 'TypeScript signature accepted and Passport stored')
assert((await publicClient.readContract({ address: contract, abi: passportAbi, functionName: 'nonces', args: [user.address] })) === 1n, 'nonce advanced')
assert(
  await publicClient.readContract({ address: contract, abi: passportAbi, functionName: 'isEligible', args: [user.address, 500, 0] }),
  'isEligible true for a Real wallet',
)

let replayRejected = false
try {
  await publicClient.simulateContract({ account: user, address: contract, abi: passportAbi, functionName: 'submitScore', args: [message, signature] })
} catch {
  replayRejected = true
}
assert(replayRejected, 'replayed signature rejected')
console.log('all checks passed')
