jest.mock("react-native-fs", () => ({
  readFile: jest.fn().mockResolvedValue("bW9ja2Jhc2U2NA=="),
}));

jest.mock("@react-native-async-storage/async-storage", () => ({
  getItem: jest.fn().mockResolvedValue(null),
}));

import RNFS from "react-native-fs";
import { predictInventoryProductsFromPhoto } from "../src/services/productPhotoScannerService";

describe("Product Photo Scanner Service (Predict Existing Inventory Products)", () => {
  const originalFetch = global.fetch;

  const sampleInventory = [
    {
      id: "inv-1",
      barcode: "8901058851234",
      itemName: "Gold Winner Sunflower Oil",
      brand: "Gold Winner",
      subName: "1L Pouch",
      size: "1L",
      unitType: "L",
      purchasePrice: 135,
      salesPrice: 155,
      quantity: 12,
      category: "Cooking Oil",
      categoryId: "cat-oil",
      categoryName: "Cooking Oil",
      subcategoryId: "sub-sunflower",
      subcategoryName: "Sunflower Oil",
      hsnCode: "15121910",
      image: "https://example.com/gold-winner.jpg",
    },
    {
      id: "inv-2",
      barcode: "8901030123456",
      itemName: "Tata Salt",
      brand: "Tata",
      subName: "1kg",
      size: "1kg",
      unitType: "kg",
      purchasePrice: 22,
      salesPrice: 28,
      quantity: 40,
      category: "Groceries",
      hsnCode: "25010010",
      image: "https://example.com/tata-salt.jpg",
    },
    {
      id: "inv-3",
      barcode: "8901491101837",
      itemName: "Kurkure Masala Munch",
      brand: "Kurkure",
      subName: "78g",
      size: "78g",
      unitType: "packet",
      purchasePrice: 16,
      salesPrice: 20,
      quantity: 25,
      category: "Snacks",
      image: "https://example.com/kurkure.jpg",
    },
  ];

  afterEach(() => {
    global.fetch = originalFetch;
    jest.clearAllMocks();
  });

  test("Identifies multiple arranged products from photo and loads all stored inventory details", async () => {
    global.fetch = jest.fn(async () => ({
      ok: true,
      json: async () => ({
        candidates: [
          {
            content: {
              parts: [
                {
                  text: JSON.stringify({
                    matches: [
                      {
                        inventoryIdx: 0,
                        inventoryId: "inv-1",
                        detectedName: "Gold Winner Sunflower Oil 1L",
                        detectedQty: 2,
                        confidence: "high",
                      },
                      {
                        inventoryIdx: 1,
                        inventoryId: "inv-2",
                        detectedName: "Tata Salt 1kg",
                        detectedQty: 3,
                        confidence: "high",
                      },
                    ],
                    unmatchedCount: 1,
                  }),
                },
              ],
            },
          },
        ],
      }),
    }));

    const result = await predictInventoryProductsFromPhoto({
      base64: "ZmFrZWltYWdl",
      inventoryItems: sampleInventory,
    });

    expect(result.success).toBe(true);
    expect(result.unmatchedCount).toBe(1);
    expect(result.items).toHaveLength(2);

    expect(result.items[0]).toMatchObject({
      id: "inv-1",
      barcode: "8901058851234",
      name: "Gold Winner Sunflower Oil",
      brand: "Gold Winner",
      subName: "1L Pouch",
      size: "1L",
      unitType: "L",
      purchasePrice: 135,
      salesPrice: 155,
      qty: 2,
      categoryId: "cat-oil",
      categoryName: "Cooking Oil",
      subcategoryId: "sub-sunflower",
      subcategoryName: "Sunflower Oil",
      hsnCode: "15121910",
      image: "https://example.com/gold-winner.jpg",
      currentStock: 12,
      confidence: "high",
    });

    expect(result.items[1]).toMatchObject({
      id: "inv-2",
      barcode: "8901030123456",
      name: "Tata Salt",
      brand: "Tata",
      purchasePrice: 22,
      salesPrice: 28,
      qty: 3,
    });
  });

  test("Aggregates duplicate detections of the same inventory product and falls back to name matching", async () => {
    global.fetch = jest.fn(async () => ({
      ok: true,
      json: async () => ({
        candidates: [
          {
            content: {
              parts: [
                {
                  text: "```json\n" + JSON.stringify({
                    matches: [
                      {
                        inventoryIdx: null,
                        inventoryId: "",
                        detectedName: "Kurkure Masala Munch 78g",
                        detectedQty: 2,
                        confidence: "medium",
                      },
                      {
                        inventoryIdx: 2,
                        inventoryId: "inv-3",
                        detectedName: "Kurkure",
                        detectedQty: 4,
                        confidence: "high",
                      },
                    ],
                    unmatchedCount: 0,
                  }) + "\n```",
                },
              ],
            },
          },
        ],
      }),
    }));

    const result = await predictInventoryProductsFromPhoto({
      imageUri: "file:///tmp/arranged_snacks.jpg",
      inventoryItems: sampleInventory,
    });

    expect(RNFS.readFile).toHaveBeenCalledWith("/tmp/arranged_snacks.jpg", "base64");
    expect(result.success).toBe(true);
    expect(result.items).toHaveLength(1);
    expect(result.items[0]).toMatchObject({
      id: "inv-3",
      name: "Kurkure Masala Munch",
      brand: "Kurkure",
      purchasePrice: 16,
      salesPrice: 20,
      qty: 6,
      confidence: "high",
    });
  });

  test("Does not match null inventoryIdx to index 0 when detectedName does not match inventory", async () => {
    global.fetch = jest.fn(async () => ({
      ok: true,
      json: async () => ({
        candidates: [
          {
            content: {
              parts: [
                {
                  text: JSON.stringify({
                    matches: [
                      {
                        inventoryIdx: null,
                        inventoryId: "",
                        detectedName: "Unknown Shampoo Bottle",
                        detectedQty: 1,
                        confidence: "low",
                      },
                    ],
                    unmatchedCount: 1,
                  }),
                },
              ],
            },
          },
        ],
      }),
    }));

    const result = await predictInventoryProductsFromPhoto({
      base64: "ZmFrZWltYWdl",
      inventoryItems: sampleInventory,
    });

    expect(result.success).toBe(true);
    expect(result.items).toHaveLength(0);
    expect(result.unmatchedCount).toBe(1);
  });

  test("Returns clean error when inventory is empty", async () => {
    const result = await predictInventoryProductsFromPhoto({
      base64: "ZmFrZWltYWdl",
      inventoryItems: [],
    });

    expect(result.success).toBe(false);
    expect(result.items).toEqual([]);
    expect(result.error).toContain("No products found in your inventory");
  });

  test("Handles API failure gracefully", async () => {
    global.fetch = jest.fn(async () => ({
      ok: false,
      status: 500,
      text: async () => "Internal Server Error",
    }));

    const result = await predictInventoryProductsFromPhoto({
      base64: "ZmFrZWltYWdl",
      inventoryItems: sampleInventory,
    });

    expect(result.success).toBe(false);
    expect(result.items).toEqual([]);
    expect(result.error).toContain("500");
  });
});
