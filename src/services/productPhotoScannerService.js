import RNFS from "react-native-fs";
import { generateGeminiContent } from "./geminiProxyService";
import { deriveCategoryFromHSN } from "./hsnService";

const GEMINI_MODEL = "gemini-3.8-flash";
const MAX_CATALOG_ITEMS = 500;

function normalizeText(value) {
  return String(value || "")
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function buildCompactCatalog(inventoryItems) {
  return inventoryItems.slice(0, MAX_CATALOG_ITEMS).map((item, idx) => {
    const entry = {
      idx,
      id: String(item.id || ""),
      name: String(item.itemName || item.name || "").trim(),
    };
    const brand = String(item.brand || "").trim();
    const variant = String(item.subName || item.variant || "").trim();
    const size = String(item.size || "").trim();
    const unit = String(item.unitType || "").trim();
    const category = String(item.categoryName || item.category || "").trim();

    if (brand) entry.brand = brand;
    if (variant) entry.variant = variant;
    if (size) entry.size = size;
    if (unit && unit !== "Qty") entry.unit = unit;
    if (category && category !== "General") entry.category = category;
    return entry;
  });
}

function findBestInventoryMatchByName(detectedName, validItems) {
  const target = normalizeText(detectedName);
  if (!target) return null;

  const targetTokens = target.split(" ").filter(Boolean);
  let bestItem = null;
  let bestScore = 0;

  for (const item of validItems) {
    const itemName = normalizeText(item.itemName || item.name);
    const fullLabel = normalizeText(
      `${item.brand || ""} ${item.itemName || item.name || ""} ${item.subName || item.variant || ""} ${item.size || ""}`
    );

    if (itemName === target || fullLabel === target) {
      return item;
    }

    const candidateTokens = new Set(fullLabel.split(" ").filter(Boolean));
    if (candidateTokens.size === 0 || targetTokens.length === 0) continue;

    let overlap = 0;
    for (const tok of targetTokens) {
      if (candidateTokens.has(tok)) overlap += 1;
    }

    const score = overlap / Math.max(targetTokens.length, candidateTokens.size);
    if (score > bestScore) {
      bestScore = score;
      bestItem = item;
    }
  }

  return bestScore >= 0.5 ? bestItem : null;
}

function resolveInventoryItem(match, validItems, itemById) {
  if (!match || typeof match !== "object") return null;

  const rawId = match.inventoryId != null ? String(match.inventoryId).trim() : "";
  if (rawId && itemById.has(rawId)) {
    return itemById.get(rawId);
  }

  if (
    match.inventoryIdx !== null &&
    match.inventoryIdx !== undefined &&
    String(match.inventoryIdx).trim() !== ""
  ) {
    const rawIdx = Number(match.inventoryIdx);
    if (Number.isInteger(rawIdx) && rawIdx >= 0 && rawIdx < validItems.length) {
      return validItems[rawIdx];
    }
  }

  return findBestInventoryMatchByName(match.detectedName || match.name, validItems);
}

async function readImageAsBase64(imageUri, providedBase64) {
  if (providedBase64 && String(providedBase64).trim()) {
    return String(providedBase64).trim();
  }
  if (!imageUri) {
    throw new Error("No product photo provided for scanning.");
  }

  let cleanPath = decodeURIComponent(String(imageUri).replace(/^file:\/\//, ""));
  let base64Data = "";

  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      base64Data = await RNFS.readFile(cleanPath, "base64");
      if (base64Data && base64Data.length > 0) return base64Data;
    } catch (_) {
      if (!cleanPath.startsWith("/")) {
        cleanPath = "/" + cleanPath;
      }
      try {
        base64Data = await RNFS.readFile(cleanPath, "base64");
        if (base64Data && base64Data.length > 0) return base64Data;
      } catch (__) {}
    }
    await new Promise((resolve) => setTimeout(resolve, 150));
  }

  throw new Error("Failed to read product photo data from storage.");
}

function hydratePurchasedInventoryItem(inventoryItem, detectedQty, confidence, idx, timestampSuffix) {
  const finalVariant = String(inventoryItem.subName || inventoryItem.variant || "").trim();
  const hsnCode = String(inventoryItem.hsnCode || "").trim();
  const derived = hsnCode ? deriveCategoryFromHSN(hsnCode) : null;
  const finalCat =
    inventoryItem.categoryName ||
    inventoryItem.category ||
    derived?.fullCategory ||
    "General";
  const finalSubcat = inventoryItem.subcategoryName || derived?.subcategory || "";
  const fallbackBarcode = inventoryItem.id
    ? `ITEM-${inventoryItem.id}`
    : `ITEM-${timestampSuffix}-${idx + 1}`;

  return {
    id: inventoryItem.id || "",
    barcode: inventoryItem.barcode || fallbackBarcode,
    name: String(inventoryItem.itemName || inventoryItem.name || "").trim(),
    brand: String(inventoryItem.brand || "").trim(),
    subName: finalVariant,
    variant: finalVariant,
    image: String(inventoryItem.image || "").trim(),
    purchasePrice: Number(inventoryItem.purchasePrice || 0),
    salesPrice: Number(inventoryItem.salesPrice || 0),
    qty: Math.max(1, Math.round(Number(detectedQty) || 1)),
    category: finalCat,
    categoryId: inventoryItem.categoryId || "",
    categoryName: finalCat,
    subcategoryId: inventoryItem.subcategoryId || "",
    subcategoryName: finalSubcat,
    unitType: inventoryItem.unitType || "Qty",
    size: String(inventoryItem.size || "").trim(),
    hsnCode,
    description: inventoryItem.description || derived?.description || "",
    hsnCategory: inventoryItem.hsnCategory || derived?.fullCategory || "",
    hsnKeywords: Array.isArray(inventoryItem.hsnKeywords)
      ? inventoryItem.hsnKeywords
      : derived?.keywords || [],
    currentStock: Number(inventoryItem.quantity || 0),
    confidence,
  };
}

/**
 * Predicts products arranged in a photo by matching them against the store's
 * existing inventory catalog using Gemini Vision AI, and hydrates all stored
 * details (name, brand, purchasePrice, salesPrice, image, category, HSN, etc.)
 * strictly from the matched inventory records.
 *
 * @param {Object} params
 * @param {string} [params.imageUri] - Local image URI
 * @param {string} [params.base64] - Base64 encoded image data
 * @param {Array} params.inventoryItems - Existing store inventory items
 * @param {string} [params.mimeType] - Image MIME type (default image/jpeg)
 * @returns {Promise<{ success: boolean, items: Array, unmatchedCount: number, error?: string }>}
 */
export async function predictInventoryProductsFromPhoto({
  imageUri,
  base64,
  inventoryItems = [],
  mimeType = "image/jpeg",
}) {
  try {
    const validItems = Array.isArray(inventoryItems)
      ? inventoryItems.filter((it) => it && String(it.itemName || it.name || "").trim())
      : [];

    if (validItems.length === 0) {
      return {
        success: false,
        items: [],
        unmatchedCount: 0,
        error: "No products found in your inventory. Please add products to inventory first.",
      };
    }

    const base64Data = await readImageAsBase64(imageUri, base64);
    const catalog = buildCompactCatalog(validItems);

    const promptText = `
You are an expert retail and grocery product visual recognition assistant for an Indian POS inventory system.
The user has arranged one or more physical products on a table, counter, or floor and taken a photo.

YOUR TASK:
Identify EVERY product visible in the photo that matches an item in INVENTORY_CATALOG below.
Carefully inspect product packaging, brand logos, printed names, colors, pack sizes/weights (e.g. 500g, 1kg, 250ml, 1L), and flavors/variants.

RULES:
1. ONLY return products that match an entry in INVENTORY_CATALOG. Do NOT invent products outside INVENTORY_CATALOG.
2. Return the exact "inventoryIdx" and "inventoryId" from INVENTORY_CATALOG for each matched item.
3. If multiple identical units of the same product appear in the photo, combine them and set "detectedQty" to the visible count (integer >= 1).
4. If a product in the photo does not match any entry in INVENTORY_CATALOG, do not force a wrong match; increment "unmatchedCount" instead.
5. Set "confidence" to "high", "medium", or "low".

INVENTORY_CATALOG:
${JSON.stringify(catalog)}

Return a STRICT JSON object in this format:
{
  "matches": [
    {
      "inventoryIdx": 0,
      "inventoryId": "doc_id_here",
      "detectedName": "Product Name seen in photo",
      "detectedQty": 1,
      "confidence": "high"
    }
  ],
  "unmatchedCount": 0
}
`;

    const requestPayload = {
      contents: [
        {
          parts: [
            { text: promptText },
            {
              inlineData: {
                mimeType,
                data: base64Data,
              },
            },
          ],
        },
      ],
      generationConfig: {
        responseMimeType: "application/json",
        temperature: 0.1,
      },
    };

    const data = await generateGeminiContent({
      model: GEMINI_MODEL,
      contents: requestPayload.contents,
      generationConfig: requestPayload.generationConfig,
      serviceName: "productPhotoScannerService",
      errorPrefix: "AI Product Scan",
    });
    const candidate = data?.candidates?.[0]?.content?.parts?.[0]?.text;
    if (!candidate) {
      throw new Error("Could not analyze the product photo. Please try again with a clearer image.");
    }

    let parsedResult;
    try {
      const cleaned = candidate
        .replace(/```json/gi, "")
        .replace(/```/g, "")
        .trim();
      parsedResult = JSON.parse(cleaned);
    } catch (_) {
      const jsonMatch = candidate.match(/\{[\s\S]*\}/);
      if (jsonMatch) {
        parsedResult = JSON.parse(jsonMatch[0]);
      } else {
        throw new Error("Could not parse AI prediction response.");
      }
    }

    const rawMatches = Array.isArray(parsedResult?.matches) ? parsedResult.matches : [];
    const itemById = new Map();
    validItems.forEach((it) => {
      if (it.id) itemById.set(String(it.id), it);
    });

    const aggregatedMap = new Map();
    const confidenceRank = { high: 3, medium: 2, low: 1 };

    rawMatches.forEach((m) => {
      const resolved = resolveInventoryItem(m, validItems, itemById);
      if (!resolved) return;

      const key = resolved.id
        ? `id:${resolved.id}`
        : resolved.barcode
        ? `bc:${resolved.barcode}`
        : `name:${normalizeText(resolved.itemName || resolved.name)}`;

      const qty = Math.max(1, Math.round(Number(m.detectedQty) || 1));
      const conf = ["high", "medium", "low"].includes(String(m.confidence || "").toLowerCase())
        ? String(m.confidence).toLowerCase()
        : "high";

      if (aggregatedMap.has(key)) {
        const existing = aggregatedMap.get(key);
        existing.qty += qty;
        if (confidenceRank[conf] > confidenceRank[existing.confidence]) {
          existing.confidence = conf;
        }
      } else {
        aggregatedMap.set(key, {
          inventoryItem: resolved,
          qty,
          confidence: conf,
        });
      }
    });

    const timestampSuffix = Date.now().toString().slice(-4);
    const hydratedItems = Array.from(aggregatedMap.values()).map((entry, idx) =>
      hydratePurchasedInventoryItem(
        entry.inventoryItem,
        entry.qty,
        entry.confidence,
        idx,
        timestampSuffix
      )
    );

    const unmatchedCount = Math.max(0, Number(parsedResult?.unmatchedCount) || 0);

    return {
      success: true,
      items: hydratedItems,
      unmatchedCount,
    };
  } catch (error) {
    console.error("[productPhotoScannerService] Error predicting products:", error);
    return {
      success: false,
      items: [],
      unmatchedCount: 0,
      error: error.message || "Failed to identify products from photo.",
    };
  }
}
