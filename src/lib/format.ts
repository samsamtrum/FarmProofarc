import { formatUnitsFixed } from '@/onchain-money'
import { TIER_LABEL, type TierId } from './types'

export const shortAddress = (a: string) => `${a.slice(0, 6)}...${a.slice(-4)}`

/** The contract stores gas spent as USD with six decimals. */
export const formatUsd6 = (raw: bigint | string) => `$${formatUnitsFixed(BigInt(raw), 6, 2)}`

export const formatUsd = (v: number) =>
  new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD' }).format(v)

export const formatDate = (unixSeconds: number | bigint) =>
  new Date(Number(unixSeconds) * 1000).toLocaleDateString('vi-VN', {
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  })

export const tierLabel = (t: number) => TIER_LABEL[(t >= 0 && t <= 3 ? t : 0) as TierId]

export function tierColor(t: number): string {
  if (t === 1) return 'var(--success)'
  if (t === 2) return 'var(--warn)'
  if (t === 3) return 'var(--danger)'
  return 'var(--subtle)'
}

export function parseOnchainError(error: unknown): string {
  const message = error instanceof Error ? error.message.toLowerCase() : ''
  if (message.includes('user rejected') || message.includes('user denied')) return 'Bạn đã huỷ giao dịch.'
  if (message.includes('insufficient funds')) return 'Số dư không đủ để trả phí gas.'
  if (message.includes('signatureexpired')) return 'Chữ ký đã hết hạn. Hãy thử lại.'
  if (message.includes('invalidnonce') || message.includes('issuedatnotnewer')) return 'Điểm này không còn mới nhất. Hãy thử lại.'
  if (message.includes('enforcedpause')) return 'Contract đang tạm dừng.'
  if (message.includes('reverted')) return 'Giao dịch bị từ chối bởi contract.'
  if (message.includes('network') || message.includes('timeout')) return 'Lỗi mạng. Kiểm tra kết nối và thử lại.'
  return error instanceof Error && error.message.length < 160 ? error.message : 'Có lỗi xảy ra. Thử lại.'
}
