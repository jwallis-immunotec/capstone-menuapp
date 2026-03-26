const FIRECRAWL_API = "https://api.firecrawl.dev/v2/search";
const REQUEST_MS = 55_000;

export type FirecrawlWebItem = {
  url: string;
  title: string;
  description?: string;
  markdown?: string | null;
  /** Present when scrape includes metadata (e.g. Open Graph). */
  metadata?: Record<string, unknown> | null;
  /**
   * Present when `formats` includes `images`. May be an array of URL strings,
   * objects with `src` / `url`, or a map-like object from some API versions.
   */
  images?: unknown;
};

const SKIP_THUMB_URL_RE =
  /favicon|sprite|pixel\.gif|1x1|spacer|gravatar|doubleclick|facebook\.com\/tr/i;

function isLikelyRecipeImageUrl(raw: string): boolean {
  const u = raw.trim();
  if (!/^https?:\/\//i.test(u)) return false;
  if (u.startsWith("data:")) return false;
  if (SKIP_THUMB_URL_RE.test(u)) return false;
  return true;
}

function firstOgImageUrl(og: unknown): string | null {
  if (typeof og === "string" && isLikelyRecipeImageUrl(og)) return og.trim();
  if (Array.isArray(og)) {
    for (const x of og) {
      if (typeof x === "string" && isLikelyRecipeImageUrl(x)) return x.trim();
    }
  }
  return null;
}

function thumbUrlScore(u: string): number {
  const s = u.toLowerCase();
  let n = 0;
  if (/\.(jpe?g|png|webp|avif)(\?|#|$)/i.test(s)) n += 4;
  if (/recipe|dish|food|meal|photo|hero|featured|uploads?\/|wp-content/i.test(s)) {
    n += 3;
  }
  if (/\blogo\b|\/icon|avatar|badge|button/i.test(s)) n -= 8;
  return n;
}

function bestOfUrls(urls: string[]): string | null {
  const ok = urls.filter((u) => isLikelyRecipeImageUrl(u));
  if (!ok.length) return null;
  ok.sort((a, b) => thumbUrlScore(b) - thumbUrlScore(a));
  return ok[0]!.trim();
}

function collectUrlsFromImagesField(images: unknown): string[] {
  const out: string[] = [];
  if (images == null) return out;

  if (Array.isArray(images)) {
    for (const el of images) {
      if (typeof el === "string" && isLikelyRecipeImageUrl(el)) {
        out.push(el.trim());
        continue;
      }
      if (el && typeof el === "object") {
        const o = el as Record<string, unknown>;
        for (const k of ["src", "url", "imageUrl", "image"]) {
          const v = o[k];
          if (typeof v === "string" && isLikelyRecipeImageUrl(v)) {
            out.push(v.trim());
            break;
          }
        }
      }
    }
    return out;
  }

  if (typeof images === "object") {
    const o = images as Record<string, unknown>;
    for (const key of ["ogImage", "og:image", "hero", "featured"]) {
      const u = firstOgImageUrl(o[key]);
      if (u) out.push(u);
    }
    const urls = o.urls;
    if (Array.isArray(urls)) {
      for (const x of urls) {
        if (typeof x === "string" && isLikelyRecipeImageUrl(x)) {
          out.push(x.trim());
        }
      }
    }
  }

  return out;
}

function thumbFromMarkdown(md: string): string | null {
  const re = /!\[[^\]]*\]\((https?:[^)\s]+)\)/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(md)) !== null) {
    const u = m[1]!.trim();
    if (isLikelyRecipeImageUrl(u)) return u;
  }
  return null;
}

/**
 * Best-effort hero/thumbnail URL from a Firecrawl search+scrape row.
 */
export function pickRecipeThumbFromWebItem(item: FirecrawlWebItem): string | null {
  const meta = item.metadata;
  if (meta && typeof meta === "object") {
    for (const key of ["ogImage", "og:image", "twitter:image", "twitterImage"]) {
      const u = firstOgImageUrl(meta[key]);
      if (u) return u;
    }
  }

  const fromImages = collectUrlsFromImagesField(item.images);
  const bestImage = bestOfUrls(fromImages);
  if (bestImage) return bestImage;

  const fromMd = thumbFromMarkdown(item.markdown ?? "");
  if (fromMd) return fromMd;

  return null;
}

type FirecrawlSearchResponse = {
  success?: boolean;
  data?: {
    web?: FirecrawlWebItem[];
  };
};

function normalizeEnvApiKey(raw: string | undefined): string | undefined {
  if (raw == null) return undefined;
  let k = raw.trim();
  while (k.endsWith(";")) {
    k = k.slice(0, -1).trim();
  }
  if (
    (k.startsWith('"') && k.endsWith('"')) ||
    (k.startsWith("'") && k.endsWith("'"))
  ) {
    k = k.slice(1, -1).trim();
  }
  return k || undefined;
}

function scoreRecipePage(url: string, title: string): number {
  let s = 0;
  const u = url.toLowerCase();
  const t = title.toLowerCase();
  if (
    /allrecipes|foodnetwork|seriouseats|bbcgoodfood|bonappetit|epicurious|simplyrecipes|kingarthurbaking|delish|tasty\.co|nytimes\.com\/cooking|food\.com|recipetin|budgetbytes/i.test(
      u
    )
  ) {
    s += 12;
  }
  if (/recipe|how to make|cook/i.test(t)) s += 4;
  if (/wikipedia|dictionary|amazon\.com\/(?!.*recipe)/i.test(u)) s -= 8;
  if (/pinterest\.|facebook\.|instagram\.|reddit\.com\/r\/[^/]+\/comments/i.test(u)) {
    s -= 6;
  }
  return s;
}

/**
 * Search the web for recipe pages and return scraped markdown per result.
 * Requires `FIRECRAWL_API_KEY` (Bearer token for api.firecrawl.dev).
 */
export async function searchRecipeWebResults(
  mealNameQuery: string,
  options?: { cuisine?: string }
): Promise<FirecrawlWebItem[]> {
  const apiKey = normalizeEnvApiKey(process.env.FIRECRAWL_API_KEY);
  if (!apiKey) return [];

  const q = mealNameQuery.trim();
  if (q.length < 2) return [];

  const cuisine = options?.cuisine?.trim();
  const query =
    cuisine && !/^surprise me$/i.test(cuisine)
      ? `${q} recipe ${cuisine}`
      : `${q} recipe`;

  let res: Response;
  try {
    res = await fetch(FIRECRAWL_API, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${apiKey}`,
        "Content-Type": "application/json",
        Accept: "application/json",
      },
      body: JSON.stringify({
        query,
        limit: 5,
        scrapeOptions: {
          formats: [{ type: "markdown" }, { type: "images" }],
          onlyMainContent: true,
        },
      }),
      signal: AbortSignal.timeout(REQUEST_MS),
    });
  } catch {
    return [];
  }

  if (!res.ok) return [];

  let json: FirecrawlSearchResponse;
  try {
    json = (await res.json()) as FirecrawlSearchResponse;
  } catch {
    return [];
  }

  if (!json.success || !json.data?.web?.length) return [];

  return json.data.web.filter((w) => typeof w.url === "string" && w.url.length > 0);
}

export function rankRecipeSearchResults(items: FirecrawlWebItem[]): FirecrawlWebItem[] {
  return [...items].sort(
    (a, b) =>
      scoreRecipePage(b.url, b.title || "") - scoreRecipePage(a.url, a.title || "")
  );
}
