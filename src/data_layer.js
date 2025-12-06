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

  // If the metric has a custom unit (e.g. converted from million USD to billion USD),
  // update the label to reflect the new unit if the label contains the old unit.
  if (found.unit && found.unit !== "value" && state.metricMeta.label.includes("百万美元") && found.unit === "亿美元") {
    state.metricMeta.label = state.metricMeta.label.replace("百万美元", "亿美元");
  }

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
    // Attempt to load multiple CSV files and merge them. Primary file first, then optional ADB file.
    const csvFiles = [
      { path: "src/files/各国数据2024年.csv", name: "各国数据2024年.csv" },
      { path: "src/files/ADB各国進出口数据.csv", name: "ADB各国進出口数据.csv", optional: true }
    ];

    // Initialize canonical maps from country features
    const iso2Set = new Set();
    const iso3To2 = {};
    countries.features.forEach((feature) => {
      const props = feature.properties || {};
      const rawIso2 = (props.WB_A2 || props.ISO_A2 || props.POSTAL || "").toString().trim() || null;
      const iso2 = rawIso2 && rawIso2.length === 2 && rawIso2 !== "-99" ? rawIso2.toUpperCase() : null;
      if (iso2) iso2Set.add(iso2);
      const iso3Candidates = [props.WB_A3, props.ADM0_A3, props.ADM0_A3_UN, props.GU_A3, props.ISO_A3, props.BRK_A3, props.UN_A3];
      iso3Candidates.forEach((c) => {
        if (!c) return;
        const s = String(c).trim();
        if (!s || s === '-99') return;
        if (/^[A-Za-z]{3}$/.test(s) && iso2) {
          iso3To2[s.toUpperCase()] = iso2;
        }
      });
    });

    // aggregate results
    const globalIsoSet = new Set();
    const globalIso3To2 = Object.assign({}, iso3To2);
    const globalDataByISO = {};
    const globalMetrics = [];
    const seenMetricKeys = new Set();

    for (const csv of csvFiles) {
      try {
        const resp = await fetch(csv.path);
        if (!resp.ok) {
          if (csv.optional) {
            console.warn(`Optional CSV not found: ${csv.path} (${resp.status})`);
            continue;
          }
          state.warehouseCSVError = `数据仓库响应异常（${resp.status}）`;
          return false;
        }
        const text = await resp.text();
        const lines = text.split(/\r?\n/).filter((line) => line.trim().length > 0);
        if (lines.length < 2) {
          if (csv.optional) {
            console.warn(`Optional CSV empty: ${csv.path}`);
            continue;
          }
          state.warehouseCSVError = "数据仓库内容为空";
          return false;
        }
        const header = parseCSVLine(lines[0]);
        const rows = lines.slice(1).map(parseCSVLine);

        // Recompute isoSet candidates per-file using canonical maps
        const isoSet = new Set(globalIsoSet);
        countries.features.forEach((feature) => {
          const props = feature.properties || {};
          const candidates = [props.ISO_A2, props.WB_A2, props.ADM0_A3, props.ADM0_A3_UN, props.GU_A3, props.WB_A3, props.ISO_A3];
          for (const c of candidates) {
            if (!c) continue;
            const s = String(c).trim();
            if (!s || s === '-99') continue;
            if (s.length === 2) {
              isoSet.add(s.toUpperCase());
            } else if (s.length === 3) {
              const up = s.toUpperCase();
              if (globalIso3To2[up]) {
                isoSet.add(globalIso3To2[up]);
              }
            }
          }
        });

        // detect iso and name columns heuristically
        let isoCol = -1;
        for (let i = 0; i < header.length; i += 1) {
          let hits = 0;
          for (let r = 0; r < Math.min(rows.length, 50); r += 1) {
            const value = (rows[r][i] || "").trim().toUpperCase();
            if (!value) continue;
            if (value.length === 2) {
              if (iso2Set.has(value)) hits += 1;
            } else if (value.length === 3) {
              if (globalIso3To2[value]) hits += 1;
            }
          }
          if (hits >= 10) {
            isoCol = i;
            break;
          }
        }
        if (isoCol < 0) isoCol = 1;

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

        // determine metric columns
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
          // create file-scoped unique key to avoid collisions across files
          const key = `csv_${csv.name}_col_${i}`;
          
          // Convert "million USD" to raw USD value for consistent formatting
          let scaleFactor = 1;
          if (unit === "百万美元") {
            unit = "现价美元"; // Use a standard unit, like the GDP one
            scaleFactor = 1000000;
          }

          metricCols.push({ index: i, name, key, unit, file: csv.name, scaleFactor });
        }
        if (!metricCols.length) {
          // nothing to add from this file
          continue;
        }

        // ingest rows
        rows.forEach((row) => {
          const rawCode = (row[isoCol] || "").trim().toUpperCase();
          if (!rawCode) return;
          let iso = null;
          
          // Special handling for ADB data "PRC" -> "CN"
          if (rawCode === "PRC") {
            iso = "CN";
          } else if (rawCode.length === 2) {
            iso = rawCode;
          } else if (rawCode.length === 3) {
            iso = globalIso3To2[rawCode] || null;
          }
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
          if (!globalIsoSet.has(iso)) globalIsoSet.add(iso);
          if (rawCode.length === 3 && iso) {
            globalIso3To2[rawCode] = iso;
          }
          const obj = globalDataByISO[iso] || (globalDataByISO[iso] = {});
          const nameZh = (row[nameCol] || "").trim();
          if (nameZh) obj.__nameZh = nameZh;
          metricCols.forEach((col) => {
            let value = tryParseNumber(row[col.index]);
            if (value != null) {
              if (col.scaleFactor && col.scaleFactor !== 1) {
                value = value * col.scaleFactor;
              }
              obj[col.key] = value;
            }
          });
        });

        // add metrics to global index avoiding duplicates
        metricCols.forEach((col) => {
          if (seenMetricKeys.has(col.key)) return;
          seenMetricKeys.add(col.key);
          globalMetrics.push({
            key: col.key,
            name: col.name,
            nameZh: col.name,
            unit: col.unit || null,
            file: `csv:${col.file}#${col.key}`,
            normalization: "linear",
            description: `来自${col.file}`
          });
        });

        console.log(`Loaded CSV: ${csv.name} metrics=${metricCols.length} rows=${rows.length}`);
      } catch (e) {
        console.warn(`Failed to load CSV ${csv.path}:`, e && e.message ? e.message : e);
        if (!csv.optional) {
          state.warehouseCSVError = e && e.message ? e.message : "数据仓库加载失败";
          return false;
        }
      }
    }

    if (!globalMetrics.length) {
      state.warehouseCSVError = "数据仓库缺少可用指标";
      return false;
    }

    state.warehouseCSV = {
      isoSet: globalIsoSet,
      headers: null,
      metrics: globalMetrics,
      dataByISO: globalDataByISO,
      iso3To2: globalIso3To2
    };
    state.warehouseCSVLoadedAt = Date.now();
    state.warehouseCSVError = null;
    console.log("CSV warehouse loaded: metrics =", globalMetrics.length);
    try {
      console.log("iso3To2['FRA'] =>", globalIso3To2['FRA']);
      console.log("dataByISO sample keys =>", Object.keys(globalDataByISO).slice(0, 20));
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
  // prefer authoritative iso fields; do NOT use POSTAL for per-feature resolution because it is unreliable
  const candidates = [props.ISO_A2, props.WB_A2, props.ADM0_A3, props.ADM0_A3_UN, props.GU_A3, props.ISO_A3];
  let iso = null;
  for (const cand of candidates) {
    if (!cand) continue;
    const s = String(cand).trim().toUpperCase();
    if (s === "" || s === "-99") continue;
    if (s.length === 2) {
      // only accept authoritative 2-letter codes that were detected in the CSV scanning phase
      if (state.warehouseCSV.isoSet && state.warehouseCSV.isoSet.has(s)) {
        iso = s;
        break;
      }
      continue;
    }
    if (s.length === 3 && state.warehouseCSV.iso3To2 && state.warehouseCSV.iso3To2[s]) {
      iso = state.warehouseCSV.iso3To2[s];
      break;
    }
    // if candidate is POSTAL but wasn't accepted above, skip it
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
