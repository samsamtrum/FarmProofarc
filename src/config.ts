/**
 * wagmi configuration
 * Built with Arc Studio — https://studio.arc.io
 */

import { http, createConfig } from 'wagmi'
import { defineChain } from 'viem'
import { arcTestnet } from 'viem/chains'
import { injected } from 'wagmi/connectors'
import { requireChain } from '@/onchain-facts'
import { registerChain } from './tracing'

const arcFacts = requireChain(5042)

/** Arc mainnet, built from the registry facts so the RPC and explorer are never typed by hand. */
export const arcMainnet = defineChain({
  id: arcFacts.chainId,
  name: arcFacts.name,
  nativeCurrency: {
    name: arcFacts.nativeCurrency.symbol,
    symbol: arcFacts.nativeCurrency.symbol,
    decimals: arcFacts.nativeCurrency.decimals,
  },
  rpcUrls: { default: { http: [...arcFacts.rpcUrls] } },
  blockExplorers: { default: { name: 'Arc Explorer', url: arcFacts.explorerBase } },
})

// Pre-register chain RPC URLs so trace events show correct chain names immediately
registerChain(arcMainnet.id, arcMainnet.rpcUrls.default.http[0])
registerChain(arcTestnet.id, arcTestnet.rpcUrls.default.http[0])

export const config = createConfig({
  chains: [arcMainnet, arcTestnet],
  connectors: [injected()],
  transports: {
    [arcMainnet.id]: http(),
    [arcTestnet.id]: http(),
  },
})
