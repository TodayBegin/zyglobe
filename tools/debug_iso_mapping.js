const fs = require('fs');
const path = require('path');

function parseCSVLine(line) {
  const result = [];
  let current = '';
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
      current = '';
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
  const sanitized = String(value).trim().replace(/[,%\s]/g, '');
  if (sanitized === '') return null;
  const parsed = Number(sanitized);
  return Number.isFinite(parsed) ? parsed : null;
}

(async function main() {
  const repoRoot = path.join(__dirname, '..');
  const geojsonPath = path.join(repoRoot, 'src', 'files', 'ne_110m_admin_0_countries.geojson');
  const csvPath = path.join(repoRoot, 'src', 'files', '\u5404\u56FD\u6570\u636E2024\u5E74.csv');

  if (!fs.existsSync(geojsonPath)) {
    console.error('Missing geojson:', geojsonPath);
    process.exit(1);
  }
  if (!fs.existsSync(csvPath)) {
    console.error('Missing csv:', csvPath);
    process.exit(1);
  }

  const geojson = JSON.parse(fs.readFileSync(geojsonPath, 'utf8'));
  const csvText = fs.readFileSync(csvPath, 'utf8');
  const lines = csvText.split(/\r?\n/).filter(l => l.trim().length > 0);
  const header = parseCSVLine(lines[0]);
  const rows = lines.slice(1).map(parseCSVLine);

  const iso2Set = new Set();
  const iso3To2 = {};
  geojson.features.forEach((feature) => {
    const props = feature.properties || {};
    const rawIso2 = (props.WB_A2 || props.ISO_A2 || props.POSTAL || '').toString().trim() || null;
    const iso2 = rawIso2 && rawIso2.length === 2 && rawIso2 !== '-99' ? rawIso2.toUpperCase() : null;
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

  const isoSet = new Set();
  geojson.features.forEach((feature) => {
    const props = feature.properties || {};
    const candidates = [props.ISO_A2, props.WB_A2, props.POSTAL, props.ADM0_A3, props.ADM0_A3_UN, props.GU_A3, props.WB_A3, props.ISO_A3];
    for (const cand of candidates) {
      if (!cand) continue;
      const s = String(cand).trim();
      if (!s || s === '-99') continue;
      if (/^[A-Za-z]{2}$/.test(s)) {
        isoSet.add(s.toUpperCase());
        break;
      }
      if (/^[A-Za-z]{3}$/.test(s) && iso3To2[s.toUpperCase()]) {
        isoSet.add(iso3To2[s.toUpperCase()]);
        break;
      }
    }
  });

  // detect isoCol
  let isoCol = -1;
  for (let i = 0; i < header.length; i += 1) {
    let hits = 0;
    for (let r = 0; r < Math.min(rows.length, 50); r += 1) {
      const value = (rows[r][i] || '').toString().trim().toUpperCase();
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

  console.log('detected isoCol=', isoCol, 'header[isoCol]=', header[isoCol]);
  console.log("iso2Set has 'FR' =>", iso2Set.has('FR'));
  console.log("iso3To2['FRA'] =>", iso3To2['FRA']);
  console.log("iso3To2['NOR'] =>", iso3To2['NOR']);
  console.log('isoSet contains sample keys =>', Array.from(isoSet).slice(0,20));

  // build metricCols like data_layer (simple heuristic)
  const metricCols = [];
  for (let i = 0; i < header.length; i += 1) {
    if (i === isoCol) continue;
    if (i < 4) continue;
    const name = header[i].trim();
    if (!name) continue;
    const key = `col_${i}`;
    metricCols.push({ index: i, name, key });
  }

  const dataByISO = {};
  rows.forEach((row, rowIdx) => {
    const rawCode = (row[isoCol] || '').toString().trim().toUpperCase();
    if (!rawCode) return;
    let iso = null;
    if (rawCode.length === 2) iso = rawCode;
    else if (rawCode.length === 3) iso = iso3To2[rawCode] || null;
    // fallback: try matching Chinese name to country_names_zh.json
    if (!iso) {
      try {
        const namesZhPath = path.join(repoRoot, 'src', 'files', 'country_names_zh.json');
        if (fs.existsSync(namesZhPath)) {
          const nameMap = JSON.parse(fs.readFileSync(namesZhPath, 'utf8')).data || {};
          const nameZh = (row[2] || '').toString().trim();
          for (const k of Object.keys(nameMap)) {
            if (nameMap[k] === nameZh) {
              iso = k;
              break;
            }
          }
        }
      } catch (e) {}
    }
    // ensure isoSet includes iso discovered via fallback
    if (iso && !isoSet.has(iso)) isoSet.add(iso);
    if (rawCode === 'FRA') {
      console.log('Row', rowIdx, 'rawCode=FRA computed iso=', iso, 'isoSet.has(iso)=', iso ? isoSet.has(iso) : false);
    }
    if (rawCode === 'NOR') {
      console.log('Row', rowIdx, 'rawCode=NOR computed iso=', iso, 'isoSet.has(iso)=', iso ? isoSet.has(iso) : false);
    }
    if (!iso || !isoSet.has(iso)) return;
    const obj = dataByISO[iso] || (dataByISO[iso] = {});
    const nameZh = (row[2] || '').toString().trim();
    if (nameZh) obj.__nameZh = nameZh;
    metricCols.forEach((col) => {
      const v = tryParseNumber(row[col.index]);
      if (v != null) obj[col.key] = v;
    });
  });

  console.log("dataByISO has FR =>", !!dataByISO['FR']);
  if (dataByISO['FR']) {
    console.log('sample FR entry keys:', Object.keys(dataByISO['FR']).slice(0, 20));
  }

  // show the first few rows where iso col is FRA
  const sampleRows = rows.filter(r => (r[isoCol] || '').toString().trim().toUpperCase() === 'FRA').slice(0,5);
  console.log('sample rows with raw code FRA (first 5):');
  sampleRows.forEach((r, idx) => console.log(idx, r.slice(0,10)));

  // show geojson feature props for candidates with FRA in iso3-like fields
  console.log('\nGeoJSON features with iso3 FRA (showing key props):');
  geojson.features.forEach((feature) => {
    const p = feature.properties || {};
    const candidates = [p.ADM0_A3, p.ADM0_A3_UN, p.GU_A3, p.WB_A3, p.ISO_A3];
    for (const c of candidates) {
      if (String(c).trim().toUpperCase() === 'FRA') {
        console.log({ NAME: p.NAME || p.ADMIN || p.NAME_LONG, ISO_A2: p.ISO_A2, WB_A2: p.WB_A2, POSTAL: p.POSTAL, ADM0_A3: p.ADM0_A3, WB_A3: p.WB_A3 });
        break;
      }
    }
  });

  // Inspect isoSet candidate selection specifically for France-like features
  console.log('\nInspect isoSet candidate evaluation for France-like features:');
  geojson.features.forEach((feature, idx) => {
    const p = feature.properties || {};
    const isFranceLike = [p.WB_A2, p.WB_A3, p.ADM0_A3, p.ADM0_A3_UN, p.GU_A3, p.ISO_A3].some(x => String(x || '').trim().toUpperCase() === 'FR' || String(x || '').trim().toUpperCase() === 'FRA');
    if (!isFranceLike) return;
    const candidates = [p.ISO_A2, p.WB_A2, p.POSTAL, p.ADM0_A3, p.ADM0_A3_UN, p.GU_A3, p.WB_A3, p.ISO_A3];
    console.log('Feature idx=', idx, 'NAME=', p.NAME || p.ADMIN || p.NAME_LONG);
    candidates.forEach((cand) => {
      const s = cand == null ? '' : String(cand).trim();
      if (!s) return console.log('  cand: <empty>');
      console.log('  cand:', s, 'len=', s.length, "is '-99'?", s === '-99', 'iso3To2->', iso3To2[s.toUpperCase()]);
    });
    console.log('  isoSet.has(FR)=>', isoSet.has('FR'));
  });

})();
