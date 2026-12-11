"use strict";

const VALID_TASKBAR_POSITIONS = new Set(["BOTTOM", "TOP", "LEFT", "RIGHT"]);
const VALID_TRAY_ICONS = new Set(["icon", "mdl2", "fluent"]);
const MUELLE_DOCK_OVERLAY_CLEARANCE = 112;

function getWorkAreaInsets(bounds, workArea) {
  if (!bounds || !workArea) {
    return { top: 0, bottom: 0, left: 0, right: 0 };
  }
  const top = Math.max(0, workArea.y - bounds.y);
  const left = Math.max(0, workArea.x - bounds.x);
  const bottom = Math.max(0, (bounds.y + bounds.height) - (workArea.y + workArea.height));
  const right = Math.max(0, (bounds.x + bounds.width) - (workArea.x + workArea.width));
  return { top, bottom, left, right };
}

function isPointInsideRect(point, rect) {
  if (!point || !rect) return false;
  return (
    Number.isFinite(point.x) &&
    Number.isFinite(point.y) &&
    point.x >= rect.x &&
    point.x <= rect.x + rect.width &&
    point.y >= rect.y &&
    point.y <= rect.y + rect.height
  );
}

function isRestrictedTrayHostEnvironment({ taskbarEnv, bounds, workArea } = {}) {
  if (taskbarEnv && taskbarEnv.isRestrictedTrayHost === true) {
    return true;
  }
  if (taskbarEnv && taskbarEnv.nativeTaskbarVisible === false && bounds && workArea) {
    const insets = getWorkAreaInsets(bounds, workArea);
    if (insets.top >= 18) {
      return true;
    }
  }
  return false;
}

function resolveEdgeFromCursor(bounds, workArea, insets, cursorPoint) {
  if (!isPointInsideRect(cursorPoint, bounds)) {
    return null;
  }

  // Strong signal: click lands inside an explicit reserved AppBar inset band.
  if (insets.top >= 18 && cursorPoint.y <= workArea.y + 14) {
    return { position: "TOP", gap: insets.top };
  }
  if (insets.bottom >= 18 && cursorPoint.y >= workArea.y + workArea.height - 14) {
    return { position: "BOTTOM", gap: insets.bottom };
  }
  if (insets.left >= 18 && cursorPoint.x <= workArea.x + 14) {
    return { position: "LEFT", gap: insets.left };
  }
  if (insets.right >= 18 && cursorPoint.x >= workArea.x + workArea.width - 14) {
    return { position: "RIGHT", gap: insets.right };
  }

  // Edge proximity fallback for auto-hidden or floating top/side menu bars.
  const topBand = Math.max(insets.top + 14, 44);
  const bottomBand = Math.max(insets.bottom + 14, 44);
  const leftBand = Math.max(insets.left + 14, 56);
  const rightBand = Math.max(insets.right + 14, 56);

  const dTop = Math.max(0, cursorPoint.y - bounds.y);
  const dBottom = Math.max(0, (bounds.y + bounds.height) - cursorPoint.y);
  const dLeft = Math.max(0, cursorPoint.x - bounds.x);
  const dRight = Math.max(0, (bounds.x + bounds.width) - cursorPoint.x);

  const nearTop = dTop <= topBand;
  const nearBottom = dBottom <= bottomBand;
  const nearLeft = dLeft <= leftBand;
  const nearRight = dRight <= rightBand;

  if (nearTop && !nearBottom) {
    if (nearLeft && dLeft < dTop && insets.left >= 18) return { position: "LEFT", gap: insets.left };
    if (nearRight && dRight < dTop && insets.right >= 18) return { position: "RIGHT", gap: insets.right };
    return { position: "TOP", gap: insets.top };
  }
  if (nearBottom && !nearTop) {
    if (nearLeft && dLeft < dBottom && insets.left >= 18) return { position: "LEFT", gap: insets.left };
    if (nearRight && dRight < dBottom && insets.right >= 18) return { position: "RIGHT", gap: insets.right };
    return { position: "BOTTOM", gap: insets.bottom };
  }
  if (nearLeft && !nearRight) return { position: "LEFT", gap: insets.left };
  if (nearRight && !nearLeft) return { position: "RIGHT", gap: insets.right };

  return null;
}

function getInsetForPosition(insets, position) {
  switch (position) {
    case "TOP": return insets.top;
    case "LEFT": return insets.left;
    case "RIGHT": return insets.right;
    default: return insets.bottom;
  }
}

function resolveTaskbarLayout({
  bounds,
  workArea,
  detectedTaskbarPos = false,
  detectedTaskbarHeight = 0,
  detectedTaskbarHide = false,
  taskbarEnv = null,
  overrideTaskbarPosition = false,
  overrideTaskbarGap = false,
  cursorPoint = null
} = {}) {
  const insets = getWorkAreaInsets(bounds, workArea);
  const nativeTaskbarVisible = taskbarEnv ? taskbarEnv.nativeTaskbarVisible !== false : true;
  const nativeEdge = (typeof taskbarEnv?.nativeEdge === "string" && VALID_TASKBAR_POSITIONS.has(taskbarEnv.nativeEdge.toUpperCase()))
    ? taskbarEnv.nativeEdge.toUpperCase()
    : null;
  const regPos = (typeof detectedTaskbarPos === "string" && VALID_TASKBAR_POSITIONS.has(detectedTaskbarPos.toUpperCase()))
    ? detectedTaskbarPos.toUpperCase()
    : null;

  let position = "BOTTOM";
  let gap = insets.bottom;
  let resolvedFromWorkAreaOrCursor = false;

  // 1. Click-cursor edge proximity (authoritative for third-party menu bars & auto-hidden top bars)
  const cursorMatch = resolveEdgeFromCursor(bounds, workArea, insets, cursorPoint);
  if (cursorMatch) {
    position = cursorMatch.position;
    gap = cursorMatch.gap;
    resolvedFromWorkAreaOrCursor = true;
  }

  // 2. Reserved WorkArea insets (e.g., Muelle top bar, or visible native taskbar on any edge).
  //    Never allow StuckRects3 auto-hide (which Muelle enables for the hidden bottom Shell_TrayWnd)
  //    to override a visible reserved top/side bar!
  if (!resolvedFromWorkAreaOrCursor) {
    if (!nativeTaskbarVisible) {
      if (insets.top >= 18) {
        position = "TOP";
        gap = insets.top;
        resolvedFromWorkAreaOrCursor = true;
      } else if (insets.left >= 24) {
        position = "LEFT";
        gap = insets.left;
        resolvedFromWorkAreaOrCursor = true;
      } else if (insets.right >= 24) {
        position = "RIGHT";
        gap = insets.right;
        resolvedFromWorkAreaOrCursor = true;
      } else if (insets.bottom >= 18) {
        position = "BOTTOM";
        gap = insets.bottom;
        resolvedFromWorkAreaOrCursor = true;
      }
    } else {
      if (insets.left > 0) {
        position = "LEFT";
        gap = insets.left;
        resolvedFromWorkAreaOrCursor = true;
      } else if (insets.top > 0) {
        position = "TOP";
        gap = insets.top;
        resolvedFromWorkAreaOrCursor = true;
      } else if (insets.right > 0) {
        position = "RIGHT";
        gap = insets.right;
        resolvedFromWorkAreaOrCursor = true;
      } else if (insets.bottom > 0) {
        position = "BOTTOM";
        gap = insets.bottom;
        resolvedFromWorkAreaOrCursor = true;
      }
    }
  }

  // 3. Only apply StuckRects3 auto-hide taskbar registry when no bar is actually reserving WorkArea.
  if (!resolvedFromWorkAreaOrCursor) {
    if (detectedTaskbarHide && regPos) {
      position = regPos;
      if (position === "TOP" || position === "BOTTOM") {
        gap = Number.isFinite(detectedTaskbarHeight) ? detectedTaskbarHeight : 0;
      } else {
        gap = 0;
      }
    } else if (nativeEdge) {
      position = nativeEdge;
      gap = getInsetForPosition(insets, position);
    }
  }

  // 4. Explicit user overrides always take precedence.
  let hasExplicitGapOverride = false;
  if (typeof overrideTaskbarPosition === "string") {
    const pos = overrideTaskbarPosition.toUpperCase();
    if (VALID_TASKBAR_POSITIONS.has(pos)) {
      position = pos;
      gap = getInsetForPosition(insets, position);
    }
  }

  if (typeof overrideTaskbarGap === "number" && Number.isFinite(overrideTaskbarGap)) {
    gap = overrideTaskbarGap;
    hasExplicitGapOverride = true;
  }

  const taskbarActuallyHidden = getInsetForPosition(insets, position) === 0;

  return {
    position,
    gap,
    taskbarActuallyHidden,
    hasExplicitGapOverride
  };
}

function clamp(value, min, max) {
  if (max < min) return min;
  return Math.min(Math.max(value, min), max);
}

function computePanelBounds({
  bounds,
  workArea,
  panelWidth,
  panelHeight,
  taskbar,
  cursorPoint = null,
  anchoredToTrayClick = false
}) {
  const workRight = workArea.x + workArea.width;
  const workBottom = workArea.y + workArea.height;
  const maxX = Math.max(workArea.x, workRight - panelWidth);
  const maxY = Math.max(workArea.y, workBottom - panelHeight);
  const gap = Number.isFinite(taskbar?.gap) ? taskbar.gap : 0;
  const useGapFromBounds = Boolean(taskbar?.taskbarActuallyHidden || taskbar?.hasExplicitGapOverride);

  let x = maxX;
  let y = maxY;

  if (taskbar?.position === "LEFT") {
    x = useGapFromBounds ? bounds.x + gap : workArea.x;
    y = maxY;
  } else if (taskbar?.position === "TOP") {
    y = useGapFromBounds ? bounds.y + gap : workArea.y;
    if (
      anchoredToTrayClick &&
      isPointInsideRect(cursorPoint, bounds) &&
      cursorPoint.y <= workArea.y + 48
    ) {
      const desiredX = Math.round(cursorPoint.x - panelWidth / 2);
      x = clamp(desiredX, workArea.x, maxX);
    } else {
      x = maxX;
    }
  } else if (taskbar?.position === "RIGHT") {
    x = useGapFromBounds ? (bounds.x + bounds.width - panelWidth - gap) : maxX;
    y = maxY;
  } else {
    // BOTTOM
    x = maxX;
    y = useGapFromBounds
      ? (bounds.y + bounds.height - panelHeight - gap)
      : maxY;
  }

  return {
    width: Math.round(panelWidth),
    height: Math.round(panelHeight),
    x: Math.round(x),
    y: Math.round(y)
  };
}

function computeOverlayBounds({
  bounds,
  workArea,
  panelWidth,
  panelHeight,
  taskbarEnv = null,
  taskbarPosition = null,
  detectedTaskbarHide = false,
  detectedTaskbarHeight = 0,
  overrideTaskbarGap = false
}) {
  const insets = getWorkAreaInsets(bounds, workArea);
  const taskbarActuallyHidden = bounds.height === workArea.height;
  const isMuelleTopShell =
    isRestrictedTrayHostEnvironment({ taskbarEnv, bounds, workArea }) ||
    (taskbarPosition === "TOP" && insets.bottom < 18);

  let gap = 0;
  if (taskbarActuallyHidden && detectedTaskbarHide) {
    gap = Number.isFinite(detectedTaskbarHeight) ? detectedTaskbarHeight : 0;
  }
  if (isMuelleTopShell && insets.bottom < 18) {
    // Muelle's floating bottom dock does not reserve a Win32 AppBar bottom inset;
    // lift the bottom-center OSD cleanly above the dock.
    gap = Math.max(gap, MUELLE_DOCK_OVERLAY_CLEARANCE);
  }
  if (typeof overrideTaskbarGap === "number" && Number.isFinite(overrideTaskbarGap)) {
    gap = overrideTaskbarGap;
  }

  const workBottom = workArea.y + workArea.height;
  const x = Math.round(workArea.x + ((workArea.width - panelWidth) / 2));
  const y = Math.round(clamp(workBottom - panelHeight - gap, workArea.y, Math.max(workArea.y, workBottom - panelHeight)));

  return {
    width: Math.round(panelWidth),
    height: Math.round(panelHeight),
    x,
    y
  };
}

function resolveTrayIconDescriptor({
  settingsIcon = "icon",
  systemUsesLightTheme,
  shouldUseDarkColors = true
} = {}) {
  let themeDir;
  if (systemUsesLightTheme === 1 || systemUsesLightTheme === true) {
    themeDir = "light";
  } else if (systemUsesLightTheme === 0 || systemUsesLightTheme === false) {
    themeDir = "dark";
  } else {
    themeDir = shouldUseDarkColors ? "dark" : "light";
  }

  const iconName = VALID_TRAY_ICONS.has(settingsIcon) ? settingsIcon : "icon";

  return {
    themeDir,
    iconName,
    icoRelativePath: `assets/tray-icons/${themeDir}/${iconName}.ico`,
    pngRelativePath: `assets/tray-icons/${themeDir}/${iconName}@2x.png`
  };
}

module.exports = {
  MUELLE_DOCK_OVERLAY_CLEARANCE,
  getWorkAreaInsets,
  isPointInsideRect,
  isRestrictedTrayHostEnvironment,
  resolveTaskbarLayout,
  computePanelBounds,
  computeOverlayBounds,
  resolveTrayIconDescriptor
};
