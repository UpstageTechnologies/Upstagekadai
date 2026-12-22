import { HSN_DIRECTORY } from "../data/hsnDirectory";

/**
 * HSN Service Architecture
 * Manages Indian CBIC GST Tariff classifications, validation, keyword search,
 * automatic contextual suggestion, and official description resolution.
 */

// In-memory cache for recent lookups and API responses
const lookupCache = new Map();

// Configurable external API configuration (can be plugged into GST portal / Enterprise API)
let onlineConfig = {
  apiUrl: null,
  apiKey: null,
  timeoutMs: 4000,
};

/**
 * Configure an external HSN API provider.
 * Does not expose secrets in the frontend by default.
 */
export const configureOnlineSource = ({ apiUrl, apiKey, timeoutMs = 4000 } = {}) => {
  onlineConfig.apiUrl = apiUrl || null;
  onlineConfig.apiKey = apiKey || null;
  onlineConfig.timeoutMs = timeoutMs;
};

/**
 * Check whether an external live online HSN lookup provider is configured.
 */
export const isOnlineSourceConfigured = () => {
  return {
    configured: Boolean(onlineConfig.apiUrl),
    endpoint: onlineConfig.apiUrl || null,
    statusText: onlineConfig.apiUrl
      ? "Connected to configured external classification service"
      : "Operating in verified offline CBIC directory mode (No external API configured)",
  };
};

/**
 * Validate an HSN code according to Indian GST / CBIC standards.
 * - Trims unnecessary whitespace.
 * - Preserves leading zeros (e.g. "0401", "0701", "0902").
 * - Accepts standard 2, 4, 6, or 8 digit numeric codes.
 * - Does not silently alter or truncate input.
 * 
 * @param {string} rawCode
 * @returns {{ isValid: boolean, code: string, error: string | null, length: number }}
 */
export const validateHSNCode = (rawCode) => {
  if (rawCode === null || rawCode === undefined) {
    return { isValid: false, code: "", error: "HSN code is required", length: 0 };
  }

  const trimmed = String(rawCode).trim();
  if (trimmed === "") {
    return { isValid: false, code: "", error: "HSN code cannot be empty", length: 0 };
  }

  // Must be strictly digits
  if (!/^\d+$/.test(trimmed)) {
    return {
      isValid: false,
      code: trimmed,
      error: "HSN code must contain only numeric digits (0-9)",
      length: trimmed.length,
    };
  }

  const len = trimmed.length;
  // Indian GST rules:
  // 2 digits = Chapter level
  // 4 digits = Heading (B2B < 5Cr or standard retail)
  // 6 digits = Subheading (International / B2B > 5Cr)
  // 8 digits = Tariff item (Specific product level)
  if (len !== 2 && len !== 4 && len !== 6 && len !== 8) {
    return {
      isValid: false,
      code: trimmed,
      error: `HSN code should be 2, 4, 6, or 8 digits (current: ${len} digits)`,
      length: len,
    };
  }

  return {
    isValid: true,
    code: trimmed,
    error: null,
    length: len,
  };
};

/**
 * Look up verified classification details for an HSN code.
 * Preserves leading zeros and checks both exact matches and prefix headings.
 * 
 * @param {string} rawCode
 * @returns {Promise<{ found: boolean, hsnCode: string, description: string | null, category: string | null, gstRate: string | null, chapter: string | null, source: string | null }>}
 */
export const lookupHSNCode = async (rawCode) => {
  const validation = validateHSNCode(rawCode);
  if (!validation.isValid) {
    return {
      found: false,
      hsnCode: validation.code,
      description: null,
      category: null,
      gstRate: null,
      chapter: null,
      source: null,
    };
  }

  const code = validation.code;

  // 1. Check local memory cache
  if (lookupCache.has(code)) {
    return lookupCache.get(code);
  }

  // 2. Search local authentic CBIC Directory (exact match first)
  let match = HSN_DIRECTORY.find((item) => item.hsnCode === code);

  // If not exact match, search prefix (e.g. user entered 4-digit "1006", match first 1006 entry)
  if (!match) {
    match = HSN_DIRECTORY.find((item) => item.hsnCode.startsWith(code) || code.startsWith(item.hsnCode));
  }

  if (match) {
    const result = {
      found: true,
      hsnCode: code,
      description: match.description,
      category: match.category,
      gstRate: match.gstRate,
      chapter: match.chapter,
      source: "CBIC GST Tariff Schedule",
    };
    lookupCache.set(code, result);
    return result;
  }

  // 3. If an external online provider is configured, attempt query
  if (onlineConfig.apiUrl) {
    try {
      const controller = new AbortController();
      const timeoutId = setTimeout(() => controller.abort(), onlineConfig.timeoutMs);
      const url = `${onlineConfig.apiUrl}?hsn=${encodeURIComponent(code)}`;

      const headers = { Accept: "application/json" };
      if (onlineConfig.apiKey) {
        headers["Authorization"] = `Bearer ${onlineConfig.apiKey}`;
      }

      const response = await fetch(url, { method: "GET", headers, signal: controller.signal });
      clearTimeout(timeoutId);

      if (response.ok) {
        const data = await response.json();
        if (data && data.description) {
          const apiResult = {
            found: true,
            hsnCode: code,
            description: data.description,
            category: data.category || "General Classification",
            gstRate: data.gstRate || null,
            chapter: data.chapter || code.slice(0, 2),
            source: data.source || "External GST Service",
          };
          lookupCache.set(code, apiResult);
          return apiResult;
        }
      }
    } catch (err) {
      console.log("[HSNService] External API lookup failed, gracefully falling back:", err?.message);
    }
  }

  // Not found in verified sources - do not invent fake descriptions
  const notFoundResult = {
    found: false,
    hsnCode: code,
    description: null,
    category: null,
    gstRate: null,
    chapter: null,
    source: null,
  };
  return notFoundResult;
};

/**
 * Retrieve the official description for an HSN code.
 * 
 * @param {string} code
 * @returns {Promise<string>}
 */
export const getHSNDescription = async (code) => {
  const result = await lookupHSNCode(code);
  return result.found ? result.description : "";
};

/**
 * Tokenize and normalize input strings for keyword classification.
 */
const tokenize = (text) => {
  if (!text) return [];
  const lower = String(text).toLowerCase();
  const wordsWithSpaces = lower.replace(/[^\w\s]/g, " ").split(/\s+/);
  const wordsWithoutHyphens = lower.replace(/[-_]/g, "").replace(/[^\w\s]/g, " ").split(/\s+/);

  const tokens = new Set();
  wordsWithSpaces.forEach((w) => {
    if (w.length > 1) tokens.add(w);
  });
  wordsWithoutHyphens.forEach((w) => {
    if (w.length > 1) tokens.add(w);
  });
  return Array.from(tokens);
};

/**
 * Normalize regional/phonetic spelling variations (e.g. "karupati" -> "karupatti", "mitai" -> "mittai"/"mithai").
 */
const normalizePhonetic = (word) => {
  if (!word) return "";
  return String(word)
    .toLowerCase()
    .replace(/th/g, "t")
    .replace(/dh/g, "d")
    .replace(/bh/g, "b")
    .replace(/kh/g, "k")
    .replace(/gh/g, "g")
    .replace(/ph/g, "f")
    .replace(/([a-z])\1+/g, "$1")
    .replace(/ies$/, "y")
    .replace(/s$/, "");
};

/**
 * Search HSN classifications based on query and/or product details.
 * Prioritizes product type, category, and subcategory over brand name.
 * 
 * @param {object} params
 * @param {string} [params.category]
 * @param {string} [params.subcategory]
 * @param {string} [params.brand]
 * @param {string} [params.productName]
 * @param {string} [params.query]
 * @param {number} [params.limit=25]
 * @returns {Promise<Array<{ hsnCode: string, description: string, category: string, chapter: string, gstRate: string, source: string, score: number }>>}
 */
export const searchHSNByProductDetails = async ({
  category = "",
  subcategory = "",
  brand = "",
  productName = "",
  query = "",
  limit = 25,
} = {}) => {
  const queryStr = (query || "").trim().toLowerCase();
  const prodNameLower = (productName || "").trim().toLowerCase();
  const subcatLower = (subcategory || "").trim().toLowerCase();
  const catLower = (category || "").trim().toLowerCase();

  // If query is directly numeric, perform HSN code search first
  const isNumericQuery = /^\d+$/.test(queryStr);

  const nameTokens = tokenize(productName);
  const subTokens = tokenize(subcategory);
  const catTokens = tokenize(category);
  const queryTokens = tokenize(queryStr);
  const brandTokens = tokenize(brand);

  const scoredResults = [];

  for (const item of HSN_DIRECTORY) {
    let score = 0;
    const itemCode = item.hsnCode;
    const itemDescLower = item.description.toLowerCase();
    const itemCatLower = item.category.toLowerCase();
    const itemKeywords = item.keywords || [];
    const phoneticKeywords = itemKeywords.map(normalizePhonetic);

    // 1. Direct code matching
    if (isNumericQuery) {
      if (itemCode === queryStr) score += 200;
      else if (itemCode.startsWith(queryStr)) score += 100;
      else if (itemCode.includes(queryStr)) score += 50;
    }

    // 2. Exact keyword / phrase matching against product name & subcategory
    for (const kw of itemKeywords) {
      if (kw.length > 2) {
        if (prodNameLower.includes(kw)) score += 45;
        if (subcatLower.includes(kw)) score += 35;
        if (queryStr && queryStr.includes(kw)) score += 40;
      }
    }

    // 3. Query tokens matching
    for (const q of queryTokens) {
      if (itemCode.includes(q)) score += 80;
      if (itemKeywords.includes(q)) score += 40;
      else if (q.length >= 3 && phoneticKeywords.includes(normalizePhonetic(q))) score += 22;
      if (itemDescLower.includes(q)) score += 35;
      if (itemCatLower.includes(q)) score += 15;
    }

    // 3. Product Name tokens (Highest weight for product classification)
    for (const n of nameTokens) {
      if (itemKeywords.includes(n)) score += 30;
      else if (n.length >= 3 && phoneticKeywords.includes(normalizePhonetic(n))) score += 22;
      if (itemDescLower.includes(n)) score += 25;
      if (itemCatLower.includes(n)) score += 10;
    }

    // 4. Subcategory tokens (Specific product grouping)
    for (const s of subTokens) {
      if (itemKeywords.includes(s)) score += 25;
      else if (s.length >= 3 && phoneticKeywords.includes(normalizePhonetic(s))) score += 18;
      if (itemDescLower.includes(s)) score += 20;
      if (itemCatLower.includes(s)) score += 12;
    }

    // 5. Category tokens
    for (const c of catTokens) {
      if (itemCatLower.includes(c)) score += 10;
      if (itemKeywords.includes(c)) score += 8;
    }

    // 6. Brand name tokens (Low weight to prevent brand bias)
    for (const b of brandTokens) {
      if (itemKeywords.includes(b)) score += 5;
    }

    if (score > 0) {
      scoredResults.push({
        hsnCode: item.hsnCode,
        description: item.description,
        category: item.category,
        chapter: item.chapter,
        gstRate: item.gstRate,
        source: "CBIC GST Tariff Schedule",
        score,
      });
    }
  }

  // Sort by relevance score descending
  scoredResults.sort((a, b) => b.score - a.score);

  return scoredResults.slice(0, limit);
};

/**
 * Automatically suggest an HSN code based on product details.
 * Analyzes category, subcategory, product name, and type.
 * Detects ambiguity if multiple close matches are found.
 * 
 * @param {object} params
 * @param {string} params.category
 * @param {string} params.subcategory
 * @param {string} params.brand
 * @param {string} params.productName
 * @returns {Promise<{ suggestion: object | null, candidates: Array<object>, isAmbiguous: boolean }>}
 */
export const suggestHSNCode = async ({
  category = "",
  subcategory = "",
  brand = "",
  productName = "",
} = {}) => {
  // If no descriptive fields are provided, cannot suggest
  if (!category && !subcategory && !productName) {
    return { suggestion: null, candidates: [], isAmbiguous: false };
  }

  const results = await searchHSNByProductDetails({
    category,
    subcategory,
    brand,
    productName,
    limit: 5,
  });

  if (results.length === 0) {
    return { suggestion: null, candidates: [], isAmbiguous: false };
  }

  const topMatch = results[0];

  // If score is too low, don't blindly suggest
  if (topMatch.score < 20) {
    return { suggestion: null, candidates: results, isAmbiguous: true };
  }

  // Check ambiguity: if second candidate is close in score
  let isAmbiguous = false;
  if (results.length > 1) {
    const second = results[1];
    if (second.score >= topMatch.score * 0.85) {
      isAmbiguous = true;
    }
  }

  return {
    suggestion: topMatch,
    candidates: results,
    isAmbiguous,
  };
};

const BROAD_HSN_FALLBACKS = [
  {
    patterns: ["sweet", "mithai", "mitai", "mittai", "halwa", "laddu", "ladoo", "chikki", "candy", "toffee", "jaggery", "karupati", "karupatti", "dessert", "kheer", "payasam", "mysore pak", "jangiri", "athirasam", "kova", "barfi", "burfi"],
    hsnCode: "17049090",
    description: "Sugar confectionery & traditional Indian sweets (Karupatti Mittai, Kadalai Mittai, Chikki, Halwa, Mithai, Candies)",
    category: "Sweets & Confectionery / Traditional Sweets",
    chapter: "17",
    gstRate: "5%",
  },
  {
    patterns: ["bakery", "cake", "bread", "bun", "biscuit", "cookie", "pastry", "rusk", "puff"],
    hsnCode: "19059010",
    description: "Pastries and cakes (Bread, Plum cake, Sponge cake, Buns)",
    category: "Bakery / Cakes & Bread",
    chapter: "19",
    gstRate: "5%",
  },
  {
    patterns: ["drink", "juice", "beverage", "tea", "coffee", "soda", "water", "milkshake", "lassi"],
    hsnCode: "20099000",
    description: "Fruit juices and vegetable juices (Packaged juice, Milkshakes, Drinks)",
    category: "Beverages / Juices",
    chapter: "20",
    gstRate: "12%",
  },
  {
    patterns: ["food", "snack", "eat", "meal", "dish", "curry", "fry", "roast", "podi", "mix", "pickle", "masala", "spice", "grocery", "kirana", "kitchen", "cook", "flour", "grain", "rice", "dal", "oil", "papad", "appalam"],
    hsnCode: "21069099",
    description: "Namkeen, mixtures, bhujia, chivda, savory snacks",
    category: "Packaged Foods / Snacks",
    chapter: "21",
    gstRate: "12%",
  },
  {
    patterns: ["fruit", "mango", "apple", "banana", "orange", "grape", "melon", "guava", "papaya", "berry"],
    hsnCode: "08045020",
    description: "Mangoes, guavas and mangosteens, fresh",
    category: "Fruits / Fresh Fruits",
    chapter: "08",
    gstRate: "0%",
  },
  {
    patterns: ["veg", "vegetable", "greens", "leaf", "leaves", "keerai", "spinach", "carrot", "bean", "chilli"],
    hsnCode: "07099990",
    description: "Other fresh or chilled vegetables (Carrot, Beans, Brinjal, Okra, Drumstick, Greens)",
    category: "Vegetables / Fresh",
    chapter: "07",
    gstRate: "0%",
  },
  {
    patterns: ["shirt", "pant", "dress", "saree", "kurti", "cloth", "garment", "wear", "apparel", "textile", "cotton", "silk", "innerwear", "towel", "bedsheet", "lungi", "dhoti", "veshti"],
    hsnCode: "62114210",
    description: "Sarees, of cotton or silk or synthetic filaments",
    category: "Garments / Traditional Wear",
    chapter: "62",
    gstRate: "5%",
  },
  {
    patterns: ["shoe", "slipper", "chappal", "sandal", "footwear", "boot", "loafer", "sneaker"],
    hsnCode: "64022000",
    description: "Footwear with upper straps or thongs assembled to sole by plugs (Hawai Chappals, Flip-flops, Rubber Slippers)",
    category: "Footwear / Slippers",
    chapter: "64",
    gstRate: "5%",
  },
  {
    patterns: ["mobile", "phone", "charger", "cable", "earphone", "headphone", "speaker", "bulb", "light", "led", "battery", "electronic", "electrical", "switch", "fan", "mixer", "appliance"],
    hsnCode: "85437099",
    description: "Other electrical and electronic apparatus & accessories",
    category: "Electronics / Accessories",
    chapter: "85",
    gstRate: "18%",
  },
  {
    patterns: ["soap", "shampoo", "cream", "lotion", "powder", "paste", "brush", "deo", "perfume", "cosmetic", "beauty", "hair", "skin", "hygiene", "pad", "diaper"],
    hsnCode: "33049910",
    description: "Face creams, cold creams, moisturizers, vanishing creams",
    category: "Personal Care / Skin Care",
    chapter: "33",
    gstRate: "18%",
  },
  {
    patterns: ["detergent", "wash", "clean", "floor", "toilet", "phenyl", "broom", "mop", "scrub", "home care"],
    hsnCode: "34029011",
    description: "Washing powders / Laundry detergent powders",
    category: "Home Care / Laundry",
    chapter: "34",
    gstRate: "18%",
  },
  {
    patterns: ["book", "pen", "pencil", "paper", "notebook", "stationery", "file", "folder", "marker", "chart", "craft"],
    hsnCode: "48202000",
    description: "Exercise books, notebooks, registers, note pads",
    category: "Stationery / Paper",
    chapter: "48",
    gstRate: "12%",
  },
  {
    patterns: ["steel", "iron", "metal", "screw", "bolt", "nail", "lock", "tool", "hardware", "pipe", "wire", "utensil", "vessel", "plate"],
    hsnCode: "73239390",
    description: "Table, kitchen or other household articles and parts thereof, of stainless steel (Utensils, plates, tumblers)",
    category: "Household / Utensils",
    chapter: "73",
    gstRate: "12%",
  },
  {
    patterns: ["medicine", "tablet", "capsule", "ointment", "bandage", "pharma", "medical", "health", "herbal", "ayurvedic", "lehiyam"],
    hsnCode: "30049099",
    description: "Medicaments consisting of mixed or unmixed products for therapeutic uses (General tablets, pain relief, syrups)",
    category: "Pharmacy / Medicine",
    chapter: "30",
    gstRate: "12%",
  },
  {
    patterns: ["pooja", "puja", "agarbatti", "camphor", "incense", "dhoop", "sambrani", "diya", "wick", "kumkum"],
    hsnCode: "33074100",
    description: "Agarbatti and other odoriferous preparations which operate by burning (Incense sticks)",
    category: "Pooja / Household",
    chapter: "33",
    gstRate: "5%",
  },
  {
    patterns: ["toy", "game", "gift", "doll", "ball", "sport", "puzzle"],
    hsnCode: "95030090",
    description: "Toys, dolls, puzzles, games and recreational articles",
    category: "Toys & Games / Toys",
    chapter: "95",
    gstRate: "12%",
  },
  {
    patterns: ["bag", "pouch", "wallet", "purse", "luggage", "backpack", "umbrella"],
    hsnCode: "42029200",
    description: "Bags, backpacks, handbags, school bags, wallets and travel cases",
    category: "Accessories / Bags & Luggage",
    chapter: "42",
    gstRate: "18%",
  },
  {
    patterns: ["pet food", "cat food", "dog food", "puppy food", "kitten food", "whiskas", "pedigree"],
    hsnCode: "23091000",
    description: "Dog or cat food, put up for retail sale (Pet Food)",
    category: "Pet Food / Dog & Cat Food",
    chapter: "23",
    gstRate: "18%",
  },
  {
    patterns: ["printed book", "novel", "isbn", "textbook", "hardcover", "paperback", "books >"],
    hsnCode: "49019900",
    description: "Printed books, brochures, leaflets and similar printed matter",
    category: "Books / Printed Books",
    chapter: "49",
    gstRate: "0%",
  },
  {
    patterns: ["plastic", "bucket", "mug", "container", "bottle", "box", "household", "home"],
    hsnCode: "39249090",
    description: "Plastic tableware, kitchenware, buckets, mugs and household articles",
    category: "Household / Plasticware",
    chapter: "39",
    gstRate: "18%",
  },
];

const toTitleCaseLabel = (raw) =>
  String(raw || "")
    .replace(/\s+/g, " ")
    .trim()
    .split(" ")
    .filter(Boolean)
    .map((word) => word.charAt(0).toUpperCase() + word.slice(1).toLowerCase())
    .join(" ");

const extractCategoryFromApiHint = (rawApiCategory) => {
  if (!rawApiCategory || typeof rawApiCategory !== "string") return { mainCategory: "", subcategory: "" };
  const GENERIC_SKIP = new Set([
    "general",
    "other",
    "others",
    "miscellaneous",
    "misc",
    "retail",
    "products",
    "product",
    "items",
    "item",
    "undefined",
    "null",
    "plant based foods and beverages",
    "plant based foods",
  ]);
  const parts = rawApiCategory
    .split(/[>,/|]/)
    .map((p) =>
      p
        .trim()
        .replace(/^[a-z]{2}:/i, "")
        .replace(/[-_]+/g, " ")
        .replace(/\s+/g, " ")
        .trim()
    )
    .filter((p) => p.length >= 2 && p.length <= 45 && !GENERIC_SKIP.has(p.toLowerCase()));

  if (parts.length === 0) return { mainCategory: "", subcategory: "" };
  const main = toTitleCaseLabel(parts[0]);
  const sub = parts.length > 1 ? toTitleCaseLabel(parts[parts.length - 1]) : main;
  return { mainCategory: main, subcategory: sub };
};

/**
 * Resolve or automatically create an HSN classification for ANY product.
 * 1. Searches HSN_DIRECTORY (with phonetic/spelling tolerance).
 * 2. If needed, checks optional barcode API category hints against HSN_DIRECTORY.
 * 3. Falls back to broad CBIC GST chapter rules based on product/category/subcategory/API clues.
 * 4. Guarantees a valid CBIC HSN code, description, mainCategory, and subcategory even for custom items.
 *
 * @param {object} params
 * @returns {Promise<{ hsnCode: string, description: string, category: string, mainCategory: string, subcategory: string, chapter: string, gstRate: string, source: string, isAutoGenerated: boolean, candidates: Array<object> } | null>}
 */
export const resolveOrCreateHSN = async ({
  category = "",
  subcategory = "",
  brand = "",
  productName = "",
  apiCategory = "",
} = {}) => {
  const cleanName = String(productName || "").trim();
  const cleanCat = String(category || "").trim();
  const cleanSub = String(subcategory || "").trim();
  const cleanApiCat = String(apiCategory || "").trim();

  if (!cleanName && !cleanCat && !cleanSub && !cleanApiCat) {
    return null;
  }

  let results = await searchHSNByProductDetails({
    category: cleanCat,
    subcategory: cleanSub,
    brand,
    productName: cleanName,
    limit: 5,
  });

  if (results.length > 0 && results[0].score >= 12) {
    const top = results[0];
    const parts = (top.category || "General").split("/").map((p) => p.trim());
    return {
      ...top,
      mainCategory: parts[0] || top.category || "General",
      subcategory: parts[1] || parts[0] || "General",
      isAutoGenerated: false,
      candidates: results,
    };
  }

  if (cleanApiCat) {
    const apiCombined = `${cleanName} ${cleanApiCat}`.toLowerCase();
    for (const rule of BROAD_HSN_FALLBACKS) {
      if (
        (rule.hsnCode === "23091000" || rule.hsnCode === "49019900") &&
        rule.patterns.some((pat) => apiCombined.includes(pat))
      ) {
        const parts = rule.category.split("/").map((p) => p.trim());
        const apiHint = extractCategoryFromApiHint(cleanApiCat);
        return {
          hsnCode: rule.hsnCode,
          description: rule.description,
          category: rule.category,
          mainCategory: parts[0] || "General",
          subcategory: apiHint.subcategory || parts[1] || parts[0] || "General",
          chapter: rule.chapter,
          gstRate: rule.gstRate,
          source: "Auto-Classified CBIC GST Schedule",
          isAutoGenerated: true,
          candidates: results,
        };
      }
    }

    const apiResults = await searchHSNByProductDetails({
      category: cleanCat,
      subcategory: cleanSub,
      brand,
      productName: cleanName,
      query: cleanApiCat,
      limit: 5,
    });
    if (apiResults.length > 0 && apiResults[0].score >= 12) {
      const top = apiResults[0];
      const parts = (top.category || "General").split("/").map((p) => p.trim());
      return {
        ...top,
        mainCategory: parts[0] || top.category || "General",
        subcategory: parts[1] || parts[0] || "General",
        isAutoGenerated: false,
        candidates: apiResults,
      };
    }
    if (results.length === 0) results = apiResults;
  }

  const combined = `${cleanName} ${cleanSub} ${cleanCat} ${cleanApiCat}`.toLowerCase();
  const phoneticCombined = normalizePhonetic(combined);

  for (const rule of BROAD_HSN_FALLBACKS) {
    const matched = rule.patterns.some(
      (pat) => combined.includes(pat) || phoneticCombined.includes(normalizePhonetic(pat))
    );
    if (matched) {
      const parts = rule.category.split("/").map((p) => p.trim());
      return {
        hsnCode: rule.hsnCode,
        description: rule.description,
        category: rule.category,
        mainCategory: parts[0] || "General",
        subcategory: parts[1] || parts[0] || "General",
        chapter: rule.chapter,
        gstRate: rule.gstRate,
        source: "Auto-Classified CBIC GST Schedule",
        isAutoGenerated: true,
        candidates: results,
      };
    }
  }

  // Use clean barcode API category hint before falling back to "General"
  const apiHint = extractCategoryFromApiHint(cleanApiCat);
  const fallbackMain = cleanCat || apiHint.mainCategory || "General";
  const fallbackSub =
    cleanSub ||
    (apiHint.subcategory && !cleanCat ? apiHint.subcategory : "") ||
    (fallbackMain !== "General" ? `${fallbackMain} Items` : "Retail Goods");
  return {
    hsnCode: "39269099",
    description: cleanName
      ? `${cleanName} - General retail goods and miscellaneous articles`
      : "General retail goods and miscellaneous manufactured articles",
    category: `${fallbackMain} / ${fallbackSub}`,
    mainCategory: fallbackMain,
    subcategory: fallbackSub,
    chapter: "39",
    gstRate: "18%",
    source: "Auto-Classified CBIC GST Schedule",
    isAutoGenerated: true,
    candidates: results,
  };
};

/**
 * Fast synchronous lookup of an HSN directory entry.
 * Checks exact match first, then prefix matching.
 *
 * @param {string} rawCode
 * @returns {object | null}
 */
export const getHSNEntry = (rawCode) => {
  if (rawCode === null || rawCode === undefined) return null;
  const clean = String(rawCode).trim();
  if (!clean) return null;

  // Exact match
  let match = HSN_DIRECTORY.find((item) => item.hsnCode === clean);
  if (!match) {
    // Prefix match
    match = HSN_DIRECTORY.find(
      (item) => item.hsnCode.startsWith(clean) || clean.startsWith(item.hsnCode)
    );
  }
  return match || null;
};

/**
 * Automatically derive structured category, subcategory, and metadata from an HSN code.
 *
 * @param {string} hsnCode
 * @returns {{ mainCategory: string, subcategory: string, fullCategory: string, keywords: Array<string>, description: string, gstRate: string }}
 */
export const deriveCategoryFromHSN = (hsnCode) => {
  const entry = getHSNEntry(hsnCode);
  if (!entry || !entry.category) {
    return {
      mainCategory: "General",
      subcategory: "",
      fullCategory: "General",
      keywords: [],
      description: "",
      gstRate: "",
    };
  }

  // e.g. "Garments / Innerwear" -> main: "Garments", sub: "Innerwear"
  // or "Footwear" -> main: "Footwear", sub: "Footwear"
  const parts = entry.category.split("/").map((p) => p.trim());
  const main = parts[0] || entry.category;
  const sub = parts[1] || main;

  return {
    mainCategory: main,
    subcategory: sub,
    fullCategory: entry.category,
    keywords: Array.isArray(entry.keywords) ? entry.keywords : [],
    description: entry.description || "",
    gstRate: entry.gstRate || "",
  };
};

/**
 * Extracts clean, deduplicated subcategory names from a comma-separated HSN description
 * (e.g. "Namkeen, mixtures, bhujia, chivda, savory snacks" -> ["Namkeen", "Mixtures", "Bhujia", "Chivda", "Savory snacks"]).
 * Splits only on top-level commas outside parentheses so parenthetical details stay intact.
 *
 * @param {string} description
 * @returns {Array<string>}
 */
export const extractSubcategoryItemsFromDescription = (description) => {
  if (!description || typeof description !== "string") return [];
  const trimmed = description.replace(/\s+/g, " ").trim();
  if (!trimmed) return [];

  const lower = trimmed.toLowerCase();
  if (lower.includes("general retail goods and miscellaneous")) {
    return [];
  }

  const rawParts = [];
  let current = "";
  let parenDepth = 0;

  for (let i = 0; i < trimmed.length; i += 1) {
    const ch = trimmed[i];
    if (ch === "(") {
      parenDepth += 1;
      current += ch;
    } else if (ch === ")") {
      if (parenDepth > 0) parenDepth -= 1;
      current += ch;
    } else if (ch === "," && parenDepth === 0) {
      rawParts.push(current);
      current = "";
    } else {
      current += ch;
    }
  }
  if (current) {
    rawParts.push(current);
  }

  const seen = new Set();
  const result = [];

  for (const part of rawParts) {
    const cleaned = part.replace(/\s+/g, " ").trim();
    if (cleaned.length < 2 || cleaned.length > 80) continue;

    const normalizedKey = cleaned.toLocaleLowerCase();
    if (seen.has(normalizedKey)) continue;
    seen.add(normalizedKey);

    const formatted = cleaned.charAt(0).toUpperCase() + cleaned.slice(1);
    result.push(formatted);
  }

  return result;
};

// Known common retail search synonyms and phonetic misspellings
const COMMON_SYNONYMS = {
  underware: ["underwear", "innerwear", "underpants", "briefs", "boxer", "vest", "panties", "lingerie"],
  underwear: ["underware", "innerwear", "underpants", "briefs", "boxer", "vest", "panties", "lingerie"],
  innerware: ["innerwear", "underwear", "underpants", "briefs", "boxer", "vest"],
  innerwear: ["innerware", "underwear", "underpants", "briefs", "boxer", "vest"],
  boxer: ["boxers", "boxi", "briefs", "underwear", "underware"],
  boxi: ["boxer", "boxers", "briefs", "underwear"],
  briefs: ["brief", "underwear", "underware", "underpants"],
  footware: ["footwear", "shoes", "slippers", "sandals", "boots"],
  footwear: ["footware", "shoes", "slippers", "sandals", "boots"],
  nightware: ["nightwear", "nighty", "pajamas", "pyjamas", "night suit"],
  nightwear: ["nightware", "nighty", "pajamas", "pyjamas", "night suit"],
  sleepware: ["sleepwear", "nightwear", "pajamas"],
  sleepwear: ["sleepware", "nightwear", "pajamas"],
  jocky: ["jockey", "underwear", "innerwear"],
  jockey: ["jocky", "underwear", "innerwear"],
  pant: ["pants", "trouser", "trousers", "jeans"],
  pants: ["pant", "trouser", "trousers", "jeans"],
  tshirt: ["t-shirt", "tee", "tshirts"],
  tshirts: ["tshirt", "t-shirt", "tee"],
  shirt: ["shirts"],
  shirts: ["shirt"],
  sari: ["saree", "saris", "sarees"],
  saree: ["sari", "saris", "sarees"],
  kurti: ["kurta", "kurtis"],
  kurta: ["kurti", "kurtas"],
};

/**
 * Intelligent professional search matcher for inventory and purchase products.
 * Matches across:
 * - Product Name, Brand, Sub Name / Variant
 * - Category, Subcategory
 * - HSN Code, Description
 * - HSN Directory Category & Keywords
 * - Phonetic / Common Retail Misspellings (e.g. "underware" -> "underwear" / "innerwear")
 *
 * @param {object} product - Inventory or purchase product item
 * @param {string} searchQuery - Search query string entered by user
 * @returns {boolean} - Whether product matches the search query
 */
export const matchProductSearch = (product, searchQuery) => {
  if (!searchQuery || !searchQuery.trim()) return true;
  if (!product) return false;

  const rawQuery = String(searchQuery).toLowerCase().trim();
  if (!rawQuery) return true;

  // Build searchable text pool from product attributes
  const pool = [];

  const addText = (val) => {
    if (val === null || val === undefined) return;
    if (typeof val === "string") {
      const trimmed = val.toLowerCase().trim();
      if (trimmed) pool.push(trimmed);
    } else if (typeof val === "number") {
      pool.push(String(val));
    } else if (Array.isArray(val)) {
      val.forEach((item) => addText(item));
    } else if (typeof val === "object") {
      Object.values(val).forEach((v) => addText(v));
    }
  };

  addText(product.itemName);
  addText(product.name);
  addText(product.brand);
  addText(product.subName);
  addText(product.variant);
  addText(product.variants);
  addText(product.category);
  addText(product.categoryName);
  addText(product.subcategory);
  addText(product.subcategoryName);
  addText(product.subCategory);
  addText(product.size);
  addText(product.unitType);
  addText(product.barcode);
  addText(product.hsnCode);
  addText(product.description);
  addText(product.hsnCategory);
  addText(product.hsnKeywords);
  addText(product.supplierName);

  // Dynamic HSN Directory metadata expansion (enables matching even if category was stored as "General")
  const hsnCodeToCheck = product.hsnCode || "";
  if (hsnCodeToCheck) {
    const hsnEntry = getHSNEntry(hsnCodeToCheck);
    if (hsnEntry) {
      addText(hsnEntry.hsnCode);
      addText(hsnEntry.category);
      addText(hsnEntry.description);
      addText(hsnEntry.keywords);
    }
  }

  // Combined searchable string for fast direct substring matching
  const fullPoolString = pool.join(" ");

  // Direct full query match
  if (fullPoolString.includes(rawQuery)) return true;

  // Split query into tokens (e.g. "underware jocky" -> ["underware", "jocky"])
  const queryTokens = rawQuery.split(/[\s,._\-/]+/).filter((t) => t.length > 0);
  if (queryTokens.length === 0) return true;

  // Every token in query must find a match (either directly or via synonyms/keywords)
  return queryTokens.every((token) => {
    // 1. Direct token match in any pool entry
    if (fullPoolString.includes(token)) return true;

    // 2. Synonyms expansion (e.g. "underware" -> ["underwear", "innerwear", ...])
    const synonyms = COMMON_SYNONYMS[token] || [];
    for (const syn of synonyms) {
      if (fullPoolString.includes(syn)) return true;
    }

    // 3. Prefix matching for tokens with length >= 3
    if (token.length >= 3) {
      const tokenPrefix = token.slice(0, token.length - 1);
      for (const p of pool) {
        if (p.includes(tokenPrefix)) return true;
      }
    }

    return false;
  });
};

