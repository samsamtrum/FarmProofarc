/**
 * Vercel serverless entry for the scoring API. Used when the project is deployed
 * through Vercel's own Git or CLI pipeline, which builds and hosts functions.
 */
import { handleApi } from '../server/api'

export default {
  async fetch(request: Request): Promise<Response> {
    const ip = request.headers.get('x-forwarded-for')?.split(',')[0]?.trim() ?? 'unknown'
    return (await handleApi(request, ip)) ?? new Response('Not found', { status: 404 })
  },
}
