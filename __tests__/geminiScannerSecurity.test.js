jest.mock("react-native-fs", () => ({
  readFile: jest.fn().mockResolvedValue("bW9ja2Jhc2U2NA=="),
}));

import fs from "fs";
import path from "path";
import { parseBillImage } from "../src/services/billScannerService";
import { parseMenuImage } from "../src/services/menuScannerService";
import { generateGeminiContent, getGeminiProxyUrl } from "../src/services/geminiProxyService";

describe("Gemini Scanner Services & Security Architecture", () => {
  const originalFetch = global.fetch;

  afterEach(() => {
    global.fetch = originalFetch;
    jest.clearAllMocks();
  });

  test("Client scanner services do not contain hardcoded API keys or direct Gemini API URLs", () => {
    const files = [
      "src/services/billScannerService.js",
      "src/services/menuScannerService.js",
      "src/services/productPhotoScannerService.js",
      "src/services/geminiProxyService.js",
    ];
    for (const rel of files) {
      const content = fs.readFileSync(path.join(process.cwd(), rel), "utf8");
      expect(content).not.toMatch(/AQ\.[A-Za-z0-9_-]{10,}/);
      expect(content).not.toMatch(/DEFAULT_GEMINI_API_KEY/);
      expect(content).not.toMatch(/generativelanguage\.googleapis\.com/);
    }
  });

  test("generateGeminiContent sends request to backend Cloud Function proxy and unwraps onCall result", async () => {
    global.fetch = jest.fn(async () => ({
      ok: true,
      json: async () => ({
        result: {
          candidates: [{ content: { parts: [{ text: "{}" }] } }],
        },
      }),
    }));

    const data = await generateGeminiContent({
      model: "gemini-3.8-flash",
      contents: [{ parts: [{ text: "hello" }] }],
      generationConfig: { responseMimeType: "application/json", temperature: 0.1 },
    });

    expect(global.fetch).toHaveBeenCalledTimes(1);
    const [url, options] = global.fetch.mock.calls[0];
    expect(url).toBe(getGeminiProxyUrl());
    expect(url).not.toContain("generativelanguage.googleapis.com");
    expect(options.method).toBe("POST");
    const parsedBody = JSON.parse(options.body);
    expect(parsedBody.data.model).toBe("gemini-3.8-flash");
    expect(data.candidates).toHaveLength(1);
  });

  test("parseBillImage parses invoice items cleanly through backend proxy", async () => {
    global.fetch = jest.fn(async () => ({
      ok: true,
      json: async () => ({
        result: {
          candidates: [
            {
              content: {
                parts: [
                  {
                    text: JSON.stringify({
                      supplierName: "Sri Murugan Traders",
                      invoiceNo: "INV-402",
                      invoiceDate: "2026-12-17",
                      items: [
                        {
                          name: "Tata Salt",
                          brand: "Tata",
                          subName: "1kg",
                          qty: 5,
                          purchasePrice: 20,
                          salesPrice: 0,
                          unitType: "kg",
                          hsnCode: "25010010",
                          size: "1kg",
                        },
                      ],
                    }),
                  },
                ],
              },
            },
          ],
        },
      }),
    }));

    const res = await parseBillImage({ base64: "ZmFrZWJpbGw=" });
    expect(res.success).toBe(true);
    expect(res.supplierName).toBe("Sri Murugan Traders");
    expect(res.invoiceNo).toBe("INV-402");
    expect(res.items).toHaveLength(1);
    expect(res.items[0]).toMatchObject({
      name: "Tata Salt",
      brand: "Tata",
      qty: 5,
      purchasePrice: 20,
      salesPrice: 23,
      unitType: "kg",
      hsnCode: "25010010",
    });
  });

  test("parseMenuImage parses restaurant dishes and diet types cleanly through backend proxy", async () => {
    global.fetch = jest.fn(async () => ({
      ok: true,
      json: async () => ({
        result: {
          candidates: [
            {
              content: {
                parts: [
                  {
                    text: JSON.stringify({
                      restaurantName: "Anjappar Mess",
                      items: [
                        {
                          name: "Chicken Biryani",
                          price: 180,
                          costPrice: 90,
                          category: "Rice & Biryani",
                          variants: [{ name: "Half", price: 110 }],
                        },
                        {
                          name: "Masala Dosa",
                          price: 70,
                          costPrice: 30,
                          category: "Snacks",
                        },
                      ],
                    }),
                  },
                ],
              },
            },
          ],
        },
      }),
    }));

    const res = await parseMenuImage({ base64: "ZmFrZW1lbnU=" });
    expect(res.success).toBe(true);
    expect(res.restaurantName).toBe("Anjappar Mess");
    expect(res.items).toHaveLength(2);
    expect(res.items[0]).toMatchObject({
      name: "Chicken Biryani",
      price: 180,
      dietType: "non-veg",
      hasVariants: true,
    });
    expect(res.items[1]).toMatchObject({
      name: "Masala Dosa",
      price: 70,
      dietType: "veg",
      hasVariants: false,
    });
  });
});
