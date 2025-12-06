import state from "./state.js";
import { COUNTRY_NAME_METRIC, loadMetric, loadMetricsIndex } from "./data_layer.js";

let metricAppliedCallback = null;

const SYNONYM_GROUPS = [
  ["gdp", "国内生产总值", "gross domestic product", "经济总量", "经济产出", "g.d.p"],
  ["gni", "国民总收入", "gross national income", "g.n.i"],
  ["gnp", "国民生产总值", "gross national product", "g.n.p"],
  ["人口", "population", "人口数量", "人口总数", "people", "人口数"],
  ["人均", "per capita", "人均值", "人均水平"],
  ["寿命", "life expectancy", "预期寿命", "life span"],
  ["森林", "forest", "林地", "林业"],
  ["co2", "二氧化碳", "碳排放", "carbon dioxide", "carbon emission", "carbon", "碳"],
  ["ghg", "温室气体", "greenhouse gas", "温室气体排放"],
  ["甲烷", "methane", "ch4"],
  ["氧化亚氮", "nitrous oxide", "n2o"],
  ["贫困", "poverty", "贫穷", "贫困率"],
  ["收入", "income", "收益", "收入水平", "earning"],
  ["储蓄", "saving", "储蓄率", "savings"],
  ["通胀", "inflation", "通货膨胀", "物价"],
  ["失业", "unemployment", "jobless", "失业率"],
  ["就业", "employment", "工作人数", "就业率"],
  ["贸易", "trade", "进出口", "贸易额"],
  ["出口", "export", "输出", "出口额"],
  ["进口", "import", "输入", "进口额"],
  ["能源", "energy", "能耗", "能源消耗"],
  ["电力", "electricity", "电能", "用电", "电力生产", "电力消耗", "发电量", "电力供应"],
  ["教育", "education", "教育水平", "受教育程度"],
  ["健康", "health", "医疗", "healthcare", "卫生健康"],
  ["卫生", "sanitation", "卫生设施", "卫生服务"],
  ["饮水", "drinking water", "饮用水", "安全饮水"],
  ["人口密度", "population density"],
  ["投资", "investment", "投资额", "investment flow"],
  ["财政", "fiscal", "政府支出", "财政支出"],
  ["腐败", "corruption", "反腐", "贪污"],
  ["污染", "pollution", "环境污染"],
  ["空气", "air", "空气质量", "air quality"],
  ["pm2.5", "pm25", "细颗粒物", "颗粒污染"],
  ["水", "water", "水资源", "淡水"],
  ["农业", "agriculture", "农业生产", "农"],
  ["工业", "industry", "工业生产"],
  ["制造业", "manufacturing", "制造业增加值"],
  ["服务业", "services", "服务业增加值"],
  ["旅游", "tourism", "旅行收入"],
  ["渔业", "fishery", "捕捞", "水产"],
  ["交通", "transport", "运输", "交通运输"],
  ["铁路", "rail", "railway"],
  ["航空", "air transport", "航空运输", "飞行"],
  ["电信", "telecom", "信息通信", "通信"],
  ["债务", "debt", "债务余额"],
  ["援助", "aid", "官方发展援助", "oda"],
  ["贫民窟", "slum"],
  ["城市", "urban", "城市化", "城镇", "urbanization"],
  ["互联网", "internet", "网络", "online"],
  ["研发", "research", "development", "研究", "r&d"],
  ["创新", "innovation", "创新指数"],
  ["女性", "women", "妇女", "女性人口"],
  ["男性", "men", "男性人口"],
  ["性别", "gender", "性别平等"],
  ["童工", "child labor"],
  ["贫困线", "poverty line"],
  ["汇率", "exchange rate", "货币汇率"],
  ["货币", "currency", "通货"],
  ["碳", "carbon"],
  ["能源强度", "energy intensity"],
  ["教育支出", "education expenditure", "教育经费"],
  ["卫生支出", "health expenditure", "医疗支出"],
  ["贫困率", "poverty rate"],
  ["死亡率", "mortality", "死亡率"],
  ["出生率", "fertility", "生育率", "出生率"],
  ["排放", "emission", "排放量"],
  ["再生能源", "renewable", "可再生能源", "新能源"],
  ["教育程度", "educational attainment"],
  ["扫盲", "literacy", "识字率"],
  ["移民", "migration", "移民"],
  ["军费", "military", "军事开支"],
  ["旅游收入", "tourism receipts"],
  ["粮食", "food", "粮食产量", "粮食生产"],
  ["电信", "ict", "信息通信技术"]
];

// 概念优选指标映射表
const INTENT_PREFERRED_METRIC = {
  gdp: ["国内生产总值"],
  "gross domestic product": ["国内生产总值"],
  "国内生产总值": ["国内生产总值"],
  forest: ["森林面积（平方公里）"],
  "森林": ["森林面积（平方公里）"],
  electricity: ["电力生产总量（千瓦时）", "电力消耗总量（千瓦时）"],
  "电力": ["电力生产总量（千瓦时）", "电力消耗总量（千瓦时）"],
};

const POPULARITY_PRIORS = [
  { weight: 0.55, keywords: ["gdp", "国内生产总值", "gross domestic product"] },
  { weight: 0.52, keywords: ["gni", "gross national income"] },
  { weight: 0.5, keywords: ["人口", "population", "population total"] },
  { weight: 0.48, keywords: ["人均", "per capita"] },
  { weight: 0.46, keywords: ["co2", "二氧化碳", "carbon dioxide", "carbon emission"] },
  { weight: 0.46, keywords: ["forest", "forestry", "forest area", "森林", "林地", "林业", "森林面积"] },
  { weight: 0.44, keywords: ["life expectancy", "寿命"] },
  { weight: 0.42, keywords: ["inflation", "通胀", "物价"] },
  { weight: 0.4, keywords: ["unemployment", "失业"] },
  { weight: 0.38, keywords: ["income", "收入"] },
  { weight: 0.36, keywords: ["education", "教育"] },
  { weight: 0.34, keywords: ["health", "健康", "healthcare"] },
  { weight: 0.32, keywords: ["poverty", "贫困"] },
  { weight: 0.3, keywords: ["trade", "贸易"] }
];

const POPULARITY_KEYWORD_WEIGHTS = new Map();
POPULARITY_PRIORS.forEach(({ weight, keywords }) => {
  keywords.forEach((keyword) => {
    const key = keyword.toLowerCase();
    const existing = POPULARITY_KEYWORD_WEIGHTS.get(key) || 0;
    if (weight > existing) POPULARITY_KEYWORD_WEIGHTS.set(key, weight);
  });
});

export function initMetricController({ onMetricApplied } = {}) {
  metricAppliedCallback = typeof onMetricApplied === "function" ? onMetricApplied : null;
  void loadMetricsIndex();
  bindSearchUI();
}

export async function applyMetricByKey(metricKey, { suppressNotify = false, suppressSync = false } = {}) {
  if (!metricKey) return false;
  const loaded = await loadMetric(metricKey);
  if (loaded && !suppressSync) syncInputValue(metricKey);
  if (loaded && !suppressNotify && metricAppliedCallback) {
    metricAppliedCallback(metricKey);
  }
  return loaded;
}

function bindSearchUI() {
  const attach = () => {
    const btn = document.getElementById("metricSearchBtn");
    const input = document.getElementById("metricInput");
    const sugg = document.getElementById("metricSuggestions");
    if (!btn || !input || !sugg) {
      setTimeout(attach, 120);
      return;
    }

    let suggestionItems = [];
    let highlightedIndex = -1;

    // Do not default the input to COUNTRY_NAME_METRIC on initial bind; keep input empty unless user or app sets a metric
    if (state.currentMetric) syncInputValue(state.currentMetric);

    const resetSuggestions = () => {
      sugg.style.display = "none";
      sugg.innerHTML = "";
      suggestionItems = [];
      highlightedIndex = -1;
    };

    const updateHighlight = () => {
      const children = Array.from(sugg.children);
      children.forEach((el, i) => {
        if (i === highlightedIndex) {
          el.style.background = "#e4ecf5";
          try {
            el.scrollIntoView({ block: "nearest" });
          } catch (e) {}
        } else {
          el.style.background = "#fff";
        }
      });
    };

    const renderSuggestions = (query) => {
      const qRaw = (query || "").trim();
      if (!qRaw) {
        resetSuggestions();
        return;
      }
      if (!state.metricsIndex || !state.metricsIndex.length) {
        resetSuggestions();
        return;
      }
      const matches = findMetricMatches(qRaw);
      if (!matches.length) {
        sugg.innerHTML = '<div style="padding:6px 10px;color:#8a95a1;">无匹配指标，试试相关词</div>';
        sugg.style.display = "block";
        suggestionItems = [];
        highlightedIndex = -1;
        return;
      }
      sugg.innerHTML = "";
      suggestionItems = matches.slice(0, 24);
      highlightedIndex = -1;
      suggestionItems.forEach((result, idx) => {
        const { metric } = result;
        const div = document.createElement("div");
        div.textContent = metric.nameZh || metric.name || metric.key;
        div.dataset.key = metric.key;
        div.style.padding = "6px 10px";
        div.style.cursor = "pointer";
        div.addEventListener("mouseenter", () => {
          highlightedIndex = idx;
          updateHighlight();
        });
        div.addEventListener("click", () => {
          syncInputValue(metric.key);
          resetSuggestions();
          void applyMetricAndNotify(metric.key);
        });
        sugg.appendChild(div);
      });
      sugg.style.display = "block";
    };

    const applyMetricAndNotify = async (key) => {
      if (!key) return;
      const ok = await applyMetricByKey(key);
      if (ok) resetSuggestions();
    };

    input.addEventListener("input", (e) => {
      renderSuggestions(e.target.value);
    });

    input.addEventListener("keydown", (e) => {
      if (e.key === "ArrowDown") {
        if (!suggestionItems.length) return;
        e.preventDefault();
        highlightedIndex = (highlightedIndex + 1) % suggestionItems.length;
        updateHighlight();
      } else if (e.key === "ArrowUp") {
        if (!suggestionItems.length) return;
        e.preventDefault();
        highlightedIndex = highlightedIndex <= 0 ? suggestionItems.length - 1 : highlightedIndex - 1;
        updateHighlight();
      } else if (e.key === "Enter") {
        const qRaw = (input.value || "").trim();
        if (!state.metricsIndex || !qRaw) return;
        let resolved = null;
        if (highlightedIndex >= 0 && highlightedIndex < suggestionItems.length) {
          resolved = suggestionItems[highlightedIndex];
        }
        if (!resolved) {
          const fallback = suggestionItems.length ? suggestionItems : findMetricMatches(qRaw);
          resolved = fallback.length ? fallback[0] : null;
        }
        if (resolved && resolved.metric) {
          void applyMetricAndNotify(resolved.metric.key);
        }
      } else if (e.key === "Escape") {
        resetSuggestions();
      }
    });

    btn.addEventListener("click", () => {
      const qRaw = (input.value || "").trim();
      if (!state.metricsIndex || !qRaw) {
        renderSuggestions("");
        return;
      }
      const matches = findMetricMatches(qRaw);
      const resolved = matches.length ? matches[0] : null;
      if (resolved && resolved.metric) {
        void applyMetricAndNotify(resolved.metric.key);
      } else {
        renderSuggestions(qRaw);
      }
    });

    document.addEventListener("click", (e) => {
      const panel = document.getElementById("searchPanel");
      if (!panel || !panel.contains(e.target)) {
        resetSuggestions();
      }
    });
  };

  attach();
}

function syncInputValue(metricKey) {
  const input = document.getElementById("metricInput");
  if (!input) return;
  let label = null;
  if (metricKey === COUNTRY_NAME_METRIC.key) {
    label = COUNTRY_NAME_METRIC.nameZh || COUNTRY_NAME_METRIC.name || metricKey;
  } else if (state.metricsIndex && metricKey) {
    const found = state.metricsIndex.find((m) => m.key === metricKey);
    if (found) {
      label = found.nameZh || found.name || found.key;
    }
  }
  if (!label && state.metricMeta) {
    label = state.metricMeta.nameZh || state.metricMeta.name || metricKey;
  }
  input.value = label || "";
}

function findMetricMatches(query) {
  const qRaw = (query || "").trim();
  if (!qRaw || !state.metricsIndex || !state.metricsIndex.length) return [];
  const expandedTerms = expandQueryTerms(qRaw);
  if (!expandedTerms.length) return [];
  const intents = resolveQueryIntents(expandedTerms, qRaw);
  // 优选指标加权
  const preferredMetricNames = [];
  intents.forEach(({ keywords }) => {
    keywords.forEach((kw) => {
      if (INTENT_PREFERRED_METRIC[kw]) {
        INTENT_PREFERRED_METRIC[kw].forEach((name) => {
          preferredMetricNames.push(name);
        });
      }
    });
  });
  const scored = state.metricsIndex.map((metric) => {
    const score = computeMetricScore(metric, expandedTerms);
    const popularity = computePopularityBoost(metric, intents);
    let preferred = 0;
    if (preferredMetricNames.length) {
      const metricName = metric.nameZh || metric.name || "";
      if (preferredMetricNames.some((n) => metricName.includes(n))) {
        preferred = 1.5; // 明确优选指标加高分
      }
    }
    return { metric, score, popularity, preferred, combined: score + popularity + preferred };
  }).filter((item) => item.score > 0.25 || item.popularity > 0.18 || item.preferred > 0);

  scored.sort((a, b) => {
    if (b.combined !== a.combined) return b.combined - a.combined;
    if (b.preferred !== a.preferred) return b.preferred - a.preferred;
    if (b.score !== a.score) return b.score - a.score;
    if (b.popularity !== a.popularity) return b.popularity - a.popularity;
    const nameA = a.metric.nameZh || a.metric.name || a.metric.key || "";
    const nameB = b.metric.nameZh || b.metric.name || b.metric.key || "";
    return nameA.localeCompare(nameB, "zh-Hans-CN-u-co-pinyin");
  });

  return scored;
}

function computePopularityBoost(metric, intents) {
  if (!intents || !intents.length) return 0;
  const textParts = [
    metric.nameZh,
    metric.name,
    metric.label,
    metric.description,
    metric.key
  ].filter(Boolean);
  if (!textParts.length) return 0;
  const joined = textParts.join(" ").toLowerCase();
  let boost = 0;
  intents.forEach(({ keywords, weight }) => {
    const hit = keywords.some((keyword) => joined.includes(keyword));
    if (hit) boost = Math.max(boost, weight);
  });
  return boost;
}

function resolveQueryIntents(terms, rawQuery) {
  if (!terms || !terms.length) return [];
  const intents = [];
  const seen = new Set();
  const termSet = new Set(terms.map((t) => t.toLowerCase()));

  SYNONYM_GROUPS.forEach((group) => {
    const normalizedGroup = group.map((item) => item.toLowerCase());
    if (normalizedGroup.some((token) => termSet.has(token))) {
      const canonical = normalizedGroup[0];
      if (seen.has(canonical)) return;
      seen.add(canonical);
      const weight = normalizedGroup.reduce((acc, token) => {
        const w = POPULARITY_KEYWORD_WEIGHTS.get(token) || 0;
        return Math.max(acc, w);
      }, 0);
      intents.push({ keywords: normalizedGroup, weight: weight || 0.42 });
    }
  });

  if (!intents.length) {
    const lightweight = new Set();
    terms.forEach((term) => {
      if (lightweight.has(term)) return;
      lightweight.add(term);
      intents.push({
        keywords: [term],
        weight: POPULARITY_KEYWORD_WEIGHTS.get(term) || 0.25
      });
    });
  }

  if (rawQuery) {
    const normalized = rawQuery.toLowerCase();
    intents.unshift({ keywords: [normalized], weight: POPULARITY_KEYWORD_WEIGHTS.get(normalized) || 0.3 });
  }

  return intents;
}

function expandQueryTerms(raw) {
  const set = new Set();
  const lowerRaw = raw.toLowerCase();
  if (lowerRaw) set.add(lowerRaw);
  const tokens = raw.match(/[a-z0-9]+|[\u4e00-\u9fff]+/gi) || [];
  tokens.forEach((token) => {
    const normalized = token.toLowerCase();
    if (normalized) set.add(normalized);
  });

  SYNONYM_GROUPS.forEach((group) => {
    const normalizedGroup = group.map((item) => item.toLowerCase());
    const intersects = normalizedGroup.some((item) => set.has(item));
    if (intersects) {
      normalizedGroup.forEach((item) => set.add(item));
    }
  });

  return Array.from(set);
}

function computeMetricScore(metric, terms) {
  const texts = [];
  if (metric.nameZh) texts.push(metric.nameZh);
  if (metric.name) texts.push(metric.name);
  if (metric.label) texts.push(metric.label);
  if (metric.description) texts.push(metric.description);
  if (metric.key) texts.push(metric.key);

  let best = 0;
  const normalizedTexts = texts
    .filter(Boolean)
    .map((text) => text.toString().toLowerCase());

  normalizedTexts.forEach((text) => {
    terms.forEach((term) => {
      if (!term) return;
      if (text.includes(term)) {
        const ratio = term.length / Math.max(text.length, term.length);
        best = Math.max(best, 1.2 + ratio);
        return;
      }

      const tokens = tokenizeText(text);
      tokens.forEach((token) => {
        if (!token) return;
        if (token === term) {
          best = Math.max(best, 1.05);
        } else if (token.includes(term) || term.includes(token)) {
          best = Math.max(best, 0.9);
        } else {
          const similarity = stringSimilarity(term, token);
          if (similarity > 0.6) {
            best = Math.max(best, similarity);
          }
        }
      });

      const textSimilarity = stringSimilarity(term, text);
      if (textSimilarity > 0.65) {
        best = Math.max(best, textSimilarity * 0.85);
      }
    });
  });

  return best;
}

function tokenizeText(text) {
  if (!text) return [];
  const matches = text.match(/[a-z0-9]+|[\u4e00-\u9fff]+/g);
  if (!matches) return [];
  const tokens = [];
  matches.forEach((segment) => {
    if (/^[\u4e00-\u9fff]+$/.test(segment) && segment.length > 4) {
      for (let i = 0; i < segment.length; i += 2) {
        tokens.push(segment.slice(i, i + 2));
      }
    } else {
      tokens.push(segment);
    }
  });
  return tokens;
}

function stringSimilarity(a, b) {
  if (!a || !b) return 0;
  if (a === b) return 1;
  const len = Math.max(a.length, b.length);
  if (len === 0) return 1;
  const dist = levenshteinDistance(a, b);
  return 1 - dist / len;
}

function levenshteinDistance(a, b) {
  const m = a.length;
  const n = b.length;
  if (m === 0) return n;
  if (n === 0) return m;

  const prev = new Array(n + 1);
  const curr = new Array(n + 1);

  for (let j = 0; j <= n; j += 1) prev[j] = j;

  for (let i = 1; i <= m; i += 1) {
    curr[0] = i;
    const charA = a.charCodeAt(i - 1);
    for (let j = 1; j <= n; j += 1) {
      const cost = charA === b.charCodeAt(j - 1) ? 0 : 1;
      const deletion = prev[j] + 1;
      const insertion = curr[j - 1] + 1;
      const substitution = prev[j - 1] + cost;
      curr[j] = Math.min(deletion, insertion, substitution);
    }
    for (let j = 0; j <= n; j += 1) prev[j] = curr[j];
  }

  return prev[n];
}
