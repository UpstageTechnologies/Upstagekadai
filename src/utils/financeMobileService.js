import {
  addDoc,
  collection,
  doc,
  getDoc,
  getDocs,
  onSnapshot,
  query,
  runTransaction,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
  writeBatch,
} from "firebase/firestore";

export const FINANCE_ROLES = {
  OWNER: "owner",
  MASTER: "master",
  ADMIN: "admin",
  FINANCE_MANAGER: "finance_manager",
  ACCOUNTANT: "accountant",
  CASHIER: "cashier",
};

export const EXPENSE_CATEGORIES = [
  "Salary",
  "Rent",
  "Electricity",
  "Internet",
  "Transportation",
  "Maintenance",
  "Purchase",
  "Marketing",
  "Office Expenses",
  "Other Expenses",
];

export const SIMPLE_EXPENSE_CATEGORIES = [
  "Rent",
  "Electricity Bill",
  "Water Bill",
  "Internet / Telephone",
  "Maintenance",
  "Transportation",
  "Marketing",
  "Equipment",
  "Other Expenses",
];

export const SALARY_STATUS = {
  PAID: "paid",
  PARTIALLY_PAID: "partially_paid",
  PENDING: "pending",
};

export const INCOME_CATEGORIES = [
  "Service / Consultation",
  "Commission / Rebate",
  "Asset / Scrap Sale",
  "Interest / Bank Credit",
  "Rental Income",
  "Other Income",
];

export const PAYMENT_METHODS = ["Cash", "UPI", "Card", "Bank Transfer", "Cheque"];

export const EXPENSE_STATUS = {
  PENDING_APPROVAL: "pending_approval",
  APPROVED: "approved",
  REJECTED: "rejected",
  PAID: "paid",
  REVERSED: "reversed",
};

export const TIMEFRAMES = [
  { id: "today", label: "Today" },
  { id: "yesterday", label: "Yesterday" },
  { id: "this_week", label: "This Week" },
  { id: "this_month", label: "This Month" },
  { id: "last_month", label: "Last Month" },
  { id: "this_year", label: "This Year" },
  { id: "all", label: "All Time" },
];

export function round2(val) {
  const n = Number(val || 0);
  if (!Number.isFinite(n)) return 0;
  return Math.round((n + Number.EPSILON) * 100) / 100;
}

export function addMoney(...vals) {
  return vals.reduce((sum, v) => Math.round((sum + Math.round((Number(v || 0) + Number.EPSILON) * 100))) , 0) / 100;
}

export function subMoney(a, b) {
  const ca = Math.round((Number(a || 0) + Number.EPSILON) * 100);
  const cb = Math.round((Number(b || 0) + Number.EPSILON) * 100);
  return (ca - cb) / 100;
}

export function formatINR(amount) {
  const n = round2(amount);
  const sign = n < 0 ? "-" : "";
  return `${sign}₹${Math.abs(n).toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

export function toMillis(val) {
  if (!val) return 0;
  if (typeof val === "number") return Number.isFinite(val) ? val : 0;
  if (typeof val?.toMillis === "function") return val.toMillis();
  if (typeof val?.toDate === "function") return val.toDate().getTime();
  if (typeof val?.seconds === "number") return val.seconds * 1000;
  if (typeof val === "string") {
    if (/^\d{4}-\d{2}-\d{2}$/.test(val.trim())) {
      const [y, m, d] = val.trim().split("-").map(Number);
      return new Date(y, m - 1, d, 12, 0, 0, 0).getTime();
    }
    const p = new Date(val).getTime();
    return Number.isNaN(p) ? 0 : p;
  }
  return 0;
}

export function toIsoDate(val) {
  const ms = toMillis(val);
  const d = ms ? new Date(ms) : new Date();
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${y}-${m}-${day}`;
}

export function formatDateShort(val) {
  const ms = toMillis(val);
  if (!ms) return "—";
  return new Date(ms).toLocaleDateString("en-IN", { day: "2-digit", month: "short", year: "numeric" });
}

export function normalizePaymentBucket(method) {
  const raw = String(method || "").trim().toLowerCase();
  if (raw.includes("upi") || raw.includes("qr")) return "upi";
  if (raw.includes("card")) return "card";
  if (raw.includes("bank") || raw.includes("neft") || raw.includes("online") || raw.includes("cheque")) return "bank";
  if (raw === "credit" || raw.includes("khata") || raw.includes("due")) return "credit";
  return "cash";
}

export function getTimeframeBounds(timeframe = "this_month", now = new Date()) {
  const y = now.getFullYear();
  const m = now.getMonth();
  const d = now.getDate();
  switch (timeframe) {
    case "today":
      return { startMs: new Date(y, m, d, 0, 0, 0, 0).getTime(), endMs: new Date(y, m, d, 23, 59, 59, 999).getTime() };
    case "yesterday":
      return { startMs: new Date(y, m, d - 1, 0, 0, 0, 0).getTime(), endMs: new Date(y, m, d - 1, 23, 59, 59, 999).getTime() };
    case "this_week": {
      const dow = now.getDay();
      const diff = dow === 0 ? 6 : dow - 1;
      return { startMs: new Date(y, m, d - diff, 0, 0, 0, 0).getTime(), endMs: new Date(y, m, d, 23, 59, 59, 999).getTime() };
    }
    case "this_month":
      return { startMs: new Date(y, m, 1, 0, 0, 0, 0).getTime(), endMs: new Date(y, m + 1, 0, 23, 59, 59, 999).getTime() };
    case "last_month":
      return { startMs: new Date(y, m - 1, 1, 0, 0, 0, 0).getTime(), endMs: new Date(y, m, 0, 23, 59, 59, 999).getTime() };
    case "this_year":
      return { startMs: new Date(y, 0, 1, 0, 0, 0, 0).getTime(), endMs: new Date(y, 11, 31, 23, 59, 59, 999).getTime() };
    default:
      return { startMs: 0, endMs: Number.MAX_SAFE_INTEGER };
  }
}

export function normalizeRole(raw) {
  const r = String(raw || "").trim().toLowerCase().replace(/[\s-]+/g, "_");
  if (r === "financemanager" || r === "finance") return FINANCE_ROLES.FINANCE_MANAGER;
  return r || "employee";
}

export function isStaffActiveAndApproved(staffDoc) {
  if (!staffDoc) return false;
  if (staffDoc.status === "inactive" || staffDoc.isActive === false) return false;
  const r = normalizeRole(staffDoc.role);
  if (r === FINANCE_ROLES.FINANCE_MANAGER || r === FINANCE_ROLES.ACCOUNTANT) {
    return String(staffDoc.approvalStatus || "approved").toLowerCase() === "approved";
  }
  return true;
}

export function canApproveExpense(actorContext, expenseRecord) {
  if (!actorContext || !expenseRecord) return { allowed: false, reason: "Invalid context" };
  if (!actorContext.isStaff) return { allowed: true, reason: "" };
  const role = normalizeRole(actorContext.role);
  if (role !== FINANCE_ROLES.FINANCE_MANAGER) {
    return { allowed: false, reason: "Only Finance Manager or Store Owner can approve expenses." };
  }
  if (expenseRecord.requestedById && expenseRecord.requestedById === actorContext.actorId) {
    return { allowed: false, reason: "You cannot approve your own expense request." };
  }
  const limit = Number(actorContext.approvalLimit || 0);
  if (limit > 0 && Number(expenseRecord.amount || 0) > limit) {
    return { allowed: false, reason: `Exceeds your approval limit of ₹${limit.toLocaleString("en-IN")}.` };
  }
  return { allowed: true, reason: "" };
}

export function generateReference(prefix = "FIN") {
  const d = new Date();
  const ymd = `${d.getFullYear()}${String(d.getMonth() + 1).padStart(2, "0")}${String(d.getDate()).padStart(2, "0")}`;
  return `${prefix}-${ymd}-${Math.random().toString(36).slice(2, 6).toUpperCase()}`;
}

export function getSalaryMonthKey(value = new Date()) {
  const ms = value instanceof Date ? value.getTime() : toMillis(value);
  const date = new Date(ms || Date.now());
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}`;
}

export function formatSalaryMonth(monthKey) {
  const raw = String(monthKey || "");
  if (!/^\d{4}-\d{2}$/.test(raw)) return raw || "—";
  const [year, month] = raw.split("-").map(Number);
  return new Date(year, month - 1, 1).toLocaleDateString("en-IN", {
    month: "long",
    year: "numeric",
  });
}

export function getSalaryDocId(staffId, salaryMonth) {
  const safeStaffId = String(staffId || "staff").replace(/[^a-zA-Z0-9_-]/g, "_");
  const safeMonth = String(salaryMonth || getSalaryMonthKey()).replace(/[^0-9-]/g, "");
  return `${safeStaffId}_${safeMonth}`;
}

export function deriveMobileSalaryStatus(monthlySalary, amountPaid) {
  const salary = round2(monthlySalary || 0);
  const paid = round2(amountPaid || 0);
  if (salary >= 0 && paid >= salary - 0.01 && (salary > 0 || paid > 0)) return SALARY_STATUS.PAID;
  if (paid > 0) return SALARY_STATUS.PARTIALLY_PAID;
  return SALARY_STATUS.PENDING;
}

export function computeMobileFinancialSnapshot({
  salesList = [],
  onlineOrders = [],
  purchasesList = [],
  invoicesList = [],
  incomesList = [],
  expensesList = [],
  salaryRecords = [],
  staffList = [],
  wasteRecords = [],
  customersList = [],
  bankAccounts = [],
  cashBankTxns = [],
  supplierPayments = [],
  terminals = [],
  shopProducts = [],
  recipes = [],
  timeframe = "this_month",
  terminalFilter = "all",
  actorContext = null,
} = {}) {
  const bounds = getTimeframeBounds(timeframe);
  const inBounds = (ms) => (!ms ? bounds.startMs === 0 : ms >= bounds.startMs && ms <= bounds.endMs);

  const authIds = actorContext?.isStaff && Array.isArray(actorContext?.authorizedTerminalIds) && !actorContext.authorizedTerminalIds.includes("all")
    ? new Set(actorContext.authorizedTerminalIds)
    : null;
  const termAllowed = (tId) => {
    const id = tId || "legacy_counter";
    if (authIds && id !== "all" && !authIds.has(id)) return false;
    if (terminalFilter !== "all" && id !== terminalFilter) return false;
    return true;
  };

  const costMap = new Map();
  for (const p of shopProducts) {
    const cost = Number(p.makingCost ?? p.purchasePrice ?? p.costPrice ?? p.unitCost ?? 0);
    if (cost > 0) {
      if (p.id) costMap.set(String(p.id), cost);
      const key = String(p.itemName || p.name || "").trim().toLowerCase();
      if (key) costMap.set(key, cost);
    }
  }
  for (const r of recipes) {
    const cost = Number(r?.totalMakingCost || r?.makingCost || 0);
    if (cost > 0) {
      if (r.productId) costMap.set(String(r.productId), cost);
      if (r.productName) costMap.set(String(r.productName).trim().toLowerCase(), cost);
    }
  }

  // Deduplicate sales + online orders
  const seenKeys = new Set();
  const unifiedSales = [];

  for (const s of salesList) {
    if (!s) continue;
    if (s.id) seenKeys.add(`id:${s.id}`);
    if (s.billNo) seenKeys.add(`bill:${s.billNo}`);
    if (s.onlineOrderId) seenKeys.add(`online:${s.onlineOrderId}`);
    const status = String(s.transactionStatus || s.status || "completed").toLowerCase();
    const tId = s.terminalId || (s.orderType === "ONLINE" || s.onlineOrderId ? "online_store" : "legacy_counter");
    const totalAmt = round2(s.totalAmount ?? s.total ?? 0);
    const discAmt = round2(Number(s.discountTotal || 0) + Number(s.loyaltyDiscount || 0));
    unifiedSales.push({
      id: s.id,
      source: s.onlineOrderId || s.orderType === "ONLINE" ? "online" : "pos",
      status,
      billNo: s.billNo || s.invoiceId || String(s.id || "").slice(-6),
      createdAtMs: toMillis(s.createdAtMs || s.createdAt || s.billDate),
      grossAmount: round2(s.grossTotal ?? s.subtotal ?? addMoney(totalAmt, discAmt)),
      totalAmount: totalAmt,
      discountTotal: discAmt,
      items: Array.isArray(s.items) ? s.items : [],
      paymentMethod: s.paymentMethod || s.paymentMode || "Cash",
      paymentBucket: normalizePaymentBucket(s.paymentMethod || s.paymentMode),
      terminalId: tId,
      terminalName: s.terminalName || (tId === "online_store" ? "Online Shopping" : "Main Counter"),
      customerName: s.customerName || "Walk-in Customer",
    });
  }

  for (const o of onlineOrders) {
    if (!o) continue;
    const ordId = String(o.id || o.orderDocId || "");
    const ordNo = String(o.orderId || o.billNo || "");
    if ((ordId && seenKeys.has(`online:${ordId}`)) || (ordNo && seenKeys.has(`bill:${ordNo}`))) continue;
    const st = String(o.status || "").toLowerCase();
    if (st !== "delivered" && String(o.paymentStatus || "").toLowerCase() !== "paid") continue;
    const totalAmt = round2(o.totalAmount ?? o.total ?? 0);
    unifiedSales.push({
      id: `online_${ordId}`,
      source: "online",
      status: "completed",
      billNo: ordNo || ordId.slice(-6).toUpperCase(),
      createdAtMs: toMillis(o.deliveredAt || o.updatedAt || o.createdAtMs || o.createdAt),
      grossAmount: totalAmt,
      totalAmount: totalAmt,
      discountTotal: round2(o.discountTotal || 0),
      items: Array.isArray(o.items) ? o.items : [],
      paymentMethod: o.paymentMode || "ONLINE",
      paymentBucket: normalizePaymentBucket(o.paymentMode || "ONLINE"),
      terminalId: o.terminalId || "online_store",
      terminalName: "Online Shopping",
      customerName: o.customerName || "Online Customer",
    });
  }

  // Deduplicate purchases vs invoices
  const seenBills = new Set();
  const dedupPurchases = [];
  for (const p of purchasesList) {
    if (!p) continue;
    const bNo = String(p.billNo || p.invoiceId || p.id || "").trim();
    if (bNo) seenBills.add(bNo.toLowerCase());
    const total = round2(p.totalAmount ?? p.total ?? Number(p.qty || 1) * Number(p.rate || p.purchasePrice || 0));
    const isCredit = normalizePaymentBucket(p.paymentMode) === "credit";
    const paid = p.paidAmount != null ? round2(Math.min(total, Number(p.paidAmount))) : isCredit ? 0 : total;
    const pending = round2(Math.max(0, subMoney(total, paid)));
    dedupPurchases.push({
      id: p.id,
      billNo: bNo || p.id.slice(-6),
      supplierName: String(p.supplierName || "Market / Vendor").trim(),
      itemName: p.itemName || "Stock",
      totalAmount: total,
      paidAmount: paid,
      pendingAmount: pending,
      paymentMode: p.paymentMode || "Cash",
      paymentBucket: normalizePaymentBucket(p.paymentMode),
      paymentStatus: pending <= 0.01 ? "paid" : paid > 0 ? "partial" : "pending",
      dueDate: p.dueDate || "",
      createdAtMs: toMillis(p.createdAtMs || p.createdAt || p.purchaseDate || p.date),
      terminalId: p.terminalId || "legacy_counter",
      raw: p,
    });
  }
  for (const inv of invoicesList) {
    if (!inv) continue;
    const bNo = String(inv.billNo || inv.invoiceId || inv.id || "").trim();
    if (bNo && seenBills.has(bNo.toLowerCase())) continue;
    const total = round2(inv.total ?? inv.totalAmount ?? 0);
    const isCredit = normalizePaymentBucket(inv.paymentMode) === "credit";
    const paid = inv.paidAmount != null ? round2(Math.min(total, Number(inv.paidAmount))) : isCredit ? 0 : total;
    const pending = round2(Math.max(0, subMoney(total, paid)));
    dedupPurchases.push({
      id: `inv_${inv.id}`,
      isLegacyInvoice: true,
      billNo: bNo || inv.id.slice(-6),
      supplierName: String(inv.supplierName || inv.vendorName || "Market / Vendor").trim(),
      itemName: "Invoice Purchase",
      totalAmount: total,
      paidAmount: paid,
      pendingAmount: pending,
      paymentMode: inv.paymentMode || "Cash",
      paymentBucket: normalizePaymentBucket(inv.paymentMode),
      paymentStatus: pending <= 0.01 ? "paid" : paid > 0 ? "partial" : "pending",
      dueDate: inv.dueDate || "",
      createdAtMs: toMillis(inv.createdAtMs || inv.createdAt),
      terminalId: inv.terminalId || "legacy_counter",
      raw: inv,
    });
  }

  let grossSales = 0;
  let salesReturns = 0;
  let discounts = 0;
  let cogs = 0;
  const terminalMap = new Map();
  const ensureTerm = (id, name) => {
    const key = id || "legacy_counter";
    if (!terminalMap.has(key)) {
      const found = terminals.find((t) => t.id === key);
      terminalMap.set(key, {
        terminalId: key,
        terminalName: found?.name || name || "Main Counter",
        terminalCode: found?.code || "MAIN",
        netSales: 0,
        cogs: 0,
        expenses: 0,
        netProfit: 0,
        cashCollected: 0,
        ordersCount: 0,
      });
    }
    return terminalMap.get(key);
  };

  for (const t of terminals) {
    if (termAllowed(t.id)) ensureTerm(t.id, t.name);
  }

  const paymentTotals = { cash: 0, upi: 0, card: 0, bank: 0, credit: 0 };

  for (const s of unifiedSales) {
    if (!termAllowed(s.terminalId) || !inBounds(s.createdAtMs)) continue;
    if (s.status === "cancelled") continue;
    const tb = ensureTerm(s.terminalId, s.terminalName);
    if (s.status === "refunded") {
      salesReturns = addMoney(salesReturns, s.totalAmount);
      continue;
    }
    grossSales = addMoney(grossSales, s.grossAmount);
    discounts = addMoney(discounts, s.discountTotal);
    let saleCogs = 0;
    for (const it of s.items) {
      const q = Math.max(1, Number(it.qty ?? it.quantity ?? 1) || 1);
      const uc = Number(it.purchasePrice || it.makingCost || 0) || costMap.get(String(it.productId || it.id || "")) || costMap.get(String(it.itemName || it.name || "").trim().toLowerCase()) || 0;
      if (uc > 0) saleCogs = addMoney(saleCogs, uc * q);
    }
    cogs = addMoney(cogs, saleCogs);
    tb.ordersCount += 1;
    tb.netSales = addMoney(tb.netSales, s.totalAmount);
    tb.cogs = addMoney(tb.cogs, saleCogs);
    paymentTotals[s.paymentBucket] = addMoney(paymentTotals[s.paymentBucket] || 0, s.totalAmount);
    if (s.paymentBucket === "cash") tb.cashCollected = addMoney(tb.cashCollected, s.totalAmount);
  }

  const netSales = round2(Math.max(0, subMoney(subMoney(grossSales, salesReturns), discounts)));
  const grossProfit = round2(subMoney(netSales, cogs));

  let otherIncome = 0;
  for (const inc of incomesList) {
    if (!inc || inc.isReversed || inc.sourceType === "pos_sale" || inc.sourceType === "online_order") continue;
    if (!termAllowed(inc.terminalId)) continue;
    if (!inBounds(toMillis(inc.incomeDate || inc.createdAtMs || inc.createdAt))) continue;
    otherIncome = addMoney(otherIncome, inc.amount || 0);
  }

  let approvedExpenses = 0;
  let operationalExpenses = 0;
  let pendingExpensesCount = 0;
  const recentExpensesList = [];
  for (const exp of expensesList) {
    if (!exp || exp.isDeleted || exp.status === EXPENSE_STATUS.REVERSED) continue;
    if (!termAllowed(exp.terminalId)) continue;
    const expMs = toMillis(exp.expenseDate || exp.createdAtMs || exp.createdAt);
    if (!inBounds(expMs)) continue;
    const st = String(exp.status || "").toLowerCase();
    if (st === EXPENSE_STATUS.PENDING_APPROVAL) {
      pendingExpensesCount += 1;
      continue;
    }
    if (st === EXPENSE_STATUS.APPROVED || st === EXPENSE_STATUS.PAID || st === "recorded") {
      const amt = round2(exp.amount || 0);
      approvedExpenses = addMoney(approvedExpenses, amt);
      if (exp.category !== "Salary") {
        operationalExpenses = addMoney(operationalExpenses, amt);
        recentExpensesList.push({
          ...exp,
          title: exp.title || exp.description || exp.category || "Expense",
          amount: amt,
          createdAtMs: expMs,
        });
      }
      const tb = ensureTerm(exp.terminalId, exp.terminalName);
      tb.expenses = addMoney(tb.expenses, amt);
    }
  }
  recentExpensesList.sort((a, b) => (b.createdAtMs || 0) - (a.createdAtMs || 0));

  let salaryPaid = 0;
  let salaryPending = 0;
  const salaryEmployees = new Set();
  for (const record of salaryRecords) {
    if (!record || record.isDeleted) continue;
    const stId = record.staffId || record.employeeId || record.id;
    const monthMs = toMillis(`${record.salaryMonth || ""}-01`);
    const monthInPeriod = monthMs ? inBounds(monthMs) : bounds.startMs === 0;
    if (monthInPeriod) {
      if (stId) salaryEmployees.add(String(stId));
      const monthlySalary = round2(record.monthlySalary || 0);
      const paid = round2(record.amountPaid || 0);
      const outstanding = round2(Math.max(0, subMoney(monthlySalary, paid)));
      if (outstanding > 0) salaryPending = addMoney(salaryPending, outstanding);
    }
    for (const payment of record.payments || []) {
      const pMs = toMillis(payment.paymentDate || payment.paidAtMs);
      if (!pMs || !inBounds(pMs)) continue;
      if (!termAllowed(payment.terminalId || record.terminalId)) continue;
      const amt = round2(payment.amount || 0);
      if (amt <= 0) continue;
      if (stId) salaryEmployees.add(String(stId));
      salaryPaid = addMoney(salaryPaid, amt);
      const tb = ensureTerm(payment.terminalId || record.terminalId, record.terminalName);
      tb.expenses = addMoney(tb.expenses, amt);
    }
  }
  const activeStaffCount = staffList.filter((s) => s && s.isActive !== false && s.status !== "inactive").length;
  const employeeCount = Math.max(activeStaffCount, salaryEmployees.size);

  let wasteLoss = 0;
  let wasteCount = 0;
  const filteredWasteRecords = [];
  for (const w of wasteRecords) {
    if (!w || !termAllowed(w.terminalId)) continue;
    const wMs = toMillis(w.createdAtMs || w.createdAt || w.date);
    if (!inBounds(wMs)) continue;
    wasteLoss = addMoney(wasteLoss, w.totalLoss ?? w.lossAmount ?? 0);
    wasteCount += 1;
    filteredWasteRecords.push({ ...w, createdAtMs: wMs });
  }
  filteredWasteRecords.sort((a, b) => (b.createdAtMs || 0) - (a.createdAtMs || 0));

  const totalExpenses = addMoney(operationalExpenses, salaryPaid);
  const totalOperatingExpenses = addMoney(approvedExpenses, addMoney(salaryPaid, wasteLoss));
  const netProfit = round2(subMoney(addMoney(grossProfit, otherIncome), totalOperatingExpenses));
  const totalRevenue = round2(addMoney(netSales, otherIncome));
  const filteredSales = unifiedSales
    .filter((s) => termAllowed(s.terminalId) && inBounds(s.createdAtMs))
    .sort((a, b) => (b.createdAtMs || 0) - (a.createdAtMs || 0));
  const completedSalesList = filteredSales.filter((s) => s.status !== "cancelled" && s.status !== "refunded");
  const completedOrders = completedSalesList.length;
  const averageOrderValue = completedOrders > 0 ? round2(netSales / completedOrders) : 0;
  const grossMargin = netSales > 0 ? round2((grossProfit / netSales) * 100) : 0;
  const netMargin = netSales > 0 ? round2((netProfit / netSales) * 100) : 0;

  const presets = ["today", "this_week", "this_month", "this_year"].map((presetId) => {
    const pBounds = getTimeframeBounds(presetId);
    let total = 0;
    let orders = 0;
    for (const s of unifiedSales) {
      if (!termAllowed(s.terminalId)) continue;
      if (!s.createdAtMs || s.createdAtMs < pBounds.startMs || s.createdAtMs > pBounds.endMs) continue;
      if (s.status === "cancelled" || s.status === "refunded") continue;
      total = addMoney(total, s.totalAmount);
      orders += 1;
    }
    return { id: presetId, total: round2(total), orders };
  });

  const accountsReceivable = round2(customersList.reduce((s, c) => addMoney(s, Math.max(0, Number(c.creditBalance || 0))), 0));
  const accountsPayable = round2(dedupPurchases.reduce((s, p) => addMoney(s, p.pendingAmount), 0));

  // Running Cash & Bank balances
  let cashInHand = 0;
  const bankMap = new Map();
  for (const b of bankAccounts) {
    if (!b || b.isActive === false) continue;
    bankMap.set(b.id, { ...b, currentBalance: round2(b.openingBalance || 0) });
  }
  const primaryBankId = bankAccounts.find((b) => b.isPrimary && b.isActive !== false)?.id || bankAccounts[0]?.id || null;

  for (const s of unifiedSales) {
    if (s.status === "cancelled") continue;
    if (s.status === "refunded") {
      if (s.paymentBucket === "cash") cashInHand = subMoney(cashInHand, s.totalAmount);
      continue;
    }
    if (s.paymentBucket === "cash") cashInHand = addMoney(cashInHand, s.totalAmount);
    else if (s.paymentBucket !== "credit" && primaryBankId && bankMap.has(primaryBankId)) {
      const b = bankMap.get(primaryBankId);
      b.currentBalance = addMoney(b.currentBalance, s.totalAmount);
    }
  }
  for (const inc of incomesList) {
    if (!inc || inc.isReversed || inc.sourceType === "pos_sale" || inc.sourceType === "online_order") continue;
    if (normalizePaymentBucket(inc.paymentMethod) === "cash") cashInHand = addMoney(cashInHand, inc.amount || 0);
    else if (primaryBankId && bankMap.has(primaryBankId)) {
      const b = bankMap.get(primaryBankId);
      b.currentBalance = addMoney(b.currentBalance, inc.amount || 0);
    }
  }
  for (const exp of expensesList) {
    if (!exp || exp.status !== EXPENSE_STATUS.PAID) continue;
    if (normalizePaymentBucket(exp.paymentMethod) === "cash") cashInHand = subMoney(cashInHand, exp.amount || 0);
    else if (primaryBankId && bankMap.has(primaryBankId)) {
      const b = bankMap.get(primaryBankId);
      b.currentBalance = subMoney(b.currentBalance, exp.amount || 0);
    }
  }
  for (const pur of dedupPurchases) {
    if (pur.paymentBucket !== "credit" && pur.paidAmount > 0 && !pur.raw?.paidViaSupplierPaymentDoc) {
      if (pur.paymentBucket === "cash") cashInHand = subMoney(cashInHand, pur.paidAmount);
      else if (primaryBankId && bankMap.has(primaryBankId)) {
        const b = bankMap.get(primaryBankId);
        b.currentBalance = subMoney(b.currentBalance, pur.paidAmount);
      }
    }
  }
  for (const sp of supplierPayments) {
    if (!sp || sp.status !== "paid") continue;
    if (normalizePaymentBucket(sp.paymentMethod) === "cash") cashInHand = subMoney(cashInHand, sp.amount || 0);
    else if (primaryBankId && bankMap.has(primaryBankId)) {
      const b = bankMap.get(primaryBankId);
      b.currentBalance = subMoney(b.currentBalance, sp.amount || 0);
    }
  }
  for (const t of cashBankTxns) {
    if (!t || t.isReversed) continue;
    const amt = round2(t.amount || 0);
    if (t.type === "cash_in") cashInHand = addMoney(cashInHand, amt);
    else if (t.type === "cash_out") cashInHand = subMoney(cashInHand, amt);
    else if (t.type === "bank_deposit") {
      cashInHand = subMoney(cashInHand, amt);
      const tid = t.bankAccountId || primaryBankId;
      if (tid && bankMap.has(tid)) bankMap.get(tid).currentBalance = addMoney(bankMap.get(tid).currentBalance, amt);
    } else if (t.type === "bank_withdrawal") {
      cashInHand = addMoney(cashInHand, amt);
      const tid = t.bankAccountId || primaryBankId;
      if (tid && bankMap.has(tid)) bankMap.get(tid).currentBalance = subMoney(bankMap.get(tid).currentBalance, amt);
    } else if (t.type === "cash_adjustment") {
      cashInHand = addMoney(cashInHand, t.signedAmount ?? amt);
    }
  }

  const bankAccountsWithBalance = Array.from(bankMap.values());
  const bankBalance = round2(bankAccountsWithBalance.reduce((s, b) => addMoney(s, b.currentBalance), 0));

  const byTerminal = Array.from(terminalMap.values()).map((tb) => ({
    ...tb,
    netProfit: round2(subMoney(subMoney(tb.netSales, tb.cogs), tb.expenses)),
  }));

  return {
    kpis: {
      totalRevenue,
      grossSales,
      salesReturns,
      discounts,
      netSales,
      completedOrders,
      averageOrderValue,
      cogs,
      grossProfit,
      grossMargin,
      otherIncome,
      approvedExpenses,
      operationalExpenses,
      salaryPaid,
      salaryPending,
      employeeCount,
      totalExpenses,
      wasteLoss,
      wasteCount,
      totalOperatingExpenses,
      netProfit,
      netMargin,
      cashInHand: round2(cashInHand),
      bankBalance,
      accountsReceivable,
      accountsPayable,
      pendingExpensesCount,
    },
    presets,
    paymentTotals,
    byTerminal,
    unifiedSales: filteredSales,
    recentTransactions: completedSalesList.slice(0, 5),
    recentExpenses: recentExpensesList.slice(0, 5),
    filteredExpenses: recentExpensesList,
    filteredWasteRecords,
    dedupPurchases,
    bankAccountsWithBalance,
  };
}

export function subscribeFinanceSubcollection(db, shopId, name, onData) {
  if (!db || !shopId) return () => {};
  return onSnapshot(collection(db, "users", shopId, name), (snap) => {
    const list = snap.docs.map((d) => ({ id: d.id, ...d.data() }));
    list.sort((a, b) => toMillis(b.createdAtMs || b.createdAt) - toMillis(a.createdAtMs || a.createdAt));
    onData(list);
  });
}

export async function appendAuditLog(db, shopId, { action, entityType, entityId, reference = "", summary = "", actorContext }) {
  return addDoc(collection(db, "users", shopId, "finance_audit_logs"), {
    shopId,
    action,
    entityType,
    entityId: String(entityId || ""),
    reference,
    summary,
    actorId: actorContext?.actorId || "OWNER",
    actorName: actorContext?.actorName || "Owner",
    actorRole: actorContext?.role || "owner",
    createdAtMs: Date.now(),
    createdAt: serverTimestamp(),
  });
}

export async function addMobileIncome(db, shopId, payload, actorContext) {
  const amount = round2(payload.amount);
  if (amount <= 0) throw new Error("Amount must be greater than 0.");
  const refNum = String(payload.referenceNumber || "").trim() || generateReference("INC");
  const dupSnap = await getDocs(query(collection(db, "users", shopId, "finance_incomes"), where("referenceNumber", "==", refNum)));
  if (dupSnap.docs.some((d) => !d.data().isReversed)) {
    throw new Error(`Duplicate income reference ${refNum} already exists.`);
  }
  const ref = await addDoc(collection(db, "users", shopId, "finance_incomes"), {
    shopId,
    category: payload.category || "Other Income",
    description: String(payload.description || "").trim(),
    amount,
    incomeDate: payload.incomeDate || toIsoDate(Date.now()),
    paymentMethod: payload.paymentMethod || "Cash",
    referenceNumber: refNum,
    terminalId: payload.terminalId || "legacy_counter",
    terminalName: payload.terminalName || "Main Counter",
    sourceType: "manual",
    status: "recorded",
    isReversed: false,
    createdById: actorContext?.actorId || "OWNER",
    createdByName: actorContext?.actorName || "Owner",
    createdAtMs: Date.now(),
    createdAt: serverTimestamp(),
  });
  await appendAuditLog(db, shopId, {
    action: "create",
    entityType: "income",
    entityId: ref.id,
    reference: refNum,
    summary: `Recorded income (${payload.category}) ₹${amount}`,
    actorContext,
  });
  return ref.id;
}

export async function submitMobileExpense(db, shopId, payload, actorContext) {
  const amount = round2(payload.amount);
  if (amount <= 0) throw new Error("Amount must be greater than 0.");
  const refNum = generateReference("EXP");
  const isOwnerAuto = !actorContext?.isStaff && payload.autoApprove;
  const status = isOwnerAuto ? EXPENSE_STATUS.APPROVED : EXPENSE_STATUS.PENDING_APPROVAL;
  const ref = await addDoc(collection(db, "users", shopId, "finance_expenses"), {
    shopId,
    referenceNumber: refNum,
    category: payload.category || "Other Expenses",
    description: String(payload.description || "").trim(),
    vendorName: String(payload.vendorName || "").trim(),
    amount,
    expenseDate: payload.expenseDate || toIsoDate(Date.now()),
    paymentMethod: payload.paymentMethod || "Cash",
    terminalId: payload.terminalId || "legacy_counter",
    terminalName: payload.terminalName || "Main Counter",
    status,
    requestedById: actorContext?.actorId || "OWNER",
    requestedByName: actorContext?.actorName || "Owner",
    requestedByRole: actorContext?.role || "owner",
    approvedById: isOwnerAuto ? "OWNER" : null,
    approvedByName: isOwnerAuto ? actorContext?.actorName || "Owner" : null,
    approvalHistory: [
      {
        action: "submitted",
        actorId: actorContext?.actorId || "OWNER",
        actorName: actorContext?.actorName || "Owner",
        actorRole: actorContext?.role || "owner",
        timestampMs: Date.now(),
      },
    ],
    createdAtMs: Date.now(),
    createdAt: serverTimestamp(),
  });
  await appendAuditLog(db, shopId, {
    action: "create",
    entityType: "expense",
    entityId: ref.id,
    reference: refNum,
    summary: `Submitted expense (${payload.category}) ₹${amount}`,
    actorContext,
  });
  if (status === EXPENSE_STATUS.PENDING_APPROVAL) {
    await addDoc(collection(db, "users", shopId, "owner_notifications"), {
      shopId,
      type: "expense_approval_request",
      title: `🧾 Expense Request: ${formatINR(amount)}`,
      body: `${payload.category} • Requested by ${actorContext?.actorName || "Staff"}`,
      targetRoles: ["finance_manager", "owner"],
      targetRoute: "/finance",
      targetTab: "expenses",
      entityId: ref.id,
      read: false,
      createdAtMs: Date.now(),
      createdAt: serverTimestamp(),
    });
  }
  return ref.id;
}

export async function reviewMobileExpense(db, shopId, expense, decision, actorContext) {
  const check = canApproveExpense(actorContext, expense);
  if (!check.allowed) throw new Error(check.reason);
  const nextStatus = decision === "approve" ? EXPENSE_STATUS.APPROVED : EXPENSE_STATUS.REJECTED;
  const history = Array.isArray(expense.approvalHistory) ? [...expense.approvalHistory] : [];
  history.push({
    action: decision === "approve" ? "approved" : "rejected",
    actorId: actorContext?.actorId || "OWNER",
    actorName: actorContext?.actorName || "Finance Manager",
    actorRole: actorContext?.role || "finance_manager",
    timestampMs: Date.now(),
  });
  await updateDoc(doc(db, "users", shopId, "finance_expenses", expense.id), {
    status: nextStatus,
    approvedById: actorContext?.actorId || "OWNER",
    approvedByName: actorContext?.actorName || "Finance Manager",
    approvedAtMs: Date.now(),
    approvalHistory: history,
    updatedAt: serverTimestamp(),
  });
  await appendAuditLog(db, shopId, {
    action: decision === "approve" ? "approve" : "reject",
    entityType: "expense",
    entityId: expense.id,
    reference: expense.referenceNumber || expense.id,
    summary: `${decision === "approve" ? "Approved" : "Rejected"} expense ₹${expense.amount}`,
    actorContext,
  });
}

export async function markMobileExpensePaid(db, shopId, expense, paymentMethod, actorContext) {
  const history = Array.isArray(expense.approvalHistory) ? [...expense.approvalHistory] : [];
  history.push({
    action: "paid",
    actorId: actorContext?.actorId || "OWNER",
    actorName: actorContext?.actorName || "Accountant",
    actorRole: actorContext?.role || "accountant",
    timestampMs: Date.now(),
  });
  await updateDoc(doc(db, "users", shopId, "finance_expenses", expense.id), {
    status: EXPENSE_STATUS.PAID,
    paymentMethod: paymentMethod || expense.paymentMethod || "Cash",
    paidById: actorContext?.actorId || "OWNER",
    paidByName: actorContext?.actorName || "Accountant",
    paidAtMs: Date.now(),
    approvalHistory: history,
    updatedAt: serverTimestamp(),
  });
  await appendAuditLog(db, shopId, {
    action: "pay",
    entityType: "expense",
    entityId: expense.id,
    reference: expense.referenceNumber || expense.id,
    summary: `Paid expense ₹${expense.amount} via ${paymentMethod || "Cash"}`,
    actorContext,
  });
}

export async function payMobileSupplierBill(db, shopId, purchase, amount, paymentMethod, actorContext) {
  const payAmt = round2(amount);
  if (payAmt <= 0) throw new Error("Amount must be greater than 0.");
  const canApprove = !actorContext?.isStaff || normalizeRole(actorContext.role) === FINANCE_ROLES.FINANCE_MANAGER;
  const refCode = generateReference("SUPPAY");
  const nowMs = Date.now();
  const payRef = doc(collection(db, "users", shopId, "finance_supplier_payments"));

  if (canApprove && purchase?.id && !String(purchase.id).startsWith("inv_")) {
    const pRef = doc(db, "users", shopId, "purchases", purchase.id);
    await runTransaction(db, async (tx) => {
      const pSnap = await tx.get(pRef);
      if (!pSnap.exists()) throw new Error("Purchase not found.");
      const pData = pSnap.data();
      const total = round2(pData.totalAmount ?? pData.total ?? 0);
      const already = round2(pData.paidAmount ?? (normalizePaymentBucket(pData.paymentMode) === "credit" ? 0 : total));
      const rem = subMoney(total, already);
      if (payAmt > rem + 0.01) throw new Error(`Amount exceeds pending ₹${rem}`);
      const nextPaid = addMoney(already, payAmt);
      tx.update(pRef, {
        paidAmount: nextPaid,
        paymentStatus: subMoney(total, nextPaid) <= 0.01 ? "paid" : "partial",
        paidViaSupplierPaymentDoc: true,
        lastPaymentAtMs: nowMs,
        updatedAt: serverTimestamp(),
      });
      tx.set(payRef, {
        shopId,
        purchaseId: purchase.id,
        billNo: purchase.billNo,
        supplierName: purchase.supplierName,
        amount: payAmt,
        paymentMethod: paymentMethod || "Bank Transfer",
        referenceNumber: refCode,
        status: "paid",
        requestedById: actorContext?.actorId || "OWNER",
        approvedById: actorContext?.actorId || "OWNER",
        paidAtMs: nowMs,
        createdAtMs: nowMs,
        createdAt: serverTimestamp(),
      });
    });
  } else {
    await setDoc(payRef, {
      shopId,
      purchaseId: purchase?.id || null,
      billNo: purchase?.billNo || "",
      supplierName: purchase?.supplierName || "Supplier",
      amount: payAmt,
      paymentMethod: paymentMethod || "Bank Transfer",
      referenceNumber: refCode,
      status: "pending_approval",
      requestedById: actorContext?.actorId || "OWNER",
      requestedByName: actorContext?.actorName || "Accountant",
      createdAtMs: nowMs,
      createdAt: serverTimestamp(),
    });
  }
  await appendAuditLog(db, shopId, {
    action: canApprove ? "pay" : "create",
    entityType: "supplier_payment",
    entityId: payRef.id,
    reference: refCode,
    summary: `${canApprove ? "Paid" : "Requested"} ₹${payAmt} to ${purchase?.supplierName || "Supplier"}`,
    actorContext,
  });
}

export async function recordMobileCashReconciliation(db, shopId, { expectedCash, actualCash, explanation, applyAdjustment = false }, actorContext) {
  const exp = round2(expectedCash);
  const act = round2(actualCash);
  const diff = round2(subMoney(act, exp));
  if (Math.abs(diff) >= 0.01 && !String(explanation || "").trim()) {
    throw new Error("Please enter an explanation for the cash difference.");
  }
  const refCode = generateReference("REC");
  const nowMs = Date.now();
  const batch = writeBatch(db);
  const recRef = doc(collection(db, "users", shopId, "finance_cash_reconciliations"));
  batch.set(recRef, {
    shopId,
    referenceNumber: refCode,
    terminalId: "all",
    terminalName: "Consolidated Cash Drawer",
    expectedCash: exp,
    actualCash: act,
    difference: diff,
    explanation: String(explanation || "Exact match").trim(),
    resolutionStatus: Math.abs(diff) >= 0.01 ? (applyAdjustment ? "adjusted" : "open_mismatch") : "matched",
    reconciledById: actorContext?.actorId || "OWNER",
    reconciledByName: actorContext?.actorName || "Owner",
    reconciledDate: toIsoDate(nowMs),
    createdAtMs: nowMs,
    createdAt: serverTimestamp(),
  });
  if (Math.abs(diff) >= 0.01 && applyAdjustment) {
    const adjRef = doc(collection(db, "users", shopId, "finance_cash_bank_txns"));
    batch.set(adjRef, {
      shopId,
      type: "cash_adjustment",
      amount: Math.abs(diff),
      signedAmount: diff,
      referenceNumber: `${refCode}-ADJ`,
      description: `Cash Reconciliation Adjustment: ${explanation}`,
      isReversed: false,
      createdById: actorContext?.actorId || "OWNER",
      createdByName: actorContext?.actorName || "Owner",
      createdAtMs: nowMs,
      createdAt: serverTimestamp(),
    });
  }
  await batch.commit();
  await appendAuditLog(db, shopId, {
    action: "reconcile",
    entityType: "cash_reconciliation",
    entityId: recRef.id,
    reference: refCode,
    summary: `Cash reconciliation: Expected ₹${exp}, Actual ₹${act}, Diff ₹${diff}`,
    actorContext,
  });
}

export async function saveMobileSimpleExpense(db, shopId, payload, actorContext) {
  const amount = round2(payload.amount);
  if (amount <= 0) throw new Error("Expense amount must be greater than zero.");
  const title = String(payload.title || "").trim();
  if (!title) throw new Error("Expense title is required.");

  const nowMs = Date.now();
  const isPrivileged =
    !actorContext?.isStaff || normalizeRole(actorContext?.role) === FINANCE_ROLES.FINANCE_MANAGER;
  const status = isPrivileged ? EXPENSE_STATUS.APPROVED : EXPENSE_STATUS.PENDING_APPROVAL;
  const refCode = generateReference("EXP");

  const ref = await addDoc(collection(db, "users", shopId, "finance_expenses"), {
    shopId,
    title,
    category: String(payload.category || "Other Expenses"),
    description: String(payload.description || "").trim(),
    amount,
    expenseDate: String(payload.expenseDate || toIsoDate(nowMs)),
    paymentMethod: String(payload.paymentMethod || "Cash"),
    paymentBucket: normalizePaymentBucket(payload.paymentMethod),
    terminalId: payload.terminalId || "legacy_counter",
    terminalName: payload.terminalName || "Main Counter",
    referenceNumber: refCode,
    status,
    isDeleted: false,
    requestedById: actorContext?.actorId || "OWNER",
    requestedByName: actorContext?.actorName || "Store Owner",
    requestedByRole: actorContext?.role || "owner",
    createdById: actorContext?.actorId || "OWNER",
    createdByName: actorContext?.actorName || "Store Owner",
    createdAtMs: nowMs,
    createdAt: serverTimestamp(),
    updatedAtMs: nowMs,
    updatedAt: serverTimestamp(),
  });
  return ref.id;
}

export async function saveMobileStaffAttendance(db, shopId, dateStr, records, actorContext) {
  if (!shopId || !dateStr) throw new Error("Date is required.");
  await setDoc(
    doc(db, "users", shopId, "staff_attendance", dateStr),
    {
      date: dateStr,
      records,
      updatedById: actorContext?.actorId || "OWNER",
      updatedByName: actorContext?.actorName || "Store Owner",
      updatedAt: serverTimestamp(),
    },
    { merge: true }
  );
}

export async function saveMobileStaffSalaryConfig(db, shopId, payload, actorContext) {
  const baseSalary = round2(payload.baseSalary ?? payload.monthlySalary);
  if (baseSalary <= 0) throw new Error("Monthly salary must be greater than zero.");
  const salaryMonth = String(payload.salaryMonth || getSalaryMonthKey());
  const salaryId = getSalaryDocId(payload.staffId, salaryMonth);
  const ref = doc(db, "users", shopId, "finance_staff_salaries", salaryId);
  const nowMs = Date.now();

  await runTransaction(db, async (transaction) => {
    const snap = await transaction.get(ref);
    const existing = snap.exists() ? snap.data() : {};
    const payments = Array.isArray(existing.payments) ? existing.payments : [];
    const amountPaid = payments.reduce((sum, p) => addMoney(sum, p.amount || 0), 0);
    if (baseSalary < amountPaid) {
      throw new Error("Salary cannot be lower than the amount already paid.");
    }
    transaction.set(
      ref,
      {
        shopId,
        staffId: String(payload.staffId || ""),
        staffName: String(payload.staffName || ""),
        role: String(payload.role || ""),
        salaryMonth,
        baseSalary,
        deductionAmount: round2(existing.deductionAmount || 0),
        monthlySalary: baseSalary,
        amountPaid,
        status: deriveMobileSalaryStatus(baseSalary, amountPaid),
        terminalId: payload.terminalId || existing.terminalId || "legacy_counter",
        terminalName: payload.terminalName || existing.terminalName || "Main Counter",
        payments,
        createdById: existing.createdById || actorContext?.actorId || "OWNER",
        createdByName: existing.createdByName || actorContext?.actorName || "Store Owner",
        updatedById: actorContext?.actorId || "OWNER",
        updatedByName: actorContext?.actorName || "Store Owner",
        createdAtMs: existing.createdAtMs || nowMs,
        createdAt: existing.createdAt || serverTimestamp(),
        updatedAtMs: nowMs,
        updatedAt: serverTimestamp(),
      },
      { merge: true }
    );
  });

  return salaryId;
}

export async function recordMobileStaffSalaryPayment(db, shopId, salaryId, payload, actorContext) {
  const amount = round2(payload.amount);
  if (amount <= 0) throw new Error("Payment amount must be greater than zero.");
  const ref = doc(db, "users", shopId, "finance_staff_salaries", salaryId);
  const nowMs = Date.now();

  await runTransaction(db, async (transaction) => {
    const snap = await transaction.get(ref);
    if (!snap.exists()) throw new Error("Please set monthly salary first.");
    const record = snap.data();
    const existingPayments = Array.isArray(record.payments) ? record.payments : [];
    const alreadyPaid = existingPayments.reduce((sum, p) => addMoney(sum, p.amount || 0), 0);
    const netSalary = round2(record.monthlySalary || 0);
    const remaining = round2(subMoney(netSalary, alreadyPaid));
    if (remaining <= 0.01) throw new Error("This salary is already fully paid.");
    if (amount > remaining + 0.01) {
      throw new Error(`Payment exceeds pending salary of ₹${remaining.toLocaleString("en-IN")}.`);
    }

    const nextPaid = round2(addMoney(alreadyPaid, amount));
    const payment = {
      id: generateReference("SALPAY"),
      amount,
      paymentDate: String(payload.paymentDate || toIsoDate(nowMs)),
      paymentMethod: String(payload.paymentMethod || "Bank Transfer"),
      paymentBucket: normalizePaymentBucket(payload.paymentMethod),
      terminalId: record.terminalId || "legacy_counter",
      terminalName: record.terminalName || "Main Counter",
      note: String(payload.note || "").trim(),
      paidAtMs: nowMs,
      paidById: actorContext?.actorId || "OWNER",
      paidByName: actorContext?.actorName || "Store Owner",
    };

    transaction.update(ref, {
      payments: [...existingPayments, payment],
      amountPaid: nextPaid,
      status: deriveMobileSalaryStatus(netSalary, nextPaid),
      updatedById: actorContext?.actorId || "OWNER",
      updatedByName: actorContext?.actorName || "Store Owner",
      updatedAtMs: nowMs,
      updatedAt: serverTimestamp(),
    });
  });
}
