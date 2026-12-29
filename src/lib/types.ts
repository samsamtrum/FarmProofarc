/** Shared between the scoring server and the web app. */

export const SCORING_VERSION = 1

/** Matches the onchain Tier enum: 1 Real, 2 Mixed, 3 SuspectedSybil (0 is "no Passport"). */
export type TierId = 0 | 1 | 2 | 3

export const TIER_LABEL: Record<TierId, string> = {
  0: 'Chưa có hồ sơ',
  1: 'Người dùng thật',
  2: 'Hỗn hợp',
  3: 'Nghi Sybil',
}

export interface ChainActivity {
  chainId: number
  name: string
  available: boolean
  error?: string
  truncated: boolean
  outgoingTxCount: number
  incomingTxCount: number
  gasSpentUsd: number
  swapCount: number
  bridgeCount: number
  contractCalls: number
  uniqueContracts: number
  firstTxAt: number | null
  lastTxAt: number | null
}

export interface ScoreBreakdown {
  longevity: number
  consistency: number
  diversity: number
  usage: number
  chains: number
  penalties: number
}

export interface ContributionReport {
  scoringVersion: number
  wallet: string
  generatedAt: number
  chains: ChainActivity[]
  totals: {
    outgoingTxCount: number
    activeWeeks: number
    spanDays: number
    uniqueContracts: number
    swapCount: number
    bridgeCount: number
    gasSpentUsd: number
    chainsUsed: number
    topPatternShare: number
    burstShare: number
  }
  breakdown: ScoreBreakdown
  flags: string[]
  score: number
  tier: TierId
  /** USD with 6 decimals, as a decimal string (fits uint64). */
  gasSpentUsd6: string
}

export interface SignedScorePayload {
  wallet: string
  score: number
  tier: number
  version: number
  gasSpentUsd6: string
  evidenceHash: string
  issuedAt: string
  nonce: string
  deadline: string
}

export interface AttestResponse {
  payload: SignedScorePayload
  signature: string
  report: ContributionReport
  /** Exact string whose keccak256 is `payload.evidenceHash`. */
  evidenceJson: string
}

export interface AppConfig {
  chainId: number
  chainName: string
  passportAddress: string | null
  scorerAddress: string | null
  scorerConfigured: boolean
  /** False when the scoring API cannot be reached (static hosting). Reads still work. */
  scoringAvailable: boolean
}
