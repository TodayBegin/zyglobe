const fs = require("fs");
const path = require("path");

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
  ["电力", "electricity", "power", "电能", "用电", "电力生产"],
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

const POPULARITY_PRIORS = [
  { weight: 0.55, keywords: ["gdp", "国内生产总值", "gross domestic product"] },
  { weight: 0.52, keywords: ["gni", "gross national income"] },
  { weight: 0.5, keywords: ["人口", "population", "population total"] },
  { weight: 0.48, keywords: ["人均", "per capita"] },
  { weight: 0.46, keywords: ["co2", "二氧化碳", "carbon dioxide", "carbon emission"] },
  { weight: 0.44, keywords: ["life expectancy", "寿命"] },
  { weight: 0.42, keywords: ["inflation", "通胀", "物价"] },
  { weight: 0.4, keywords: ["unemployment", "失业"] },
  { weight: 0.38, keywords: ["income", "收入"] },
  { weight: 0.36, keywords: ["education", "教育"] },
  { weight: 0.34, keywords: ["health", "健康", "healthcare"] },
  { weight: 0.32, keywords: ["poverty", "贫困"] },
  { weight: 0.3, keywords: ["trade", "贸易"] }
];

const csvFiles = [
  { path: path.join(__dirname, "../src/files/各国数据2024年.csv"), name: "各国数据2024年.csv" },
  { path: path.join(__dirname, "../src/files/ADB各国進出口数据.csv"), name: "ADB各国進出口数据.csv" }
];

function parseHeader(line) {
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

let allMetrics = [];
csvFiles.forEach(file => {
  if (fs.existsSync(file.path)) {
    const text = fs.readFileSync(file.path, "utf8");
    const firstLine = text.split(/\r?\n/)[0];
    const headers = parseHeader(firstLine);
    const fileMetrics = headers.map((name, index) => {
      // In data_layer.js, we skip first 4 columns (iso, name, etc.)
      if (index < 4) return null;
      return {
        key: `csv_${file.name}_col_${index}`,
        name,
        nameZh: name,
        label: name,
        description: `来自${file.name}`
      };
    }).filter(Boolean);
    allMetrics = allMetrics.concat(fileMetrics);
  }
});

const metrics = allMetrics;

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

function stringSimilarity(a, b) {
  if (!a || !b) return 0;
  if (a === b) return 1;
  const len = Math.max(a.length, b.length);
  if (len === 0) return 1;
  const dist = levenshteinDistance(a, b);
  return 1 - dist / len;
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

function computePopularityBoost(metric) {
  const baseline = 0.18;
  const textParts = [metric.nameZh, metric.name, metric.label, metric.description, metric.key].filter(Boolean);
  if (!textParts.length) return 0;
  const joined = textParts.join(" ").toLowerCase();
  let boost = 0;
  POPULARITY_PRIORS.forEach(({ weight, keywords }) => {
    const hit = keywords.some((keyword) => joined.includes(keyword));
    if (hit) boost = Math.max(boost, weight);
  });
  return boost || baseline;
}

function findMetricMatches(query) {
  const expandedTerms = expandQueryTerms(query);
  const results = metrics.map((metric) => {
    const score = computeMetricScore(metric, expandedTerms);
    const popularity = computePopularityBoost(metric);
    return {
      metric,
      score,
      popularity,
      combined: score + popularity
    };
  }).filter((item) => item.score > 0.25 || item.popularity > 0.2);
  results.sort((a, b) => {
    if (b.combined !== a.combined) return b.combined - a.combined;
    if (b.score !== a.score) return b.score - a.score;
    if (b.popularity !== a.popularity) return b.popularity - a.popularity;
    const nameA = a.metric.nameZh || a.metric.name || a.metric.key || "";
    const nameB = b.metric.nameZh || b.metric.name || b.metric.key || "";
    return nameA.localeCompare(nameB, "zh-Hans-CN-u-co-pinyin");
  });
  return results;
}

const query = process.argv[2] || "森林";
const results = findMetricMatches(query).slice(0, 15);
console.log(`Top matches for "${query}":`);
results.forEach(({ metric, score, popularity, combined }, idx) => {
  console.log(
    `${idx + 1}. ${metric.nameZh} | score=${score.toFixed(3)} | popularity=${popularity.toFixed(3)} | combined=${combined.toFixed(3)}`
  );
});
