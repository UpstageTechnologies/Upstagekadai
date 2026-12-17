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
import { collection, onSnapshot } from "firebase/firestore";
import { auth, db } from "../utils/firebaseConfig";
import { useTheme } from "../theme/ThemeContext";
import { getSession } from "../utils/session";
import {
  closeTerminalSession,
  deleteTerminalSafe,
  ensurePrimaryTerminalSeeded,
  generateUniqueTerminalCode,
  getActiveTerminalId,
  openTerminalSession,
  saveFloor,
  saveTerminal,
  setActiveTerminalId,
  subscribeFloors,
  subscribeTerminals,
  toggleTerminalStatus,
} from "../utils/terminalMobileService";

export default function TerminalManagementScreen({ navigation }) {
  const { theme, darkMode } = useTheme();
  const insets = useSafeAreaInsets();
  const topInset =
    Platform.OS === "ios"
      ? insets.top > 0
        ? insets.top + 6
        : 46
      : Math.max(StatusBar.currentHeight || 0, insets.top || 0, 24) + 10;
  const [shopId, setShopId] = useState(auth?.currentUser?.uid || "");
  const [staffInfo, setStaffInfo] = useState({ id: "OWNER", name: "Owner", isStaff: false });
  const [loading, setLoading] = useState(true);
  const [floors, setFloors] = useState([]);
  const [terminals, setTerminals] = useState([]);
  const [staffList, setStaffList] = useState([]);
  const [salesList, setSalesList] = useState([]);
  const [activeTerminalId, setActiveTermIdState] = useState(null);
  const [subTab, setSubTab] = useState("terminals"); // "terminals" | "floors" | "reports"

  // Floor Modal
  const [floorModal, setFloorModal] = useState(false);
  const [editingFloorId, setEditingFloorId] = useState(null);
  const [floorName, setFloorName] = useState("");
  const [floorDesc, setFloorDesc] = useState("");
  const [floorOrder, setFloorOrder] = useState("1");

  // Terminal Modal
  const [termModal, setTermModal] = useState(false);
  const [editingTermId, setEditingTermId] = useState(null);
  const [termName, setTermName] = useState("");
  const [termCode, setTermCode] = useState("");
  const [termFloorId, setTermFloorId] = useState("");
  const [termStaffIds, setTermStaffIds] = useState([]);

  // Open / Close Session Modals
  const [openSessTerm, setOpenSessTerm] = useState(null);
  const [openingCash, setOpeningCash] = useState("0");
  const [closeSessTerm, setCloseSessTerm] = useState(null);
  const [actualCash, setActualCash] = useState("");
  const [closingNotes, setClosingNotes] = useState("");
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    const init = async () => {
      const session = await getSession();
      const uid = session?.uid || auth?.currentUser?.uid || "";
      setShopId(uid);
      if (session?.staffId) {
        setStaffInfo({ id: session.staffId, name: session.staffName || "Staff", isStaff: true });
      }
      if (uid) {
        const activeId = await getActiveTerminalId(uid);
        setActiveTermIdState(activeId);
        await ensurePrimaryTerminalSeeded(db, uid, "Store").catch(() => {});
      }
    };
    init();
  }, []);

  useEffect(() => {
    if (!shopId) {
      setLoading(false);
      return undefined;
    }
    const u1 = subscribeFloors(db, shopId, (list) => {
      setFloors(list);
      setLoading(false);
    });
    const u2 = subscribeTerminals(db, shopId, (list) => {
      setTerminals(list);
      setLoading(false);
    });
    const u3 = onSnapshot(collection(db, "users", shopId, "staffs"), (snap) => {
      setStaffList(snap.docs.map((d) => ({ id: d.id, ...d.data() })));
    });
    const u4 = onSnapshot(collection(db, "users", shopId, "sales"), (snap) => {
      setSalesList(snap.docs.map((d) => ({ id: d.id, ...d.data() })));
    });
    return () => {
      u1();
      u2();
      u3();
      u4();
    };
  }, [shopId]);

  const terminalSalesStats = useMemo(() => {
    const map = new Map();
    terminals.forEach((t) => {
      map.set(t.id, { terminalId: t.id, name: t.name, code: t.code, orders: 0, total: 0, cash: 0, upi: 0, card: 0 });
    });
    for (const s of salesList) {
      if (String(s.transactionStatus || s.status || "").toLowerCase() === "cancelled") continue;
      const tId = s.terminalId || "legacy_counter";
      if (!map.has(tId)) {
        map.set(tId, { terminalId: tId, name: s.terminalName || "Main Counter", code: s.terminalCode || "MAIN", orders: 0, total: 0, cash: 0, upi: 0, card: 0 });
      }
      const b = map.get(tId);
      const amt = Number(s.totalAmount ?? s.total ?? 0);
      const pm = String(s.paymentMethod || s.paymentMode || "Cash").toLowerCase();
      b.orders += 1;
      b.total += amt;
      if (pm.includes("upi")) b.upi += amt;
      else if (pm.includes("card")) b.card += amt;
      else b.cash += amt;
    }
    return Array.from(map.values()).sort((a, b) => b.total - a.total);
  }, [terminals, salesList]);

  const handleSelectActiveTerminal = async (term) => {
    await setActiveTerminalId(shopId, term.id);
    setActiveTermIdState(term.id);
    Alert.alert("Active POS Terminal", `POS Billing will now tag bills to "${term.name} (${term.code})".`);
  };

  const handleSaveFloor = async () => {
    try {
      setSaving(true);
      await saveFloor(db, shopId, { name: floorName, description: floorDesc, order: floorOrder }, editingFloorId);
      setFloorModal(false);
    } catch (err) {
      Alert.alert("Error", err.message);
    } finally {
      setSaving(false);
    }
  };

  const openAddTerminal = () => {
    const firstFloor = floors[0];
    setEditingTermId(null);
    setTermName("");
    setTermFloorId(firstFloor?.id || "");
    setTermCode(generateUniqueTerminalCode(terminals, firstFloor?.name || ""));
    setTermStaffIds([]);
    setTermModal(true);
  };

  const openEditTerminal = (t) => {
    setEditingTermId(t.id);
    setTermName(t.name || "");
    setTermCode(t.code || "");
    setTermFloorId(t.floorId || floors[0]?.id || "");
    setTermStaffIds(Array.isArray(t.assignedStaffIds) ? t.assignedStaffIds : []);
    setTermModal(true);
  };

  const handleSaveTerminal = async () => {
    try {
      setSaving(true);
      const fl = floors.find((f) => f.id === termFloorId);
      await saveTerminal(
        db,
        shopId,
        {
          name: termName,
          code: termCode,
          floorId: termFloorId,
          floorName: fl?.name || "Floor",
          assignedStaffIds: termStaffIds,
        },
        terminals,
        editingTermId
      );
      setTermModal(false);
    } catch (err) {
      Alert.alert("Error", err.message);
    } finally {
      setSaving(false);
    }
  };

  const handleOpenSession = async () => {
    if (!openSessTerm) return;
    try {
      setSaving(true);
      await openTerminalSession(db, {
        shopId,
        terminal: openSessTerm,
        staffId: staffInfo.id,
        staffName: staffInfo.name,
        openingCash: Number(openingCash || 0),
      });
      await setActiveTerminalId(shopId, openSessTerm.id);
      setActiveTermIdState(openSessTerm.id);
      setOpenSessTerm(null);
      Alert.alert("Session Opened", `${openSessTerm.name} billing session is now OPEN.`);
    } catch (err) {
      Alert.alert("Error", err.message);
    } finally {
      setSaving(false);
    }
  };

  const handleCloseSession = async () => {
    if (!closeSessTerm || !closeSessTerm.currentSessionId) return;
    try {
      setSaving(true);
      await closeTerminalSession(db, {
        shopId,
        terminal: closeSessTerm,
        sessionId: closeSessTerm.currentSessionId,
        actualClosingCash: actualCash,
        closingStaffId: staffInfo.id,
        closingStaffName: staffInfo.name,
        closingNotes,
      });
      setCloseSessTerm(null);
      setActualCash("");
      setClosingNotes("");
      Alert.alert("Session Closed", "Cash drawer reconciled & session closed.");
    } catch (err) {
      Alert.alert("Error", err.message);
    } finally {
      setSaving(false);
    }
  };

  return (
    <SafeAreaView edges={["bottom", "left", "right"]} style={[styles.safe, { backgroundColor: theme.background }]}>
      <StatusBar backgroundColor={theme.card} barStyle={darkMode ? "light-content" : "dark-content"} translucent={Platform.OS === "android"} />

      {/* Header */}
      <View style={[styles.header, { backgroundColor: theme.card, borderBottomColor: theme.border, paddingTop: topInset }]}>
        <TouchableOpacity onPress={() => navigation.goBack()} style={styles.backBtn}>
          <Icon name="arrow-left" size={22} color={theme.text} />
        </TouchableOpacity>
        <View style={{ flex: 1 }}>
          <Text style={[styles.title, { color: theme.text }]}>Terminal Management</Text>
          <Text style={{ fontSize: 11.5, color: theme.subText }}>Floors, POS Counters, Sessions &amp; Reports</Text>
        </View>
        {!staffInfo.isStaff && (
          <TouchableOpacity onPress={openAddTerminal} style={styles.addBtn}>
            <Icon name="plus" size={16} color="#fff" />
            <Text style={styles.addBtnText}>Terminal</Text>
          </TouchableOpacity>
        )}
      </View>

      {/* Tabs */}
      <View style={styles.tabRow}>
        {[
          { id: "terminals", label: `Terminals (${terminals.length})` },
          { id: "floors", label: `Floors (${floors.length})` },
          { id: "reports", label: "Terminal Reports" },
        ].map((t) => (
          <TouchableOpacity
            key={t.id}
            onPress={() => setSubTab(t.id)}
            style={[styles.tabBtn, subTab === t.id && styles.tabBtnActive]}
          >
            <Text style={[styles.tabText, subTab === t.id && styles.tabTextActive]}>{t.label}</Text>
          </TouchableOpacity>
        ))}
      </View>

      {loading ? (
        <ActivityIndicator size="large" color="#4f46e5" style={{ marginTop: 40 }} />
      ) : (
        <ScrollView contentContainerStyle={{ padding: 14, paddingBottom: 40 }}>
          {subTab === "terminals" &&
            terminals.map((term) => {
              const isSelected = activeTerminalId === term.id;
              const isOpen = term.sessionStatus === "open";
              const isActive = term.status !== "inactive";
              return (
                <View key={term.id} style={[styles.card, { backgroundColor: theme.card, borderColor: isSelected ? "#4f46e5" : theme.border }]}>
                  <View style={styles.cardTop}>
                    <View style={{ flex: 1 }}>
                      <Text style={[styles.cardTitle, { color: theme.text }]}>{term.name}</Text>
                      <Text style={{ fontSize: 12, color: theme.subText, marginTop: 2 }}>
                        Code: {term.code} • {term.floorName || "Main Floor"}
                      </Text>
                    </View>
                    <View style={{ alignItems: "flex-end", gap: 4 }}>
                      <View style={[styles.badge, { backgroundColor: isOpen ? "#dcfce7" : "#f1f5f9" }]}>
                        <Text style={{ fontSize: 10.5, fontWeight: "800", color: isOpen ? "#15803d" : "#475569" }}>
                          {isOpen ? "SESSION OPEN" : "CLOSED"}
                        </Text>
                      </View>
                      {!isActive && (
                        <Text style={{ fontSize: 10, color: "#dc2626", fontWeight: "800" }}>INACTIVE</Text>
                      )}
                    </View>
                  </View>

                  <View style={styles.btnRow}>
                    <TouchableOpacity
                      onPress={() => handleSelectActiveTerminal(term)}
                      style={[styles.actionBtn, { backgroundColor: isSelected ? "#4f46e5" : "#eef2ff" }]}
                    >
                      <Text style={{ fontSize: 12, fontWeight: "700", color: isSelected ? "#fff" : "#4338ca" }}>
                        {isSelected ? "✓ Active POS" : "Use for POS"}
                      </Text>
                    </TouchableOpacity>

                    {!isOpen ? (
                      <TouchableOpacity
                        onPress={() => {
                          setOpenSessTerm(term);
                          setOpeningCash("0");
                        }}
                        style={[styles.actionBtn, { backgroundColor: "#dcfce7" }]}
                      >
                        <Text style={{ fontSize: 12, fontWeight: "700", color: "#15803d" }}>Open Session</Text>
                      </TouchableOpacity>
                    ) : (
                      <TouchableOpacity
                        onPress={() => {
                          setCloseSessTerm(term);
                          setActualCash("");
                          setClosingNotes("");
                        }}
                        style={[styles.actionBtn, { backgroundColor: "#fef3c7" }]}
                      >
                        <Text style={{ fontSize: 12, fontWeight: "700", color: "#b45309" }}>Close &amp; Reconcile</Text>
                      </TouchableOpacity>
                    )}

                    {!staffInfo.isStaff && (
                      <>
                        <TouchableOpacity onPress={() => openEditTerminal(term)} style={[styles.actionBtn, { backgroundColor: "#f1f5f9" }]}>
                          <Text style={{ fontSize: 12, fontWeight: "700", color: "#334155" }}>Edit</Text>
                        </TouchableOpacity>
                        <TouchableOpacity
                          onPress={() => toggleTerminalStatus(db, shopId, term)}
                          style={[styles.actionBtn, { backgroundColor: "#f1f5f9" }]}
                        >
                          <Text style={{ fontSize: 12, fontWeight: "700", color: isActive ? "#dc2626" : "#16a34a" }}>
                            {isActive ? "Disable" : "Enable"}
                          </Text>
                        </TouchableOpacity>
                        <TouchableOpacity
                          onPress={() =>
                            Alert.alert("Delete Terminal", `Delete "${term.name}"?`, [
                              { text: "Cancel", style: "cancel" },
                              {
                                text: "Delete",
                                style: "destructive",
                                onPress: () => deleteTerminalSafe(db, shopId, term).catch((e) => Alert.alert("Error", e.message)),
                              },
                            ])
                          }
                          style={[styles.actionBtn, { backgroundColor: "#fee2e2" }]}
                        >
                          <Icon name="delete-outline" size={16} color="#dc2626" />
                        </TouchableOpacity>
                      </>
                    )}
                  </View>
                </View>
              );
            })}

          {subTab === "floors" && (
            <>
              {!staffInfo.isStaff && (
                <TouchableOpacity
                  onPress={() => {
                    setEditingFloorId(null);
                    setFloorName("");
                    setFloorDesc("");
                    setFloorOrder(String(floors.length + 1));
                    setFloorModal(true);
                  }}
                  style={[styles.primaryFullBtn, { marginBottom: 12 }]}
                >
                  <Text style={{ color: "#fff", fontWeight: "800" }}>+ Add Floor / Section</Text>
                </TouchableOpacity>
              )}
              {floors.map((f) => (
                <View key={f.id} style={[styles.card, { backgroundColor: theme.card, borderColor: theme.border }]}>
                  <View style={styles.cardTop}>
                    <View>
                      <Text style={[styles.cardTitle, { color: theme.text }]}>{f.name}</Text>
                      <Text style={{ fontSize: 12, color: theme.subText }}>{f.description || "Billing Floor"}</Text>
                    </View>
                    {!staffInfo.isStaff && (
                      <TouchableOpacity
                        onPress={() => {
                          setEditingFloorId(f.id);
                          setFloorName(f.name || "");
                          setFloorDesc(f.description || "");
                          setFloorOrder(String(f.order || 1));
                          setFloorModal(true);
                        }}
                      >
                        <Text style={{ color: "#4f46e5", fontWeight: "700" }}>Edit</Text>
                      </TouchableOpacity>
                    )}
                  </View>
                </View>
              ))}
            </>
          )}

          {subTab === "reports" &&
            terminalSalesStats.map((row) => (
              <View key={row.terminalId} style={[styles.card, { backgroundColor: theme.card, borderColor: theme.border }]}>
                <View style={styles.cardTop}>
                  <View>
                    <Text style={[styles.cardTitle, { color: theme.text }]}>{row.name}</Text>
                    <Text style={{ fontSize: 11.5, color: theme.subText }}>{row.code} • {row.orders} Bill(s)</Text>
                  </View>
                  <Text style={{ fontSize: 16, fontWeight: "900", color: "#15803d" }}>
                    ₹{row.total.toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                  </Text>
                </View>
                <View style={{ flexDirection: "row", justifyContent: "space-between", marginTop: 10 }}>
                  <Text style={{ fontSize: 12, color: theme.subText }}>💵 Cash: ₹{row.cash.toFixed(0)}</Text>
                  <Text style={{ fontSize: 12, color: theme.subText }}>📱 UPI: ₹{row.upi.toFixed(0)}</Text>
                  <Text style={{ fontSize: 12, color: theme.subText }}>💳 Card: ₹{row.card.toFixed(0)}</Text>
                </View>
              </View>
            ))}
        </ScrollView>
      )}

      {/* Floor Modal */}
      <Modal visible={floorModal} transparent animationType="slide">
        <View style={styles.modalBg}>
          <View style={[styles.modalCard, { backgroundColor: theme.card }]}>
            <Text style={[styles.modalTitle, { color: theme.text }]}>{editingFloorId ? "Edit Floor" : "Add Floor"}</Text>
            <TextInput placeholder="Floor Name (e.g. Ground Floor)" placeholderTextColor="#94a3b8" value={floorName} onChangeText={setFloorName} style={styles.input} />
            <TextInput placeholder="Description" placeholderTextColor="#94a3b8" value={floorDesc} onChangeText={setFloorDesc} style={styles.input} />
            <TextInput placeholder="Display Order" placeholderTextColor="#94a3b8" keyboardType="numeric" value={floorOrder} onChangeText={setFloorOrder} style={styles.input} />
            <View style={styles.modalActions}>
              <TouchableOpacity onPress={() => setFloorModal(false)} style={styles.cancelBtn}><Text style={{ fontWeight: "700" }}>Cancel</Text></TouchableOpacity>
              <TouchableOpacity onPress={handleSaveFloor} disabled={saving} style={styles.saveBtn}><Text style={{ color: "#fff", fontWeight: "700" }}>{saving ? "Saving..." : "Save"}</Text></TouchableOpacity>
            </View>
          </View>
        </View>
      </Modal>

      {/* Terminal Modal */}
      <Modal visible={termModal} transparent animationType="slide">
        <View style={styles.modalBg}>
          <ScrollView contentContainerStyle={{ flexGrow: 1, justifyContent: "center" }}>
            <View style={[styles.modalCard, { backgroundColor: theme.card }]}>
              <Text style={[styles.modalTitle, { color: theme.text }]}>{editingTermId ? "Edit Terminal" : "Add POS Terminal"}</Text>
              <TextInput placeholder="Terminal Name (e.g. Hotel Counter)" placeholderTextColor="#94a3b8" value={termName} onChangeText={setTermName} style={styles.input} />
              <TextInput placeholder="Unique Code (e.g. HTL-01)" placeholderTextColor="#94a3b8" autoCapitalize="characters" value={termCode} onChangeText={setTermCode} style={styles.input} />
              <Text style={{ fontSize: 12, fontWeight: "700", color: theme.subText, marginBottom: 6 }}>Select Floor:</Text>
              <ScrollView horizontal showsHorizontalScrollIndicator={false} style={{ marginBottom: 10 }}>
                {floors.map((f) => (
                  <TouchableOpacity
                    key={f.id}
                    onPress={() => setTermFloorId(f.id)}
                    style={[styles.chip, termFloorId === f.id && { backgroundColor: "#4f46e5", borderColor: "#4f46e5" }]}
                  >
                    <Text style={{ color: termFloorId === f.id ? "#fff" : "#334155", fontWeight: "700", fontSize: 12 }}>{f.name}</Text>
                  </TouchableOpacity>
                ))}
              </ScrollView>

              {staffList.length > 0 && (
                <>
                  <Text style={{ fontSize: 12, fontWeight: "700", color: theme.subText, marginBottom: 6 }}>Assigned Staff:</Text>
                  <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 6, marginBottom: 12 }}>
                    {staffList.map((st) => {
                      const sId = st.staffId || st.id;
                      const sel = termStaffIds.includes(sId);
                      return (
                        <TouchableOpacity
                          key={sId}
                          onPress={() =>
                            setTermStaffIds((prev) => (sel ? prev.filter((x) => x !== sId) : [...prev, sId]))
                          }
                          style={[styles.chip, sel && { backgroundColor: "#16a34a", borderColor: "#16a34a" }]}
                        >
                          <Text style={{ color: sel ? "#fff" : "#334155", fontSize: 11.5, fontWeight: "700" }}>{st.name} ({sId})</Text>
                        </TouchableOpacity>
                      );
                    })}
                  </View>
                </>
              )}

              <View style={styles.modalActions}>
                <TouchableOpacity onPress={() => setTermModal(false)} style={styles.cancelBtn}><Text style={{ fontWeight: "700" }}>Cancel</Text></TouchableOpacity>
                <TouchableOpacity onPress={handleSaveTerminal} disabled={saving} style={styles.saveBtn}><Text style={{ color: "#fff", fontWeight: "700" }}>{saving ? "Saving..." : "Save Terminal"}</Text></TouchableOpacity>
              </View>
            </View>
          </ScrollView>
        </View>
      </Modal>

      {/* Open Session Modal */}
      <Modal visible={Boolean(openSessTerm)} transparent animationType="fade">
        <View style={styles.modalBg}>
          <View style={[styles.modalCard, { backgroundColor: theme.card }]}>
            <Text style={[styles.modalTitle, { color: theme.text }]}>Open Session — {openSessTerm?.name}</Text>
            <TextInput placeholder="Opening Cash Amount (₹)" placeholderTextColor="#94a3b8" keyboardType="numeric" value={openingCash} onChangeText={setOpeningCash} style={styles.input} />
            <View style={styles.modalActions}>
              <TouchableOpacity onPress={() => setOpenSessTerm(null)} style={styles.cancelBtn}><Text style={{ fontWeight: "700" }}>Cancel</Text></TouchableOpacity>
              <TouchableOpacity onPress={handleOpenSession} disabled={saving} style={[styles.saveBtn, { backgroundColor: "#16a34a" }]}>
                <Text style={{ color: "#fff", fontWeight: "700" }}>{saving ? "Opening..." : "Open Session"}</Text>
              </TouchableOpacity>
            </View>
          </View>
        </View>
      </Modal>

      {/* Close Session Modal */}
      <Modal visible={Boolean(closeSessTerm)} transparent animationType="fade">
        <View style={styles.modalBg}>
          <View style={[styles.modalCard, { backgroundColor: theme.card }]}>
            <Text style={[styles.modalTitle, { color: theme.text }]}>Close &amp; Reconcile — {closeSessTerm?.name}</Text>
            <TextInput placeholder="Actual Cash in Drawer (₹)" placeholderTextColor="#94a3b8" keyboardType="numeric" value={actualCash} onChangeText={setActualCash} style={styles.input} />
            <TextInput placeholder="Closing / Discrepancy Notes" placeholderTextColor="#94a3b8" value={closingNotes} onChangeText={setClosingNotes} style={styles.input} />
            <View style={styles.modalActions}>
              <TouchableOpacity onPress={() => setCloseSessTerm(null)} style={styles.cancelBtn}><Text style={{ fontWeight: "700" }}>Cancel</Text></TouchableOpacity>
              <TouchableOpacity onPress={handleCloseSession} disabled={saving} style={[styles.saveBtn, { backgroundColor: "#d97706" }]}>
                <Text style={{ color: "#fff", fontWeight: "700" }}>{saving ? "Closing..." : "Close Session"}</Text>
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
  header: { flexDirection: "row", alignItems: "center", paddingHorizontal: 14, paddingVertical: 12, borderBottomWidth: 1, gap: 10 },
  backBtn: { padding: 6 },
  title: { fontSize: 17, fontWeight: "800" },
  addBtn: { flexDirection: "row", alignItems: "center", backgroundColor: "#4f46e5", paddingHorizontal: 12, paddingVertical: 7, borderRadius: 8, gap: 4 },
  addBtnText: { color: "#fff", fontWeight: "700", fontSize: 12.5 },
  tabRow: { flexDirection: "row", padding: 10, gap: 8 },
  tabBtn: { flex: 1, paddingVertical: 8, borderRadius: 9, backgroundColor: "#e2e8f0", alignItems: "center" },
  tabBtnActive: { backgroundColor: "#0f172a" },
  tabText: { fontSize: 12, fontWeight: "700", color: "#475569" },
  tabTextActive: { color: "#fff" },
  card: { borderRadius: 14, padding: 14, borderWidth: 1.5, marginBottom: 12 },
  cardTop: { flexDirection: "row", justifyContent: "space-between", alignItems: "flex-start" },
  cardTitle: { fontSize: 15, fontWeight: "800" },
  badge: { paddingHorizontal: 8, paddingVertical: 3, borderRadius: 999 },
  btnRow: { flexDirection: "row", flexWrap: "wrap", gap: 8, marginTop: 12 },
  actionBtn: { paddingHorizontal: 10, paddingVertical: 7, borderRadius: 8 },
  primaryFullBtn: { backgroundColor: "#4f46e5", padding: 12, borderRadius: 10, alignItems: "center" },
  modalBg: { flex: 1, backgroundColor: "rgba(15,23,42,0.55)", justifyContent: "center", padding: 18 },
  modalCard: { borderRadius: 16, padding: 18 },
  modalTitle: { fontSize: 16, fontWeight: "800", marginBottom: 12 },
  input: { backgroundColor: "#f1f5f9", borderRadius: 10, padding: 11, fontSize: 14, color: "#0f172a", marginBottom: 10 },
  chip: { paddingHorizontal: 10, paddingVertical: 6, borderRadius: 8, borderWidth: 1, borderColor: "#cbd5e1", marginRight: 6 },
  modalActions: { flexDirection: "row", justifyContent: "flex-end", gap: 10, marginTop: 8 },
  cancelBtn: { paddingHorizontal: 16, paddingVertical: 10, borderRadius: 9, backgroundColor: "#e2e8f0" },
  saveBtn: { paddingHorizontal: 16, paddingVertical: 10, borderRadius: 9, backgroundColor: "#4f46e5" },
});
