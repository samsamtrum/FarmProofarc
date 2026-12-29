import { analyzeWallet } from './api'
import { buildReport } from './scoring/explorers'
import type { ContributionReport } from './types'

/**
 * Scores a wallet. Uses the scoring API when it is reachable, otherwise reads the
 * explorers straight from the browser so a static host still works.
 */
export function scoreWallet(wallet: string, scoringAvailable: boolean): Promise<ContributionReport> {
  return scoringAvailable ? analyzeWallet(wallet) : buildReport(wallet)
}
