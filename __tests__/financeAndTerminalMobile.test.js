import fs from "node:fs";
import path from "node:path";

jest.mock("firebase/firestore", () => ({
  addDoc: jest.fn(),
  collection: jest.fn(),
  deleteDoc: jest.fn(),
  doc: jest.fn(),
  getDoc: jest.fn(),
  getDocs: jest.fn(),
  onSnapshot: jest.fn(),
  query: jest.fn(),
  runTransaction: jest.fn(),
  serverTimestamp: jest.fn(),
  setDoc: jest.fn(),
  updateDoc: jest.fn(),
  where: jest.fn(),
  writeBatch: jest.fn(),
}));

jest.mock("@react-native-async-storage/async-storage", () => ({
  getItem: jest.fn(async () => null),
  setItem: jest.fn(async () => {}),
  removeItem: jest.fn(async () => {}),
}));

import { hashPasswordSync, verifyPasswordSync } from "../src/utils/cryptoUtils";
import {
  EXPENSE_STATUS,
  FINANCE_ROLES,
  canApproveExpense,
  computeMobileFinancialSnapshot,
  isStaffActiveAndApproved,
} from "../src/utils/financeMobileService";
import { generateUniqueTerminalCode, normalizeTerminalCode } from "../src/utils/terminalMobileService";

describe("Mobile Finance Manager, Terminal Integration & Inventory Route Fix", () => {
  test("cryptoUtils produces kadai_v1$ hash and verifies both hashed and legacy passwords", () => {
    const hashed = hashPasswordSync("finPass123");
    expect(hashed.startsWith("kadai_v1$")).toBe(true);
    expect(verifyPasswordSync("finPass123", hashed, undefined)).toBe(true);
    expect(verifyPasswordSync("wrongPass", hashed, undefined)).toBe(false);
    expect(verifyPasswordSync("legacy123", undefined, "legacy123")).toBe(true);
  });

  test("Finance Manager approval & self-approval guards work accurately", () => {
    expect(
      isStaffActiveAndApproved({
        role: "finance_manager",
        status: "active",
        isActive: true,
        approvalStatus: "approved",
      })
    ).toBe(true);

    expect(
      isStaffActiveAndApproved({
        role: "finance_manager",
        status: "active",
        isActive: true,
        approvalStatus: "pending",
      })
    ).toBe(false);

    const fmActor = {
      isStaff: true,
      role: FINANCE_ROLES.FINANCE_MANAGER,
      actorId: "FIN-01",
      approvalLimit: 10000,
    };

    expect(canApproveExpense(fmActor, { amount: 2500, requestedById: "ACC-01" }).allowed).toBe(true);
    expect(canApproveExpense(fmActor, { amount: 25000, requestedById: "ACC-01" }).allowed).toBe(false);
    expect(canApproveExpense(fmActor, { amount: 500, requestedById: "FIN-01" }).allowed).toBe(false);
  });

  test("computeMobileFinancialSnapshot deduplicates sales/online/purchases and excludes unapproved expenses", () => {
    const now = Date.now();
    const snap = computeMobileFinancialSnapshot({
      salesList: [
        {
          id: "s1",
          billNo: "TRM-1",
          terminalId: "t1",
          grossTotal: 1000,
          discountTotal: 50,
          totalAmount: 950,
          paymentMethod: "Cash",
          items: [{ productId: "p1", qty: 1, purchasePrice: 300 }],
          createdAtMs: now,
        },
        {
          id: "s2",
          billNo: "ONL-1",
          onlineOrderId: "o1",
          orderType: "ONLINE",
          totalAmount: 400,
          paymentMethod: "UPI",
          items: [{ productId: "p2", qty: 1, purchasePrice: 100 }],
          createdAtMs: now,
        },
      ],
      onlineOrders: [
        { id: "o1", orderId: "ONL-1", status: "Delivered", totalAmount: 400, createdAtMs: now },
      ],
      purchasesList: [
        { id: "pur1", billNo: "PUR-1", supplierName: "Fresh", totalAmount: 500, paidAmount: 200, paymentMode: "Credit", createdAtMs: now },
      ],
      invoicesList: [
        { id: "inv1", billNo: "PUR-1", supplierName: "Fresh", total: 500, paymentMode: "Credit", createdAtMs: now },
      ],
      expensesList: [
        { id: "e1", category: "Rent", amount: 150, status: EXPENSE_STATUS.PAID, paymentMethod: "Cash", createdAtMs: now },
        { id: "e2", category: "Marketing", amount: 900, status: EXPENSE_STATUS.PENDING_APPROVAL, paymentMethod: "Cash", createdAtMs: now },
      ],
      bankAccounts: [{ id: "b1", bankName: "HDFC", openingBalance: 5000, isPrimary: true, isActive: true }],
      customersList: [{ id: "9876543210", creditBalance: 250 }],
      terminals: [{ id: "t1", name: "Counter 1", code: "TRM-01" }],
      timeframe: "all",
    });

    expect(snap.kpis.netSales).toBe(1350); // (1000 + 400) - 50
    expect(snap.kpis.cogs).toBe(400);
    expect(snap.kpis.grossProfit).toBe(950);
    expect(snap.kpis.approvedExpenses).toBe(150);
    expect(snap.kpis.netProfit).toBe(800);
    expect(snap.kpis.accountsPayable).toBe(300);
    expect(snap.kpis.accountsReceivable).toBe(250);
    expect(snap.kpis.cashInHand).toBe(800); // 950 cash sale - 150 paid cash expense
    expect(snap.kpis.bankBalance).toBe(5400); // 5000 + 400 UPI
  });

  test("InventoryScreen RetailInventoryScreen safely defines route fallback before rendering WasteManagementScreen", () => {
    const content = fs.readFileSync(path.resolve(__dirname, "../src/screens/InventoryScreen.jsx"), "utf8");
    expect(content).toContain("route: passedRoute");
    expect(content).toContain("const route = passedRoute || { params: {} };");
    expect(content).toContain("<WasteManagementScreen navigation={navigation} route={route} />");
  });

  test("terminalMobileService generates unique terminal codes and normalizes them", () => {
    expect(normalizeTerminalCode(" htl 01 ")).toBe("HTL01");
    const c1 = generateUniqueTerminalCode([], "Ground Floor");
    const c2 = generateUniqueTerminalCode([{ code: c1 }], "Ground Floor");
    expect(c1).not.toBe(c2);
  });
});
