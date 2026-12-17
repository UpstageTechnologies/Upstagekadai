import React, { useState, useEffect, useMemo, useRef } from "react";
import {
  View,
  Text,
  StyleSheet,
  TouchableOpacity,
  ScrollView,
  FlatList,
  TextInput,
  Modal,
  Alert,
  ActivityIndicator,
  Image,
  Platform,
} from "react-native";
import { collection, onSnapshot, doc, getDoc } from "firebase/firestore";
import { db, auth } from "../utils/firebaseConfig";
import AsyncStorage from "@react-native-async-storage/async-storage";
import Icon from "react-native-vector-icons/MaterialCommunityIcons";
import { useTheme } from "../theme/ThemeContext";
import {
  WASTE_REASONS,
  calculateWasteStats,
  logWasteRecord,
  subscribeWasteRecords,
} from "../utils/wasteManagementService";
import { isRestaurantShop } from "../utils/restaurantMode";
import RNPrint from "react-native-print";
import { useResponsiveLayout } from "../utils/responsive";

export default function WasteManagementScreen({ navigation, route }) {
  const { isTablet, isLandscape, contentMaxWidth } = useResponsiveLayout();
  const { darkMode, theme } = useTheme();
  const currentUid = auth.currentUser?.uid;

  // Shop & Mode
  const [shopType, setShopType] = useState("");
  const isRestaurant = isRestaurantShop(shopType);
  const [currentMode, setCurrentMode] = useState("local");
  const isGlobalMode = currentMode === "global";
  const [shopName, setShopName] = useState("MY STORE");

  // Data States
  const [wasteRecords, setWasteRecords] = useState([]);
  const [loading, setLoading] = useState(true);
  const [products, setProducts] = useState([]);
  const [rawMaterials, setRawMaterials] = useState([]);

  // Filter States
  const [timeFilter, setTimeFilter] = useState("all"); // "today" | "week" | "month" | "all"
  const [selectedReasonFilter, setSelectedReasonFilter] = useState("all");
  const [searchQuery, setSearchQuery] = useState("");

  // Modal States
  const [showLogModal, setShowLogModal] = useState(false);
  const [savingWaste, setSavingWaste] = useState(false);
  const [selectedSource, setSelectedSource] = useState("products"); // "products" | "raw_materials"
  const [selectedItemId, setSelectedItemId] = useState("");
  const [wastedQty, setWastedQty] = useState("");
  const [selectedReason, setSelectedReason] = useState(WASTE_REASONS[0].label);
  const [wasteNotes, setWasteNotes] = useState("");
  const [reportedBy, setReportedBy] = useState("Store Owner");

  // Load shop profile & mode
  useEffect(() => {
    const loadProfile = async () => {
      try {
        const mode = (await AsyncStorage.getItem("app_mode")) || "local";
        setCurrentMode(mode);

        const st = (await AsyncStorage.getItem("shop_type")) || "";
        if (st) setShopType(st);

        const staffName = (await AsyncStorage.getItem("staff_name")) || "";
        if (staffName) setReportedBy(staffName);

        if (currentUid) {
          const userSnap = await getDoc(doc(db, "users", currentUid));
          if (userSnap.exists()) {
            const data = userSnap.data();
            const sType = data.shopType || data.shop_type || "";
            if (sType) {
              setShopType(sType);
              await AsyncStorage.setItem("shop_type", sType);
            }
            if (data.shopName) setShopName(data.shopName);
          }
        }
      } catch (e) {
        console.warn("Could not load waste screen preferences:", e);
      }
    };
    loadProfile();
  }, [currentUid]);

  // Subscribe to waste records
  useEffect(() => {
    if (!currentUid) return;

    setLoading(true);
    const unsub = subscribeWasteRecords(
      db,
      currentUid,
      (records) => {
        setWasteRecords(records);
        setLoading(false);
      },
      (err) => {
        console.warn("Waste subscription error:", err);
        setLoading(false);
      }
    );

    return () => unsub();
  }, [currentUid]);

  // Fetch products for picker
  useEffect(() => {
    if (!currentUid) return;

    const inventoryCol = isRestaurant
      ? "restaurant_menu"
      : isGlobalMode
      ? "global_inventory"
      : "inventory";

    const unsubProducts = onSnapshot(collection(db, "users", currentUid, inventoryCol), (snap) => {
      const items = snap.docs.map((d) => {
        const data = d.data();
        return {
          id: d.id,
          name: data.itemName || data.name || "Unnamed Item",
          category: data.category || (isRestaurant ? "Main Course" : "General"),
          quantity: Number(data.quantity || 0),
          purchasePrice: Number(data.purchasePrice ?? data.costPrice ?? data.price ?? 0),
          unitType: data.unitType || data.unit || "Qty",
          image: data.image || data.imageUrl || "",
          type: "product",
        };
      });
      setProducts(items);
    });

    let unsubRaw = () => {};
    if (isRestaurant) {
      unsubRaw = onSnapshot(collection(db, "users", currentUid, "raw_materials"), (snap) => {
        const rawItems = snap.docs.map((d) => {
          const data = d.data();
          return {
            id: d.id,
            name: data.name || "Unnamed Material",
            category: data.category || "Kitchen Ingredient",
            quantity: Number(data.stockQuantity || 0),
            purchasePrice: Number(data.costPerUnit || 0),
            unitType: data.unit || "kg",
            image: "",
            type: "raw_material",
          };
        });
        setRawMaterials(rawItems);
      });
    }

    return () => {
      unsubProducts();
      unsubRaw();
    };
  }, [currentUid, isRestaurant, isGlobalMode]);

  // Selected item object for live loss preview
  const currentItem = useMemo(() => {
    if (!selectedItemId) return null;
    const pool = selectedSource === "raw_materials" ? rawMaterials : products;
    return pool.find((i) => i.id === selectedItemId) || null;
  }, [selectedItemId, selectedSource, products, rawMaterials]);

  // Live loss preview
  const calculatedLoss = useMemo(() => {
    if (!currentItem || !wastedQty) return 0;
    const q = Number(wastedQty);
    if (isNaN(q) || q <= 0) return 0;
    const cost = Number(currentItem.purchasePrice) || 0;
    return Math.round(cost * q * 100) / 100;
  }, [currentItem, wastedQty]);

  // Statistics
  const stats = useMemo(() => {
    return calculateWasteStats(wasteRecords);
  }, [wasteRecords]);

  // Filtered records
  const filteredRecords = useMemo(() => {
    const now = new Date();
    const todayStr = now.toDateString();

    const oneWeekAgo = new Date();
    oneWeekAgo.setDate(now.getDate() - 7);

    return wasteRecords.filter((rec) => {
      const d = rec.parsedDate || new Date();

      if (timeFilter === "today" && d.toDateString() !== todayStr) return false;
      if (timeFilter === "week" && d < oneWeekAgo) return false;
      if (
        timeFilter === "month" &&
        (d.getMonth() !== now.getMonth() || d.getFullYear() !== now.getFullYear())
      ) {
        return false;
      }

      if (selectedReasonFilter !== "all" && rec.reason !== selectedReasonFilter) return false;

      if (searchQuery.trim()) {
        const q = searchQuery.toLowerCase();
        const name = (rec.productName || rec.itemName || "").toLowerCase();
        const cat = (rec.category || "").toLowerCase();
        const reason = (rec.reason || "").toLowerCase();
        if (!name.includes(q) && !cat.includes(q) && !reason.includes(q)) return false;
      }

      return true;
    });
  }, [wasteRecords, timeFilter, selectedReasonFilter, searchQuery]);

  // Handle Log Waste Submit
  const handleLogWasteSubmit = async () => {
    if (!selectedItemId) {
      Alert.alert("Selection Required", "Please select a product or ingredient.");
      return;
    }

    const qty = Number(wastedQty);
    if (isNaN(qty) || qty <= 0) {
      Alert.alert("Invalid Quantity", "Please enter a valid quantity greater than zero.");
      return;
    }

    if (currentItem && qty > (currentItem.quantity || 0)) {
      Alert.alert(
        "Quantity Exceeds Stock",
        `Wasted quantity (${qty}) exceeds available stock (${currentItem.quantity} ${currentItem.unitType}).`
      );
      return;
    }

    Alert.alert(
      "Confirm Waste Recording",
      `Are you sure you want to mark ${qty} ${currentItem?.unitType || "units"} of "${currentItem?.name}" as wasted?\n\n• Unit Cost: ₹${currentItem?.purchasePrice}\n• Total Loss: ₹${calculatedLoss.toFixed(2)}\n• Reason: ${selectedReason}\n\nInventory will be atomically reduced.`,
      [
        { text: "Cancel", style: "cancel" },
        {
          text: "Confirm & Record",
          style: "destructive",
          onPress: async () => {
            setSavingWaste(true);
            try {
              const itemType =
                selectedSource === "raw_materials"
                  ? "restaurant_raw_material"
                  : isRestaurant
                  ? "restaurant_food_item"
                  : "shop_product";

              await logWasteRecord({
                db,
                uid: currentUid,
                itemId: selectedItemId,
                itemType,
                wastedQty: qty,
                reason: selectedReason,
                notes: wasteNotes,
                reportedBy,
                shopMode: currentMode,
                unitCost: currentItem?.purchasePrice || 0,
                unitType: currentItem?.unitType || "Qty",
                productName: currentItem?.name || "Unnamed Item",
                category: currentItem?.category || "General",
                image: currentItem?.image || "",
              });

              setSavingWaste(false);
              setShowLogModal(false);
              setSelectedItemId("");
              setWastedQty("");
              setWasteNotes("");
              Alert.alert("Waste Recorded ✅", `Total financial loss of ₹${calculatedLoss.toFixed(2)} recorded successfully.`);
            } catch (err) {
              setSavingWaste(false);
              console.warn("Log waste error:", err);
              Alert.alert("Failed ❌", err.message || "Failed to record waste.");
            }
          },
        },
      ]
    );
  };

  // Print Waste Audit Slip
  const handlePrintSlip = async () => {
    if (filteredRecords.length === 0) {
      Alert.alert("No Records", "There are no waste records to print for this selection.");
      return;
    }

    const filteredTotal = filteredRecords.reduce((s, r) => s + (Number(r.totalLoss) || 0), 0);
    const dateRangeStr =
      timeFilter === "today"
        ? "Today"
        : timeFilter === "week"
        ? "This Week"
        : timeFilter === "month"
        ? "This Month"
        : "All Time";

    const rowsHtml = filteredRecords
      .map(
        (r, i) => `
        <tr>
          <td style="padding: 6px 4px; border-bottom: 1px solid #ddd; font-size: 11px;">${r.productName || r.itemName}</td>
          <td style="padding: 6px 4px; border-bottom: 1px solid #ddd; font-size: 11px; text-align: center;">${r.wastedQuantity || r.expiredQuantity} ${r.unitType || ""}</td>
          <td style="padding: 6px 4px; border-bottom: 1px solid #ddd; font-size: 11px; text-align: right;">₹${Number(r.unitCost || r.purchasePrice || 0).toFixed(2)}</td>
          <td style="padding: 6px 4px; border-bottom: 1px solid #ddd; font-size: 11px; text-align: right; font-weight: bold; color: #dc2626;">₹${Number(r.totalLoss || 0).toFixed(2)}</td>
        </tr>
      `
      )
      .join("");

    const html = `
      <html>
        <head>
          <style>
            body { font-family: monospace, sans-serif; padding: 16px; color: #111; }
            h2 { text-align: center; margin: 0; font-size: 18px; }
            .sub { text-align: center; font-size: 12px; color: #555; margin-bottom: 12px; }
            table { width: 100%; border-collapse: collapse; margin-top: 10px; }
            th { text-align: left; font-size: 11px; border-bottom: 2px solid #333; padding: 4px; }
            .total { font-size: 14px; font-weight: bold; text-align: right; margin-top: 16px; border-top: 2px dashed #333; padding-top: 8px; }
          </style>
        </head>
        <body>
          <h2>${shopName.toUpperCase()}</h2>
          <div class="sub">INVENTORY WASTE & LOSS AUDIT REPORT<br/>Period: ${dateRangeStr} • Printed on: ${new Date().toLocaleString()}</div>
          <table>
            <thead>
              <tr>
                <th>Item</th>
                <th style="text-align: center;">Qty</th>
                <th style="text-align: right;">Cost</th>
                <th style="text-align: right;">Loss</th>
              </tr>
            </thead>
            <tbody>
              ${rowsHtml}
            </tbody>
          </table>
          <div class="total">
            TOTAL FINANCIAL LOSS: ₹${filteredTotal.toFixed(2)}
          </div>
          <div style="font-size: 10px; text-align: center; margin-top: 24px; color: #888;">
            Kadai Pro Waste Management • Powered by Upstage POS
          </div>
        </body>
      </html>
    `;

    try {
      if (RNPrint && RNPrint.print) {
        await RNPrint.print({ html });
      } else {
        Alert.alert("Print Notice", "Print module available on mobile device.");
      }
    } catch (err) {
      console.warn("Print error:", err);
    }
  };

  return (
    <View style={[styles.container, { backgroundColor: theme.background }]}>
      {/* TOP HEADER BAR */}
      <View style={[styles.header, { backgroundColor: theme.card, borderBottomColor: theme.border }]}>
        <TouchableOpacity
          onPress={() => (navigation ? navigation.goBack() : null)}
          style={styles.backBtn}
          activeOpacity={0.7}
        >
          <Icon name="arrow-left" size={24} color={theme.text} />
        </TouchableOpacity>

        <View style={{ flex: 1, marginLeft: 8 }}>
          <View style={{ flexDirection: "row", alignItems: "center" }}>
            <Text style={[styles.headerTitle, { color: theme.text }]} numberOfLines={1}>
              {isRestaurant ? "Food Waste & Spoilage" : "Waste Management"}
            </Text>
            <View
              style={[
                styles.modeBadge,
                { backgroundColor: isRestaurant ? "#fef3c7" : "#eff6ff" },
              ]}
            >
              <Text
                style={{
                  color: isRestaurant ? "#b45309" : "#2563eb",
                  fontSize: 10,
                  fontWeight: "800",
                }}
              >
                {isRestaurant ? "RESTAURANT" : "RETAIL SHOP"}
              </Text>
            </View>
          </View>
          <Text style={[styles.headerSub, { color: theme.subText }]}>
            Loss calculation & inventory shrinkage tracking
          </Text>
        </View>

        <TouchableOpacity onPress={handlePrintSlip} style={styles.headerIconBtn} activeOpacity={0.7}>
          <Icon name="printer" size={22} color={theme.text} />
        </TouchableOpacity>

        <TouchableOpacity
          onPress={() => setShowLogModal(true)}
          style={styles.addBtn}
          activeOpacity={0.8}
        >
          <Icon name="plus" size={18} color="#fff" />
          <Text style={styles.addBtnText}>Log Waste</Text>
        </TouchableOpacity>
      </View>

      {/* 4 SUMMARY METRIC CARDS */}
      <View style={styles.kpiContainer}>
        <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.kpiScroll}>
          {/* Card 1: Total Loss */}
          <View style={[styles.kpiCard, { backgroundColor: theme.card, borderColor: "#fca5a5" }]}>
            <View style={styles.kpiTopRow}>
              <Text style={styles.kpiLabel}>Total Loss</Text>
              <Icon name="cash-remove" size={18} color="#ef4444" />
            </View>
            <Text style={[styles.kpiValue, { color: "#ef4444" }]} numberOfLines={1}>
              ₹{stats.totalLoss.toFixed(2)}
            </Text>
            <Text style={styles.kpiFoot}>Lifetime expense</Text>
          </View>

          {/* Card 2: Today Loss */}
          <View style={[styles.kpiCard, { backgroundColor: theme.card, borderColor: "#fdba74" }]}>
            <View style={styles.kpiTopRow}>
              <Text style={styles.kpiLabel}>Today's Loss</Text>
              <Icon name="calendar-today" size={18} color="#ea580c" />
            </View>
            <Text style={[styles.kpiValue, { color: "#ea580c" }]} numberOfLines={1}>
              ₹{stats.todayLoss.toFixed(2)}
            </Text>
            <Text style={styles.kpiFoot}>{stats.todayQuantity} units today</Text>
          </View>

          {/* Card 3: Month Loss */}
          <View style={[styles.kpiCard, { backgroundColor: theme.card, borderColor: "#d8b4fe" }]}>
            <View style={styles.kpiTopRow}>
              <Text style={styles.kpiLabel}>This Month</Text>
              <Icon name="calendar-month" size={18} color="#7c3aed" />
            </View>
            <Text style={[styles.kpiValue, { color: "#7c3aed" }]} numberOfLines={1}>
              ₹{stats.monthLoss.toFixed(2)}
            </Text>
            <Text style={styles.kpiFoot}>{stats.monthQuantity} units this month</Text>
          </View>

          {/* Card 4: Total Units */}
          <View style={[styles.kpiCard, { backgroundColor: theme.card, borderColor: "#a5f3fc" }]}>
            <View style={styles.kpiTopRow}>
              <Text style={styles.kpiLabel}>Units Wasted</Text>
              <Icon name="package-variant-closed" size={18} color="#0891b2" />
            </View>
            <Text style={[styles.kpiValue, { color: "#0891b2" }]} numberOfLines={1}>
              {stats.totalQuantity}
            </Text>
            <Text style={styles.kpiFoot}>Total units</Text>
          </View>
        </ScrollView>
      </View>

      {/* FILTER TABS & SEARCH BAR */}
      <View style={[styles.filterBar, { backgroundColor: theme.card, borderBottomColor: theme.border }]}>
        <View style={styles.timeTabs}>
          {[
            { id: "all", label: "All" },
            { id: "today", label: "Today" },
            { id: "week", label: "Week" },
            { id: "month", label: "Month" },
          ].map((t) => (
            <TouchableOpacity
              key={t.id}
              onPress={() => setTimeFilter(t.id)}
              style={[
                styles.timeTabBtn,
                timeFilter === t.id && { backgroundColor: "#ef4444" },
              ]}
            >
              <Text
                style={[
                  styles.timeTabBtnText,
                  { color: timeFilter === t.id ? "#fff" : theme.subText },
                ]}
              >
                {t.label}
              </Text>
            </TouchableOpacity>
          ))}
        </View>

        <View style={[styles.searchBox, { backgroundColor: darkMode ? "#1e293b" : "#f1f5f9" }]}>
          <Icon name="magnify" size={18} color="#94a3b8" />
          <TextInput
            placeholder="Search waste records..."
            placeholderTextColor="#94a3b8"
            value={searchQuery}
            onChangeText={setSearchQuery}
            style={[styles.searchInput, { color: theme.text }]}
          />
          {searchQuery ? (
            <TouchableOpacity onPress={() => setSearchQuery("")}>
              <Icon name="close-circle" size={16} color="#94a3b8" />
            </TouchableOpacity>
          ) : null}
        </View>
      </View>

      {/* RECORDS FLATLIST */}
      {loading ? (
        <View style={styles.centerBox}>
          <ActivityIndicator size="large" color="#ef4444" />
          <Text style={{ color: theme.subText, marginTop: 10 }}>Loading waste records...</Text>
        </View>
      ) : filteredRecords.length === 0 ? (
        <View style={styles.emptyBox}>
          <Icon name="delete-empty-outline" size={56} color="#cbd5e1" />
          <Text style={[styles.emptyTitle, { color: theme.text }]}>No Waste Records Found</Text>
          <Text style={[styles.emptySub, { color: theme.subText }]}>
            {searchQuery || timeFilter !== "all"
              ? "Try changing your filter or search terms."
              : "No product spoilage or food waste recorded yet."}
          </Text>
          <TouchableOpacity
            style={styles.emptyAddBtn}
            onPress={() => setShowLogModal(true)}
            activeOpacity={0.8}
          >
            <Icon name="plus" size={18} color="#fff" />
            <Text style={styles.emptyAddBtnText}>Log Wastage Now</Text>
          </TouchableOpacity>
        </View>
      ) : (
        <FlatList
          data={filteredRecords}
          keyExtractor={(item) => item.id}
          contentContainerStyle={{ padding: 12, paddingBottom: 100 }}
          renderItem={({ item }) => {
            const dateStr = item.parsedDate
              ? item.parsedDate.toLocaleDateString("en-IN", {
                  day: "2-digit",
                  month: "short",
                  year: "numeric",
                  hour: "2-digit",
                  minute: "2-digit",
                })
              : "Recent";

            const isExpiredReason = (item.reason || "").toLowerCase().includes("expired");

            return (
              <View style={[styles.recordCard, { backgroundColor: theme.card, borderColor: theme.border }]}>
                <View style={styles.recordRow}>
                  {/* Thumbnail */}
                  {item.productImage ? (
                    <Image source={{ uri: item.productImage }} style={styles.recordThumb} />
                  ) : (
                    <View style={[styles.recordIconThumb, { backgroundColor: darkMode ? "#334155" : "#fee2e2" }]}>
                      <Icon
                        name={item.itemType === "restaurant_raw_material" ? "food-apple" : "package-variant"}
                        size={22}
                        color="#ef4444"
                      />
                    </View>
                  )}

                  {/* Title & Category */}
                  <View style={{ flex: 1, marginLeft: 12 }}>
                    <Text style={[styles.recordTitle, { color: theme.text }]} numberOfLines={1}>
                      {item.productName || item.itemName}
                    </Text>
                    <Text style={[styles.recordCategory, { color: theme.subText }]}>
                      {item.category || "General"} • {dateStr}
                    </Text>
                    <View style={{ flexDirection: "row", alignItems: "center", marginTop: 4, flexWrap: "wrap", gap: 4 }}>
                      <View
                        style={[
                          styles.reasonChip,
                          {
                            backgroundColor: isExpiredReason ? "#fee2e2" : "#fef3c7",
                          },
                        ]}
                      >
                        <Text
                          style={{
                            color: isExpiredReason ? "#b91c1c" : "#b45309",
                            fontSize: 10,
                            fontWeight: "700",
                          }}
                        >
                          {item.reason || "Expired"}
                        </Text>
                      </View>
                      {item.reportedBy ? (
                        <Text style={{ fontSize: 10, color: theme.subText }}>
                          by {item.reportedBy}
                        </Text>
                      ) : null}
                    </View>
                  </View>

                  {/* Qty & Loss */}
                  <View style={{ alignItems: "flex-end" }}>
                    <Text style={[styles.recordLossText, { color: "#ef4444" }]}>
                      - ₹{Number(item.totalLoss || 0).toFixed(2)}
                    </Text>
                    <Text style={[styles.recordQtyText, { color: theme.subText }]}>
                      {item.wastedQuantity || item.expiredQuantity} {item.unitType || "Qty"}
                    </Text>
                    <Text style={{ fontSize: 10, color: theme.subText }}>
                      @ ₹{Number(item.unitCost || item.purchasePrice || 0).toFixed(2)}
                    </Text>
                  </View>
                </View>

                {item.notes ? (
                  <View style={styles.notesBox}>
                    <Text style={[styles.notesText, { color: theme.subText }]}>
                      "{item.notes}"
                    </Text>
                  </View>
                ) : null}
              </View>
            );
          }}
        />
      )}

      {/* MODAL: LOG NEW WASTE */}
      <Modal visible={showLogModal} transparent animationType="slide">
        <View style={styles.modalOverlay}>
          <View style={[styles.modalBox, { backgroundColor: theme.card }]}>
            <View style={styles.modalHeader}>
              <View style={{ flexDirection: "row", alignItems: "center" }}>
                <Icon name="delete-alert" size={24} color="#ef4444" />
                <Text style={[styles.modalTitle, { color: theme.text, marginLeft: 8 }]}>
                  {isRestaurant ? "Log Kitchen & Food Waste" : "Log Product Spoilage / Waste"}
                </Text>
              </View>
              <TouchableOpacity onPress={() => setShowLogModal(false)}>
                <Icon name="close" size={22} color={theme.subText} />
              </TouchableOpacity>
            </View>

            <ScrollView style={{ maxHeight: 420 }} showsVerticalScrollIndicator={false}>
              {/* Restaurant toggle source */}
              {isRestaurant && (
                <View style={styles.toggleRow}>
                  <TouchableOpacity
                    onPress={() => {
                      setSelectedSource("raw_materials");
                      setSelectedItemId("");
                    }}
                    style={[
                      styles.toggleBtn,
                      selectedSource === "raw_materials" && { backgroundColor: "#ef4444" },
                    ]}
                  >
                    <Text
                      style={[
                        styles.toggleBtnText,
                        { color: selectedSource === "raw_materials" ? "#fff" : theme.subText },
                      ]}
                    >
                      🥬 Raw Materials ({rawMaterials.length})
                    </Text>
                  </TouchableOpacity>
                  <TouchableOpacity
                    onPress={() => {
                      setSelectedSource("products");
                      setSelectedItemId("");
                    }}
                    style={[
                      styles.toggleBtn,
                      selectedSource === "products" && { backgroundColor: "#ef4444" },
                    ]}
                  >
                    <Text
                      style={[
                        styles.toggleBtnText,
                        { color: selectedSource === "products" ? "#fff" : theme.subText },
                      ]}
                    >
                      🍽️ Cooked Dishes ({products.length})
                    </Text>
                  </TouchableOpacity>
                </View>
              )}

              {/* Item selection list */}
              <Text style={[styles.inputLabel, { color: theme.text }]}>
                Select {selectedSource === "raw_materials" ? "Ingredient" : "Product"} *
              </Text>
              <ScrollView horizontal showsHorizontalScrollIndicator={false} style={{ marginBottom: 12 }}>
                <View style={{ flexDirection: "row", gap: 8 }}>
                  {(selectedSource === "raw_materials" ? rawMaterials : products).slice(0, 30).map((prod) => {
                    const isSelected = selectedItemId === prod.id;
                    return (
                      <TouchableOpacity
                        key={prod.id}
                        onPress={() => setSelectedItemId(prod.id)}
                        style={[
                          styles.prodChip,
                          {
                            backgroundColor: isSelected ? "#ef4444" : darkMode ? "#1e293b" : "#f1f5f9",
                            borderColor: isSelected ? "#ef4444" : theme.border,
                          },
                        ]}
                      >
                        <Text
                          style={{
                            color: isSelected ? "#fff" : theme.text,
                            fontWeight: "700",
                            fontSize: 12,
                          }}
                        >
                          {prod.name}
                        </Text>
                        <Text
                          style={{
                            color: isSelected ? "#fee2e2" : theme.subText,
                            fontSize: 10,
                          }}
                        >
                          Stock: {prod.quantity} {prod.unitType} | ₹{prod.purchasePrice}
                        </Text>
                      </TouchableOpacity>
                    );
                  })}
                </View>
              </ScrollView>

              {/* Selected item stock and cost info */}
              {currentItem && (
                <View style={[styles.itemPreview, { backgroundColor: darkMode ? "#1e293b" : "#f8fafc", borderColor: theme.border }]}>
                  <Text style={[styles.previewName, { color: theme.text }]}>{currentItem.name}</Text>
                  <View style={{ flexDirection: "row", justifyContent: "space-between", marginTop: 4 }}>
                    <Text style={{ fontSize: 12, color: "#16a34a", fontWeight: "700" }}>
                      In Stock: {currentItem.quantity} {currentItem.unitType}
                    </Text>
                    <Text style={{ fontSize: 12, color: theme.subText, fontWeight: "600" }}>
                      Unit Cost: ₹{currentItem.purchasePrice} / {currentItem.unitType}
                    </Text>
                  </View>
                </View>
              )}

              {/* Quantity Input */}
              <Text style={[styles.inputLabel, { color: theme.text }]}>
                Quantity Wasted ({currentItem?.unitType || "Units"}) *
              </Text>
              <TextInput
                placeholder={`e.g. 2 ${currentItem?.unitType || "units"}`}
                placeholderTextColor="#94a3b8"
                keyboardType="numeric"
                value={wastedQty}
                onChangeText={setWastedQty}
                style={[styles.input, { color: theme.text, borderColor: theme.border, backgroundColor: darkMode ? "#1e293b" : "#fff" }]}
              />

              {/* Reason Selector */}
              <Text style={[styles.inputLabel, { color: theme.text }]}>Reason for Loss *</Text>
              <View style={styles.reasonWrap}>
                {WASTE_REASONS.map((r) => {
                  const isSel = selectedReason === r.label;
                  return (
                    <TouchableOpacity
                      key={r.id}
                      onPress={() => setSelectedReason(r.label)}
                      style={[
                        styles.reasonSelectBtn,
                        {
                          backgroundColor: isSel ? "#ef4444" : darkMode ? "#1e293b" : "#f1f5f9",
                          borderColor: isSel ? "#ef4444" : theme.border,
                        },
                      ]}
                    >
                      <Text
                        style={{
                          fontSize: 11,
                          fontWeight: "700",
                          color: isSel ? "#fff" : theme.text,
                        }}
                      >
                        {r.label}
                      </Text>
                    </TouchableOpacity>
                  );
                })}
              </View>

              {/* Live Loss Preview Box */}
              {calculatedLoss > 0 && (
                <View style={styles.lossBox}>
                  <View style={{ flexDirection: "row", justifyContent: "space-between" }}>
                    <Text style={{ fontSize: 13, color: "#991b1b" }}>Calculated Financial Loss:</Text>
                    <Text style={{ fontSize: 16, fontWeight: "800", color: "#b91c1c" }}>
                      - ₹{calculatedLoss.toFixed(2)}
                    </Text>
                  </View>
                  <Text style={{ fontSize: 11, color: "#b91c1c", marginTop: 4 }}>
                    Remaining stock will become: {Math.max(0, (currentItem?.quantity || 0) - Number(wastedQty))} {currentItem?.unitType}
                  </Text>
                </View>
              )}

              {/* Notes */}
              <Text style={[styles.inputLabel, { color: theme.text }]}>Incident Notes (Optional)</Text>
              <TextInput
                placeholder="e.g. Fridge temperature tripped, packaging damaged"
                placeholderTextColor="#94a3b8"
                value={wasteNotes}
                onChangeText={setWasteNotes}
                style={[styles.input, { color: theme.text, borderColor: theme.border, backgroundColor: darkMode ? "#1e293b" : "#fff" }]}
              />
            </ScrollView>

            {/* Modal actions */}
            <View style={styles.modalActions}>
              <TouchableOpacity
                onPress={() => setShowLogModal(false)}
                style={[styles.cancelModalBtn, { borderColor: theme.border }]}
                disabled={savingWaste}
              >
                <Text style={{ color: theme.subText, fontWeight: "700" }}>Cancel</Text>
              </TouchableOpacity>
              <TouchableOpacity
                onPress={handleLogWasteSubmit}
                style={styles.confirmModalBtn}
                disabled={savingWaste || !currentItem || !wastedQty}
              >
                {savingWaste ? (
                  <ActivityIndicator size="small" color="#fff" />
                ) : (
                  <Text style={{ color: "#fff", fontWeight: "700" }}>Confirm & Deduct Stock</Text>
                )}
              </TouchableOpacity>
            </View>
          </View>
        </View>
      </Modal>
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
  },
  header: {
    flexDirection: "row",
    alignItems: "center",
    paddingHorizontal: 16,
    paddingVertical: 12,
    borderBottomWidth: 1,
  },
  backBtn: {
    padding: 6,
  },
  headerTitle: {
    fontSize: 17,
    fontWeight: "800",
  },
  headerSub: {
    fontSize: 11,
    marginTop: 2,
  },
  modeBadge: {
    paddingHorizontal: 6,
    paddingVertical: 2,
    borderRadius: 4,
    marginLeft: 6,
  },
  headerIconBtn: {
    padding: 8,
    marginRight: 6,
  },
  addBtn: {
    backgroundColor: "#ef4444",
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderRadius: 8,
    flexDirection: "row",
    alignItems: "center",
    gap: 4,
  },
  addBtnText: {
    color: "#fff",
    fontSize: 12,
    fontWeight: "700",
  },
  kpiContainer: {
    paddingVertical: 10,
  },
  kpiScroll: {
    paddingHorizontal: 12,
    gap: 10,
  },
  kpiCard: {
    width: 140,
    padding: 12,
    borderRadius: 12,
    borderWidth: 1,
  },
  kpiTopRow: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
  },
  kpiLabel: {
    fontSize: 11,
    color: "#64748b",
    fontWeight: "600",
  },
  kpiValue: {
    fontSize: 18,
    fontWeight: "800",
    marginVertical: 4,
  },
  kpiFoot: {
    fontSize: 10,
    color: "#94a3b8",
  },
  filterBar: {
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderBottomWidth: 1,
  },
  timeTabs: {
    flexDirection: "row",
    gap: 6,
    marginBottom: 8,
  },
  timeTabBtn: {
    paddingHorizontal: 12,
    paddingVertical: 5,
    borderRadius: 16,
    backgroundColor: "transparent",
  },
  timeTabBtnText: {
    fontSize: 12,
    fontWeight: "700",
  },
  searchBox: {
    flexDirection: "row",
    alignItems: "center",
    paddingHorizontal: 10,
    borderRadius: 8,
    height: 36,
  },
  searchInput: {
    flex: 1,
    fontSize: 13,
    paddingVertical: 0,
    marginLeft: 6,
  },
  centerBox: {
    flex: 1,
    justifyContent: "center",
    alignItems: "center",
  },
  emptyBox: {
    flex: 1,
    justifyContent: "center",
    alignItems: "center",
    padding: 24,
  },
  emptyTitle: {
    fontSize: 16,
    fontWeight: "800",
    marginTop: 12,
  },
  emptySub: {
    fontSize: 12,
    textAlign: "center",
    marginTop: 4,
  },
  emptyAddBtn: {
    backgroundColor: "#ef4444",
    flexDirection: "row",
    alignItems: "center",
    paddingHorizontal: 16,
    paddingVertical: 10,
    borderRadius: 10,
    marginTop: 16,
    gap: 6,
  },
  emptyAddBtnText: {
    color: "#fff",
    fontSize: 13,
    fontWeight: "700",
  },
  recordCard: {
    borderRadius: 12,
    padding: 12,
    borderWidth: 1,
    marginBottom: 8,
  },
  recordRow: {
    flexDirection: "row",
    alignItems: "center",
  },
  recordThumb: {
    width: 44,
    height: 44,
    borderRadius: 8,
  },
  recordIconThumb: {
    width: 44,
    height: 44,
    borderRadius: 8,
    justifyContent: "center",
    alignItems: "center",
  },
  recordTitle: {
    fontSize: 13,
    fontWeight: "700",
  },
  recordCategory: {
    fontSize: 11,
    marginTop: 1,
  },
  reasonChip: {
    paddingHorizontal: 6,
    paddingVertical: 2,
    borderRadius: 4,
  },
  recordLossText: {
    fontSize: 14,
    fontWeight: "800",
  },
  recordQtyText: {
    fontSize: 12,
    fontWeight: "600",
  },
  notesBox: {
    marginTop: 6,
    paddingTop: 6,
    borderTopWidth: 1,
    borderTopColor: "#f1f5f9",
  },
  notesText: {
    fontSize: 11,
    fontStyle: "italic",
  },
  modalOverlay: {
    flex: 1,
    backgroundColor: "rgba(0,0,0,0.5)",
    justifyContent: "flex-end",
  },
  modalBox: {
    borderTopLeftRadius: 20,
    borderTopRightRadius: 20,
    padding: 18,
    maxHeight: "85%",
  },
  modalHeader: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
    marginBottom: 12,
  },
  modalTitle: {
    fontSize: 16,
    fontWeight: "800",
  },
  toggleRow: {
    flexDirection: "row",
    gap: 8,
    marginBottom: 12,
  },
  toggleBtn: {
    flex: 1,
    paddingVertical: 8,
    borderRadius: 8,
    alignItems: "center",
    backgroundColor: "#f1f5f9",
  },
  toggleBtnText: {
    fontSize: 12,
    fontWeight: "700",
  },
  inputLabel: {
    fontSize: 12,
    fontWeight: "700",
    marginBottom: 6,
  },
  input: {
    borderWidth: 1,
    borderRadius: 8,
    paddingHorizontal: 12,
    paddingVertical: 8,
    fontSize: 13,
    marginBottom: 12,
  },
  prodChip: {
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 8,
    borderWidth: 1,
  },
  itemPreview: {
    padding: 10,
    borderRadius: 8,
    borderWidth: 1,
    marginBottom: 12,
  },
  previewName: {
    fontSize: 13,
    fontWeight: "700",
  },
  reasonWrap: {
    flexDirection: "row",
    flexWrap: "wrap",
    gap: 6,
    marginBottom: 12,
  },
  reasonSelectBtn: {
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 8,
    borderWidth: 1,
  },
  lossBox: {
    backgroundColor: "#fee2e2",
    padding: 10,
    borderRadius: 8,
    marginBottom: 12,
  },
  modalActions: {
    flexDirection: "row",
    gap: 10,
    marginTop: 12,
  },
  cancelModalBtn: {
    flex: 1,
    paddingVertical: 12,
    borderRadius: 8,
    borderWidth: 1,
    alignItems: "center",
  },
  confirmModalBtn: {
    flex: 2,
    paddingVertical: 12,
    borderRadius: 8,
    backgroundColor: "#ef4444",
    alignItems: "center",
  },
});
