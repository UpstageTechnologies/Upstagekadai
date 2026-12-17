import React, { useEffect, useState, useRef, useMemo } from "react";
import {
  View,
  Text,
  StyleSheet,
  TextInput,
  ScrollView,
  TouchableOpacity,
  SafeAreaView,
  StatusBar,
  Platform,
  ActivityIndicator,
  FlatList,
  Modal,
  Alert,
  Keyboard,
  Animated,
  useWindowDimensions,
} from "react-native";
import {
  Camera,
  useCameraDevice,
  useCodeScanner,
  useCameraPermission,
} from "react-native-vision-camera";
import Icon from "react-native-vector-icons/MaterialCommunityIcons";
import { useFocusEffect, useIsFocused } from "@react-navigation/native";
import { NativeModules } from "react-native";
import AsyncStorage from "@react-native-async-storage/async-storage";
import { launchImageLibrary, launchCamera } from "react-native-image-picker";
import {
  collection,
  doc,
  getDoc,
  addDoc,
  deleteDoc,
  serverTimestamp,
  onSnapshot,
  query,
  orderBy,
} from "firebase/firestore";

import { auth, db } from "../../utils/firebaseConfig";
import { useTheme } from "../../theme/ThemeContext";
import { parseMenuImage } from "../../services/menuScannerService";
import { useResponsiveLayout } from "../../utils/responsive";

export default function FoodScanScreen({ navigation, route }) {
  const { width, height } = useWindowDimensions();
  const { isLandscape, isPosSplit } = useResponsiveLayout();
  const foodCameraHeight = isLandscape
    ? Math.min(340, Math.max(115, Math.round(height * (isPosSplit ? 0.45 : 0.36))))
    : Math.min(250, Math.max(148, Math.round(height * 0.26)));

  const themeContext = useTheme() || {};
  const theme = themeContext.theme || {};
  const darkMode = Boolean(themeContext.darkMode);
  const { ScanBeep } = NativeModules;

  const isFocused = useIsFocused();
  const { hasPermission, requestPermission } = useCameraPermission();

  // Camera States & Ref
  const cameraRef = useRef(null);
  const [cameraPosition, setCameraPosition] = useState("back");
  const [cameraEnabled, setCameraEnabled] = useState(true);
  const [torch, setTorch] = useState("off");
  const device = useCameraDevice(cameraPosition);

  // Animated Laser Scanner Line
  const scanLineAnim = useRef(new Animated.Value(0)).current;

  // Shop & Plan Info
  const [shopName, setShopName] = useState("Appans");
  const [userPlan, setUserPlan] = useState("Free Trial");

  // Menu Items & Search
  const [menuItems, setMenuItems] = useState([]);
  const [searchText, setSearchText] = useState("");
  const [loadingItems, setLoadingItems] = useState(true);

  // Hardware Gun Scanner
  const hiddenScannerRef = useRef(null);

  // Menu Scanning with AI OCR States
  const [menuScanningLoading, setMenuScanningLoading] = useState(false);
  const [menuScanStatusText, setMenuScanStatusText] = useState("");
  const [extractedMenuModalVisible, setExtractedMenuModalVisible] = useState(false);
  const [extractedItems, setExtractedItems] = useState([]);
  const [savingExtracted, setSavingExtracted] = useState(false);

  // Focus gun scanner helper
  const focusGunScanner = () => {
    hiddenScannerRef.current?.focus();
  };

  useFocusEffect(
    React.useCallback(() => {
      const timer = setTimeout(() => {
        focusGunScanner();
      }, 400);
      return () => clearTimeout(timer);
    }, [])
  );

  // Continuous laser scan line animation
  useEffect(() => {
    const loop = Animated.loop(
      Animated.sequence([
        Animated.timing(scanLineAnim, {
          toValue: 1,
          duration: 1800,
          useNativeDriver: true,
        }),
        Animated.timing(scanLineAnim, {
          toValue: 0,
          duration: 1800,
          useNativeDriver: true,
        }),
      ])
    );
    loop.start();
    return () => loop.stop();
  }, [scanLineAnim]);

  // Request camera permission
  useEffect(() => {
    if (!hasPermission) {
      requestPermission();
    }
  }, [hasPermission]);

  // Load shop details and plan
  useEffect(() => {
    let active = true;
    const loadShopAndPlan = async () => {
      try {
        const u = auth.currentUser;
        if (!u) return;

        const snap = await getDoc(doc(db, "users", u.uid));
        if (snap.exists() && active) {
          const data = snap.data();
          const name = data.shopName || data.restaurantName || "Appans";
          setShopName(name);

          const isExpired = data.subscriptionExpiry
            ? Date.now() > Number(data.subscriptionExpiry)
            : false;
          setUserPlan(
            isExpired
              ? "Expired"
              : data.userPlan || data.subscriptionPlan || "Free Trial"
          );
        }
      } catch (err) {
        console.log("[FoodScanScreen] loadShopAndPlan error:", err);
      }
    };

    loadShopAndPlan();
    return () => {
      active = false;
    };
  }, []);

  // Real-time listener for restaurant_menu
  useEffect(() => {
    const user = auth.currentUser;
    if (!user) {
      setLoadingItems(false);
      return;
    }

    const menuColRef = collection(db, "users", user.uid, "restaurant_menu");
    const q = query(menuColRef, orderBy("createdAt", "desc"));

    const unsubscribe = onSnapshot(
      q,
      (snapshot) => {
        const items = [];
        snapshot.forEach((docSnap) => {
          items.push({ id: docSnap.id, ...docSnap.data() });
        });
        setMenuItems(items);
        setLoadingItems(false);
      },
      (err) => {
        console.log("[FoodScanScreen] onSnapshot error:", err);
        setLoadingItems(false);
      }
    );

    return () => unsubscribe();
  }, []);

  // Barcode scanner integration for packaged foods/drinks
  const codeScanner = useCodeScanner({
    codeTypes:
      Platform.OS === "ios"
        ? ["ean-13", "qr", "ean-8"]
        : ["ean-13", "qr", "ean-8", "upc-a"],
    onCodeScanned: async (codes) => {
      const code = codes[0]?.value;
      if (!code) return;

      const existing = menuItems.find(
        (it) => it.barcode === code || it.id === code
      );
      if (existing) {
        ScanBeep?.beep?.();
        Alert.alert(
          "Item Found in Menu 🍽️",
          `"${existing.name || existing.itemName}" is already in your restaurant menu at ₹${existing.price || existing.salesPrice || 0}.`,
          [
            {
              text: "Edit Dish",
              onPress: () =>
                navigation.navigate("AddFoods", { itemToEdit: existing }),
            },
            { text: "OK" },
          ]
        );
      } else {
        ScanBeep?.beep?.();
        Alert.alert(
          "Unrecognized Barcode",
          `Barcode ${code} not in menu. Would you like to add this food item manually?`,
          [
            {
              text: "Add to Menu",
              onPress: () =>
                navigation.navigate("AddFoods", { barcode: code }),
            },
            { text: "Cancel", style: "cancel" },
          ]
        );
      }
    },
  });

  // Keep camera running smoothly - NEVER deactivate during capture/loading!
  const isCameraActive = Boolean(
    isFocused &&
      cameraEnabled &&
      !extractedMenuModalVisible
  );

  // 📸 DIRECT TEXT SCAN FROM LIVE CAMERA (NO POPUP DIALOGS!)
  const handleScanMenuText = async () => {
    if (menuScanningLoading) return;

    if (!cameraEnabled) {
      setCameraEnabled(true);
      return;
    }

    if (!hasPermission) {
      const granted = await requestPermission();
      if (!granted) {
        Alert.alert("Camera Permission", "Camera permission is required to scan menu text.");
        return;
      }
    }

    if (!cameraRef.current) {
      Alert.alert("Camera Starting", "Please wait a moment while camera initializes.");
      return;
    }

    try {
      setMenuScanningLoading(true);
      setMenuScanStatusText("Capturing menu from camera view...");

      const photo = await cameraRef.current.takePhoto({
        flash: device?.hasTorch && torch === "on" ? "on" : "off",
        enableShutterSound: false,
      });

      if (photo && photo.path) {
        setMenuScanStatusText("AI is reading dishes, text, and prices from the menu...");
        await handleProcessMenuPhoto({ uri: photo.path });
      } else {
        setMenuScanningLoading(false);
        Alert.alert("Scan Error", "Could not capture camera frame. Please hold steady and try again.");
      }
    } catch (takeErr) {
      console.log("[FoodScanScreen] direct takePhoto error:", takeErr);
      setMenuScanningLoading(false);
      Alert.alert(
        "Camera Scan Error",
        takeErr?.message || "Could not capture image from camera. Please try again."
      );
    }
  };

  // 📄 DOCUMENT / GALLERY OPTIONS (FOR THE BLUE DOCUMENT BUTTON ONLY)
  const handleOpenDocumentOptions = () => {
    Alert.alert(
      "Menu Document / Gallery 📄",
      "Choose a menu photo from your gallery or take a picture using camera app",
      [
        {
          text: "🖼️ Choose from Gallery",
          onPress: () => {
            launchImageLibrary(
              { mediaType: "photo", quality: 0.85, includeBase64: true },
              async (response) => {
                if (response.didCancel || response.errorCode) return;
                if (response.assets && response.assets.length > 0) {
                  await handleProcessMenuPhoto(response.assets[0]);
                }
              }
            );
          },
        },
        {
          text: "📷 Take Photo (Camera App)",
          onPress: () => {
            setTimeout(() => {
              launchCamera(
                { mediaType: "photo", quality: 0.85, includeBase64: true },
                async (response) => {
                  if (response.didCancel || response.errorCode) {
                    if (response.errorMessage)
                      console.log("[MenuScan] Camera error:", response.errorMessage);
                    return;
                  }
                  if (response.assets && response.assets.length > 0) {
                    await handleProcessMenuPhoto(response.assets[0]);
                  }
                }
              );
            }, 300);
          },
        },
        { text: "Cancel", style: "cancel" },
      ]
    );
  };

  const handleProcessMenuPhoto = async (asset) => {
    if (!asset) return;
    setMenuScanningLoading(true);
    setMenuScanStatusText("AI is reading dishes, categories, and prices from the menu photo...");

    try {
      const result = await parseMenuImage({
        imageUri: asset.uri,
        base64: asset.base64,
      });

      if (!result.success || !result.items || result.items.length === 0) {
        setMenuScanningLoading(false);
        Alert.alert(
          "Menu Scan Notice",
          result.error ||
            "No readable food items could be detected from this menu photo. Please hold the phone closer to the menu text, ensure good lighting, and tap scan again."
        );
        return;
      }

      setExtractedItems(result.items);
      setMenuScanningLoading(false);
      setExtractedMenuModalVisible(true);
      ScanBeep?.beep?.();
    } catch (err) {
      console.log("[FoodScanScreen] Menu scanning error:", err);
      setMenuScanningLoading(false);
      Alert.alert("Scan Error", err?.message || "Failed to process menu image.");
    }
  };

  const updateExtractedItem = (index, field, value) => {
    setExtractedItems((prev) => {
      const updated = [...prev];
      if (updated[index]) {
        updated[index] = { ...updated[index], [field]: value };
      }
      return updated;
    });
  };

  const deleteExtractedItem = (index) => {
    setExtractedItems((prev) => prev.filter((_, idx) => idx !== index));
  };

  const handleConfirmExtractedMenu = async () => {
    if (!extractedItems || extractedItems.length === 0) {
      setExtractedMenuModalVisible(false);
      return;
    }

    const user = auth.currentUser;
    if (!user) {
      Alert.alert("Error", "You must be signed in to add items.");
      return;
    }

    setSavingExtracted(true);
    try {
      const menuColRef = collection(db, "users", user.uid, "restaurant_menu");

      for (const item of extractedItems) {
        const payload = {
          name: (item.name || item.itemName || "").trim(),
          itemName: (item.name || item.itemName || "").trim(),
          price: Number(item.price) || 0,
          salesPrice: Number(item.price) || 0,
          purchasePrice: Number(item.purchasePrice) || 0,
          category: (item.category || "Main Course").trim(),
          dietType: item.dietType || "veg",
          description: (item.description || "").trim(),
          isAvailable: true,
          servingNotes: "",
          imageUrl: null,
          image: null,
          variants: item.variants || [],
          hasVariants: Boolean(item.variants && item.variants.length > 0),
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        };
        await addDoc(menuColRef, payload);
      }

      setSavingExtracted(false);
      setExtractedMenuModalVisible(false);
      ScanBeep?.beep?.();

      Alert.alert(
        "Menu Items Added 🎉",
        `Successfully added ${extractedItems.length} dishes to your restaurant menu!`,
        [
          { text: "OK" },
          {
            text: "Go to Sales Billing",
            onPress: () => navigation.navigate("Sales"),
          },
        ]
      );
    } catch (err) {
      console.log("[FoodScanScreen] handleConfirmExtractedMenu error:", err);
      setSavingExtracted(false);
      Alert.alert("Save Failed", err?.message || "Failed to save menu items.");
    }
  };

  // Delete an existing food item from Firestore
  const handleDeleteFood = (item) => {
    Alert.alert(
      "Delete Food Item",
      `Are you sure you want to delete "${item.name || item.itemName}" from your menu?`,
      [
        { text: "Cancel", style: "cancel" },
        {
          text: "Delete",
          style: "destructive",
          onPress: async () => {
            try {
              const user = auth.currentUser;
              if (!user || !item.id) return;
              await deleteDoc(doc(db, "users", user.uid, "restaurant_menu", item.id));
            } catch (e) {
              Alert.alert("Error", "Could not delete food: " + e.message);
            }
          },
        },
      ]
    );
  };

  // Filtered menu items
  const filteredItems = useMemo(() => {
    if (!searchText || !searchText.trim()) return menuItems;
    const lower = searchText.toLowerCase().trim();
    return menuItems.filter(
      (it) =>
        (it.name || it.itemName || "").toLowerCase().includes(lower) ||
        (it.category || "").toLowerCase().includes(lower) ||
        (it.dietType || "").toLowerCase().includes(lower)
    );
  }, [menuItems, searchText]);

  return (
    <SafeAreaView
      style={[
        styles.safeArea,
        { backgroundColor: darkMode ? theme.background : "#f8fafc" },
      ]}
    >
      <StatusBar
        barStyle={darkMode ? "light-content" : "dark-content"}
        backgroundColor={darkMode ? theme.card : "#ffffff"}
      />

      {/* HIDDEN BLUETOOTH / HARDWARE GUN SCANNER INPUT */}
      <View style={{ width: 0, height: 0, opacity: 0, position: "absolute" }}>
        <TextInput
          ref={hiddenScannerRef}
          autoFocus={true}
          showSoftInputOnFocus={false}
          blurOnSubmit={false}
        />
      </View>

      {/* TOP HEADER (Matching Purchase Scan Image 2) */}
      <View
        style={[
          styles.topHeader,
          {
            backgroundColor: darkMode ? theme.card : "#ffffff",
            borderBottomColor: darkMode ? "#334155" : "#e2e8f0",
          },
        ]}
      >
        <View style={{ flexDirection: "row", alignItems: "center", flex: 1, marginRight: 8 }}>
          <TouchableOpacity
            focusable={false}
            onPress={() => {
              if (navigation?.canGoBack?.()) {
                navigation.goBack();
              } else {
                navigation.navigate("Dashboard");
              }
            }}
            style={[
              styles.headerBackBtn,
              { backgroundColor: darkMode ? "#1e293b" : "#f1f5f9" },
            ]}
            activeOpacity={0.7}
          >
            <Icon name="arrow-left" size={22} color={theme.text || "#1e293b"} />
          </TouchableOpacity>

          <View
            style={[
              styles.shopBadge,
              { backgroundColor: darkMode ? "#1e293b" : "#eef2ff" },
            ]}
          >
            <Icon name="silverware-fork-knife" size={18} color="#6366f1" />
            <Text
              style={[
                styles.shopNameText,
                { color: darkMode ? "#f8fafc" : "#6366f1" },
              ]}
              numberOfLines={1}
            >
              {shopName}
            </Text>
          </View>
        </View>

        <Text style={{ fontSize: 11, color: theme.subText || "#64748b", fontWeight: "600" }}>
          Plan: {userPlan}
        </Text>
      </View>

      {/* RESPONSIVE MASTER LAYOUT */}
      <View style={[styles.mainLayout, isLandscape && styles.landscapeMainLayout]}>
        {/* CAMERA SECTION & SEARCH BAR */}
        <View style={[styles.leftSection, isLandscape && styles.landscapeLeftSection, isPosSplit && { flex: 0.44 }]}>
          <View
            style={[
              styles.cameraOuterWrapper,
              isLandscape && styles.landscapeCameraOuterWrapper,
              { height: foodCameraHeight, backgroundColor: theme.background || "#f8fafc" },
            ]}
          >
            <View style={styles.cameraFrameContainer}>
              {device && isCameraActive && hasPermission ? (
                <Camera
                  ref={cameraRef}
                  style={StyleSheet.absoluteFill}
                  device={device}
                  isActive={isCameraActive}
                  photo={true}
                  codeScanner={codeScanner}
                  torch={device?.hasTorch ? torch : "off"}
                  onError={(error) => console.log("[FoodScanScreen] Camera error:", error)}
                />
              ) : (
                <View
                  style={[
                    StyleSheet.absoluteFill,
                    {
                      backgroundColor: "#000000",
                      justifyContent: "center",
                      alignItems: "center",
                    },
                  ]}
                >
                  <Icon name="camera-off" size={40} color="#64748b" />
                  <Text
                    style={{
                      color: "#94a3b8",
                      fontSize: 12,
                      marginTop: 6,
                      fontWeight: "600",
                    }}
                  >
                    Camera Paused
                  </Text>
                </View>
              )}

              {/* CAMERA OVERLAYS & CONTROLS */}
              <View style={styles.overlay}>
                <View style={styles.cameraControlRow}>
                  {/* Torch Toggle */}
                  <TouchableOpacity
                    focusable={false}
                    style={styles.actionCircleBtn}
                    onPress={() => setTorch((prev) => (prev === "on" ? "off" : "on"))}
                    activeOpacity={0.8}
                  >
                    <Icon
                      name={torch === "on" ? "flash" : "flash-off"}
                      size={20}
                      color="#fff"
                    />
                  </TouchableOpacity>

                  {/* Switch Front/Back Camera */}
                  <TouchableOpacity
                    focusable={false}
                    style={styles.actionCircleBtn}
                    onPress={() =>
                      setCameraPosition((prev) => (prev === "back" ? "front" : "back"))
                    }
                    activeOpacity={0.8}
                  >
                    <Icon name="camera-flip" size={20} color="#fff" />
                  </TouchableOpacity>

                  {/* Pause / Resume Camera */}
                  <TouchableOpacity
                    focusable={false}
                    activeOpacity={0.8}
                    onPress={() => {
                      setCameraEnabled((prev) => {
                        const next = !prev;
                        if (!next) setTorch("off");
                        return next;
                      });
                    }}
                    style={styles.actionCircleBtn}
                  >
                    <Icon
                      name={
                        cameraEnabled
                          ? "pause-circle-outline"
                          : "play-circle-outline"
                      }
                      size={20}
                      color="#fff"
                    />
                  </TouchableOpacity>
                </View>

                {/* GREEN CORNER SCAN FRAME - DIRECT TAP TO SCAN MENU TEXT */}
                <View style={styles.scanRow}>
                  <TouchableOpacity
                    activeOpacity={0.88}
                    onPress={handleScanMenuText}
                    style={[
                      styles.salesScanBox,
                      isLandscape && styles.tabletSalesScanBox,
                    ]}
                  >
                    <View style={[styles.corner, styles.topLeft]} />
                    <View style={[styles.corner, styles.topRight]} />
                    <View style={[styles.corner, styles.bottomLeft]} />
                    <View style={[styles.corner, styles.bottomRight]} />

                    {/* Animated Laser Scanning Line */}
                    <Animated.View
                      style={[
                        styles.laserLine,
                        {
                          transform: [
                            {
                              translateY: scanLineAnim.interpolate({
                                inputRange: [0, 1],
                                outputRange: [-40, 40],
                              }),
                            },
                          ],
                        },
                      ]}
                    />

                    <Text style={styles.scanText}>Camera / Menu OCR Active</Text>
                    <Text
                      style={{
                        color: "rgba(255,255,255,0.85)",
                        fontSize: 11,
                        marginTop: 1,
                        textAlign: "center",
                      }}
                    >
                      Point at Menu & Tap Below to Scan
                    </Text>

                    {/* 📸 DIRECT TEXT SCAN BUTTON (NO OPTION DIALOGS) */}
                    <TouchableOpacity
                      activeOpacity={0.8}
                      onPress={handleScanMenuText}
                      style={styles.instantScanBtn}
                    >
                      <Icon name="text-recognition" size={16} color="#fff" style={{ marginRight: 6 }} />
                      <Text style={styles.instantScanBtnText}>📸 SCAN MENU TEXT</Text>
                    </TouchableOpacity>

                    <View
                      style={{
                        backgroundColor: "#6366f1",
                        paddingHorizontal: 8,
                        paddingVertical: 2,
                        borderRadius: 6,
                        marginTop: 4,
                      }}
                    >
                      <Text
                        style={{
                          color: "#fff",
                          fontWeight: "bold",
                          fontSize: 9,
                        }}
                      >
                        LOCAL MODE
                      </Text>
                    </View>
                  </TouchableOpacity>
                </View>
              </View>
            </View>
          </View>

          {/* 🔍 SEARCH BAR & ACTION BUTTONS ROW (Matching Image 2) */}
          <View
            style={[
              styles.searchRowContainer,
              {
                backgroundColor: theme.card || "#ffffff",
                paddingHorizontal: isLandscape ? 0 : 16,
              },
            ]}
          >
            {/* Search Input */}
            <TextInput
              placeholder="Search local inventory..."
              value={searchText}
              placeholderTextColor={darkMode ? "#94a3b8" : "#64748b"}
              onChangeText={setSearchText}
              onBlur={focusGunScanner}
              style={{
                flex: 1,
                backgroundColor: darkMode ? "#1e293b" : "#f8fafc",
                borderWidth: 1,
                borderColor: darkMode ? "#334155" : "#cbd5e1",
                paddingHorizontal: 12,
                borderRadius: 12,
                color: theme.text || "#0f172a",
                height: 44,
                fontSize: 14,
              }}
            />

            {/* 📄 DOCUMENT / GALLERY BUTTON (Blue Button #0ea5e9 in Image 2) */}
            <TouchableOpacity
              activeOpacity={0.7}
              onPress={handleOpenDocumentOptions}
              style={{
                width: 44,
                height: 44,
                backgroundColor: "#0ea5e9",
                borderRadius: 12,
                justifyContent: "center",
                alignItems: "center",
                marginLeft: 8,
              }}
            >
              <Icon name="file-document-outline" size={22} color="#fff" />
            </TouchableOpacity>

            {/* ➕ MANUAL ADD FOODS BUTTON (Purple Button #6366f1 in Image 2) -> Navigates to Image 3 */}
            <TouchableOpacity
              activeOpacity={0.7}
              onPress={() => {
                navigation.navigate("AddFoods");
              }}
              style={{
                width: 44,
                height: 44,
                backgroundColor: "#6366f1",
                borderRadius: 12,
                justifyContent: "center",
                alignItems: "center",
                marginLeft: 8,
              }}
            >
              <Icon name="plus" size={22} color="#fff" />
            </TouchableOpacity>
          </View>
        </View>

        {/* 📋 SCANNED ITEMS SECTION (Matching Image 2) */}
        <View style={styles.rightSection}>
          <View
            style={{
              paddingHorizontal: 16,
              paddingTop: 8,
              paddingBottom: 4,
              flexDirection: "row",
              justifyContent: "space-between",
              alignItems: "center",
            }}
          >
            <Text
              style={{
                fontSize: 16,
                fontWeight: "800",
                color: darkMode ? "#f8fafc" : "#0f172a",
              }}
            >
              Scanned Items
            </Text>
            <View
              style={{
                backgroundColor: darkMode ? "#334155" : "#e2e8f0",
                paddingHorizontal: 8,
                paddingVertical: 2,
                borderRadius: 10,
              }}
            >
              <Text
                style={{
                  fontSize: 12,
                  fontWeight: "700",
                  color: darkMode ? "#cbd5e1" : "#475569",
                }}
              >
                {filteredItems.length}
              </Text>
            </View>
          </View>

          {loadingItems ? (
            <View style={{ padding: 24, alignItems: "center" }}>
              <ActivityIndicator size="small" color="#6366f1" />
            </View>
          ) : (
            <FlatList
              data={filteredItems}
              keyExtractor={(item) => item.id || String(Math.random())}
              contentContainerStyle={{ paddingHorizontal: 16, paddingBottom: 16 }}
              showsVerticalScrollIndicator={false}
              ListEmptyComponent={
                <View style={styles.emptyContainer}>
                  <Icon
                    name="silverware-clean"
                    size={44}
                    color={darkMode ? "#475569" : "#cbd5e1"}
                  />
                  <Text
                    style={{
                      fontSize: 15,
                      fontWeight: "700",
                      color: darkMode ? "#94a3b8" : "#64748b",
                      marginTop: 10,
                    }}
                  >
                    No items scanned yet
                  </Text>
                  <Text
                    style={{
                      fontSize: 12,
                      color: darkMode ? "#64748b" : "#94a3b8",
                      textAlign: "center",
                      marginTop: 4,
                      paddingHorizontal: 20,
                    }}
                  >
                    Point camera at a menu card and tap "SCAN MENU TEXT", or tap + to add dishes manually.
                  </Text>
                </View>
              }
              renderItem={({ item }) => {
                const isVeg = item.dietType === "veg";
                const isEgg = item.dietType === "egg";
                const dietColor = isVeg
                  ? "#16a34a"
                  : isEgg
                  ? "#d97706"
                  : "#dc2626";

                return (
                  <View
                    style={[
                      styles.foodCard,
                      {
                        backgroundColor: darkMode ? "#1e293b" : "#ffffff",
                        borderColor: darkMode ? "#334155" : "#e2e8f0",
                      },
                    ]}
                  >
                    <View style={{ flexDirection: "row", alignItems: "center", flex: 1, marginRight: 8 }}>
                      {/* Veg / Non-Veg Indicator */}
                      <View
                        style={[
                          styles.dietBadge,
                          { borderColor: dietColor },
                        ]}
                      >
                        <Icon
                          name={
                            isVeg
                              ? "circle"
                              : isEgg
                              ? "egg"
                              : "triangle"
                          }
                          size={10}
                          color={dietColor}
                        />
                      </View>

                      <View style={{ marginLeft: 10, flex: 1 }}>
                        <Text
                          style={[
                            styles.foodNameText,
                            { color: darkMode ? "#f8fafc" : "#0f172a" },
                          ]}
                          numberOfLines={1}
                        >
                          {item.name || item.itemName}
                        </Text>
                        <View style={{ flexDirection: "row", alignItems: "center", marginTop: 2 }}>
                          <Text
                            style={{
                              fontSize: 11,
                              color: darkMode ? "#94a3b8" : "#64748b",
                            }}
                          >
                            {item.category || "Main Course"}
                          </Text>
                          <Text
                            style={{
                              fontSize: 12,
                              fontWeight: "700",
                              color: "#16a34a",
                              marginLeft: 10,
                            }}
                          >
                            ₹ {item.price || item.salesPrice || 0}
                          </Text>
                        </View>
                      </View>
                    </View>

                    {/* Edit & Delete Buttons */}
                    <View style={{ flexDirection: "row", alignItems: "center" }}>
                      <TouchableOpacity
                        activeOpacity={0.7}
                        onPress={() =>
                          navigation.navigate("AddFoods", { itemToEdit: item })
                        }
                        style={{
                          backgroundColor: "#22c55e",
                          paddingHorizontal: 8,
                          paddingVertical: 5,
                          borderRadius: 6,
                          marginRight: 6,
                        }}
                      >
                        <Text style={{ color: "#fff", fontSize: 11, fontWeight: "bold" }}>
                          Edit
                        </Text>
                      </TouchableOpacity>

                      <TouchableOpacity
                        activeOpacity={0.7}
                        onPress={() => handleDeleteFood(item)}
                        style={{
                          backgroundColor: "#ef4444",
                          paddingHorizontal: 8,
                          paddingVertical: 5,
                          borderRadius: 6,
                        }}
                      >
                        <Text style={{ color: "#fff", fontSize: 11, fontWeight: "bold" }}>
                          Delete
                        </Text>
                      </TouchableOpacity>
                    </View>
                  </View>
                );
              }}
            />
          )}

          {/* BOTTOM BILL / SUMMARY BAR (Matching Image 2) */}
          <View
            style={[
              styles.billSummaryBox,
              { backgroundColor: darkMode ? "#1e293b" : "#0f172a" },
            ]}
          >
            <View
              style={{
                flexDirection: "row",
                alignItems: "center",
                marginBottom: 6,
              }}
            >
              <Icon
                name="receipt"
                size={18}
                color="#fff"
                style={{ marginRight: 6 }}
              />
              <Text style={{ color: "#fff", fontSize: 15, fontWeight: "700" }}>
                Bill (LOCAL)
              </Text>
            </View>

            <View
              style={{
                borderTopWidth: 1,
                borderTopColor: "rgba(255,255,255,0.1)",
                paddingTop: 6,
                marginTop: 2,
                flexDirection: "row",
                justifyContent: "space-between",
                alignItems: "center",
              }}
            >
              <Text style={{ color: "#fff", fontWeight: "bold", fontSize: 13 }}>
                Total:
              </Text>
              <Text
                style={{
                  color: "#22c55e",
                  fontWeight: "bold",
                  fontSize: 16,
                }}
              >
                ₹ 0
              </Text>
            </View>

            {/* INTEGRATED BOTTOM BUTTON (Matching Image 2) */}
            <View style={{ flexDirection: "row", marginTop: 8, gap: 8 }}>
              <TouchableOpacity
                activeOpacity={0.85}
                onPress={() => navigation.navigate("AddFoods")}
                style={{
                  flex: 1,
                  backgroundColor: "#6366f1",
                  padding: 12,
                  borderRadius: 12,
                  alignItems: "center",
                  flexDirection: "row",
                  justifyContent: "center",
                }}
              >
                <Icon name="plus" size={16} color="#fff" style={{ marginRight: 6 }} />
                <Text
                  style={{
                    color: "#fff",
                    textAlign: "center",
                    fontWeight: "bold",
                    fontSize: 13,
                  }}
                >
                  Add Foods (Manual)
                </Text>
              </TouchableOpacity>

              <TouchableOpacity
                activeOpacity={0.85}
                onPress={() => navigation.navigate("Sales")}
                style={{
                  flex: 1,
                  backgroundColor: "#16a34a",
                  padding: 12,
                  borderRadius: 12,
                  alignItems: "center",
                }}
              >
                <Text
                  style={{
                    color: "#fff",
                    textAlign: "center",
                    fontWeight: "bold",
                    fontSize: 13,
                  }}
                >
                  View Sales Billing
                </Text>
              </TouchableOpacity>
            </View>
          </View>
        </View>
      </View>

      {/* ⏳ MENU SCANNING LOADER MODAL */}
      <Modal visible={menuScanningLoading} transparent animationType="fade">
        <View style={styles.loaderModalBg}>
          <View
            style={[
              styles.loaderModalBox,
              { backgroundColor: darkMode ? "#1e293b" : "#ffffff" },
            ]}
          >
            <View style={styles.loaderIconCircle}>
              <Icon name="text-recognition" size={30} color="#0284c7" />
            </View>
            <ActivityIndicator size="large" color="#0284c7" style={{ marginBottom: 12 }} />
            <Text
              style={{
                fontSize: 16,
                fontWeight: "800",
                color: darkMode ? "#ffffff" : "#0f172a",
                textAlign: "center",
              }}
            >
              Scanning Menu Text
            </Text>
            <Text
              style={{
                fontSize: 12,
                color: "#64748b",
                textAlign: "center",
                marginTop: 6,
                lineHeight: 18,
              }}
            >
              {menuScanStatusText ||
                "AI is reading dishes, categories, and prices from the menu text..."}
            </Text>
          </View>
        </View>
      </Modal>

      {/* 📋 EXTRACTED MENU ITEMS CONFIRMATION MODAL */}
      <Modal
        visible={extractedMenuModalVisible}
        transparent
        animationType="slide"
        onRequestClose={() => setExtractedMenuModalVisible(false)}
      >
        <View style={styles.modalBg}>
          <View
            style={[
              styles.extractedModalContainer,
              { backgroundColor: darkMode ? "#0f172a" : "#ffffff" },
            ]}
          >
            {/* Header */}
            <View
              style={{
                flexDirection: "row",
                justifyContent: "space-between",
                alignItems: "center",
                paddingHorizontal: 16,
                paddingVertical: 14,
                borderBottomWidth: 1,
                borderBottomColor: darkMode ? "#1e293b" : "#f1f5f9",
              }}
            >
              <View>
                <Text
                  style={{
                    fontSize: 16,
                    fontWeight: "800",
                    color: darkMode ? "#f8fafc" : "#0f172a",
                  }}
                >
                  Extracted Menu Dishes
                </Text>
                <Text style={{ fontSize: 12, color: "#64748b", marginTop: 2 }}>
                  {extractedItems.length} {extractedItems.length === 1 ? "dish" : "dishes"} detected by AI
                </Text>
              </View>

              <TouchableOpacity
                onPress={() => setExtractedMenuModalVisible(false)}
                style={{ padding: 4 }}
              >
                <Icon name="close" size={22} color={darkMode ? "#cbd5e1" : "#64748b"} />
              </TouchableOpacity>
            </View>

            {/* Extracted Items List */}
            <FlatList
              data={extractedItems}
              keyExtractor={(_, idx) => String(idx)}
              contentContainerStyle={{ padding: 16 }}
              renderItem={({ item, index }) => {
                return (
                  <View
                    style={[
                      styles.extractedItemCard,
                      {
                        backgroundColor: darkMode ? "#1e293b" : "#f8fafc",
                        borderColor: darkMode ? "#334155" : "#e2e8f0",
                      },
                    ]}
                  >
                    <View style={{ flex: 1 }}>
                      {/* Name input */}
                      <TextInput
                        value={item.name}
                        onChangeText={(txt) => updateExtractedItem(index, "name", txt)}
                        placeholder="Dish Name"
                        placeholderTextColor="#94a3b8"
                        style={{
                          fontSize: 14,
                          fontWeight: "700",
                          color: darkMode ? "#f8fafc" : "#0f172a",
                          paddingVertical: 2,
                          paddingHorizontal: 0,
                        }}
                      />

                      {/* Category & Diet toggle */}
                      <View style={{ flexDirection: "row", alignItems: "center", marginTop: 6, gap: 6 }}>
                        <TextInput
                          value={item.category}
                          onChangeText={(txt) => updateExtractedItem(index, "category", txt)}
                          placeholder="Category"
                          placeholderTextColor="#94a3b8"
                          style={{
                            fontSize: 11,
                            backgroundColor: darkMode ? "#0f172a" : "#ffffff",
                            borderWidth: 1,
                            borderColor: darkMode ? "#334155" : "#cbd5e1",
                            borderRadius: 6,
                            paddingHorizontal: 8,
                            paddingVertical: 3,
                            color: darkMode ? "#cbd5e1" : "#475569",
                          }}
                        />

                        {/* Diet Toggle */}
                        <TouchableOpacity
                          activeOpacity={0.7}
                          onPress={() => {
                            const nextDiet =
                              item.dietType === "veg"
                                ? "non-veg"
                                : item.dietType === "non-veg"
                                ? "egg"
                                : "veg";
                            updateExtractedItem(index, "dietType", nextDiet);
                          }}
                          style={{
                            flexDirection: "row",
                            alignItems: "center",
                            backgroundColor:
                              item.dietType === "veg"
                                ? "#dcfce7"
                                : item.dietType === "egg"
                                ? "#fef3c7"
                                : "#fee2e2",
                            paddingHorizontal: 8,
                            paddingVertical: 4,
                            borderRadius: 6,
                          }}
                        >
                          <Icon
                            name={
                              item.dietType === "veg"
                                ? "circle"
                                : item.dietType === "egg"
                                ? "egg"
                                : "triangle"
                            }
                            size={10}
                            color={
                              item.dietType === "veg"
                                ? "#16a34a"
                                : item.dietType === "egg"
                                ? "#d97706"
                                : "#dc2626"
                            }
                            style={{ marginRight: 4 }}
                          />
                          <Text
                            style={{
                              fontSize: 11,
                              fontWeight: "700",
                              color:
                                item.dietType === "veg"
                                  ? "#16a34a"
                                  : item.dietType === "egg"
                                  ? "#d97706"
                                  : "#dc2626",
                            }}
                          >
                            {item.dietType === "veg"
                              ? "Veg"
                              : item.dietType === "egg"
                              ? "Egg"
                              : "Non-Veg"}
                          </Text>
                        </TouchableOpacity>
                      </View>
                    </View>

                    {/* Price Input & Delete */}
                    <View style={{ alignItems: "flex-end", marginLeft: 10 }}>
                      <View style={{ flexDirection: "row", alignItems: "center" }}>
                        <Text
                          style={{
                            fontSize: 13,
                            fontWeight: "700",
                            color: "#16a34a",
                            marginRight: 4,
                          }}
                        >
                          ₹
                        </Text>
                        <TextInput
                          value={String(item.price || "")}
                          onChangeText={(txt) =>
                            updateExtractedItem(index, "price", txt.replace(/[^0-9.]/g, ""))
                          }
                          placeholder="Price"
                          keyboardType="numeric"
                          placeholderTextColor="#94a3b8"
                          style={{
                            fontSize: 14,
                            fontWeight: "800",
                            color: "#16a34a",
                            minWidth: 44,
                            textAlign: "right",
                            backgroundColor: darkMode ? "#0f172a" : "#ffffff",
                            borderWidth: 1,
                            borderColor: darkMode ? "#334155" : "#cbd5e1",
                            borderRadius: 6,
                            paddingHorizontal: 6,
                            paddingVertical: 2,
                          }}
                        />
                      </View>

                      <TouchableOpacity
                        onPress={() => deleteExtractedItem(index)}
                        style={{ marginTop: 8, padding: 4 }}
                      >
                        <Icon name="trash-can-outline" size={18} color="#ef4444" />
                      </TouchableOpacity>
                    </View>
                  </View>
                );
              }}
            />

            {/* Bottom Actions */}
            <View
              style={{
                flexDirection: "row",
                padding: 16,
                borderTopWidth: 1,
                borderTopColor: darkMode ? "#1e293b" : "#f1f5f9",
                gap: 10,
              }}
            >
              <TouchableOpacity
                onPress={() => setExtractedMenuModalVisible(false)}
                style={{
                  flex: 1,
                  paddingVertical: 12,
                  borderRadius: 12,
                  backgroundColor: darkMode ? "#334155" : "#e2e8f0",
                  alignItems: "center",
                }}
              >
                <Text
                  style={{
                    color: darkMode ? "#cbd5e1" : "#475569",
                    fontWeight: "700",
                  }}
                >
                  Cancel
                </Text>
              </TouchableOpacity>

              <TouchableOpacity
                disabled={savingExtracted}
                onPress={handleConfirmExtractedMenu}
                style={{
                  flex: 2,
                  paddingVertical: 12,
                  borderRadius: 12,
                  backgroundColor: "#16a34a",
                  alignItems: "center",
                  flexDirection: "row",
                  justifyContent: "center",
                }}
              >
                {savingExtracted ? (
                  <ActivityIndicator size="small" color="#fff" />
                ) : (
                  <>
                    <Icon name="check-bold" size={16} color="#fff" style={{ marginRight: 6 }} />
                    <Text style={{ color: "#fff", fontWeight: "800" }}>
                      Add All ({extractedItems.length}) to Menu
                    </Text>
                  </>
                )}
              </TouchableOpacity>
            </View>
          </View>
        </View>
      </Modal>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safeArea: {
    flex: 1,
  },
  topHeader: {
    height: 60,
    width: "100%",
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    paddingHorizontal: 16,
    borderBottomWidth: 1,
    elevation: 2,
    marginTop: Platform.OS === "android" ? StatusBar.currentHeight || 24 : 0,
  },
  headerBackBtn: {
    padding: 8,
    marginRight: 8,
    borderRadius: 20,
  },
  shopBadge: {
    flexDirection: "row",
    alignItems: "center",
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: 20,
  },
  shopNameText: {
    fontSize: 16,
    fontWeight: "800",
    marginLeft: 6,
  },

  mainLayout: {
    flex: 1,
    flexDirection: "column",
  },
  landscapeMainLayout: {
    flexDirection: "row",
    padding: 12,
    gap: 14,
  },

  leftSection: {
    width: "100%",
  },
  landscapeLeftSection: {
    flex: 0.52,
    height: "100%",
    justifyContent: "flex-start",
  },

  rightSection: {
    flex: 1,
  },

  cameraOuterWrapper: {
    height: 260,
    width: "100%",
    paddingHorizontal: 16,
    paddingTop: 12,
    paddingBottom: 8,
  },
  landscapeCameraOuterWrapper: {
    height: 175,
    flex: 0,
    paddingHorizontal: 0,
    paddingTop: 0,
    paddingBottom: 0,
  },
  cameraFrameContainer: {
    flex: 1,
    overflow: "hidden",
    backgroundColor: "#000",
    borderRadius: 20,
    elevation: 4,
  },
  overlay: {
    ...StyleSheet.absoluteFillObject,
    justifyContent: "center",
    alignItems: "center",
  },
  cameraControlRow: {
    position: "absolute",
    top: 10,
    right: 10,
    zIndex: 10,
    flexDirection: "row",
  },
  actionCircleBtn: {
    width: 34,
    height: 34,
    borderRadius: 17,
    backgroundColor: "rgba(0,0,0,0.6)",
    justifyContent: "center",
    alignItems: "center",
    marginLeft: 8,
    borderWidth: 1,
    borderColor: "rgba(255,255,255,0.2)",
  },
  scanRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    padding: 0,
  },
  salesScanBox: {
    width: "82%",
    height: 155,
    justifyContent: "center",
    alignItems: "center",
    backgroundColor: "rgba(0,0,0,0.15)",
    borderRadius: 16,
    marginTop: 38,
    position: "relative",
  },
  tabletSalesScanBox: {
    width: "90%",
    height: 120,
  },
  corner: {
    position: "absolute",
    width: 20,
    height: 20,
    borderColor: "#22c55e",
  },
  topLeft: {
    top: 0,
    left: 0,
    borderTopWidth: 4,
    borderLeftWidth: 4,
    borderTopLeftRadius: 8,
  },
  topRight: {
    top: 0,
    right: 0,
    borderTopWidth: 4,
    borderRightWidth: 4,
    borderTopRightRadius: 8,
  },
  bottomLeft: {
    bottom: 0,
    left: 0,
    borderBottomWidth: 4,
    borderLeftWidth: 4,
    borderBottomLeftRadius: 8,
  },
  bottomRight: {
    bottom: 0,
    right: 0,
    borderBottomWidth: 4,
    borderRightWidth: 4,
    borderBottomRightRadius: 8,
  },
  laserLine: {
    position: "absolute",
    width: "90%",
    height: 2,
    backgroundColor: "#22c55e",
    shadowColor: "#22c55e",
    shadowOffset: { width: 0, height: 0 },
    shadowOpacity: 0.9,
    shadowRadius: 4,
    elevation: 4,
  },
  scanText: {
    color: "#22c55e",
    marginTop: 2,
    fontSize: 13,
    fontWeight: "800",
    textAlign: "center",
  },
  instantScanBtn: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: "#16a34a",
    paddingHorizontal: 14,
    paddingVertical: 7,
    borderRadius: 20,
    marginTop: 8,
    borderWidth: 1.5,
    borderColor: "#4ade80",
    shadowColor: "#16a34a",
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.4,
    shadowRadius: 4,
    elevation: 3,
  },
  instantScanBtnText: {
    color: "#ffffff",
    fontWeight: "900",
    fontSize: 11,
    letterSpacing: 0.5,
  },

  searchRowContainer: {
    flexDirection: "row",
    alignItems: "center",
    paddingVertical: 8,
  },

  foodCard: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    padding: 10,
    borderRadius: 12,
    borderWidth: 1,
    marginBottom: 8,
  },
  dietBadge: {
    width: 18,
    height: 18,
    borderWidth: 1.5,
    borderRadius: 4,
    justifyContent: "center",
    alignItems: "center",
  },
  foodNameText: {
    fontSize: 14,
    fontWeight: "700",
  },

  emptyContainer: {
    alignItems: "center",
    justifyContent: "center",
    paddingVertical: 36,
  },

  billSummaryBox: {
    padding: 12,
    borderTopLeftRadius: 18,
    borderTopRightRadius: 18,
    elevation: 8,
  },

  loaderModalBg: {
    flex: 1,
    backgroundColor: "rgba(15, 23, 42, 0.75)",
    justifyContent: "center",
    alignItems: "center",
    padding: 24,
  },
  loaderModalBox: {
    padding: 24,
    borderRadius: 20,
    alignItems: "center",
    width: "85%",
    maxWidth: 340,
  },
  loaderIconCircle: {
    width: 64,
    height: 64,
    borderRadius: 32,
    backgroundColor: "#e0f2fe",
    justifyContent: "center",
    alignItems: "center",
    marginBottom: 16,
  },

  modalBg: {
    flex: 1,
    backgroundColor: "rgba(0,0,0,0.5)",
    justifyContent: "flex-end",
  },
  extractedModalContainer: {
    maxHeight: "85%",
    borderTopLeftRadius: 24,
    borderTopRightRadius: 24,
  },
  extractedItemCard: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    padding: 12,
    borderRadius: 12,
    borderWidth: 1,
    marginBottom: 10,
  },
});
