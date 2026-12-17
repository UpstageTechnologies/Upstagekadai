import React, { useEffect, useMemo, useState } from "react";
import {
  ActivityIndicator,
  SectionList,
  StatusBar,
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
} from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import Icon from "react-native-vector-icons/MaterialCommunityIcons";
import { collection, onSnapshot } from "firebase/firestore";
import { db } from "../utils/firebaseConfig";
import { getSession } from "../utils/session";
import { useTheme } from "../theme/ThemeContext";
import { useResponsiveLayout } from "../utils/responsive";
import { isValidPhone10, normalizePhone10 } from "../services/customerCrmService";

const toMillis = (val) => {
  if (!val) return 0;
  if (typeof val === "number") return val;
  if (typeof val?.toDate === "function") return val.toDate().getTime();
  if (typeof val?.seconds === "number") return val.seconds * 1000;
  const parsed = new Date(val).getTime();
  return Number.isNaN(parsed) ? 0 : parsed;
};

const formatDateShort = (val) => {
  const ms = toMillis(val);
  if (!ms) return "—";
  return new Date(ms).toLocaleDateString("en-IN", {
    day: "2-digit",
    month: "short",
    year: "numeric",
  });
};

const getCustomerContactPhone = (c) => {
  const rawPhone = String(c?.phone || c?.phoneNumber || "").trim();
  if (rawPhone && isValidPhone10(rawPhone)) return normalizePhone10(rawPhone);
  const rawId = String(c?.id || "").trim();
  if (/^\+?\d{10,13}$/.test(rawId) && isValidPhone10(rawId)) return normalizePhone10(rawId);
  return "";
};

const hasValidCustomerContact = (c) => Boolean(getCustomerContactPhone(c));

const extractSaleDateEntry = (record) => {
  const rawMs = toMillis(record?.createdAt || record?.orderDate || record?.date);
  if (rawMs > 0) {
    const d = new Date(rawMs);
    const dayMs = new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
    return { dayMs, label: formatDateShort(dayMs) };
  }
  const billDateStr = String(record?.billDate || "").trim();
  if (!billDateStr) return null;
  const ddmmyyyy = billDateStr.match(/^(\d{2})\/(\d{2})\/(\d{4})$/);
  if (ddmmyyyy) {
    const dayMs = new Date(Number(ddmmyyyy[3]), Number(ddmmyyyy[2]) - 1, Number(ddmmyyyy[1])).getTime();
    if (!Number.isNaN(dayMs)) {
      return { dayMs, label: formatDateShort(dayMs) };
    }
  }
  const parsed = new Date(billDateStr).getTime();
  if (!Number.isNaN(parsed)) {
    const d = new Date(parsed);
    const dayMs = new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
    return { dayMs, label: formatDateShort(dayMs) };
  }
  return { dayMs: 0, label: billDateStr };
};

export default function CustomersScreen({ navigation }) {
  const { theme = {}, darkMode = false } = useTheme() || {};
  const { contentMaxWidth } = useResponsiveLayout();

  const [loading, setLoading] = useState(true);
  const [customers, setCustomers] = useState([]);
  const [salesList, setSalesList] = useState([]);
  const [onlineOrdersList, setOnlineOrdersList] = useState([]);

  useEffect(() => {
    let unsubCustomers = null;
    let unsubSales = null;
    let unsubLocalOrders = null;
    let unsubGlobalOrders = null;

    const init = async () => {
      const session = await getSession();
      if (!session?.uid) {
        setLoading(false);
        return;
      }

      unsubCustomers = onSnapshot(
        collection(db, "users", session.uid, "customers"),
        (snap) => {
          const rows = snap.docs
            .map((d) => {
              const row = { id: d.id, ...(d.data() || {}) };
              const contactPhone = getCustomerContactPhone(row);
              return contactPhone ? { ...row, phone: contactPhone } : null;
            })
            .filter(Boolean)
            .filter(hasValidCustomerContact);
          setCustomers(rows);
          setLoading(false);
        },
        (err) => {
          console.log("Customers snapshot error:", err);
          setLoading(false);
        }
      );

      unsubSales = onSnapshot(collection(db, "users", session.uid, "sales"), (snap) => {
        const rows = snap.docs
          .map((d) => ({ id: d.id, ...d.data() }))
          .filter((s) => Boolean(s.customerPhone || s.customerId));
        setSalesList(rows);
      });

      const mergeOrders = (sourceTag, docs) => {
        setOnlineOrdersList((prev) => {
          const withoutSource = prev.filter((o) => o.__source !== sourceTag);
          const next = docs.map((d) => ({ id: d.id, ...d.data(), __source: sourceTag }));
          return [...withoutSource, ...next];
        });
      };

      unsubLocalOrders = onSnapshot(collection(db, "users", session.uid, "local_orders"), (snap) =>
        mergeOrders("local", snap.docs)
      );
      unsubGlobalOrders = onSnapshot(collection(db, "users", session.uid, "global_orders"), (snap) =>
        mergeOrders("global", snap.docs)
      );
    };

    init();

    return () => {
      unsubCustomers?.();
      unsubSales?.();
      unsubLocalOrders?.();
      unsubGlobalOrders?.();
    };
  }, []);

  const dateSections = useMemo(() => {
    const customersByPhone = new Map();
    const customersByUid = new Map();

    customers.forEach((c) => {
      const phone10 = getCustomerContactPhone(c);
      if (phone10) {
        customersByPhone.set(phone10, c);
        if (c.customerUid) {
          customersByUid.set(String(c.customerUid), c);
        }
      }
    });

    const sectionMap = new Map();

    const addEntryToDate = (dateEntry, phone10, fallbackName) => {
      if (!dateEntry || !dateEntry.label || dateEntry.label === "—" || !isValidPhone10(phone10)) {
        return;
      }

      const knownCustomer = customersByPhone.get(phone10);
      const rawName = String(fallbackName || "").trim();
      const displayName =
        String(knownCustomer?.name || "").trim() ||
        (rawName && rawName.toLowerCase() !== "walk-in customer" ? rawName : "") ||
        "Customer";

      if (!sectionMap.has(dateEntry.label)) {
        sectionMap.set(dateEntry.label, {
          title: dateEntry.label,
          dayMs: dateEntry.dayMs,
          contactsMap: new Map(),
        });
      }

      const section = sectionMap.get(dateEntry.label);
      if (dateEntry.dayMs > section.dayMs) {
        section.dayMs = dateEntry.dayMs;
      }

      if (!section.contactsMap.has(phone10)) {
        section.contactsMap.set(phone10, {
          id: `${dateEntry.label}_${phone10}`,
          name: displayName,
          phone: phone10,
        });
      }
    };

    // 1. POS Sales with valid customer contacts
    salesList.forEach((s) => {
      const phone10 = normalizePhone10(s.customerPhone || s.customerId);
      if (!isValidPhone10(phone10)) return;
      const dateEntry = extractSaleDateEntry(s);
      addEntryToDate(dateEntry, phone10, s.customerName);
    });

    // 2. Online Orders with valid customer contacts
    onlineOrdersList.forEach((o) => {
      const rawOrderPhone = o.customerPhone || o.address?.phoneNumber || o.phone;
      let phone10 = normalizePhone10(rawOrderPhone);
      if (!isValidPhone10(phone10)) {
        const uidCustomer = customersByUid.get(String(o.customerUid || o.customerId || ""));
        phone10 = uidCustomer ? getCustomerContactPhone(uidCustomer) : "";
      }
      if (!isValidPhone10(phone10)) return;
      const dateEntry = extractSaleDateEntry(o);
      const orderName = o.customerName || o.address?.name || o.address?.fullName || "";
      addEntryToDate(dateEntry, phone10, orderName);
    });

    // 3. Fallback to customer's lastOrderAt if no individual sale/order matched that date
    customers.forEach((c) => {
      const phone10 = getCustomerContactPhone(c);
      if (!isValidPhone10(phone10) || !c.lastOrderAt) return;
      const rawMs = toMillis(c.lastOrderAt);
      if (rawMs <= 0) return;
      const d = new Date(rawMs);
      const dayMs = new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
      addEntryToDate({ dayMs, label: formatDateShort(dayMs) }, phone10, c.name);
    });

    return Array.from(sectionMap.values())
      .sort((a, b) => b.dayMs - a.dayMs)
      .map((sec) => ({
        title: sec.title,
        data: Array.from(sec.contactsMap.values()).sort((a, b) =>
          a.name.localeCompare(b.name)
        ),
      }));
  }, [customers, salesList, onlineOrdersList]);

  const bg = darkMode ? theme.background || "#0b1120" : "#f8fafc";
  const card = darkMode ? theme.card || "#1e293b" : "#ffffff";
  const text = darkMode ? theme.text || "#f8fafc" : "#0f172a";
  const subText = darkMode ? "#94a3b8" : "#64748b";
  const border = darkMode ? "#334155" : "#e2e8f0";

  return (
    <SafeAreaView style={[styles.container, { backgroundColor: bg }]}>
      <StatusBar
        barStyle={darkMode ? "light-content" : "dark-content"}
        backgroundColor={bg}
      />

      {/* CLEAN HEADER */}
      <View
        style={[
          styles.header,
          contentMaxWidth && { maxWidth: contentMaxWidth, width: "100%", alignSelf: "center" },
          { borderBottomColor: border },
        ]}
      >
        <TouchableOpacity
          onPress={() => navigation.goBack()}
          style={[styles.iconBtn, { backgroundColor: card, borderColor: border }]}
          activeOpacity={0.75}
        >
          <Icon name="arrow-left" size={22} color={text} />
        </TouchableOpacity>
        <View style={{ flex: 1, marginLeft: 12 }}>
          <Text style={[styles.headerTitle, { color: text }]}>Customer CRM</Text>
        </View>
      </View>

      {/* DATE-GROUPED CUSTOMER CONTACTS */}
      {loading ? (
        <View style={styles.centerBox}>
          <ActivityIndicator size="large" color="#4f46e5" />
        </View>
      ) : (
        <SectionList
          sections={dateSections}
          keyExtractor={(item) => item.id}
          stickySectionHeadersEnabled={false}
          contentContainerStyle={[
            styles.listContent,
            contentMaxWidth && { maxWidth: contentMaxWidth, width: "100%", alignSelf: "center" },
          ]}
          ListEmptyComponent={
            <View style={styles.centerBox}>
              <Icon name="account-group-outline" size={52} color="#cbd5e1" />
              <Text style={[styles.emptyTitle, { color: text }]}>No customer contacts found</Text>
              <Text style={[styles.emptySub, { color: subText }]}>
                Customers with saved contact numbers will appear here grouped by sales date.
              </Text>
            </View>
          }
          renderSectionHeader={({ section }) => (
            <View
              style={[
                styles.dateHeaderRow,
                {
                  backgroundColor: darkMode ? "#1e293b" : "#eef2ff",
                  borderColor: darkMode ? "#334155" : "#c7d2fe",
                },
              ]}
            >
              <View style={styles.dateHeaderLeft}>
                <Icon name="calendar-month-outline" size={18} color={darkMode ? "#a5b4fc" : "#4f46e5"} />
                <Text style={[styles.dateHeaderText, { color: darkMode ? "#e0e7ff" : "#312e81" }]}>
                  {section.title}
                </Text>
              </View>
              <View style={[styles.dateCountPill, { backgroundColor: darkMode ? "#312e81" : "#ffffff" }]}>
                <Text style={[styles.dateCountText, { color: darkMode ? "#c7d2fe" : "#4f46e5" }]}>
                  {section.data.length}
                </Text>
              </View>
            </View>
          )}
          renderItem={({ item }) => (
            <View style={[styles.customerCard, { backgroundColor: card, borderColor: border }]}>
              <View style={[styles.avatarCircle, { backgroundColor: darkMode ? "#312e81" : "#e0e7ff" }]}>
                <Text style={[styles.avatarLetter, { color: darkMode ? "#c7d2fe" : "#4338ca" }]}>
                  {(item.name || "C").charAt(0).toUpperCase()}
                </Text>
              </View>
              <View style={{ flex: 1 }}>
                <Text style={[styles.custName, { color: text }]} numberOfLines={1}>
                  {item.name}
                </Text>
                <View style={styles.phoneRow}>
                  <Icon name="phone-outline" size={14} color={subText} />
                  <Text style={[styles.custPhone, { color: subText }]}>{item.phone}</Text>
                </View>
              </View>
            </View>
          )}
        />
      )}
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1 },
  header: {
    flexDirection: "row",
    alignItems: "center",
    paddingHorizontal: 16,
    paddingVertical: 12,
    borderBottomWidth: 1,
  },
  iconBtn: {
    width: 40,
    height: 40,
    borderRadius: 12,
    borderWidth: 1,
    alignItems: "center",
    justifyContent: "center",
  },
  headerTitle: { fontSize: 19, fontWeight: "800" },
  listContent: {
    paddingHorizontal: 16,
    paddingTop: 12,
    paddingBottom: 36,
  },
  dateHeaderRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderRadius: 10,
    borderWidth: 1,
    marginTop: 10,
    marginBottom: 8,
  },
  dateHeaderLeft: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
  },
  dateHeaderText: {
    fontSize: 13,
    fontWeight: "800",
    letterSpacing: 0.2,
  },
  dateCountPill: {
    minWidth: 24,
    height: 22,
    borderRadius: 11,
    paddingHorizontal: 8,
    alignItems: "center",
    justifyContent: "center",
  },
  dateCountText: {
    fontSize: 11,
    fontWeight: "800",
  },
  customerCard: {
    flexDirection: "row",
    alignItems: "center",
    borderWidth: 1,
    borderRadius: 14,
    paddingHorizontal: 12,
    paddingVertical: 11,
    marginBottom: 8,
    gap: 12,
  },
  avatarCircle: {
    width: 42,
    height: 42,
    borderRadius: 21,
    alignItems: "center",
    justifyContent: "center",
  },
  avatarLetter: {
    fontSize: 16,
    fontWeight: "800",
  },
  custName: {
    fontSize: 15,
    fontWeight: "700",
  },
  phoneRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 5,
    marginTop: 3,
  },
  custPhone: {
    fontSize: 13,
    fontWeight: "600",
  },
  centerBox: {
    flex: 1,
    alignItems: "center",
    justifyContent: "center",
    padding: 32,
  },
  emptyTitle: {
    fontSize: 17,
    fontWeight: "700",
    marginTop: 12,
  },
  emptySub: {
    textAlign: "center",
    marginTop: 6,
    fontSize: 13,
    lineHeight: 19,
  },
});
