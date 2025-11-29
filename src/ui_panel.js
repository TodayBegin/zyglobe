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
  const label = meta && (meta.label || meta.nameZh || meta.name) ? (meta.label || meta.nameZh || meta.name) : "数据";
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
    if (finalUnit && label && label.indexOf(finalUnit) !== -1) finalUnit = null;
    const percentSuffix = (finalUnit && (finalUnit.includes("%") || finalUnit.includes("百分比"))) ? "%" : "";
    const suppressUnit = (finalUnit && (finalUnit.includes("美元") || finalUnit.toLowerCase().includes("usd"))) && /美元$/.test(displayValue);
    contentEl.textContent = label + ": " + displayValue + (displayValue !== "暂无数据" && !suppressUnit ? ((finalUnit ? " " + finalUnit : "") + percentSuffix) : "");
  }
  if (sourceEl && state.metricMeta && state.currentMetric !== "country_names") {
    const srcPrimary = state.metricMeta.source && state.metricMeta.source.length ? state.metricMeta.source[0] : "";
    sourceEl.textContent = srcPrimary ? ("来源: " + srcPrimary) : "";
  }
}

function deriveCountryName(feature) {
  if (!feature || !feature.properties) return "—";
  const props = feature.properties;
  const iso = props.ISO_A2 || props.ISO_A2_EH || props.ADM0_A3 || props.GU_A3 || null;
  if (iso && state.warehouseCSV && state.warehouseCSV.dataByISO && state.warehouseCSV.dataByISO[iso] && state.warehouseCSV.dataByISO[iso].__nameZh) {
    return state.warehouseCSV.dataByISO[iso].__nameZh;
  }
  if (iso && state.countryNamesZh && state.countryNamesZh[iso]) return state.countryNamesZh[iso];
  return props.ADMIN || props.NAME_LONG || props.NAME || props.BRK_NAME || props.FORMAL_EN || iso || "—";
}

function formatMetricValue(value, unit) {
  if (value == null) return "暂无数据";
  if (state.currentMetric === "country_names") return "";

  const unitLower = (unit || "").toLowerCase();
  const numericValue = Number(value);

  if (state.currentMetric === "population_2024") {
    const absVal = Math.abs(numericValue);
    if (absVal >= 1e8) return (numericValue / 1e8).toFixed(1).replace(/\.0$/, "") + "亿";
    if (absVal >= 1e7) return (numericValue / 1e7).toFixed(1).replace(/\.0$/, "") + "千万";
    if (absVal >= 1e6) return (numericValue / 1e6).toFixed(1).replace(/\.0$/, "") + "百万";
    if (absVal >= 1e4) return (numericValue / 1e4).toFixed(1).replace(/\.0$/, "") + "万";
    return formatNumberLocalized(numericValue);
  }

  if (unitLower.includes("%") || unitLower.includes("百分比") || unitLower.includes("percent")) {
    if (Number.isFinite(numericValue)) {
      return numericValue.toFixed(Math.abs(numericValue) < 1 ? 3 : 2).replace(/\.0+$/, ".0");
    }
    return formatNumberLocalized(value);
  }

  if (unitLower.includes("美元") || unitLower.includes("usd") || unitLower.includes("us$") || unitLower.includes("dollar")) {
    if (!Number.isFinite(numericValue)) return formatNumberLocalized(value);
    if (Math.abs(numericValue) >= 1e12) return (numericValue / 1e12).toFixed(2).replace(/\.00$/, "") + "万亿美元";
    if (Math.abs(numericValue) >= 1e9) return (numericValue / 1e9).toFixed(1).replace(/\.0$/, "") + "十亿美元";
    if (Math.abs(numericValue) >= 1e6) return (numericValue / 1e6).toFixed(1).replace(/\.0$/, "") + "百万美元";
    return formatNumberLocalized(numericValue) + " 美元";
  }

  const unitText = unitLower;
  const isKm2 = unitText.includes("平方公里") || unitText.includes("平方千米") || unitText.includes("km²") || unitText.includes("km2");
  const isKm = !isKm2 && (unitText.includes("公里") || unitText.includes("千米") || unitText.includes("km"));
  const isMeter = !isKm2 && !isKm && (unitText.includes("米") || unitText.includes("m"));

  if (Number.isFinite(numericValue) && (isKm2 || isKm || isMeter)) {
    if (isKm2) {
      if (Math.abs(numericValue) >= 1e6) return (numericValue / 1e6).toFixed(2).replace(/\.00$/, "") + " 百万平方公里";
      if (Math.abs(numericValue) >= 1e4) return (numericValue / 1e4).toFixed(2).replace(/\.00$/, "") + " 万平方公里";
      return formatNumberLocalized(numericValue);
    }
    if (isKm) {
      if (Math.abs(numericValue) >= 1e6) return (numericValue / 1e6).toFixed(2).replace(/\.00$/, "") + " 百万公里";
      if (Math.abs(numericValue) >= 1e4) return (numericValue / 1e4).toFixed(2).replace(/\.00$/, "") + " 万公里";
      return formatNumberLocalized(numericValue);
    }
    if (isMeter) {
      if (Math.abs(numericValue) >= 1e6) return (numericValue / 1e6).toFixed(2).replace(/\.00$/, "") + " 百万米";
      if (Math.abs(numericValue) >= 1e4) return (numericValue / 1e4).toFixed(2).replace(/\.00$/, "") + " 万米";
      return formatNumberLocalized(numericValue);
    }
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
