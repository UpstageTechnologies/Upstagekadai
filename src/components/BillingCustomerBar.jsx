import React, { useEffect, useMemo, useState } from "react";
import {
  ActivityIndicator,
  Alert,
  FlatList,
  Modal,
  StyleSheet,
  Switch,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from "react-native";
import Icon from "react-native-vector-icons/MaterialCommunityIcons";
import { collection, onSnapshot } from "firebase/firestore";
import { db } from "../utils/firebaseConfig";
import {
  calculateMaxRedeemable,
  isValidPhone10,
  normalizePhone10,
  upsertShopCustomer,
} from "../services/customerCrmService";

export default function BillingCustomerBar({
  shopId,
  selectedCustomer,
  onSelectCustomer,
  billTotal = 0,
  crmConfig,
  redeemPoints = false,
  onToggleRedeemPoints,
  darkMode = false,
  theme = {},
}) {
  const [modalVisible, setModalVisible] = useState(false);
  const [customers, setCustomers] = useState([]);
  const [searchQuery, setSearchQuery] = useState("");
  const [newName, setNewName] = useState("");
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!shopId || !modalVisible) return undefined;
    const colRef = collection(db, "users", shopId, "customers");
    const unsub = onSnapshot(
      colRef,
      (snap) => {
        const list = snap.docs.map((d) => ({ id: d.id, ...d.data() }));
        list.sort((a, b) => (Number(b.totalOrders || 0) - Number(a.totalOrders || 0)));
        setCustomers(list);
      },
      (err) => console.log("BillingCustomerBar load error:", err)
    );
    return () => unsub();
  }, [shopId, modalVisible]);

  const normalizedQueryPhone = normalizePhone10(searchQuery);
  const exactPhoneMatch = useMemo(
    () =>
      normalizedQueryPhone.length === 10
        ? customers.find((c) => normalizePhone10(c.phone || c.id) === normalizedQueryPhone)
        : null,
    [customers, normalizedQueryPhone]
  );

  const filteredCustomers = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return customers.slice(0, 25);
    return customers
      .filter((c) => {
        const name = String(c.name || "").toLowerCase();
        const phone = String(c.phone || c.id || "").toLowerCase();
        return name.includes(q) || phone.includes(q);
      })
      .slice(0, 25);
  }, [customers, searchQuery]);

  const { maxPoints, maxDiscount } = useMemo(
    () =>
      selectedCustomer
        ? calculateMaxRedeemable(selectedCustomer.loyaltyPoints || 0, billTotal, crmConfig)
        : { maxPoints: 0, maxDiscount: 0 },
    [selectedCustomer, billTotal, crmConfig]
  );

  const handleQuickCreate = async () => {
    if (!isValidPhone10(searchQuery)) {
      Alert.alert("Invalid Phone", "Please enter a valid 10-digit mobile number.");
      return;
    }
    const cleanName = newName.trim() || "Customer";
    try {
      setSaving(true);
      const created = await upsertShopCustomer(shopId, {
        phone: normalizedQueryPhone,
        name: cleanName,
        source: "pos",
      });
      onSelectCustomer(created);
      setModalVisible(false);
      setSearchQuery("");
      setNewName("");
    } catch (err) {
      Alert.alert("Error", err?.message || "Could not add customer.");
    } finally {
      setSaving(false);
    }
  };

  const cardBg = darkMode ? theme.card || "#1e293b" : "#f8fafc";
  const textColor = darkMode ? theme.text || "#f8fafc" : "#0f172a";
  const subTextColor = darkMode ? "#94a3b8" : "#64748b";
  const borderColor = darkMode ? "#334155" : "#e2e8f0";

  return (
    <>
      <View style={[styles.barContainer, { backgroundColor: cardBg, borderColor }]}>
        {selectedCustomer ? (
          <View>
            <View style={styles.selectedTopRow}>
              <TouchableOpacity
                style={styles.selectedInfo}
                onPress={() => setModalVisible(true)}
                activeOpacity={0.8}
              >
                <View style={styles.avatar}>
                  <Text style={styles.avatarText}>
                    {(selectedCustomer.name || "C").charAt(0).toUpperCase()}
                  </Text>
                </View>
                <View style={{ flex: 1 }}>
                  <View style={styles.nameRow}>
                    <Text style={[styles.customerName, { color: textColor }]} numberOfLines={1}>
                      {selectedCustomer.name || "Customer"}
                    </Text>
                    {Array.isArray(selectedCustomer.tags) && selectedCustomer.tags.includes("VIP") && (
                      <View style={styles.vipBadge}>
                        <Text style={styles.vipBadgeText}>VIP</Text>
                      </View>
                    )}
                  </View>
                  <Text style={[styles.customerMeta, { color: subTextColor }]}>
                    📞 {selectedCustomer.phone}  •  🎁 {Number(selectedCustomer.loyaltyPoints || 0)} pts
                    {Number(selectedCustomer.creditBalance || 0) > 0
                      ? `  •  Due: ₹${Number(selectedCustomer.creditBalance).toFixed(0)}`
                      : ""}
                  </Text>
                </View>
              </TouchableOpacity>

              <TouchableOpacity
                onPress={() => {
                  onToggleRedeemPoints?.(false);
                  onSelectCustomer(null);
                }}
                style={styles.clearBtn}
                hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
              >
                <Icon name="close-circle" size={20} color="#94a3b8" />
              </TouchableOpacity>
            </View>

            {maxPoints > 0 && typeof onToggleRedeemPoints === "function" && (
              <View style={[styles.redeemRow, { borderTopColor: borderColor }]}>
                <View style={{ flex: 1 }}>
                  <Text style={[styles.redeemLabel, { color: textColor }]}>
                    Redeem {maxPoints} Loyalty Pts (-₹{maxDiscount.toFixed(2)})
                  </Text>
                  <Text style={{ fontSize: 11, color: subTextColor }}>
                    Available: {Number(selectedCustomer.loyaltyPoints || 0)} pts
                  </Text>
                </View>
                <Switch
                  value={Boolean(redeemPoints)}
                  onValueChange={onToggleRedeemPoints}
                  trackColor={{ false: "#cbd5e1", true: "#16a34a" }}
                  thumbColor="#ffffff"
                />
              </View>
            )}
          </View>
        ) : (
          <TouchableOpacity
            style={styles.attachPrompt}
            onPress={() => setModalVisible(true)}
            activeOpacity={0.8}
          >
            <View style={styles.attachIconBox}>
              <Icon name="account-plus-outline" size={18} color="#4f46e5" />
            </View>
            <View style={{ flex: 1 }}>
              <Text style={[styles.attachTitle, { color: textColor }]}>
                Attach Customer (Optional)
              </Text>
              <Text style={[styles.attachSub, { color: subTextColor }]}>
                Add phone for Loyalty Points, WhatsApp Bill & Khata Credit
              </Text>
            </View>
            <Icon name="chevron-right" size={20} color="#94a3b8" />
          </TouchableOpacity>
        )}
      </View>

      <Modal
        visible={modalVisible}
        transparent
        animationType="slide"
        onRequestClose={() => setModalVisible(false)}
      >
        <View style={styles.modalBackdrop}>
          <View style={[styles.modalCard, { backgroundColor: darkMode ? "#0f172a" : "#ffffff" }]}>
            <View style={styles.modalHeader}>
              <View>
                <Text style={[styles.modalTitle, { color: textColor }]}>Select or Add Customer</Text>
                <Text style={{ fontSize: 12, color: subTextColor }}>
                  Search by 10-digit mobile or customer name
                </Text>
              </View>
              <TouchableOpacity onPress={() => setModalVisible(false)} style={{ padding: 4 }}>
                <Icon name="close" size={22} color="#94a3b8" />
              </TouchableOpacity>
            </View>

            <View style={[styles.searchBox, { backgroundColor: cardBg, borderColor }]}>
              <Icon name="magnify" size={20} color="#64748b" />
              <TextInput
                value={searchQuery}
                onChangeText={setSearchQuery}
                placeholder="Enter 10-digit phone or name..."
                placeholderTextColor="#94a3b8"
                style={[styles.searchInput, { color: textColor }]}
                autoFocus
              />
              {searchQuery.length > 0 && (
                <TouchableOpacity onPress={() => setSearchQuery("")}>
                  <Icon name="close-circle" size={18} color="#94a3b8" />
                </TouchableOpacity>
              )}
            </View>

            {isValidPhone10(searchQuery) && !exactPhoneMatch && (
              <View style={[styles.quickCreateBox, { borderColor: "#6366f1", backgroundColor: darkMode ? "#1e1b4b" : "#eef2ff" }]}>
                <Text style={[styles.quickCreateTitle, { color: darkMode ? "#e0e7ff" : "#3730a3" }]}>
                  New Customer: +91 {normalizedQueryPhone}
                </Text>
                <View style={styles.quickCreateRow}>
                  <TextInput
                    value={newName}
                    onChangeText={setNewName}
                    placeholder="Customer Name (e.g. Karthik)"
                    placeholderTextColor="#94a3b8"
                    style={[
                      styles.quickNameInput,
                      { backgroundColor: darkMode ? "#0f172a" : "#ffffff", color: textColor, borderColor },
                    ]}
                  />
                  <TouchableOpacity
                    style={[styles.quickAddBtn, saving && { opacity: 0.7 }]}
                    onPress={handleQuickCreate}
                    disabled={saving}
                  >
                    {saving ? (
                      <ActivityIndicator size="small" color="#ffffff" />
                    ) : (
                      <Text style={styles.quickAddBtnText}>+ Add & Select</Text>
                    )}
                  </TouchableOpacity>
                </View>
              </View>
            )}

            <FlatList
              data={filteredCustomers}
              keyExtractor={(item) => item.id || item.phone}
              style={{ maxHeight: 340 }}
              keyboardShouldPersistTaps="handled"
              ListEmptyComponent={
                <View style={styles.emptyBox}>
                  <Icon name="account-search-outline" size={38} color="#cbd5e1" />
                  <Text style={{ color: subTextColor, marginTop: 8, textAlign: "center" }}>
                    {searchQuery.trim()
                      ? "No matching customer. Enter a 10-digit mobile number to quick-add."
                      : "No customers saved yet. Type a 10-digit phone number above."}
                  </Text>
                </View>
              }
              renderItem={({ item }) => {
                const isSelected = selectedCustomer?.phone === item.phone;
                return (
                  <TouchableOpacity
                    style={[
                      styles.listRow,
                      { borderBottomColor: borderColor },
                      isSelected && { backgroundColor: darkMode ? "#1e293b" : "#f0fdf4" },
                    ]}
                    onPress={() => {
                      onToggleRedeemPoints?.(false);
                      onSelectCustomer(item);
                      setModalVisible(false);
                    }}
                  >
                    <View style={styles.avatar}>
                      <Text style={styles.avatarText}>{(item.name || "C").charAt(0).toUpperCase()}</Text>
                    </View>
                    <View style={{ flex: 1 }}>
                      <View style={styles.nameRow}>
                        <Text style={[styles.listName, { color: textColor }]} numberOfLines={1}>
                          {item.name || "Customer"}
                        </Text>
                        {Array.isArray(item.tags) && item.tags.includes("VIP") && (
                          <View style={styles.vipBadge}>
                            <Text style={styles.vipBadgeText}>VIP</Text>
                          </View>
                        )}
                      </View>
                      <Text style={{ fontSize: 12, color: subTextColor }}>
                        {item.phone} • {Number(item.totalOrders || 0)} orders • ₹{Number(item.totalSpent || 0).toFixed(0)}
                      </Text>
                    </View>
                    <View style={{ alignItems: "flex-end" }}>
                      <Text style={styles.ptsBadge}>🎁 {Number(item.loyaltyPoints || 0)} pts</Text>
                      {Number(item.creditBalance || 0) > 0 && (
                        <Text style={styles.dueBadge}>Due ₹{Number(item.creditBalance).toFixed(0)}</Text>
                      )}
                    </View>
                  </TouchableOpacity>
                );
              }}
            />
          </View>
        </View>
      </Modal>
    </>
  );
}

const styles = StyleSheet.create({
  barContainer: {
    borderWidth: 1,
    borderRadius: 12,
    padding: 10,
    marginBottom: 12,
  },
  attachPrompt: {
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
  },
  attachIconBox: {
    width: 34,
    height: 34,
    borderRadius: 10,
    backgroundColor: "#e0e7ff",
    alignItems: "center",
    justifyContent: "center",
  },
  attachTitle: { fontSize: 13, fontWeight: "700" },
  attachSub: { fontSize: 11, marginTop: 1 },
  selectedTopRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
  },
  selectedInfo: {
    flex: 1,
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
  },
  avatar: {
    width: 34,
    height: 34,
    borderRadius: 17,
    backgroundColor: "#dcfce7",
    alignItems: "center",
    justifyContent: "center",
  },
  avatarText: { color: "#15803d", fontWeight: "800", fontSize: 14 },
  nameRow: { flexDirection: "row", alignItems: "center", gap: 6 },
  customerName: { fontSize: 14, fontWeight: "700", flexShrink: 1 },
  customerMeta: { fontSize: 11, marginTop: 2 },
  vipBadge: {
    backgroundColor: "#fef3c7",
    paddingHorizontal: 6,
    paddingVertical: 1,
    borderRadius: 6,
  },
  vipBadgeText: { fontSize: 10, fontWeight: "800", color: "#b45309" },
  clearBtn: { padding: 2 },
  redeemRow: {
    flexDirection: "row",
    alignItems: "center",
    marginTop: 8,
    paddingTop: 8,
    borderTopWidth: 1,
  },
  redeemLabel: { fontSize: 12, fontWeight: "700" },
  modalBackdrop: {
    flex: 1,
    backgroundColor: "rgba(15, 23, 42, 0.55)",
    justifyContent: "flex-end",
  },
  modalCard: {
    borderTopLeftRadius: 22,
    borderTopRightRadius: 22,
    padding: 18,
    maxHeight: "84%",
  },
  modalHeader: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
    marginBottom: 14,
  },
  modalTitle: { fontSize: 18, fontWeight: "800" },
  searchBox: {
    flexDirection: "row",
    alignItems: "center",
    borderWidth: 1,
    borderRadius: 12,
    paddingHorizontal: 12,
    height: 44,
    gap: 8,
    marginBottom: 12,
  },
  searchInput: { flex: 1, fontSize: 14 },
  quickCreateBox: {
    borderWidth: 1,
    borderRadius: 12,
    padding: 12,
    marginBottom: 12,
  },
  quickCreateTitle: { fontSize: 13, fontWeight: "700", marginBottom: 8 },
  quickCreateRow: { flexDirection: "row", gap: 8, alignItems: "center" },
  quickNameInput: {
    flex: 1,
    borderWidth: 1,
    borderRadius: 10,
    paddingHorizontal: 10,
    height: 40,
    fontSize: 13,
  },
  quickAddBtn: {
    backgroundColor: "#4f46e5",
    paddingHorizontal: 14,
    height: 40,
    borderRadius: 10,
    alignItems: "center",
    justifyContent: "center",
  },
  quickAddBtnText: { color: "#ffffff", fontWeight: "700", fontSize: 13 },
  listRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
    paddingVertical: 11,
    paddingHorizontal: 6,
    borderBottomWidth: 1,
  },
  listName: { fontSize: 14, fontWeight: "700", flexShrink: 1 },
  ptsBadge: { fontSize: 11, fontWeight: "700", color: "#15803d" },
  dueBadge: { fontSize: 11, fontWeight: "700", color: "#dc2626", marginTop: 2 },
  emptyBox: { alignItems: "center", paddingVertical: 32, paddingHorizontal: 16 },
});
