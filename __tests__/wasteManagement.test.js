import {
  calculateWasteLoss,
  validateWasteInput,
  calculateWasteStats,
  logWasteRecord,
  WASTE_REASONS,
} from "../src/utils/wasteManagementService";

const mockTransaction = {
  get: jest.fn(),
  update: jest.fn(),
  set: jest.fn(),
};

const mockRunTransaction = jest.fn(async (db, transactionCallback) => {
  return await transactionCallback(mockTransaction);
});

jest.mock("firebase/firestore", () => ({
  collection: jest.fn((db, ...pathSegments) => ({
    type: "collection",
    path: pathSegments.join("/"),
  })),
  doc: jest.fn((...args) => {
    if (args.length === 1 && args[0]?.type === "collection") {
      return { id: `auto_doc_${Date.now()}_${Math.random()}`, path: `${args[0].path}/auto` };
    }
    const [, ...segments] = args;
    return { id: segments[segments.length - 1], path: segments.join("/") };
  }),
  runTransaction: (...args) => mockRunTransaction(...args),
  serverTimestamp: jest.fn(() => ({ _methodName: "serverTimestamp" })),
  onSnapshot: jest.fn(),
}));

describe("Waste & Spoilage Management - Professional Loss Tracking Tests", () => {
  const fakeDb = {};
  const testUid = "user_merchant_456";

  beforeEach(() => {
    jest.clearAllMocks();
  });

  // 1. Financial Cost Calculation
  test("1. Financial loss is calculated strictly from purchase cost, not selling price", () => {
    const costPrice = 45.5;
    const qty = 4;
    const loss = calculateWasteLoss(costPrice, qty);
    expect(loss).toBe(182); // 45.5 * 4 = 182.00
  });

  // 2. Input Validation
  test("2. Rejects invalid quantity or quantity exceeding available stock", () => {
    expect(() =>
      validateWasteInput({ uid: testUid, itemId: "item_1", wastedQty: -1 })
    ).toThrow("greater than zero");

    expect(() =>
      validateWasteInput({ uid: testUid, itemId: "item_1", wastedQty: "invalid" })
    ).toThrow("valid number");

    expect(() =>
      validateWasteInput({ uid: testUid, itemId: "item_1", wastedQty: 10, availableStock: 5 })
    ).toThrow("cannot exceed currently available stock");
  });

  // 3. Retail Shop Product Waste (Inventory Reduction & Loss Record)
  test("3. Retail shop product waste reduces inventory stock and records loss", async () => {
    const productId = "prod_bread_10";
    const initialProduct = {
      itemName: "Milk Bread 400g",
      quantity: 15,
      purchasePrice: 28,
      salesPrice: 40,
      unitType: "packet",
      category: "Bakery",
    };

    mockTransaction.get.mockResolvedValueOnce({
      exists: () => true,
      data: () => initialProduct,
    });

    const result = await logWasteRecord({
      db: fakeDb,
      uid: testUid,
      itemId: productId,
      itemType: "shop_product",
      wastedQty: 3,
      reason: "Expired / Past Shelf Life",
      notes: "Past sell-by date on shelf",
      reportedBy: "Staff Kumar",
      shopMode: "local",
    });

    expect(result.success).toBe(true);
    expect(result.totalLoss).toBe(84); // 3 * ₹28 = ₹84
    expect(result.remainingQuantity).toBe(12);

    // Verify inventory update
    expect(mockTransaction.update).toHaveBeenCalledWith(
      expect.objectContaining({ id: productId }),
      expect.objectContaining({ quantity: 12 })
    );

    // Verify record creation
    expect(mockTransaction.set).toHaveBeenCalled();
  });

  // 4. Restaurant Kitchen Raw Material Waste (Spoilage, Burn, Spillage)
  test("4. Restaurant kitchen raw material waste deducts raw material stock and records loss", async () => {
    const rawId = "raw_tomatoes_50";
    const initialRaw = {
      name: "Fresh Farm Tomatoes",
      stockQuantity: 20,
      costPerUnit: 35,
      unit: "kg",
      category: "Produce",
    };

    mockTransaction.get.mockResolvedValueOnce({
      exists: () => true,
      data: () => initialRaw,
    });

    const result = await logWasteRecord({
      db: fakeDb,
      uid: testUid,
      itemId: rawId,
      itemType: "restaurant_raw_material",
      wastedQty: 5,
      reason: "Kitchen Spoilage / Rotten",
      notes: "Damaged in cold room moisture",
      reportedBy: "Head Chef",
    });

    expect(result.success).toBe(true);
    expect(result.totalLoss).toBe(175); // 5 * ₹35 = ₹175
    expect(result.remainingQuantity).toBe(15);

    // Verify raw_materials stockQuantity update
    expect(mockTransaction.update).toHaveBeenCalledWith(
      expect.objectContaining({ id: rawId }),
      expect.objectContaining({ stockQuantity: 15 })
    );
  });

  // 5. Aggregate Analytics & Pareto Top Loss Items
  test("5. Correctly aggregates total loss, today's loss, and top 5 loss items", () => {
    const today = new Date();
    const mockRecords = [
      { productName: "Milk Bread", totalLoss: 150, wastedQuantity: 5, parsedDate: today, reason: "Expired / Past Shelf Life" },
      { productName: "Tomatoes", totalLoss: 210, wastedQuantity: 6, parsedDate: today, reason: "Kitchen Spoilage / Rotten" },
      { productName: "Chicken Patty", totalLoss: 450, wastedQuantity: 10, parsedDate: today, reason: "Burnt / Cooking Mistake" },
      { productName: "Butter", totalLoss: 300, wastedQuantity: 3, parsedDate: today, reason: "Freezer / Power Failure" },
    ];

    const stats = calculateWasteStats(mockRecords);

    // Total Loss: 150 + 210 + 450 + 300 = 1110
    expect(stats.totalLoss).toBe(1110);
    expect(stats.todayLoss).toBe(1110);
    expect(stats.totalQuantity).toBe(24);

    // Pareto #1 highest loss item should be Chicken Patty (₹450)
    expect(stats.topLossItems[0].name).toBe("Chicken Patty");
    expect(stats.topLossItems[0].totalLoss).toBe(450);

    // Reason breakdown checks
    expect(stats.byReason["Burnt / Cooking Mistake"]).toBe(450);
    expect(stats.byReason["Kitchen Spoilage / Rotten"]).toBe(210);
  });
});
