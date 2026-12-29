import { parseAbi } from 'viem'

export const passportAbi = parseAbi([
  'struct Passport { uint16 score; uint8 tier; uint16 version; uint40 issuedAt; uint40 updatedAt; uint64 gasSpentUsd6; bytes32 evidenceHash; }',
  'struct Score { address wallet; uint16 score; uint8 tier; uint16 version; uint64 gasSpentUsd6; bytes32 evidenceHash; uint40 issuedAt; uint64 nonce; uint64 deadline; }',
  'function submitScore(Score s, bytes sig)',
  'function getPassport(address wallet) view returns (Passport)',
  'function getPassports(address[] wallets) view returns (Passport[])',
  'function hasPassport(address wallet) view returns (bool)',
  'function isEligible(address wallet, uint16 minScore, uint40 maxAge) view returns (bool)',
  'function nonces(address wallet) view returns (uint64)',
  'function signer() view returns (address)',
  'function paused() view returns (bool)',
  'event PassportUpdated(address indexed wallet, uint16 score, uint8 tier, uint64 nonce, bytes32 evidenceHash)',
])

/** EIP-712 type list. Field order must match SCORE_TYPEHASH in the contract. */
export const scoreTypes = {
  Score: [
    { name: 'wallet', type: 'address' },
    { name: 'score', type: 'uint16' },
    { name: 'tier', type: 'uint8' },
    { name: 'version', type: 'uint16' },
    { name: 'gasSpentUsd6', type: 'uint64' },
    { name: 'evidenceHash', type: 'bytes32' },
    { name: 'issuedAt', type: 'uint40' },
    { name: 'nonce', type: 'uint64' },
    { name: 'deadline', type: 'uint64' },
  ],
} as const

export const DOMAIN_NAME = 'FarmProofPassport'
export const DOMAIN_VERSION = '1'
