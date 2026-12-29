import { Suspense, lazy, useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { ConnectKitButton } from 'connectkit'
import { Sprout } from 'lucide-react'
import { fetchConfig } from '@/lib/api'
import type { AppConfig } from '@/lib/types'
import { getChain } from '@/onchain-facts'

const PassportView = lazy(() => import('@/components/PassportView').then((m) => ({ default: m.PassportView })))
const WalletChecker = lazy(() => import('@/components/WalletChecker').then((m) => ({ default: m.WalletChecker })))
const ProjectDashboard = lazy(() => import('@/components/ProjectDashboard').then((m) => ({ default: m.ProjectDashboard })))

type Tab = 'passport' | 'check' | 'project'

const TABS: readonly (readonly [Tab, string])[] = [
  ['passport', 'Hồ sơ của tôi'],
  ['check', 'Kiểm tra ví'],
  ['project', 'Dành cho dự án'],
]

/**
 * Used when the scoring API is unreachable (for example a static host). Scoring then runs
 * in the browser and Passports are read from the public values baked into the build.
 */
function buildFallbackConfig(): AppConfig {
  const chainId = Number(import.meta.env.VITE_CHAIN_ID ?? 5042)
  const address = String(import.meta.env.VITE_PASSPORT_ADDRESS ?? '')
  return {
    chainId,
    chainName: getChain(chainId)?.name ?? `Chain ${chainId}`,
    passportAddress: /^0x[0-9a-fA-F]{40}$/.test(address) ? address : null,
    scorerAddress: null,
    scorerConfigured: false,
    scoringAvailable: false,
  }
}

async function loadConfig(): Promise<AppConfig> {
  try {
    return await fetchConfig()
  } catch {
    return buildFallbackConfig()
  }
}

const initialTab = (): Tab => (new URLSearchParams(window.location.search).has('w') ? 'check' : 'passport')

export default function App() {
  const [tab, setTab] = useState<Tab>(initialTab)
  const config = useQuery({ queryKey: ['config'], queryFn: loadConfig })

  return (
    <div className="min-h-dvh px-4 pb-24 pt-6 sm:px-8">
      <header className="mx-auto mb-8 flex max-w-5xl flex-wrap items-center justify-between gap-4">
        <div className="flex items-center gap-2">
          <Sprout className="text-[var(--accent)]" size={24} />
          <span className="display text-xl font-semibold">FarmProof</span>
        </div>
        <nav className="flex gap-1 rounded-2xl border border-[var(--border)] bg-white/5 p-1" aria-label="Chế độ xem">
          {TABS.map(([id, label]) => (
            <button
              key={id}
              type="button"
              onClick={() => setTab(id)}
              aria-current={tab === id ? 'page' : undefined}
              className="min-h-[44px] rounded-xl px-4 text-sm font-medium transition-colors"
              style={tab === id ? { background: 'var(--accent)', color: '#0d1b2f' } : { color: 'var(--muted)' }}
            >
              {label}
            </button>
          ))}
        </nav>
        <ConnectKitButton label="Kết nối ví" />
      </header>

      {config.data && !config.data.scoringAvailable && (
        <p className="mx-auto mb-6 max-w-5xl text-center text-xs text-[var(--subtle)]">
          Chế độ tĩnh: điểm được tính ngay trong trình duyệt từ explorer công khai. Ghi Passport cần máy chủ ký điểm.
        </p>
      )}

      {config.isLoading && <div className="card mx-auto h-48 max-w-xl animate-pulse" />}
      {config.data && (
        <Suspense fallback={<div className="card mx-auto h-48 max-w-xl animate-pulse" />}>
          {tab === 'passport' && <PassportView config={config.data} />}
          {tab === 'check' && <WalletChecker config={config.data} />}
          {tab === 'project' && <ProjectDashboard config={config.data} />}
        </Suspense>
      )}
    </div>
  )
}
