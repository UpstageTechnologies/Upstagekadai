import React, { useEffect, useMemo, useState } from "react";
import {
  ActivityIndicator,
  Alert,
  Modal,
  Platform,
  ScrollView,
  StatusBar,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from "react-native";
import { SafeAreaView, useSafeAreaInsets } from "react-native-safe-area-context";
import Icon from "react-native-vector-icons/MaterialCommunityIcons";
import { collection, doc, onSnapshot } from "firebase/firestore";
import { auth, db } from "../utils/firebaseConfig";
import { useTheme } from "../theme/ThemeContext";
import { clearSession, getSession } from "../utils/session";
import {
  EXPENSE_STATUS,
  FINANCE_ROLES,
  PAYMENT_METHODS,
  SALARY_STATUS,
  SIMPLE_EXPENSE_CATEGORIES,
  TIMEFRAMES,
  canApproveExpense,
  computeMobileFinancialSnapshot,
  formatDateShort,
  formatINR,
  formatSalaryMonth,
  getSalaryDocId,
  getSalaryMonthKey,
  isStaffActiveAndApproved,
  markMobileExpensePaid,
  normalizeRole,
  recordMobileStaffSalaryPayment,
  reviewMobileExpense,
  saveMobileSimpleExpense,
  saveMobileStaffAttendance,
  saveMobileStaffSalaryConfig,
  subscribeFinanceSubcollection,
  toIsoDate,
} from "../utils/financeMobileService";

// Exact same 7 options as the Website Finance Portal
const TABS = [
  { id: "overview", label: "Finance Dashboard", icon: "view-dashboard-outline" },
  { id: "sales", label: "Sales Overview", icon: "chart-line" },
  { id: "profit_loss", label: "Profit & Loss", icon: "chart-box-outline" },
  { id: "waste", label: "Waste Loss", icon: "delete-variant" },
  { id: "expenses", label: "Expenses", icon: "receipt" },
  { id: "attendance", label: "Staff Attendance", icon: "calendar-check-outline" },
  { id: "salary", label: "Staff Salary", icon: "account-cash-outline" },
];

const PRESET_LABELS = {
  today: "Today",
  this_week: "This Week",
  this_month: "This Month",
  this_year: "This Year",
};

const shiftIsoDate = (isoStr, deltaDays) => {
  const [y, m, d] = String(isoStr || toIsoDate(Date.now())).split("-").map(Number);
  const dt = new Date(y, (m || 1) - 1, (d || 1) + deltaDays);
  return `${dt.getFullYear()}-${String(dt.getMonth() + 1).padStart(2, "0")}-${String(dt.getDate()).padStart(2, "0")}`;
};

const shiftSalaryMonth = (monthKey, deltaMonths) => {
  const [y, m] = String(monthKey || getSalaryMonthKey()).split("-").map(Number);
  const dt = new Date(y, (m || 1) - 1 + deltaMonths, 1);
  return `${dt.getFullYear()}-${String(dt.getMonth() + 1).padStart(2, "0")}`;
};

const formatNow12Hour = () => {
  const d = new Date();
  let h = d.getHours();
  const m = String(d.getMinutes()).padStart(2, "0");
  const ampm = h >= 12 ? "PM" : "AM";
  h = h % 12 || 12;
  return `${String(h).padStart(2, "0")}:${m} ${ampm}`;
};

export default function FinanceDashboardScreen({ navigation }) {
  const { theme, darkMode } = useTheme();
  const insets = useSafeAreaInsets();
  const topInset =
    Platform.OS === "ios"
      ? insets.top > 0
        ? insets.top + 6
        : 46
      : Math.max(StatusBar.currentHeight || 0, insets.top || 0, 24) + 10;

  const [shopId, setShopId] = useState("");
  const [actorContext, setActorContext] = useState({
    isStaff: false,
    role: FINANCE_ROLES.OWNER,
    actorId: "OWNER",
    actorName: "Store Owner",
    approvalLimit: 0,
    authorizedTerminalIds: ["all"],
  });
  const [accessBlockedReason, setAccessBlockedReason] = useState("");
  const [loading, setLoading] = useState(true);

  const [activeTab, setActiveTab] = useState("overview");
  const [timeframe, setTimeframe] = useState("this_month");
  const [terminalFilter, setTerminalFilter] = useState("all");
  const [salesSearch, setSalesSearch] = useState("");

  // Firestore Collections (matching Website Finance Portal)
  const [salesList, setSalesList] = useState([]);
  const [onlineOrders, setOnlineOrders] = useState([]);
  const [wasteRecords, setWasteRecords] = useState([]);
  const [shopProducts, setShopProducts] = useState([]);
  const [recipes, setRecipes] = useState([]);
  const [terminals, setTerminals] = useState([]);
  const [expensesList, setExpensesList] = useState([]);
  const [salaryRecords, setSalaryRecords] = useState([]);
  const [staffList, setStaffList] = useState([]);

  // Attendance State
  const [attendanceDate, setAttendanceDate] = useState(() => toIsoDate(Date.now()));
  const [attendanceRecords, setAttendanceRecords] = useState({});

  // Salary Month State
  const [salaryMonth, setSalaryMonth] = useState(() => getSalaryMonthKey());

  // Modals
  const [expenseModal, setExpenseModal] = useState(false);
  const [expTitle, setExpTitle] = useState("");
  const [expCategory, setExpCategory] = useState(SIMPLE_EXPENSE_CATEGORIES[0]);
  const [expAmount, setExpAmount] = useState("");
  const [expMethod, setExpMethod] = useState("Cash");
  const [expDesc, setExpDesc] = useState("");

  const [salaryConfigModal, setSalaryConfigModal] = useState(null);
  const [salaryInput, setSalaryInput] = useState("");

  const [salaryPayModal, setSalaryPayModal] = useState(null);
  const [payAmount, setPayAmount] = useState("");
  const [payMethod, setPayMethod] = useState("Bank Transfer");
  const [payNote, setPayNote] = useState("");

  const [saving, setSaving] = useState(false);

  useEffect(() => {
    const load = async () => {
      const sess = await getSession();
      const uid = sess?.uid || auth?.currentUser?.uid || "";
      setShopId(uid);
      if (sess?.staffId) {
        setActorContext({
          isStaff: true,
          role: normalizeRole(sess.role),
          actorId: sess.staffId,
          actorName: sess.staffName || "Staff",
          approvalLimit: Number(sess.approvalLimit || 50000),
          authorizedTerminalIds: sess.authorizedTerminalIds || ["all"],
        });
      }
      if (!uid) setLoading(false);
    };
    load();
  }, []);

  useEffect(() => {
    if (!shopId || !actorContext.isStaff || !actorContext.actorId) return undefined;
    return onSnapshot(doc(db, "users", shopId, "staffs", actorContext.actorId), (snap) => {
      if (!snap.exists()) {
        setAccessBlockedReason("Your staff account was removed.");
        return;
      }
      const d = snap.data();
      if (!isStaffActiveAndApproved(d)) {
        setAccessBlockedReason("Your Finance access is inactive or awaiting Admin approval.");
      } else {
        setAccessBlockedReason("");
        setActorContext((prev) => ({
          ...prev,
          role: normalizeRole(d.role),
          actorName: d.name || prev.actorName,
          approvalLimit: Number(d.approvalLimit ?? prev.approvalLimit ?? 50000),
          authorizedTerminalIds:
            Array.isArray(d.authorizedTerminalIds) && d.authorizedTerminalIds.length > 0
              ? d.authorizedTerminalIds
              : ["all"],
        }));
      }
    });
  }, [shopId, actorContext.isStaff, actorContext.actorId]);

  useEffect(() => {
    if (!shopId) return undefined;
    const unsubs = [
      onSnapshot(collection(db, "users", shopId, "sales"), (s) => {
        setSalesList(s.docs.map((d) => ({ id: d.id, ...d.data() })));
        setLoading(false);
      }),
      onSnapshot(collection(db, "users", shopId, "local_orders"), (s) => {
        const loc = s.docs.map((d) => ({ id: d.id, isGlobalMode: false, ...d.data() }));
        setOnlineOrders((p) => [...p.filter((x) => x.isGlobalMode), ...loc]);
      }),
      onSnapshot(collection(db, "users", shopId, "global_orders"), (s) => {
        const gl = s.docs.map((d) => ({ id: d.id, isGlobalMode: true, ...d.data() }));
        setOnlineOrders((p) => [...p.filter((x) => !x.isGlobalMode), ...gl]);
      }),
      onSnapshot(collection(db, "users", shopId, "inventory"), (s) => {
        const inv = s.docs.map((d) => ({ id: d.id, isMenu: false, ...d.data() }));
        setShopProducts((p) => [...p.filter((x) => x.isMenu), ...inv]);
      }),
      onSnapshot(collection(db, "users", shopId, "restaurant_menu"), (s) => {
        const menu = s.docs.map((d) => ({ id: d.id, isMenu: true, ...d.data() }));
        setShopProducts((p) => [...p.filter((x) => !x.isMenu), ...menu]);
      }),
      onSnapshot(collection(db, "users", shopId, "recipes"), (s) => {
        setRecipes(s.docs.map((d) => ({ id: d.id, ...d.data() })));
      }),
      onSnapshot(collection(db, "users", shopId, "waste_records"), (s) => {
        setWasteRecords(s.docs.map((d) => ({ id: d.id, ...d.data() })));
      }),
      onSnapshot(collection(db, "users", shopId, "terminals"), (s) => {
        setTerminals(s.docs.map((d) => ({ id: d.id, ...d.data() })));
      }),
      onSnapshot(collection(db, "users", shopId, "staffs"), (s) => {
        setStaffList(s.docs.map((d) => ({ id: d.id, ...d.data() })));
      }),
      subscribeFinanceSubcollection(db, shopId, "finance_expenses", setExpensesList),
      subscribeFinanceSubcollection(db, shopId, "finance_staff_salaries", setSalaryRecords),
    ];
    const fallbackTimer = setTimeout(() => setLoading(false), 2500);
    return () => {
      clearTimeout(fallbackTimer);
      unsubs.forEach((u) => typeof u === "function" && u());
    };
  }, [shopId]);

  useEffect(() => {
    if (!shopId || !attendanceDate) return undefined;
    return onSnapshot(doc(db, "users", shopId, "staff_attendance", attendanceDate), (snap) => {
      setAttendanceRecords(snap.exists() ? snap.data()?.records || {} : {});
    });
  }, [shopId, attendanceDate]);

  const snapshot = useMemo(
    () =>
      computeMobileFinancialSnapshot({
        salesList,
        onlineOrders,
        expensesList,
        salaryRecords,
        staffList,
        wasteRecords,
        terminals,
        shopProducts,
        recipes,
        timeframe,
        terminalFilter,
        actorContext,
      }),
    [
      salesList,
      onlineOrders,
      expensesList,
      salaryRecords,
      staffList,
      wasteRecords,
      terminals,
      shopProducts,
      recipes,
      timeframe,
      terminalFilter,
      actorContext,
    ]
  );

  const filteredSalesTxns = useMemo(() => {
    const q = salesSearch.trim().toLowerCase();
    if (!q) return snapshot.unifiedSales;
    return snapshot.unifiedSales.filter((s) =>
      [s.billNo, s.customerName, s.paymentMethod, s.terminalName]
        .map((v) => String(v || "").toLowerCase())
        .some((v) => v.includes(q))
    );
  }, [snapshot.unifiedSales, salesSearch]);

  const activeStaff = useMemo(
    () => staffList.filter((s) => s && s.isActive !== false && s.status !== "inactive"),
    [staffList]
  );

  const attendanceSummary = useMemo(() => {
    let present = 0;
    let halfDay = 0;
    let absent = 0;
    activeStaff.forEach((s) => {
      const sId = s.id || s.staffId;
      const st = attendanceRecords[sId]?.status;
      if (st === "present") present += 1;
      else if (st === "half_day") halfDay += 1;
      else if (st === "absent") absent += 1;
    });
    return {
      present,
      halfDay,
      absent,
      unmarked: Math.max(0, activeStaff.length - present - halfDay - absent),
    };
  }, [activeStaff, attendanceRecords]);

  const salaryRows = useMemo(() => {
    return activeStaff.map((staff) => {
      const sId = staff.id || staff.staffId;
      const docId = getSalaryDocId(sId, salaryMonth);
      const record = salaryRecords.find(
        (r) => r.id === docId || (r.staffId === sId && r.salaryMonth === salaryMonth)
      );
      const monthlySalary = Number(record?.monthlySalary ?? staff.monthlySalary ?? 0);
      const amountPaid = Number(record?.amountPaid ?? 0);
      const pendingAmount = Math.max(0, monthlySalary - amountPaid);
      const status =
        record?.status ||
        (monthlySalary > 0 && amountPaid >= monthlySalary - 0.01
          ? SALARY_STATUS.PAID
          : amountPaid > 0
          ? SALARY_STATUS.PARTIALLY_PAID
          : SALARY_STATUS.PENDING);
      return {
        staffId: sId,
        salaryDocId: record?.id || docId,
        hasRecord: Boolean(record),
        name: staff.name || "Staff",
        role: staff.role || "staff",
        monthlySalary,
        amountPaid,
        pendingAmount,
        status,
        terminalId: staff.terminalId || "legacy_counter",
        terminalName: staff.terminalName || "Main Counter",
      };
    });
  }, [activeStaff, salaryRecords, salaryMonth]);

  const salaryTotals = useMemo(
    () =>
      salaryRows.reduce(
        (acc, r) => ({
          total: acc.total + r.monthlySalary,
          paid: acc.paid + r.amountPaid,
          pending: acc.pending + r.pendingAmount,
        }),
        { total: 0, paid: 0, pending: 0 }
      ),
    [salaryRows]
  );

  const handleLogout = async () => {
    await clearSession();
    navigation.reset({ index: 0, routes: [{ name: "Login" }] });
  };

  if (accessBlockedReason) {
    return (
      <SafeAreaView
        style={[
          styles.safe,
          { backgroundColor: theme.background, justifyContent: "center", alignItems: "center", padding: 24 },
        ]}
      >
        <Icon name="shield-lock-outline" size={58} color="#dc2626" />
        <Text style={{ fontSize: 19, fontWeight: "800", color: "#b91c1c", marginTop: 12 }}>
          Access Restricted
        </Text>
        <Text style={{ fontSize: 13.5, color: theme.subText, textAlign: "center", marginTop: 8, marginBottom: 20 }}>
          {accessBlockedReason}
        </Text>
        <TouchableOpacity onPress={handleLogout} style={styles.primaryBtn}>
          <Text style={{ color: "#fff", fontWeight: "800" }}>Return to Login</Text>
        </TouchableOpacity>
      </SafeAreaView>
    );
  }

  const k = snapshot.kpis;
  const roleLabel = !actorContext.isStaff
    ? "ADMIN / OWNER"
    : actorContext.role === FINANCE_ROLES.FINANCE_MANAGER
    ? "FINANCE MANAGER"
    : String(actorContext.role || "FINANCE").toUpperCase();

  const handleAddExpense = async () => {
    try {
      setSaving(true);
      await saveMobileSimpleExpense(
        db,
        shopId,
        {
          title: expTitle.trim() || expCategory,
          category: expCategory,
          amount: Number(expAmount),
          paymentMethod: expMethod,
          description: expDesc,
          terminalId: terminalFilter !== "all" ? terminalFilter : "legacy_counter",
        },
        actorContext
      );
      setExpenseModal(false);
      setExpTitle("");
      setExpAmount("");
      setExpDesc("");
      Alert.alert("Saved", "Expense recorded successfully.");
    } catch (err) {
      Alert.alert("Error", err.message);
    } finally {
      setSaving(false);
    }
  };

  const handleMarkAttendance = async (staffId, status) => {
    const existing = attendanceRecords[staffId] || {};
    const timeStr = formatNow12Hour();
    const updated = {
      ...attendanceRecords,
      [staffId]: {
        ...existing,
        status,
        inTime: existing.inTime || (status === "present" || status === "half_day" ? timeStr : ""),
        outTime: existing.outTime || "",
        notes: existing.notes || "",
        updatedAtMs: Date.now(),
      },
    };
    setAttendanceRecords(updated);
    try {
      await saveMobileStaffAttendance(db, shopId, attendanceDate, updated, actorContext);
    } catch (err) {
      Alert.alert("Error", err.message);
    }
  };

  const handleMarkAllPresent = async () => {
    if (activeStaff.length === 0) return;
    const timeStr = formatNow12Hour();
    const updated = { ...attendanceRecords };
    activeStaff.forEach((s) => {
      const sId = s.id || s.staffId;
      const existing = updated[sId] || {};
      updated[sId] = {
        ...existing,
        status: "present",
        inTime: existing.inTime || timeStr,
        notes: existing.notes || "On shift",
        updatedAtMs: Date.now(),
      };
    });
    setAttendanceRecords(updated);
    try {
      await saveMobileStaffAttendance(db, shopId, attendanceDate, updated, actorContext);
      Alert.alert("Done", `Marked ${activeStaff.length} staff as Present.`);
    } catch (err) {
      Alert.alert("Error", err.message);
    }
  };

  const handleSaveSalaryConfig = async () => {
    if (!salaryConfigModal) return;
    try {
      setSaving(true);
      await saveMobileStaffSalaryConfig(
        db,
        shopId,
        {
          staffId: salaryConfigModal.staffId,
          staffName: salaryConfigModal.name,
          role: salaryConfigModal.role,
          salaryMonth,
          baseSalary: Number(salaryInput),
          terminalId: salaryConfigModal.terminalId,
          terminalName: salaryConfigModal.terminalName,
        },
        actorContext
      );
      setSalaryConfigModal(null);
      setSalaryInput("");
      Alert.alert("Saved", "Monthly salary updated.");
    } catch (err) {
      Alert.alert("Error", err.message);
    } finally {
      setSaving(false);
    }
  };

  const handleRecordSalaryPayment = async () => {
    if (!salaryPayModal) return;
    try {
      setSaving(true);
      await recordMobileStaffSalaryPayment(
        db,
        shopId,
        salaryPayModal.salaryDocId,
        {
          amount: Number(payAmount),
          paymentMethod: payMethod,
          note: payNote,
        },
        actorContext
      );
      setSalaryPayModal(null);
      setPayAmount("");
      setPayNote("");
      Alert.alert("Paid", "Salary payment recorded.");
    } catch (err) {
      Alert.alert("Error", err.message);
    } finally {
      setSaving(false);
    }
  };

  const pendingExpenseRequests = expensesList.filter(
    (e) => e && !e.isDeleted && e.status === EXPENSE_STATUS.PENDING_APPROVAL
  );

  return (
    <SafeAreaView edges={["bottom", "left", "right"]} style={[styles.safe, { backgroundColor: theme.background }]}>
      <StatusBar
        backgroundColor={theme.card}
        barStyle={darkMode ? "light-content" : "dark-content"}
        translucent={Platform.OS === "android"}
      />

      {/* Header */}
      <View
        style={[
          styles.header,
          { backgroundColor: theme.card, borderBottomColor: theme.border, paddingTop: topInset },
        ]}
      >
        {!actorContext.isStaff && (
          <TouchableOpacity onPress={() => navigation.goBack()} style={{ padding: 6 }}>
            <Icon name="arrow-left" size={22} color={theme.text} />
          </TouchableOpacity>
        )}
        <View style={{ flex: 1 }}>
          <Text style={[styles.headerTitle, { color: theme.text }]}>Finance Manager</Text>
          <Text style={{ fontSize: 11, fontWeight: "700", color: "#0f766e" }}>
            {roleLabel} • {actorContext.actorName}
          </Text>
        </View>
        {actorContext.isStaff && (
          <TouchableOpacity
            onPress={handleLogout}
            style={{ paddingHorizontal: 10, paddingVertical: 6, backgroundColor: "#fee2e2", borderRadius: 8 }}
          >
            <Text style={{ color: "#dc2626", fontWeight: "800", fontSize: 12 }}>Logout</Text>
          </TouchableOpacity>
        )}
      </View>

      {/* Timeframe & Terminal Filters (hidden on Attendance tab just like Website) */}
      {activeTab !== "attendance" && (
        <View style={{ paddingHorizontal: 12, paddingTop: 10, gap: 8 }}>
          <ScrollView horizontal showsHorizontalScrollIndicator={false}>
            {TIMEFRAMES.map((tf) => (
              <TouchableOpacity
                key={tf.id}
                onPress={() => setTimeframe(tf.id)}
                style={[styles.filterChip, timeframe === tf.id && styles.filterChipActive]}
              >
                <Text style={[styles.filterChipText, timeframe === tf.id && { color: "#fff" }]}>
                  {tf.label}
                </Text>
              </TouchableOpacity>
            ))}
          </ScrollView>

          <ScrollView horizontal showsHorizontalScrollIndicator={false}>
            {[
              { id: "all", label: "All Terminals" },
              { id: "legacy_counter", label: "Main Counter" },
              ...terminals.map((t) => ({ id: t.id, label: t.name })),
              { id: "online_store", label: "Online Shopping" },
            ].map((term) => (
              <TouchableOpacity
                key={term.id}
                onPress={() => setTerminalFilter(term.id)}
                style={[
                  styles.filterChip,
                  terminalFilter === term.id && { backgroundColor: "#0f766e", borderColor: "#0f766e" },
                ]}
              >
                <Text style={[styles.filterChipText, terminalFilter === term.id && { color: "#fff" }]}>
                  {term.label}
                </Text>
              </TouchableOpacity>
            ))}
          </ScrollView>
        </View>
      )}

      {/* Website-Aligned Navigation Tabs */}
      <View style={{ marginTop: 10 }}>
        <ScrollView
          horizontal
          showsHorizontalScrollIndicator={false}
          contentContainerStyle={{ paddingHorizontal: 12, gap: 6 }}
        >
          {TABS.map((t) => {
            const active = activeTab === t.id;
            return (
              <TouchableOpacity
                key={t.id}
                onPress={() => setActiveTab(t.id)}
                style={[styles.navTab, active && styles.navTabActive]}
              >
                <Icon name={t.icon} size={15} color={active ? "#fff" : "#475569"} />
                <Text style={[styles.navTabText, active && { color: "#fff" }]}>{t.label}</Text>
              </TouchableOpacity>
            );
          })}
        </ScrollView>
      </View>

      {loading ? (
        <ActivityIndicator size="large" color="#4f46e5" style={{ marginTop: 40 }} />
      ) : (
        <ScrollView contentContainerStyle={{ padding: 14, paddingBottom: 44 }}>
          {/* 1. FINANCE DASHBOARD */}
          {activeTab === "overview" && (
            <>
              <View style={styles.kpiGrid}>
                {[
                  {
                    label: "Total Sales",
                    val: formatINR(k.netSales),
                    sub: `${k.completedOrders} completed orders`,
                    color: "#4f46e5",
                    valColor: theme.text,
                  },
                  {
                    label: "Gross Profit",
                    val: formatINR(k.grossProfit),
                    sub: `${Number(k.grossMargin || 0).toFixed(1)}% margin • COGS ${formatINR(k.cogs)}`,
                    color: "#0ea5e9",
                    valColor: theme.text,
                  },
                  {
                    label: "Total Expenses",
                    val: formatINR(k.totalExpenses),
                    sub: `Ops ${formatINR(k.operationalExpenses)} • Salary ${formatINR(k.salaryPaid)}`,
                    color: "#f97316",
                    valColor: theme.text,
                  },
                  {
                    label: "Staff Salary",
                    val: formatINR(k.salaryPaid),
                    sub: `${k.employeeCount} staff • ${formatINR(k.salaryPending)} pending`,
                    color: "#8b5cf6",
                    valColor: theme.text,
                  },
                  {
                    label: "Waste Loss",
                    val: formatINR(k.wasteLoss),
                    sub: `${k.wasteCount} waste entries`,
                    color: "#ef4444",
                    valColor: k.wasteLoss > 0 ? "#dc2626" : theme.text,
                  },
                  {
                    label: k.netProfit >= 0 ? "Net Profit" : "Net Loss",
                    val: formatINR(k.netProfit),
                    sub: `${Number(k.netMargin || 0).toFixed(1)}% net margin`,
                    color: k.netProfit >= 0 ? "#10b981" : "#dc2626",
                    valColor: k.netProfit >= 0 ? "#047857" : "#dc2626",
                  },
                ].map((c) => (
                  <View
                    key={c.label}
                    style={[styles.kpiCard, { backgroundColor: theme.card, borderTopColor: c.color }]}
                  >
                    <Text style={{ fontSize: 10.5, fontWeight: "800", color: theme.subText }}>
                      {c.label.toUpperCase()}
                    </Text>
                    <Text style={{ fontSize: 17, fontWeight: "900", color: c.valColor, marginTop: 4 }}>
                      {c.val}
                    </Text>
                    <Text style={{ fontSize: 10.5, color: theme.subText, marginTop: 4 }} numberOfLines={2}>
                      {c.sub}
                    </Text>
                  </View>
                ))}
              </View>

              {pendingExpenseRequests.length > 0 && (
                <TouchableOpacity onPress={() => setActiveTab("expenses")} style={styles.alertBanner}>
                  <Text style={{ fontWeight: "800", color: "#b45309", fontSize: 13 }}>
                    ⏳ {pendingExpenseRequests.length} Expense Request(s) waiting for review →
                  </Text>
                </TouchableOpacity>
              )}

              <View style={[styles.sectionCard, { backgroundColor: theme.card }]}>
                <Text style={[styles.sectionTitle, { color: theme.text }]}>Payment Methods</Text>
                <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 10, marginTop: 6 }}>
                  <Text style={[styles.pmItem, { color: theme.text }]}>
                    💵 Cash: {formatINR(snapshot.paymentTotals.cash)}
                  </Text>
                  <Text style={[styles.pmItem, { color: theme.text }]}>
                    📱 UPI: {formatINR(snapshot.paymentTotals.upi)}
                  </Text>
                  <Text style={[styles.pmItem, { color: theme.text }]}>
                    💳 Card: {formatINR(snapshot.paymentTotals.card)}
                  </Text>
                  <Text style={[styles.pmItem, { color: theme.text }]}>
                    🏦 Bank/Online: {formatINR(snapshot.paymentTotals.bank)}
                  </Text>
                  <Text style={[styles.pmItem, { color: theme.text }]}>
                    📒 Credit: {formatINR(snapshot.paymentTotals.credit)}
                  </Text>
                </View>
              </View>

              <View style={[styles.sectionCard, { backgroundColor: theme.card }]}>
                <View style={styles.sectionHeaderRow}>
                  <Text style={[styles.sectionTitle, { color: theme.text }]}>Recent Transactions</Text>
                  <TouchableOpacity onPress={() => setActiveTab("sales")}>
                    <Text style={styles.linkText}>View all →</Text>
                  </TouchableOpacity>
                </View>
                {snapshot.recentTransactions.length === 0 ? (
                  <Text style={{ color: theme.subText, fontSize: 12.5, paddingVertical: 8 }}>
                    No completed sales in this period
                  </Text>
                ) : (
                  snapshot.recentTransactions.map((s) => (
                    <View key={s.id} style={styles.listRow}>
                      <View style={{ flex: 1 }}>
                        <Text style={{ fontWeight: "800", color: theme.text }}>
                          {s.billNo} • {s.customerName}
                        </Text>
                        <Text style={{ fontSize: 11.5, color: theme.subText }}>
                          {s.terminalName} • {formatDateShort(s.createdAtMs)}
                        </Text>
                      </View>
                      <Text style={{ fontWeight: "800", color: "#4f46e5" }}>{formatINR(s.totalAmount)}</Text>
                    </View>
                  ))
                )}
              </View>

              <View style={[styles.sectionCard, { backgroundColor: theme.card }]}>
                <View style={styles.sectionHeaderRow}>
                  <Text style={[styles.sectionTitle, { color: theme.text }]}>Recent Expenses</Text>
                  <TouchableOpacity onPress={() => setActiveTab("expenses")}>
                    <Text style={styles.linkText}>View all →</Text>
                  </TouchableOpacity>
                </View>
                {snapshot.recentExpenses.length === 0 ? (
                  <Text style={{ color: theme.subText, fontSize: 12.5, paddingVertical: 8 }}>
                    No expenses recorded in this period
                  </Text>
                ) : (
                  snapshot.recentExpenses.map((e) => (
                    <View key={e.id} style={styles.listRow}>
                      <View style={{ flex: 1 }}>
                        <Text style={{ fontWeight: "800", color: theme.text }}>{e.title}</Text>
                        <Text style={{ fontSize: 11.5, color: theme.subText }}>
                          {e.category} • {formatDateShort(e.createdAtMs)}
                        </Text>
                      </View>
                      <Text style={{ fontWeight: "800", color: "#dc2626" }}>{formatINR(e.amount)}</Text>
                    </View>
                  ))
                )}
              </View>
            </>
          )}

          {/* 2. SALES OVERVIEW */}
          {activeTab === "sales" && (
            <>
              <View style={styles.kpiGrid}>
                {snapshot.presets.map((p) => (
                  <View
                    key={p.id}
                    style={[styles.kpiCard, { backgroundColor: theme.card, borderTopColor: "#4f46e5" }]}
                  >
                    <Text style={{ fontSize: 10.5, fontWeight: "800", color: theme.subText }}>
                      {(PRESET_LABELS[p.id] || p.id).toUpperCase()}
                    </Text>
                    <Text style={{ fontSize: 16, fontWeight: "900", color: theme.text, marginTop: 4 }}>
                      {formatINR(p.total)}
                    </Text>
                    <Text style={{ fontSize: 11, color: theme.subText, marginTop: 3 }}>
                      {p.orders} orders
                    </Text>
                  </View>
                ))}
              </View>

              <View style={[styles.sectionCard, { backgroundColor: theme.card }]}>
                <Text style={[styles.sectionTitle, { color: theme.text }]}>Sales by Terminal</Text>
                {snapshot.byTerminal.length === 0 ? (
                  <Text style={{ color: theme.subText, fontSize: 12.5 }}>No terminal sales found</Text>
                ) : (
                  snapshot.byTerminal.map((tb) => (
                    <View key={tb.terminalId} style={styles.listRow}>
                      <View style={{ flex: 1 }}>
                        <Text style={{ fontWeight: "800", color: theme.text }}>{tb.terminalName}</Text>
                        <Text style={{ fontSize: 11.5, color: theme.subText }}>
                          {tb.ordersCount} orders • COGS {formatINR(tb.cogs)}
                        </Text>
                      </View>
                      <View style={{ alignItems: "flex-end" }}>
                        <Text style={{ fontWeight: "800", color: "#4f46e5" }}>{formatINR(tb.netSales)}</Text>
                        <Text
                          style={{
                            fontSize: 11.5,
                            fontWeight: "700",
                            color: tb.netProfit >= 0 ? "#16a34a" : "#dc2626",
                          }}
                        >
                          Profit: {formatINR(tb.netProfit)}
                        </Text>
                      </View>
                    </View>
                  ))
                )}
              </View>

              <View style={[styles.sectionCard, { backgroundColor: theme.card }]}>
                <Text style={[styles.sectionTitle, { color: theme.text }]}>
                  Sales Transactions ({filteredSalesTxns.length})
                </Text>
                <TextInput
                  placeholder="Search bill no, customer, payment..."
                  placeholderTextColor="#94a3b8"
                  value={salesSearch}
                  onChangeText={setSalesSearch}
                  style={styles.input}
                />
                {filteredSalesTxns.length === 0 ? (
                  <Text style={{ color: theme.subText, fontSize: 12.5 }}>No matching sales</Text>
                ) : (
                  filteredSalesTxns.slice(0, 60).map((s) => (
                    <View key={s.id} style={styles.listRow}>
                      <View style={{ flex: 1 }}>
                        <Text style={{ fontWeight: "800", color: theme.text }}>
                          {s.billNo} • {s.customerName}
                        </Text>
                        <Text style={{ fontSize: 11.5, color: theme.subText }}>
                          {s.terminalName} • {s.paymentMethod} • {formatDateShort(s.createdAtMs)}
                        </Text>
                      </View>
                      <Text style={{ fontWeight: "800", color: s.status === "refunded" ? "#dc2626" : "#4f46e5" }}>
                        {formatINR(s.totalAmount)}
                      </Text>
                    </View>
                  ))
                )}
              </View>
            </>
          )}

          {/* 3. PROFIT & LOSS */}
          {activeTab === "profit_loss" && (
            <View style={[styles.sectionCard, { backgroundColor: theme.card }]}>
              <Text style={[styles.sectionTitle, { color: theme.text }]}>Profit &amp; Loss Summary</Text>
              <Text style={{ fontSize: 12, color: theme.subText, marginBottom: 10 }}>
                Simple breakdown of sales, product cost, expenses, salary, and waste loss.
              </Text>
              {[
                { label: "Total Sales (Net)", val: k.netSales, bold: true },
                { label: "Less: Product Cost (COGS)", val: -k.cogs },
                {
                  label: `Gross Profit (${Number(k.grossMargin || 0).toFixed(1)}%)`,
                  val: k.grossProfit,
                  bold: true,
                },
                { label: "Less: Business Expenses", val: -k.operationalExpenses },
                { label: "Less: Staff Salary Paid", val: -k.salaryPaid },
                { label: "Less: Waste / Spoilage Loss", val: -k.wasteLoss },
                {
                  label: `${k.netProfit >= 0 ? "Net Profit" : "Net Loss"} (${Number(k.netMargin || 0).toFixed(1)}%)`,
                  val: k.netProfit,
                  bold: true,
                  highlight: true,
                },
              ].map((r, idx) => (
                <View
                  key={idx}
                  style={[
                    styles.listRow,
                    r.highlight && {
                      backgroundColor: r.val >= 0 ? "#ecfdf5" : "#fef2f2",
                      paddingHorizontal: 10,
                      borderRadius: 10,
                      marginTop: 6,
                      borderBottomWidth: 0,
                    },
                  ]}
                >
                  <Text style={{ fontWeight: r.bold ? "800" : "500", color: theme.text, flex: 1 }}>
                    {r.label}
                  </Text>
                  <Text
                    style={{
                      fontWeight: r.bold ? "900" : "700",
                      color: r.val < 0 ? "#dc2626" : r.highlight ? "#047857" : theme.text,
                    }}
                  >
                    {formatINR(r.val)}
                  </Text>
                </View>
              ))}
            </View>
          )}

          {/* 4. WASTE LOSS */}
          {activeTab === "waste" && (
            <>
              <View style={styles.kpiGrid}>
                <View style={[styles.kpiCard, { backgroundColor: theme.card, borderTopColor: "#ef4444" }]}>
                  <Text style={{ fontSize: 10.5, fontWeight: "800", color: theme.subText }}>TOTAL WASTE LOSS</Text>
                  <Text style={{ fontSize: 17, fontWeight: "900", color: "#dc2626", marginTop: 4 }}>
                    {formatINR(k.wasteLoss)}
                  </Text>
                </View>
                <View style={[styles.kpiCard, { backgroundColor: theme.card, borderTopColor: "#f97316" }]}>
                  <Text style={{ fontSize: 10.5, fontWeight: "800", color: theme.subText }}>WASTE ENTRIES</Text>
                  <Text style={{ fontSize: 17, fontWeight: "900", color: theme.text, marginTop: 4 }}>
                    {k.wasteCount}
                  </Text>
                </View>
              </View>

              <TouchableOpacity
                onPress={() => navigation.navigate("WasteManagement")}
                style={[styles.primaryBtn, { marginBottom: 12 }]}
              >
                <Text style={{ color: "#fff", fontWeight: "800" }}>+ Open Waste Management &amp; Log Waste</Text>
              </TouchableOpacity>

              <View style={[styles.sectionCard, { backgroundColor: theme.card }]}>
                <Text style={[styles.sectionTitle, { color: theme.text }]}>
                  Waste &amp; Spoilage Records ({snapshot.filteredWasteRecords.length})
                </Text>
                {snapshot.filteredWasteRecords.length === 0 ? (
                  <Text style={{ color: theme.subText, fontSize: 12.5 }}>
                    No waste entries in this period
                  </Text>
                ) : (
                  snapshot.filteredWasteRecords.slice(0, 50).map((w) => (
                    <View key={w.id} style={styles.listRow}>
                      <View style={{ flex: 1 }}>
                        <Text style={{ fontWeight: "800", color: theme.text }}>
                          {w.itemName || w.productName || "Item"}
                        </Text>
                        <Text style={{ fontSize: 11.5, color: theme.subText }}>
                          {w.reason || "Waste"} • Qty: {w.quantity || w.qty || 1} • {formatDateShort(w.createdAtMs)}
                        </Text>
                      </View>
                      <Text style={{ fontWeight: "800", color: "#dc2626" }}>
                        {formatINR(w.totalLoss ?? w.lossAmount ?? 0)}
                      </Text>
                    </View>
                  ))
                )}
              </View>
            </>
          )}

          {/* 5. EXPENSES */}
          {activeTab === "expenses" && (
            <>
              <View style={styles.kpiGrid}>
                <View style={[styles.kpiCard, { backgroundColor: theme.card, borderTopColor: "#f97316" }]}>
                  <Text style={{ fontSize: 10.5, fontWeight: "800", color: theme.subText }}>
                    OPERATIONAL EXPENSES
                  </Text>
                  <Text style={{ fontSize: 17, fontWeight: "900", color: theme.text, marginTop: 4 }}>
                    {formatINR(k.operationalExpenses)}
                  </Text>
                </View>
                <View style={[styles.kpiCard, { backgroundColor: theme.card, borderTopColor: "#4f46e5" }]}>
                  <Text style={{ fontSize: 10.5, fontWeight: "800", color: theme.subText }}>ENTRIES</Text>
                  <Text style={{ fontSize: 17, fontWeight: "900", color: theme.text, marginTop: 4 }}>
                    {snapshot.filteredExpenses.length}
                  </Text>
                </View>
              </View>

              <TouchableOpacity
                onPress={() => setExpenseModal(true)}
                style={[styles.primaryBtn, { marginBottom: 12 }]}
              >
                <Text style={{ color: "#fff", fontWeight: "800" }}>+ Add Expense</Text>
              </TouchableOpacity>

              {pendingExpenseRequests.length > 0 && (
                <View style={[styles.sectionCard, { backgroundColor: theme.card, borderColor: "#fde68a" }]}>
                  <Text style={[styles.sectionTitle, { color: "#b45309" }]}>
                    Pending Approval ({pendingExpenseRequests.length})
                  </Text>
                  {pendingExpenseRequests.map((exp) => {
                    const appCheck = canApproveExpense(actorContext, exp);
                    return (
                      <View key={exp.id} style={styles.listRow}>
                        <View style={{ flex: 1 }}>
                          <Text style={{ fontWeight: "800", color: theme.text }}>
                            {exp.title || exp.category}
                          </Text>
                          <Text style={{ fontSize: 11.5, color: theme.subText }}>
                            {exp.category} • By {exp.requestedByName || "Staff"}
                          </Text>
                        </View>
                        <View style={{ alignItems: "flex-end", gap: 6 }}>
                          <Text style={{ fontWeight: "900", color: theme.text }}>
                            {formatINR(exp.amount)}
                          </Text>
                          {appCheck.allowed && (
                            <View style={{ flexDirection: "row", gap: 6 }}>
                              <TouchableOpacity
                                onPress={() =>
                                  reviewMobileExpense(db, shopId, exp, "approve", actorContext).catch((e) =>
                                    Alert.alert("Error", e.message)
                                  )
                                }
                                style={[styles.smallBtn, { backgroundColor: "#16a34a" }]}
                              >
                                <Text style={{ color: "#fff", fontWeight: "700", fontSize: 11 }}>Approve</Text>
                              </TouchableOpacity>
                              <TouchableOpacity
                                onPress={() =>
                                  reviewMobileExpense(db, shopId, exp, "reject", actorContext).catch((e) =>
                                    Alert.alert("Error", e.message)
                                  )
                                }
                                style={[styles.smallBtn, { backgroundColor: "#dc2626" }]}
                              >
                                <Text style={{ color: "#fff", fontWeight: "700", fontSize: 11 }}>Reject</Text>
                              </TouchableOpacity>
                            </View>
                          )}
                        </View>
                      </View>
                    );
                  })}
                </View>
              )}

              <View style={[styles.sectionCard, { backgroundColor: theme.card }]}>
                <Text style={[styles.sectionTitle, { color: theme.text }]}>
                  Recorded Expenses ({snapshot.filteredExpenses.length})
                </Text>
                {snapshot.filteredExpenses.length === 0 ? (
                  <Text style={{ color: theme.subText, fontSize: 12.5 }}>
                    No expenses recorded in this period
                  </Text>
                ) : (
                  snapshot.filteredExpenses.map((exp) => (
                    <View key={exp.id} style={styles.listRow}>
                      <View style={{ flex: 1 }}>
                        <Text style={{ fontWeight: "800", color: theme.text }}>{exp.title}</Text>
                        <Text style={{ fontSize: 11.5, color: theme.subText }}>
                          {exp.category} • {exp.paymentMethod || "Cash"} • {formatDateShort(exp.createdAtMs)}
                        </Text>
                      </View>
                      <View style={{ alignItems: "flex-end", gap: 4 }}>
                        <Text style={{ fontWeight: "900", color: theme.text }}>{formatINR(exp.amount)}</Text>
                        {exp.status === EXPENSE_STATUS.APPROVED && actorContext.isStaff && (
                          <TouchableOpacity
                            onPress={() =>
                              markMobileExpensePaid(db, shopId, exp, exp.paymentMethod, actorContext).catch((e) =>
                                Alert.alert("Error", e.message)
                              )
                            }
                            style={[styles.smallBtn, { backgroundColor: "#0284c7" }]}
                          >
                            <Text style={{ color: "#fff", fontWeight: "700", fontSize: 10.5 }}>Mark Paid</Text>
                          </TouchableOpacity>
                        )}
                      </View>
                    </View>
                  ))
                )}
              </View>
            </>
          )}

          {/* 6. STAFF ATTENDANCE */}
          {activeTab === "attendance" && (
            <>
              <View style={[styles.sectionCard, { backgroundColor: theme.card }]}>
                <View style={styles.sectionHeaderRow}>
                  <TouchableOpacity
                    onPress={() => setAttendanceDate((d) => shiftIsoDate(d, -1))}
                    style={styles.iconBoxBtn}
                  >
                    <Icon name="chevron-left" size={20} color="#334155" />
                  </TouchableOpacity>
                  <TouchableOpacity onPress={() => setAttendanceDate(toIsoDate(Date.now()))}>
                    <Text style={{ fontSize: 15, fontWeight: "800", color: theme.text }}>
                      {formatDateShort(attendanceDate)}
                    </Text>
                    <Text style={{ fontSize: 11, color: "#4f46e5", textAlign: "center", fontWeight: "700" }}>
                      Tap for Today
                    </Text>
                  </TouchableOpacity>
                  <TouchableOpacity
                    onPress={() => setAttendanceDate((d) => shiftIsoDate(d, 1))}
                    style={styles.iconBoxBtn}
                  >
                    <Icon name="chevron-right" size={20} color="#334155" />
                  </TouchableOpacity>
                </View>

                <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8, marginTop: 12 }}>
                  <Text style={[styles.badgePill, { backgroundColor: "#dcfce7", color: "#15803d" }]}>
                    Present: {attendanceSummary.present}
                  </Text>
                  <Text style={[styles.badgePill, { backgroundColor: "#fef3c7", color: "#b45309" }]}>
                    Half Day: {attendanceSummary.halfDay}
                  </Text>
                  <Text style={[styles.badgePill, { backgroundColor: "#fee2e2", color: "#dc2626" }]}>
                    Absent: {attendanceSummary.absent}
                  </Text>
                  <Text style={[styles.badgePill, { backgroundColor: "#f1f5f9", color: "#475569" }]}>
                    Pending: {attendanceSummary.unmarked}
                  </Text>
                </View>
              </View>

              {activeStaff.length > 0 && (
                <TouchableOpacity
                  onPress={handleMarkAllPresent}
                  style={[styles.primaryBtn, { backgroundColor: "#16a34a", marginBottom: 12 }]}
                >
                  <Text style={{ color: "#fff", fontWeight: "800" }}>✓ Mark All Present</Text>
                </TouchableOpacity>
              )}

              <View style={[styles.sectionCard, { backgroundColor: theme.card }]}>
                <Text style={[styles.sectionTitle, { color: theme.text }]}>
                  Staff List ({activeStaff.length})
                </Text>
                {activeStaff.length === 0 ? (
                  <Text style={{ color: theme.subText, fontSize: 12.5 }}>
                    No staff members added yet.
                  </Text>
                ) : (
                  activeStaff.map((staff) => {
                    const sId = staff.id || staff.staffId;
                    const rec = attendanceRecords[sId] || {};
                    const st = rec.status || "";
                    return (
                      <View key={sId} style={[styles.listRow, { flexDirection: "column", alignItems: "stretch" }]}>
                        <View style={{ flexDirection: "row", justifyContent: "space-between", alignItems: "center" }}>
                          <View>
                            <Text style={{ fontWeight: "800", color: theme.text }}>{staff.name || "Staff"}</Text>
                            <Text style={{ fontSize: 11.5, color: theme.subText }}>
                              {String(staff.role || "staff").toUpperCase()}
                              {rec.inTime ? ` • In: ${rec.inTime}` : ""}
                            </Text>
                          </View>
                        </View>
                        <View style={{ flexDirection: "row", gap: 8, marginTop: 8 }}>
                          {[
                            { id: "present", label: "Present", bg: "#16a34a" },
                            { id: "half_day", label: "Half Day", bg: "#d97706" },
                            { id: "absent", label: "Absent", bg: "#dc2626" },
                          ].map((opt) => {
                            const active = st === opt.id;
                            return (
                              <TouchableOpacity
                                key={opt.id}
                                onPress={() => handleMarkAttendance(sId, opt.id)}
                                style={[
                                  styles.attBtn,
                                  {
                                    backgroundColor: active ? opt.bg : "#f1f5f9",
                                    borderColor: active ? opt.bg : "#cbd5e1",
                                  },
                                ]}
                              >
                                <Text style={{ fontSize: 12, fontWeight: "800", color: active ? "#fff" : "#334155" }}>
                                  {opt.label}
                                </Text>
                              </TouchableOpacity>
                            );
                          })}
                        </View>
                      </View>
                    );
                  })
                )}
              </View>
            </>
          )}

          {/* 7. STAFF SALARY */}
          {activeTab === "salary" && (
            <>
              <View style={[styles.sectionCard, { backgroundColor: theme.card }]}>
                <View style={styles.sectionHeaderRow}>
                  <TouchableOpacity
                    onPress={() => setSalaryMonth((m) => shiftSalaryMonth(m, -1))}
                    style={styles.iconBoxBtn}
                  >
                    <Icon name="chevron-left" size={20} color="#334155" />
                  </TouchableOpacity>
                  <TouchableOpacity onPress={() => setSalaryMonth(getSalaryMonthKey())}>
                    <Text style={{ fontSize: 15, fontWeight: "800", color: theme.text }}>
                      {formatSalaryMonth(salaryMonth)}
                    </Text>
                    <Text style={{ fontSize: 11, color: "#4f46e5", textAlign: "center", fontWeight: "700" }}>
                      Tap for Current Month
                    </Text>
                  </TouchableOpacity>
                  <TouchableOpacity
                    onPress={() => setSalaryMonth((m) => shiftSalaryMonth(m, 1))}
                    style={styles.iconBoxBtn}
                  >
                    <Icon name="chevron-right" size={20} color="#334155" />
                  </TouchableOpacity>
                </View>
              </View>

              <View style={styles.kpiGrid}>
                <View style={[styles.kpiCard, { backgroundColor: theme.card, borderTopColor: "#8b5cf6" }]}>
                  <Text style={{ fontSize: 10.5, fontWeight: "800", color: theme.subText }}>TOTAL PAYROLL</Text>
                  <Text style={{ fontSize: 16, fontWeight: "900", color: theme.text, marginTop: 4 }}>
                    {formatINR(salaryTotals.total)}
                  </Text>
                </View>
                <View style={[styles.kpiCard, { backgroundColor: theme.card, borderTopColor: "#10b981" }]}>
                  <Text style={{ fontSize: 10.5, fontWeight: "800", color: theme.subText }}>PAID / PENDING</Text>
                  <Text style={{ fontSize: 14, fontWeight: "900", color: "#047857", marginTop: 4 }}>
                    {formatINR(salaryTotals.paid)}
                  </Text>
                  <Text style={{ fontSize: 11, color: "#d97706", fontWeight: "700" }}>
                    Pending: {formatINR(salaryTotals.pending)}
                  </Text>
                </View>
              </View>

              <View style={[styles.sectionCard, { backgroundColor: theme.card }]}>
                <Text style={[styles.sectionTitle, { color: theme.text }]}>
                  Staff Salaries ({salaryRows.length})
                </Text>
                {salaryRows.length === 0 ? (
                  <Text style={{ color: theme.subText, fontSize: 12.5 }}>No staff members added yet.</Text>
                ) : (
                  salaryRows.map((row) => {
                    const statusColor =
                      row.status === SALARY_STATUS.PAID
                        ? "#16a34a"
                        : row.status === SALARY_STATUS.PARTIALLY_PAID
                        ? "#d97706"
                        : "#64748b";
                    const statusLabel =
                      row.status === SALARY_STATUS.PAID
                        ? "Paid"
                        : row.status === SALARY_STATUS.PARTIALLY_PAID
                        ? "Partial"
                        : "Pending";
                    return (
                      <View key={row.staffId} style={[styles.listRow, { flexDirection: "column", alignItems: "stretch" }]}>
                        <View style={{ flexDirection: "row", justifyContent: "space-between", alignItems: "center" }}>
                          <View style={{ flex: 1 }}>
                            <Text style={{ fontWeight: "800", color: theme.text }}>{row.name}</Text>
                            <Text style={{ fontSize: 11.5, color: theme.subText }}>
                              {String(row.role).toUpperCase()} • Monthly: {formatINR(row.monthlySalary)}
                            </Text>
                            <Text style={{ fontSize: 11.5, color: theme.subText }}>
                              Paid: {formatINR(row.amountPaid)} • Pending: {formatINR(row.pendingAmount)}
                            </Text>
                          </View>
                          <Text style={[styles.badgePill, { backgroundColor: `${statusColor}20`, color: statusColor }]}>
                            {statusLabel}
                          </Text>
                        </View>

                        <View style={{ flexDirection: "row", gap: 8, marginTop: 8 }}>
                          <TouchableOpacity
                            onPress={() => {
                              setSalaryConfigModal(row);
                              setSalaryInput(row.monthlySalary > 0 ? String(row.monthlySalary) : "");
                            }}
                            style={[styles.smallBtn, { backgroundColor: "#eef2ff", borderWidth: 1, borderColor: "#c7d2fe" }]}
                          >
                            <Text style={{ color: "#4338ca", fontWeight: "800", fontSize: 11.5 }}>
                              Set Salary
                            </Text>
                          </TouchableOpacity>
                          {row.hasRecord && row.pendingAmount > 0 && (
                            <TouchableOpacity
                              onPress={() => {
                                setSalaryPayModal(row);
                                setPayAmount(String(row.pendingAmount));
                                setPayNote("");
                              }}
                              style={[styles.smallBtn, { backgroundColor: "#16a34a" }]}
                            >
                              <Text style={{ color: "#fff", fontWeight: "800", fontSize: 11.5 }}>
                                Record Payment
                              </Text>
                            </TouchableOpacity>
                          )}
                        </View>
                      </View>
                    );
                  })
                )}
              </View>
            </>
          )}
        </ScrollView>
      )}

      {/* Add Expense Modal */}
      <Modal visible={expenseModal} transparent animationType="slide">
        <View style={styles.modalBg}>
          <View style={[styles.modalCard, { backgroundColor: theme.card }]}>
            <Text style={[styles.modalTitle, { color: theme.text }]}>Add Expense</Text>
            <ScrollView horizontal showsHorizontalScrollIndicator={false} style={{ marginBottom: 10 }}>
              {SIMPLE_EXPENSE_CATEGORIES.map((c) => (
                <TouchableOpacity
                  key={c}
                  onPress={() => setExpCategory(c)}
                  style={[styles.chip, expCategory === c && styles.chipActive]}
                >
                  <Text
                    style={{
                      fontSize: 11.5,
                      fontWeight: "700",
                      color: expCategory === c ? "#fff" : "#334155",
                    }}
                  >
                    {c}
                  </Text>
                </TouchableOpacity>
              ))}
            </ScrollView>
            <TextInput
              placeholder="Expense Title (e.g. Shop Rent, EB Bill)"
              placeholderTextColor="#94a3b8"
              value={expTitle}
              onChangeText={setExpTitle}
              style={styles.input}
            />
            <TextInput
              placeholder="Amount (₹)"
              placeholderTextColor="#94a3b8"
              keyboardType="numeric"
              value={expAmount}
              onChangeText={setExpAmount}
              style={styles.input}
            />
            <TextInput
              placeholder="Notes (optional)"
              placeholderTextColor="#94a3b8"
              value={expDesc}
              onChangeText={setExpDesc}
              style={styles.input}
            />
            <ScrollView horizontal showsHorizontalScrollIndicator={false} style={{ marginBottom: 10 }}>
              {PAYMENT_METHODS.map((m) => (
                <TouchableOpacity
                  key={m}
                  onPress={() => setExpMethod(m)}
                  style={[styles.chip, expMethod === m && styles.chipActive]}
                >
                  <Text
                    style={{
                      fontSize: 11.5,
                      fontWeight: "700",
                      color: expMethod === m ? "#fff" : "#334155",
                    }}
                  >
                    {m}
                  </Text>
                </TouchableOpacity>
              ))}
            </ScrollView>
            <View style={styles.modalActions}>
              <TouchableOpacity onPress={() => setExpenseModal(false)} style={styles.cancelBtn}>
                <Text style={{ fontWeight: "700", color: "#334155" }}>Cancel</Text>
              </TouchableOpacity>
              <TouchableOpacity onPress={handleAddExpense} disabled={saving} style={styles.saveBtn}>
                <Text style={{ color: "#fff", fontWeight: "700" }}>{saving ? "Saving..." : "Save Expense"}</Text>
              </TouchableOpacity>
            </View>
          </View>
        </View>
      </Modal>

      {/* Set Monthly Salary Modal */}
      <Modal visible={Boolean(salaryConfigModal)} transparent animationType="fade">
        <View style={styles.modalBg}>
          <View style={[styles.modalCard, { backgroundColor: theme.card }]}>
            <Text style={[styles.modalTitle, { color: theme.text }]}>
              Set Salary • {salaryConfigModal?.name}
            </Text>
            <Text style={{ fontSize: 12, color: theme.subText, marginBottom: 10 }}>
              Month: {formatSalaryMonth(salaryMonth)}
            </Text>
            <TextInput
              placeholder="Monthly Salary (₹)"
              placeholderTextColor="#94a3b8"
              keyboardType="numeric"
              value={salaryInput}
              onChangeText={setSalaryInput}
              style={styles.input}
            />
            <View style={styles.modalActions}>
              <TouchableOpacity onPress={() => setSalaryConfigModal(null)} style={styles.cancelBtn}>
                <Text style={{ fontWeight: "700", color: "#334155" }}>Cancel</Text>
              </TouchableOpacity>
              <TouchableOpacity onPress={handleSaveSalaryConfig} disabled={saving} style={styles.saveBtn}>
                <Text style={{ color: "#fff", fontWeight: "700" }}>{saving ? "Saving..." : "Save"}</Text>
              </TouchableOpacity>
            </View>
          </View>
        </View>
      </Modal>

      {/* Record Salary Payment Modal */}
      <Modal visible={Boolean(salaryPayModal)} transparent animationType="fade">
        <View style={styles.modalBg}>
          <View style={[styles.modalCard, { backgroundColor: theme.card }]}>
            <Text style={[styles.modalTitle, { color: theme.text }]}>
              Pay Salary • {salaryPayModal?.name}
            </Text>
            <Text style={{ fontSize: 12, color: theme.subText, marginBottom: 10 }}>
              Pending: {formatINR(salaryPayModal?.pendingAmount || 0)}
            </Text>
            <TextInput
              placeholder="Payment Amount (₹)"
              placeholderTextColor="#94a3b8"
              keyboardType="numeric"
              value={payAmount}
              onChangeText={setPayAmount}
              style={styles.input}
            />
            <TextInput
              placeholder="Note (optional)"
              placeholderTextColor="#94a3b8"
              value={payNote}
              onChangeText={setPayNote}
              style={styles.input}
            />
            <ScrollView horizontal showsHorizontalScrollIndicator={false} style={{ marginBottom: 10 }}>
              {PAYMENT_METHODS.map((m) => (
                <TouchableOpacity
                  key={m}
                  onPress={() => setPayMethod(m)}
                  style={[styles.chip, payMethod === m && styles.chipActive]}
                >
                  <Text
                    style={{
                      fontSize: 11.5,
                      fontWeight: "700",
                      color: payMethod === m ? "#fff" : "#334155",
                    }}
                  >
                    {m}
                  </Text>
                </TouchableOpacity>
              ))}
            </ScrollView>
            <View style={styles.modalActions}>
              <TouchableOpacity onPress={() => setSalaryPayModal(null)} style={styles.cancelBtn}>
                <Text style={{ fontWeight: "700", color: "#334155" }}>Cancel</Text>
              </TouchableOpacity>
              <TouchableOpacity onPress={handleRecordSalaryPayment} disabled={saving} style={styles.saveBtn}>
                <Text style={{ color: "#fff", fontWeight: "700" }}>{saving ? "Paying..." : "Confirm Pay"}</Text>
              </TouchableOpacity>
            </View>
          </View>
        </View>
      </Modal>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safe: { flex: 1 },
  header: {
    flexDirection: "row",
    alignItems: "center",
    paddingHorizontal: 14,
    paddingVertical: 12,
    borderBottomWidth: 1,
    gap: 10,
  },
  headerTitle: { fontSize: 17, fontWeight: "800" },
  filterChip: {
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: 999,
    backgroundColor: "#e2e8f0",
    borderWidth: 1,
    borderColor: "#cbd5e1",
    marginRight: 6,
  },
  filterChipActive: { backgroundColor: "#4f46e5", borderColor: "#4f46e5" },
  filterChipText: { fontSize: 11.5, fontWeight: "700", color: "#334155" },
  navTab: {
    flexDirection: "row",
    alignItems: "center",
    gap: 5,
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderRadius: 10,
    backgroundColor: "#e2e8f0",
  },
  navTabActive: { backgroundColor: "#0f172a" },
  navTabText: { fontSize: 12, fontWeight: "700", color: "#475569" },
  kpiGrid: {
    flexDirection: "row",
    flexWrap: "wrap",
    justifyContent: "space-between",
    gap: 10,
    marginBottom: 14,
  },
  kpiCard: {
    width: "48.3%",
    borderRadius: 12,
    padding: 12,
    borderTopWidth: 3,
    borderWidth: 1,
    borderColor: "#e2e8f0",
  },
  alertBanner: {
    backgroundColor: "#fffbeb",
    borderColor: "#fde68a",
    borderWidth: 1.5,
    borderRadius: 10,
    padding: 12,
    marginBottom: 12,
  },
  sectionCard: {
    borderRadius: 14,
    padding: 14,
    borderWidth: 1,
    borderColor: "#e2e8f0",
    marginBottom: 12,
  },
  sectionHeaderRow: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
    marginBottom: 4,
  },
  sectionTitle: { fontSize: 15, fontWeight: "800", marginBottom: 4 },
  linkText: { fontSize: 12, fontWeight: "800", color: "#4f46e5" },
  pmItem: { fontSize: 12, fontWeight: "700" },
  listRow: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
    paddingVertical: 9,
    borderBottomWidth: 1,
    borderBottomColor: "#f1f5f9",
    gap: 8,
  },
  primaryBtn: { backgroundColor: "#4f46e5", padding: 12, borderRadius: 10, alignItems: "center" },
  smallBtn: { paddingHorizontal: 12, paddingVertical: 6, borderRadius: 7 },
  iconBoxBtn: {
    padding: 8,
    borderRadius: 9,
    backgroundColor: "#f1f5f9",
    borderWidth: 1,
    borderColor: "#e2e8f0",
  },
  badgePill: {
    fontSize: 11,
    fontWeight: "800",
    paddingHorizontal: 9,
    paddingVertical: 4,
    borderRadius: 999,
    overflow: "hidden",
  },
  attBtn: {
    flex: 1,
    paddingVertical: 8,
    borderRadius: 8,
    borderWidth: 1,
    alignItems: "center",
  },
  modalBg: { flex: 1, backgroundColor: "rgba(15,23,42,0.55)", justifyContent: "center", padding: 18 },
  modalCard: { borderRadius: 16, padding: 18 },
  modalTitle: { fontSize: 16, fontWeight: "800", marginBottom: 12 },
  input: {
    backgroundColor: "#f1f5f9",
    borderRadius: 10,
    padding: 11,
    fontSize: 14,
    color: "#0f172a",
    marginBottom: 10,
  },
  chip: {
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 8,
    borderWidth: 1,
    borderColor: "#cbd5e1",
    marginRight: 6,
  },
  chipActive: { backgroundColor: "#4f46e5", borderColor: "#4f46e5" },
  modalActions: { flexDirection: "row", justifyContent: "flex-end", gap: 10, marginTop: 8 },
  cancelBtn: { paddingHorizontal: 16, paddingVertical: 10, borderRadius: 9, backgroundColor: "#e2e8f0" },
  saveBtn: { paddingHorizontal: 16, paddingVertical: 10, borderRadius: 9, backgroundColor: "#4f46e5" },
});
