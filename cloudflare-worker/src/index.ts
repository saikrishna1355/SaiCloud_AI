import { verifyTransfer, type TransferClaims } from '../../lib/security/transfer';
import { validSignature } from '../../lib/uploads/validation';
export interface Env {
  APP_URL: string;
  ALLOWED_ORIGIN: string;
  TRANSFER_TOKEN_SECRET: string;
  GATEWAY_INTERNAL_SECRET: string;
  RATE_LIMITER: { limit(options: { key: string }): Promise<{ success: boolean }> };
}
declare const FixedLengthStream: {
  new (length: number): {
    readable: ReadableStream<Uint8Array>;
    writable: WritableStream<Uint8Array>;
  };
};
const gateway = {
  async fetch(req: Request, env: Env): Promise<Response> {
    const origin = req.headers.get('origin'),
      headers = new Headers({
        'Access-Control-Allow-Origin': env.ALLOWED_ORIGIN,
        Vary: 'Origin',
        'Access-Control-Expose-Headers':
          'Range, Content-Range, Content-Length, Content-Disposition, X-SaiCloud-Error, Retry-After',
        'Cache-Control': 'private, no-store',
        'X-Content-Type-Options': 'nosniff',
        'Referrer-Policy': 'no-referrer',
      });
    const response = (message: string, status: number, code?: string) => {
      const resultHeaders = new Headers(headers);
      if (code) resultHeaders.set('X-SaiCloud-Error', code);
      return new Response(message, { status, headers: resultHeaders });
    };
    if (origin && origin !== env.ALLOWED_ORIGIN)
      return new Response('Origin denied', { status: 403 });
    if (req.method === 'OPTIONS') {
      headers.set('Access-Control-Allow-Methods', 'GET, PUT, POST, OPTIONS');
      headers.set(
        'Access-Control-Allow-Headers',
        'Authorization, Content-Type, Content-Range, Range',
      );
      headers.set('Access-Control-Max-Age', '600');
      return new Response(null, { status: 204, headers });
    }
    let stage = 'TRANSFER_REQUEST';
    try {
      const url = new URL(req.url);
      if (!['/upload', '/status', '/media'].includes(url.pathname))
        return response('Not found', 404);
      const token =
        req.headers.get('authorization')?.replace(/^Bearer /, '') ||
        url.searchParams.get('token') ||
        '';
      if (!env.TRANSFER_TOKEN_SECRET || env.TRANSFER_TOKEN_SECRET.length < 32)
        return response(
          'Configure TRANSFER_TOKEN_SECRET on the Cloudflare Worker.',
          503,
          'TRANSFER_SECRET_MISSING',
        );
      let claims: TransferClaims;
      try {
        claims = await verifyTransfer(token, env.TRANSFER_TOKEN_SECRET);
      } catch (error) {
        if (
          error &&
          typeof error === 'object' &&
          'code' in error &&
          error.code === 'ERR_JWT_EXPIRED'
        )
          return response(
            'Transfer token expired. Retry the upload to request a new token.',
            403,
            'TRANSFER_TOKEN_EXPIRED',
          );
        return response(
          'Transfer token validation failed. TRANSFER_TOKEN_SECRET must match exactly in Vercel and Cloudflare.',
          403,
          'TRANSFER_TOKEN_INVALID',
        );
      }
      stage = 'TRANSFER_RATE_LIMIT';
      if (!env.RATE_LIMITER) return response('Rate limiter unavailable', 503);
      if (!(await env.RATE_LIMITER.limit({ key: claims.sub })).success) {
        console.warn('Transfer rate limit exceeded', { stage, path: url.pathname });
        headers.set('Retry-After', '60');
        return response('Rate limit exceeded', 429);
      }
      const expected =
        url.pathname === '/upload' ? 'upload' : url.pathname === '/status' ? 'status' : null;
      if (
        (expected && claims.operation !== expected) ||
        (!expected && !['original', 'thumbnail'].includes(claims.operation))
      )
        return response('Operation denied', 403);
      if (
        (expected && req.method !== (expected === 'upload' ? 'PUT' : 'POST')) ||
        (!expected && req.method !== 'GET')
      )
        return response('Method denied', 405);
      stage = 'GATEWAY_AUTH_FETCH';
      const auth = await fetch(`${env.APP_URL}/api/gateway`, {
        method: 'POST',
        headers: {
          authorization: `Bearer ${env.GATEWAY_INTERNAL_SECRET}`,
          'content-type': 'application/json',
        },
        body: JSON.stringify({ token }),
        redirect: 'manual',
      });
      if (auth.status >= 300 && auth.status < 400) {
        await auth.body?.cancel();
        return response(
          'The Vercel authorization endpoint redirected. Configure APP_URL with its final HTTPS origin.',
          502,
          'GATEWAY_AUTH_REDIRECT',
        );
      }
      if (!auth.ok) {
        if (auth.status === 429)
          headers.set('Retry-After', auth.headers.get('Retry-After') || '60');
        await auth.body?.cancel();
        return response('Transfer authorization denied', auth.status, 'GATEWAY_AUTH_REJECTED');
      }
      stage = 'GATEWAY_AUTH_RESPONSE';
      const target = (await auth.json()) as {
        upstream: string;
        size?: number;
        mime: string;
        accessToken?: string;
        name?: string;
      };
      const upstream = new URL(target.upstream);
      if (
        upstream.protocol !== 'https:' ||
        upstream.hostname !== 'www.googleapis.com' ||
        (expected
          ? upstream.pathname !== '/upload/drive/v3/files' ||
            !upstream.searchParams.has('upload_id')
          : !/^\/drive\/v3\/files\/[\w-]+$/.test(upstream.pathname))
      )
        return response('Invalid upstream', 502);
      const forward = new Headers();
      if (target.accessToken) forward.set('Authorization', `Bearer ${target.accessToken}`);
      let stream: ReadableStream<Uint8Array> | null = null;
      if (expected === 'upload') {
        const match = /^bytes (\d+)-(\d+)\/(\d+)$/.exec(req.headers.get('content-range') || '');
        if (!match) return response('Content-Range required', 400);
        const [start, end, total] = match.slice(1).map(Number),
          length = end - start + 1;
        if (
          total !== target.size ||
          start < 0 ||
          end >= total ||
          length <= 0 ||
          length > 64 * 1024 ** 2 ||
          start % 262144 !== 0 ||
          (end + 1 !== total && length % 262144 !== 0)
        )
          return response('Invalid chunk bounds', 400);
        if (!req.body) return response('Empty chunk', 400);
        let count = 0;
        const reader = req.body.getReader();
        stream = new ReadableStream({
          async pull(controller) {
            const next = await reader.read();
            if (next.done) {
              if (count !== length) {
                controller.error(Error('Chunk length mismatch'));
                return;
              }
              controller.close();
              return;
            }
            count += next.value.byteLength;
            if (count > length) {
              await reader.cancel();
              controller.error(Error('Chunk too large'));
              return;
            }
            controller.enqueue(next.value);
          },
          cancel(reason) {
            return reader.cancel(reason);
          },
        });
        // Validate the first bytes without buffering a whole chunk, including fragmented prefixes.
        if (start === 0) {
          const r = stream.getReader();
          const parts: Uint8Array[] = [];
          let prefixSize = 0;
          while (prefixSize < Math.min(32, length)) {
            const part = await r.read();
            if (part.done) break;
            parts.push(part.value);
            prefixSize += part.value.length;
          }
          const prefix = new Uint8Array(Math.min(32, prefixSize));
          let offset = 0;
          for (const p of parts) {
            const segment = p.subarray(0, prefix.length - offset);
            prefix.set(segment, offset);
            offset += segment.length;
            if (offset === prefix.length) break;
          }
          if (!validSignature(prefix, target.mime)) {
            await r.cancel();
            return response('Invalid file signature', 400);
          }
          stream = new ReadableStream({
            start(controller) {
              for (const p of parts) controller.enqueue(p);
            },
            async pull(controller) {
              const n = await r.read();
              if (n.done) controller.close();
              else controller.enqueue(n.value);
            },
            cancel(reason) {
              return r.cancel(reason);
            },
          });
        }
        const fixed = new FixedLengthStream(length);
        void stream.pipeTo(fixed.writable).catch(() => {});
        stream = fixed.readable;
        forward.set('Content-Range', `bytes ${start}-${end}/${total}`);
        forward.set('Content-Type', target.mime);
        forward.set('Content-Length', String(length));
      } else if (expected === 'status') {
        forward.set('Content-Range', `bytes */${target.size}`);
        forward.set('Content-Length', '0');
      } else {
        const range = req.headers.get('range');
        if (range) {
          if (!/^bytes=(\d+-\d*|-\d+)$/.test(range)) return response('Invalid range', 416);
          forward.set('Range', range);
        }
      }
      stage = 'GOOGLE_TRANSFER_FETCH';
      const result = await fetch(upstream, {
        method: expected ? 'PUT' : 'GET',
        headers: forward,
        body: stream,
        redirect: 'manual',
      });
      stage = 'GOOGLE_TRANSFER_RESPONSE';
      if (expected) {
        if (result.status === 308) {
          headers.set('Range', result.headers.get('range') || '');
          await result.body?.cancel();
          // Browser fetch hides redirect responses in manual mode. Keep Drive's
          // confirmed offset, but expose an ordinary non-redirect acknowledgement.
          return new Response(null, { status: 202, headers });
        }
        if ([200, 201].includes(result.status)) {
          await result.body?.cancel();
          return new Response(null, { status: 200, headers });
        }
        await result.body?.cancel();
        return response(
          [404, 410].includes(result.status) ? 'Upload expired' : 'Provider transfer failed',
          [404, 410].includes(result.status) ? 410 : 502,
        );
      }
      if (![200, 206, 416].includes(result.status)) {
        await result.body?.cancel();
        return response('Media unavailable', 502);
      }
      for (const h of ['Content-Length', 'Content-Range', 'Accept-Ranges']) {
        const value = result.headers.get(h);
        if (value) headers.set(h, value);
      }
      headers.set('Content-Type', target.mime);
      const name = (target.name || 'download').replace(/[\r\n"\\]/g, '_');
      headers.set(
        'Content-Disposition',
        `${url.searchParams.get('download') === '1' ? 'attachment' : 'inline'}; filename*=UTF-8''${encodeURIComponent(name)}`,
      );
      return new Response(result.body, { status: result.status, headers });
    } catch (error) {
      const kind =
        error instanceof TypeError
          ? 'TYPE_ERROR'
          : error instanceof SyntaxError
            ? 'INVALID_JSON'
            : 'REQUEST_ERROR';
      return response(
        stage === 'GATEWAY_AUTH_FETCH'
          ? 'The Worker could not reach the Vercel authorization endpoint.'
          : stage === 'GATEWAY_AUTH_RESPONSE'
            ? 'The Vercel authorization endpoint returned an invalid response.'
            : 'The transfer gateway could not complete the upstream request. Try again.',
        502,
        `${stage}_FAILED_${kind}`,
      );
    }
  },
};
export default gateway;
