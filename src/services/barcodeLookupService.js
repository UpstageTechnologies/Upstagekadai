/**
 * Multi-source Barcode Product Lookup Service
 *
 * Queries all supported free/public barcode databases in parallel and merges
 * the best product name, brand, variant/size, and product images so retail,
 * grocery, cosmetics, pet, book, and Indian (890...) barcodes resolve reliably.
 */

const DEFAULT_TIMEOUT_MS = 4500;

const fetchWithTimeout = async (url, options = {}, timeoutMs = DEFAULT_TIMEOUT_MS) => {
  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const response = await fetch(url, {
      method: "GET",
      ...options,
      signal: controller.signal,
    });
    if (!response.ok) {
      throw new Error(`HTTP ${response.status}`);
    }
    return response;
  } finally {
    clearTimeout(timeoutId);
  }
};

const fetchJsonWithTimeout = async (url, timeoutMs = DEFAULT_TIMEOUT_MS) => {
  const res = await fetchWithTimeout(
    url,
    { headers: { Accept: "application/json" } },
    timeoutMs
  );
  return res.json();
};

const fetchTextWithTimeout = async (url, timeoutMs = DEFAULT_TIMEOUT_MS) => {
  const res = await fetchWithTimeout(
    url,
    {
      headers: {
        Accept: "text/html,application/xhtml+xml",
        "User-Agent":
          "Mozilla/5.0 (Linux; Android 13) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Mobile Safari/537.36",
      },
    },
    timeoutMs
  );
  return res.text();
};

const cleanText = (val) =>
  typeof val === "string" ? val.replace(/\s+/g, " ").trim() : "";

const pickFirstNonEmpty = (...values) => {
  for (const val of values) {
    const cleaned = cleanText(val);
    if (cleaned) return cleaned;
  }
  return "";
};

const sanitizeImageUrls = (urls) => {
  if (!Array.isArray(urls)) return [];
  const valid = [];
  for (const url of urls) {
    if (typeof url !== "string") continue;
    const trimmed = url.trim();
    if (trimmed.startsWith("http://") || trimmed.startsWith("https://")) {
      valid.push(trimmed.replace(/^http:\/\//i, "https://"));
    }
  }
  return Array.from(new Set(valid));
};

const decodeHtmlEntities = (str) =>
  String(str || "")
    .replace(/&amp;/gi, "&")
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'")
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">")
    .replace(/&nbsp;/gi, " ")
    .replace(/\s+/g, " ")
    .trim();

const formatReadableProductName = (raw) => {
  const text = cleanText(raw);
  if (!text) return "";
  const letters = text.replace(/[^a-zA-Z]/g, "");
  const isAllUpper = letters.length > 2 && text === text.toUpperCase();
  if (!isAllUpper) return text;

  return text
    .toLowerCase()
    .replace(/\b(\d+(?:\.\d+)?)\s*(kg|g|gm|gms|mg|ml|l|ltr|pcs|pc)\b/gi, (_, num, unit) => {
      const normalizedUnit = unit === "l" ? "L" : unit;
      return `${num}${normalizedUnit}`;
    })
    .replace(/\b([a-z])/g, (m) => m.toUpperCase())
    .replace(/(\d+)(Kg|Gm|Gms|Mg|Ml|Ltr|Pcs|Pc|G)\b/g, (_, num, unit) => `${num}${unit.toLowerCase()}`);
};

/**
 * Extracts unitType and size hints from a quantity/variant string like "78 g" or "1KG".
 */
export const parseUnitAndSizeHint = (rawText) => {
  const text = cleanText(rawText);
  if (!text) return { unitType: "", size: "" };

  const match = text.match(/\b(\d+(?:\.\d+)?)\s*(kg|kgs|g|gm|gms|gram|grams|mg|ml|l|ltr|litre|litres|pcs|pc|pack|pk)\b/i);
  if (!match) return { unitType: "", size: "" };

  const size = match[1];
  const rawUnit = match[2].toLowerCase();
  let unitType = "";

  if (rawUnit === "kg" || rawUnit === "kgs") unitType = "kg";
  else if (["g", "gm", "gms", "gram", "grams"].includes(rawUnit)) unitType = "g";
  else if (rawUnit === "mg") unitType = "mg";
  else if (rawUnit === "ml") unitType = "ml";
  else if (["l", "ltr", "litre", "litres"].includes(rawUnit)) unitType = "L";
  else if (["pcs", "pc"].includes(rawUnit)) unitType = "pcs";
  else if (["pack", "pk"].includes(rawUnit)) unitType = "pack";

  return { unitType, size };
};

/**
 * Adapter 1: Google Books API (ISBN-10 / ISBN-13)
 */
const lookupGoogleBooks = async (code) => {
  const isIsbn = code.startsWith("978") || code.startsWith("979") || /^\d{9}[\dX]$/i.test(code);
  if (!isIsbn) return null;

  const data = await fetchJsonWithTimeout(
    `https://www.googleapis.com/books/v1/volumes?q=isbn:${encodeURIComponent(code)}`
  );
  if (!Array.isArray(data?.items) || data.items.length === 0) return null;

  const info = data.items[0]?.volumeInfo || {};
  const authors = Array.isArray(info.authors) ? info.authors.join(", ") : "";
  const category = Array.isArray(info.categories) ? info.categories[0] : "";

  return {
    source: "Google Books",
    name: pickFirstNonEmpty(info.title),
    brand: pickFirstNonEmpty(info.publisher, authors),
    subName: pickFirstNonEmpty(info.subtitle, category),
    images: sanitizeImageUrls([info.imageLinks?.thumbnail, info.imageLinks?.smallThumbnail]),
  };
};

/**
 * Adapter 2-6: Open Food Facts Ecosystem (Food, India Food, Products, Beauty, Pet Food)
 */
const lookupOpenFactsApi = async (code, host, sourceLabel) => {
  const data = await fetchJsonWithTimeout(
    `https://${host}/api/v2/product/${encodeURIComponent(code)}.json`
  );
  if (data?.status !== 1 || !data?.product) return null;

  const p = data.product;
  const name = pickFirstNonEmpty(
    p.product_name,
    p.product_name_en,
    p.product_name_in,
    p.generic_name,
    p.abbreviated_product_name
  );
  const brand = pickFirstNonEmpty(p.brands, p.brand_owner);
  const subName = pickFirstNonEmpty(p.quantity, p.generic_name, p.categories);
  const images = sanitizeImageUrls([
    p.image_front_url,
    p.image_front_small_url,
    p.image_front_thumb_url,
    p.image_url,
    p.image_small_url,
    p.image_thumb_url,
    p.image_packaging_url,
    p.selected_images?.front?.display?.en,
    p.selected_images?.front?.display?.in,
    p.selected_images?.front?.display?.fr,
  ]);

  if (!name && !brand && images.length === 0) return null;
  return { source: sourceLabel, name, brand, subName, images };
};

/**
 * Adapter 7: UPCitemdb Trial API (General Retail UPC/EAN/GTIN)
 */
const lookupUpcItemDb = async (code) => {
  const data = await fetchJsonWithTimeout(
    `https://api.upcitemdb.com/prod/trial/lookup?upc=${encodeURIComponent(code)}`
  );
  if (!Array.isArray(data?.items) || data.items.length === 0) return null;

  const item = data.items[0] || {};
  const name = pickFirstNonEmpty(item.title);
  const brand = pickFirstNonEmpty(item.brand);
  const subName = pickFirstNonEmpty(item.size, item.weight, item.model, item.category);
  const images = sanitizeImageUrls(item.images);

  if (!name && !brand && images.length === 0) return null;
  return { source: "UPCitemdb", name, brand, subName, images };
};

/**
 * Adapter 8: Brocade.io Open GTIN/EAN Database
 */
const lookupBrocade = async (code) => {
  const data = await fetchJsonWithTimeout(
    `https://www.brocade.io/api/items/${encodeURIComponent(code)}`
  );
  if (!data || typeof data !== "object") return null;

  const name = pickFirstNonEmpty(data.name, data.product_name);
  const brand = pickFirstNonEmpty(data.brand_name, data.brand);
  const subName = pickFirstNonEmpty(data.size, data.weight, data.category_name);

  if (!name && !brand) return null;
  return { source: "Brocade", name, brand, subName, images: [] };
};

/**
 * Parses product name and measure from barcode-list.com search HTML.
 */
export const parseBarcodeListHtml = (html, barcode) => {
  if (!html || typeof html !== "string") return null;

  const INVALID_TITLES = [
    "database of barcodes",
    "barcode list",
    "search results",
    "product not found",
    "404",
  ];
  const isInvalidName = (candidate) => {
    const lower = candidate.toLowerCase();
    return (
      !candidate ||
      candidate === barcode ||
      lower.startsWith("barcode:") ||
      INVALID_TITLES.some((t) => lower.includes(t))
    );
  };

  let rawName = "";
  let rawMeasure = "";

  // 1. Prefer structured table row from <table class="randomBarcodes">
  const tableMatch = html.match(/<table[^>]*class=["'][^"']*randomBarcodes[^"']*["'][^>]*>([\s\S]*?)<\/table>/i);
  if (tableMatch) {
    const rowMatches = tableMatch[1].match(/<tr[^>]*>([\s\S]*?)<\/tr>/gi) || [];
    for (const rowHtml of rowMatches) {
      const cellMatches = [...rowHtml.matchAll(/<td[^>]*>([\s\S]*?)<\/td>/gi)].map((m) =>
        decodeHtmlEntities(m[1].replace(/<[^>]+>/g, " "))
      );
      if (cellMatches.length >= 4) {
        const candidateName = cellMatches[2] || "";
        const candidateMeasure = cellMatches[3] || "";
        if (!isInvalidName(candidateName)) {
          rawName = candidateName;
          rawMeasure = candidateMeasure;
          break;
        }
      }
    }
  }

  // 2. Fallback to <h1 class="pageTitle"> or <title>
  if (!rawName) {
    const h1Match = html.match(/<h1[^>]*class=["'][^"']*pageTitle[^"']*["'][^>]*>([\s\S]*?)<\/h1>/i);
    const titleMatch = html.match(/<title>([\s\S]*?)<\/title>/i);
    const rawHeading = decodeHtmlEntities((h1Match?.[1] || titleMatch?.[1] || "").replace(/<[^>]+>/g, " "));
    const stripped = rawHeading.replace(new RegExp(`\\s*-\\s*Barcode:\\s*${barcode}.*$`, "i"), "").trim();
    if (!isInvalidName(stripped)) {
      rawName = stripped;
    }
  }

  if (!rawName) return null;

  const name = formatReadableProductName(rawName);
  const measureClean = cleanText(rawMeasure);
  const isUsefulMeasure =
    measureClean && !["item", "pcs", "pc", "n/a", "-", "0"].includes(measureClean.toLowerCase());

  let subName = isUsefulMeasure ? measureClean.toLowerCase() : "";
  if (!subName) {
    const hint = parseUnitAndSizeHint(name);
    if (hint.size && hint.unitType) {
      subName = `${hint.size} ${hint.unitType}`;
    }
  }

  return {
    source: "Barcode List",
    name,
    brand: "",
    subName,
    images: [],
  };
};

/**
 * Adapter 9: Barcode-List Public Retail & GS1 India (890...) Lookup
 */
const lookupBarcodeList = async (code) => {
  const html = await fetchTextWithTimeout(
    `https://barcode-list.com/barcode/EN/Search.htm?barcode=${encodeURIComponent(code)}`
  );
  return parseBarcodeListHtml(html, code);
};

/**
 * Secondary image lookup when a product name is discovered without an image URL.
 */
const lookupFallbackImagesByName = async (productName, brandName = "") => {
  const cleanedName = cleanText(productName)
    .replace(/\b\d+(?:\.\d+)?\s*(kg|kgs|g|gm|gms|mg|ml|l|ltr|pcs|pc|pack)\b/gi, "")
    .replace(/[^\w\s]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  const query = cleanText(`${brandName} ${cleanedName}`).trim();
  if (query.length < 3) return [];

  const queryWords = query
    .toLowerCase()
    .split(/\s+/)
    .filter((w) => w.length >= 3);

  const hasWordOverlap = (candidateTitle) => {
    if (!candidateTitle || queryWords.length === 0) return false;
    const lower = candidateTitle.toLowerCase();
    return queryWords.some((w) => lower.includes(w));
  };

  const imageSearchTasks = [
    fetchJsonWithTimeout(
      `https://world.openfoodfacts.org/cgi/search.pl?search_terms=${encodeURIComponent(query)}&search_simple=1&action=process&json=1&page_size=5`,
      3500
    ).then((data) => {
      const urls = [];
      if (Array.isArray(data?.products)) {
        for (const p of data.products) {
          if (hasWordOverlap(p.product_name || p.brands || "")) {
            urls.push(p.image_front_url, p.image_url, p.selected_images?.front?.display?.en);
          }
        }
      }
      return sanitizeImageUrls(urls);
    }),
    fetchJsonWithTimeout(
      `https://world.openproductsfacts.org/cgi/search.pl?search_terms=${encodeURIComponent(query)}&search_simple=1&action=process&json=1&page_size=5`,
      3500
    ).then((data) => {
      const urls = [];
      if (Array.isArray(data?.products)) {
        for (const p of data.products) {
          if (hasWordOverlap(p.product_name || p.brands || "")) {
            urls.push(p.image_front_url, p.image_url, p.selected_images?.front?.display?.en);
          }
        }
      }
      return sanitizeImageUrls(urls);
    }),
    fetchJsonWithTimeout(
      `https://commons.wikimedia.org/w/api.php?action=query&generator=search&gsrsearch=${encodeURIComponent(query)}&gsrnamespace=6&gsrlimit=5&prop=imageinfo&iiprop=url|thumburl&iiurlwidth=600&format=json&origin=*`,
      3500
    ).then((data) => {
      const urls = [];
      if (data?.query?.pages) {
        for (const page of Object.values(data.query.pages)) {
          const info = page?.imageinfo?.[0];
          const url = info?.thumburl || info?.url;
          if (url && !/\.svg($|\?)/i.test(url) && !/\.tif($|\?)/i.test(url)) {
            urls.push(url);
          }
        }
      }
      return sanitizeImageUrls(urls);
    }),
  ];

  const settled = await Promise.allSettled(imageSearchTasks);
  const merged = [];
  for (const res of settled) {
    if (res.status === "fulfilled" && Array.isArray(res.value)) {
      merged.push(...res.value);
    }
  }
  return Array.from(new Set(merged));
};

/**
 * Formats the display product name cleanly without duplicating the variant/size.
 */
export const formatPredictedProductName = (name, subName = "") => {
  const cleanName = cleanText(name);
  const cleanSub = cleanText(subName);
  if (!cleanName) return "";
  if (!cleanSub) return cleanName;

  const compactName = cleanName.toLowerCase().replace(/\s+/g, "");
  const compactSub = cleanSub.toLowerCase().replace(/\s+/g, "");
  if (compactName.includes(compactSub)) return cleanName;

  return `${cleanName} (${cleanSub})`;
};

/**
 * Queries all barcode prediction APIs in parallel and merges the best details.
 *
 * @param {string} rawCode
 * @param {{ skipNetworkIfFound?: boolean, existing?: object }} [options]
 * @returns {Promise<{ found: boolean, name: string, brand: string, subName: string, images: string[], unitType: string, size: string, sources: string[] }>}
 */
export const lookupProductByBarcode = async (rawCode) => {
  const code = cleanText(String(rawCode || ""));
  if (!code || code.length < 3) {
    return {
      found: false,
      name: "",
      brand: "",
      subName: "",
      images: [],
      unitType: "",
      size: "",
      sources: [],
    };
  }

  const adapters = [
    lookupGoogleBooks(code),
    lookupOpenFactsApi(code, "world.openfoodfacts.org", "Open Food Facts"),
    lookupOpenFactsApi(code, "world.openproductsfacts.org", "Open Products Facts"),
    lookupOpenFactsApi(code, "world.openbeautyfacts.org", "Open Beauty Facts"),
    lookupOpenFactsApi(code, "world.openpetfoodfacts.org", "Open Pet Food Facts"),
    lookupUpcItemDb(code),
    lookupBrocade(code),
    lookupBarcodeList(code),
  ];

  if (code.startsWith("890")) {
    adapters.splice(
      2,
      0,
      lookupOpenFactsApi(code, "in.openfoodfacts.org", "Open Food Facts India")
    );
  }

  const results = await Promise.allSettled(adapters);

  let name = "";
  let brand = "";
  let subName = "";
  const images = [];
  const sources = [];

  for (const res of results) {
    if (res.status !== "fulfilled" || !res.value) continue;
    const item = res.value;
    if (item.source) sources.push(item.source);
    if (!name && item.name) name = item.name;
    if (!brand && item.brand) brand = item.brand;
    if (!subName && item.subName) subName = item.subName;
    if (Array.isArray(item.images) && item.images.length > 0) {
      images.push(...item.images);
    }
  }

  let uniqueImages = Array.from(new Set(images));
  if (name && uniqueImages.length === 0) {
    try {
      uniqueImages = await lookupFallbackImagesByName(name, brand);
    } catch {
      uniqueImages = [];
    }
  }

  const unitHint = parseUnitAndSizeHint(subName || name);

  return {
    found: Boolean(name || brand || uniqueImages.length > 0),
    name,
    brand,
    subName,
    images: uniqueImages,
    unitType: unitHint.unitType,
    size: unitHint.size,
    sources,
  };
};
