import AsyncStorage from "@react-native-async-storage/async-storage";
import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  onSnapshot,
  runTransaction,
  serverTimestamp,
  setDoc,
  updateDoc,
  writeBatch,
} from "firebase/firestore";

export const TERMINAL_STATUSES = { ACTIVE: "active", INACTIVE: "inactive" };
export const SESSION_STATUSES = { OPEN: "open", CLOSED: "closed" };

export function normalizeTerminalCode(code) {
  return String(code || "")
    .trim()
    .toUpperCase()
    .replace(/[^A-Z0-9_-]/g, "");
}

export function generateUniqueTerminalCode(existingTerminals = [], floorName = "") {
  const used = new Set(existingTerminals.map((t) => normalizeTerminalCode(t.code)).filter(Boolean));
  const raw = String(floorName || "").trim().toUpperCase().replace(/[^A-Z0-9]/g, "");
  const prefix = raw.length >= 2 ? `T-${raw.slice(0, 2)}` : "TRM";
  let counter = existingTerminals.length + 1;
  while (counter < 9999) {
    const candidate = `${prefix}-${String(counter).padStart(2, "0")}`;
    if (!used.has(candidate)) return candidate;
    counter += 1;
  }
  return `TRM-${Date.now().toString().slice(-5)}`;
}

export async function getActiveTerminalId(shopId) {
  if (!shopId) return null;
  try {
    return await AsyncStorage.getItem(`active_terminal_id_${shopId}`);
  } catch {
    return null;
  }
}

export async function setActiveTerminalId(shopId, terminalId) {
  if (!shopId) return;
  try {
    if (terminalId) {
      await AsyncStorage.setItem(`active_terminal_id_${shopId}`, String(terminalId));
    } else {
      await AsyncStorage.removeItem(`active_terminal_id_${shopId}`);
    }
  } catch {
    // ignore storage errors
  }
}

export function subscribeFloors(db, shopId, onData, onError) {
  if (!db || !shopId) return () => {};
  return onSnapshot(
    collection(db, "users", shopId, "floors"),
    (snap) => {
      const list = snap.docs.map((d) => ({ id: d.id, ...d.data() }));
      list.sort((a, b) => Number(a.order ?? 99) - Number(b.order ?? 99));
      onData(list);
    },
    (err) => {
      if (onError) onError(err);
    }
  );
}

export function subscribeTerminals(db, shopId, onData, onError) {
  if (!db || !shopId) return () => {};
  return onSnapshot(
    collection(db, "users", shopId, "terminals"),
    (snap) => {
      const list = snap.docs.map((d) => ({ id: d.id, ...d.data() }));
      list.sort((a, b) => String(a.code || a.name || "").localeCompare(String(b.code || b.name || "")));
      onData(list);
    },
    (err) => {
      if (onError) onError(err);
    }
  );
}

export async function ensurePrimaryTerminalSeeded(db, shopId, storeName = "Main Store") {
  if (!db || !shopId) return;
  const floorsSnap = await getDocs(collection(db, "users", shopId, "floors"));
  const termsSnap = await getDocs(collection(db, "users", shopId, "terminals"));

  let floorId = floorsSnap.docs[0]?.id || "floor_ground";
  let floorName = floorsSnap.docs[0]?.data()?.name || "Ground Floor";

  if (floorsSnap.empty) {
    await setDoc(doc(db, "users", shopId, "floors", floorId), {
      shopId,
      name: floorName,
      description: `${storeName} Primary Billing Floor`,
      order: 1,
      status: "active",
      isActive: true,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
  }

  if (termsSnap.empty) {
    await setDoc(doc(db, "users", shopId, "terminals", "terminal_1"), {
      shopId,
      floorId,
      floorName,
      name: "Counter 1 (Main POS)",
      code: "TRM-01",
      status: "active",
      isActive: true,
      isPrimary: true,
      sessionStatus: "closed",
      currentSessionId: null,
      assignedStaffIds: [],
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
  }
}

export async function saveFloor(db, shopId, payload, editingFloorId = null) {
  const cleanName = String(payload.name || "").trim();
  if (!cleanName) throw new Error("Floor name is required.");
  const ref = editingFloorId
    ? doc(db, "users", shopId, "floors", editingFloorId)
    : doc(collection(db, "users", shopId, "floors"));
  const data = {
    shopId,
    name: cleanName,
    description: String(payload.description || "").trim(),
    order: Number(payload.order || 1),
    status: payload.status || "active",
    isActive: (payload.status || "active") === "active",
    updatedAt: serverTimestamp(),
  };
  if (!editingFloorId) data.createdAt = serverTimestamp();
  await setDoc(ref, data, { merge: true });
  return ref.id;
}

export async function saveTerminal(db, shopId, payload, existingTerminals = [], editingTerminalId = null) {
  const cleanName = String(payload.name || "").trim();
  const cleanCode = normalizeTerminalCode(payload.code);
  if (!cleanName) throw new Error("Terminal name is required.");
  if (!cleanCode) throw new Error("Terminal code is required.");
  if (!payload.floorId) throw new Error("Please select a floor.");

  const dup = existingTerminals.some(
    (t) => t.id !== editingTerminalId && normalizeTerminalCode(t.code) === cleanCode
  );
  if (dup) throw new Error(`Terminal code "${cleanCode}" already exists.`);

  const ref = editingTerminalId
    ? doc(db, "users", shopId, "terminals", editingTerminalId)
    : doc(collection(db, "users", shopId, "terminals"));

  const data = {
    shopId,
    floorId: payload.floorId,
    floorName: payload.floorName || "Floor",
    name: cleanName,
    code: cleanCode,
    status: payload.status || "active",
    isActive: (payload.status || "active") === "active",
    assignedStaffIds: Array.isArray(payload.assignedStaffIds) ? payload.assignedStaffIds : [],
    updatedAt: serverTimestamp(),
  };
  if (!editingTerminalId) {
    data.sessionStatus = "closed";
    data.currentSessionId = null;
    data.createdAt = serverTimestamp();
  }
  await setDoc(ref, data, { merge: true });
  return ref.id;
}

export async function toggleTerminalStatus(db, shopId, terminal) {
  const nextStatus = terminal.status === "inactive" ? "active" : "inactive";
  await updateDoc(doc(db, "users", shopId, "terminals", terminal.id), {
    status: nextStatus,
    isActive: nextStatus === "active",
    updatedAt: serverTimestamp(),
  });
}

export async function deleteTerminalSafe(db, shopId, terminal) {
  if (terminal.sessionStatus === "open") {
    throw new Error("Cannot delete a terminal with an open billing session. Close the session first.");
  }
  await deleteDoc(doc(db, "users", shopId, "terminals", terminal.id));
}

export async function openTerminalSession(db, { shopId, terminal, staffId = "OWNER", staffName = "Owner", openingCash = 0 }) {
  const termRef = doc(db, "users", shopId, "terminals", terminal.id);
  const sessRef = doc(collection(db, "users", shopId, "terminals", terminal.id, "sessions"));

  await runTransaction(db, async (tx) => {
    const tSnap = await tx.get(termRef);
    if (!tSnap.exists()) throw new Error("Terminal not found.");
    const tData = tSnap.data();
    if (tData.sessionStatus === "open" && tData.currentSessionId) {
      throw new Error("This terminal already has an open session.");
    }

    const nowMs = Date.now();
    tx.set(sessRef, {
      shopId,
      terminalId: terminal.id,
      terminalName: tData.name || terminal.name,
      terminalCode: tData.code || terminal.code,
      floorId: tData.floorId || terminal.floorId,
      floorName: tData.floorName || terminal.floorName || "Main Floor",
      staffId,
      staffName,
      openingCash: Number(openingCash || 0),
      totalSales: 0,
      totalCashSales: 0,
      totalUpiSales: 0,
      totalCardSales: 0,
      totalCreditSales: 0,
      totalRefunds: 0,
      totalCashRefunds: 0,
      transactionCount: 0,
      status: "open",
      openedAtMs: nowMs,
      openedAt: serverTimestamp(),
      createdAt: serverTimestamp(),
    });

    tx.update(termRef, {
      sessionStatus: "open",
      currentSessionId: sessRef.id,
      activeStaffId: staffId,
      activeStaffName: staffName,
      lastActiveAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
  });

  return sessRef.id;
}

export async function closeTerminalSession(
  db,
  { shopId, terminal, sessionId, actualClosingCash, closingStaffId = "OWNER", closingStaffName = "Owner", closingNotes = "" }
) {
  const termRef = doc(db, "users", shopId, "terminals", terminal.id);
  const sessRef = doc(db, "users", shopId, "terminals", terminal.id, "sessions", sessionId);

  const txnsSnap = await getDocs(collection(db, "users", shopId, "terminals", terminal.id, "transactions"));
  const sessionTxns = txnsSnap.docs.map((d) => ({ id: d.id, ...d.data() })).filter((t) => t.sessionId === sessionId);

  await runTransaction(db, async (tx) => {
    const [tSnap, sSnap] = await Promise.all([tx.get(termRef), tx.get(sessRef)]);
    if (!sSnap.exists()) throw new Error("Session not found.");
    const sData = sSnap.data();

    let totalSales = 0;
    let totalCashSales = 0;
    let totalUpiSales = 0;
    let totalCardSales = 0;
    let totalCreditSales = 0;
    let totalRefunds = 0;
    let totalCashRefunds = 0;
    let count = 0;

    if (sessionTxns.length > 0) {
      for (const txn of sessionTxns) {
        const amt = Number(txn.amount || 0);
        const rawMethod = String(txn.paymentMethod || "").toLowerCase();
        if (txn.type === "refund") {
          totalRefunds += amt;
          if (!rawMethod.includes("upi") && !rawMethod.includes("card")) totalCashRefunds += amt;
        } else if (txn.status !== "cancelled") {
          count += 1;
          totalSales += amt;
          if (rawMethod.includes("upi")) totalUpiSales += amt;
          else if (rawMethod.includes("card")) totalCardSales += amt;
          else if (rawMethod.includes("credit")) totalCreditSales += amt;
          else totalCashSales += amt;
        }
      }
    } else {
      totalSales = Number(sData.totalSales || 0);
      totalCashSales = Number(sData.totalCashSales || 0);
      totalUpiSales = Number(sData.totalUpiSales || 0);
      totalCardSales = Number(sData.totalCardSales || 0);
      totalCreditSales = Number(sData.totalCreditSales || 0);
      totalRefunds = Number(sData.totalRefunds || 0);
      totalCashRefunds = Number(sData.totalCashRefunds || 0);
      count = Number(sData.transactionCount || 0);
    }

    const openCash = Number(sData.openingCash || 0);
    const expectedClosingCash = Number((openCash + totalCashSales - totalCashRefunds).toFixed(2));
    const actualNum = actualClosingCash !== "" && actualClosingCash !== null ? Number(actualClosingCash) : expectedClosingCash;
    const cashDifference = Number((actualNum - expectedClosingCash).toFixed(2));

    tx.update(sessRef, {
      totalSales: Number(totalSales.toFixed(2)),
      totalCashSales: Number(totalCashSales.toFixed(2)),
      totalUpiSales: Number(totalUpiSales.toFixed(2)),
      totalCardSales: Number(totalCardSales.toFixed(2)),
      totalCreditSales: Number(totalCreditSales.toFixed(2)),
      totalRefunds: Number(totalRefunds.toFixed(2)),
      totalCashRefunds: Number(totalCashRefunds.toFixed(2)),
      transactionCount: count,
      expectedClosingCash,
      actualClosingCash: actualNum,
      cashDifference,
      closingStaffId,
      closingStaffName,
      closingNotes: String(closingNotes || "").trim(),
      status: "closed",
      closedAtMs: Date.now(),
      closedAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });

    if (tSnap.exists()) {
      tx.update(termRef, {
        sessionStatus: "closed",
        currentSessionId: null,
        activeStaffId: null,
        activeStaffName: null,
        updatedAt: serverTimestamp(),
      });
    }
  });
}

export async function recordMobileTerminalSaleTransaction(db, { shopId, terminal, saleDocId, saleRecord }) {
  if (!db || !shopId || !terminal?.id) return;
  try {
    const txnRef = doc(db, "users", shopId, "terminals", terminal.id, "transactions", saleDocId || `txn_${Date.now()}`);
    const amt = Number(saleRecord.totalAmount ?? saleRecord.total ?? 0);
    const method = String(saleRecord.paymentMethod || saleRecord.paymentMode || "Cash");
    const bucket = method.toLowerCase().includes("upi")
      ? "upi"
      : method.toLowerCase().includes("card")
      ? "card"
      : method.toLowerCase().includes("credit")
      ? "credit"
      : "cash";

    const batch = writeBatch(db);
    batch.set(txnRef, {
      shopId,
      terminalId: terminal.id,
      terminalName: terminal.name || "Terminal",
      terminalCode: terminal.code || "TRM",
      floorId: terminal.floorId || null,
      floorName: terminal.floorName || null,
      sessionId: terminal.currentSessionId || null,
      saleDocId: saleDocId || null,
      billNo: saleRecord.billNo || "",
      type: "sale",
      status: "completed",
      amount: amt,
      paymentMethod: method,
      paymentBucket: bucket,
      staffId: saleRecord.staffId || "OWNER",
      staffName: saleRecord.staffName || "Owner",
      createdAtMs: Date.now(),
      createdAt: serverTimestamp(),
    });
    await batch.commit();
  } catch (err) {
    console.log("Terminal transaction mirror notice:", err?.message);
  }
}
