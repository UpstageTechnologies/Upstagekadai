import RNFS from "react-native-fs";
import { generateGeminiContent } from "./geminiProxyService";
import { deriveCategoryFromHSN } from "./hsnService";

/**
 * Parses a purchase bill / invoice image using Google Gemini Vision AI.
 * 
 * @param {Object} params
 * @param {string} params.imageUri - Local file path (file:// or raw path)
 * @param {string} [params.base64] - Base64 encoded image data if already available
 * @returns {Promise<{ success: boolean, supplierName: string, invoiceNo: string, invoiceDate: string, items: Array, rawText?: string, error?: string }>}
 */
export async function parseBillImage({ imageUri, base64 }) {
  try {
    let base64Data = base64;
    if (!base64Data) {
      if (!imageUri) {
        throw new Error("No image provided for bill scanning.");
      }
      const cleanPath = imageUri.replace("file://", "");
      base64Data = await RNFS.readFile(cleanPath, "base64");
    }

    if (!base64Data || !base64Data.trim()) {
      throw new Error("Failed to read bill image data.");
    }

    const model = "gemini-3.8-flash";

    const promptText = `
You are an expert Indian retail and wholesale invoice/bill parser.
Analyze this purchase invoice/bill photo accurately.

Extract:
1. "supplierName": The name of the seller, distributor, wholesaler, or vendor printed at the top/header of the invoice.
2. "invoiceNo": The bill or invoice number if present.
3. "invoiceDate": The date of the bill if present.
4. "items": A list of all line items / products purchased in the bill table.

For each item row, extract:
- "name": Full clean product name (e.g., "Tata Salt", "Gold Winner Sunflower Oil", "Aashirvaad Atta", "Rin Soap Bar").
- "brand": Brand name if identifiable (e.g., "Tata", "Gold Winner", "Aashirvaad", "HUL").
- "subName": Variant, flavor, or pack info (e.g., "1kg", "500ml", "Refill Pack", "Blue").
- "qty": Quantity purchased as a numeric value (default 1 if unclear).
- "purchasePrice": Purchase rate / unit cost price as a number (cost per 1 unit).
- "salesPrice": Selling price or MRP. If MRP is specified on bill, use MRP. If MRP is absent, calculate as purchasePrice * 1.15 (15% markup), rounded to 2 decimals.
- "unitType": Packaging unit (e.g., "pcs", "kg", "g", "L", "ml", "packet", "box", "can", "bag"). Default "pcs".
- "hsnCode": 4 to 8 digit HSN code if printed in the invoice row.
- "size": Measurement size string (e.g., "1kg", "500ml", "100g") if available.

Return a STRICT JSON object in this format:
{
  "supplierName": "Vendor / Supplier Name or Walk-in Supplier",
  "invoiceNo": "Invoice Number or empty string",
  "invoiceDate": "Date or empty string",
  "items": [
    {
      "name": "Product Name",
      "brand": "Brand Name",
      "subName": "Variant / Pack",
      "qty": 1,
      "purchasePrice": 10.0,
      "salesPrice": 12.0,
      "unitType": "pcs",
      "hsnCode": "123456",
      "size": "1kg"
    }
  ]
}
`;

    const requestPayload = {
      contents: [
        {
          parts: [
            { text: promptText },
            {
              inlineData: {
                mimeType: "image/jpeg",
                data: base64Data,
              },
            },
          ],
        },
      ],
      generationConfig: {
        responseMimeType: "application/json",
        temperature: 0.2,
      },
    };

    const data = await generateGeminiContent({
      model,
      contents: requestPayload.contents,
      generationConfig: requestPayload.generationConfig,
      serviceName: "billScannerService",
      errorPrefix: "AI Scan",
    });
    const candidate = data?.candidates?.[0]?.content?.parts?.[0]?.text;
    if (!candidate) {
      throw new Error("No readable text or items found in the bill photo.");
    }

    let parsedResult;
    try {
      parsedResult = JSON.parse(candidate);
    } catch (parseErr) {
      console.warn("[billScannerService] JSON parse error on candidate:", candidate);
      // Attempt regex extraction of JSON block
      const jsonMatch = candidate.match(/\{[\s\S]*\}/);
      if (jsonMatch) {
        parsedResult = JSON.parse(jsonMatch[0]);
      } else {
        throw new Error("Could not parse bill data structure.");
      }
    }

    const rawItems = Array.isArray(parsedResult.items) ? parsedResult.items : [];
    const timestampSuffix = Date.now().toString().slice(-4);

    const formattedItems = rawItems
      .filter((it) => it && (it.name || it.itemName))
      .map((it, idx) => {
        const rawName = String(it.name || it.itemName || "").trim();
        const brand = String(it.brand || "").trim();
        const subName = String(it.subName || it.variant || it.size || "").trim();
        const qty = Math.max(1, Number(it.qty) || 1);
        const purchasePrice = Math.max(0, Number(it.purchasePrice || it.rate || it.costPrice || 0));
        let salesPrice = Number(it.salesPrice || it.mrp || 0);
        if (salesPrice <= 0 && purchasePrice > 0) {
          salesPrice = Math.round(purchasePrice * 1.15 * 100) / 100;
        }

        const hsnCode = String(it.hsnCode || "").trim();
        const derived = hsnCode ? deriveCategoryFromHSN(hsnCode) : null;
        const category = derived?.fullCategory || "General";
        const subcategory = derived?.subcategory || "";

        return {
          id: `DOC-${timestampSuffix}-${idx + 1}`,
          barcode: `DOC-${timestampSuffix}-${idx + 1}`,
          name: rawName,
          brand,
          subName,
          variant: subName,
          image: "",
          purchasePrice,
          salesPrice,
          qty,
          unitType: it.unitType || "pcs",
          size: it.size || subName || "",
          category,
          categoryId: "",
          categoryName: category,
          subcategoryId: "",
          subcategoryName: subcategory,
          hsnCode,
          description: derived?.description || "",
          hsnCategory: category,
          hsnKeywords: derived?.keywords || [],
        };
      });

    return {
      success: true,
      supplierName: String(parsedResult.supplierName || "").trim() || "Walk-in Supplier",
      invoiceNo: String(parsedResult.invoiceNo || "").trim(),
      invoiceDate: String(parsedResult.invoiceDate || "").trim(),
      items: formattedItems,
    };
  } catch (error) {
    console.error("[billScannerService] Error parsing bill:", error);
    return {
      success: false,
      supplierName: "Walk-in Supplier",
      invoiceNo: "",
      invoiceDate: "",
      items: [],
      error: error.message || "Failed to scan bill document",
    };
  }
}
