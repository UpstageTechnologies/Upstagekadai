import React, { useEffect, useState, useRef, useMemo } from "react";
import {
  View,
  Text,
  StyleSheet,
  TouchableOpacity,
  TextInput,
  ScrollView,
  Alert,
  Modal,
  Image,
  SafeAreaView,
  StatusBar,
  Platform,
  useWindowDimensions,
  FlatList,
  ActivityIndicator,
  Vibration,
  Animated,
} from "react-native";
import Icon from "react-native-vector-icons/MaterialCommunityIcons";
import AsyncStorage from "@react-native-async-storage/async-storage";
import { WebView } from "react-native-webview";
import RazorpayCheckout from "react-native-razorpay";
import QRCode from "react-native-qrcode-svg";
import RNPrint from "react-native-print";
import { onAuthStateChanged } from "firebase/auth";
import {
  collection,
  onSnapshot,
  doc,
  addDoc,
  getDocs,
  setDoc,
  updateDoc,
  serverTimestamp,
} from "firebase/firestore";

import { auth, db } from "../utils/firebaseConfig";
import bluetoothPrinter from "../utils/bluetoothPrinter";
import { useTheme } from "../theme/ThemeContext";
import paymentSound from "../utils/paymentSound";
import upiAutoDetectService from "../services/upiAutoDetectService";
import { getEffectiveProductPrice } from "../utils/pricing";
import BillingCustomerBar from "../components/BillingCustomerBar";
import {
  DEFAULT_CRM_CONFIG,
  buildWhatsAppBillMessage,
  calculateMaxRedeemable,
  mergeCrmConfig,
  openWhatsAppMessage,
  recordPosSaleCustomerTransaction,
} from "../services/customerCrmService";
import {
  getActiveTerminalId,
  recordMobileTerminalSaleTransaction,
  subscribeTerminals,
} from "../utils/terminalMobileService";
import { useResponsiveLayout } from "../utils/responsive";

const DEFAULT_CATEGORY_CHIPS = [
  "All",
  "Grocery",
  "Snacks",
  "Beverages",
  "Dairy",
  "Personal Care",
  "Household",
  "Bakery",
  "Fruits & Veg",
  "General",
];

const CATEGORY_META = {
  All: { icon: "package-variant-closed", color: "#16a34a", bg: "#dcfce7" },
  Grocery: { icon: "basket", color: "#ea580c", bg: "#ffedd5" },
  Snacks: { icon: "cookie", color: "#ca8a04", bg: "#fef9c3" },
  Beverages: { icon: "cup-water", color: "#0891b2", bg: "#cffafe" },
  Dairy: { icon: "cow", color: "#0284c7", bg: "#e0f2fe" },
  "Personal Care": { icon: "face-woman-shimmer", color: "#9333ea", bg: "#f3e8ff" },
  Household: { icon: "spray-bottle", color: "#059669", bg: "#d1fae5" },
  Bakery: { icon: "cake", color: "#db2777", bg: "#fce7f3" },
  "Fruits & Veg": { icon: "food-apple", color: "#16a34a", bg: "#dcfce7" },
  Stationery: { icon: "pencil-ruler", color: "#4f46e5", bg: "#e0e7ff" },
  Electronics: { icon: "devices", color: "#2563eb", bg: "#dbeafe" },
  Clothing: { icon: "tshirt-crew", color: "#c026d3", bg: "#fae8ff" },
  General: { icon: "shape", color: "#64748b", bg: "#f1f5f9" },
};

export default function ShopSalesBilling({ navigation, route }) {
  const { width, height } = useWindowDimensions();
  const {
    isLandscape,
    isCompact,
    isShortLandscape,
    isTablet,
    isPosSplit,
    isWide15Inch,
    sidebarWidth,
    billPanelWidth,
    posGridColumns,
    modalMaxWidth,
  } = useResponsiveLayout();

  const themeContext = useTheme() || {};
  const theme = themeContext.theme || {};
  const darkMode = Boolean(themeContext.darkMode);

  // Shop Profile & Settings
  const [shopName, setShopName] = useState("MY SHOP");
  const [shopAddress, setShopAddress] = useState("");
  const [shopPhone, setShopPhone] = useState("");
  const [gstNumber, setGstNumber] = useState("");
  const [gstEnabled, setGstEnabled] = useState(false);
  const [gstPercentage, setGstPercentage] = useState("18");
  const [shopUpiId, setShopUpiId] = useState("");
  const [userRazorpayKeyId, setUserRazorpayKeyId] = useState("");
  const [currentQrMode, setCurrentQrMode] = useState("generated");
  const [savedSettingsQr, setSavedSettingsQr] = useState(null);

  // Payment settings
  const [cashEnabled, setCashEnabled] = useState(true);
  const [upiEnabled, setUpiEnabled] = useState(true);
  const [razorpayEnabled, setRazorpayEnabled] = useState(true);

  // Printer Config
  const [receiptHeader, setReceiptHeader] = useState("");
  const [receiptFooter, setReceiptFooter] = useState("Thank you for your visit!");
  const [receiptStoreLogo, setReceiptStoreLogo] = useState(false);
  const [receiptLogoUri, setReceiptLogoUri] = useState(null);
  const [receiptPaperSize, setReceiptPaperSize] = useState("58mm");
  const [printerCopies, setPrinterCopies] = useState("1");
  const [receiptShowQr, setReceiptShowQr] = useState(true);
  const [receiptShowBarcode, setReceiptShowBarcode] = useState(false);
  const [printAutomatically, setPrintAutomatically] = useState(false);
  const [enableReceiptPrinting, setEnableReceiptPrinting] = useState(true);

  // Mode & Products Catalog
  const [currentMode, setCurrentMode] = useState("local");
  const [products, setProducts] = useState([]);
  const [customCategories, setCustomCategories] = useState([]);
  const [loadingProducts, setLoadingProducts] = useState(true);
  const [search, setSearch] = useState("");
  const [selectedCategory, setSelectedCategory] = useState("All");

  // Cart & Order States
  const [orderItems, setOrderItems] = useState([]);
  const [total, setTotal] = useState(0);
  const [subtotal, setSubtotal] = useState(0);
  const [taxTotal, setTaxTotal] = useState(0);

  // Customer CRM, Loyalty & Khata States
  const [crmConfig, setCrmConfig] = useState(DEFAULT_CRM_CONFIG);
  const [selectedCustomer, setSelectedCustomer] = useState(null);
  const [redeemPoints, setRedeemPoints] = useState(false);
  const [receiptCustomerMeta, setReceiptCustomerMeta] = useState(null);

  // UI Flow States
  const [showCheckout, setShowCheckout] = useState(false);
  const [showCartModal, setShowCartModal] = useState(false);
  const [paymentMode, setPaymentMode] = useState("CASH");
  const [cashTendered, setCashTendered] = useState("");
  const [showUpiModal, setShowUpiModal] = useState(false);
  const [showSuccessOverlay, setShowSuccessOverlay] = useState(false);
  const [isFinalizing, setIsFinalizing] = useState(false);

  // Automatic UPI Payment States
  const [upiStatus, setUpiStatus] = useState("IDLE"); // IDLE, WAITING_FOR_PAYMENT, SUCCESS
  const [upiTransactionData, setUpiTransactionData] = useState(null);
  const [hasNotificationAccess, setHasNotificationAccess] = useState(true);

  const checkmarkScaleAnim = useRef(new Animated.Value(0)).current;
  const pulseRadarAnim = useRef(new Animated.Value(1)).current;

  // Receipt Modal
  const [showReceiptModal, setShowReceiptModal] = useState(false);
  const [currentBillNo, setCurrentBillNo] = useState("");
  const [currentBillDate, setCurrentBillDate] = useState("");
  const [receiptBill, setReceiptBill] = useState([]);
  const [receiptTotal, setReceiptTotal] = useState(0);

  // Hold & Resume Orders
  const [heldOrders, setHeldOrders] = useState([]);
  const [showHoldModal, setShowHoldModal] = useState(false);
  const [holdCustomerName, setHoldCustomerName] = useState("");
  const [showResumeModal, setShowResumeModal] = useState(false);
  const [activeResumedOrderId, setActiveResumedOrderId] = useState(null);

  const currentUser = auth?.currentUser;
  const isFinalizingOrderRef = useRef(false);
  const [activeTerminalObj, setActiveTerminalObj] = useState(null);

  useEffect(() => {
    if (!currentUser?.uid) return undefined;
    let savedId = null;
    getActiveTerminalId(currentUser.uid).then((id) => {
      savedId = id;
    });
    return subscribeTerminals(db, currentUser.uid, (list) => {
      const activeList = list.filter((t) => t.status !== "inactive");
      const matched =
        (savedId && activeList.find((t) => t.id === savedId)) ||
        activeList.find((t) => t.isPrimary) ||
        activeList[0] ||
        null;
      setActiveTerminalObj(matched);
    });
  }, [currentUser?.uid]);

  // Sync to Cloud Cart
  const syncToCloudCart = async (newItems) => {
    try {
      if (!currentUser) return;
      await setDoc(
        doc(db, "users", currentUser.uid, "cart", "active_cart"),
        {
          items: newItems,
          updatedAt: serverTimestamp(),
        },
        { merge: true }
      );
    } catch (e) {
      console.log("Cloud cart sync error:", e);
    }
  };

  // Load Settings & Shop Profile
  useEffect(() => {
    if (!currentUser) return;

    let unsubUser = null;
    const loadInit = async () => {
      try {
        const savedMode = (await AsyncStorage.getItem("app_mode")) || "local";
        setCurrentMode(savedMode);

        const savedQr = await AsyncStorage.getItem(`shop_qr_code_${currentUser.uid}`);
        if (savedQr) setSavedSettingsQr(savedQr);

        const savedLogo = await AsyncStorage.getItem(`receipt_logo_${currentUser.uid}`);
        if (savedLogo) setReceiptLogoUri(savedLogo);

        const savedHeld = await AsyncStorage.getItem(`held_orders_retail_${currentUser.uid}`);
        if (savedHeld) {
          try {
            setHeldOrders(JSON.parse(savedHeld));
          } catch (_) {}
        }
      } catch (err) {
        console.log("Error loading init storage in ShopSalesBilling:", err);
      }
    };
    loadInit();

    const userDocRef = doc(db, "users", currentUser.uid);
    unsubUser = onSnapshot(
      userDocRef,
      (snap) => {
        const data = snap.data();
        if (!data) return;
        setShopName(data.shopName || "MY SHOP");
        if (data.address) setShopAddress(data.address);
        if (data.phone) setShopPhone(data.phone);
        setGstNumber(data.gstNumber || "");
        setGstEnabled(Boolean(data.gstEnabled));
        setGstPercentage(data.gstPercentage || "18");
        setShopUpiId(data.upiId || "");
        setUserRazorpayKeyId(data.razorpayKeyId || "");
        setCurrentQrMode(data.qrMode || "generated");
        setCashEnabled(data.cashEnabled !== false);
        setUpiEnabled(data.upiEnabled !== false);
        setRazorpayEnabled(data.razorpayEnabled !== false);
        if (data.crmConfig) {
          setCrmConfig(mergeCrmConfig(data.crmConfig));
        }

        if (data.receiptConfig) {
          setReceiptStoreLogo(data.receiptConfig.storeLogo ?? false);
          setReceiptHeader(data.receiptConfig.header || "");
          setReceiptFooter(data.receiptConfig.footer || "Thank you for your visit!");
          if (data.receiptConfig.paperSize) setReceiptPaperSize(data.receiptConfig.paperSize);
          if (data.receiptConfig.showQr !== undefined) setReceiptShowQr(data.receiptConfig.showQr);
        }

        if (data.printerConfig) {
          setPrintAutomatically(data.printerConfig.printAutomatically ?? false);
          setEnableReceiptPrinting(data.printerConfig.enableReceiptPrinting ?? true);
          if (data.printerConfig.paperSize) setReceiptPaperSize(data.printerConfig.paperSize);
          if (data.printerConfig.copies) setPrinterCopies(data.printerConfig.copies);
          if (data.printerConfig.qrCodeOnReceipt !== undefined) setReceiptShowQr(data.printerConfig.qrCodeOnReceipt);
          if (data.printerConfig.barcodeOnReceipt !== undefined) setReceiptShowBarcode(data.printerConfig.barcodeOnReceipt);
        }
      },
      (err) => console.log("Shop profile snapshot error:", err)
    );

    return () => {
      if (unsubUser) unsubUser();
    };
  }, [currentUser]);

  // Load Inventory & Categories
  useEffect(() => {
    if (!currentUser) {
      setLoadingProducts(false);
      return;
    }

    setLoadingProducts(true);
    const inventoryCollection = currentMode === "global" ? "global_inventory" : "inventory";
    const categoriesCollection = currentMode === "global" ? "global_categories" : "categories";

    const unsubInventory = onSnapshot(
      collection(db, "users", currentUser.uid, inventoryCollection),
      (snap) => {
        const list = snap.docs.map((d) => ({
          id: d.id,
          ...d.data(),
        }));
        setProducts(list);
        setLoadingProducts(false);
      },
      (err) => {
        console.log("Inventory load error:", err);
        setLoadingProducts(false);
      }
    );

    const unsubCategories = onSnapshot(
      collection(db, "users", currentUser.uid, categoriesCollection),
      (snap) => {
        const cats = snap.docs.map((d) => ({
          id: d.id,
          name: d.data().name || "",
          ...d.data(),
        }));
        setCustomCategories(cats);
      },
      (err) => {
        console.log("Categories load error:", err);
      }
    );

    return () => {
      unsubInventory();
      unsubCategories();
    };
  }, [currentUser, currentMode]);

  // Calculate Subtotal, GST, and Total
  useEffect(() => {
    const sub = orderItems.reduce((acc, item) => {
      const price = Number(item.salesPrice || item.price || 0);
      return acc + price * (item.qty || 1);
    }, 0);

    const tax = gstEnabled
      ? orderItems.reduce((acc, item) => {
          const itemPrice = Number(item.salesPrice || item.price || 0);
          const rate = Number(item.taxPercent || gstPercentage || 0);
          return acc + itemPrice * (item.qty || 1) * (rate / 100);
        }, 0)
      : 0;

    setSubtotal(sub);
    setTaxTotal(tax);
    setTotal(Math.round((sub + tax) * 100) / 100);
  }, [orderItems, gstEnabled, gstPercentage]);

  const { maxPoints: redeemablePoints, maxDiscount: maxRedeemDiscount } = useMemo(
    () =>
      selectedCustomer
        ? calculateMaxRedeemable(selectedCustomer.loyaltyPoints || 0, total, crmConfig)
        : { maxPoints: 0, maxDiscount: 0 },
    [selectedCustomer, total, crmConfig]
  );

  const appliedLoyaltyPoints = redeemPoints && selectedCustomer ? redeemablePoints : 0;
  const appliedLoyaltyDiscount = redeemPoints && selectedCustomer ? maxRedeemDiscount : 0;
  const payableTotal = Math.max(0, Number((total - appliedLoyaltyDiscount).toFixed(2)));

  // Dynamic Categories from Inventory + Saved Categories
  const categories = useMemo(() => {
    const set = new Set();
    set.add("All");
    // Add custom registered categories first
    customCategories.forEach((c) => {
      if (c.name && c.name.trim()) set.add(c.name.trim());
    });
    // Add distinct categories from inventory products
    products.forEach((p) => {
      if (p.category && p.category.trim()) set.add(p.category.trim());
    });
    // Ensure standard retail defaults if not many exist
    if (set.size <= 2) {
      DEFAULT_CATEGORY_CHIPS.forEach((c) => set.add(c));
    }
    return Array.from(set);
  }, [customCategories, products]);

  // First available image for each category (from inventory products)
  const categoryThumbnails = useMemo(() => {
    const map = {};
    products.forEach((p) => {
      const img = p.imageUrl || p.image;
      if (p.category && img && !map[p.category]) {
        map[p.category] = img;
      }
    });
    return map;
  }, [products]);

  // Filter Products by Search & Category
  const filteredProducts = useMemo(() => {
    return products.filter((p) => {
      const name = (p.itemName || p.name || "").toLowerCase();
      const cat = (p.category || "").toLowerCase();
      const barcode = (p.barcode || "").toLowerCase();
      const q = search.trim().toLowerCase();

      const matchesSearch = !q || name.includes(q) || cat.includes(q) || barcode.includes(q);
      const matchesCat =
        selectedCategory === "All" ||
        (p.category || "").toLowerCase() === selectedCategory.toLowerCase();

      return matchesSearch && matchesCat;
    });
  }, [products, search, selectedCategory]);

  // Cart Operations
  const addProductToOrder = async (product) => {
    const qtyAvailable = Number(product.quantity ?? 10);
    if (qtyAvailable <= 0) {
      Alert.alert("Out of Stock", `"${product.itemName || product.name}" is currently out of stock.`);
      return;
    }

    const pricing = getEffectiveProductPrice(product);
    const effectivePrice = pricing.valid ? pricing.effectivePrice : Number(product.salesPrice || product.price || 0);

    const existing = orderItems.find((i) => i.id === product.id || (product.barcode && i.barcode === product.barcode));

    let updated;
    if (existing) {
      if (existing.qty >= qtyAvailable) {
        Alert.alert("Stock Limit", `Only ${qtyAvailable} units available in inventory.`);
        return;
      }
      updated = orderItems.map((i) =>
        (i.id === product.id || (product.barcode && i.barcode === product.barcode))
          ? { ...i, qty: i.qty + 1 }
          : i
      );
    } else {
      updated = [
        ...orderItems,
        {
          id: product.id,
          name: product.itemName || product.name || "Product",
          itemName: product.itemName || product.name || "Product",
          price: effectivePrice,
          salesPrice: effectivePrice,
          originalPrice: pricing.originalPrice,
          purchasePrice: Number(product.purchasePrice || product.costPrice || 0),
          category: product.category || "General",
          imageUrl: product.imageUrl || product.image || null,
          barcode: product.barcode || "",
          taxPercent: Number(product.taxPercent || gstPercentage || 0),
          quantity: qtyAvailable,
          qty: 1,
        },
      ];
    }

    if (Platform.OS === "android") {
      Vibration.vibrate(35);
    }

    setOrderItems(updated);
    await syncToCloudCart(updated);
  };

  const decreaseProductQty = async (product) => {
    const existing = orderItems.find((i) => i.id === product.id || (product.barcode && i.barcode === product.barcode));
    if (!existing) return;

    let updated;
    if (existing.qty === 1) {
      updated = orderItems.filter((i) => !(i.id === product.id || (product.barcode && i.barcode === product.barcode)));
    } else {
      updated = orderItems.map((i) =>
        (i.id === product.id || (product.barcode && i.barcode === product.barcode))
          ? { ...i, qty: i.qty - 1 }
          : i
      );
    }

    setOrderItems(updated);
    await syncToCloudCart(updated);
  };

  const removeProductFromOrder = async (productId) => {
    const updated = orderItems.filter((i) => i.id !== productId);
    setOrderItems(updated);
    await syncToCloudCart(updated);
  };

  const handleClearOrder = () => {
    Alert.alert("Clear Bill?", "Are you sure you want to remove all items from this bill?", [
      { text: "Cancel", style: "cancel" },
      {
        text: "Clear All",
        style: "destructive",
        onPress: async () => {
          setOrderItems([]);
          await syncToCloudCart([]);
        },
      },
    ]);
  };

  // Hold Order Handling
  const handleHoldOrder = () => {
    if (orderItems.length === 0) {
      Alert.alert("Empty Bill", "Add items to bill before holding.");
      return;
    }
    setHoldCustomerName(`Bill #${heldOrders.length + 1}`);
    setShowHoldModal(true);
  };

  const confirmHoldOrder = async () => {
    if (!currentUser) return;
    const newHold = {
      id: Date.now().toString(),
      customerName: holdCustomerName.trim() || `Customer ${heldOrders.length + 1}`,
      items: [...orderItems],
      total,
      heldAt: new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }),
    };

    const updated = [...heldOrders, newHold];
    setHeldOrders(updated);
    await AsyncStorage.setItem(`held_orders_retail_${currentUser.uid}`, JSON.stringify(updated));

    setOrderItems([]);
    await syncToCloudCart([]);
    setShowHoldModal(false);
    setShowCartModal(false);
    Alert.alert("Bill Held", `Bill for "${newHold.customerName}" held successfully.`);
  };

  const resumeOrder = async (held) => {
    setOrderItems(held.items);
    await syncToCloudCart(held.items);
    setActiveResumedOrderId(held.id);
    setShowResumeModal(false);
    setShowCartModal(true);
  };

  const deleteHeldOrder = async (heldId) => {
    if (!currentUser) return;
    const updated = heldOrders.filter((h) => h.id !== heldId);
    setHeldOrders(updated);
    await AsyncStorage.setItem(`held_orders_retail_${currentUser.uid}`, JSON.stringify(updated));
  };

  // Finalize Sale in Firebase & Deduct Stock
  const finalizeSale = async (payId = "CASH") => {
    if (orderItems.length === 0) return;
    if (!currentUser) {
      Alert.alert("Error", "Authentication required to complete sale.");
      return;
    }

    if (paymentMode === "CREDIT" && !selectedCustomer?.phone) {
      Alert.alert("Customer Required", "Please attach a customer with mobile number for Khata / Credit billing.");
      return;
    }

    if (isFinalizingOrderRef.current) return;
    isFinalizingOrderRef.current = true;
    setIsFinalizing(true);

    try {
      const salesSnap = await getDocs(collection(db, "users", currentUser.uid, "sales"));

      const now = new Date();
      const year = now.getFullYear();
      const month = String(now.getMonth() + 1).padStart(2, "0");
      const day = String(now.getDate()).padStart(2, "0");
      const datePrefix = `${year}${month}${day}`;

      const sequenceNum = String(salesSnap.size + 1).padStart(4, "0");
      const billNo = `SHOP-${datePrefix}-${sequenceNum}`;
      const billDate = now.toLocaleDateString("en-GB");

      const profitTotal = orderItems.reduce((acc, i) => {
        const itemPrice = Number(i.salesPrice || i.price || 0);
        const cost = Number(i.purchasePrice || 0);
        return acc + (itemPrice - cost) * (i.qty || 1);
      }, 0);

      // Update CRM customer record first so credit limit checks fail cleanly before creating sale
      let crmResult = null;
      if (selectedCustomer?.phone) {
        crmResult = await recordPosSaleCustomerTransaction({
          shopId: currentUser.uid,
          customer: selectedCustomer,
          billNo,
          grossTotal: total,
          netPayable: payableTotal,
          paymentMode,
          loyaltyRedeemedPoints: appliedLoyaltyPoints,
          loyaltyDiscountAmount: appliedLoyaltyDiscount,
          crmConfig,
          shopName,
        });
      }

      const saleRecord = {
        billNo,
        invoiceId: billNo,
        billDate,
        items: orderItems,
        grossTotal: total,
        total: payableTotal,
        subtotal,
        taxTotal,
        loyaltyRedeemedPoints: appliedLoyaltyPoints,
        loyaltyDiscount: appliedLoyaltyDiscount,
        loyaltyEarnedPoints: crmResult?.earnedPoints || 0,
        customerPhone: selectedCustomer?.phone || "",
        customerName: selectedCustomer?.name || "Walk-in Customer",
        customerId: selectedCustomer?.phone || "",
        customerUid: selectedCustomer?.customerUid || "",
        profit: Number((profitTotal - appliedLoyaltyDiscount).toFixed(2)),
        paymentMode,
        paymentId: payId,
        paymentStatus: paymentMode === "CREDIT" ? "CREDIT_DUE" : "SUCCESS",
        shopType: "shop",
        isGlobalMode: currentMode === "global",
        terminalId: activeTerminalObj?.id || null,
        terminalName: activeTerminalObj?.name || null,
        terminalCode: activeTerminalObj?.code || null,
        floorId: activeTerminalObj?.floorId || null,
        floorName: activeTerminalObj?.floorName || null,
        sessionId: activeTerminalObj?.currentSessionId || null,
        createdAt: serverTimestamp(),
      };

      if (paymentMode === "UPI" && upiTransactionData) {
        saleRecord.transactionReference = upiTransactionData.reference || payId;
        saleRecord.paymentProvider = upiTransactionData.app || "UPI";
        saleRecord.amount = payableTotal;
      }

      const addedSaleRef = await addDoc(collection(db, "users", currentUser.uid, "sales"), saleRecord);
      if (activeTerminalObj) {
        await recordMobileTerminalSaleTransaction(db, {
          shopId: currentUser.uid,
          terminal: activeTerminalObj,
          saleDocId: addedSaleRef.id,
          saleRecord,
        });
      }

      // Deduct inventory stock for each sold item
      const inventoryCollection = currentMode === "global" ? "global_inventory" : "inventory";
      for (const item of orderItems) {
        if (item.id && item.id.length > 5) {
          try {
            const currentStock = Number(item.quantity || 0);
            const remaining = Math.max(0, currentStock - (item.qty || 1));
            await updateDoc(doc(db, "users", currentUser.uid, inventoryCollection, item.id), {
              quantity: remaining,
            });
          } catch (stockErr) {
            console.log(`Failed to deduct inventory for ${item.name}:`, stockErr);
          }
        }
      }

      // Remove from held orders if this was a resumed bill
      if (activeResumedOrderId) {
        const updated = heldOrders.filter((h) => h.id !== activeResumedOrderId);
        setHeldOrders(updated);
        await AsyncStorage.setItem(`held_orders_retail_${currentUser.uid}`, JSON.stringify(updated));
        setActiveResumedOrderId(null);
      }

      // Play success chime
      paymentSound.playPaymentSuccessSound(billNo);

      // Setup Receipt Modal
      setReceiptBill([...orderItems]);
      setReceiptTotal(payableTotal);
      setReceiptCustomerMeta(
        crmResult
          ? {
              customer: crmResult,
              earnedPoints: crmResult.earnedPoints || 0,
              redeemedPoints: crmResult.redeemedPoints || 0,
              discountAmount: crmResult.discountAmount || 0,
              paymentMode,
              creditBalance: crmResult.creditBalance || 0,
            }
          : null
      );
      setCurrentBillNo(billNo);
      setCurrentBillDate(billDate);

      // Reset cart & customer attachment for next bill
      setOrderItems([]);
      setSelectedCustomer(null);
      setRedeemPoints(false);
      await syncToCloudCart([]);

      setShowCheckout(false);
      setShowCartModal(false);
      setShowUpiModal(false);
      setShowReceiptModal(true);

      // Auto-print thermal bill if enabled
      if (printAutomatically && enableReceiptPrinting) {
        triggerThermalPrint(billNo, billDate, [...orderItems], payableTotal);
      }
    } catch (err) {
      console.log("Error finalizing shop sale:", err);
      Alert.alert("Checkout Error", err.message || "Failed to complete sale.");
    } finally {
      setIsFinalizing(false);
      isFinalizingOrderRef.current = false;
    }
  };

  // Razorpay Checkout
  const handleRazorpay = () => {
    if (!userRazorpayKeyId) {
      Alert.alert("Razorpay Unconfigured", "Please add your Razorpay Key ID in Settings.");
      return;
    }

    const options = {
      description: "Shop Purchase",
      currency: "INR",
      key: userRazorpayKeyId,
      amount: Math.round(payableTotal * 100),
      name: shopName,
      prefill: {
        contact: selectedCustomer?.phone || shopPhone || "",
      },
      theme: { color: "#16a34a" },
    };

    RazorpayCheckout.open(options)
      .then((data) => {
        finalizeSale(data.razorpay_payment_id || "RAZORPAY");
      })
      .catch((error) => {
        console.log("Razorpay payment error:", error);
        Alert.alert("Payment Cancelled", "Payment was not completed.");
      });
  };

  // UPI Automatic Detection Flow
  const initiateUpiPayment = () => {
    setPaymentMode("UPI");
    setShowUpiModal(true);
    setUpiStatus("WAITING_FOR_PAYMENT");
    setUpiTransactionData(null);

    upiAutoDetectService.isAccessGranted().then((granted) => {
      setHasNotificationAccess(granted);
    });

    if (currentUser) {
      upiAutoDetectService.startListening(payableTotal, currentUser.uid, (paymentData) => {
        handleUpiAutoSuccess(paymentData);
      });
    }
  };

  const handleUpiAutoSuccess = (paymentData) => {
    setUpiTransactionData(paymentData);
    setUpiStatus("SUCCESS");
    paymentSound.playPaymentSuccessSound();

    Animated.spring(checkmarkScaleAnim, {
      toValue: 1,
      tension: 60,
      friction: 5,
      useNativeDriver: true,
    }).start();

    if (Platform.OS === "android") {
      Vibration.vibrate([0, 100, 50, 200]);
    }

    setTimeout(async () => {
      upiAutoDetectService.stopListening();
      const ref = paymentData?.reference || paymentData?.paymentId || "UPI_AUTO";
      await finalizeSale(ref);
    }, 1800);
  };

  const handleCancelUpiModal = () => {
    upiAutoDetectService.stopListening();
    setShowUpiModal(false);
    setUpiStatus("IDLE");
  };

  // UPI Animation Loop
  useEffect(() => {
    let pulseLoop = null;
    if (showUpiModal && upiStatus === "WAITING_FOR_PAYMENT") {
      pulseLoop = Animated.loop(
        Animated.sequence([
          Animated.timing(pulseRadarAnim, {
            toValue: 1.14,
            duration: 800,
            useNativeDriver: true,
          }),
          Animated.timing(pulseRadarAnim, {
            toValue: 1,
            duration: 800,
            useNativeDriver: true,
          }),
        ])
      );
      pulseLoop.start();
    }
    return () => {
      if (pulseLoop) pulseLoop.stop();
    };
  }, [showUpiModal, upiStatus]);

  // Thermal Receipt Printing
  const triggerThermalPrint = async (bNo, bDate, explicitBill, explicitTotal) => {
    try {
      const billItems = explicitBill && explicitBill.length > 0 ? explicitBill : receiptBill;
      const finalTotal = explicitTotal !== undefined ? explicitTotal : receiptTotal;
      const billNumber = bNo || currentBillNo;
      const billDateStr = bDate || currentBillDate;

      const itemsToPrint = billItems.map((item) => {
        const itemPrice = Number(item.salesPrice || item.price || 0);
        const itemQty = Number(item.qty || 1);
        return {
          name: item.itemName || item.name || "Item",
          qty: itemQty,
          price: itemPrice,
          total: itemPrice * itemQty,
        };
      });

      const qrPayload = shopUpiId
        ? `upi://pay?pa=${shopUpiId}&pn=${encodeURIComponent(shopName)}&am=${finalTotal.toFixed(2)}&cu=INR`
        : "";

      await bluetoothPrinter.printReceipt({
        shopName: shopName || "MY SHOP",
        address: shopAddress || "",
        phone: shopPhone || "",
        billNo: billNumber,
        date: billDateStr,
        gstNumber: gstEnabled ? gstNumber : "",
        header: receiptHeader || "",
        footer: receiptFooter || "Thank you for your business!",
        items: itemsToPrint,
        subtotal: finalTotal,
        total: finalTotal,
        paymentMode,
        showQr: receiptShowQr && !!qrPayload,
        qrData: qrPayload,
        qrCodeData: qrPayload,
        showBarcode: receiptShowBarcode,
        paperSize: receiptPaperSize || "58mm",
        copies: parseInt(printerCopies, 10) || 1,
      });
    } catch (err) {
      console.log("Bluetooth print fallback to RNPrint:", err);
      const itemsList = (explicitBill || receiptBill || [])
        .map(
          (i) => `
        <tr>
          <td>${i.name || i.itemName}</td>
          <td style="text-align:center">${i.qty}</td>
          <td style="text-align:right">₹${Number(i.price || i.salesPrice || 0).toFixed(2)}</td>
          <td style="text-align:right">₹${(Number(i.price || i.salesPrice || 0) * (i.qty || 1)).toFixed(2)}</td>
        </tr>
      `
        )
        .join("");

      const html = `
        <html>
        <head>
          <meta name="viewport" content="width=device-width, initial-scale=1.0">
          <style>
            body { font-family: monospace; padding: 12px; font-size: 13px; }
            .center { text-align: center; }
            .divider { border-top: 1px dashed #000; margin: 8px 0; }
            table { width: 100%; border-collapse: collapse; }
            td, th { padding: 4px 0; }
          </style>
        </head>
        <body>
          <div class="center">
            <h2>${shopName}</h2>
            ${shopAddress ? `<p>${shopAddress}</p>` : ""}
            ${shopPhone ? `<p>Phone: ${shopPhone}</p>` : ""}
            ${gstEnabled && gstNumber ? `<p>GST: ${gstNumber}</p>` : ""}
            <p>Bill: ${bNo || currentBillNo} | Date: ${bDate || currentBillDate}</p>
          </div>
          <div class="divider"></div>
          <table>
            <thead>
              <tr>
                <th style="text-align:left">Item</th>
                <th>Qty</th>
                <th style="text-align:right">Price</th>
                <th style="text-align:right">Total</th>
              </tr>
            </thead>
            <tbody>${itemsList}</tbody>
          </table>
          <div class="divider"></div>
          <div style="display:flex; justify-content:space-between; font-weight:bold; font-size:15px">
            <span>GRAND TOTAL:</span>
            <span>₹${(explicitTotal !== undefined ? explicitTotal : receiptTotal).toFixed(2)}</span>
          </div>
          <p style="text-align:center; margin-top:16px">${receiptFooter || "Thank you for your visit!"}</p>
        </body>
        </html>
      `;
      try {
        await RNPrint.print({ html });
      } catch (printErr) {
        console.log("RNPrint fallback error:", printErr);
      }
    }
  };

  const sidebarItemWidth = Math.max(60, sidebarWidth - 14);
  const avatarSize = isPosSplit ? 52 : isCompact ? 42 : 48;
  const cardImgHeight = isWide15Inch ? 104 : isPosSplit ? 92 : isShortLandscape ? 72 : isCompact ? 74 : 82;

  const renderBillItemsContent = (compactRows = false) =>
    orderItems.length === 0 ? (
      <View style={[styles.emptyCartBoxModal, compactRows && { paddingVertical: 28 }]}>
        <Icon name="cart-off" size={38} color="#cbd5e1" />
        <Text style={styles.emptyCartTitleModal}>Your bill is empty</Text>
        <Text style={styles.emptyCartSubModal}>Tap items in the catalog to add them</Text>
      </View>
    ) : (
      orderItems.map((item) => {
        const itemPrice = Number(item.salesPrice || item.price || 0);
        const lineTotal = itemPrice * (item.qty || 1);

        return (
          <View key={item.id} style={styles.cartProductRow}>
            {!compactRows && (
              <View style={[styles.cartItemThumb, isCompact && { width: 38, height: 38 }]}>
                {item.imageUrl ? (
                  <Image source={{ uri: item.imageUrl }} style={styles.cartItemThumbImg} resizeMode="cover" />
                ) : (
                  <Icon name="package-variant" size={isCompact ? 20 : 24} color="#6366f1" />
                )}
              </View>
            )}

            <View style={{ flex: 1, minWidth: 0, marginHorizontal: compactRows ? 6 : isCompact ? 7 : 10 }}>
              <Text style={[styles.cartProductName, { color: darkMode ? theme.text : "#0f172a" }]} numberOfLines={1}>
                {item.name || item.itemName}
              </Text>
              <Text style={styles.cartProductPrice}>
                ₹{itemPrice.toFixed(2)} each
              </Text>
            </View>

            <View style={styles.cartStepperBox}>
              <TouchableOpacity
                style={styles.cartStepperBtn}
                onPress={() => decreaseProductQty(item)}
                activeOpacity={0.7}
              >
                <Icon name="minus" size={14} color="#475569" />
              </TouchableOpacity>
              <Text style={[styles.cartStepperText, { color: darkMode ? theme.text : "#0f172a" }]}>
                {item.qty}
              </Text>
              <TouchableOpacity
                style={styles.cartStepperBtn}
                onPress={() => addProductToOrder(item)}
                activeOpacity={0.7}
              >
                <Icon name="plus" size={14} color="#16a34a" />
              </TouchableOpacity>
            </View>

            <Text style={[styles.cartLineTotal, isCompact && { minWidth: 50, marginLeft: 5 }, { color: darkMode ? theme.text : "#0f172a" }]}>
              ₹{lineTotal.toFixed(2)}
            </Text>

            <TouchableOpacity
              style={styles.cartTrashBtn}
              onPress={() => removeProductFromOrder(item.id)}
              activeOpacity={0.7}
            >
              <Icon name="trash-can-outline" size={18} color="#ef4444" />
            </TouchableOpacity>
          </View>
        );
      })
    );

  const renderBillSummaryBlock = (isDocked = false) => (
    <View style={[styles.orderSummaryCard, isDocked && { borderRadius: 0, borderWidth: 0, borderTopWidth: 1, elevation: 0, padding: 14 }, { backgroundColor: darkMode ? theme.card : "#ffffff" }]}>
      <BillingCustomerBar
        shopId={currentUser?.uid}
        selectedCustomer={selectedCustomer}
        onSelectCustomer={setSelectedCustomer}
        billTotal={total}
        crmConfig={crmConfig}
        redeemPoints={redeemPoints}
        onToggleRedeemPoints={setRedeemPoints}
        darkMode={darkMode}
        theme={theme}
      />

      <Text style={[styles.orderSummaryTitle, isDocked && { fontSize: 14, marginBottom: 8 }, { color: darkMode ? theme.text : "#0f172a" }]}>
        Payment Summary
      </Text>

      <View style={styles.summaryLineRow}>
        <Text style={styles.summaryLineLabel}>Subtotal</Text>
        <Text style={[styles.summaryLineVal, { color: darkMode ? theme.text : "#0f172a" }]}>
          ₹{subtotal.toFixed(2)}
        </Text>
      </View>

      {gstEnabled && (
        <View style={styles.summaryLineRow}>
          <Text style={styles.summaryLineLabel}>GST / Tax ({gstPercentage}%)</Text>
          <Text style={[styles.summaryLineVal, { color: darkMode ? theme.text : "#0f172a" }]}>
            ₹{taxTotal.toFixed(2)}
          </Text>
        </View>
      )}

      {appliedLoyaltyDiscount > 0 && (
        <View style={styles.summaryLineRow}>
          <Text style={[styles.summaryLineLabel, { color: "#16a34a" }]}>
            Loyalty Discount ({appliedLoyaltyPoints} pts)
          </Text>
          <Text style={[styles.summaryLineVal, { color: "#16a34a" }]}>
            -₹{appliedLoyaltyDiscount.toFixed(2)}
          </Text>
        </View>
      )}

      <View style={styles.summaryDivider} />

      <View style={[styles.summaryTotalRow, isDocked && { marginBottom: 12 }]}>
        <Text style={[styles.summaryTotalLabel, { color: darkMode ? theme.text : "#0f172a" }]}>
          Total Amount
        </Text>
        <Text style={[styles.summaryTotalAmount, isDocked && { fontSize: 20 }]}>₹{payableTotal.toFixed(2)}</Text>
      </View>

      <TouchableOpacity
        style={[styles.checkoutProceedBtn, orderItems.length === 0 && { opacity: 0.45 }]}
        onPress={() => {
          setCashTendered(payableTotal.toFixed(2));
          setShowCheckout(true);
        }}
        disabled={orderItems.length === 0}
        activeOpacity={0.85}
      >
        <Icon name="credit-card-outline" size={20} color="#fff" style={{ marginRight: 8 }} />
        <Text style={styles.checkoutProceedBtnText}>
          {isDocked ? `Pay & Checkout (₹${payableTotal.toFixed(2)})` : `Select Payment Method (₹${payableTotal.toFixed(2)})`}
        </Text>
      </TouchableOpacity>
    </View>
  );

  return (
    <SafeAreaView style={[styles.container, { backgroundColor: darkMode ? theme.background : "#f8fafc" }]}>
      <StatusBar
        barStyle={darkMode ? "light-content" : "dark-content"}
        backgroundColor={darkMode ? theme.background : "#ffffff"}
      />

      {/* TOP HEADER (Matching Image 2) */}
      <View
        style={[
          styles.header,
          isShortLandscape && { paddingTop: 6, paddingBottom: 6 },
          isCompact && { paddingHorizontal: 10 },
          { backgroundColor: darkMode ? theme.card : "#ffffff" },
        ]}
      >
        <View style={[styles.headerLeft, { minWidth: 0, marginRight: 8 }]}>
          <TouchableOpacity
            onPress={() => {
              if (navigation.canGoBack()) navigation.goBack();
              else navigation.navigate("Dashboard");
            }}
            style={[styles.backBtn, isCompact && { padding: 4, marginRight: 4 }]}
            activeOpacity={0.7}
          >
            <Icon name="arrow-left" size={isCompact ? 21 : 24} color={darkMode ? theme.text : "#1e293b"} />
          </TouchableOpacity>
          <View style={{ flex: 1, minWidth: 0 }}>
            <View style={{ flexDirection: "row", alignItems: "center" }}>
              <Icon name="storefront" size={isCompact ? 16 : 18} color="#16a34a" style={{ marginRight: 5 }} />
              <Text
                style={[
                  styles.headerShopName,
                  isCompact && { fontSize: 15 },
                  { color: darkMode ? theme.text : "#1e293b", flexShrink: 1 },
                ]}
                numberOfLines={1}
              >
                {shopName}
              </Text>
            </View>
            <Text style={[styles.headerSub, isCompact && { fontSize: 10 }]} numberOfLines={1}>
              Shop POS • Sales Billing
            </Text>
          </View>
        </View>

        <View style={[styles.headerRight, isCompact && { gap: 5 }]}>
          {/* Quick-switch to Barcode/Camera Scanner */}
          <TouchableOpacity
            style={[styles.headerIconBtn, isCompact && styles.headerIconBtnCompact, { backgroundColor: "#eef2ff" }]}
            onPress={() => navigation.navigate("Sales", { mode: "scan" })}
            activeOpacity={0.7}
          >
            <Icon name="barcode-scan" size={isCompact ? 18 : 20} color="#6366f1" />
          </TouchableOpacity>

          {/* Held Bills Shortcut */}
          <TouchableOpacity
            style={[styles.headerIconBtn, isCompact && styles.headerIconBtnCompact]}
            onPress={() => setShowResumeModal(true)}
            activeOpacity={0.7}
          >
            <Icon name="pause-circle-outline" size={isCompact ? 19 : 22} color="#d97706" />
            {heldOrders.length > 0 && (
              <View style={styles.badge}>
                <Text style={styles.badgeText}>{heldOrders.length}</Text>
              </View>
            )}
          </TouchableOpacity>

          {/* Sales History Shortcut */}
          <TouchableOpacity
            style={[styles.headerIconBtn, isCompact && styles.headerIconBtnCompact]}
            onPress={() => navigation.navigate("SalesHistory")}
            activeOpacity={0.7}
          >
            <Icon name="history" size={isCompact ? 19 : 22} color="#6366f1" />
          </TouchableOpacity>
        </View>
      </View>

      {/* COMPACT TOP SEARCH BAR (Matching Image 2) */}
      <View
        style={[
          styles.compactSearchBarSection,
          isShortLandscape && { paddingVertical: 4 },
          { backgroundColor: darkMode ? theme.card : "#ffffff" },
        ]}
      >
        <View style={[styles.compactSearchBar, isPosSplit && { maxWidth: 920 }]}>
          <Icon name="magnify" size={18} color="#94a3b8" style={{ marginRight: 6 }} />
          <TextInput
            placeholder="Search product, item or barcode..."
            placeholderTextColor="#94a3b8"
            value={search}
            onChangeText={setSearch}
            style={[styles.compactSearchInput, { color: darkMode ? theme.text : "#111827" }]}
          />
          {search.length > 0 && (
            <TouchableOpacity onPress={() => setSearch("")} style={{ padding: 2 }}>
              <Icon name="close-circle" size={16} color="#94a3b8" />
            </TouchableOpacity>
          )}
        </View>
      </View>

      {/* MAIN SPLIT BODY (Left Categories Sidebar + Center Product Grid + Right Docked Bill on 15" Landscape) */}
      <View style={styles.mainSplitBody}>
        {/* LEFT COLUMN: CATEGORIES WITH IMAGES */}
        <View
          style={[
            styles.categorySidebar,
            { width: sidebarWidth, backgroundColor: darkMode ? theme.card : "#ffffff" },
          ]}
        >
          <Text style={[styles.categorySidebarHeader, { color: darkMode ? "#86efac" : "#16a34a" }]}>
            Categories
          </Text>

          <ScrollView
            showsVerticalScrollIndicator={false}
            contentContainerStyle={[
              styles.categorySidebarScroll,
              { width: sidebarWidth, paddingBottom: isPosSplit ? 24 : 70 },
            ]}
          >
            {/* "All Products" button matching Image 2 "All Foods" pill */}
            <TouchableOpacity
              onPress={() => setSelectedCategory("All")}
              style={[
                styles.allCategoryPillBtn,
                { width: sidebarItemWidth },
                selectedCategory === "All"
                  ? styles.allCategoryPillBtnActive
                  : { backgroundColor: darkMode ? "#1e293b" : "#f1f5f9" },
              ]}
              activeOpacity={0.8}
            >
              <Text
                style={[
                  styles.allCategoryPillText,
                  selectedCategory === "All"
                    ? styles.allCategoryPillTextActive
                    : { color: darkMode ? theme.text : "#475569" },
                ]}
              >
                All Items
              </Text>
            </TouchableOpacity>

            {/* List of Categories with circular avatar / thumbnail */}
            {categories
              .filter((c) => c !== "All")
              .map((cat) => {
                const isSel = selectedCategory === cat;
                const catImg = categoryThumbnails[cat];
                const meta = CATEGORY_META[cat] || {
                  icon: "shape",
                  color: "#16a34a",
                  bg: "#dcfce7",
                };

                return (
                  <TouchableOpacity
                    key={cat}
                    onPress={() => setSelectedCategory(cat)}
                    style={[
                      styles.categorySidebarItem,
                      { width: sidebarItemWidth },
                      isSel && styles.categorySidebarItemActive,
                    ]}
                    activeOpacity={0.75}
                  >
                    <View
                      style={[
                        styles.categoryAvatarCircle,
                        {
                          width: avatarSize,
                          height: avatarSize,
                          borderRadius: avatarSize / 2,
                          backgroundColor: meta.bg,
                        },
                        isSel && styles.categoryAvatarCircleActive,
                      ]}
                    >
                      {catImg ? (
                        <Image
                          source={{ uri: catImg }}
                          style={styles.categoryAvatarImg}
                          resizeMode="cover"
                        />
                      ) : (
                        <Icon name={meta.icon} size={isPosSplit ? 24 : 20} color={meta.color} />
                      )}
                    </View>
                    <Text
                      style={[
                        styles.categorySidebarItemText,
                        isPosSplit && { fontSize: 11, lineHeight: 14 },
                        isSel && styles.categorySidebarItemTextActive,
                        { color: isSel ? "#16a34a" : darkMode ? theme.text : "#475569" },
                      ]}
                      numberOfLines={2}
                    >
                      {cat}
                    </Text>
                  </TouchableOpacity>
                );
              })}
          </ScrollView>
        </View>

        {/* CENTER COLUMN: PRODUCTS CATALOG GRID */}
        <View
          style={[
            styles.foodsCatalogArea,
            isCompact && { paddingHorizontal: 5, paddingTop: 6 },
            { backgroundColor: darkMode ? theme.background : "#f8fafc" },
          ]}
        >
          {/* Header row above products matching Image 2 */}
          <View style={styles.catalogHeaderBanner}>
            <View>
              <Text style={[styles.catalogCategoryName, { color: darkMode ? theme.text : "#0f172a" }]}>
                {selectedCategory === "All" ? "Global Catalog" : selectedCategory}
              </Text>
              <Text style={styles.catalogItemCountSub}>
                {filteredProducts.length} {filteredProducts.length === 1 ? "item" : "items"} available
              </Text>
            </View>
          </View>

          {loadingProducts ? (
            <View style={styles.loaderCenter}>
              <ActivityIndicator color="#16a34a" size="large" />
              <Text style={{ marginTop: 10, color: "#94a3b8" }}>Loading Catalog...</Text>
            </View>
          ) : filteredProducts.length === 0 ? (
            <View style={styles.emptyCatalog}>
              <Icon name="package-variant-closed" size={44} color="#cbd5e1" />
              <Text style={[styles.emptyCatalogText, { color: darkMode ? theme.text : "#64748b" }]}>
                {products.length === 0 ? "No products registered in inventory" : "No items match your search"}
              </Text>
              <TouchableOpacity
                style={styles.emptyAddFoodBtn}
                onPress={() => navigation.navigate("Scan")}
              >
                <Text style={{ color: "#fff", fontWeight: "700" }}>+ Add Products / Restock</Text>
              </TouchableOpacity>
            </View>
          ) : (
            <FlatList
              data={filteredProducts}
              key={`shop-grid-${posGridColumns}`}
              keyExtractor={(item) => item.id}
              numColumns={posGridColumns}
              showsVerticalScrollIndicator={false}
              contentContainerStyle={{
                paddingHorizontal: 4,
                paddingTop: 4,
                paddingBottom: !isPosSplit && orderItems.length > 0 ? 92 : 24,
              }}
              renderItem={({ item }) => {
                const inOrder = orderItems.find((i) => i.id === item.id);
                const stockQty = Number(item.quantity ?? 10);
                const isOutOfStock = stockQty <= 0;
                const pricing = getEffectiveProductPrice(item);
                const effectivePrice = pricing.valid ? pricing.effectivePrice : Number(item.salesPrice || item.price || 0);

                return (
                  <View style={{ width: `${100 / posGridColumns}%`, padding: isPosSplit ? 5 : 4 }}>
                    <TouchableOpacity
                      style={[
                        styles.productCard,
                        { margin: 0, width: "100%" },
                        { backgroundColor: darkMode ? theme.card : "#ffffff" },
                        isOutOfStock && styles.productCardDisabled,
                        inOrder && styles.productCardInOrder,
                      ]}
                      onPress={() => addProductToOrder(item)}
                      activeOpacity={0.8}
                      disabled={isOutOfStock}
                    >
                    {/* Top Product Image with Stock badge */}
                    <View style={[styles.productImgContainer, { height: cardImgHeight }]}>
                      {item.imageUrl || item.image ? (
                        <Image
                          source={{ uri: item.imageUrl || item.image }}
                          style={styles.productImg}
                          resizeMode="cover"
                        />
                      ) : (
                        <Icon
                          name={
                            item.category === "Beverages"
                              ? "bottle-soda-outline"
                              : item.category === "Dairy"
                              ? "cup"
                              : "package-variant"
                          }
                          size={isPosSplit ? 36 : 30}
                          color="#6366f1"
                        />
                      )}
                      {/* Stock Badge Top-Left */}
                      <View
                        style={[
                          styles.stockBadge,
                          isOutOfStock
                            ? styles.stockBadgeOut
                            : stockQty <= 5
                            ? styles.stockBadgeLow
                            : styles.stockBadgeOk,
                        ]}
                      >
                        <Text
                          style={[
                            styles.stockBadgeText,
                            isOutOfStock
                              ? styles.stockBadgeTextOut
                              : stockQty <= 5
                              ? styles.stockBadgeTextLow
                              : styles.stockBadgeTextOk,
                          ]}
                        >
                          {isOutOfStock ? "Out of Stock" : `Stock: ${stockQty}`}
                        </Text>
                      </View>
                    </View>

                    {/* Product Info */}
                    <View style={[styles.productInfo, isPosSplit && { padding: 10 }]}>
                      <Text
                        style={[
                          styles.productTitle,
                          isPosSplit && { fontSize: 13.5 },
                          { color: darkMode ? theme.text : "#0f172a" },
                        ]}
                        numberOfLines={1}
                      >
                        {item.itemName || item.name}
                      </Text>
                      <Text style={styles.productCategory} numberOfLines={1}>
                        {item.category || "General"}
                      </Text>

                      {/* Bottom Row: Price + Green Cart Button */}
                      <View style={styles.productBottomRow}>
                        <View style={{ flex: 1, marginRight: 4, minWidth: 0 }}>
                          {pricing.valid && pricing.hasDiscount ? (
                            <View style={{ flexDirection: "row", alignItems: "center", flexWrap: "wrap", gap: 3 }}>
                              <Text style={styles.originalPriceStrikethrough}>
                                ₹{pricing.originalPrice.toFixed(0)}
                              </Text>
                              <Text
                                style={[
                                  styles.productPrice,
                                  isPosSplit && { fontSize: 14.5 },
                                  { color: darkMode ? theme.text : "#0f172a" },
                                ]}
                                numberOfLines={1}
                              >
                                ₹{effectivePrice.toFixed(2)}
                              </Text>
                            </View>
                          ) : (
                            <Text
                              style={[
                                styles.productPrice,
                                isPosSplit && { fontSize: 14.5 },
                                { color: darkMode ? theme.text : "#0f172a" },
                              ]}
                              numberOfLines={1}
                            >
                              ₹{effectivePrice.toFixed(2)}
                            </Text>
                          )}
                        </View>

                        {isOutOfStock ? (
                          <Text style={styles.soldOutText}>Sold Out</Text>
                        ) : inOrder ? (
                          <View style={styles.inOrderQtyTag}>
                            <Text style={styles.inOrderQtyText}>{inOrder.qty}</Text>
                          </View>
                        ) : (
                          <View style={[styles.addCartBtn, isPosSplit && { width: 32, height: 32 }]}>
                            <Icon name="cart-plus" size={16} color="#ffffff" />
                          </View>
                        )}
                      </View>
                    </View>
                    </TouchableOpacity>
                  </View>
                );
              }}
            />
          )}
        </View>

        {/* RIGHT DOCKED BILL PANEL (15" Touch POS & Large Landscape Terminals) */}
        {isPosSplit && (
          <View
            style={[
              styles.dockedBillPanel,
              {
                width: billPanelWidth,
                backgroundColor: darkMode ? theme.card : "#ffffff",
                borderLeftColor: darkMode ? "#334155" : "#e2e8f0",
              },
            ]}
          >
            <View style={[styles.dockedBillHeader, { borderBottomColor: darkMode ? "#334155" : "#e2e8f0" }]}>
              <View>
                <Text style={[styles.dockedBillTitle, { color: darkMode ? theme.text : "#0f172a" }]}>
                  Customer Bill
                </Text>
                <Text style={styles.cartItemsCountBadge}>
                  {orderItems.reduce((acc, i) => acc + (i.qty || 1), 0)} items in current bill
                </Text>
              </View>
              <View style={{ flexDirection: "row", gap: 6 }}>
                <TouchableOpacity
                  onPress={handleHoldOrder}
                  style={styles.cartActionOutlineBtn}
                  activeOpacity={0.8}
                >
                  <Icon name="pause-circle-outline" size={15} color="#d97706" style={{ marginRight: 3 }} />
                  <Text style={[styles.cartActionOutlineText, { color: "#d97706" }]}>Hold</Text>
                </TouchableOpacity>

                <TouchableOpacity
                  onPress={handleClearOrder}
                  style={[styles.cartActionOutlineBtn, { borderColor: "#ef4444" }]}
                  activeOpacity={0.8}
                >
                  <Icon name="trash-can-outline" size={15} color="#ef4444" style={{ marginRight: 3 }} />
                  <Text style={[styles.cartActionOutlineText, { color: "#ef4444" }]}>Clear</Text>
                </TouchableOpacity>
              </View>
            </View>

            <ScrollView
              style={{ flex: 1 }}
              contentContainerStyle={{ paddingHorizontal: 14, paddingVertical: 6 }}
              showsVerticalScrollIndicator={false}
            >
              {renderBillItemsContent(true)}
            </ScrollView>

            {renderBillSummaryBlock(true)}
          </View>
        )}
      </View>

      {/* 🛒 FLOATING BOTTOM CART BAR (Portrait & Compact Mobile Only) */}
      {!isPosSplit && orderItems.length > 0 && (
        <View style={styles.floatingCartContainer}>
          <TouchableOpacity
            style={styles.floatingCartBar}
            onPress={() => setShowCartModal(true)}
            activeOpacity={0.9}
          >
            <View style={styles.floatingCartLeft}>
              <Icon name="cart" size={22} color="#22c55e" />
              <Text style={styles.floatingCartTitle}>Current Bill</Text>
            </View>

            <View style={styles.floatingCartRight}>
              <View style={styles.floatingCartBadge}>
                <Text style={styles.floatingCartBadgeText}>
                  {orderItems.reduce((acc, i) => acc + (i.qty || 1), 0)} items
                </Text>
              </View>
              <Text style={styles.floatingCartAmount}>₹{total.toFixed(2)}</Text>
              <Icon name="chevron-right" size={20} color="#22c55e" style={{ marginLeft: 6 }} />
            </View>
          </TouchableOpacity>
        </View>
      )}

      {/* 🛍️ CART MODAL / BOTTOM DRAWER (Portrait / Mobile) */}
      <Modal visible={showCartModal && !isPosSplit} animationType="slide">
        <SafeAreaView style={[styles.cartModalSafeArea, { backgroundColor: darkMode ? theme.background : "#f8fafc" }]}>
          {/* Top Bar */}
          <View style={[styles.cartModalTopBar, { backgroundColor: darkMode ? theme.card : "#ffffff" }]}>
            <TouchableOpacity
              onPress={() => setShowCartModal(false)}
              style={styles.continueShoppingBtn}
              activeOpacity={0.7}
            >
              <Icon name="chevron-left" size={24} color="#16a34a" />
              <Text style={styles.continueShoppingText}>Back to Catalog</Text>
            </TouchableOpacity>
            <View style={{ marginTop: 8, flexDirection: "row", justifyContent: "space-between", alignItems: "center" }}>
              <Text style={[styles.shoppingCartTitle, isCompact && { fontSize: 19 }, { color: darkMode ? theme.text : "#0f172a" }]}>
                Customer Bill
              </Text>
              <View style={{ flexDirection: "row", gap: 8 }}>
                <TouchableOpacity
                  onPress={handleHoldOrder}
                  style={styles.cartActionOutlineBtn}
                  activeOpacity={0.8}
                >
                  <Icon name="pause-circle-outline" size={16} color="#d97706" style={{ marginRight: 4 }} />
                  <Text style={[styles.cartActionOutlineText, { color: "#d97706" }]}>Hold Bill</Text>
                </TouchableOpacity>

                <TouchableOpacity
                  onPress={handleClearOrder}
                  style={[styles.cartActionOutlineBtn, { borderColor: "#ef4444" }]}
                  activeOpacity={0.8}
                >
                  <Icon name="trash-can-outline" size={16} color="#ef4444" style={{ marginRight: 4 }} />
                  <Text style={[styles.cartActionOutlineText, { color: "#ef4444" }]}>Clear</Text>
                </TouchableOpacity>
              </View>
            </View>
          </View>

          <ScrollView contentContainerStyle={styles.cartModalScroll} showsVerticalScrollIndicator={false}>
            <View style={[styles.cartSectionBox, { backgroundColor: darkMode ? theme.card : "#ffffff" }]}>
              <View style={styles.cartSectionHeaderRow}>
                <Text style={[styles.cartSectionHeading, { color: darkMode ? theme.text : "#0f172a" }]}>
                  Items in Bill
                </Text>
                <Text style={styles.cartItemsCountBadge}>
                  {orderItems.reduce((acc, i) => acc + (i.qty || 1), 0)} items
                </Text>
              </View>

              {renderBillItemsContent(false)}
            </View>

            {orderItems.length > 0 && renderBillSummaryBlock(false)}
          </ScrollView>
        </SafeAreaView>
      </Modal>

      {/* 💳 CHECKOUT / PAYMENT MODAL */}
      <Modal visible={showCheckout} transparent animationType="slide">
        <View
          style={[
            styles.checkoutModalBg,
            (isTablet || isLandscape) && { justifyContent: "center", alignItems: "center", padding: 20 },
          ]}
        >
          <View
            style={[
              styles.checkoutSheet,
              (isTablet || isLandscape) && {
                width: "100%",
                maxWidth: modalMaxWidth || 540,
                borderRadius: 24,
                maxHeight: "90%",
              },
              { backgroundColor: darkMode ? theme.card : "#ffffff" },
            ]}
          >
            <ScrollView showsVerticalScrollIndicator={false} keyboardShouldPersistTaps="handled">
            <View style={styles.checkoutSheetHeader}>
              <View>
                <Text style={[styles.checkoutSheetTitle, { color: darkMode ? theme.text : "#0f172a" }]}>
                  Complete Payment
                </Text>
                <Text style={styles.checkoutSheetSub}>
                  Bill Total: ₹{payableTotal.toFixed(2)}
                  {appliedLoyaltyDiscount > 0 ? ` (Saved ₹${appliedLoyaltyDiscount.toFixed(0)} via pts)` : ""}
                </Text>
              </View>
              <TouchableOpacity onPress={() => setShowCheckout(false)} style={{ padding: 4 }}>
                <Icon name="close" size={24} color="#94a3b8" />
              </TouchableOpacity>
            </View>

            <BillingCustomerBar
              shopId={currentUser?.uid}
              selectedCustomer={selectedCustomer}
              onSelectCustomer={setSelectedCustomer}
              billTotal={total}
              crmConfig={crmConfig}
              redeemPoints={redeemPoints}
              onToggleRedeemPoints={setRedeemPoints}
              darkMode={darkMode}
              theme={theme}
            />

            {/* Payment Method Tabs */}
            <View style={styles.paymentMethodRow}>
              {cashEnabled && (
                <TouchableOpacity
                  style={[
                    styles.paymentMethodTab,
                    paymentMode === "CASH" && styles.paymentMethodTabActive,
                  ]}
                  onPress={() => setPaymentMode("CASH")}
                  activeOpacity={0.8}
                >
                  <Icon name="cash" size={22} color={paymentMode === "CASH" ? "#16a34a" : "#64748b"} />
                  <Text style={[styles.paymentMethodTabText, paymentMode === "CASH" && styles.paymentMethodTabTextActive]}>
                    Cash
                  </Text>
                </TouchableOpacity>
              )}

              {upiEnabled && (
                <TouchableOpacity
                  style={[
                    styles.paymentMethodTab,
                    paymentMode === "UPI" && styles.paymentMethodTabActive,
                  ]}
                  onPress={() => setPaymentMode("UPI")}
                  activeOpacity={0.8}
                >
                  <Icon name="qrcode-scan" size={20} color={paymentMode === "UPI" ? "#16a34a" : "#64748b"} />
                  <Text style={[styles.paymentMethodTabText, paymentMode === "UPI" && styles.paymentMethodTabTextActive]}>
                    UPI QR
                  </Text>
                </TouchableOpacity>
              )}

              {razorpayEnabled && (
                <TouchableOpacity
                  style={[
                    styles.paymentMethodTab,
                    paymentMode === "RAZORPAY" && styles.paymentMethodTabActive,
                  ]}
                  onPress={() => setPaymentMode("RAZORPAY")}
                  activeOpacity={0.8}
                >
                  <Icon name="credit-card-outline" size={20} color={paymentMode === "RAZORPAY" ? "#16a34a" : "#64748b"} />
                  <Text style={[styles.paymentMethodTabText, paymentMode === "RAZORPAY" && styles.paymentMethodTabTextActive]}>
                    Cards/Net
                  </Text>
                </TouchableOpacity>
              )}

              <TouchableOpacity
                style={[
                  styles.paymentMethodTab,
                  paymentMode === "CREDIT" && styles.paymentMethodTabActive,
                ]}
                onPress={() => setPaymentMode("CREDIT")}
                activeOpacity={0.8}
              >
                <Icon name="book-account-outline" size={20} color={paymentMode === "CREDIT" ? "#dc2626" : "#64748b"} />
                <Text
                  style={[
                    styles.paymentMethodTabText,
                    paymentMode === "CREDIT" && { color: "#dc2626" },
                  ]}
                >
                  Khata
                </Text>
              </TouchableOpacity>
            </View>

            {/* CASH PAYMENT UI */}
            {paymentMode === "CASH" && (
              <View style={styles.cashPaymentArea}>
                <Text style={[styles.inputLabel, { color: darkMode ? theme.text : "#334155" }]}>
                  Cash Received (₹)
                </Text>
                <TextInput
                  value={cashTendered}
                  onChangeText={setCashTendered}
                  keyboardType="numeric"
                  placeholder="Enter cash received"
                  placeholderTextColor="#94a3b8"
                  style={[styles.cashInput, { color: darkMode ? theme.text : "#0f172a" }]}
                />

                {/* Quick Cash Buttons */}
                <View style={styles.quickCashRow}>
                  {[Math.ceil(payableTotal), Math.ceil(payableTotal / 50) * 50, Math.ceil(payableTotal / 100) * 100, Math.ceil(payableTotal / 500) * 500].map(
                    (val, idx) => (
                      <TouchableOpacity
                        key={idx}
                        style={styles.quickCashBtn}
                        onPress={() => setCashTendered(String(val))}
                      >
                        <Text style={styles.quickCashBtnText}>₹{val}</Text>
                      </TouchableOpacity>
                    )
                  )}
                </View>

                {Number(cashTendered) > payableTotal && (
                  <View style={styles.changeDueBox}>
                    <Text style={styles.changeDueLabel}>Change Due to Customer:</Text>
                    <Text style={styles.changeDueAmount}>₹{(Number(cashTendered) - payableTotal).toFixed(2)}</Text>
                  </View>
                )}

                <TouchableOpacity
                  style={[styles.completeSaleBtn, isFinalizing && { opacity: 0.7 }]}
                  onPress={() => finalizeSale("CASH")}
                  disabled={isFinalizing}
                  activeOpacity={0.85}
                >
                  {isFinalizing ? (
                    <ActivityIndicator color="#fff" />
                  ) : (
                    <>
                      <Icon name="check-circle" size={20} color="#fff" style={{ marginRight: 8 }} />
                      <Text style={styles.completeSaleBtnText}>Complete Cash Sale</Text>
                    </>
                  )}
                </TouchableOpacity>
              </View>
            )}

            {/* KHATA / CREDIT PAYMENT UI */}
            {paymentMode === "CREDIT" && (
              <View style={styles.razorpayArea}>
                <Text style={styles.razorpayInstructions}>
                  {selectedCustomer?.phone
                    ? `Add ₹${payableTotal.toFixed(2)} to ${selectedCustomer.name}'s Khata ledger (Current Due: ₹${Number(selectedCustomer.creditBalance || 0).toFixed(2)}).`
                    : "Please attach a customer above before completing a Khata / Credit sale."}
                </Text>
                <TouchableOpacity
                  style={[
                    styles.completeSaleBtn,
                    { backgroundColor: selectedCustomer?.phone ? "#dc2626" : "#94a3b8" },
                    isFinalizing && { opacity: 0.7 },
                  ]}
                  onPress={() => finalizeSale("KHATA_CREDIT")}
                  disabled={isFinalizing || !selectedCustomer?.phone}
                  activeOpacity={0.85}
                >
                  {isFinalizing ? (
                    <ActivityIndicator color="#fff" />
                  ) : (
                    <>
                      <Icon name="book-check-outline" size={20} color="#fff" style={{ marginRight: 8 }} />
                      <Text style={styles.completeSaleBtnText}>Add ₹{payableTotal.toFixed(2)} to Khata</Text>
                    </>
                  )}
                </TouchableOpacity>
              </View>
            )}

            {/* UPI PAYMENT UI */}
            {paymentMode === "UPI" && (
              <View style={styles.upiPaymentArea}>
                <Text style={styles.upiInstructions}>
                  Scan the UPI QR code using PhonePe, Google Pay, or Paytm.
                </Text>
                <TouchableOpacity
                  style={[styles.completeSaleBtn, { backgroundColor: "#6366f1" }]}
                  onPress={initiateUpiPayment}
                  activeOpacity={0.85}
                >
                  <Icon name="qrcode-scan" size={20} color="#fff" style={{ marginRight: 8 }} />
                  <Text style={styles.completeSaleBtnText}>Open UPI QR & Auto-Detect</Text>
                </TouchableOpacity>
              </View>
            )}

            {/* RAZORPAY PAYMENT UI */}
            {paymentMode === "RAZORPAY" && (
              <View style={styles.razorpayArea}>
                <Text style={styles.razorpayInstructions}>
                  Accept credit/debit cards, NetBanking, and wallets via Razorpay.
                </Text>
                <TouchableOpacity
                  style={[styles.completeSaleBtn, { backgroundColor: "#0284c7" }]}
                  onPress={handleRazorpay}
                  activeOpacity={0.85}
                >
                  <Icon name="credit-card-check" size={20} color="#fff" style={{ marginRight: 8 }} />
                  <Text style={styles.completeSaleBtnText}>Launch Razorpay</Text>
                </TouchableOpacity>
              </View>
            )}
            </ScrollView>
          </View>
        </View>
      </Modal>

      {/* ⚡ AUTOMATIC UPI PAYMENT MODAL WITH RADAR PULSE */}
      <Modal visible={showUpiModal} transparent animationType="fade" onRequestClose={handleCancelUpiModal}>
        <View style={styles.upiModalBg}>
          <View style={[styles.upiModalCard, { backgroundColor: darkMode ? theme.card : "#ffffff" }]}>
            {/* Header */}
            <View style={styles.upiModalHeader}>
              <View>
                <Text style={[styles.upiModalTitle, { color: darkMode ? theme.text : "#0f172a" }]}>
                  Scan to Pay
                </Text>
                <Text style={styles.upiModalSub}>{shopName}</Text>
              </View>
              <TouchableOpacity onPress={handleCancelUpiModal} style={{ padding: 4 }}>
                <Icon name="close" size={22} color="#94a3b8" />
              </TouchableOpacity>
            </View>

            {/* Amount Banner */}
            <View style={styles.upiAmountBadge}>
              <Text style={styles.upiAmountLabel}>TOTAL AMOUNT</Text>
              <Text style={styles.upiAmountVal}>₹{payableTotal.toFixed(2)}</Text>
            </View>

            {/* QR Code with animated radar */}
            <View style={styles.qrContainerBox}>
              {upiStatus === "WAITING_FOR_PAYMENT" && (
                <Animated.View
                  style={[
                    styles.radarPulseCircle,
                    {
                      transform: [{ scale: pulseRadarAnim }],
                      opacity: pulseRadarAnim.interpolate({
                        inputRange: [1, 1.14],
                        outputRange: [0.6, 0.1],
                      }),
                    },
                  ]}
                />
              )}

              <View style={styles.qrInnerWhite}>
                {currentQrMode === "custom" && savedSettingsQr ? (
                  <Image source={{ uri: savedSettingsQr }} style={{ width: 190, height: 190 }} resizeMode="contain" />
                ) : shopUpiId ? (
                  <TouchableOpacity
                    activeOpacity={0.9}
                    onLongPress={() => upiAutoDetectService.simulateTestPayment(payableTotal, "Google Pay")}
                    delayLongPress={1200}
                  >
                    <QRCode
                      value={`upi://pay?pa=${shopUpiId}&pn=${encodeURIComponent(shopName)}&am=${payableTotal.toFixed(2)}&cu=INR&tn=${encodeURIComponent("Shop Bill")}`}
                      size={190}
                    />
                  </TouchableOpacity>
                ) : (
                  <View style={{ width: 190, height: 190, justifyContent: "center", alignItems: "center" }}>
                    <Icon name="qrcode-remove" size={48} color="#94a3b8" />
                    <Text style={{ fontSize: 11, color: "#94a3b8", textAlign: "center", marginTop: 8 }}>
                      No UPI ID configured in Settings
                    </Text>
                  </View>
                )}
              </View>

              {/* Success Checkmark Animation */}
              {upiStatus === "SUCCESS" && (
                <Animated.View
                  style={[
                    styles.upiSuccessCheckmarkOverlay,
                    { transform: [{ scale: checkmarkScaleAnim }] },
                  ]}
                >
                  <View style={styles.upiSuccessCircle}>
                    <Icon name="check-bold" size={48} color="#ffffff" />
                  </View>
                  <Text style={styles.upiSuccessText}>Payment Received!</Text>
                </Animated.View>
              )}
            </View>

            {/* UPI ID display with Copy */}
            {shopUpiId ? (
              <View style={styles.upiIdRow}>
                <Text style={styles.upiIdText} numberOfLines={1}>
                  UPI: {shopUpiId}
                </Text>
              </View>
            ) : null}

            {/* Status indicator */}
            <View style={styles.upiLiveDetectionRow}>
              <View
                style={[
                  styles.upiStatusDot,
                  { backgroundColor: upiStatus === "SUCCESS" ? "#16a34a" : "#f59e0b" },
                ]}
              />
              <Text style={styles.upiLiveDetectionText}>
                {upiStatus === "SUCCESS"
                  ? "Verified! Generating invoice..."
                  : "Waiting for payment... (auto-detected)"}
              </Text>
            </View>

            {/* Manual fallback button */}
            <TouchableOpacity
              style={styles.manualPaidFallbackBtn}
              onPress={() => finalizeSale("UPI_MANUAL")}
              activeOpacity={0.8}
            >
              <Text style={styles.manualPaidFallbackText}>Mark Paid Manually</Text>
            </TouchableOpacity>
          </View>
        </View>
      </Modal>

      {/* 🧾 THERMAL RECEIPT MODAL */}
      <Modal visible={showReceiptModal} animationType="slide">
        <SafeAreaView style={[styles.receiptModalSafeArea, { backgroundColor: darkMode ? theme.background : "#f8fafc" }]}>
          <View style={[(isTablet || isLandscape) && { maxWidth: 580, width: "100%", alignSelf: "center", flex: 1 }, !(isTablet || isLandscape) && { flex: 1 }]}>
          <View style={styles.receiptTopHeader}>
            <Text style={[styles.receiptHeaderTitle, { color: darkMode ? theme.text : "#0f172a" }]}>
              Sale Complete
            </Text>
            <TouchableOpacity
              onPress={() => {
                setShowReceiptModal(false);
                setReceiptBill([]);
                setReceiptTotal(0);
              }}
              style={styles.receiptCloseBtn}
            >
              <Icon name="close" size={22} color="#64748b" />
            </TouchableOpacity>
          </View>

          {/* Receipt Preview */}
          <View style={styles.receiptCardPreview}>
            <ScrollView showsVerticalScrollIndicator={false} contentContainerStyle={{ padding: 16 }}>
              <View style={{ alignItems: "center", marginBottom: 12 }}>
                <Text style={{ fontSize: 18, fontWeight: "900", color: "#000" }}>{shopName}</Text>
                {shopAddress ? <Text style={{ fontSize: 11, color: "#475569" }}>{shopAddress}</Text> : null}
                {shopPhone ? <Text style={{ fontSize: 11, color: "#475569" }}>Phone: {shopPhone}</Text> : null}
                {gstEnabled && gstNumber ? <Text style={{ fontSize: 11, color: "#475569" }}>GST: {gstNumber}</Text> : null}
                <Text style={{ fontSize: 11, color: "#64748b", marginTop: 4 }}>
                  Bill: {currentBillNo} • Date: {currentBillDate}
                </Text>
              </View>

              <View style={{ borderTopWidth: 1, borderTopColor: "#000", borderStyle: "dashed", marginVertical: 8 }} />

              {/* Items List */}
              {receiptBill.map((item, idx) => {
                const p = Number(item.salesPrice || item.price || 0);
                return (
                  <View key={idx} style={{ flexDirection: "row", justifyContent: "space-between", marginVertical: 3 }}>
                    <Text style={{ fontSize: 12, fontWeight: "700", color: "#000", flex: 1 }} numberOfLines={1}>
                      {item.itemName || item.name}
                    </Text>
                    <Text style={{ fontSize: 12, color: "#000", minWidth: 40, textAlign: "center" }}>
                      {item.qty}x
                    </Text>
                    <Text style={{ fontSize: 12, fontWeight: "700", color: "#000", minWidth: 60, textAlign: "right" }}>
                      ₹{(p * item.qty).toFixed(2)}
                    </Text>
                  </View>
                );
              })}

              <View style={{ borderTopWidth: 1, borderTopColor: "#000", borderStyle: "dashed", marginVertical: 8 }} />

              {/* Total Row */}
              <View style={{ flexDirection: "row", justifyContent: "space-between", alignItems: "center" }}>
                <Text style={{ fontSize: 16, fontWeight: "900", color: "#000" }}>TOTAL:</Text>
                <Text style={{ fontSize: 20, fontWeight: "900", color: "#16a34a" }}>
                  ₹{receiptTotal.toFixed(2)}
                </Text>
              </View>

              {receiptCustomerMeta?.customer && (
                <View style={{ marginTop: 12, padding: 10, borderRadius: 8, backgroundColor: "#f8fafc", borderWidth: 1, borderColor: "#e2e8f0" }}>
                  <Text style={{ fontSize: 12, fontWeight: "700", color: "#0f172a" }}>
                    Customer: {receiptCustomerMeta.customer.name} ({receiptCustomerMeta.customer.phone})
                  </Text>
                  {receiptCustomerMeta.discountAmount > 0 && (
                    <Text style={{ fontSize: 11, color: "#16a34a", marginTop: 2 }}>
                      Loyalty Redeemed: -{receiptCustomerMeta.redeemedPoints} pts (-₹{receiptCustomerMeta.discountAmount.toFixed(2)})
                    </Text>
                  )}
                  {receiptCustomerMeta.earnedPoints > 0 && (
                    <Text style={{ fontSize: 11, color: "#4f46e5", marginTop: 2 }}>
                      Points Earned: +{receiptCustomerMeta.earnedPoints} pts (Balance: {receiptCustomerMeta.customer.loyaltyPoints} pts)
                    </Text>
                  )}
                  {receiptCustomerMeta.creditBalance > 0 && (
                    <Text style={{ fontSize: 11, color: "#dc2626", marginTop: 2 }}>
                      Pending Khata Balance: ₹{Number(receiptCustomerMeta.creditBalance).toFixed(2)}
                    </Text>
                  )}
                </View>
              )}

              <Text style={{ fontSize: 11, color: "#64748b", textAlign: "center", marginTop: 16 }}>
                {receiptFooter}
              </Text>
            </ScrollView>
          </View>

          {/* Bottom Action Buttons */}
          <View style={styles.receiptBottomActions}>
            {receiptCustomerMeta?.customer?.phone && (
              <TouchableOpacity
                style={[styles.printReceiptBtn, { backgroundColor: "#16a34a", marginBottom: 8 }]}
                onPress={() => {
                  const msg = buildWhatsAppBillMessage({
                    shopName,
                    customerName: receiptCustomerMeta.customer.name,
                    billNo: currentBillNo,
                    total: receiptTotal,
                    paymentMode: receiptCustomerMeta.paymentMode,
                    earnedPoints: receiptCustomerMeta.earnedPoints,
                    totalPoints: receiptCustomerMeta.customer.loyaltyPoints,
                    creditBalance: receiptCustomerMeta.creditBalance,
                  });
                  openWhatsAppMessage(receiptCustomerMeta.customer.phone, msg).catch((e) =>
                    Alert.alert("WhatsApp Error", e.message)
                  );
                }}
                activeOpacity={0.85}
              >
                <Icon name="whatsapp" size={20} color="#fff" style={{ marginRight: 8 }} />
                <Text style={styles.printReceiptBtnText}>Share Bill on WhatsApp</Text>
              </TouchableOpacity>
            )}

            <TouchableOpacity
              style={styles.printReceiptBtn}
              onPress={() => triggerThermalPrint(currentBillNo, currentBillDate)}
              activeOpacity={0.85}
            >
              <Icon name="printer" size={20} color="#fff" style={{ marginRight: 8 }} />
              <Text style={styles.printReceiptBtnText}>🖨 Print Receipt</Text>
            </TouchableOpacity>

            <TouchableOpacity
              style={styles.doneNewBillBtn}
              onPress={() => {
                setShowReceiptModal(false);
                setReceiptBill([]);
                setReceiptTotal(0);
              }}
              activeOpacity={0.85}
            >
              <Text style={styles.doneNewBillBtnText}>+ New Customer Bill</Text>
            </TouchableOpacity>
          </View>
          </View>
        </SafeAreaView>
      </Modal>

      {/* ⏸️ HOLD ORDER MODAL */}
      <Modal visible={showHoldModal} transparent animationType="fade">
        <View style={styles.holdModalBg}>
          <View style={[styles.holdModalCard, { backgroundColor: darkMode ? theme.card : "#ffffff" }]}>
            <Text style={[styles.holdModalTitle, { color: darkMode ? theme.text : "#0f172a" }]}>
              Hold Customer Bill
            </Text>
            <Text style={styles.holdModalSub}>
              Enter a name or identifier for this held bill.
            </Text>
            <TextInput
              value={holdCustomerName}
              onChangeText={setHoldCustomerName}
              placeholder="e.g. Counter 2 / Customer"
              placeholderTextColor="#94a3b8"
              style={[styles.holdInput, { color: darkMode ? theme.text : "#0f172a" }]}
            />
            <View style={styles.holdBtnRow}>
              <TouchableOpacity
                style={styles.holdCancelBtn}
                onPress={() => setShowHoldModal(false)}
              >
                <Text style={styles.holdCancelBtnText}>Cancel</Text>
              </TouchableOpacity>
              <TouchableOpacity
                style={styles.holdConfirmBtn}
                onPress={confirmHoldOrder}
              >
                <Text style={styles.holdConfirmBtnText}>Hold Bill</Text>
              </TouchableOpacity>
            </View>
          </View>
        </View>
      </Modal>

      {/* 📜 RESUME HELD ORDERS MODAL */}
      <Modal visible={showResumeModal} transparent animationType="slide">
        <View
          style={[
            styles.resumeModalBg,
            (isTablet || isLandscape) && { justifyContent: "center", alignItems: "center", padding: 20 },
          ]}
        >
          <View
            style={[
              styles.resumeModalSheet,
              (isTablet || isLandscape) && {
                width: "100%",
                maxWidth: modalMaxWidth || 520,
                borderRadius: 24,
                maxHeight: "86%",
              },
              { backgroundColor: darkMode ? theme.card : "#ffffff" },
            ]}
          >
            <View style={styles.resumeModalHeader}>
              <Text style={[styles.resumeModalTitle, { color: darkMode ? theme.text : "#0f172a" }]}>
                Held Bills ({heldOrders.length})
              </Text>
              <TouchableOpacity onPress={() => setShowResumeModal(false)} style={{ padding: 4 }}>
                <Icon name="close" size={24} color="#94a3b8" />
              </TouchableOpacity>
            </View>

            {heldOrders.length === 0 ? (
              <View style={{ alignItems: "center", paddingVertical: 40 }}>
                <Icon name="pause-circle-outline" size={48} color="#cbd5e1" />
                <Text style={{ fontSize: 13, color: "#64748b", marginTop: 8 }}>
                  No held bills found
                </Text>
              </View>
            ) : (
              <ScrollView showsVerticalScrollIndicator={false} contentContainerStyle={{ padding: 12 }}>
                {heldOrders.map((held) => (
                  <View key={held.id} style={styles.heldOrderCard}>
                    <View style={{ flex: 1 }}>
                      <Text style={[styles.heldCustomerName, { color: darkMode ? theme.text : "#0f172a" }]}>
                        {held.customerName}
                      </Text>
                      <Text style={styles.heldOrderMeta}>
                        {held.items?.length || 0} items • Held at {held.heldAt || "recently"}
                      </Text>
                      <Text style={styles.heldOrderTotal}>₹{Number(held.total || 0).toFixed(2)}</Text>
                    </View>

                    <View style={{ flexDirection: "row", gap: 8 }}>
                      <TouchableOpacity
                        style={styles.resumeBtn}
                        onPress={() => resumeOrder(held)}
                      >
                        <Text style={styles.resumeBtnText}>Resume</Text>
                      </TouchableOpacity>
                      <TouchableOpacity
                        style={styles.deleteHeldBtn}
                        onPress={() => deleteHeldOrder(held.id)}
                      >
                        <Icon name="trash-can-outline" size={18} color="#ef4444" />
                      </TouchableOpacity>
                    </View>
                  </View>
                ))}
              </ScrollView>
            )}
          </View>
        </View>
      </Modal>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
  },
  header: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
    paddingHorizontal: 12,
    paddingTop: (Platform.OS === "android" ? StatusBar.currentHeight || 24 : 0) + 10,
    paddingBottom: 10,
    borderBottomWidth: 1,
    borderBottomColor: "#e2e8f0",
  },
  headerLeft: {
    flexDirection: "row",
    alignItems: "center",
    flex: 1,
  },
  backBtn: {
    padding: 6,
    marginRight: 8,
  },
  headerShopName: {
    fontSize: 17,
    fontWeight: "800",
    letterSpacing: -0.3,
  },
  headerSub: {
    fontSize: 11,
    color: "#64748b",
    fontWeight: "500",
  },
  headerRight: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
  },
  headerIconBtn: {
    width: 36,
    height: 36,
    borderRadius: 10,
    backgroundColor: "#f1f5f9",
    justifyContent: "center",
    alignItems: "center",
    position: "relative",
  },
  headerIconBtnCompact: {
    width: 32,
    height: 32,
    borderRadius: 9,
  },
  dockedBillPanel: {
    borderLeftWidth: 1,
    height: "100%",
  },
  dockedBillHeader: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
    paddingHorizontal: 14,
    paddingVertical: 12,
    borderBottomWidth: 1,
  },
  dockedBillTitle: {
    fontSize: 17,
    fontWeight: "800",
    letterSpacing: -0.2,
  },
  badge: {
    position: "absolute",
    top: -3,
    right: -3,
    backgroundColor: "#ef4444",
    borderRadius: 8,
    minWidth: 16,
    height: 16,
    justifyContent: "center",
    alignItems: "center",
    paddingHorizontal: 3,
  },
  badgeText: {
    color: "#fff",
    fontSize: 9,
    fontWeight: "800",
  },

  /* Compact Top Search Bar */
  compactSearchBarSection: {
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderBottomWidth: 1,
    borderBottomColor: "#e2e8f0",
  },
  compactSearchBar: {
    flexDirection: "row",
    alignItems: "center",
    backgroundColor: "#f8fafc",
    borderRadius: 10,
    paddingHorizontal: 10,
    borderWidth: 1,
    borderColor: "#e2e8f0",
    height: 38,
  },
  compactSearchInput: {
    flex: 1,
    fontSize: 13,
    height: 36,
    paddingVertical: 0,
  },

  /* MAIN SPLIT LAYOUT (Left Categories + Right Foods) */
  mainSplitBody: {
    flex: 1,
    flexDirection: "row",
  },

  /* LEFT COLUMN: CATEGORIES SIDEBAR */
  categorySidebar: {
    width: 88,
    borderRightWidth: 1,
    borderRightColor: "#e2e8f0",
    paddingTop: 8,
    alignItems: "center",
  },
  categorySidebarHeader: {
    fontSize: 10,
    fontWeight: "800",
    textTransform: "uppercase",
    letterSpacing: 0.4,
    marginBottom: 8,
  },
  categorySidebarScroll: {
    paddingBottom: 70,
    alignItems: "center",
    width: 88,
  },
  allCategoryPillBtn: {
    width: 74,
    paddingVertical: 7,
    borderRadius: 10,
    alignItems: "center",
    justifyContent: "center",
    marginBottom: 12,
    borderWidth: 1,
    borderColor: "#e2e8f0",
  },
  allCategoryPillBtnActive: {
    backgroundColor: "#16a34a",
    borderColor: "#16a34a",
  },
  allCategoryPillText: {
    fontSize: 11,
    fontWeight: "700",
  },
  allCategoryPillTextActive: {
    color: "#ffffff",
    fontWeight: "800",
  },
  categorySidebarItem: {
    width: 74,
    alignItems: "center",
    marginBottom: 12,
  },
  categorySidebarItemActive: {},
  categoryAvatarCircle: {
    width: 48,
    height: 48,
    borderRadius: 24,
    justifyContent: "center",
    alignItems: "center",
    borderWidth: 1,
    borderColor: "#e2e8f0",
    overflow: "hidden",
    shadowColor: "#000",
    shadowOffset: { width: 0, height: 1 },
    shadowOpacity: 0.08,
    shadowRadius: 2,
    elevation: 2,
  },
  categoryAvatarCircleActive: {
    borderColor: "#16a34a",
    borderWidth: 2.5,
  },
  categoryAvatarImg: {
    width: "100%",
    height: "100%",
  },
  categorySidebarItemText: {
    fontSize: 10,
    fontWeight: "600",
    textAlign: "center",
    marginTop: 4,
    lineHeight: 13,
  },
  categorySidebarItemTextActive: {
    fontWeight: "800",
  },

  /* RIGHT COLUMN: PRODUCT CATALOG GRID */
  foodsCatalogArea: {
    flex: 1,
    paddingHorizontal: 8,
    paddingTop: 8,
  },
  catalogHeaderBanner: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
    paddingHorizontal: 4,
    marginBottom: 8,
  },
  catalogCategoryName: {
    fontSize: 16,
    fontWeight: "800",
    letterSpacing: -0.2,
  },
  catalogItemCountSub: {
    fontSize: 11,
    color: "#64748b",
    marginTop: 1,
  },
  loaderCenter: {
    flex: 1,
    justifyContent: "center",
    alignItems: "center",
  },
  emptyCatalog: {
    alignItems: "center",
    justifyContent: "center",
    paddingVertical: 50,
  },
  emptyCatalogText: {
    fontSize: 13,
    fontWeight: "600",
    marginTop: 10,
    textAlign: "center",
  },
  emptyAddFoodBtn: {
    marginTop: 12,
    backgroundColor: "#16a34a",
    paddingHorizontal: 16,
    paddingVertical: 8,
    borderRadius: 10,
  },

  /* Product Card (Matching Image 2) */
  productCard: {
    flex: 1,
    margin: 4,
    borderRadius: 14,
    borderWidth: 1,
    borderColor: "#e2e8f0",
    shadowColor: "#000",
    shadowOffset: { width: 0, height: 1 },
    shadowOpacity: 0.06,
    shadowRadius: 3,
    elevation: 2,
    overflow: "hidden",
  },
  productCardDisabled: {
    opacity: 0.5,
  },
  productCardInOrder: {
    borderColor: "#16a34a",
    borderWidth: 1.5,
  },
  productImgContainer: {
    height: 82,
    backgroundColor: "#f8fafc",
    justifyContent: "center",
    alignItems: "center",
    position: "relative",
    overflow: "hidden",
  },
  productImg: {
    width: "100%",
    height: "100%",
  },
  stockBadge: {
    position: "absolute",
    top: 5,
    left: 5,
    borderRadius: 4,
    paddingHorizontal: 4,
    paddingVertical: 2,
  },
  stockBadgeOk: {
    backgroundColor: "rgba(22, 163, 74, 0.14)",
  },
  stockBadgeLow: {
    backgroundColor: "#ffedd5",
  },
  stockBadgeOut: {
    backgroundColor: "#fee2e2",
  },
  stockBadgeText: {
    fontSize: 8,
    fontWeight: "800",
  },
  stockBadgeTextOk: {
    color: "#16a34a",
  },
  stockBadgeTextLow: {
    color: "#ea580c",
  },
  stockBadgeTextOut: {
    color: "#dc2626",
  },
  productInfo: {
    padding: 8,
  },
  productTitle: {
    fontSize: 12,
    fontWeight: "700",
  },
  productCategory: {
    fontSize: 10,
    color: "#64748b",
    marginTop: 1,
  },
  productBottomRow: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
    marginTop: 6,
  },
  productPrice: {
    fontSize: 13,
    fontWeight: "800",
  },
  originalPriceStrikethrough: {
    fontSize: 10,
    color: "#94a3b8",
    textDecorationLine: "line-through",
  },
  soldOutText: {
    fontSize: 10,
    color: "#ef4444",
    fontWeight: "700",
  },
  inOrderQtyTag: {
    backgroundColor: "#16a34a",
    borderRadius: 8,
    paddingHorizontal: 7,
    paddingVertical: 2,
  },
  inOrderQtyText: {
    color: "#fff",
    fontSize: 11,
    fontWeight: "800",
  },
  addCartBtn: {
    backgroundColor: "#16a34a",
    width: 28,
    height: 28,
    borderRadius: 8,
    justifyContent: "center",
    alignItems: "center",
  },

  /* 🛒 FLOATING BOTTOM CART BAR */
  floatingCartContainer: {
    position: "absolute",
    bottom: 12,
    left: 12,
    right: 12,
    zIndex: 999,
  },
  floatingCartBar: {
    backgroundColor: "#18181b",
    borderRadius: 16,
    paddingVertical: 12,
    paddingHorizontal: 16,
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
    borderWidth: 1.5,
    borderColor: "rgba(34, 197, 94, 0.35)",
    shadowColor: "#000",
    shadowOffset: { width: 0, height: 6 },
    shadowOpacity: 0.35,
    shadowRadius: 10,
    elevation: 10,
  },
  floatingCartLeft: {
    flexDirection: "row",
    alignItems: "center",
  },
  floatingCartTitle: {
    color: "#ffffff",
    fontSize: 15,
    fontWeight: "800",
    marginLeft: 8,
  },
  floatingCartRight: {
    flexDirection: "row",
    alignItems: "center",
  },
  floatingCartBadge: {
    backgroundColor: "#22c55e",
    borderRadius: 10,
    paddingHorizontal: 7,
    paddingVertical: 1,
    marginRight: 8,
  },
  floatingCartBadgeText: {
    color: "#000000",
    fontSize: 12,
    fontWeight: "900",
  },
  floatingCartAmount: {
    color: "#22c55e",
    fontSize: 16,
    fontWeight: "900",
  },

  /* CART MODAL */
  cartModalSafeArea: {
    flex: 1,
  },
  cartModalTopBar: {
    paddingHorizontal: 16,
    paddingTop: (Platform.OS === "android" ? StatusBar.currentHeight || 24 : 0) + 10,
    paddingBottom: 12,
    borderBottomWidth: 1,
    borderBottomColor: "#e2e8f0",
  },
  continueShoppingBtn: {
    flexDirection: "row",
    alignItems: "center",
  },
  continueShoppingText: {
    color: "#16a34a",
    fontSize: 13,
    fontWeight: "700",
  },
  shoppingCartTitle: {
    fontSize: 22,
    fontWeight: "800",
    letterSpacing: -0.3,
  },
  cartActionOutlineBtn: {
    flexDirection: "row",
    alignItems: "center",
    paddingHorizontal: 8,
    paddingVertical: 4,
    borderRadius: 8,
    borderWidth: 1,
    borderColor: "#d97706",
  },
  cartActionOutlineText: {
    fontSize: 11,
    fontWeight: "700",
  },
  cartModalScroll: {
    padding: 14,
    paddingBottom: 40,
  },
  cartSectionBox: {
    borderRadius: 16,
    padding: 14,
    borderWidth: 1,
    borderColor: "#e2e8f0",
    shadowColor: "#000",
    shadowOffset: { width: 0, height: 1 },
    shadowOpacity: 0.05,
    shadowRadius: 3,
    elevation: 2,
    marginBottom: 14,
  },
  cartSectionHeaderRow: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
    paddingBottom: 10,
    borderBottomWidth: 1,
    borderBottomColor: "#f1f5f9",
  },
  cartSectionHeading: {
    fontSize: 15,
    fontWeight: "800",
  },
  cartItemsCountBadge: {
    fontSize: 12,
    color: "#64748b",
    fontWeight: "600",
  },
  emptyCartBoxModal: {
    alignItems: "center",
    paddingVertical: 36,
  },
  emptyCartTitleModal: {
    fontSize: 14,
    fontWeight: "700",
    color: "#64748b",
    marginTop: 8,
  },
  emptyCartSubModal: {
    fontSize: 11,
    color: "#94a3b8",
    marginTop: 2,
  },
  cartProductRow: {
    flexDirection: "row",
    alignItems: "center",
    paddingVertical: 12,
    borderBottomWidth: 1,
    borderBottomColor: "#f1f5f9",
  },
  cartItemThumb: {
    width: 44,
    height: 44,
    borderRadius: 10,
    backgroundColor: "#f1f5f9",
    justifyContent: "center",
    alignItems: "center",
    overflow: "hidden",
  },
  cartItemThumbImg: {
    width: "100%",
    height: "100%",
  },
  cartProductName: {
    fontSize: 13,
    fontWeight: "700",
  },
  cartProductPrice: {
    fontSize: 11,
    color: "#64748b",
    marginTop: 2,
  },
  cartStepperBox: {
    flexDirection: "row",
    alignItems: "center",
    borderWidth: 1,
    borderColor: "#e2e8f0",
    borderRadius: 8,
    paddingHorizontal: 4,
    paddingVertical: 2,
    backgroundColor: "#f8fafc",
  },
  cartStepperBtn: {
    padding: 4,
  },
  cartStepperText: {
    fontSize: 12,
    fontWeight: "700",
    minWidth: 20,
    textAlign: "center",
  },
  cartLineTotal: {
    fontSize: 13,
    fontWeight: "800",
    minWidth: 60,
    textAlign: "right",
    marginLeft: 8,
  },
  cartTrashBtn: {
    padding: 6,
    marginLeft: 4,
  },

  /* Order Summary Card */
  orderSummaryCard: {
    borderRadius: 16,
    padding: 16,
    borderWidth: 1,
    borderColor: "#e2e8f0",
    shadowColor: "#000",
    shadowOffset: { width: 0, height: 1 },
    shadowOpacity: 0.05,
    shadowRadius: 3,
    elevation: 2,
  },
  orderSummaryTitle: {
    fontSize: 16,
    fontWeight: "800",
    marginBottom: 12,
  },
  summaryLineRow: {
    flexDirection: "row",
    justifyContent: "space-between",
    marginBottom: 8,
  },
  summaryLineLabel: {
    fontSize: 13,
    color: "#64748b",
  },
  summaryLineVal: {
    fontSize: 13,
    fontWeight: "600",
  },
  summaryDivider: {
    borderTopWidth: 1,
    borderTopColor: "#f1f5f9",
    marginVertical: 8,
  },
  summaryTotalRow: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
    marginBottom: 16,
  },
  summaryTotalLabel: {
    fontSize: 15,
    fontWeight: "800",
  },
  summaryTotalAmount: {
    fontSize: 22,
    fontWeight: "900",
    color: "#16a34a",
  },
  checkoutProceedBtn: {
    backgroundColor: "#16a34a",
    paddingVertical: 14,
    borderRadius: 12,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
  },
  checkoutProceedBtnText: {
    color: "#ffffff",
    fontSize: 14,
    fontWeight: "800",
  },

  /* CHECKOUT SHEET */
  checkoutModalBg: {
    flex: 1,
    backgroundColor: "rgba(0,0,0,0.5)",
    justifyContent: "flex-end",
  },
  checkoutSheet: {
    borderTopLeftRadius: 24,
    borderTopRightRadius: 24,
    padding: 20,
    paddingBottom: Platform.OS === "android" ? 24 : 36,
  },
  checkoutSheetHeader: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
    marginBottom: 16,
  },
  checkoutSheetTitle: {
    fontSize: 18,
    fontWeight: "800",
  },
  checkoutSheetSub: {
    fontSize: 12,
    color: "#64748b",
    marginTop: 2,
  },
  paymentMethodRow: {
    flexDirection: "row",
    gap: 10,
    marginBottom: 16,
  },
  paymentMethodTab: {
    flex: 1,
    paddingVertical: 12,
    borderRadius: 12,
    borderWidth: 1.5,
    borderColor: "#e2e8f0",
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: "#f8fafc",
  },
  paymentMethodTabActive: {
    borderColor: "#16a34a",
    backgroundColor: "#f0fdf4",
  },
  paymentMethodTabText: {
    fontSize: 12,
    fontWeight: "700",
    color: "#64748b",
    marginTop: 4,
  },
  paymentMethodTabTextActive: {
    color: "#16a34a",
    fontWeight: "800",
  },
  cashPaymentArea: {
    marginTop: 8,
  },
  inputLabel: {
    fontSize: 12,
    fontWeight: "700",
    marginBottom: 6,
  },
  cashInput: {
    borderWidth: 1.5,
    borderColor: "#e2e8f0",
    borderRadius: 12,
    paddingHorizontal: 14,
    paddingVertical: 10,
    fontSize: 18,
    fontWeight: "700",
    backgroundColor: "#f8fafc",
  },
  quickCashRow: {
    flexDirection: "row",
    gap: 8,
    marginTop: 10,
    marginBottom: 12,
  },
  quickCashBtn: {
    flex: 1,
    paddingVertical: 8,
    borderRadius: 8,
    backgroundColor: "#e2e8f0",
    alignItems: "center",
  },
  quickCashBtnText: {
    fontSize: 12,
    fontWeight: "700",
    color: "#334155",
  },
  changeDueBox: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
    padding: 12,
    borderRadius: 10,
    backgroundColor: "#eff6ff",
    marginBottom: 16,
    borderWidth: 1,
    borderColor: "#bfdbfe",
  },
  changeDueLabel: {
    fontSize: 13,
    fontWeight: "700",
    color: "#1d4ed8",
  },
  changeDueAmount: {
    fontSize: 18,
    fontWeight: "900",
    color: "#1d4ed8",
  },
  completeSaleBtn: {
    backgroundColor: "#16a34a",
    paddingVertical: 14,
    borderRadius: 12,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
  },
  completeSaleBtnText: {
    color: "#ffffff",
    fontSize: 15,
    fontWeight: "800",
  },
  upiPaymentArea: {
    alignItems: "center",
    paddingVertical: 16,
  },
  upiInstructions: {
    fontSize: 13,
    color: "#64748b",
    textAlign: "center",
    marginBottom: 16,
  },
  razorpayArea: {
    alignItems: "center",
    paddingVertical: 16,
  },
  razorpayInstructions: {
    fontSize: 13,
    color: "#64748b",
    textAlign: "center",
    marginBottom: 16,
  },

  /* UPI MODAL */
  upiModalBg: {
    flex: 1,
    backgroundColor: "rgba(0,0,0,0.65)",
    justifyContent: "center",
    alignItems: "center",
    padding: 16,
  },
  upiModalCard: {
    width: "100%",
    maxWidth: 380,
    borderRadius: 24,
    padding: 20,
    alignItems: "center",
  },
  upiModalHeader: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
    width: "100%",
    marginBottom: 12,
  },
  upiModalTitle: {
    fontSize: 18,
    fontWeight: "800",
  },
  upiModalSub: {
    fontSize: 12,
    color: "#64748b",
    marginTop: 1,
  },
  upiAmountBadge: {
    backgroundColor: "#eff6ff",
    borderRadius: 12,
    paddingVertical: 8,
    paddingHorizontal: 20,
    alignItems: "center",
    marginBottom: 16,
    borderWidth: 1,
    borderColor: "#bfdbfe",
  },
  upiAmountLabel: {
    fontSize: 10,
    fontWeight: "800",
    color: "#1d4ed8",
    letterSpacing: 0.5,
  },
  upiAmountVal: {
    fontSize: 22,
    fontWeight: "900",
    color: "#1d4ed8",
  },
  qrContainerBox: {
    width: 220,
    height: 220,
    justifyContent: "center",
    alignItems: "center",
    position: "relative",
    marginBottom: 14,
  },
  radarPulseCircle: {
    position: "absolute",
    width: 230,
    height: 230,
    borderRadius: 115,
    backgroundColor: "#6366f1",
  },
  qrInnerWhite: {
    padding: 12,
    backgroundColor: "#ffffff",
    borderRadius: 16,
    shadowColor: "#000",
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.1,
    shadowRadius: 6,
    elevation: 4,
  },
  upiSuccessCheckmarkOverlay: {
    position: "absolute",
    backgroundColor: "rgba(255,255,255,0.96)",
    width: 210,
    height: 210,
    borderRadius: 16,
    justifyContent: "center",
    alignItems: "center",
  },
  upiSuccessCircle: {
    width: 72,
    height: 72,
    borderRadius: 36,
    backgroundColor: "#16a34a",
    justifyContent: "center",
    alignItems: "center",
    marginBottom: 8,
  },
  upiSuccessText: {
    fontSize: 15,
    fontWeight: "800",
    color: "#16a34a",
  },
  upiIdRow: {
    backgroundColor: "#f1f5f9",
    borderRadius: 8,
    paddingHorizontal: 12,
    paddingVertical: 5,
    marginBottom: 10,
    maxWidth: 240,
  },
  upiIdText: {
    fontSize: 11,
    color: "#475569",
    fontWeight: "600",
  },
  upiLiveDetectionRow: {
    flexDirection: "row",
    alignItems: "center",
    marginBottom: 12,
  },
  upiStatusDot: {
    width: 8,
    height: 8,
    borderRadius: 4,
    marginRight: 6,
  },
  upiLiveDetectionText: {
    fontSize: 11,
    color: "#64748b",
    fontWeight: "600",
  },
  manualPaidFallbackBtn: {
    paddingVertical: 8,
    paddingHorizontal: 16,
  },
  manualPaidFallbackText: {
    fontSize: 12,
    color: "#6366f1",
    fontWeight: "700",
  },

  /* RECEIPT MODAL */
  receiptModalSafeArea: {
    flex: 1,
  },
  receiptTopHeader: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
    paddingHorizontal: 16,
    paddingTop: (Platform.OS === "android" ? StatusBar.currentHeight || 24 : 0) + 10,
    paddingBottom: 10,
  },
  receiptHeaderTitle: {
    fontSize: 20,
    fontWeight: "800",
  },
  receiptCloseBtn: {
    padding: 6,
  },
  receiptCardPreview: {
    flex: 1,
    backgroundColor: "#ffffff",
    marginHorizontal: 16,
    marginVertical: 10,
    borderRadius: 16,
    borderWidth: 1,
    borderColor: "#e2e8f0",
    shadowColor: "#000",
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.08,
    shadowRadius: 6,
    elevation: 3,
  },
  receiptBottomActions: {
    padding: 16,
    gap: 10,
  },
  printReceiptBtn: {
    backgroundColor: "#16a34a",
    paddingVertical: 14,
    borderRadius: 12,
    flexDirection: "row",
    justifyContent: "center",
    alignItems: "center",
  },
  printReceiptBtnText: {
    color: "#ffffff",
    fontSize: 15,
    fontWeight: "800",
  },
  doneNewBillBtn: {
    backgroundColor: "#f1f5f9",
    paddingVertical: 12,
    borderRadius: 12,
    alignItems: "center",
  },
  doneNewBillBtnText: {
    color: "#334155",
    fontSize: 14,
    fontWeight: "700",
  },

  /* HOLD MODAL */
  holdModalBg: {
    flex: 1,
    backgroundColor: "rgba(0,0,0,0.5)",
    justifyContent: "center",
    alignItems: "center",
    padding: 20,
  },
  holdModalCard: {
    width: "100%",
    maxWidth: 340,
    borderRadius: 20,
    padding: 20,
  },
  holdModalTitle: {
    fontSize: 18,
    fontWeight: "800",
    marginBottom: 4,
  },
  holdModalSub: {
    fontSize: 12,
    color: "#64748b",
    marginBottom: 14,
  },
  holdInput: {
    borderWidth: 1,
    borderColor: "#e2e8f0",
    borderRadius: 10,
    paddingHorizontal: 12,
    paddingVertical: 10,
    fontSize: 14,
    marginBottom: 16,
    backgroundColor: "#f8fafc",
  },
  holdBtnRow: {
    flexDirection: "row",
    gap: 10,
  },
  holdCancelBtn: {
    flex: 1,
    paddingVertical: 10,
    borderRadius: 10,
    backgroundColor: "#f1f5f9",
    alignItems: "center",
  },
  holdCancelBtnText: {
    color: "#64748b",
    fontWeight: "700",
    fontSize: 13,
  },
  holdConfirmBtn: {
    flex: 1,
    paddingVertical: 10,
    borderRadius: 10,
    backgroundColor: "#d97706",
    alignItems: "center",
  },
  holdConfirmBtnText: {
    color: "#ffffff",
    fontWeight: "700",
    fontSize: 13,
  },

  /* RESUME MODAL */
  resumeModalBg: {
    flex: 1,
    backgroundColor: "rgba(0,0,0,0.5)",
    justifyContent: "flex-end",
  },
  resumeModalSheet: {
    maxHeight: "75%",
    borderTopLeftRadius: 24,
    borderTopRightRadius: 24,
    padding: 20,
  },
  resumeModalHeader: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
    marginBottom: 12,
  },
  resumeModalTitle: {
    fontSize: 18,
    fontWeight: "800",
  },
  heldOrderCard: {
    flexDirection: "row",
    alignItems: "center",
    padding: 12,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: "#e2e8f0",
    marginBottom: 10,
    backgroundColor: "#f8fafc",
  },
  heldCustomerName: {
    fontSize: 14,
    fontWeight: "700",
  },
  heldOrderMeta: {
    fontSize: 11,
    color: "#64748b",
    marginTop: 2,
  },
  heldOrderTotal: {
    fontSize: 13,
    fontWeight: "800",
    color: "#16a34a",
    marginTop: 4,
  },
  resumeBtn: {
    backgroundColor: "#16a34a",
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderRadius: 8,
  },
  resumeBtnText: {
    color: "#ffffff",
    fontSize: 12,
    fontWeight: "700",
  },
  deleteHeldBtn: {
    padding: 8,
  },
});
