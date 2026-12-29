/**
 * Standalone API server for production use: `bun run server/index.ts`.
 * In development the same handler is mounted inside the Vite dev server.
 */
import { createServer } from 'node:http'
import { handleApi } from './api'

const port = Number(process.env.PORT ?? 8787)

createServer((req, res) => {
  const chunks: Buffer[] = []
  req.on('data', (c: Buffer) => chunks.push(c))
  req.on('end', () => {
    const body = Buffer.concat(chunks)
    const request = new Request(`http://${req.headers.host ?? 'localhost'}${req.url ?? '/'}`, {
      method: req.method,
      headers: req.headers as Record<string, string>,
      body: req.method === 'GET' || req.method === 'HEAD' || body.length === 0 ? undefined : body,
    })
    const ip = (req.headers['x-forwarded-for'] as string | undefined)?.split(',')[0]?.trim() ?? req.socket.remoteAddress ?? 'unknown'
    void handleApi(request, ip).then(async (response) => {
      if (!response) {
        res.writeHead(404).end()
        return
      }
      res.writeHead(response.status, Object.fromEntries(response.headers))
      res.end(await response.text())
    })
  })
}).listen(port, () => {
  console.log(`FarmProof API listening on :${port}`)
})
