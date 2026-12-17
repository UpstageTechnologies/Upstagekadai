import RNFS from "react-native-fs";
import { generateGeminiContent } from "./geminiProxyService";

/**
 * Parses a restaurant food menu card, board, printed sheet, or photo using Google Gemini Vision AI.
 * Handles English, Tamil (தமிழ்), Tanglish, handwritten, or printed menus.
 * 
 * @param {Object} params
 * @param {string} params.imageUri - Local file path (file:// or raw path)
 * @param {string} [params.base64] - Base64 encoded image data if already available
 * @returns {Promise<{ success: boolean, restaurantName: string, items: Array, error?: string }>}
 */
export async function parseMenuImage({ imageUri, base64 }) {
  try {
    let base64Data = base64;
    if (!base64Data) {
      if (!imageUri) {
        throw new Error("No menu image provided for scanning.");
      }
      let cleanPath = decodeURIComponent(imageUri.replace(/^file:\/\//, ""));
      for (let attempt = 0; attempt < 3; attempt++) {
        try {
          base64Data = await RNFS.readFile(cleanPath, "base64");
          if (base64Data && base64Data.length > 0) break;
        } catch (readErr1) {
          if (!cleanPath.startsWith("/")) {
            cleanPath = "/" + cleanPath;
          }
          try {
            base64Data = await RNFS.readFile(cleanPath, "base64");
            if (base64Data && base64Data.length > 0) break;
          } catch (readErr2) {}
        }
        await new Promise((resolve) => setTimeout(resolve, 150));
      }
    }

    if (!base64Data || !base64Data.trim()) {
      throw new Error("Failed to read menu image data from storage.");
    }

    const model = "gemini-3.8-flash";

    const promptText = `
You are an expert OCR scanner and menu parser for Indian restaurants, hotels, cafes, dhabas, and food stalls.
Carefully analyze ALL the text in this image. The text may be printed on a menu card, handwritten on a board/paper, in English, Tamil (தமிழ்), or Tanglish.

YOUR MISSION:
Detect and extract EVERY SINGLE food dish, beverage, meal, combo, or snack item mentioned in the image with its price.

Extraction rules for each item:
1. "name": The clean food dish name in English or common Indian transliteration (e.g., "Chicken Biryani", "Mutton Chukka", "Parotta", "Chappathi", "Masala Dosa", "Idly", "Filter Coffee", "Tea", "Meals", "Fried Rice", "Paneer Butter Masala").
   - If written in Tamil script (e.g., "தோசை", "பரோட்டா", "இட்லி", "சிக்கன் பிரியாணி", "சாப்பாடு"), translate or transliterate to standard English name (e.g. "Dosa", "Parotta", "Idly", "Chicken Biryani", "Meals").
   - Strip out item numbers like "1.", "2.", "•", etc.
2. "price": The selling price in Indian Rupees as a numeric number (e.g. 150, 40, 25, 10).
   - If written with "Rs.", "₹", "/-", or "= 150", extract just the number.
   - If variants exist (e.g. "Half 90 / Full 160"), use the base price (90 or 160).
   - If NO price is mentioned in the text for that dish, estimate a reasonable default price or set 0.
3. "costPrice": Estimated cost price (approx 40-50% of price, or 0).
4. "category": Best restaurant category:
   - "Starters" (soups, starters, chicken 65, tandoori, tikka, dry items)
   - "Main Course" (gravies, curries, meals, chapati, dal, sabzi)
   - "Rice & Biryani" (biryani, fried rice, pulao, variety rice)
   - "Breads" (parotta, naan, roti, kulcha, rumali)
   - "Beverages" (tea, coffee, juice, shake, soda, lassi, water)
   - "Desserts" (ice cream, payasam, gulab jamun, sweets)
   - "Snacks" (dosa, idly, vada, samosa, poori, bajji, puff)
   - "Combos" (combos, thali)
5. "dietType":
   - "non-veg" if it contains chicken, mutton, beef, pork, fish, prawn, seafood, crab, meat, or non-veg keywords.
   - "egg" if it contains egg, omelette, muttai, egg curry.
   - "veg" for all vegetarian dishes.
6. "description": Short description or empty string "".
7. "variants": If portion sizes/variants are listed, return array of { "name": "...", "price": ... }, otherwise [].

Return a STRICT JSON object in this format:
{
  "restaurantName": "Restaurant Name if visible or empty string",
  "items": [
    {
      "name": "Chicken Biryani",
      "price": 180,
      "costPrice": 90,
      "category": "Rice & Biryani",
      "dietType": "non-veg",
      "description": "",
      "variants": []
    }
  ]
}

IMPORTANT: Even if there is only 1 dish or line of text visible, extract it! Do not return an empty list if any food-related text exists.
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
        temperature: 0.1,
      },
    };

    const data = await generateGeminiContent({
      model,
      contents: requestPayload.contents,
      generationConfig: requestPayload.generationConfig,
      serviceName: "menuScannerService",
      errorPrefix: "AI Menu Scan",
    });
    const candidate = data?.candidates?.[0]?.content?.parts?.[0]?.text;
    if (!candidate) {
      throw new Error("No readable dishes or menu items found in the photo.");
    }

    let parsedResult;
    try {
      const cleanedCandidate = candidate
        .replace(/```json/gi, "")
        .replace(/```/g, "")
        .trim();
      parsedResult = JSON.parse(cleanedCandidate);
    } catch (parseErr) {
      console.warn("[menuScannerService] JSON parse error on candidate:", candidate);
      const jsonMatch = candidate.match(/\{[\s\S]*\}|\[[\s\S]*\]/);
      if (jsonMatch) {
        parsedResult = JSON.parse(jsonMatch[0]);
      } else {
        throw new Error("Could not parse menu data structure.");
      }
    }

    const rawItems = Array.isArray(parsedResult)
      ? parsedResult
      : Array.isArray(parsedResult?.items)
      ? parsedResult.items
      : Array.isArray(parsedResult?.dishes)
      ? parsedResult.dishes
      : Array.isArray(parsedResult?.foodItems)
      ? parsedResult.foodItems
      : Array.isArray(parsedResult?.menu)
      ? parsedResult.menu
      : [];

    const timestampSuffix = Date.now().toString().slice(-4);

    const formattedItems = rawItems
      .filter((it) => it && (it.name || it.itemName || it.dishName || it.title))
      .map((it, idx) => {
        const rawName = String(it.name || it.itemName || it.dishName || it.title || "").trim();
        const price = Math.max(0, Number(it.price || it.sellingPrice || it.rate || 0));
        const costPrice = Math.max(0, Number(it.costPrice || it.purchasePrice || 0));
        let diet = String(it.dietType || "").toLowerCase();
        if (!["veg", "non-veg", "egg"].includes(diet)) {
          const lower = rawName.toLowerCase();
          if (
            lower.includes("chicken") ||
            lower.includes("mutton") ||
            lower.includes("fish") ||
            lower.includes("prawn") ||
            lower.includes("beef") ||
            lower.includes("pork") ||
            lower.includes("meat") ||
            lower.includes("keema") ||
            lower.includes("sukka") ||
            lower.includes("chukka") ||
            lower.includes("boti") ||
            lower.includes("crab")
          ) {
            diet = "non-veg";
          } else if (
            lower.includes("egg") ||
            lower.includes("omelette") ||
            lower.includes("omlet") ||
            lower.includes("muttai")
          ) {
            diet = "egg";
          } else {
            diet = "veg";
          }
        }

        const category = String(it.category || "Main Course").trim();
        const description = String(it.description || "").trim();
        const variants = Array.isArray(it.variants)
          ? it.variants
              .filter((v) => v && v.name && Number(v.price) > 0)
              .map((v) => ({ name: String(v.name).trim(), price: Number(v.price) }))
          : [];

        return {
          id: `MENU-${timestampSuffix}-${idx + 1}`,
          barcode: `FOOD-${timestampSuffix}-${idx + 1}`,
          name: rawName,
          itemName: rawName,
          price,
          salesPrice: price,
          purchasePrice: costPrice,
          category: category || "Main Course",
          dietType: diet,
          description,
          variants,
          hasVariants: variants.length > 0,
          isAvailable: true,
          imageUrl: null,
          image: null,
        };
      });

    return {
      success: true,
      restaurantName: String(parsedResult?.restaurantName || "").trim(),
      items: formattedItems,
    };
  } catch (error) {
    console.error("[menuScannerService] Error parsing menu:", error);
    return {
      success: false,
      restaurantName: "",
      items: [],
      error: error.message || "Failed to scan menu photo",
    };
  }
}
