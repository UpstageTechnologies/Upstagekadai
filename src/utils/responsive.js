import { useMemo } from "react";
import { Platform, useWindowDimensions } from "react-native";

/**
 * Computes responsive layout metrics from current window dimensions.
 * Supports 5.9" handheld POS terminals (portrait & rotated landscape),
 * standard mobile devices, and 15" desktop/countertop POS touch screens.
 */
export function getResponsiveMetrics(width, height) {
  const safeW = Math.max(width || 360, 320);
  const safeH = Math.max(height || 640, 320);
  const minDim = Math.min(safeW, safeH);

  const isLandscape = safeW > safeH;
  const isPortrait = !isLandscape;
  const isCompact = isPortrait && safeW < 380; // 5.9" handheld POS (~360dp portrait)
  const isShortLandscape = isLandscape && safeH < 500; // Phone / 5.9" rotated to landscape
  const isTablet = Platform.isPad || minDim >= 600 || safeW >= 768;

  // 15" touch screen POS & large landscape tablets get side-by-side split panels
  const isPosSplit = isLandscape && safeW >= 900 && safeH >= 500;
  const isWide15Inch = isLandscape && safeW >= 1200 && safeH >= 600;

  const sidebarWidth = isPosSplit
    ? isWide15Inch
      ? 112
      : 98
    : isCompact
    ? 74
    : isShortLandscape
    ? 78
    : 86;

  const billPanelWidth = isPosSplit
    ? safeW >= 1500
      ? 410
      : isWide15Inch
      ? 375
      : 335
    : 0;

  const catalogWidth = Math.max(200, safeW - sidebarWidth - billPanelWidth - 20);
  const posGridColumns = isPosSplit
    ? Math.max(3, Math.min(5, Math.floor(catalogWidth / 185)))
    : isLandscape
    ? safeW >= 700
      ? 3
      : 2
    : safeW >= 768
    ? 4
    : safeW >= 600
    ? 3
    : 2;

  const listColumns = isWide15Inch ? 3 : isPosSplit || isTablet ? 2 : 1;
  const contentMaxWidth = isWide15Inch ? 1360 : isTablet ? 1180 : undefined;
  const modalMaxWidth = isPosSplit ? 540 : isTablet ? 480 : undefined;
  const horizPad = isCompact ? 12 : isTablet ? (isLandscape ? 28 : 24) : 16;

  return {
    width: safeW,
    height: safeH,
    minDim,
    isLandscape,
    isPortrait,
    isCompact,
    isShortLandscape,
    isTablet,
    isPosSplit,
    isWide15Inch,
    sidebarWidth,
    billPanelWidth,
    posGridColumns,
    listColumns,
    contentMaxWidth,
    modalMaxWidth,
    horizPad,
  };
}

/**
 * React hook returning reactive layout metrics on orientation / window changes.
 */
export function useResponsiveLayout() {
  const { width, height } = useWindowDimensions();
  return useMemo(() => getResponsiveMetrics(width, height), [width, height]);
}
