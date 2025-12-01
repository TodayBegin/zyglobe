import countries from "./files/ne_110m_admin_0_countries.geojson";
import state from "./state.js";
// Inline Chinese country names to avoid runtime fetch timing or network failures
import countryNamesZhJson from "./files/country_names_zh.json";

// Immediately populate the state map so UI can read names synchronously
try {
  if (countryNamesZhJson && countryNamesZhJson.data) {
    state.countryNamesZh = countryNamesZhJson.data;
  }
} catch (e) {
  // non-fatal
}

const DAILY_QUERY_LIMIT = 500;
const WAREHOUSE_TTL_MS = 1000 * 60 * 60 * 6; // 6 hours

const COUNTRY_NAME_METRIC = {
  key: "country_names",
  name: "Country Names",
  nameZh: "国家名称",
  label: "国家名称",
  unit: "label_only",
  normalization: "linear",
  lastUpdated: ""
};

const UNIT_ZH = {
  thousand_barrels_per_day: "千桶/日",
  billion_usd_nominal: "十亿美元",
  persons: "人",
  billion_cubic_meters: "十亿立方米",
  million_tonnes: "百万吨",
  billion_kwh: "十亿千瓦时",
  percent_of_land_area: "土地面积百分比",
  percent_of_population: "人口百分比",
  label_only: ""
};

function canLoadMetricToday() {
  try {
    const storageKey = "metric_query_counter_v1";
    const today = new Date().toISOString().slice(0, 10);
    const raw = localStorage.getItem(storageKey);
    let counterState = raw ? JSON.parse(raw) : { date: today, count: 0 };
    if (counterState.date !== today) counterState = { date: today, count: 0 };
    if (counterState.count >= DAILY_QUERY_LIMIT) return { ok: false, state: counterState };
    counterState.count += 1;
    localStorage.setItem(storageKey, JSON.stringify(counterState));
    return { ok: true, state: counterState };
  } catch (e) {
    return { ok: true, state: null };
  }
}

async function loadMetric(metricKey) {
  if (!metricKey) return false;

  if (metricKey === COUNTRY_NAME_METRIC.key) {
    state.currentMetric = COUNTRY_NAME_METRIC.key;
    state.metricNormalizationMode = COUNTRY_NAME_METRIC.normalization;
    state.metricMaxValue = 0;
    countries.features.forEach((feature) => {
      feature.__metricValue = null;
    });
    state.metricLoaded = true;
    state.metricMeta = { ...COUNTRY_NAME_METRIC };
    return true;
  }

  const quota = canLoadMetricToday();
  if (!quota.ok) {
    alert(`今日查询次数已达上限（${DAILY_QUERY_LIMIT}次），请明天再来。`);
    return false;
  }

  const warehouseReady = await ensureWarehouseCSVLoaded();
  if (!warehouseReady) {
    alert("无法加载指标数据，请稍后重试。");
    return false;
  }
  const catalog = state.warehouseCSV;
  const found = catalog && catalog.metrics && catalog.metrics.find((m) => m.key === metricKey);
  if (!found) {
    console.warn("Unknown CSV metric key:", metricKey);
    return false;
  }

  state.currentMetric = metricKey;
  state.metricNormalizationMode = found.normalization || "linear";
  let maxValue = 0;
  countries.features.forEach((feature) => {
    const value = getWarehouseMetricValue(feature, metricKey);
    if (typeof value === "number") {
      feature.__metricValue = value;
      if (value > maxValue) maxValue = value;
    } else {
      feature.__metricValue = null;
    }
  });

  state.metricMaxValue = maxValue;
  state.metricLoaded = true;
  state.metricMeta = {
    key: metricKey,
    name: found.name,
    nameZh: found.nameZh || found.name,
    label: found.nameZh || found.name || metricKey,
    unit: found.unit || "value",
    source: found.source ? [].concat(found.source) : ["各国数据2024年.csv"],
    normalization: state.metricNormalizationMode,
    lastUpdated: found.lastUpdated || ""
  };

  return true;
}

function computeNormalizedMetric(raw) {
  if (typeof raw !== "number" || raw < 0 || state.metricMaxValue <= 0) return 0;
  if (state.metricNormalizationMode === "log") {
    return Math.log(1 + raw) / Math.log(1 + state.metricMaxValue);
  }
  return raw / state.metricMaxValue;
}

async function loadMetricsIndex() {
  try {
    state.metricsIndex = [];
    const ready = await ensureWarehouseCSVLoaded();
    if (!ready) return;
    if (state.warehouseCSV && Array.isArray(state.warehouseCSV.metrics)) {
      state.metricsIndex = [
        {
          key: COUNTRY_NAME_METRIC.key,
          name: COUNTRY_NAME_METRIC.name,
          nameZh: COUNTRY_NAME_METRIC.nameZh,
          unit: COUNTRY_NAME_METRIC.unit,
          normalization: COUNTRY_NAME_METRIC.normalization,
          file: "builtin:country_names"
        },
        ...state.warehouseCSV.metrics
      ];
    }
  } catch (e) {
    // ignore silently
  }
}

async function loadCountryNamesZH() {
  try {
    const resp = await fetch("src/files/country_names_zh.json");
    if (!resp.ok) return;
    const json = await resp.json();
    state.countryNamesZh = json.data || null;
  } catch (e) {
    // ignore silently
  }
}

async function ensureWarehouseCSVLoaded({ force = false } = {}) {
  const now = Date.now();
  if (!force && state.warehouseCSV && state.warehouseCSVLoadedAt && now - state.warehouseCSVLoadedAt < WAREHOUSE_TTL_MS) {
    return true;
  }
  if (!force && state.warehouseCSV && !state.warehouseCSVLoadedAt) {
    return true;
  }
  try {
    const resp = await fetch("src/files/各国数据2024年.csv");
    if (!resp.ok) {
      state.warehouseCSVError = `数据仓库响应异常（${resp.status}）`;
      return false;
    }
    const text = await resp.text();
    const lines = text.split(/\r?\n/).filter((line) => line.trim().length > 0);
    if (lines.length < 2) {
      state.warehouseCSVError = "数据仓库内容为空";
      return false;
    }
    const header = parseCSVLine(lines[0]);
    const rows = lines.slice(1).map(parseCSVLine);

    // Build iso3->iso2 mapping and a set of valid iso2 codes from multiple properties
    const iso2Set = new Set();
    const iso3To2 = {};
    countries.features.forEach((feature) => {
      const props = feature.properties || {};
      // Determine a reliable iso2 candidate from several props (prefer WB_A2)
      const rawIso2 = (props.WB_A2 || props.ISO_A2 || props.POSTAL || "").toString().trim() || null;
      const iso2 = rawIso2 && rawIso2.length === 2 && rawIso2 !== "-99" ? rawIso2.toUpperCase() : null;
      if (iso2) iso2Set.add(iso2);
      // Collect iso3-like candidates from multiple fields
      const iso3Candidates = [props.WB_A3, props.ADM0_A3, props.ADM0_A3_UN, props.GU_A3, props.ISO_A3, props.BRK_A3, props.UN_A3];
      iso3Candidates.forEach((c) => {
        if (!c) return;
        const s = String(c).trim();
        if (!s || s === '-99') return;
        // only map alpha 3-letter codes to avoid numeric placeholders like -99
        if (/^[A-Za-z]{3}$/.test(s) && iso2) {
          iso3To2[s.toUpperCase()] = iso2;
        }
      });
    });

    // Now build isoSet by inspecting several fields per feature and mapping ADM0_A3 via iso3To2
    const isoSet = new Set();
    countries.features.forEach((feature) => {
      const props = feature.properties || {};
      const candidates = [props.ISO_A2, props.WB_A2, props.POSTAL, props.ADM0_A3, props.ADM0_A3_UN, props.GU_A3, props.WB_A3, props.ISO_A3];
      for (const cand of candidates) {
        if (!cand) continue;
        const s = String(cand).trim();
        if (!s || s === '-99') continue;
        // prefer clean 2-letter alpha codes
        if (/^[A-Za-z]{2}$/.test(s)) {
          isoSet.add(s.toUpperCase());
          break;
        }
        // accept 3-letter alpha codes only if we have a mapping to iso2
        if (/^[A-Za-z]{3}$/.test(s) && iso3To2[s.toUpperCase()]) {
          isoSet.add(iso3To2[s.toUpperCase()]);
          break;
        }
      }
    });

    let isoCol = -1;
    for (let i = 0; i < header.length; i += 1) {
      let hits = 0;
      for (let r = 0; r < Math.min(rows.length, 50); r += 1) {
        const value = (rows[r][i] || "").trim().toUpperCase();
        if (!value) continue;
        if (value.length === 2) {
          if (iso2Set.has(value)) hits += 1;
        } else if (value.length === 3) {
          if (iso3To2[value]) hits += 1;
        }
      }
      if (hits >= 10) {
        isoCol = i;
        break;
      }
    }
    if (isoCol < 0) isoCol = 1;

    // Debug: report which column was chosen for ISO codes
    console.log("CSV isoCol detected:", isoCol, "header[isoCol]=", header[isoCol]);

    let nameCol = -1;
    for (let i = 0; i < header.length; i += 1) {
      if (i === isoCol) continue;
      let hanHits = 0;
      for (let r = 0; r < Math.min(rows.length, 50); r += 1) {
        const value = rows[r][i] || "";
        if (/[\u4e00-\u9fff]/.test(value)) hanHits += 1;
      }
      if (hanHits >= 10) {
        nameCol = i;
        break;
      }
    }
    if (nameCol < 0) nameCol = 2;
    if (header.length <= isoCol) {
      state.warehouseCSVError = "数据仓库缺少 ISO 列";
      return false;
    }

    const metricCols = [];
    for (let i = 0; i < header.length; i += 1) {
      if (i === isoCol || i === nameCol) continue;
      if (i < 4) continue;
      const name = header[i].trim();
      if (!name) continue;
      let unit = null;
      const match = name.match(/[（(]([^（）()]{1,40})[）)]/);
      if (match) {
        unit = match[1].trim();
        if (!unit || unit.length > 40) unit = null;
      }
      const key = `col_${i}`;
      metricCols.push({ index: i, name, key, unit });
    }
    if (!metricCols.length) {
      state.warehouseCSVError = "数据仓库缺少可用指标";
      return false;
    }

    const dataByISO = {};
    rows.forEach((row) => {
      const rawCode = (row[isoCol] || "").trim().toUpperCase();
      if (!rawCode) return;
      let iso = null;
      if (rawCode.length === 2) {
        iso = rawCode;
      } else if (rawCode.length === 3) {
        iso = iso3To2[rawCode] || null;
      }
      // If we couldn't map by code, try matching the CSV name (Chinese) against countryNamesZh
      if (!iso) {
        try {
          const nameZh = (row[nameCol] || "").trim();
          if (nameZh && state.countryNamesZh) {
            for (const k of Object.keys(state.countryNamesZh)) {
              if (state.countryNamesZh[k] === nameZh) {
                iso = k;
                break;
              }
            }
          }
        } catch (e) {
          // ignore
        }
      }
      if (!iso) return;
      // ensure isoSet includes iso discovered via fallback
      if (!isoSet.has(iso)) isoSet.add(iso);
      // persist iso3->iso2 mapping for CSV 3-letter codes we resolved
      if (rawCode.length === 3 && iso) {
        iso3To2[rawCode] = iso;
      }
      const obj = dataByISO[iso] || (dataByISO[iso] = {});
      const nameZh = (row[nameCol] || "").trim();
      if (nameZh) obj.__nameZh = nameZh;
      metricCols.forEach((col) => {
        const value = tryParseNumber(row[col.index]);
        if (value != null) obj[col.key] = value;
      });
    });

    const metricsIndex = metricCols.map((col) => ({
      key: col.key,
      name: col.name,
      nameZh: col.name,
      unit: col.unit || null,
      file: `csv:各国数据2024年.csv#${col.key}`,
      normalization: "linear",
      description: "来自各国数据2024年.csv"
    }));

    state.warehouseCSV = {
      isoSet,
      headers: header,
      metrics: metricsIndex,
      dataByISO,
      iso3To2
    };
    state.warehouseCSVLoadedAt = Date.now();
    state.warehouseCSVError = null;
    console.log("CSV warehouse loaded: metrics =", metricsIndex.length);
    // Debug shortcuts to inspect common mappings
    try {
      console.log("iso3To2['FRA'] =>", iso3To2['FRA']);
      console.log("dataByISO has 'FR' =>", !!dataByISO['FR']);
      console.log('dataByISO sample keys =>', Object.keys(dataByISO).slice(0, 20));
    } catch (e) {
      // ignore
    }
    return true;
  } catch (e) {
    state.warehouseCSVError = e && e.message ? e.message : "数据仓库加载失败";
    console.warn("Failed to load CSV warehouse", e);
    return false;
  }
}

function getWarehouseMetricValue(feature, metricKey) {
  if (!state.warehouseCSV || !feature || !feature.properties) return null;
  const props = feature.properties || {};
  const candidates = [props.ISO_A2, props.WB_A2, props.POSTAL, props.ADM0_A3, props.ADM0_A3_UN, props.GU_A3, props.ISO_A3];
  let iso = null;
  for (const cand of candidates) {
    if (!cand) continue;
    const s = String(cand).trim().toUpperCase();
    if (s.length === 2 && s !== "-99") {
      iso = s;
      break;
    }
    if (s.length === 3 && state.warehouseCSV.iso3To2 && state.warehouseCSV.iso3To2[s]) {
      iso = state.warehouseCSV.iso3To2[s];
      break;
    }
  }
  if (!iso) return null;
  const row = state.warehouseCSV.dataByISO && state.warehouseCSV.dataByISO[iso];
  if (!row) return null;
  const value = row[metricKey];
  return typeof value === "number" ? value : null;
}

function parseCSVLine(line) {
  const result = [];
  let current = "";
  let inQuotes = false;
  for (let i = 0; i < line.length; i += 1) {
    const ch = line[i];
    if (inQuotes) {
      if (ch === '"') {
        if (line[i + 1] === '"') {
          current += '"';
          i += 1;
        } else {
          inQuotes = false;
        }
      } else {
        current += ch;
      }
    } else if (ch === ',') {
      result.push(current);
      current = "";
    } else if (ch === '"') {
      inQuotes = true;
    } else {
      current += ch;
    }
  }
  result.push(current);
  return result;
}

function tryParseNumber(value) {
  if (value == null) return null;
  const sanitized = String(value).trim().replace(/[,%\s]/g, "");
  if (sanitized === "") return null;
  const parsed = Number(sanitized);
  return Number.isFinite(parsed) ? parsed : null;
}

export {
  COUNTRY_NAME_METRIC,
  UNIT_ZH,
  loadMetric,
  computeNormalizedMetric,
  loadMetricsIndex,
  loadCountryNamesZH,
  ensureWarehouseCSVLoaded,
  getWarehouseMetricValue
};
