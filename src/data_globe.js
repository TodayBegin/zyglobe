/**
 * Minimalist interactive globe.
 * Focus: clarity, small surface area for AI reasoning.
 * Features: hover/selection fill, thick selected outline, graticule, hemisphere culling to hide back lines.
 */
import ThreeGlobe from "three-globe";
import { WebGLRenderer, Scene, NormalBlending, Vector3, Color, AmbientLight, PerspectiveCamera, Raycaster, Vector2 } from "three";
import { OrbitControls } from "three/examples/jsm/controls/OrbitControls.js";
// Use Natural Earth GeoJSON with country boundaries
import countries from "./files/ne_110m_admin_0_countries.geojson";
import { LineSegments2 } from 'three/examples/jsm/lines/LineSegments2.js';
import { LineMaterial } from 'three/examples/jsm/lines/LineMaterial.js';
import { LineSegmentsGeometry } from 'three/examples/jsm/lines/LineSegmentsGeometry.js';

let renderer, camera, scene, controls;
let Globe;
let raycaster, mouseCoords, selectedFeature = null, hoverFeature = null;
let globeMesh = null;
let selectedOutlineMesh = null; // thick outline for selected feature

// 颜色过渡动画相关变量
let colorTransition = {
  isAnimating: false,
  startTime: 0,
  duration: 300, // 颜色过渡时间 300ms (Quick fade-in)
  fromColor: null,
  toColor: null,
  targetFeature: null
};

// 已移除高度动画与直接几何操作逻辑，保持最简选择/悬停方案

// ========================= CONSTANTS =========================
const MIN_STYLE = {
  background: 0xf9f8f5,
  outlineColor: 0x0d2538,
  graticuleColor: 0xbfc5c9,
  hoverFill: "rgba(13,37,56,0.08)",
  selectFill: "rgba(13,37,56,0.26)",
  transparent: "rgba(0,0,0,0)"
};
const OUTLINE_FADE = { start: 0.02, end: 0.08 }; // country outline / selected outline fade band
const GRATICULE_FADE = { start: 0.05, end: 0.15 }; // graticule fade band
// Gamma for perceptual linear grayscale mapping (display gamma ≈2.2)
const DISPLAY_GAMMA = 2.2;

// Metric state
let currentMetric = null; // e.g. 'oil_production_2024'
let metricMaxValue = 0; // max numeric for normalization
let metricLoaded = false;
let metricMeta = null; // store meta info (unit, source)
let metricNormalizationMode = 'linear'; // 'linear' or 'log'

// Daily query limit per browser (approximate per-user limit)
const DAILY_QUERY_LIMIT = 500;

// Metrics index loaded at startup
let METRICS_INDEX = null; // will hold parsed metrics_index.json
let COUNTRY_NAMES_ZH = null; // ISO -> Chinese name mapping
let WAREHOUSE_CSV = null; // parsed warehouse: { isoSet, headers, metrics, dataByISO }

// Map metric keys to file names & normalization
const METRIC_DEFS = {
  oil_production_2024: { file: 'metrics/oil_production_2024.json', norm: 'linear', title: 'Oil Production 2024', label: '石油产量', unitFallback: '千桶/日' },
  gdp_2024: { file: 'metrics/gdp_2024.json', norm: 'log', title: 'GDP 2024', label: 'GDP', unitFallback: '十亿美元' },
  population_2024: { file: 'metrics/population_2024.json', norm: 'log', title: 'Population 2024', label: '人口', unitFallback: '人' },
  trade_exports_2024: { file: 'metrics/trade_exports_2024.json', norm: 'log', title: 'Total Exports 2024', label: '出口贸易额总', unitFallback: '十亿美元' },
  trade_imports_2024: { file: 'metrics/trade_imports_2024.json', norm: 'log', title: 'Total Imports 2024', label: '进口贸易额总', unitFallback: '十亿美元' },
  commodity_oil_exports_2024: { file: 'metrics/commodity_oil_exports_2024.json', norm: 'log', title: 'Crude Oil Exports 2024', label: '原油出口量', unitFallback: '千桶/日' },
  commodity_natural_gas_exports_2024: { file: 'metrics/commodity_natural_gas_exports_2024.json', norm: 'log', title: 'Natural Gas Exports 2024', label: '天然气出口量', unitFallback: '十亿立方米' },
  commodity_coal_exports_2024: { file: 'metrics/commodity_coal_exports_2024.json', norm: 'log', title: 'Coal Exports 2024', label: '煤炭出口量', unitFallback: '百万吨' },
  electricity_consumption_2024: { file: 'metrics/electricity_consumption_2024.json', norm: 'log', title: 'Electricity Consumption 2024', label: '电力消耗量', unitFallback: '十亿千瓦时' },
  forest_area_share_2024: { file: 'metrics/forest_area_share_2024.json', norm: 'linear', title: 'Forest Area Share 2024', label: '森林覆盖率', unitFallback: '土地面积百分比' },
  urbanization_rate_2024: { file: 'metrics/urbanization_rate_2024.json', norm: 'linear', title: 'Urbanization Rate 2024', label: '城镇化率', unitFallback: '人口百分比' },
  country_names: { file: 'metrics/country_names.json', norm: 'linear', title: 'Country Names', label: '国家名称', unitFallback: 'label_only' }
};

// Keyword mapping (lowercase substring -> metric key)
const METRIC_KEYWORDS = [
  { match: ['oil','石油','产量'], key: 'oil_production_2024' },
  { match: ['gdp','国内生产总值'], key: 'gdp_2024' },
  { match: ['population','人口'], key: 'population_2024' }
];

// Unit translations (basic)
const UNIT_ZH = {
  'thousand_barrels_per_day': '千桶/日',
  'billion_usd_nominal': '十亿美元',
  'persons': '人',
  'billion_cubic_meters': '十亿立方米',
  'million_tonnes': '百万吨',
  'billion_kwh': '十亿千瓦时',
  'percent_of_land_area': '土地面积百分比',
  'percent_of_population': '人口百分比',
  'label_only': ''
};

init();
initGlobe();
onWindowResize();
animate();

// SECTION Initializing core ThreeJS elements
function init() {
  // Initialize renderer
  renderer = new WebGLRenderer({ antialias: true, logarithmicDepthBuffer: true });
  renderer.setPixelRatio(window.devicePixelRatio);
  renderer.setSize(window.innerWidth, window.innerHeight);
  document.body.appendChild(renderer.domElement);

  // Initialize scene, light
  scene = new Scene();
  // Soft uniform ambient only – flat line-art look (no directional shading)
  scene.add(new AmbientLight(0xffffff, 0.9));
  scene.background = new Color(MIN_STYLE.background);

  // Initialize camera, light (match index.js approach)
  camera = new PerspectiveCamera();
  camera.aspect = window.innerWidth / window.innerHeight;
  camera.updateProjectionMatrix();

  // Remove directional/point lights for flat appearance

  camera.position.z = 400;
  camera.position.x = 0;
  camera.position.y = 0;

  scene.add(camera);

  // Minimalist style: no starfield, no fog

  // Surface runtime errors to the console for easier debugging
  window.addEventListener("error", (e) => {
    // eslint-disable-next-line no-console
    console.error("Runtime error:", e.error || e.message || e);
  });

  // Initialize controls
  controls = new OrbitControls(camera, renderer.domElement);
  controls.enableDamping = true;
  controls.dynamicDampingFactor = 0.01;
  controls.enablePan = false;
  controls.minDistance = 200;
  controls.maxDistance = 500;
  controls.rotateSpeed = 0.8;
  controls.zoomSpeed = 1;
  controls.autoRotate = false;

  // 全角旋转
  controls.minPolarAngle = 0;
  controls.maxPolarAngle = Math.PI;

  // No post-processing used

  window.addEventListener("resize", onWindowResize, false);

  // Enable dragging of the info panel (top-right data card)
  setupInfoPanelDrag();
}

// Stable drag handler for the info panel using absolute positioning
function setupInfoPanelDrag() {
  const panel = document.getElementById('infoPanel');
  if (!panel) return;

  let isDragging = false;
  let startX = 0;
  let startY = 0;
  let startLeft = 0;
  let startTop = 0;

  const header = document.getElementById('infoTitle') || panel;

  const onMouseDown = (e) => {
    if (e.button !== 0) return;
    isDragging = true;
    startX = e.clientX;
    startY = e.clientY;
    const rect = panel.getBoundingClientRect();
    // First drag: remove transform and switch to absolute left/top to avoid snapping
    if (panel.style.position !== 'absolute') {
      panel.style.position = 'absolute';
      panel.style.left = `${rect.left}px`;
      panel.style.top = `${rect.top}px`;
      panel.style.right = 'auto';
      panel.style.bottom = 'auto';
      panel.style.transform = 'none';
    }
    startLeft = rect.left;
    startTop = rect.top;
    document.addEventListener('mousemove', onMouseMove);
    document.addEventListener('mouseup', onMouseUp);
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
    panel.style.right = 'auto';
    panel.style.bottom = 'auto';
  };

  const onMouseUp = () => {
    if (!isDragging) return;
    isDragging = false;
    document.removeEventListener('mousemove', onMouseMove);
    document.removeEventListener('mouseup', onMouseUp);
  };

  header.style.cursor = 'move';
  header.addEventListener('mousedown', onMouseDown);
}

// Ensure polygon materials stay transparent & ordered
function applyPolygonMaterialSettings() {
  if (!Globe) return;
  try {
    Globe.traverse((c) => {
      // polygon meshes may be named or have __globeObjType
      if (c && c.isMesh && (c.__globeObjType === 'polygon' || c.name && c.name.toLowerCase().includes('polygon'))) {
        const mats = Array.isArray(c.material) ? c.material : [c.material];
        mats.forEach((m) => {
          try {
            m.transparent = true;
            // Always keep depthWrite off so globe surface doesn't clip fills; rely on micro altitude
            m.depthWrite = false;
            m.depthTest = true;
            // Dynamic polygonOffset to reinforce selected separation
            m.polygonOffset = true;
            if (c.__data && c.__data.__selected) {
              m.polygonOffsetFactor = 3.0;
              m.polygonOffsetUnits = 3.0;
            } else if (c.__data && c.__data.__hover) {
              m.polygonOffsetFactor = 2.3;
              m.polygonOffsetUnits = 2.3;
            } else {
              m.polygonOffsetFactor = 2.0;
              m.polygonOffsetUnits = 2.0;
            }

            // Emissive glow removed for minimalist style
            m.emissiveIntensity = 0.0;
            m.emissive.setHex(0x000000);
          } catch (e) {}
        });
        // render polygons before lines but after globe sphere
        c.renderOrder = 10;
      }
      if ((c.type === 'LineSegments' || c.type === 'Line') && c.material) {
        try {
          // Completely hide original lines to prevent interference/z-fighting with fat lines
          c.visible = false;
          c.material.depthTest = false;
          c.material.depthWrite = false;
        } catch (e) {}
        c.renderOrder = 999;
      }
    });
  } catch (e) {
    // ignore
  }
}

// Poll a short time to catch late-created meshes
function applyPolygonMaterialSettingsWithPolling(durationMs = 800) {
  applyPolygonMaterialSettings();
  const start = Date.now();
  const iv = setInterval(() => {
    applyPolygonMaterialSettings();
    if (Date.now() - start > durationMs) clearInterval(iv);
  }, 60);
}

// ========================= HELPERS =========================
function lonLatToVector3(radius, lon, lat) {
  const latRad = lat * Math.PI / 180;
  const lonRad = -lon * Math.PI / 180; // invert to match globe orientation
  const cosLat = Math.cos(latRad);
  return new Vector3(
    radius * cosLat * Math.cos(lonRad),
    radius * Math.sin(latRad),
    radius * cosLat * Math.sin(lonRad)
  );
}

function addHemisphereFade(material, fadeStart, fadeEnd) {
  material.onBeforeCompile = (shader) => {
    shader.vertexShader = `varying float vFacing;\n${shader.vertexShader}`.replace(
      '#include <fog_vertex>',
      `#include <fog_vertex>\nvec3 centerPos=(instanceStart+instanceEnd)*0.5;\nvec3 worldCenter=(modelMatrix*vec4(centerPos,1.0)).xyz;\nvec3 worldNormal=normalize(worldCenter);\nvec3 camDir=normalize(cameraPosition-worldCenter);\nvFacing=dot(worldNormal,camDir);`
    );
    shader.fragmentShader = `varying float vFacing;\n${shader.fragmentShader}`.replace(
      '#include <fog_fragment>',
      `#include <fog_fragment>\nif(vFacing<0.0){discard;}\nfloat edge=smoothstep(${fadeStart.toFixed(2)},${fadeEnd.toFixed(2)},vFacing);\ngl_FragColor.a*=edge;`
    );
  };
}

function computeColorProgress() {
  const elapsed = Date.now() - colorTransition.startTime;
  return Math.min(elapsed / colorTransition.duration, 1);
}

// ========================= BUILDERS =========================
// Create country outline fat lines
function buildNeonCountryOutlines({ attachToInternal = false } = {}) {
  if (!countries || !countries.features || !Globe) return;

  // Use globe radius if available
  let baseRadius = 100;
  if (globeMesh && globeMesh.geometry && globeMesh.geometry.boundingSphere) {
    baseRadius = globeMesh.geometry.boundingSphere.radius;
  }
  // Micro-lift for outline stability
  const radius = baseRadius * 1.001; // increased lift for line stability
  const positions = [];

  function addEdge(a, b) {
    const v1 = lonLatToVec(a[0], a[1]);
    const v2 = lonLatToVec(b[0], b[1]);
    positions.push(v1.x, v1.y, v1.z, v2.x, v2.y, v2.z);
  }

  function pushRing(ring) {
    if (!ring || ring.length < 3) return;
    for (let i = 0; i < ring.length - 1; i++) addEdge(ring[i], ring[i + 1]);
    addEdge(ring[ring.length - 1], ring[0]); // close ring
  }

  function lonLatToVec(lon, lat) { return lonLatToVector3(radius, lon, lat); }

  for (const feat of countries.features) {
    try {
      const g = feat.geometry;
      if (!g) continue;
      if (g.type === 'Polygon') {
        if (g.coordinates && g.coordinates.length) pushRing(g.coordinates[0]);
      } else if (g.type === 'MultiPolygon') {
        for (let p = 0; p < g.coordinates.length; p++) {
          const poly = g.coordinates[p];
          if (poly && poly.length) pushRing(poly[0]);
        }
      }
    } catch (e) { /* ignore */ }
  }

  if (!positions.length) return;
  
  // Use LineSegmentsGeometry for "Fat Lines" (width > 1px)
  const geo = new LineSegmentsGeometry();
  geo.setPositions(positions);
  
  const mat = new LineMaterial({
    color: MIN_STYLE.outlineColor,
    linewidth: 2.0,
    resolution: new Vector2(window.innerWidth, window.innerHeight),
    dashed: false,
    alphaToCoverage: true, // smoother MSAA edge blending
    worldUnits: false,
    transparent: true,
    opacity: 0.9,
    blending: NormalBlending,
    depthTest: false, // prevent flicker from coplanar depth competition
    depthWrite: false,
    polygonOffset: true,
    polygonOffsetFactor: -1.0,
    polygonOffsetUnits: -2.0
  });

  addHemisphereFade(mat, OUTLINE_FADE.start, OUTLINE_FADE.end);

  const lines = new LineSegments2(geo, mat);
  lines.renderOrder = 120;
  lines.name = 'neonCountryOutlines';
  // Ensure frustum culling doesn't clip fat lines prematurely
  lines.computeLineDistances(); 

  // If animateIn only transforms internal globe mesh, attach outlines there

  // If animateIn only transforms internal globe mesh, attach outlines there
  // Attach to internal globeMesh so outlines follow the animateIn rotation/scale
  let target = Globe;
  if (globeMesh) {
    target = globeMesh;
  } else {
    // Try to find it if global var not yet set
    Globe.traverse(c => {
      if (c.__globeObjType === 'globe') target = c;
    });
  }
  target.add(lines);
}

// Build graticule (meridians & parallels)
function buildGraticule() {
  const baseRadius = 100;
  const linesPositions = [];
  function pushLine(points) {
    for (let i = 0; i < points.length - 1; i++) {
      const a = points[i];
      const b = points[i + 1];
      linesPositions.push(a.x, a.y, a.z, b.x, b.y, b.z);
    }
  }
  // Parallels (exclude poles for clarity)
  for (let lat = -80; lat <= 80; lat += 20) {
    const ring = [];
    const latRad = lat * Math.PI / 180;
    for (let lon = -180; lon <= 180; lon += 5) {
      const lonRad = -lon * Math.PI / 180;
      const cosLat = Math.cos(latRad);
      ring.push(new Vector3(
        baseRadius * cosLat * Math.cos(lonRad),
        baseRadius * Math.sin(latRad),
        baseRadius * cosLat * Math.sin(lonRad)
      ));
    }
    pushLine(ring);
  }
  // Meridians
  for (let lon = -180; lon <= 160; lon += 20) {
    const meridian = [];
    const lonRad = -lon * Math.PI / 180;
    for (let lat = -90; lat <= 90; lat += 5) {
      const latRad = lat * Math.PI / 180;
      const cosLat = Math.cos(latRad);
      meridian.push(new Vector3(
        baseRadius * cosLat * Math.cos(lonRad),
        baseRadius * Math.sin(latRad),
        baseRadius * cosLat * Math.sin(lonRad)
      ));
    }
    pushLine(meridian);
  }
  if (!linesPositions.length) return;
  const geo = new LineSegmentsGeometry();
  geo.setPositions(linesPositions);
  const mat = new LineMaterial({
    color: MIN_STYLE.graticuleColor,
    linewidth: 1.2,
    resolution: new Vector2(window.innerWidth, window.innerHeight),
    transparent: true,
    opacity: 0.9,
    depthWrite: false,
    depthTest: true
  });
  // Hide back-facing graticule with same world-space test + fade
  addHemisphereFade(mat, GRATICULE_FADE.start, GRATICULE_FADE.end);
  const grid = new LineSegments2(geo, mat);
  grid.renderOrder = 5;
  grid.name = 'graticuleLines';
  scene.add(grid);
}

// SECTION Globe
function initGlobe() {
  // Initialize the Globe using country polygons from GeoJSON
  Globe = new ThreeGlobe({
    waitForGlobeReady: true,
    animateIn: true,
  })
    .polygonsData(countries.features)
    // polygons: unselected countries show as pale blue, selected (raised) countries are off-white/beige
    // Increase base altitude to avoid z-fighting with globe surface (reduces flicker while rotating)
    .polygonAltitude((feat) => {
      // Selected delta for large-area polygons separation
      const BASE = 0.0028;
      const SELECT_DELTA = 0.0007; // slightly larger but still visually subtle
      const HOVER = 0.0042;
      if (feat && feat.__hover) return HOVER;
      if (feat && feat.__selected) return BASE + SELECT_DELTA;
      return BASE;
    })
    // 不渲染填充与侧面，仅渲染边线（stroke）
    .polygonCapColor((feat) => {
      // Animated transition (selection/deselection) still respected
      if (colorTransition.isAnimating && feat === colorTransition.targetFeature) {
        const progress = computeColorProgress();
        if (progress >= 1) {
          colorTransition.isAnimating = false;
        } else {
          return interpolateColor(colorTransition.fromColor, colorTransition.toColor, progress);
        }
      }
      // If metric data loaded, apply gamma-corrected grayscale
      if (metricLoaded && typeof feat.__metricValue === 'number') {
        const t = computeNormalizedMetric(feat.__metricValue);
        const brightnessRaw = 1 - t; // darkness increases with t
        const encodedBrightness = Math.pow(brightnessRaw, 1 / DISPLAY_GAMMA);
        // Map to limited range to avoid pure black/white extremes for readability.
        const minG = 28;   // darkest (high production)
        const maxG = 235;  // lightest (low production)
        const g = Math.round(encodedBrightness * (maxG - minG) + minG);
        // Alpha adjustments: selected > hover > normal
        let alpha;
        if (feat.__selected) alpha = 0.90; else if (feat.__hover) alpha = 0.60; else alpha = 0.75;
        return `rgba(${g},${g},${g},${alpha.toFixed(2)})`;
      }
      // Fallback (no data): keep previous minimalist interaction coloring
      if (feat.__selected) return MIN_STYLE.selectFill;
      if (feat.__hover) return MIN_STYLE.hoverFill;
      return MIN_STYLE.transparent;
    })
    .polygonSideColor(() => "rgba(0,0,0,0)")
    // 边线：默认较细，可在选中时加强
    .polygonStrokeColor(() => "rgba(0,0,0,0)")
    .polygonsTransitionDuration(0)  // 禁用内置过渡动画，立即更新
    // Note: `polygonLabel` is not available on the bundled three-globe version
    // used in this project, so we omit it here to avoid runtime errors.
    .showAtmosphere(true)
    .atmosphereColor("#bfe8ff")
    .atmosphereAltitude(0.14);

  // Arc animations are set after the globe is in the scene
  setTimeout(() => {
    try {
      // Arcs (jump lines), labels (地名) and points are disabled by request.
      // To re-enable, restore the calls to .arcsData(...), .labelsData(...), and .pointsData(...)
    } catch (err) {
      // eslint-disable-next-line no-console
      console.error("Error while configuring Globe arcs/labels/points:", err);
    }
  }, 1000);

  // Setup raycaster for click selection of polygons
  raycaster = new Raycaster();
  mouseCoords = new Vector2();
  // Use pointerdown on the renderer canvas to detect clicks
  renderer.domElement.addEventListener("pointerdown", (evt) => {
    // pointerdown
    
    if (!globeMesh) {
      // eslint-disable-next-line no-console
      console.warn("Globe mesh not found yet; click ignored.");
      return;
    }

    // Raycast globe surface
    const rect = renderer.domElement.getBoundingClientRect();
    mouseCoords.x = ((evt.clientX - rect.left) / rect.width) * 2 - 1;
    mouseCoords.y = -((evt.clientY - rect.top) / rect.height) * 2 + 1;
    raycaster.setFromCamera(mouseCoords, camera);
    const intersects = raycaster.intersectObject(globeMesh, true);
    // eslint-disable-next-line no-console
    // intersects length: debug removed
    if (!intersects.length) {
      // 点击到完全无交点区域（如画布空白），清除标签
      if (selectedFeature) {
        selectedFeature.__selected = false;
        selectedFeature.__hover = false;
        selectedFeature = null;
        if (hoverFeature) hoverFeature.__hover = false;
        hoverFeature = null;
        removeSelectedOutline();
        updateInfoPanel(null);
        Globe.polygonsData(countries.features);
        applyPolygonMaterialSettingsWithPolling();
      }
      return;
    }

    // Intersection point is in world coordinates; convert to globe local space
    const ptWorld = intersects[0].point.clone();
    const ptLocal = ptWorld.clone();
    globeMesh.worldToLocal(ptLocal);
    const r = ptLocal.length();
    const lat = (Math.asin(ptLocal.y / r) * 180) / Math.PI;
    // Use negative atan2 to match GeoJSON lon orientation used by three-globe
    const lon = (-Math.atan2(ptLocal.z, ptLocal.x) * 180) / Math.PI;
    // eslint-disable-next-line no-console
    // lat/lon computed

    // Find the feature that contains this lon/lat
    const foundFeat = findFeatureAt(lon, lat);
    if (foundFeat) {
      // eslint-disable-next-line no-console
      // feature found
      
      // 清除之前选中的国家（如果点击的是不同国家）
      if (selectedFeature && selectedFeature !== foundFeat) {
        selectedFeature.__selected = false;
        selectedFeature.__hover = false; // Ensure old selection is not hovered
        // Old selection deselects
        startColorTransition(selectedFeature, false);
      }

      // 如果再次点击同一个已选中国家：保持选中状态，仅刷新面板
      if (selectedFeature === foundFeat && foundFeat.__selected) {
        // 确保选中样式存在
        ensureSelectedOutline(foundFeat);
        foundFeat.__hover = false;
        if (hoverFeature === foundFeat) hoverFeature = null;
        updateInfoPanel(foundFeat);
        Globe.polygonsData(countries.features);
        applyPolygonMaterialSettingsWithPolling();
        return;
      }

      // 正常选择流程：将该国家标记为选中
      const willBeSelected = true;
      foundFeat.__selected = true;
      selectedFeature = foundFeat;
      foundFeat.__hover = false;
      if (hoverFeature === foundFeat) hoverFeature = null;
      ensureSelectedOutline(foundFeat);

      // 启动颜色动画
      startColorTransition(foundFeat, willBeSelected);
      updateInfoPanel(selectedFeature); // update panel with new selection
      Globe.polygonsData(countries.features);
      applyPolygonMaterialSettingsWithPolling();
    } else {
      // ocean click: 不再特殊处理，这里不会进入（因为 findFeatureAt 返回 null 才会进入此分支）
    }
  });

  // Pointer move hover detection (throttled)
  let lastHoverTs = 0;
  renderer.domElement.addEventListener('pointermove', (evt) => {
    const now = Date.now();
    if (now - lastHoverTs < 40) return; // ~25fps hover updates
    lastHoverTs = now;
    if (!globeMesh) return;
    const rect = renderer.domElement.getBoundingClientRect();
    mouseCoords.x = ((evt.clientX - rect.left) / rect.width) * 2 - 1;
    mouseCoords.y = -((evt.clientY - rect.top) / rect.height) * 2 + 1;
    raycaster.setFromCamera(mouseCoords, camera);
    const intersects = raycaster.intersectObject(globeMesh, true);
    if (!intersects.length) {
      if (hoverFeature) {
        hoverFeature.__hover = false;
        hoverFeature = null;
        Globe.polygonsData(countries.features);
      }
      return;
    }
    const ptWorld = intersects[0].point.clone();
    const ptLocal = ptWorld.clone();
    globeMesh.worldToLocal(ptLocal);
    const r = ptLocal.length();
    const lat = (Math.asin(ptLocal.y / r) * 180) / Math.PI;
    const lon = (-Math.atan2(ptLocal.z, ptLocal.x) * 180) / Math.PI;
    const feat = findFeatureAt(lon, lat);
    if (feat !== hoverFeature) {
      if (hoverFeature) hoverFeature.__hover = false;
      if (feat && !feat.__selected) {
        feat.__hover = true;
        hoverFeature = feat;
      } else {
        hoverFeature = null;
      }
      Globe.polygonsData(countries.features);
    }
  });

  // --- GeoJSON point-in-polygon helpers ---
  function pointInRing(ptLon, ptLat, ring) {
    let inside = false;
    for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
      const xi = ring[i][0], yi = ring[i][1];
      const xj = ring[j][0], yj = ring[j][1];
      const intersect = ((yi > ptLat) !== (yj > ptLat)) && (ptLon < ((xj - xi) * (ptLat - yi)) / (yj - yi) + xi);
      if (intersect) inside = !inside;
    }
    return inside;
  }

  function pointInPolygonFeature(lon, lat, feature) {
    if (!feature || !feature.geometry) return false;
    const geom = feature.geometry;
    if (geom.type === "Polygon") {
      const rings = geom.coordinates;
      if (!rings || !rings.length) return false;
      // outer ring
      if (!pointInRing(lon, lat, rings[0])) return false;
      // holes
      for (let i = 1; i < rings.length; i++) {
        if (pointInRing(lon, lat, rings[i])) return false;
      }
      return true;
    }
    if (geom.type === "MultiPolygon") {
      for (let p = 0; p < geom.coordinates.length; p++) {
        const rings = geom.coordinates[p];
        if (!rings || !rings.length) continue;
        if (pointInRing(lon, lat, rings[0])) {
          // ensure not in hole
          let inHole = false;
          for (let h = 1; h < rings.length; h++) {
            if (pointInRing(lon, lat, rings[h])) { inHole = true; break; }
          }
          if (!inHole) return true;
        }
      }
      return false;
    }
    return false;
  }

  function findFeatureAt(lon, lat) {
    for (let i = 0; i < countries.features.length; i++) {
      const feat = countries.features[i];
      if (pointInPolygonFeature(lon, lat, feat)) return feat;
    }
    return null;
  }

  Globe.rotateY(-Math.PI * (5 / 9));
  Globe.rotateZ(-Math.PI / 6);
  // Static polygon side color
  Globe.polygonSideColor(() => 'rgba(30,50,80,0.88)');
  // Keep original polygon strokes fully transparent; custom outline layer handles borders
  Globe.polygonStrokeColor(() => 'rgba(0,0,0,0)');

  // Globe material override (flat style)
  try {
    const globeMaterialOverride = Globe.globeMaterial();
    // Flat light surface – nearly white, no emissive
    globeMaterialOverride.color = new Color(0xfaf9f6);
    globeMaterialOverride.emissive = new Color(0x000000);
    globeMaterialOverride.emissiveIntensity = 0.0;
    globeMaterialOverride.metalness = 0.0;
    globeMaterialOverride.roughness = 1.0;
    globeMaterialOverride.clearcoat = 0.0;
    globeMaterialOverride.transparent = false;
    Globe.showAtmosphere(false); // remove glow shell/atmosphere look
    // Push sphere slightly inward to reduce coplanar interaction with polygon caps
    globeMaterialOverride.polygonOffset = true;
    globeMaterialOverride.polygonOffsetFactor = -2.0;
    globeMaterialOverride.polygonOffsetUnits = -2.0;
  } catch (e) {}

  scene.add(Globe);

  // Glow shell removed

  // Removed early build; will build after globe ready to follow initial animation
  // Globe initialized

  // After globe internal meshes are ready, aggressively reapply material settings
  if (typeof Globe.onGlobeReady === 'function') {
    Globe.onGlobeReady(() => {
      applyPolygonMaterialSettingsWithPolling(1000);
      const existing = Globe.getObjectByName('neonCountryOutlines');
      if (existing) existing.parent.remove(existing);
      buildNeonCountryOutlines();
      buildGraticule();
      // 默认加载“国家名称”数据，用于点击只展示国家名
      loadCountryNamesZH();
      loadMetricsIndex();
      // 不占用每日查询次数
      currentMetric = 'country_names';
      metricLoaded = true;
      metricMeta = { nameZh: '国家名称', unit: 'label_only', source: [], lastUpdated: '' };
      updateInfoPanel(null);
    });
  } else {
    // Fallback: schedule polling & delayed outline build
    setTimeout(() => {
      applyPolygonMaterialSettingsWithPolling(800);
      const existing = Globe.getObjectByName('neonCountryOutlines');
      if (existing) existing.parent.remove(existing);
      buildNeonCountryOutlines();
      buildGraticule();
      loadCountryNamesZH();
      loadMetricsIndex();
      currentMetric = 'country_names';
      metricLoaded = true;
      metricMeta = { nameZh: '国家名称', unit: 'label_only', source: [], lastUpdated: '' };
      updateInfoPanel(null);
    }, 300);
  }

  // Find the actual globe mesh object in the scene (three-globe sets __globeObjType = 'globe')
  scene.traverse((obj) => {
    if (obj && obj.__globeObjType === "globe") {
      globeMesh = obj;
      // eslint-disable-next-line no-console
      // Globe mesh found
      // Micro-shrink globe to create additional separation from polygon caps
      globeMesh.scale.setScalar(0.9993);
    }
  });
  // Ensure polygon materials behave correctly for transparent caps/sides
  applyPolygonMaterialSettings();
  // Apply polygon offset and render order tweaks to avoid z-fighting / flicker when rotating
  if (globeMesh) {
    globeMesh.traverse((c) => {
      // For mesh materials (caps/sides), enable polygonOffset to push them slightly above globe surface
      if (c.isMesh && c.material) {
        const mats = Array.isArray(c.material) ? c.material : [c.material];
        mats.forEach((m) => {
          try {
            m.polygonOffset = true;
            // Use a small positive factor so polygons are rendered slightly above the sphere
            m.polygonOffsetFactor = 2.0;
            m.polygonOffsetUnits = 2.0;
            // Ensure depthTest remains enabled but bias prevents z-fighting
            m.depthTest = true;
            // If polygon cap/side: keep depthWrite true (with altitude separation) for stable layering
            try {
              if ((m.userData && m.userData.__globeObjType === 'polygon') || c.__globeObjType === 'polygon') {
                m.transparent = true;
                m.depthWrite = true; // rely on altitude BASE/HOVER separation to prevent z-fight
              }
            } catch (e) {}
          } catch (e) {
            // ignore materials that do not support these props
          }
        });
        c.renderOrder = 0;
      }
      // For country boundary lines (if present), draw them last so they stay visible
      if ((c.type === "LineSegments" || c.type === "Line") && c.material) {
        try {
          c.material.depthTest = false;
          c.material.depthWrite = false;
        } catch (e) {}
        c.renderOrder = 999;
      }
    });
  }
}



function onWindowResize() {
  camera.aspect = window.innerWidth / window.innerHeight;
  camera.updateProjectionMatrix();
  renderer.setSize(window.innerWidth, window.innerHeight);
  // No post-processing resize needed
  
  // Update resolution for Fat Lines
  const lines = scene.getObjectByName('neonCountryOutlines');
  if (lines && lines.material && lines.material.resolution) {
    lines.material.resolution.set(window.innerWidth, window.innerHeight);
  }
  if (selectedOutlineMesh && selectedOutlineMesh.material && selectedOutlineMesh.material.resolution) {
    selectedOutlineMesh.material.resolution.set(window.innerWidth, window.innerHeight);
  }
}

// 已移除直接几何操控路径

// 颜色过渡辅助函数
function startColorTransition(feature, toSelected) {
  // Minimalist navy scheme
  const baseColor = "13,37,86"; // dark navy-ish
  const selectedColor = MIN_STYLE.selectFill;
  const hoverColor = MIN_STYLE.hoverFill;
  const transparentColor = MIN_STYLE.transparent;
  
  let fromColor, toColor;
  
  if (toSelected) {
    // Selecting: Start from hover color (since we clicked it)
    fromColor = hoverColor;
    toColor = selectedColor;
  } else {
    // Deselecting: Start from selected color
    fromColor = selectedColor;
    // If we are still hovering (e.g. clicked to deselect), go to hover color
    // Otherwise (e.g. clicked ocean), go to transparent
    toColor = feature.__hover ? hoverColor : transparentColor;
  }
  
  // 立即启动颜色动画，不再延迟
  colorTransition.isAnimating = true;
  colorTransition.startTime = Date.now();
  colorTransition.fromColor = fromColor;
  colorTransition.toColor = toColor;
  colorTransition.targetFeature = feature;
}

// 已移除高度动画函数

// Removed unused getUnselectedColor

function interpolateColor(fromColor, toColor, progress) {
  // 解析颜色值
  function parseColor(colorStr) {
    if (colorStr.startsWith('rgba(')) {
      const values = colorStr.match(/[\d.]+/g);
      return [parseFloat(values[0]), parseFloat(values[1]), parseFloat(values[2]), parseFloat(values[3])];
    } else if (colorStr.startsWith('rgb(')) {
      const values = colorStr.match(/\d+/g);
      return [parseInt(values[0]), parseInt(values[1]), parseInt(values[2]), 1];
    }
    // Default fallback
    return [0, 0, 0, 0];
  }

  const [r1, g1, b1, a1] = parseColor(fromColor);
  const [r2, g2, b2, a2] = parseColor(toColor);

  // 使用更平滑的缓动函数
  const easedProgress = progress < 0.5 
    ? 4 * progress * progress * progress 
    : 1 - Math.pow(-2 * progress + 2, 3) / 2; // easeInOutCubic

  const r = Math.round(r1 + (r2 - r1) * easedProgress);
  const g = Math.round(g1 + (g2 - g1) * easedProgress);
  const b = Math.round(b1 + (b2 - b1) * easedProgress);
  const a = a1 + (a2 - a1) * easedProgress;

  return `rgba(${r},${g},${b},${a.toFixed(3)})`;
}

// Build thick outline for selected feature (Option A)
function buildSelectedOutline(feature) {
  try {
    const geom = feature.geometry; if (!geom) return null;
    let rings = [];
    if (geom.type === 'Polygon') { if (geom.coordinates && geom.coordinates.length) rings.push(geom.coordinates[0]); }
    else if (geom.type === 'MultiPolygon') { if (geom.coordinates && geom.coordinates.length && geom.coordinates[0].length) rings.push(geom.coordinates[0][0]); }
    if (!rings.length) return null;
    let baseRadius = 100; if (globeMesh && globeMesh.geometry && globeMesh.geometry.boundingSphere) baseRadius = globeMesh.geometry.boundingSphere.radius;
    const radius = baseRadius * 1.0012; // increased lift for selected outline stability
    const positions = [];
    function lonLatToVec(lon, lat) { return lonLatToVector3(radius, lon, lat); }
    rings.forEach(ring => { for (let i=0;i<ring.length-1;i++){ const a=ring[i]; const b=ring[i+1]; const v1=lonLatToVec(a[0],a[1]); const v2=lonLatToVec(b[0],b[1]); positions.push(v1.x,v1.y,v1.z,v2.x,v2.y,v2.z);} const last=ring[ring.length-1]; const first=ring[0]; const vl=lonLatToVec(last[0],last[1]); const vf=lonLatToVec(first[0],first[1]); positions.push(vl.x,vl.y,vl.z,vf.x,vf.y,vf.z); });
    if(!positions.length) return null;
    const geo=new LineSegmentsGeometry(); geo.setPositions(positions);
    const mat=new LineMaterial({ color:MIN_STYLE.outlineColor, linewidth:3.0, resolution:new Vector2(window.innerWidth,window.innerHeight), transparent:true, opacity:0.0, depthTest:false, depthWrite:false, alphaToCoverage:true });
    addHemisphereFade(mat, OUTLINE_FADE.start, OUTLINE_FADE.end);
    const outline=new LineSegments2(geo,mat); outline.name='selectedOutline'; outline.renderOrder=125;
    const start=Date.now(); const duration=200; function fade(){ const t=Math.min((Date.now()-start)/duration,1); mat.opacity=0.9*( t<0.5 ? 2*t*t : 1 - Math.pow(-2*t+2,2)/2 ); if(t<1) requestAnimationFrame(fade);} requestAnimationFrame(fade);
    return outline;
  } catch(e) { console.error('Failed to build selected outline', e); return null; }
}

function ensureSelectedOutline(feature) {
  if (!feature || !globeMesh) return;
  if (selectedOutlineMesh && selectedOutlineMesh.parent) selectedOutlineMesh.parent.remove(selectedOutlineMesh);
  selectedOutlineMesh = buildSelectedOutline(feature);
  if (selectedOutlineMesh) globeMesh.add(selectedOutlineMesh);
}

function removeSelectedOutline() {
  if (selectedOutlineMesh && selectedOutlineMesh.parent) selectedOutlineMesh.parent.remove(selectedOutlineMesh);
  selectedOutlineMesh = null;
}

function refreshPolygons() {
  Globe.polygonsData(countries.features);
  applyPolygonMaterialSettings();
  cleanupAutoStrokeLines();
  if (selectedFeature) ensureSelectedOutline(selectedFeature);
  setTimeout(() => { applyPolygonMaterialSettings(); cleanupAutoStrokeLines(); }, 120);
}

// ========================= METRIC LOADER =========================
function canLoadMetricToday() {
  try {
    const key = 'metric_query_counter_v1';
    const today = new Date().toISOString().slice(0, 10); // YYYY-MM-DD
    const raw = localStorage.getItem(key);
    let state = raw ? JSON.parse(raw) : { date: today, count: 0 };
    if (state.date !== today) {
      state = { date: today, count: 0 };
    }
    if (state.count >= DAILY_QUERY_LIMIT) {
      return { ok: false, state };
    }
    state.count += 1;
    localStorage.setItem(key, JSON.stringify(state));
    return { ok: true, state };
  } catch (e) {
    // If localStorage is unavailable, do not block
    return { ok: true, state: null };
  }
}

async function loadMetric(metricKey) {
  const def = METRIC_DEFS[metricKey];
  if (!def) {
    // Attempt warehouse-backed metric
    await ensureWarehouseCSVLoaded();
    const found = WAREHOUSE_CSV && WAREHOUSE_CSV.metrics && WAREHOUSE_CSV.metrics.find(m => m.key === metricKey);
    if (!found) {
      // eslint-disable-next-line no-console
      console.warn('Unknown metric key:', metricKey);
      return;
    }
    const quotaW = canLoadMetricToday();
    if (!quotaW.ok) { alert('今日查询次数已达上限（50次），请明天再来。'); return; }
    currentMetric = metricKey;
    metricNormalizationMode = 'linear';
    let maxV = 0;
    countries.features.forEach(f => {
      const v = getWarehouseMetricValue(f, metricKey);
      if (typeof v === 'number') { f.__metricValue = v; if (v > maxV) maxV = v; } else { f.__metricValue = null; }
    });
    metricMaxValue = maxV;
    metricLoaded = true;
    metricMeta = { nameZh: found.nameZh || found.name || metricKey, unit: (found.unit || 'value'), source: ['各国数据2024年.csv'], lastUpdated: '' };
    refreshPolygons();
    updateInfoPanel(null);
    return;
  }

  const quota = canLoadMetricToday();
    if (!quota.ok) {
      // 简单提示：今日查询次数已达上限
      alert('今日查询次数已达上限（' + DAILY_QUERY_LIMIT + '次），请明天再来。');
      return;
    }

  try {
    // Route CSV-backed metrics through warehouse instead of fetching JSON
    if (typeof def.file === 'string' && def.file.startsWith('csv:')) {
      await ensureWarehouseCSVLoaded();
      const quotaW = canLoadMetricToday();
      if (!quotaW.ok) { alert('今日查询次数已达上限（' + DAILY_QUERY_LIMIT + '次），请明天再来。'); return; }
      currentMetric = metricKey;
      metricNormalizationMode = def.norm || 'linear';
      let maxV = 0;
      countries.features.forEach(f => {
        const v = getWarehouseMetricValue(f, metricKey);
        if (typeof v === 'number') { f.__metricValue = v; if (v > maxV) maxV = v; } else { f.__metricValue = null; }
      });
      metricMaxValue = maxV;
      metricLoaded = true;
      // Attempt to find matching warehouse metric for unit if available
      let u = 'value';
      if (WAREHOUSE_CSV && Array.isArray(WAREHOUSE_CSV.metrics)) {
        const fm = WAREHOUSE_CSV.metrics.find(m => m.key === metricKey);
        if (fm && fm.unit) u = fm.unit;
      }
      metricMeta = { nameZh: def.label || def.title || metricKey, unit: u, source: ['各国数据2024年.csv'], lastUpdated: '' };
      refreshPolygons();
      updateInfoPanel(null);
      return;
    }
    const resp = await fetch('src/files/' + def.file);
    if (!resp.ok) {
      // eslint-disable-next-line no-console
      console.warn('Failed to fetch metric file:', def.file, resp.status);
      return;
    }
    const json = await resp.json();
    const data = json.data || {};
    metricMeta = json.meta || null;
    currentMetric = metricKey;
    metricNormalizationMode = def.norm || 'linear';
    metricMaxValue = 0;
    countries.features.forEach(f => {
      const props = f.properties || {};
      const code = props.ISO_A2 || props.ISO_A2_EH || props.ADM0_A3 || props.ADM0_A3_UN || props.GU_A3 || null;
      const val = (code && Object.prototype.hasOwnProperty.call(data, code)) ? data[code] : null;
      if (typeof val === 'number' && val > metricMaxValue) metricMaxValue = val;
      f.__metricValue = (typeof val === 'number') ? val : null;
    });
    metricLoaded = true;
    refreshPolygons();
    updateInfoPanel(null);
  } catch (e) {
    // eslint-disable-next-line no-console
    console.error('Error loading metric', metricKey, e);
  }
}

function computeNormalizedMetric(raw) {
  if (typeof raw !== 'number' || raw < 0 || metricMaxValue <= 0) return 0;
  if (metricNormalizationMode === 'log') {
    // log normalization: t = log(1+raw)/log(1+max)
    return Math.log(1 + raw) / Math.log(1 + metricMaxValue);
  }
  return raw / metricMaxValue;
}

function getWarehouseMetricValue(feature, metricKey) {
  if (!WAREHOUSE_CSV || !feature || !feature.properties) return null;
  const iso = feature.properties.ISO_A2 || null;
  if (!iso) return null;
  const row = WAREHOUSE_CSV.dataByISO && WAREHOUSE_CSV.dataByISO[iso];
  if (!row) return null;
  const v = row[metricKey];
  return typeof v === 'number' ? v : null;
}

// Removed unused keyword query helper (findMetricKeyFromQuery) to simplify code.

// Try to load metrics index manifest (used by dynamic search suggestions)
async function loadMetricsIndex() {
  try {
    const resp = await fetch('src/files/metrics_index.json');
    if (!resp.ok) return;
    const json = await resp.json();
    METRICS_INDEX = json.metrics || [];
    // Augment with CSV warehouse metrics
    await ensureWarehouseCSVLoaded();
    if (WAREHOUSE_CSV && Array.isArray(WAREHOUSE_CSV.metrics)) {
      const existingKeys = new Set(METRICS_INDEX.map(m => m.key));
      WAREHOUSE_CSV.metrics.forEach(m => { if (!existingKeys.has(m.key)) METRICS_INDEX.push(m); });
    }
  } catch (e) {
    // ignore silently
  }
}

// Load Chinese country names mapping
async function loadCountryNamesZH() {
  try {
    const resp = await fetch('src/files/country_names_zh.json');
    if (!resp.ok) return;
    const json = await resp.json();
    COUNTRY_NAMES_ZH = json.data || null;
    // Uncomment for development to see which codes are missing Chinese names
    // logMissingCountryNamesZH();
  } catch (e) {
    // ignore
  }
}

// ========================= CSV WAREHOUSE LOADER =========================
async function ensureWarehouseCSVLoaded() {
  if (WAREHOUSE_CSV) return;
  try {
    const resp = await fetch('src/files/各国数据2024年.csv');
    if (!resp.ok) return;
    const text = await resp.text();
    const lines = text.split(/\r?\n/).filter(l => l.trim().length > 0);
    if (lines.length < 2) return;
    const header = parseCSVLine(lines[0]);
    const rows = lines.slice(1).map(parseCSVLine);
    // Build ISO code set from GeoJSON
    const isoSet = new Set();
    countries.features.forEach(f => { const p = f.properties; const iso = p && p.ISO_A2; if (iso && iso.length === 2) isoSet.add(iso); });
    // Build ISO2/ISO3 sets and mapping from GeoJSON
    const iso2Set = new Set();
    const iso3To2 = {};
    countries.features.forEach(f => {
      const p = f.properties || {};
      const iso2 = p.ISO_A2 || null;
      const iso3 = p.ADM0_A3 || p.ADM0_A3_UN || p.GU_A3 || null;
      if (iso2 && iso2.length === 2) iso2Set.add(iso2);
      if (iso2 && iso3 && iso3.length === 3) iso3To2[iso3] = iso2;
    });

    // Auto-detect ISO column by sampling: prefer 2-letter codes, else 3-letter convertible
    let isoCol = -1;
    for (let i = 0; i < header.length; i++) {
      let hits = 0;
      for (let r = 0; r < Math.min(rows.length, 50); r++) {
        const v = (rows[r][i] || '').trim().toUpperCase();
        if (!v) continue;
        if (v.length === 2) { if (iso2Set.has(v)) hits++; }
        else if (v.length === 3) { if (iso3To2[v]) hits++; }
      }
      if (hits >= 10) { isoCol = i; break; }
    }
    if (isoCol < 0) isoCol = 1; // fallback to column B

    // Detect Chinese name column: choose column with many Han chars
    let nameCol = -1;
    for (let i = 0; i < header.length; i++) {
      if (i === isoCol) continue;
      let hanHits = 0;
      for (let r = 0; r < Math.min(rows.length, 50); r++) {
        const v = (rows[r][i] || '');
        if (/[\u4e00-\u9fff]/.test(v)) hanHits++;
      }
      if (hanHits >= 10) { nameCol = i; break; }
    }
    if (nameCol < 0) nameCol = 2; // fallback to column C
    if (header.length <= isoCol) return;
    // Build metrics list from headers excluding ISO column
    const metricCols = [];
    for (let i = 0; i < header.length; i++) {
      if (i === isoCol || i === nameCol) continue;
      if (i < 4) continue; // start from column E
      const name = header[i].trim(); if (!name) continue;
      // Extract unit from parentheses: support both Chinese （） and western ()
      let unit = null;
      const m = name.match(/[（(]([^（）()]{1,40})[）)]/);
      if (m) {
        unit = m[1].trim();
        // Basic sanitation: drop trailing punctuation or overly generic words
        if (!unit || unit.length > 40) unit = null;
      }
      // Use a stable column-index-based key to avoid losing non-ASCII characters
      const key = 'col_' + i;
      metricCols.push({ index: i, name, key, unit });
    }
    if (!metricCols.length) return;
    // Data mapping
    const dataByISO = {};
    rows.forEach(r => {
      const raw = (r[isoCol] || '').trim().toUpperCase();
      if (!raw) return;
      let iso = null;
      if (raw.length === 2) { iso = raw; }
      else if (raw.length === 3) { iso = iso3To2[raw] || null; }
      if (!iso || !isoSet.has(iso)) return;
      const obj = dataByISO[iso] || (dataByISO[iso] = {});
      const nameZh = (r[nameCol] || '').trim();
      if (nameZh) obj.__nameZh = nameZh;
      metricCols.forEach(mc => {
        const v = tryParseNumber(r[mc.index]);
        if (v != null) obj[mc.key] = v;
      });
    });
    const metricsIndex = metricCols.map(mc => ({ key: mc.key, name: mc.name, nameZh: mc.name, unit: mc.unit || null, file: 'csv:各国数据2024年.csv#' + mc.key, normalization: 'linear', description: '来自各国数据2024年.csv' }));
    WAREHOUSE_CSV = { isoSet, headers: header, metrics: metricsIndex, dataByISO };
    // eslint-disable-next-line no-console
    console.log('CSV warehouse loaded: metrics =', metricsIndex.length);
  } catch (e) {
    // ignore
  }
}

function parseCSVLine(line) {
  const result = [];
  let cur = '';
  let inQuotes = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (inQuotes) {
      if (ch === '"') {
        if (line[i + 1] === '"') { cur += '"'; i++; } else { inQuotes = false; }
      } else { cur += ch; }
    } else {
      if (ch === ',') { result.push(cur); cur = ''; }
      else if (ch === '"') { inQuotes = true; }
      else { cur += ch; }
    }
  }
  result.push(cur);
  return result;
}

// Removed obsolete sanitizeMetricKey (no longer used; keys now fixed by column index).

function tryParseNumber(val) {
  if (val == null) return null;
  const s = String(val).trim().replace(/[,%\s,]/g, ''); // drop commas, spaces, percent signs
  if (s === '') return null;
  const n = Number(s);
  return Number.isFinite(n) ? n : null;
}

// ========================= INFO PANEL RENDERING =========================
function formatNumber(v) {
  if (v == null) return '—';
  return v.toLocaleString('en-US');
}

function deriveCountryName(f) {
  if (!f || !f.properties) return '—';
  const p = f.properties;
  const iso = p.ISO_A2 || p.ISO_A2_EH || p.ADM0_A3 || p.GU_A3 || null;
  // Prefer CSV-provided Chinese name if available
  if (iso && WAREHOUSE_CSV && WAREHOUSE_CSV.dataByISO && WAREHOUSE_CSV.dataByISO[iso] && WAREHOUSE_CSV.dataByISO[iso].__nameZh) {
    return WAREHOUSE_CSV.dataByISO[iso].__nameZh;
  }
  if (iso && COUNTRY_NAMES_ZH && COUNTRY_NAMES_ZH[iso]) return COUNTRY_NAMES_ZH[iso];
  // Fallback to existing English properties
  return p.ADMIN || p.NAME_LONG || p.NAME || p.BRK_NAME || p.FORMAL_EN || iso || '—';
}

// Dev helper: log ISO codes that are missing Chinese names
// Removed dev helper logMissingCountryNamesZH to reduce bundle size.

function updateInfoPanel(feature) {
  const panel = document.getElementById('infoPanel');
  if (!panel) return;
  const titleEl = document.getElementById('infoTitle');
  const contentEl = document.getElementById('infoContent');
  const sourceEl = document.getElementById('infoSource');
  const def = METRIC_DEFS[currentMetric] || null;
  const unitRaw = metricMeta && metricMeta.unit ? metricMeta.unit : (def ? def.unitFallback : 'value');
  const unit = UNIT_ZH[unitRaw] || unitRaw;
  const label = def ? def.label : '数据';
  if (!metricLoaded) {
    titleEl.textContent = '国家名称';
    contentEl.textContent = '点击一个国家，仅查看国家名称';
    if (sourceEl) sourceEl.textContent = '';
    return;
  }
  if (!feature) {
    const metricTitle = (METRICS_INDEX && currentMetric) ? ( (METRICS_INDEX.find(m=>m.key===currentMetric) || {}).nameZh || (METRIC_DEFS[currentMetric] ? METRIC_DEFS[currentMetric].title : null) ) : (def ? def.title : 'Metric');
    titleEl.textContent = metricTitle || (def ? def.title : 'Metric');
    if (currentMetric === 'country_names') {
      contentEl.textContent = '点击一个国家，仅查看国家名称';
    } else {
      contentEl.textContent = '点击一个国家查看 ' + (label || '数据') + (unit ? '（' + unit + '）' : '');
    }
    if (sourceEl && metricMeta && currentMetric !== 'country_names') {
      sourceEl.textContent = (metricMeta.source && metricMeta.source.length ? '来源: ' + metricMeta.source[0] : '') + (metricMeta.lastUpdated ? ' | 更新: ' + metricMeta.lastUpdated : '');
    }
    return;
  }
  const name = deriveCountryName(feature);
  const value = feature.__metricValue;
  titleEl.textContent = name;
  if (currentMetric === 'country_names') {
    contentEl.textContent = '';
  } else {
    let displayValue;
    if (value == null) {
      displayValue = '暂无数据';
    } else if (currentMetric === 'population_2024') {
      // 人口使用更自然的单位：亿 / 千万 / 百万 / 万 / 人
      const absVal = Math.abs(value);
      if (absVal >= 1e8) {
        displayValue = (value / 1e8).toFixed(1).replace(/\.0$/, '') + '亿';
      } else if (absVal >= 1e7) {
        displayValue = (value / 1e7).toFixed(1).replace(/\.0$/, '') + '千万';
      } else if (absVal >= 1e6) {
        displayValue = (value / 1e6).toFixed(1).replace(/\.0$/, '') + '百万';
      } else if (absVal >= 1e4) {
        displayValue = (value / 1e4).toFixed(1).replace(/\.0$/, '') + '万';
      } else {
        displayValue = formatNumberLocalized(value);
      }
    } else {
      // Unit-aware number formatting
      const u = (unit || '').toLowerCase();
      const isPercent = u.includes('%') || u.includes('百分比') || u.includes('percent');
      const isUsd = u.includes('美元') || u.includes('usd') || u.includes('us$') || u.includes('dollar');
      if (isPercent) {
        // Limit decimals for percentages
        const v = Number(value);
        if (Number.isFinite(v)) {
          displayValue = v.toFixed(Math.abs(v) < 1 ? 3 : 2).replace(/\.0+$/, '.0');
        } else {
          displayValue = formatNumberLocalized(value);
        }
      } else if (isUsd) {
        // Compact currency formatting for USD
        const v = Number(value);
        if (Number.isFinite(v)) {
          if (Math.abs(v) >= 1e12) {
            displayValue = (v / 1e12).toFixed(2).replace(/\.00$/, '') + '万亿美元';
          } else if (Math.abs(v) >= 1e9) {
            displayValue = (v / 1e9).toFixed(1).replace(/\.0$/, '') + '十亿美元';
          } else if (Math.abs(v) >= 1e6) {
            displayValue = (v / 1e6).toFixed(1).replace(/\.0$/, '') + '百万美元';
          } else {
            displayValue = formatNumberLocalized(v) + ' 美元';
          }
        } else {
          displayValue = formatNumberLocalized(value);
        }
      } else {
        // Area/length compact units based on unit keywords
        const v = Number(value);
        const uText = (unit || '').toLowerCase();
        const isKm2 = uText.includes('平方公里') || uText.includes('平方千米') || uText.includes('km²') || uText.includes('km2');
        const isKm = (!isKm2) && (uText.includes('公里') || uText.includes('千米') || uText.includes('km'));
        const isMeter = (!isKm2 && !isKm) && (uText.includes('米') || uText.includes('m'));
        if (Number.isFinite(v) && (isKm2 || isKm || isMeter)) {
          if (isKm2) {
            if (Math.abs(v) >= 1e6) {
              displayValue = (v / 1e6).toFixed(2).replace(/\.00$/, '') + ' 百万平方公里';
            } else if (Math.abs(v) >= 1e4) {
              displayValue = (v / 1e4).toFixed(2).replace(/\.00$/, '') + ' 万平方公里';
            } else {
              displayValue = formatNumberLocalized(v);
            }
          } else if (isKm) {
            if (Math.abs(v) >= 1e6) {
              displayValue = (v / 1e6).toFixed(2).replace(/\.00$/, '') + ' 百万公里';
            } else if (Math.abs(v) >= 1e4) {
              displayValue = (v / 1e4).toFixed(2).replace(/\.00$/, '') + ' 万公里';
            } else {
              displayValue = formatNumberLocalized(v);
            }
          } else if (isMeter) {
            if (Math.abs(v) >= 1e6) {
              displayValue = (v / 1e6).toFixed(2).replace(/\.00$/, '') + ' 百万米';
            } else if (Math.abs(v) >= 1e4) {
              displayValue = (v / 1e4).toFixed(2).replace(/\.00$/, '') + ' 万米';
            } else {
              displayValue = formatNumberLocalized(v);
            }
          }
        } else {
          displayValue = formatNumberLocalized(value);
        }
      }
    }
    let finalUnit = unit;
    if (finalUnit === 'value') finalUnit = null; // hide generic placeholder
    // If label already contains the unit text (e.g. 外国直接投资净流出（占GDP的百分比）) avoid duplication
    if (finalUnit && label && label.indexOf(finalUnit) !== -1) finalUnit = null;
    // For percent units, append % symbol if not already present in unit string
    const percentSuffix = (finalUnit && (finalUnit.includes('%') || finalUnit.includes('百分比'))) ? '%' : '';
    // If we already embedded a currency unit inside displayValue for USD, avoid appending unit again
    const suppressUnit = (finalUnit && (finalUnit.includes('美元') || finalUnit.toLowerCase().includes('usd'))) && /美元$/.test(displayValue);
    contentEl.textContent = label + ': ' + displayValue + (displayValue !== '暂无数据' && !suppressUnit ? ((finalUnit ? ' ' + finalUnit : '') + percentSuffix) : '');
  }
  if (sourceEl && metricMeta && currentMetric !== 'country_names') {
    const srcPrimary = metricMeta.source && metricMeta.source.length ? metricMeta.source[0] : '';
    sourceEl.textContent = srcPrimary ? ('来源: ' + srcPrimary) : '';
  }
}

// Attach search events after DOM ready (renderer already appended)
setTimeout(() => {
  const btn = document.getElementById('metricSearchBtn');
  const input = document.getElementById('metricInput');
  const sugg = document.getElementById('metricSuggestions');
  if (btn && input && sugg) {
    let suggestionItems = [];
    let highlightedIndex = -1;

    const loadMetricSafe = (key) => {
      if (!key) return;
      let found = null;
      if (METRICS_INDEX) {
        found = METRICS_INDEX.find(m => m.key === key) || null;
        if (found) {
          const isCsv = typeof found.file === 'string' && found.file.startsWith('csv:');
          // Create a def entry for both JSON and CSV to route loadMetric accordingly
          if (isCsv) {
            METRIC_DEFS[found.key] = { file: found.file, norm: found.normalization || 'linear', title: found.name, label: found.name };
          } else {
            METRIC_DEFS[found.key] = METRIC_DEFS[found.key] || { file: found.file.replace(/^src\/files\//, ''), norm: found.normalization || 'linear', title: found.name, label: found.name };
          }
        }
      }
      // 同步搜索框显示为当前已加载指标的名称
      if (found) {
        input.value = found.nameZh || found.name || found.key;
      }
      loadMetric(key);
    };

    const renderSuggestions = (query) => {
      const qRaw = (query || '').trim();
      // 未输入任何内容时，不显示提示列表
      if (!qRaw) {
        sugg.style.display = 'none';
        suggestionItems = [];
        highlightedIndex = -1;
        return;
      }
      if (!METRICS_INDEX || !METRICS_INDEX.length) {
        sugg.style.display = 'none';
        suggestionItems = [];
        highlightedIndex = -1;
        return;
      }
      const q = qRaw.toLowerCase();
      let list = METRICS_INDEX;
      if (q) {
        list = METRICS_INDEX.filter(m => {
          const zh = (m.nameZh || '').toLowerCase();
          const en = (m.name || '').toLowerCase();
          const key = (m.key || '').toLowerCase();
          return zh.includes(q) || en.includes(q) || key.includes(q);
        });
      }
      if (!list.length) {
        sugg.innerHTML = '<div style="padding:6px 10px;color:#8a95a1;">无匹配指标</div>';
        sugg.style.display = 'block';
        suggestionItems = [];
        highlightedIndex = -1;
        return;
      }
      sugg.innerHTML = '';
      suggestionItems = list.slice(0, 12);
      highlightedIndex = -1;
      suggestionItems.forEach((m, idx) => {
        const div = document.createElement('div');
        // 提示框中只显示中文名称（没有中文则退回英文名）
        div.textContent = m.nameZh || m.name || m.key;
        div.dataset.key = m.key;
        div.style.padding = '6px 10px';
        div.style.cursor = 'pointer';
        div.addEventListener('mouseenter', () => {
          highlightedIndex = idx;
          updateHighlight();
        });
        div.addEventListener('click', () => {
          input.value = m.nameZh || m.name;
          sugg.style.display = 'none';
          loadMetricSafe(m.key);
        });
        sugg.appendChild(div);
      });
      sugg.style.display = 'block';
    };

    const updateHighlight = () => {
      const children = Array.from(sugg.children);
      children.forEach((el, i) => {
        if (i === highlightedIndex) {
          el.style.background = '#e4ecf5';
          // Ensure the highlighted item stays visible within the scrollable list
          try { el.scrollIntoView({ block: 'nearest' }); } catch (e) {}
        } else {
          el.style.background = '#fff';
        }
      });
    };

    input.addEventListener('input', (e) => {
      renderSuggestions(e.target.value);
    });

    // 聚焦时不自动展开，只有真正输入内容时才显示

    input.addEventListener('keydown', (e) => {
      if (e.key === 'ArrowDown') {
        if (!suggestionItems.length) return;
        e.preventDefault();
        highlightedIndex = (highlightedIndex + 1) % suggestionItems.length;
        updateHighlight();
      } else if (e.key === 'ArrowUp') {
        if (!suggestionItems.length) return;
        e.preventDefault();
        highlightedIndex = (highlightedIndex <= 0 ? suggestionItems.length - 1 : highlightedIndex - 1);
        updateHighlight();
      } else if (e.key === 'Enter') {
        const q = (input.value || '').trim().toLowerCase();
        if (!METRICS_INDEX) return;
        let found = null;
        if (highlightedIndex >= 0 && highlightedIndex < suggestionItems.length) {
          found = suggestionItems[highlightedIndex];
        } else if (q) {
          found = METRICS_INDEX.find(m => {
            const zh = (m.nameZh || '').toLowerCase();
            const en = (m.name || '').toLowerCase();
            const key = (m.key || '').toLowerCase();
            return zh === q || en === q || key === q;
          }) || METRICS_INDEX.find(m => {
            const zh = (m.nameZh || '').toLowerCase();
            const en = (m.name || '').toLowerCase();
            const key = (m.key || '').toLowerCase();
            return zh.includes(q) || en.includes(q) || key.includes(q);
          });
        }
        if (found) {
          loadMetricSafe(found.key);
          sugg.style.display = 'none';
        }
      } else if (e.key === 'Escape') {
        sugg.style.display = 'none';
      }
    });

    btn.addEventListener('click', () => {
      const q = (input.value || '').trim().toLowerCase();
      if (!METRICS_INDEX || !q) {
        renderSuggestions('');
        return;
      }
      const found = METRICS_INDEX.find(m => {
        const zh = (m.nameZh || '').toLowerCase();
        const en = (m.name || '').toLowerCase();
        const key = (m.key || '').toLowerCase();
        return zh.includes(q) || en.includes(q) || key.includes(q);
      });
      if (found) {
        loadMetricSafe(found.key);
        sugg.style.display = 'none';
      } else {
        renderSuggestions(q);
      }
    });

    document.addEventListener('click', (e) => {
      const panel = document.getElementById('searchPanel');
      if (!panel || !panel.contains(e.target)) {
        sugg.style.display = 'none';
        highlightedIndex = -1;
        suggestionItems = [];
      }
    });
  }
}, 200);

// Localized number formatter for Chinese grouping
function formatNumberLocalized(v) {
  if (v == null) return '—';
  // Use Intl with zh-CN locale
  try {
    return new Intl.NumberFormat('zh-CN').format(v);
  } catch (e) {
    return v.toString();
  }
}

function animate() {
  controls.update();
  if (colorTransition.isAnimating) refreshPolygons();
  renderer.render(scene, camera);
  requestAnimationFrame(animate);
}

// Remove Globe-provided stroke line objects that may reappear after polygonsData refresh
function cleanupAutoStrokeLines() {
  if (!Globe) return;
  Globe.traverse(obj => {
    if ((obj.type === 'LineSegments' || obj.type === 'Line') && obj.name !== 'neonCountryOutlines' && obj.name !== 'graticuleLines') {
      // These are thin default strokes; hide them to prevent back hemisphere artifacts
      obj.visible = false;
    }
  });
}

