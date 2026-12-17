import { getResponsiveMetrics } from "../src/utils/responsive";

describe("getResponsiveMetrics", () => {
  test("detects 5.9 inch handheld portrait POS (360x720) cleanly", () => {
    const m = getResponsiveMetrics(360, 720);
    expect(m.isPortrait).toBe(true);
    expect(m.isCompact).toBe(true);
    expect(m.isPosSplit).toBe(false);
    expect(m.sidebarWidth).toBe(74);
    expect(m.posGridColumns).toBe(2);
    expect(m.billPanelWidth).toBe(0);
  });

  test("handles 5.9 inch handheld rotated to short landscape (720x360)", () => {
    const m = getResponsiveMetrics(720, 360);
    expect(m.isLandscape).toBe(true);
    expect(m.isShortLandscape).toBe(true);
    expect(m.isPosSplit).toBe(false);
    expect(m.posGridColumns).toBe(3);
  });

  test("enables 3-pane POS split layout on 15 inch landscape terminal (1920x1080)", () => {
    const m = getResponsiveMetrics(1920, 1080);
    expect(m.isLandscape).toBe(true);
    expect(m.isTablet).toBe(true);
    expect(m.isPosSplit).toBe(true);
    expect(m.isWide15Inch).toBe(true);
    expect(m.sidebarWidth).toBe(112);
    expect(m.billPanelWidth).toBe(410);
    expect(m.posGridColumns).toBe(5);
    expect(m.listColumns).toBe(3);
  });

  test("enables 3-pane POS split layout on 15 inch 1366x768 & 1280x720 terminals", () => {
    const m1366 = getResponsiveMetrics(1366, 768);
    expect(m1366.isPosSplit).toBe(true);
    expect(m1366.isWide15Inch).toBe(true);
    expect(m1366.billPanelWidth).toBe(375);
    expect(m1366.posGridColumns).toBe(4);

    const m1280 = getResponsiveMetrics(1280, 720);
    expect(m1280.isPosSplit).toBe(true);
    expect(m1280.billPanelWidth).toBe(375);
    expect(m1280.posGridColumns).toBe(4);
  });
});
