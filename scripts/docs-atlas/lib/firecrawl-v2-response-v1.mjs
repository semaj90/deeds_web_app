import { createHash } from 'node:crypto';

// Validate acquisition evidence before any caller writes a page.
export function validateFirecrawlV2ResponseV1({ responseOk, httpStatus, payload, requestedUrl, cached }) {
  if (httpStatus === 429) throw Error('FIRECRAWL_RATE_LIMITED');
  if (!responseOk || payload?.success !== true || !payload.data) throw Error('FIRECRAWL_API_FAILED');
  const data = payload.data;
  const status = data.metadata?.statusCode;
  const resolvedUrl = data.metadata?.sourceURL ?? data.metadata?.url;
  if (!resolvedUrl || new URL(resolvedUrl).origin !== new URL(requestedUrl).origin)
    throw Error('FIRECRAWL_REDIRECT_OUTSIDE_ORIGIN');
  if (httpStatus === 429 || status === 429) throw Error('FIRECRAWL_RATE_LIMITED');
  let markdown = data.markdown;
  if (status === 304) {
    const checksum = typeof cached?.markdown === 'string'
      ? 'sha256:' + createHash('sha256').update(cached.markdown).digest('hex') : null;
    if (!checksum || checksum !== cached.sha256 || cached.url !== resolvedUrl)
      throw Error('FIRECRAWL_304_VERIFIED_BODY_REQUIRED');
    markdown = cached.markdown;
  } else if (!Number.isInteger(status) || status < 200 || status >= 300) {
    throw Error('FIRECRAWL_UPSTREAM_STATUS');
  }
  if (typeof markdown !== 'string' || !markdown.trim()) throw Error('FIRECRAWL_EMPTY_MARKDOWN');
  return { markdown, resolvedUrl, title: data.metadata?.title ?? new URL(resolvedUrl).hostname, raw: payload };
}
