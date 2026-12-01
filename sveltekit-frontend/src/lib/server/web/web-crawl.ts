import { tryEmbedCanonical } from '$lib/server/embedding/canonical-embed.js';
import { langextractFetch } from '$lib/server/langextract-client.js';
import { validateExternalUrl } from '$lib/server/security/url-validator.js';
import { fetchPublicUrl } from '$lib/server/security/public-fetch.js';

export interface CrawlResult {
  url: string;
  title: string;
  text: string;
  html?: string;
  extractedAt: string;
  contentLength: number;
  source: 'beautifulsoup' | 'fallback';
}

export async function crawlViaBeautifulSoup(url: string): Promise<CrawlResult> {
  const res = await langextractFetch('/extract/web', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ url }),
    signal: AbortSignal.timeout(15_000),
  });

  if (!res?.ok) {
    throw new Error(`beautifulsoup ${res?.status ?? 'unavailable'}`);
  }

  const data = await res.json();
  return {
    url,
    title: data.title ?? '',
    text: data.text ?? '',
    extractedAt: new Date().toISOString(),
    contentLength: (data.text ?? '').length,
    source: 'beautifulsoup',
  };
}

export async function crawlFallback(url: string): Promise<CrawlResult> {
  const res = await fetchPublicUrl(url, {
    headers: { 'User-Agent': 'DeedsAI/1.0 (legal research)' },
    signal: AbortSignal.timeout(10_000),
  });

  if (!res.ok) {
    throw new Error(`HTTP ${res.status}`);
  }

  const html = await res.text();
  const titleMatch = html.match(/<title[^>]*>(.*?)<\/title>/is);
  const title = titleMatch ? titleMatch[1].trim() : '';
  const text = html
    .replace(/<script[^>]*>[\s\S]*?<\/script>/gi, '')
    .replace(/<style[^>]*>[\s\S]*?<\/style>/gi, '')
    .replace(/<[^>]+>/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 50_000);

  return {
    url,
    title,
    text,
    extractedAt: new Date().toISOString(),
    contentLength: text.length,
    source: 'fallback',
  };
}

export async function extractWebDocument(url: string): Promise<CrawlResult> {
  const urlCheck = validateExternalUrl(url);
  if (!urlCheck.valid) {
    throw new Error(urlCheck.error ?? 'invalid_url');
  }

  // /extract is not a URL fetcher: it reads body.text, and the app's native handler answers a url-only
  // request with success and empty text, which hid the working parser below.
  try {
    const parsed = await crawlViaBeautifulSoup(url);
    if (parsed.text.trim()) return parsed;
  } catch {
    // fall through to the plain fetch
  }
  return crawlFallback(url);
}

export async function maybeGenerateWebEmbedding(text: string): Promise<number[] | null> {
  if (!text.length) return null;

  try {
    const embedded = await tryEmbedCanonical(text.slice(0, 4000), {
      model: 'embeddinggemma:latest',
      timeoutMs: 10_000,
    });
    return embedded?.embedding ?? null;
  } catch {
    return null;
  }
}
