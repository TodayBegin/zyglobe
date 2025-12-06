import state from "./state.js";
import { UNIT_ZH } from "./data_layer.js";

export function setupInfoPanelDrag() {
  const panel = document.getElementById("infoPanel");
  if (!panel) return;

  let isDragging = false;
  let startX = 0;
  let startY = 0;
  let startLeft = 0;
  let startTop = 0;

  const header = document.getElementById("infoTitle") || panel;

  const onMouseDown = (e) => {
    if (e.button !== 0) return;
    isDragging = true;
    startX = e.clientX;
    startY = e.clientY;
    const rect = panel.getBoundingClientRect();
    if (panel.style.position !== "absolute") {
      panel.style.position = "absolute";
      panel.style.left = `${rect.left}px`;
      panel.style.top = `${rect.top}px`;
      panel.style.right = "auto";
      panel.style.bottom = "auto";
      panel.style.transform = "none";
    }
    startLeft = rect.left;
    startTop = rect.top;
    document.addEventListener("mousemove", onMouseMove);
    document.addEventListener("mouseup", onMouseUp);
    e.preventDefault();
  };

  const onMouseMove = (e) => {
    if (!isDragging) return;
    const dx = e.clientX - startX;
    const dy = e.clientY - startY;

    let newLeft = startLeft + dx;
    let newTop = startTop + dy;

    const maxLeft = window.innerWidth - panel.offsetWidth;
    const maxTop = window.innerHeight - panel.offsetHeight;
    if (newLeft < 0) newLeft = 0;
    if (newTop < 0) newTop = 0;
    if (newLeft > maxLeft) newLeft = maxLeft;
    if (newTop > maxTop) newTop = maxTop;

    panel.style.left = `${newLeft}px`;
    panel.style.top = `${newTop}px`;
    panel.style.right = "auto";
    panel.style.bottom = "auto";
  };

  const onMouseUp = () => {
    if (!isDragging) return;
    isDragging = false;
    document.removeEventListener("mousemove", onMouseMove);
    document.removeEventListener("mouseup", onMouseUp);
  };

  header.style.cursor = "move";
  header.addEventListener("mousedown", onMouseDown);
}

export function updateInfoPanel(feature) {
  const panel = document.getElementById("infoPanel");
  if (!panel) return;
  const titleEl = document.getElementById("infoTitle");
  const contentEl = document.getElementById("infoContent");
  const sourceEl = document.getElementById("infoSource");
  const meta = state.metricMeta || null;
  const unitRaw = meta && meta.unit ? meta.unit : "value";
  const unit = UNIT_ZH[unitRaw] || unitRaw;
  let label = meta && (meta.label || meta.nameZh || meta.name) ? (meta.label || meta.nameZh || meta.name) : "数据";
  
  // As requested, remove the unit from the label string, e.g. "国内生产总值 (现价美元)" -> "国内生产总值"
  label = label.replace(/\s*[(（][^)]*[)）]\s*/g, "").trim();

  if (!state.metricLoaded) {
    titleEl.textContent = "国家名称";
    contentEl.textContent = "点击一个国家，仅查看国家名称";
    if (sourceEl) sourceEl.textContent = "";
    return;
  }
  if (!feature) {
    const fromIndex = (state.metricsIndex && state.currentMetric) ? (state.metricsIndex.find((m) => m.key === state.currentMetric) || null) : null;
    const metricTitle = (meta && (meta.nameZh || meta.name)) || (fromIndex && (fromIndex.nameZh || fromIndex.name)) || (state.currentMetric || "Metric");
    titleEl.textContent = metricTitle;
    if (state.currentMetric === "country_names") {
      contentEl.textContent = "点击一个国家，仅查看国家名称";
    } else {
      contentEl.textContent = "点击一个国家查看 " + (label || "数据") + (unit ? "（" + unit + "）" : "");
    }
    if (sourceEl && state.metricMeta && state.currentMetric !== "country_names") {
      const sourceText = state.metricMeta.source && state.metricMeta.source.length ? "来源: " + state.metricMeta.source[0] : "";
      const updatedText = state.metricMeta.lastUpdated ? " | 更新: " + state.metricMeta.lastUpdated : "";
      sourceEl.textContent = sourceText + updatedText;
    }
    return;
  }
  const name = deriveCountryName(feature);
  const value = feature.__metricValue;
  titleEl.textContent = name;
  if (state.currentMetric === "country_names") {
    contentEl.textContent = "";
  } else {
    const displayValue = formatMetricValue(value, unit);
    let finalUnit = unit;
    if (finalUnit === "value") finalUnit = null;
    
    // If the label already contains the unit (e.g. "采矿和采石出口（亿美元）"), 
    // we might want to suppress the suffix unit to avoid redundancy, 
    // BUT the user specifically asked for the unit to be correct in the suffix too.
    // The issue is that `label` might have been updated to "亿美元" but `unit` variable here 
    // is derived from `UNIT_ZH[unitRaw] || unitRaw` at the top of the function.
    // If `unitRaw` was updated in state.metricMeta, `unit` should be correct.
    // However, let's ensure we are using the exact unit from meta if available.
    
    if (meta && meta.unit && meta.unit !== "value") {
        finalUnit = meta.unit;
    }

    // Check if label already contains the unit text to potentially avoid duplication,
    // but for now, let's trust the user wants to see the unit if it's not redundant or if it clarifies.
    // The user's screenshot shows "采矿和采石出口（亿美元）：69.161 美元", where "美元" is wrong.
    // It should be "亿美元".
    
    const percentSuffix = (finalUnit && (finalUnit.includes("%") || finalUnit.includes("百分比"))) ? "%" : "";
    
    // Special handling: if unit is currency, don't suppress it just because label has it, 
    // unless we are sure. But here the problem is the WRONG unit is being shown.
    // The `unit` variable was derived at the top of `updateInfoPanel`.
    
    contentEl.textContent = label + " : " + displayValue + (displayValue !== "暂无数据" ? (" " + (finalUnit || "")) : "");
  }
  if (sourceEl && state.metricMeta && state.currentMetric !== "country_names") {
    const srcPrimary = state.metricMeta.source && state.metricMeta.source.length ? state.metricMeta.source[0] : "";
    sourceEl.textContent = srcPrimary ? ("来源: " + srcPrimary) : "";
  }
}

function deriveCountryName(feature) {
  if (!feature || !feature.properties) return "—";
  const props = feature.properties;
  // Try multiple properties to find a reliable ISO2 code or equivalent
  // Prefer explicit ISO fields first; treat `POSTAL` as lower-priority because some data sources use it inconsistently
  const isoCandidates = [props.ISO_A2, props.ISO_A2_EH, props.WB_A2, props.ADM0_A3, props.GU_A3, props.WB_A3, props.ISO_A3].filter(Boolean);
  // Prefer 2-letter codes (ISO A2 / WB_A2 / POSTAL), but also map 3-letter codes via warehouse iso3To2
  const warehouse = state.warehouseCSV || null;
  const iso3map = warehouse && warehouse.iso3To2 ? warehouse.iso3To2 : null;
  for (const cand of isoCandidates) {
    if (!cand) continue;
    const c = String(cand).trim();
    if (c.length === 2) {
      const key = c.toUpperCase();
      if (warehouse && warehouse.dataByISO && warehouse.dataByISO[key] && warehouse.dataByISO[key].__nameZh) return warehouse.dataByISO[key].__nameZh;
      if (state.countryNamesZh && state.countryNamesZh[key]) return state.countryNamesZh[key];
    }
    if (c.length === 3 && iso3map) {
      const mapped = iso3map[c.toUpperCase()];
      if (mapped) {
        const k2 = mapped.toUpperCase();
        if (warehouse && warehouse.dataByISO && warehouse.dataByISO[k2] && warehouse.dataByISO[k2].__nameZh) return warehouse.dataByISO[k2].__nameZh;
        if (state.countryNamesZh && state.countryNamesZh[k2]) return state.countryNamesZh[k2];
      }
    }
  }
  // Fall back to previous behavior using the first available candidate
  const iso = isoCandidates.length ? String(isoCandidates[0]).trim() : null;
  if (iso && state.warehouseCSV && state.warehouseCSV.dataByISO && state.warehouseCSV.dataByISO[iso] && state.warehouseCSV.dataByISO[iso].__nameZh) {
    return state.warehouseCSV.dataByISO[iso].__nameZh;
  }
  if (iso && state.countryNamesZh && state.countryNamesZh[iso]) return state.countryNamesZh[iso];

  // Fallback: try to match by English/ADMIN name against the Chinese name map values
  try {
    const namesToTry = [props.ADMIN, props.NAME_LONG, props.NAME, props.FORMAL_EN].filter(Boolean).map((s) => String(s).toLowerCase());
    if (state.countryNamesZh) {
      for (const [code, zhName] of Object.entries(state.countryNamesZh)) {
        if (!zhName) continue;
        const zhLower = String(zhName).toLowerCase();
        // If the English name appears inside the Chinese mapping key or value, consider it a match
        for (const candidate of namesToTry) {
          if (candidate && (zhLower.includes(candidate) || candidate.includes(zhLower))) {
            return zhName;
          }
        }
      }
    }
  } catch (e) {
    // ignore fallback errors
  }

  // Debug: if this is Norway, log the fallback decision (remove before final release)
  try {
    const adminName = props.ADMIN || props.NAME_LONG || props.NAME || "";
    if (String(adminName).trim() === 'Norway') {
      console.log('deriveCountryName: Norway props lookups -> isoCandidates=', isoCandidates);
      if (state.warehouseCSV) console.log('deriveCountryName: warehouse keys sample=', Object.keys(state.warehouseCSV.dataByISO || {}).slice(0,10));
      if (state.countryNamesZh) console.log('deriveCountryName: countryNamesZh[NO]=', state.countryNamesZh['NO']);
    }
  } catch (e) {}

  // Known special-case mappings
  const admin = props.ADMIN || props.NAME_LONG || props.NAME || props.FORMAL_EN || "";
  const special = {
    "Northern Cyprus": "北塞浦路斯",
    "N. Cyprus": "北塞浦路斯",
    "Northern Cyprus (self-declared)": "北塞浦路斯"
  };
  if (special[admin]) return special[admin];

  return props.ADMIN || props.NAME_LONG || props.NAME || props.BRK_NAME || props.FORMAL_EN || iso || "—";
}

function formatMetricValue(value, unit) {
  if (value == null) return "暂无数据";
  if (state.currentMetric === "country_names") return "";

  const numericValue = Number(value);
  if (!Number.isFinite(numericValue)) {
    return formatNumberLocalized(value);
  }

  let unitLower = (unit || "").toLowerCase();

  if (unitLower.includes("%") || unitLower.includes("百分比") || unitLower.includes("percent")) {
    return numericValue.toFixed(Math.abs(numericValue) < 1 ? 3 : 2).replace(/\.0+$/, ".0");
  }

  if (unitLower.includes("美元") || unitLower.includes("usd") || unitLower.includes("us$") || unitLower.includes("dollar") || unitLower.includes("亿美元")) {
    const abs = Math.abs(numericValue);
    if (abs >= 1e12) return (numericValue / 1e12).toFixed(2).replace(/\.00$/, "") + " 万亿";
    if (abs >= 1e8) return (numericValue / 1e8).toFixed(2).replace(/\.00$/, "") + " 亿";
    if (abs >= 1e4) return (numericValue / 1e4).toFixed(2).replace(/\.00$/, "") + " 万";
    if (abs >= 1e3) return (numericValue / 1e3).toFixed(2).replace(/\.00$/, "") + " 千";
    return formatNumberLocalized(numericValue);
  }

  return formatNumberLocalized(value);
}

function formatNumberLocalized(v) {
  if (v == null) return "—";
  try {
    return new Intl.NumberFormat("zh-CN").format(v);
  } catch (e) {
    return v.toString();
  }
}
