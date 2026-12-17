import React, { useState, useEffect, useRef } from "react";
import { auth, db } from "../utils/firebaseConfig";
import AsyncStorage from "@react-native-async-storage/async-storage";
import {
  View,
  Text,
  TouchableOpacity,
  StyleSheet,
  Image,
  ScrollView,
  StatusBar,
  useWindowDimensions,
  Platform,
  Alert,
  BackHandler,
  Modal,
} from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { collection, onSnapshot, doc, getDoc, setDoc } from "firebase/firestore";
import { LineChart, Grid } from "react-native-svg-charts";
import SalesHistory from "./SalesHistory";
import PurchaseHistory from "./PurchaseHistory";
import InventoryScreen from "./InventoryScreen";
import RestaurantMenuScreen from "./restaurant/RestaurantMenuScreen";
import {
  fetchAndCacheShopType,
  getCachedShopType,
  isRestaurantShop,
  setCachedShopType,
} from "../utils/restaurantMode";
import { useFocusEffect } from "@react-navigation/native";
import { getSession } from "../utils/session";
import { useTheme } from "../theme/ThemeContext";
import Icon from "react-native-vector-icons/MaterialCommunityIcons";
import NetInfo from "@react-native-community/netinfo";
import { saveSellerFCMToken } from "../utils/fcmToken";
import { displayNotification } from "../utils/notification/notifications";
import { useResponsiveLayout } from "../utils/responsive";

export default function Dashboard({ navigation }) {
  const { width, height } = useWindowDimensions();
  const {
    isCompact,
    isShortLandscape,
    isTablet,
    isWide15Inch,
  } = useResponsiveLayout();
  const isLandscape = isTablet && width > height;
  const insets = useSafeAreaInsets();

  // Dynamic Responsive Insets & Paddings for iOS (Dynamic Island / Notch / Home Bar) & Android
  const topInset = Platform.OS === "ios"
    ? (insets.top > 0 ? insets.top + (isTablet ? 10 : 6) : (isTablet ? 24 : 50))
    : (StatusBar.currentHeight || insets.top || 24) + (isShortLandscape ? 4 : 10);

  const bottomInset = Platform.OS === "ios"
    ? (insets.bottom > 0 ? insets.bottom + (isTablet ? 8 : 6) : 20)
    : (isShortLandscape ? 8 : Math.max(insets.bottom + 8, 22));

  // On 15" POS / Tablet, center content cleanly; on 5.9" compact use 12px padding
  const maxContainerWidth = isWide15Inch ? 1360 : 1220;
  const horizPad = isTablet
    ? (isLandscape ? Math.max(28, (width - maxContainerWidth) / 2) : Math.max(24, (width - 980) / 2))
    : (isCompact ? 12 : 16);

  const [image, setImage] = useState(null);
  const [sales, setSales] = useState([]);
  const [expiredProducts, setExpiredProducts] = useState([]);
  const [customerCount, setCustomerCount] = useState(0);
  const [khataDueTotal, setKhataDueTotal] = useState(0);
  const [showScanOptions, setShowScanOptions] = useState(false);
  const [profitView, setProfitView] = useState("total");
  const [page, setPage] = useState(0);

  // Subscription & Plan States (Default to Basic / Active)
  const [userPlan, setUserPlan] = useState("Basic");
  const [planColor, setPlanColor] = useState("#6366F1");
  const [subscriptionStatus, setSubscriptionStatus] = useState("active");
  const [showUpgradeModal, setShowUpgradeModal] = useState(false);
  const [hasChosenPlan, setHasChosenPlan] = useState(true);

  const pagerRef = useRef(null);
  const isActive = (index) => page === index;
  const [shopName, setShopName] = useState("");
  const [userUid, setUserUid] = useState(null);
  const [showProfileMenu, setShowProfileMenu] = useState(false);
  const [showShopModeMenu, setShowShopModeMenu] = useState(false);
  const [shopLogo, setShopLogo] = useState(null);
  const [isGlobalMode, setIsGlobalMode] = useState(false);
  const [userRole, setUserRole] = useState("master");
  const [shopType, setShopType] = useState("");
  const [isRestaurant, setIsRestaurant] = useState(false);

  const [isOffline, setIsOffline] = useState(false);
  const [isChecking, setIsChecking] = useState(false);
  const [showExitModal, setShowExitModal] = useState(false);

  const modeAccent = isGlobalMode ? "#10b981" : "#6366f1";
  const modeLightBg = isGlobalMode ? "#ecfdf5" : "#eef2ff";

  const checkConnection = async () => {
    setIsChecking(true);
    try {
      const state = await NetInfo.fetch();
      const offline = state.isConnected === false || state.isInternetReachable === false;
      setIsOffline(offline);
      if (!offline && userUid) {
        loadUserAndLogo(userUid, isGlobalMode);
      }
    } catch (e) {
      setIsOffline(true);
    } finally {
      setTimeout(() => setIsChecking(false), 500);
    }
  };

  useEffect(() => {
    checkConnection();
    const unsub = NetInfo.addEventListener((state) => {
      const offline = state.isConnected === false || state.isInternetReachable === false;
      setIsOffline(offline);
    });
    return () => unsub();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [userUid, isGlobalMode]);

  useEffect(() => {
    loadSession();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const loadSession = async () => {
    try {
      const session = await getSession();
      if (session?.uid) {
        setUserUid(session.uid);
        setUserRole(session.role || "master");
        const cachedType = await getCachedShopType(session.uid);
        if (cachedType) {
          setShopType(cachedType);
          setIsRestaurant(isRestaurantShop(cachedType));
        }
        checkUserSubscription(session.uid);

        // 🔔 Ensure Seller FCM Token is active & synced to Firestore
        saveSellerFCMToken(session.uid).catch((err) => {
          console.log("FCM token sync on session load notice:", err);
        });
      }
    } catch (e) {
      console.log("Session load error:", e);
    }
  };

  // Check User Subscription & Assign Default Basic Plan if none exists
  const checkUserSubscription = async (uid) => {
    try {
      const userRef = doc(db, "users", uid);
      const snap = await getDoc(userRef);

      const now = new Date();
      if (snap.exists()) {
        const data = snap.data();
        const plan = data.userPlan || data.plan || "Basic";
        const expiry = data.subscriptionExpiry ? new Date(data.subscriptionExpiry) : null;

        setHasChosenPlan(true);

        if (expiry && now > expiry) {
          setUserPlan("Expired");
          setSubscriptionStatus("expired");
          setPlanColor("#EF4444");
          setShowUpgradeModal(true);
        } else {
          setUserPlan(plan);
          setSubscriptionStatus("active");
          if (plan.toLowerCase().includes("basic")) setPlanColor("#6366F1");
          else if (plan.toLowerCase().includes("partner")) setPlanColor("#0EA5E9");
          else if (plan.toLowerCase().includes("premium")) setPlanColor("#16A34A");
          else if (plan.toLowerCase().includes("pro")) setPlanColor("#D97706");
          else setPlanColor("#10B981");
        }
      } else {
        // Fallback default for new users
        setUserPlan("Basic");
        setSubscriptionStatus("active");
        setPlanColor("#6366F1");
        setHasChosenPlan(true);
      }
    } catch (e) {
      console.log("Subscription check error:", e);
    }
  };

  const handleRestrictedClick = () => {
    if (subscriptionStatus === "expired") {
      setShowUpgradeModal(true);
    }
  };

  const loadUserAndLogo = async (uid, modeIsGlobal) => {
    const modeStr = modeIsGlobal ? "global" : "local";
    try {
      const userDocRef = doc(db, "users", uid);
      const snapDoc = await getDoc(userDocRef);
      if (snapDoc && snapDoc.exists()) {
        const data = snapDoc.data();
        const serverShopType = data.shopType || data.businessType || "";
        if (serverShopType) {
          setShopType(serverShopType);
          setIsRestaurant(isRestaurantShop(serverShopType));
          await setCachedShopType(uid, serverShopType);
        }
        setShopName(data[`${modeStr}_shopName`] || data.shopName || (modeIsGlobal ? "Global Shop" : isRestaurantShop(serverShopType) ? "Restaurant" : "Local Shop"));
        setShopLogo(data[`${modeStr}_shopLogo`] || data.shopLogo || null);
        setImage(data[`${modeStr}_profileImage`] || data.profileImage || null);
      }
    } catch (err) {
      console.log("Firestore user fetch handled offline:", err);
    }

    try {
      const logo =
        (await AsyncStorage.getItem(`${modeStr}_shopLogo_${uid}`)) ||
        (await AsyncStorage.getItem(`shop_qr_code_${uid}`));
      if (logo) setShopLogo(logo);
      const profileImg = await AsyncStorage.getItem(`${modeStr}_profileImage_${uid}`);
      if (profileImg) setImage(profileImg);
    } catch (e) {
      console.log("Storage load error:", e);
    }
  };

  const checkModeAndLoad = async () => {
    if (!userUid) return;
    try {
      const savedMode = await AsyncStorage.getItem("app_mode");
      const modeBool = savedMode === "global";
      setIsGlobalMode(modeBool);
      await loadUserAndLogo(userUid, modeBool);
    } catch (e) {
      console.log("Mode error:", e);
    }
  };

  useEffect(() => {
    if (userUid) {
      checkModeAndLoad();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [userUid]);

  useFocusEffect(
    React.useCallback(() => {
      const onBackPress = () => {
        setShowExitModal(true);
        return true;
      };
      const subscription = BackHandler.addEventListener("hardwareBackPress", onBackPress);
      return () => subscription.remove();
    }, [])
  );

  const handleExitApp = () => {
    setShowExitModal(false);
    BackHandler.exitApp();
  };

  const selectAppMode = async (mode) => {
    setShowShopModeMenu(false);
    const modeBool = mode === "global";
    setIsGlobalMode(modeBool);
    await AsyncStorage.setItem("app_mode", mode);
    setShopName("");
    if (userUid) {
      await loadUserAndLogo(userUid, modeBool);
    }
  };

  useEffect(() => {
    if (!userUid) return;
    const unsubSales = onSnapshot(
      collection(db, "users", userUid, "sales"),
      (snap) => {
        setSales(snap.docs.map((d) => ({ id: d.id, ...d.data() })));
      },
      (error) => {
        console.log("Sales listener handled offline");
      }
    );
    const unsubExpired = onSnapshot(
      collection(db, "users", userUid, "expired_products"),
      (snap) => {
        setExpiredProducts(snap.docs.map((d) => ({ id: d.id, ...d.data() })));
      },
      (error) => {
        console.log("Expired products listener handled offline");
      }
    );
    const unsubCustomers = onSnapshot(
      collection(db, "users", userUid, "customers"),
      (snap) => {
        setCustomerCount(snap.size);
        const due = snap.docs.reduce((sum, d) => sum + Number(d.data()?.creditBalance || 0), 0);
        setKhataDueTotal(due);
      },
      () => {
        console.log("Customers listener handled offline");
      }
    );
    return () => {
      unsubSales();
      unsubExpired();
      unsubCustomers();
    };
  }, [userUid]);

  // 🔔 Real-time incoming online orders listener for Heads-Up Notification with Sound
  useEffect(() => {
    if (!userUid) return;

    let isInitialLocal = true;
    let isInitialGlobal = true;
    const notifiedOrders = new Set();

    const handleNewOrder = (change, isGlobal) => {
      const ord = change.doc.data() || {};
      const orderId = String(change.doc.id);
      const custName = (ord.customerName || "").toLowerCase().trim();
      if (custName.includes("walk-in") || ord.isWalkIn === true) return;

      const dedupeId = `${orderId}_${ord.status || "new"}`;
      if (notifiedOrders.has(dedupeId)) return;
      notifiedOrders.add(dedupeId);

      const status = String(ord.status || "Pending Verification");
      if (change.type === "added" || status === "Pending Verification") {
        displayNotification({
          title: "🛒 New Online Order!",
          body: `Order from ${ord.customerName || "Customer"} worth ₹${ord.totalAmount || ord.total || 0}`,
          orderId: ord.orderId || orderId,
          status: status,
          screen: "Orders",
        });
      }
    };

    const unsubLocal = onSnapshot(
      collection(db, "users", userUid, "local_orders"),
      (snap) => {
        if (isInitialLocal) {
          snap.docs.forEach((d) => notifiedOrders.add(`${d.id}_${d.data()?.status || "new"}`));
          isInitialLocal = false;
          return;
        }
        snap.docChanges().forEach((change) => {
          if (change.type === "added") {
            handleNewOrder(change, false);
          }
        });
      },
      (err) => console.log("Dashboard local_orders listener notice:", err)
    );

    const unsubGlobal = onSnapshot(
      collection(db, "users", userUid, "global_orders"),
      (snap) => {
        if (isInitialGlobal) {
          snap.docs.forEach((d) => notifiedOrders.add(`${d.id}_${d.data()?.status || "new"}`));
          isInitialGlobal = false;
          return;
        }
        snap.docChanges().forEach((change) => {
          if (change.type === "added") {
            handleNewOrder(change, true);
          }
        });
      },
      (err) => console.log("Dashboard global_orders listener notice:", err)
    );

    return () => {
      unsubLocal();
      unsubGlobal();
    };
  }, [userUid]);

  const { darkMode, theme } = useTheme();

  const goToPage = (index) => {
    if (subscriptionStatus === "expired" && index > 0) {
      setShowUpgradeModal(true);
      return;
    }
    pagerRef.current?.scrollTo({ x: width * index, animated: true });
    setPage(index);
  };

  const today = new Date();
  const getDate = (ts) => {
    if (!ts) return null;
    if (ts.toDate) return ts.toDate();
    return new Date(ts);
  };

  const currentSalesData = sales.filter((s) => {
    const itemModeIsGlobal = s.isGlobalMode === true || s.appMode === "global" || s.isGlobalMode === "global";
    return isGlobalMode ? itemModeIsGlobal : !itemModeIsGlobal;
  });

  const currentExpiredData = expiredProducts.filter((e) => {
    const isGlobal = e.inventoryMode === "global" || e.appMode === "global" || e.isGlobalMode === true || e.isGlobalMode === "global";
    return isGlobalMode ? isGlobal : !isGlobal;
  });

  // Gross Sales Revenue (Not affected by expired products loss)
  const totalSales = currentSalesData.reduce((sum, s) => sum + (Number(s.total) || 0), 0);
  const todaySales = currentSalesData
    .filter((s) => {
      const d = getDate(s.createdAt);
      return d && d.toDateString() === today.toDateString();
    })
    .reduce((sum, s) => sum + (Number(s.total) || 0), 0);

  const monthSales = currentSalesData
    .filter((s) => {
      const d = getDate(s.createdAt);
      return d && d.getMonth() === today.getMonth() && d.getFullYear() === today.getFullYear();
    })
    .reduce((sum, s) => sum + (Number(s.total) || 0), 0);

  // Expired Stock Loss (Purchase Price * Expired Qty)
  const totalExpiredLoss = currentExpiredData.reduce((sum, e) => sum + (Number(e.totalLoss) || 0), 0);

  const todayExpiredLoss = currentExpiredData
    .filter((e) => {
      const d = getDate(e.createdAt);
      return d && d.toDateString() === today.toDateString();
    })
    .reduce((sum, e) => sum + (Number(e.totalLoss) || 0), 0);

  const monthExpiredLoss = currentExpiredData
    .filter((e) => {
      const d = getDate(e.createdAt);
      return d && d.getMonth() === today.getMonth() && d.getFullYear() === today.getFullYear();
    })
    .reduce((sum, e) => sum + (Number(e.totalLoss) || 0), 0);

  // Net Profits (Gross Sales Profit - Expired Stock Losses)
  const grossTotalProfit = currentSalesData.reduce((sum, s) => sum + (Number(s.profit) || Number(s.total) * 0.2 || 0), 0);
  const totalProfit = Math.round((grossTotalProfit - totalExpiredLoss) * 100) / 100;

  const grossTodayProfit = currentSalesData
    .filter((s) => {
      const d = getDate(s.createdAt);
      return d && d.toDateString() === today.toDateString();
    })
    .reduce((sum, s) => sum + (Number(s.profit) || Number(s.total) * 0.2 || 0), 0);
  const todayProfit = Math.round((grossTodayProfit - todayExpiredLoss) * 100) / 100;

  const grossMonthProfit = currentSalesData
    .filter((s) => {
      const d = getDate(s.createdAt);
      return d && d.getMonth() === today.getMonth() && d.getFullYear() === today.getFullYear();
    })
    .reduce((sum, s) => sum + (Number(s.profit) || Number(s.total) * 0.2 || 0), 0);
  const monthProfit = Math.round((grossMonthProfit - monthExpiredLoss) * 100) / 100;

  const displayProfit = profitView === "month" ? monthProfit : totalProfit;

  // Running Profit Chart combining sales profit (+) and expired stock losses (-)
  const allProfitEvents = [
    ...currentSalesData.map((s) => ({
      amount: Number(s.profit) || Number(s.total) * 0.2 || 0,
      createdAt: getDate(s.createdAt),
    })),
    ...currentExpiredData.map((e) => ({
      amount: -(Number(e.totalLoss) || 0),
      createdAt: getDate(e.createdAt),
    })),
  ].sort((a, b) => {
    const timeA = a.createdAt ? a.createdAt.getTime() : 0;
    const timeB = b.createdAt ? b.createdAt.getTime() : 0;
    return timeA - timeB;
  });

  let runningChart = 0;
  const totalChartData = allProfitEvents.map((evt) => {
    runningChart += evt.amount;
    return isNaN(runningChart) ? 0 : runningChart;
  });

  let monthRunning = 0;
  const monthChartData = allProfitEvents
    .filter((evt) => {
      const d = evt.createdAt;
      return d && d.getMonth() === today.getMonth() && d.getFullYear() === today.getFullYear();
    })
    .map((evt) => {
      monthRunning += evt.amount;
      return isNaN(monthRunning) ? 0 : monthRunning;
    });

  const rawChartData = profitView === "month" ? monthChartData : totalChartData;
  const validChartData = rawChartData.filter((v) => !isNaN(v));
  const chartData =
    validChartData.length === 0 || validChartData.every((val) => val === 0)
      ? [0, 0]
      : validChartData.length === 1
      ? [0, validChartData[0]]
      : validChartData;

  const maxValue = Math.max(...chartData);
  let topAxis =
    maxValue <= 1000
      ? 1000
      : maxValue <= 3000
      ? 3000
      : maxValue <= 5000
      ? 5000
      : maxValue <= 6000
      ? 6000
      : maxValue <= 8000
      ? 8000
      : maxValue <= 10000
      ? 10000
      : Math.ceil(maxValue / 5000) * 5000;
  const yAxisLabels = [topAxis, Math.round(topAxis * 0.75), Math.round(topAxis * 0.5), Math.round(topAxis * 0.25), 0];

  const isLocked = subscriptionStatus === "expired" && userRole === "employee";

  // ==========================================
  // RESPONSIVE SUB-COMPONENTS FOR TABLET & PHONE
  // ==========================================
  const renderBalanceCard = (cardStyle = {}) => (
    <TouchableOpacity activeOpacity={0.9} onPress={handleRestrictedClick} style={cardStyle}>
      <View style={[styles.balanceCard, isTablet && styles.tabletBalanceCard, { backgroundColor: modeAccent, shadowColor: modeAccent }]}>
        <View style={{ flex: 1, marginRight: 12 }}>
          <Text style={[styles.balanceText, isTablet && styles.tabletBalanceText]}>
            {isGlobalMode ? "Global Delivered Sales" : "Total Sales"}
          </Text>
          <Text
            style={[styles.balanceAmount, isTablet && styles.tabletBalanceAmount]}
            numberOfLines={1}
            adjustsFontSizeToFit={true}
            minimumFontScale={0.75}
          >
            {isLocked ? "🔒 Locked" : `₹ ${totalSales.toFixed(2)}`}
          </Text>
          {isTablet && (
            <View style={styles.tabletGrossBadge}>
              <Icon name="check-decagram" size={13} color="#ffffff" style={{ marginRight: 4 }} />
              <Text style={styles.tabletGrossText}>Gross Revenue</Text>
            </View>
          )}
        </View>
        <TouchableOpacity
          style={[styles.journalBtn, isTablet && styles.tabletJournalBtn]}
          onPress={() => {
            if (isLocked) {
              setShowUpgradeModal(true);
              return;
            }
            navigation.navigate("JournalEntry");
          }}
          activeOpacity={0.8}
        >
          <Icon name="book-outline" size={isTablet ? 28 : 24} color={modeAccent} />
        </TouchableOpacity>
      </View>
    </TouchableOpacity>
  );

  const renderProfitCard = (cardStyle = {}) => (
    <TouchableOpacity activeOpacity={0.95} onPress={handleRestrictedClick} style={cardStyle}>
      <View style={[styles.growthCard, isTablet && styles.tabletProfitCard]}>
        <View style={styles.growthTopRow}>
          <View style={{ flex: 1, marginRight: 10 }}>
            <Text style={[styles.growthTitle, isTablet && styles.tabletGrowthTitle]}>
              {isGlobalMode ? "Global Profit" : "Total Profit"}
            </Text>
            <Text
              style={[styles.growthAmount, isTablet && styles.tabletGrowthAmount]}
              numberOfLines={1}
              adjustsFontSizeToFit={true}
              minimumFontScale={0.75}
            >
              {isLocked ? "🔒 Locked" : `₹ ${displayProfit.toFixed(2)}`}
            </Text>
            <View style={styles.percentBadge}>
              <Text style={styles.growthPercent}>↑ +18.6%</Text>
            </View>
            <Text style={styles.lastMonthText}>vs last month</Text>
          </View>
          <TouchableOpacity
            style={[styles.monthChip, isTablet && styles.tabletMonthChip]}
            onPress={() => {
              if (isLocked) {
                setShowUpgradeModal(true);
                return;
              }
              setProfitView(profitView === "total" ? "month" : "total");
            }}
            activeOpacity={0.8}
          >
            <Text style={{ color: "#fff", fontWeight: "600", fontSize: isTablet ? 14 : 13 }}>
              {profitView === "month" ? "This Month" : "Total Profit"}
            </Text>
            <Icon name="chevron-down" size={isTablet ? 20 : 18} color="#fff" />
          </TouchableOpacity>
        </View>
      </View>
    </TouchableOpacity>
  );

  const renderChartBlock = (chartHeight = 210) => (
    <View style={{ marginTop: 20, position: "relative" }}>
      <LineChart
        style={{ height: chartHeight, width: "100%" }}
        data={isLocked ? [0, 0] : chartData}
        svg={{ stroke: "#78ff9a", strokeWidth: isTablet ? 2.8 : 2.5 }}
        contentInset={{ top: 16, bottom: 20, left: 10, right: 48 }}
      >
        <Grid svg={{ stroke: "rgba(255,255,255,.08)", strokeDasharray: [3, 4] }} />
      </LineChart>
      <View style={styles.yAxisContainer}>
        {yAxisLabels.map((v, i) => (
          <Text key={i} style={[styles.axisText, isTablet && { fontSize: 13 }]}>
            {v >= 1000 ? (v / 1000).toFixed(0) + "K" : v}
          </Text>
        ))}
      </View>
    </View>
  );

  const renderGrowthCardWithChart = (cardStyle = {}, chartHeight = 210) => (
    <TouchableOpacity activeOpacity={0.95} onPress={handleRestrictedClick} style={cardStyle}>
      <View style={[styles.growthCard, isTablet && styles.tabletGrowthCardFull]}>
        <View style={styles.growthTopRow}>
          <View style={{ flex: 1, marginRight: 10 }}>
            <Text style={[styles.growthTitle, isTablet && styles.tabletGrowthTitle]}>
              {isGlobalMode ? "Global Profit" : "Total Profit"}
            </Text>
            <Text
              style={[styles.growthAmount, isTablet && styles.tabletGrowthAmount]}
              numberOfLines={1}
              adjustsFontSizeToFit={true}
              minimumFontScale={0.75}
            >
              {isLocked ? "🔒 Locked" : `₹ ${displayProfit.toFixed(2)}`}
            </Text>
            <View style={styles.percentBadge}>
              <Text style={styles.growthPercent}>↑ +18.6%</Text>
            </View>
            <Text style={styles.lastMonthText}>vs last month</Text>
          </View>
          <TouchableOpacity
            style={[styles.monthChip, isTablet && styles.tabletMonthChip]}
            onPress={() => {
              if (isLocked) {
                setShowUpgradeModal(true);
                return;
              }
              setProfitView(profitView === "total" ? "month" : "total");
            }}
            activeOpacity={0.8}
          >
            <Text style={{ color: "#fff", fontWeight: "600", fontSize: isTablet ? 14 : 13 }}>
              {profitView === "month" ? "This Month" : "Total Profit"}
            </Text>
            <Icon name="chevron-down" size={isTablet ? 20 : 18} color="#fff" />
          </TouchableOpacity>
        </View>

        {renderChartBlock(chartHeight)}
      </View>
    </TouchableOpacity>
  );

  const renderDedicatedChartCard = (cardStyle = {}, chartHeight = 340) => (
    <View style={[styles.growthCard, isTablet && styles.tabletDedicatedChartCard, cardStyle]}>
      <View style={styles.chartHeaderRow}>
        <View style={{ flexDirection: "row", alignItems: "center" }}>
          <View style={styles.chartIconBadge}>
            <Icon name="chart-bell-curve-cumulative" size={20} color="#78ff9a" />
          </View>
          <View style={{ marginLeft: 10 }}>
            <Text style={styles.chartMainTitle}>Profit Performance Analytics</Text>
            <Text style={styles.chartSubTitle}>
              {profitView === "month" ? "Monthly Cumulative Profit Trend" : "Overall Historical Profit Curve"}
            </Text>
          </View>
        </View>

        <TouchableOpacity
          style={[styles.monthChip, isTablet && styles.tabletMonthChip]}
          onPress={() => {
            if (isLocked) {
              setShowUpgradeModal(true);
              return;
            }
            setProfitView(profitView === "total" ? "month" : "total");
          }}
          activeOpacity={0.8}
        >
          <Text style={{ color: "#fff", fontWeight: "600", fontSize: isTablet ? 14 : 13 }}>
            {profitView === "month" ? "This Month" : "Total Profit"}
          </Text>
          <Icon name="chevron-down" size={isTablet ? 20 : 18} color="#fff" />
        </TouchableOpacity>
      </View>

      {renderChartBlock(chartHeight)}
    </View>
  );

  const renderStatCard = (title, amount, icon, isGreen, key, isRed = false, onPress = null) => {
    const handlePress = onPress || handleRestrictedClick;
    if (isTablet) {
      return (
        <TouchableOpacity
          key={key}
          style={[
            styles.tabletStatCardBase,
            { backgroundColor: theme.card },
            isRed && { borderColor: "#fca5a5", borderWidth: 1 },
          ]}
          onPress={handlePress}
          activeOpacity={0.8}
        >
          <View style={styles.tabletStatTopRow}>
            <Text style={[styles.tabletStatTitle, isRed && { color: "#ef4444" }]} numberOfLines={1}>{title}</Text>
            <View
              style={[
                isRed
                  ? { backgroundColor: "#fee2e2" }
                  : isGreen
                  ? styles.iconCircleGreen
                  : [styles.iconCircleMode, { backgroundColor: modeLightBg }],
                styles.tabletIconCircle,
              ]}
            >
              <Icon name={icon} size={20} color={isRed ? "#ef4444" : isGreen ? "#16a34a" : modeAccent} />
            </View>
          </View>
          <Text
            style={[
              isRed
                ? { color: "#ef4444" }
                : isGreen
                ? styles.amountGreen
                : [styles.amount, { color: modeAccent }],
              styles.tabletAmount,
            ]}
            numberOfLines={1}
            adjustsFontSizeToFit={true}
            minimumFontScale={0.75}
          >
            {amount}
          </Text>
        </TouchableOpacity>
      );
    }

    return (
      <TouchableOpacity
        key={key}
        style={[
          styles.statCard,
          isCompact && { paddingVertical: 14, paddingHorizontal: 12 },
          { backgroundColor: theme.card },
          isRed && { borderColor: "#fca5a5", borderWidth: 1 },
        ]}
        onPress={handlePress}
        activeOpacity={0.8}
      >
        <View style={{ flex: 1, marginRight: 8 }}>
          <Text style={[styles.statTitle, isRed && { color: "#ef4444" }]}>{title}</Text>
          <Text
            style={
              isRed
                ? { color: "#ef4444", fontWeight: "800", fontSize: 16 }
                : isGreen
                ? styles.amountGreen
                : [styles.amount, { color: modeAccent }]
            }
            numberOfLines={1}
            adjustsFontSizeToFit={true}
            minimumFontScale={0.75}
          >
            {amount}
          </Text>
        </View>
        <View
          style={
            isRed
              ? { width: 34, height: 34, borderRadius: 17, backgroundColor: "#fee2e2", justifyContent: "center", alignItems: "center" }
              : isGreen
              ? styles.iconCircleGreen
              : [styles.iconCircleMode, { backgroundColor: modeLightBg }]
          }
        >
          <Icon name={icon} size={18} color={isRed ? "#ef4444" : isGreen ? "#16a34a" : modeAccent} />
        </View>
      </TouchableOpacity>
    );
  };

  const renderStatCards = (layoutMode = "default") => {
    const cardsData = [
      {
        title: "Today Sales",
        amount: isLocked ? "🔒 Locked" : `₹ ${todaySales.toFixed(2)}`,
        icon: "shopping-outline",
        isGreen: false,
      },
      {
        title: "Month Sales",
        amount: isLocked ? "🔒 Locked" : `₹ ${monthSales.toFixed(2)}`,
        icon: "calendar-month-outline",
        isGreen: false,
      },
      {
        title: "Today Profit",
        amount: isLocked ? "🔒 Locked" : `₹ ${todayProfit.toFixed(2)}`,
        icon: "trending-up",
        isGreen: true,
      },
      {
        title: "Month Profit",
        amount: isLocked ? "🔒 Locked" : `₹ ${monthProfit.toFixed(2)}`,
        icon: "cash-multiple",
        isGreen: true,
      },
      {
        title: "Waste Loss",
        amount: isLocked ? "🔒 Locked" : `₹ ${(profitView === "month" ? monthExpiredLoss : todayExpiredLoss).toFixed(2)}`,
        icon: "delete-alert-outline",
        isGreen: false,
        isRed: true,
        onPress: () => navigation.navigate("WasteManagement"),
      },
      {
        title: khataDueTotal > 0 ? `CRM (Due ₹${khataDueTotal.toFixed(0)})` : "Customer CRM",
        amount: isLocked ? "🔒 Locked" : `${customerCount} Customers`,
        icon: "account-group-outline",
        isGreen: false,
        onPress: () => navigation.navigate("Customers"),
      },
      {
        title: "Terminals",
        amount: "POS Counters",
        icon: "monitor-dashboard",
        isGreen: false,
        onPress: () => navigation.navigate("TerminalManagement"),
      },
      {
        title: "Finance Manager",
        amount: "P&L & Accounts",
        icon: "briefcase-check-outline",
        isGreen: true,
        onPress: () => navigation.navigate("FinanceDashboard"),
      },
    ];

    if (layoutMode === "row") {
      return (
        <View style={[styles.tabletStatsRow, { flexWrap: "wrap" }]}>
          {cardsData.map((c, i) => (
            <View key={i} style={{ width: "23.5%", flexGrow: 1, minWidth: 170 }}>
              {renderStatCard(c.title, c.amount, c.icon, c.isGreen, i, c.isRed, c.onPress)}
            </View>
          ))}
        </View>
      );
    }

    if (layoutMode === "2x2") {
      return (
        <View style={styles.tabletStats2x2Grid}>
          {cardsData.map((c, i) => (
            <View key={i} style={styles.tabletStats2x2Item}>
              {renderStatCard(c.title, c.amount, c.icon, c.isGreen, i, c.isRed, c.onPress)}
            </View>
          ))}
        </View>
      );
    }

    return (
      <View style={styles.statsGrid}>
        {cardsData.map((c, i) => renderStatCard(c.title, c.amount, c.icon, c.isGreen, i, c.isRed, c.onPress))}
      </View>
    );
  };

  return (
    <View style={[styles.container, { backgroundColor: theme.background }]}>
      <StatusBar
        backgroundColor={isOffline ? "#111827" : theme.background}
        barStyle={isOffline || darkMode ? "light-content" : "dark-content"}
        translucent={Platform.OS === "android"}
      />

      {isOffline && (
        <View style={styles.offlineFullScreen}>
          <View style={styles.offlineCard}>
            <View style={styles.offlineIconWrapper}>
              <Icon name="cloud-off-outline" size={72} color="#f97316" />
              <View style={styles.offlineSmallBadge}>
                <Icon name="wifi-off" size={22} color="#fff" />
              </View>
            </View>
            <Text style={styles.offlineHeading}>Looks like there’s a problem with your internet connection</Text>
            <Text style={styles.offlineSubHeading}>The application cannot connect to the server.</Text>
            <View style={styles.offlineTipBox}>
              <Text style={styles.offlineTipTitle}>What can you do about it?</Text>
              <Text style={styles.offlineTipText}>• Check your Wi-Fi router or mobile data.</Text>
              <Text style={styles.offlineTipText}>• Disconnect and reconnect to your network.</Text>
              <Text style={styles.offlineTipText}>• Verify airplane mode is disabled.</Text>
            </View>
            <Text style={styles.offlineErrorCode}>Error Code: ERR_INTERNET_DISCONNECTED</Text>
            <TouchableOpacity
              style={[styles.tryAgainBtn, isChecking && { opacity: 0.6 }]}
              onPress={checkConnection}
              disabled={isChecking}
              activeOpacity={0.8}
            >
              <Icon name={isChecking ? "loading" : "reload"} size={20} color="#032b30" style={{ marginRight: 8 }} />
              <Text style={styles.tryAgainText}>{isChecking ? "Checking..." : "Try Again"}</Text>
            </TouchableOpacity>
          </View>
        </View>
      )}

      {/* HEADER / TOP BAR WITH RESPONSIVE SAFE AREA */}
      <View
        style={[
          styles.safeTop,
          {
            backgroundColor: theme.background,
            paddingTop: topInset,
            paddingHorizontal: horizPad,
          },
        ]}
      >
        <View style={[styles.topBar, isTablet && { maxWidth: maxContainerWidth, width: "100%", alignSelf: "center" }]}>
          <View style={styles.leftTop}>
            <TouchableOpacity
              onPress={() => {
                setShowShopModeMenu(!showShopModeMenu);
                setShowProfileMenu(false);
              }}
              activeOpacity={0.7}
              style={{ flexDirection: "row", alignItems: "center" }}
            >
              {shopLogo ? (
                <Image source={{ uri: shopLogo }} style={[styles.storeLogo, isCompact && { width: 40, height: 40, borderRadius: 12, marginRight: 8 }]} />
              ) : (
                <View
                  style={[
                    styles.storeIconBox,
                    isCompact && { width: 40, height: 40, borderRadius: 12, marginRight: 8 },
                    { backgroundColor: isRestaurant ? "#16a34a" : modeAccent },
                  ]}
                >
                  <Icon name={isRestaurant ? "silverware-fork-knife" : "store"} size={isCompact ? 22 : 26} color="#fff" />
                </View>
              )}
              <View style={{ flexShrink: 1, justifyContent: "center" }}>
                <View style={{ flexDirection: "row", alignItems: "center" }}>
                  <Text
                    numberOfLines={1}
                    ellipsizeMode="tail"
                    style={[
                      styles.shopTitle,
                      isCompact && { fontSize: 18 },
                      {
                        color: theme.text,
                        maxWidth: isTablet ? 500 : Math.max(120, width - (isCompact ? 196 : 210)),
                      },
                    ]}
                  >
                    {shopName || (isRestaurant ? "Restaurant" : isGlobalMode ? "Global Shop" : "Local Shop")}
                  </Text>
                  <Icon name="chevron-down" size={18} color={theme.text} style={{ marginLeft: 3 }} />
                </View>
                <View
                  style={[
                    styles.modeBadge,
                    { backgroundColor: isRestaurant ? "#16a34a" : modeAccent },
                  ]}
                >
                  <Text style={styles.modeBadgeText}>
                    {isRestaurant ? "RESTAURANT" : isGlobalMode ? "GLOBAL SHOP" : "LOCAL SHOP"}
                  </Text>
                </View>
              </View>
            </TouchableOpacity>

            {showShopModeMenu && (
              <View style={[styles.shopModeDropdown, { backgroundColor: theme.card }]}>
                <TouchableOpacity
                  style={[styles.dropdownItem, isGlobalMode === false && styles.activeModeItem]}
                  onPress={() => selectAppMode("local")}
                >
                  <Icon name="storefront-outline" size={20} color={isGlobalMode === false ? "#6366f1" : theme.text} />
                  <Text
                    style={[
                      styles.dropdownText,
                      {
                        color: isGlobalMode === false ? "#6366f1" : theme.text,
                        fontWeight: isGlobalMode === false ? "700" : "600",
                      },
                    ]}
                  >
                    Local Shop
                  </Text>
                  {!isGlobalMode && <Icon name="check" size={16} color="#6366f1" style={{ marginLeft: "auto" }} />}
                </TouchableOpacity>
                <TouchableOpacity
                  style={[styles.dropdownItem, isGlobalMode === true && styles.activeModeItem]}
                  onPress={() => selectAppMode("global")}
                >
                  <Icon name="earth" size={20} color={isGlobalMode ? "#10b981" : theme.text} />
                  <Text
                    style={[
                      styles.dropdownText,
                      {
                        color: isGlobalMode ? "#10b981" : theme.text,
                        fontWeight: isGlobalMode === true ? "700" : "600",
                      },
                    ]}
                  >
                    Global Shop
                  </Text>
                  {isGlobalMode && <Icon name="check" size={16} color="#10b981" style={{ marginLeft: "auto" }} />}
                </TouchableOpacity>
              </View>
            )}
          </View>

          <View style={styles.topRight}>
            <TouchableOpacity
              style={[styles.orderBtn, isCompact && { width: 40, height: 40, borderRadius: 12, marginRight: 6 }, { backgroundColor: modeAccent }]}
              onPress={() => navigation.navigate("Customers")}
              activeOpacity={0.8}
            >
              <Icon name="account-group-outline" size={isCompact ? 20 : 22} color="#fff" />
            </TouchableOpacity>
            <TouchableOpacity
              style={[styles.orderBtn, isCompact && { width: 40, height: 40, borderRadius: 12, marginRight: 6 }, { backgroundColor: modeAccent }]}
              onPress={() => navigation.navigate("Orders", { appMode: isGlobalMode ? "global" : "local" })}
              activeOpacity={0.8}
            >
              <Icon name="clipboard-list-outline" size={isCompact ? 21 : 24} color="#fff" />
            </TouchableOpacity>
            <TouchableOpacity
              onPress={() => {
                setShowProfileMenu(!showProfileMenu);
                setShowShopModeMenu(false);
              }}
              activeOpacity={0.8}
            >
              {image ? (
                <Image source={{ uri: image }} style={[styles.profile, isCompact && { width: 40, height: 40, borderRadius: 20 }]} />
              ) : (
                <View style={[styles.profilePlaceholder, isCompact && { width: 40, height: 40, borderRadius: 20 }, { backgroundColor: modeAccent }]}>
                  <Icon name="account" size={isCompact ? 21 : 24} color="#fff" />
                </View>
              )}
            </TouchableOpacity>
          </View>

          {showProfileMenu && (
            <View style={[styles.dropdownMenu, { backgroundColor: theme.card }]}>
              <TouchableOpacity
                style={styles.dropdownItem}
                onPress={() => {
                  setShowProfileMenu(false);
                  navigation.navigate("Profile");
                }}
              >
                <Icon name="account-circle" size={20} color={theme.text} />
                <Text style={[styles.dropdownText, { color: theme.text }]}>Profile</Text>
              </TouchableOpacity>

              <TouchableOpacity
                style={styles.dropdownItem}
                onPress={() => {
                  setShowProfileMenu(false);
                  navigation.navigate("Customers");
                }}
              >
                <Icon name="account-group-outline" size={20} color={theme.text} />
                <Text style={[styles.dropdownText, { color: theme.text }]}>Customer CRM</Text>
              </TouchableOpacity>

              <TouchableOpacity
                style={styles.dropdownItem}
                onPress={() => {
                  setShowProfileMenu(false);
                  navigation.navigate("StaffCreation");
                }}
              >
                <Icon name="account-plus-outline" size={20} color={theme.text} />
                <Text style={[styles.dropdownText, { color: theme.text }]}>Staff Creation</Text>
              </TouchableOpacity>

              <TouchableOpacity
                style={styles.dropdownItem}
                onPress={() => {
                  setShowProfileMenu(false);
                  navigation.navigate("TerminalManagement");
                }}
              >
                <Icon name="monitor-dashboard" size={20} color="#4f46e5" />
                <Text style={[styles.dropdownText, { color: "#4f46e5", fontWeight: "700" }]}>Terminals</Text>
              </TouchableOpacity>

              <TouchableOpacity
                style={styles.dropdownItem}
                onPress={() => {
                  setShowProfileMenu(false);
                  navigation.navigate("FinanceDashboard");
                }}
              >
                <Icon name="briefcase-check-outline" size={20} color="#0f766e" />
                <Text style={[styles.dropdownText, { color: "#0f766e", fontWeight: "700" }]}>Finance Manager</Text>
              </TouchableOpacity>

              <TouchableOpacity
                style={styles.dropdownItem}
                onPress={() => {
                  setShowProfileMenu(false);
                  navigation.navigate("Settings");
                }}
              >
                <Icon name="cog-outline" size={20} color={theme.text} />
                <Text style={[styles.dropdownText, { color: theme.text }]}>Settings</Text>
              </TouchableOpacity>

              <TouchableOpacity
                style={[
                  styles.dropdownItem,
                  {
                    backgroundColor: planColor,
                    borderRadius: 12,
                    marginHorizontal: 8,
                    marginTop: 6,
                    paddingVertical: 12,
                    elevation: 5,
                    justifyContent: "center",
                  },
                ]}
                onPress={() => {
                  setShowProfileMenu(false);
                  navigation.navigate("Subscription");
                }}
              >
                <Icon name="diamond-stone" size={18} color="#FFFFFF" style={{ marginRight: 6 }} />
                <Text style={[styles.dropdownText, { color: "#FFFFFF", fontWeight: "700" }]}>
                  {userPlan}
                </Text>
              </TouchableOpacity>
            </View>
          )}
        </View>
      </View>

      <ScrollView
        ref={pagerRef}
        horizontal
        pagingEnabled
        decelerationRate="fast"
        showsHorizontalScrollIndicator={false}
        bounces={false}
        overScrollMode="never"
        onMomentumScrollEnd={(e) => {
          const pageIndex = Math.round(e.nativeEvent.contentOffset.x / width);
          if (subscriptionStatus === "expired" && pageIndex > 0) {
            setShowUpgradeModal(true);
            return;
          }
          setPage(pageIndex);
        }}
      >
        {/* PAGE 0 - DASHBOARD */}
        <View style={{ width }}>
          {!isTablet ? (
            /* 📱 iPHONE ORIGINAL MOBILE VIEW */
            <ScrollView
              showsVerticalScrollIndicator={false}
              contentContainerStyle={{
                paddingBottom: Platform.OS === "ios" ? bottomInset + 90 : 100,
                paddingHorizontal: horizPad,
              }}
            >
              {renderBalanceCard()}
              {renderGrowthCardWithChart(styles.growthCardWrapper, 210)}
              {renderStatCards("default")}
            </ScrollView>
          ) : isLandscape ? (
            /* 🖥️ iPAD TABLET LANDSCAPE VIEW (Balanced 2-Column Split) */
            <ScrollView
              showsVerticalScrollIndicator={false}
              contentContainerStyle={[
                styles.tabletScrollContainer,
                {
                  paddingBottom: bottomInset + 105,
                  paddingHorizontal: horizPad,
                  paddingTop: 12,
                },
              ]}
            >
              <View style={styles.tabletLandscapeRow}>
                {/* LEFT COLUMN: Total Sales Hero + 2x2 Stat Cards */}
                <View style={styles.tabletLandscapeLeftCol}>
                  {renderBalanceCard({ marginBottom: 16 })}
                  {renderStatCards("2x2")}
                </View>

                {/* RIGHT COLUMN: Total Profit & Interactive Chart */}
                <View style={styles.tabletLandscapeRightCol}>
                  {renderGrowthCardWithChart({ flex: 1 }, 320)}
                </View>
              </View>
            </ScrollView>
          ) : (
            /* 🖥️ iPAD TABLET PORTRAIT VIEW (3-Row Balanced Grid) */
            <ScrollView
              showsVerticalScrollIndicator={false}
              contentContainerStyle={[
                styles.tabletScrollContainer,
                {
                  paddingBottom: bottomInset + 115,
                  paddingHorizontal: horizPad,
                  paddingTop: 12,
                },
              ]}
            >
              {/* ROW 1: Two Prominent Financial Pillars Side-by-Side */}
              <View style={styles.tabletHeroRow}>
                <View style={{ flex: 1 }}>
                  {renderBalanceCard()}
                </View>
                <View style={{ flex: 1 }}>
                  {renderProfitCard()}
                </View>
              </View>

              {/* ROW 2: 4 Key Metric Stat Cards in a 4-Column Tablet Row */}
              <View style={{ marginTop: 18 }}>
                {renderStatCards("row")}
              </View>

              {/* ROW 3: Dedicated Profit Performance Analytics Chart */}
              <View style={{ marginTop: 18 }}>
                {renderDedicatedChartCard({}, 360)}
              </View>
            </ScrollView>
          )}
        </View>

        {/* PAGE 1 - SALES HISTORY */}
        <View style={{ width }}>
          <SalesHistory appMode={isGlobalMode ? "global" : "local"} />
        </View>

        {/* PAGE 2 - PURCHASE HISTORY */}
        <View style={{ width }}>
          <PurchaseHistory appMode={isGlobalMode ? "global" : "local"} />
        </View>

        {/* PAGE 3 - INVENTORY */}
        <View style={{ width }}>
          <InventoryScreen appMode={isGlobalMode ? "global" : "local"} isRestaurant={isRestaurant} navigation={navigation} />
        </View>
      </ScrollView>

      {/* EXIT MODAL */}
      <Modal visible={showExitModal} transparent={true} animationType="fade" onRequestClose={() => setShowExitModal(false)}>
        <View style={styles.exitModalBackdrop}>
          <View style={[styles.exitModalContainer, { backgroundColor: theme.card || "#1e293b" }]}>
            <View style={styles.exitIconCircle}>
              <Icon name="power" size={32} color="#ef4444" />
            </View>
            <Text style={[styles.exitTitle, { color: theme.text || "#ffffff" }]}>Exit Application?</Text>
            <Text style={styles.exitDescription}>
              Are you sure you want to close the app? Any unsaved active forms or inputs may be lost.
            </Text>
            <View style={styles.exitBtnRow}>
              <TouchableOpacity
                style={[styles.exitCancelBtn, { borderColor: theme.border || "rgba(255,255,255,0.12)" }]}
                activeOpacity={0.7}
                onPress={() => setShowExitModal(false)}
              >
                <Text style={[styles.exitCancelText, { color: theme.text || "#94a3b8" }]}>Cancel</Text>
              </TouchableOpacity>
              <TouchableOpacity style={styles.exitConfirmBtn} activeOpacity={0.8} onPress={handleExitApp}>
                <Icon name="logout-variant" size={18} color="#ffffff" style={{ marginRight: 6 }} />
                <Text style={styles.exitConfirmText}>Exit Now</Text>
              </TouchableOpacity>
            </View>
          </View>
        </View>
      </Modal>

      {/* SCAN OPTIONS MODAL */}
      {showScanOptions && (
        <View style={styles.modalBg}>
          <View style={styles.newModalBox}>
            <Text style={styles.modalTitle}>Choose Action</Text>
            {isRestaurant ? (
              <>
                <TouchableOpacity
                  style={styles.modalOption}
                  onPress={() => {
                    setShowScanOptions(false);
                    navigation.navigate("Sales");
                  }}
                  activeOpacity={0.8}
                >
                  <Icon name="cash-register" size={22} color="#16a34a" />
                  <Text style={styles.modalOptionText}>Sales Billing</Text>
                </TouchableOpacity>

                <TouchableOpacity
                  style={styles.modalOption}
                  onPress={() => {
                    setShowScanOptions(false);
                    navigation.navigate("Scan", { isPurchase: true });
                  }}
                  activeOpacity={0.8}
                >
                  <Icon name="cube-scan" size={22} color="#6366f1" />
                  <Text style={styles.modalOptionText}>Purchase Scan</Text>
                </TouchableOpacity>

                <TouchableOpacity
                  style={styles.modalOption}
                  onPress={() => {
                    setShowScanOptions(false);
                    navigation.navigate("FoodScan");
                  }}
                  activeOpacity={0.8}
                >
                  <Icon name="food-fork-drink" size={22} color="#16a34a" />
                  <Text style={styles.modalOptionText}>Add Foods</Text>
                </TouchableOpacity>
              </>
            ) : (
              <>
                <TouchableOpacity
                  style={styles.modalOption}
                  onPress={() => {
                    setShowScanOptions(false);
                    navigation.navigate("ShopBilling");
                  }}
                  activeOpacity={0.8}
                >
                  <Icon name="cash-register" size={22} color="#16a34a" />
                  <Text style={styles.modalOptionText}>Sales Billing</Text>
                </TouchableOpacity>

                <TouchableOpacity
                  style={styles.modalOption}
                  onPress={() => {
                    setShowScanOptions(false);
                    navigation.navigate("Sales", { mode: "scan" });
                  }}
                  activeOpacity={0.8}
                >
                  <Icon name="barcode-scan" size={22} color={modeAccent || "#6366f1"} />
                  <Text style={styles.modalOptionText}>Sales Scan</Text>
                </TouchableOpacity>

                <TouchableOpacity
                  style={styles.modalOption}
                  onPress={() => {
                    setShowScanOptions(false);
                    navigation.navigate("Scan");
                  }}
                  activeOpacity={0.8}
                >
                  <Icon name="cube-scan" size={22} color={modeAccent || "#6366f1"} />
                  <Text style={styles.modalOptionText}>Purchase Scan</Text>
                </TouchableOpacity>
              </>
            )}
            <TouchableOpacity style={styles.closeBtn} onPress={() => setShowScanOptions(false)} activeOpacity={0.8}>
              <Text style={{ color: "#fff", fontWeight: "700" }}>Cancel</Text>
            </TouchableOpacity>
          </View>
        </View>
      )}

      {/* 🧭 BOTTOM NAV */}
      <View
        style={[
          styles.bottomNavWrapper,
          {
            bottom: isTablet ? Math.max(12, insets.bottom + 6) : bottomInset,
          },
        ]}
        pointerEvents="box-none"
      >
        <View
          style={[
            styles.bottomNav,
            isCompact && { height: 64, borderRadius: 22 },
            isTablet && styles.tabletBottomNav,
            {
              backgroundColor: theme.card,
              width: isTablet ? Math.min(720, width - 64) : width - horizPad * 2,
            },
          ]}
        >
          <TouchableOpacity onPress={() => goToPage(0)} style={styles.navItem} activeOpacity={0.7}>
            <Icon name="home" size={isTablet ? 26 : 24} color={isActive(0) ? modeAccent : "#94a3b8"} />
            <Text style={isActive(0) ? [styles.navText, isTablet && styles.tabletNavText, { color: modeAccent }] : [styles.navTextInactive, isTablet && styles.tabletNavText]}>
              Home
            </Text>
          </TouchableOpacity>

          <TouchableOpacity onPress={() => goToPage(1)} style={styles.navItem} activeOpacity={0.7}>
            <Icon name="chart-line" size={isTablet ? 26 : 24} color={isActive(1) ? modeAccent : "#94a3b8"} />
            <Text style={isActive(1) ? [styles.navText, isTablet && styles.tabletNavText, { color: modeAccent }] : [styles.navTextInactive, isTablet && styles.tabletNavText]}>
              Sales
            </Text>
          </TouchableOpacity>

          <View style={isTablet ? styles.tabletCenterGap : styles.centerGap} />

          <TouchableOpacity onPress={() => goToPage(2)} style={styles.navItem} activeOpacity={0.7}>
            <Icon name="cube-outline" size={isTablet ? 26 : 24} color={isActive(2) ? modeAccent : "#94a3b8"} />
            <Text style={isActive(2) ? [styles.navText, isTablet && styles.tabletNavText, { color: modeAccent }] : [styles.navTextInactive, isTablet && styles.tabletNavText]}>
              Purchase
            </Text>
          </TouchableOpacity>

          <TouchableOpacity onPress={() => goToPage(3)} style={styles.navItem} activeOpacity={0.7}>
            <Icon name="archive-outline" size={isTablet ? 26 : 24} color={isActive(3) ? modeAccent : "#94a3b8"} />
            <Text style={isActive(3) ? [styles.navText, isTablet && styles.tabletNavText, { color: modeAccent }] : [styles.navTextInactive, isTablet && styles.tabletNavText]}>
              Inventory
            </Text>
          </TouchableOpacity>

          <TouchableOpacity
            style={[
              styles.scanBtn,
              isCompact && { width: 54, height: 54, borderRadius: 27, top: -21, marginLeft: -27 },
              isTablet && styles.tabletScanBtn,
              {
                backgroundColor: isRestaurant ? "#16a34a" : modeAccent,
                shadowColor: isRestaurant ? "#16a34a" : modeAccent,
              },
            ]}
            onPress={() => {
              if (isLocked) {
                setShowUpgradeModal(true);
              } else {
                setShowScanOptions(true);
              }
            }}
            activeOpacity={0.85}
          >
            <Icon name={isRestaurant ? "silverware-fork-knife" : "qrcode-scan"} size={isTablet ? 28 : 26} color="#fff" />
          </TouchableOpacity>
        </View>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1 },

  // HEADER & TOP BAR
  safeTop: {
    paddingBottom: 8,
    zIndex: 1000,
    overflow: "visible",
  },
  topBar: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
    zIndex: 1000,
    position: "relative",
  },
  leftTop: {
    flex: 1,
    marginRight: 10,
    position: "relative",
    zIndex: 1001,
  },
  storeLogo: {
    width: 46,
    height: 46,
    borderRadius: 14,
    marginRight: 10,
  },
  storeIconBox: {
    width: 46,
    height: 46,
    borderRadius: 14,
    justifyContent: "center",
    alignItems: "center",
    marginRight: 10,
    shadowColor: "#000",
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.12,
    shadowRadius: 4,
    elevation: 3,
  },
  shopTitle: {
    fontSize: 21,
    fontWeight: "800",
    letterSpacing: -0.3,
  },
  modeBadge: {
    paddingHorizontal: 7,
    paddingVertical: 2.5,
    borderRadius: 6,
    marginTop: 3,
    alignSelf: "flex-start",
  },
  modeBadgeText: {
    color: "#fff",
    fontSize: 9.5,
    fontWeight: "800",
    letterSpacing: 0.4,
  },
  topRight: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "flex-end",
    zIndex: 1001,
  },
  orderBtn: {
    width: 46,
    height: 46,
    borderRadius: 14,
    justifyContent: "center",
    alignItems: "center",
    marginRight: 10,
    shadowColor: "#000",
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.12,
    shadowRadius: 4,
    elevation: 3,
  },
  profile: {
    width: 46,
    height: 46,
    borderRadius: 23,
  },
  profilePlaceholder: {
    width: 46,
    height: 46,
    borderRadius: 23,
    justifyContent: "center",
    alignItems: "center",
    shadowColor: "#000",
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.12,
    shadowRadius: 4,
    elevation: 3,
  },

  // CARD 1: BALANCE
  balanceCard: {
    borderRadius: 24,
    marginTop: 10,
    paddingVertical: 22,
    paddingHorizontal: 22,
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
    shadowOffset: { width: 0, height: 6 },
    shadowOpacity: 0.3,
    shadowRadius: 10,
    elevation: 7,
  },
  balanceText: { color: "#ffffff", fontSize: 14.5, opacity: 0.92, fontWeight: "600" },
  balanceAmount: { color: "#ffffff", fontSize: 32, fontWeight: "800", marginTop: 6, letterSpacing: -0.5 },
  journalBtn: {
    width: 50,
    height: 50,
    borderRadius: 15,
    backgroundColor: "#ffffff",
    justifyContent: "center",
    alignItems: "center",
    shadowColor: "#000",
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.08,
    shadowRadius: 4,
    elevation: 3,
  },

  // CARD 2: GROWTH / LINE CHART
  growthCardWrapper: { marginTop: 16 },
  growthCard: {
    backgroundColor: "#021b46",
    borderRadius: 26,
    width: "100%",
    paddingTop: 22,
    paddingHorizontal: 20,
    paddingBottom: 22,
    shadowColor: "#000",
    shadowOffset: { width: 0, height: 8 },
    shadowOpacity: 0.25,
    shadowRadius: 12,
    elevation: 7,
  },
  growthTopRow: { flexDirection: "row", justifyContent: "space-between", alignItems: "flex-start" },
  monthChip: {
    backgroundColor: "#0d2c68",
    paddingHorizontal: 14,
    paddingVertical: 8,
    borderRadius: 18,
    flexDirection: "row",
    alignItems: "center",
    gap: 4,
  },
  percentBadge: {
    marginTop: 10,
    backgroundColor: "#14532d",
    alignSelf: "flex-start",
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: 14,
  },
  growthTitle: { color: "#fff", fontSize: 17, fontWeight: "600" },
  growthAmount: { color: "#78ff9a", fontSize: 32, fontWeight: "bold", marginTop: 6, letterSpacing: -0.5 },
  growthPercent: { color: "#78ff9a", fontWeight: "700", fontSize: 12.5 },
  lastMonthText: { color: "#94a3b8", marginTop: 6, fontSize: 12 },
  yAxisContainer: {
    position: "absolute",
    right: 4,
    top: 10,
    bottom: 14,
    width: 40,
    justifyContent: "space-between",
    alignItems: "flex-end",
  },
  axisText: { color: "#dbeafe", fontSize: 11.5, textAlign: "right" },

  // STATS GRID
  statsGrid: {
    flexDirection: "row",
    flexWrap: "wrap",
    justifyContent: "space-between",
    marginTop: 16,
    rowGap: 12,
  },
  tabletStatsGrid: {
    flexDirection: "row",
    flexWrap: "nowrap",
    gap: 12,
  },
  statCard: {
    width: "48%",
    borderRadius: 20,
    paddingVertical: 18,
    paddingHorizontal: 16,
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
    shadowColor: "#000",
    shadowOffset: { width: 0, height: 3 },
    shadowOpacity: 0.06,
    shadowRadius: 6,
    elevation: 3,
  },
  tabletStatCard: {
    width: "auto",
    flex: 1,
  },
  statTitle: { color: "#64748b", fontSize: 13, marginBottom: 4, fontWeight: "500" },
  amount: { fontSize: 17, fontWeight: "bold", marginTop: 2 },
  amountGreen: { fontSize: 17, fontWeight: "bold", color: "#22c55e", marginTop: 2 },

  iconCircleMode: { width: 38, height: 38, borderRadius: 19, justifyContent: "center", alignItems: "center" },
  iconCircleGreen: { width: 38, height: 38, borderRadius: 19, backgroundColor: "#eaf8ef", justifyContent: "center", alignItems: "center" },

  // BOTTOM FLOATING NAV
  bottomNavWrapper: {
    position: "absolute",
    left: 0,
    right: 0,
    alignItems: "center",
    justifyContent: "center",
    zIndex: 999,
  },
  bottomNav: {
    height: 70,
    borderRadius: 26,
    flexDirection: "row",
    alignItems: "center",
    position: "relative",
    shadowColor: "#000",
    shadowOffset: { width: 0, height: 6 },
    shadowOpacity: 0.14,
    shadowRadius: 12,
    elevation: 10,
  },
  navItem: { flex: 1, alignItems: "center", justifyContent: "center" },
  navText: { fontSize: 11, marginTop: 4, fontWeight: "700" },
  navTextInactive: { fontSize: 11, color: "#94a3b8", marginTop: 4 },
  centerGap: { width: 68 },

  scanBtn: {
    position: "absolute",
    top: -24,
    left: "50%",
    marginLeft: -30,
    width: 60,
    height: 60,
    borderRadius: 30,
    justifyContent: "center",
    alignItems: "center",
    shadowOffset: { width: 0, height: 6 },
    shadowOpacity: 0.35,
    shadowRadius: 8,
    elevation: 8,
  },

  // MODALS
  modalBg: {
    position: "absolute",
    top: 0,
    bottom: 0,
    left: 0,
    right: 0,
    backgroundColor: "rgba(0,0,0,0.55)",
    justifyContent: "center",
    alignItems: "center",
    zIndex: 9999,
  },
  newModalBox: {
    width: "85%",
    maxWidth: 380,
    backgroundColor: "#ffffff",
    borderRadius: 24,
    padding: 22,
    shadowColor: "#000",
    shadowOffset: { width: 0, height: 8 },
    shadowOpacity: 0.2,
    shadowRadius: 14,
    elevation: 15,
  },
  modalTitle: { fontSize: 18, fontWeight: "700", color: "#111827", textAlign: "center", marginBottom: 16 },
  modalOption: {
    flexDirection: "row",
    alignItems: "center",
    paddingVertical: 14,
    paddingHorizontal: 16,
    borderRadius: 14,
    marginBottom: 12,
    backgroundColor: "#f8fafc",
  },
  modalOptionText: { marginLeft: 12, fontSize: 16, fontWeight: "600", color: "#1e293b" },
  closeBtn: { marginTop: 6, backgroundColor: "#ef4444", paddingVertical: 13, borderRadius: 14, alignItems: "center" },

  dropdownMenu: {
    position: "absolute",
    top: 54,
    right: 0,
    width: 190,
    borderRadius: 16,
    paddingVertical: 8,
    zIndex: 9999,
    shadowColor: "#000",
    shadowOffset: { width: 0, height: 6 },
    shadowOpacity: 0.16,
    shadowRadius: 10,
    elevation: 10,
    borderWidth: Platform.OS === "ios" ? StyleSheet.hairlineWidth : 0,
    borderColor: "rgba(0,0,0,0.08)",
  },
  shopModeDropdown: {
    position: "absolute",
    top: 54,
    left: 0,
    width: 180,
    borderRadius: 16,
    paddingVertical: 8,
    zIndex: 9999,
    shadowColor: "#000",
    shadowOffset: { width: 0, height: 6 },
    shadowOpacity: 0.16,
    shadowRadius: 10,
    elevation: 10,
    borderWidth: Platform.OS === "ios" ? StyleSheet.hairlineWidth : 0,
    borderColor: "rgba(0,0,0,0.08)",
  },
  activeModeItem: { backgroundColor: "rgba(99, 102, 241, 0.08)", borderRadius: 12 },
  dropdownItem: { flexDirection: "row", alignItems: "center", paddingHorizontal: 14, paddingVertical: 12 },
  dropdownText: { marginLeft: 10, fontSize: 14, fontWeight: "600" },

  offlineFullScreen: {
    position: "absolute",
    top: 0,
    bottom: 0,
    left: 0,
    right: 0,
    backgroundColor: "#181824",
    zIndex: 99999,
    elevation: 99999,
    justifyContent: "center",
    alignItems: "center",
    paddingHorizontal: 25,
  },
  offlineCard: { width: "100%", maxWidth: 400, alignItems: "flex-start" },
  offlineIconWrapper: { marginBottom: 20, position: "relative" },
  offlineSmallBadge: { position: "absolute", bottom: -4, right: -6, backgroundColor: "#ef4444", borderRadius: 14, padding: 4 },
  offlineHeading: { fontSize: 22, fontWeight: "800", color: "#f8fafc", lineHeight: 30, marginBottom: 12 },
  offlineSubHeading: { fontSize: 14, color: "#94a3b8", marginBottom: 20 },
  offlineTipBox: {
    backgroundColor: "rgba(255, 255, 255, 0.04)",
    borderColor: "rgba(255, 255, 255, 0.08)",
    borderWidth: 1,
    borderRadius: 14,
    padding: 16,
    width: "100%",
    marginBottom: 20,
  },
  offlineTipTitle: { fontSize: 14, fontWeight: "700", color: "#e2e8f0", marginBottom: 8 },
  offlineTipText: { fontSize: 13, color: "#94a3b8", lineHeight: 22 },
  offlineErrorCode: { fontFamily: Platform.OS === "android" ? "monospace" : "Menlo", color: "#64748b", marginBottom: 24, fontSize: 12 },
  tryAgainBtn: {
    backgroundColor: "#06b6d4",
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    paddingHorizontal: 28,
    paddingVertical: 12,
    borderRadius: 12,
  },
  tryAgainText: { color: "#032b30", fontSize: 15, fontWeight: "800" },

  exitModalBackdrop: { flex: 1, backgroundColor: "rgba(15, 23, 42, 0.72)", justifyContent: "center", alignItems: "center", paddingHorizontal: 24 },
  exitModalContainer: {
    width: "100%",
    maxWidth: 360,
    borderRadius: 24,
    paddingHorizontal: 24,
    paddingTop: 26,
    paddingBottom: 22,
    alignItems: "center",
    shadowColor: "#000",
    shadowOffset: { width: 0, height: 10 },
    shadowOpacity: 0.25,
    shadowRadius: 16,
    elevation: 20,
  },
  exitIconCircle: { width: 60, height: 60, borderRadius: 30, backgroundColor: "rgba(239, 68, 68, 0.12)", justifyContent: "center", alignItems: "center", marginBottom: 14 },
  exitTitle: { fontSize: 20, fontWeight: "800", textAlign: "center", marginBottom: 8 },
  exitDescription: { fontSize: 14, color: "#94a3b8", textAlign: "center", lineHeight: 20, marginBottom: 22 },
  exitBtnRow: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", width: "100%", gap: 12 },
  exitCancelBtn: { flex: 1, paddingVertical: 12, borderRadius: 12, borderWidth: 1.2, alignItems: "center", justifyContent: "center" },
  exitCancelText: { fontSize: 15, fontWeight: "700" },
  exitConfirmBtn: { flex: 1.2, flexDirection: "row", paddingVertical: 12, borderRadius: 12, backgroundColor: "#ef4444", alignItems: "center", justifyContent: "center" },
  exitConfirmText: { color: "#ffffff", fontSize: 15, fontWeight: "700" },

  // ==========================================
  // TABLET RESPONSIVE STYLES
  // ==========================================
  tabletScrollContainer: {
    width: "100%",
    alignSelf: "center",
  },
  tabletBalanceCard: {
    paddingVertical: 24,
    paddingHorizontal: 24,
    borderRadius: 24,
    minHeight: 140,
  },
  tabletBalanceText: {
    fontSize: 16,
    letterSpacing: 0.2,
  },
  tabletBalanceAmount: {
    fontSize: 34,
    marginTop: 8,
  },
  tabletGrossBadge: {
    flexDirection: "row",
    alignItems: "center",
    backgroundColor: "rgba(255,255,255,0.22)",
    alignSelf: "flex-start",
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: 8,
    marginTop: 10,
  },
  tabletGrossText: {
    color: "#ffffff",
    fontSize: 11.5,
    fontWeight: "700",
    letterSpacing: 0.3,
  },
  tabletJournalBtn: {
    width: 56,
    height: 56,
    borderRadius: 18,
  },
  tabletProfitCard: {
    paddingVertical: 24,
    paddingHorizontal: 24,
    borderRadius: 24,
    minHeight: 140,
    justifyContent: "center",
  },
  tabletGrowthTitle: {
    fontSize: 18,
  },
  tabletGrowthAmount: {
    fontSize: 34,
    marginTop: 8,
  },
  tabletMonthChip: {
    paddingHorizontal: 16,
    paddingVertical: 10,
    borderRadius: 20,
  },
  tabletGrowthCardFull: {
    borderRadius: 26,
    paddingVertical: 24,
    paddingHorizontal: 24,
  },
  tabletDedicatedChartCard: {
    borderRadius: 26,
    paddingVertical: 24,
    paddingHorizontal: 24,
  },
  chartHeaderRow: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
  },
  chartIconBadge: {
    width: 38,
    height: 38,
    borderRadius: 12,
    backgroundColor: "rgba(120,255,154,0.15)",
    justifyContent: "center",
    alignItems: "center",
  },
  chartMainTitle: {
    color: "#ffffff",
    fontSize: 18,
    fontWeight: "700",
  },
  chartSubTitle: {
    color: "#94a3b8",
    fontSize: 12.5,
    marginTop: 2,
  },
  tabletHeroRow: {
    flexDirection: "row",
    alignItems: "stretch",
    gap: 18,
  },
  tabletStatsRow: {
    flexDirection: "row",
    alignItems: "stretch",
    gap: 14,
  },
  tabletStats2x2Grid: {
    flexDirection: "row",
    flexWrap: "wrap",
    justifyContent: "space-between",
    rowGap: 14,
  },
  tabletStats2x2Item: {
    width: "48.5%",
  },
  tabletStatCardBase: {
    width: "100%",
    paddingVertical: 18,
    paddingHorizontal: 18,
    borderRadius: 22,
    minHeight: 112,
    justifyContent: "space-between",
    shadowColor: "#000",
    shadowOffset: { width: 0, height: 3 },
    shadowOpacity: 0.06,
    shadowRadius: 6,
    elevation: 3,
  },
  tabletStatTopRow: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
    width: "100%",
    marginBottom: 8,
  },
  tabletStatTitle: {
    color: "#64748b",
    fontSize: 14,
    fontWeight: "600",
    flex: 1,
    marginRight: 6,
  },
  tabletAmount: {
    fontSize: 23,
    fontWeight: "800",
  },
  tabletIconCircle: {
    width: 38,
    height: 38,
    borderRadius: 19,
    justifyContent: "center",
    alignItems: "center",
  },
  tabletLandscapeRow: {
    flexDirection: "row",
    alignItems: "flex-start",
    gap: 22,
  },
  tabletLandscapeLeftCol: {
    flex: 1,
    minWidth: 400,
  },
  tabletLandscapeRightCol: {
    flex: 1.15,
    minWidth: 460,
  },
  tabletBottomNav: {
    height: 76,
    borderRadius: 28,
  },
  tabletNavText: {
    fontSize: 12,
    marginTop: 5,
  },
  tabletScanBtn: {
    top: -27,
    width: 66,
    height: 66,
    borderRadius: 33,
    marginLeft: -33,
  },
  tabletCenterGap: {
    width: 76,
  },
});