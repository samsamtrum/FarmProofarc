import type { AppConfig, AttestResponse, ContributionReport } from './types'

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(path, init)
  const body = (await res.json().catch(() => null)) as (T & { error?: string }) | null
  if (!res.ok || !body) {
    throw new Error(body?.error ?? `Yêu cầu thất bại (HTTP ${res.status})`)
  }
  return body
}

const post = <T>(path: string, wallet: string) =>
  request<T>(path, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ wallet }),
  })

export const fetchConfig = () => request<AppConfig>('/api/config')
export const analyzeWallet = (wallet: string) => post<ContributionReport>('/api/analyze', wallet)
export const attestWallet = (wallet: string) => post<AttestResponse>('/api/attest', wallet)
