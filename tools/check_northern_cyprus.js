const fs = require('fs');
const path = require('path');

function loadGeoJSON(p) {
  const txt = fs.readFileSync(p, 'utf8');
  return JSON.parse(txt);
}

function buildIsoMaps(features) {
  const iso2Set = new Set();
  const iso3To2 = {};
  // First pass: collect WB_A2 / ISO_A2 -> iso2 and map iso3 -> iso2 when possible
  features.forEach((feature) => {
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

  // Build validated isoSet
  const isoSet = new Set();
  features.forEach((feature) => {
    const props = feature.properties || {};
    const candidates = [props.ISO_A2, props.WB_A2, props.ADM0_A3, props.ADM0_A3_UN, props.GU_A3, props.WB_A3, props.ISO_A3, props.POSTAL];
    for (const c of candidates) {
      if (!c) continue;
      const s = String(c).trim();
      if (!s || s === '-99') continue;
      if (s.length === 2) isoSet.add(s.toUpperCase());
      else if (s.length === 3) {
        const up = s.toUpperCase();
        if (iso3To2[up]) isoSet.add(iso3To2[up]);
      }
    }
  });

  return { iso2Set, iso3To2, isoSet };
}

function deriveIsoForFeature(feature, maps) {
  const props = feature.properties || {};
  const candidates = [props.ISO_A2, props.WB_A2, props.ADM0_A3, props.ADM0_A3_UN, props.GU_A3, props.ISO_A3];
  let iso = null;
  for (const cand of candidates) {
    if (!cand) continue;
    const s = String(cand).trim().toUpperCase();
    if (s === '' || s === '-99') continue;
    if (s.length === 2) {
      if (maps.isoSet && maps.isoSet.has(s)) { iso = s; break; }
      continue;
    }
    if (s.length === 3 && maps.iso3To2 && maps.iso3To2[s]) { iso = maps.iso3To2[s]; break; }
  }
  return iso;
}

function main() {
  const geoPath = path.join(__dirname, '..', 'src', 'files', 'ne_110m_admin_0_countries.geojson');
  if (!fs.existsSync(geoPath)) {
    console.error('GeoJSON file not found at', geoPath);
    process.exit(2);
  }
  const geo = loadGeoJSON(geoPath);
  const features = geo.features || [];
  const maps = buildIsoMaps(features);
  const nc = features.find((f) => {
    const p = f.properties || {};
    return (p.ADMIN && String(p.ADMIN).includes('Northern Cyprus')) || (p.NAME && String(p.NAME).includes('N. Cyprus')) || (p.ADM0_A3 === 'CYN');
  });
  if (!nc) {
    console.error('Northern Cyprus feature not found');
    process.exit(3);
  }
  console.log('Northern Cyprus properties snapshot:', JSON.stringify(nc.properties, null, 2));
  const iso = deriveIsoForFeature(nc, maps);
  console.log('Derived ISO for Northern Cyprus ->', iso);
  console.log('isoSet contains CN?', maps.isoSet.has('CN'));
  console.log("iso3To2['CYN'] =>", maps.iso3To2['CYN']);
  console.log("iso3To2['CYP'] =>", maps.iso3To2['CYP']);
  process.exit(0);
}

main();
