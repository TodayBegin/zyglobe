/**
 * Minimalist interactive globe.
 * Focus: clarity, small surface area for AI reasoning.
 * Features: hover/selection fill, thick selected outline, graticule, hemisphere culling to hide back lines.
 */
import ThreeGlobe from "three-globe";
import { WebGLRenderer, Scene, NormalBlending, Vector3, Color, AmbientLight, PerspectiveCamera, Raycaster, Vector2 } from "three";
import { OrbitControls } from "three/examples/jsm/controls/OrbitControls.js";
// Load base countries lazily so we can merge overrides (e.g. small-country fixes)
import baseCountries from "./files/ne_110m_admin_0_countries.geojson";
import { LineSegments2 } from "three/examples/jsm/lines/LineSegments2.js";
import { LineMaterial } from "three/examples/jsm/lines/LineMaterial.js";
import { LineSegmentsGeometry } from "three/examples/jsm/lines/LineSegmentsGeometry.js";
import appState from "./state.js";
import { setupInfoPanelDrag, updateInfoPanel } from "./ui_panel.js";
import { initMetricController, applyMetricByKey } from "./metrics_controller.js";
import { COUNTRY_NAME_METRIC, loadCountryNamesZH, computeNormalizedMetric } from "./data_layer.js";

const state = appState;
const colorTransition = state.colorTransition;

// FPS counter state
let fpsElem = null;
let fpsLastTime = Date.now();
let fpsFrameCount = 0;
// Throttle control for polygon refreshes
let lastPolygonRefresh = 0;
const POLYGON_REFRESH_INTERVAL_MS = 120; // limit polygon updates to ~8Hz

// Cache for selected outline meshes to avoid rebuilding identical geometry
const selectedOutlineCache = new Map();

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

// Helper: approximate whether a feature is 'small' by its lon/lat bbox area (degrees^2).
function isSmallFeatureApprox(f) {
  try {
    const geom = f && f.geometry;
    if (!geom || !geom.coordinates) return false;
    let lonMin = 180, lonMax = -180, latMin = 90, latMax = -90;
    const processRing = (ring) => {
      for (let i = 0; i < ring.length; i++) {
        const c = ring[i];
        const lon = c[0]; const lat = c[1];
        if (lon < lonMin) lonMin = lon;
        if (lon > lonMax) lonMax = lon;
        if (lat < latMin) latMin = lat;
        if (lat > latMax) latMax = lat;
      }
    };
    if (geom.type === 'Polygon') {
      processRing(geom.coordinates[0] || []);
    } else if (geom.type === 'MultiPolygon') {
      for (let p = 0; p < geom.coordinates.length; p++) {
        processRing(geom.coordinates[p][0] || []);
      }
    }
    const lonRange = Math.abs(lonMax - lonMin);
    const latRange = Math.abs(latMax - latMin);
    const bboxArea = lonRange * latRange; // degrees^2 approx
    return bboxArea < 0.5;
  } catch (e) { return false; }
}

// Populate `countries` variable by merging baseCountries with any local overrides
let countries = baseCountries || { type: 'FeatureCollection', features: [] };

// If a local override file exists, import it (webpack will inline/resolve .geojson imports)
let singaporeOverride = null;
try {
  // require used so that missing file does not break static analysis in environments without the file
  // webpack's json loader will convert the .geojson to a JS object
  // eslint-disable-next-line global-require, import/no-dynamic-require
  singaporeOverride = require('./files/singapore_50m.geojson');
} catch (e) {
  // file not present at build time; skip silently
  singaporeOverride = null;
}

if (singaporeOverride && singaporeOverride.features && singaporeOverride.features.length) {
  countries.features = countries.features.filter(f => {
    try { return !(f.properties && (f.properties.ISO_A3 === 'SGP' || f.properties.ISO_A2 === 'SG')); } catch (e) { return true; }
  });
  countries.features.push(...singaporeOverride.features);
}

init();
initGlobe();
onWindowResize();
animate();

// SECTION Initializing core ThreeJS elements
function init() {
  // Initialize renderer
  state.renderer = new WebGLRenderer({ antialias: true, logarithmicDepthBuffer: true });
  state.renderer.setPixelRatio(window.devicePixelRatio);
  state.renderer.setSize(window.innerWidth, window.innerHeight);
  document.body.appendChild(state.renderer.domElement);

  // Initialize scene, light
  state.scene = new Scene();
  // Soft uniform ambient only – flat line-art look (no directional shading)
  state.scene.add(new AmbientLight(0xffffff, 0.9));
  state.scene.background = new Color(MIN_STYLE.background);

  // Initialize camera, light (match index.js approach)
  state.camera = new PerspectiveCamera();
  state.camera.aspect = window.innerWidth / window.innerHeight;
  state.camera.updateProjectionMatrix();

  // Remove directional/point lights for flat appearance

  state.camera.position.z = 400;
  state.camera.position.x = 0;
  state.camera.position.y = 0;

  state.scene.add(state.camera);

  // Minimalist style: no starfield, no fog

  // Surface runtime errors to the console for easier debugging
  window.addEventListener("error", (e) => {
    // eslint-disable-next-line no-console
    console.error("Runtime error:", e.error || e.message || e);
  });

  // Initialize controls
  state.controls = new OrbitControls(state.camera, state.renderer.domElement);
  state.controls.enableDamping = true;
  state.controls.dynamicDampingFactor = 0.01;
  state.controls.enablePan = false;
  state.controls.minDistance = 200;
  state.controls.maxDistance = 500;
  state.controls.rotateSpeed = 0.8;
  state.controls.zoomSpeed = 1;
  state.controls.autoRotate = false;

  // 全角旋转
  state.controls.minPolarAngle = 0;
  state.controls.maxPolarAngle = Math.PI;

  // No post-processing used

  window.addEventListener("resize", onWindowResize, false);

  // Enable dragging of the info panel (top-right data card)
  setupInfoPanelDrag();

  // Create FPS counter in bottom-left
  try {
    fpsElem = document.createElement('div');
    fpsElem.id = 'fpsCounter';
    fpsElem.style.position = 'fixed';
    fpsElem.style.left = '8px';
    fpsElem.style.bottom = '8px';
    fpsElem.style.padding = '6px 8px';
    fpsElem.style.background = 'rgba(0,0,0,0.6)';
    fpsElem.style.color = '#fff';
    fpsElem.style.fontFamily = 'Arial, Helvetica, sans-serif';
    fpsElem.style.fontSize = '12px';
    fpsElem.style.borderRadius = '4px';
    fpsElem.style.zIndex = 9999;
    fpsElem.textContent = 'FPS: --';
    document.body.appendChild(fpsElem);
  } catch (e) {}
}

// Ensure polygon materials stay transparent & ordered
function applyPolygonMaterialSettings() {
  const globe = state.globe;
  if (!globe) return;
  try {
    globe.traverse((c) => {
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
  if (!countries || !countries.features || !state.globe) return;

  // Use globe radius if available
  let baseRadius = 100;
  if (state.globeMesh && state.globeMesh.geometry && state.globeMesh.geometry.boundingSphere) {
    baseRadius = state.globeMesh.geometry.boundingSphere.radius;
  }
  // Micro-lift for outline stability
  const radius = baseRadius * 1.001; // increased lift for line stability
  const positions = [];
  const visitedEdges = new Set();

  function addEdge(a, b) {
    // Deduplicate shared borders to optimize draw calls
    // Use 4 decimal places (~11m precision) to identify shared vertices
    const k1 = `${a[0].toFixed(4)},${a[1].toFixed(4)}`;
    const k2 = `${b[0].toFixed(4)},${b[1].toFixed(4)}`;
    if (k1 === k2) return; // Skip zero-length edges

    // Sort keys to ensure direction independence (A->B is same as B->A)
    const edgeKey = k1 < k2 ? `${k1}|${k2}` : `${k2}|${k1}`;
    if (visitedEdges.has(edgeKey)) return;
    visitedEdges.add(edgeKey);

    const v1 = lonLatToVec(a[0], a[1]);
    const v2 = lonLatToVec(b[0], b[1]);
    positions.push(v1.x, v1.y, v1.z, v2.x, v2.y, v2.z);
  }

  function pushRing(ring) {
    if (!ring || ring.length < 3) return;
    for (let i = 0; i < ring.length - 1; i++) addEdge(ring[i], ring[i + 1]);
    // Close ring if needed (addEdge handles zero-length check)
    addEdge(ring[ring.length - 1], ring[0]);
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
  let target = state.globe;
  if (state.globeMesh) {
    target = state.globeMesh;
  } else {
    // Try to find it if global var not yet set
    state.globe.traverse(c => {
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
  state.scene.add(grid);
}

// SECTION Globe
function initGlobe() {
  // Initialize the Globe using country polygons from GeoJSON
  state.globe = new ThreeGlobe({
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

      if (isSmallFeatureApprox(feat)) {
        // keep cap transparent for small polygons; selection will be highlighted by outline only
        return MIN_STYLE.transparent;
      }
      // If metric data loaded, apply gamma-corrected grayscale
      if (state.metricLoaded && typeof feat.__metricValue === 'number') {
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

  const globe = state.globe;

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
  state.raycaster = new Raycaster();
  state.mouseCoords = new Vector2();
  const { raycaster, mouseCoords } = state;
  // Use pointerdown on the renderer canvas to detect clicks
  state.renderer.domElement.addEventListener("pointerdown", (evt) => {
    // pointerdown
    
    if (!state.globeMesh) {
      // eslint-disable-next-line no-console
      console.warn("Globe mesh not found yet; click ignored.");
      return;
    }

    // Raycast globe surface
    const rect = state.renderer.domElement.getBoundingClientRect();
    mouseCoords.x = ((evt.clientX - rect.left) / rect.width) * 2 - 1;
    mouseCoords.y = -((evt.clientY - rect.top) / rect.height) * 2 + 1;
    raycaster.setFromCamera(mouseCoords, state.camera);
    const intersects = raycaster.intersectObject(state.globeMesh, true);
    // eslint-disable-next-line no-console
    // intersects length: debug removed
    if (!intersects.length) {
      // 点击到完全无交点区域（如画布空白），清除标签
      if (state.selectedFeature) {
        state.selectedFeature.__selected = false;
        state.selectedFeature.__hover = false;
        state.selectedFeature = null;
        if (state.hoverFeature) state.hoverFeature.__hover = false;
        state.hoverFeature = null;
        removeSelectedOutline();
        updateInfoPanel(null);
        refreshPolygons();
      }
      return;
    }

    // Intersection point is in world coordinates; convert to globe local space
    const ptWorld = intersects[0].point.clone();
    const ptLocal = ptWorld.clone();
    state.globeMesh.worldToLocal(ptLocal);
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
      if (state.selectedFeature && state.selectedFeature !== foundFeat) {
        state.selectedFeature.__selected = false;
        state.selectedFeature.__hover = false; // Ensure old selection is not hovered
        // Old selection deselects
        startColorTransition(state.selectedFeature, false);
      }

      // 如果再次点击同一个已选中国家：保持选中状态，仅刷新面板
      if (state.selectedFeature === foundFeat && foundFeat.__selected) {
        // 确保选中样式存在
        ensureSelectedOutline(foundFeat);
        foundFeat.__hover = false;
        if (state.hoverFeature === foundFeat) state.hoverFeature = null;
        updateInfoPanel(foundFeat);
        refreshPolygons();
        return;
      }

      // 正常选择流程：将该国家标记为选中
      const willBeSelected = true;
      foundFeat.__selected = true;
      state.selectedFeature = foundFeat;
      foundFeat.__hover = false;
      if (state.hoverFeature === foundFeat) state.hoverFeature = null;
      ensureSelectedOutline(foundFeat);

      // 启动颜色动画
      startColorTransition(foundFeat, willBeSelected);
      updateInfoPanel(state.selectedFeature); // update panel with new selection
      
      refreshPolygons();
    } else {
      // ocean click: 不再特殊处理，这里不会进入（因为 findFeatureAt 返回 null 才会进入此分支）
    }
  });

  // Pointer move hover detection (throttled)
  let lastHoverTs = 0;
  state.renderer.domElement.addEventListener('pointermove', (evt) => {
    const now = Date.now();
    if (now - lastHoverTs < 40) return; // ~25fps hover updates
    lastHoverTs = now;
    if (!state.globeMesh) return;
    const rect = state.renderer.domElement.getBoundingClientRect();
    mouseCoords.x = ((evt.clientX - rect.left) / rect.width) * 2 - 1;
    mouseCoords.y = -((evt.clientY - rect.top) / rect.height) * 2 + 1;
    raycaster.setFromCamera(mouseCoords, state.camera);
    const intersects = raycaster.intersectObject(state.globeMesh, true);
    if (!intersects.length) {
      if (state.hoverFeature) {
        state.hoverFeature.__hover = false;
        state.hoverFeature = null;
        refreshPolygons();
      }
      return;
    }
    const ptWorld = intersects[0].point.clone();
    const ptLocal = ptWorld.clone();
    state.globeMesh.worldToLocal(ptLocal);
    const r = ptLocal.length();
    const lat = (Math.asin(ptLocal.y / r) * 180) / Math.PI;
    const lon = (-Math.atan2(ptLocal.z, ptLocal.x) * 180) / Math.PI;
    const feat = findFeatureAt(lon, lat);
    if (feat !== state.hoverFeature) {
      if (state.hoverFeature) state.hoverFeature.__hover = false;
      if (feat && !feat.__selected) {
        feat.__hover = true;
        state.hoverFeature = feat;
      } else {
        state.hoverFeature = null;
      }
      globe.polygonsData(countries.features);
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

  globe.rotateY(-Math.PI * (5 / 9));
  globe.rotateZ(-Math.PI / 6);
  // Static polygon side color: only darken sides for the selected feature
  globe.polygonSideColor((feat) => {
    try {
      if (feat && feat.__selected && !isSmallFeatureApprox(feat)) return 'rgba(30,50,80,0.88)';
    } catch (e) {}
    return 'rgba(0,0,0,0)';
  });
  // Keep original polygon strokes fully transparent; custom outline layer handles borders
  globe.polygonStrokeColor(() => 'rgba(0,0,0,0)');

  // Globe material override (flat style)
  try {
    const globeMaterialOverride = globe.globeMaterial();
    // Flat light surface – nearly white, no emissive
    globeMaterialOverride.color = new Color(0xfaf9f6);
    globeMaterialOverride.emissive = new Color(0x000000);
    globeMaterialOverride.emissiveIntensity = 0.0;
    globeMaterialOverride.metalness = 0.0;
    globeMaterialOverride.roughness = 1.0;
    globeMaterialOverride.clearcoat = 0.0;
    globeMaterialOverride.transparent = false;
    globe.showAtmosphere(false); // remove glow shell/atmosphere look
    // Push sphere slightly inward to reduce coplanar interaction with polygon caps
    globeMaterialOverride.polygonOffset = true;
    globeMaterialOverride.polygonOffsetFactor = -2.0;
    globeMaterialOverride.polygonOffsetUnits = -2.0;
  } catch (e) {}

  state.scene.add(globe);

  // Glow shell removed

  // Removed early build; will build after globe ready to follow initial animation
  // Globe initialized

  // After globe internal meshes are ready, aggressively reapply material settings
  if (typeof globe.onGlobeReady === 'function') {
    globe.onGlobeReady(() => {
      applyPolygonMaterialSettingsWithPolling(1000);
      const existing = globe.getObjectByName('neonCountryOutlines');
      if (existing) existing.parent.remove(existing);
      buildNeonCountryOutlines();
      buildGraticule();
      // 默认加载“国家名称”数据，用于点击只展示国家名
      initializeMetricsHandling();
    });
  } else {
    // Fallback: schedule polling & delayed outline build
    setTimeout(() => {
      applyPolygonMaterialSettingsWithPolling(800);
      const existing = globe.getObjectByName('neonCountryOutlines');
      if (existing) existing.parent.remove(existing);
      buildNeonCountryOutlines();
      buildGraticule();
      initializeMetricsHandling();
    }, 300);
  }

  // Find the actual globe mesh object in the scene (three-globe sets __globeObjType = 'globe')
  state.scene.traverse((obj) => {
    if (obj && obj.__globeObjType === "globe") {
      state.globeMesh = obj;
      // eslint-disable-next-line no-console
      // Globe mesh found
      // Micro-shrink globe to create additional separation from polygon caps
      state.globeMesh.scale.setScalar(0.9993);
    }
  });
  // Ensure polygon materials behave correctly for transparent caps/sides
  applyPolygonMaterialSettings();
  // Apply polygon offset and render order tweaks to avoid z-fighting / flicker when rotating
  if (state.globeMesh) {
    state.globeMesh.traverse((c) => {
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
  state.camera.aspect = window.innerWidth / window.innerHeight;
  state.camera.updateProjectionMatrix();
  state.renderer.setSize(window.innerWidth, window.innerHeight);
  // No post-processing resize needed
  
  // Update resolution for Fat Lines
  const lines = state.scene.getObjectByName('neonCountryOutlines');
  if (lines && lines.material && lines.material.resolution) {
    lines.material.resolution.set(window.innerWidth, window.innerHeight);
  }
  if (state.selectedOutlineMesh && state.selectedOutlineMesh.material && state.selectedOutlineMesh.material.resolution) {
    state.selectedOutlineMesh.material.resolution.set(window.innerWidth, window.innerHeight);
  }
}

// 已移除直接几何操控路径

// 颜色过渡辅助函数
function startColorTransition(feature, toSelected) {
  // Minimalist navy scheme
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
  
  // If this is a very small feature, skip the animated transition to avoid
  // frequent calls to refreshPolygons() which can cause visible flicker/darkening.
  if (feature && isSmallFeatureApprox(feature)) {
    // Apply final state immediately
    if (toSelected) {
      feature.__selected = true;
      feature.__hover = false;
      ensureSelectedOutline(feature);
    } else {
      feature.__selected = false;
      removeSelectedOutline();
    }
    // Force a single refresh (no animation)
    refreshPolygons();
    return;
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
    if (geom.type === 'Polygon') {
      if (geom.coordinates && geom.coordinates.length) {
        // include outer ring of the polygon
        rings.push(geom.coordinates[0]);
      }
    } else if (geom.type === 'MultiPolygon') {
      if (geom.coordinates && geom.coordinates.length) {
        // include outer ring of each polygon part so selected outline covers all islands
        for (let p = 0; p < geom.coordinates.length; p++) {
          const poly = geom.coordinates[p];
          if (poly && poly.length) {
            rings.push(poly[0]);
          }
        }
      }
    }
    if (!rings.length) return null;
    let baseRadius = 100; if (state.globeMesh && state.globeMesh.geometry && state.globeMesh.geometry.boundingSphere) baseRadius = state.globeMesh.geometry.boundingSphere.radius;
    const radius = baseRadius * 1.0012; // increased lift for selected outline stability
    const positions = [];
    function lonLatToVec(lon, lat) { return lonLatToVector3(radius, lon, lat); }
    // Push edges for each ring (handle multiple rings for MultiPolygon)
    rings.forEach(ring => {
      for (let i = 0; i < ring.length - 1; i++) {
        const a = ring[i];
        const b = ring[i + 1];
        const v1 = lonLatToVec(a[0], a[1]);
        const v2 = lonLatToVec(b[0], b[1]);
        positions.push(v1.x, v1.y, v1.z, v2.x, v2.y, v2.z);
      }
      const last = ring[ring.length - 1];
      const first = ring[0];
      const vl = lonLatToVec(last[0], last[1]);
      const vf = lonLatToVec(first[0], first[1]);
      positions.push(vl.x, vl.y, vl.z, vf.x, vf.y, vf.z);
    });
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
  if (!feature || !state.globeMesh) return;
  // compute a stable cache key for the feature (prefer ISO_A2 / ADM0_A3 / id / name)
  const props = feature.properties || {};
  const cacheKey = (props.ISO_A2 && props.ISO_A2.trim()) || (props.ADM0_A3 && props.ADM0_A3.trim()) || feature.id || (props.NAME && props.NAME.trim()) || null;

  // If current selected outline already corresponds to this feature, ensure it's attached and return
  if (state.selectedOutlineMesh && state.selectedOutlineMesh.userData && state.selectedOutlineMesh.userData.__outlineKey === cacheKey) {
    if (!state.selectedOutlineMesh.parent) state.globeMesh.add(state.selectedOutlineMesh);
    return;
  }

  // Remove previous outline from scene but keep it in cache
  if (state.selectedOutlineMesh && state.selectedOutlineMesh.parent) state.selectedOutlineMesh.parent.remove(state.selectedOutlineMesh);

  // Use cached outline if available
  if (cacheKey && selectedOutlineCache.has(cacheKey)) {
    const cached = selectedOutlineCache.get(cacheKey);
    state.selectedOutlineMesh = cached;
    if (state.selectedOutlineMesh) state.globeMesh.add(state.selectedOutlineMesh);
    return;
  }

  // Build, cache and attach
  const outline = buildSelectedOutline(feature);
  if (outline) {
    if (cacheKey) {
      outline.userData = outline.userData || {};
      outline.userData.__outlineKey = cacheKey;
      selectedOutlineCache.set(cacheKey, outline);
    }
    state.selectedOutlineMesh = outline;
    state.globeMesh.add(state.selectedOutlineMesh);
  }
}

function removeSelectedOutline() {
  if (state.selectedOutlineMesh && state.selectedOutlineMesh.parent) state.selectedOutlineMesh.parent.remove(state.selectedOutlineMesh);
  state.selectedOutlineMesh = null;
}

function refreshPolygons() {
  state.globe.polygonsData(countries.features);
  applyPolygonMaterialSettings();
  cleanupAutoStrokeLines();
  if (state.selectedFeature) ensureSelectedOutline(state.selectedFeature);
  setTimeout(() => { applyPolygonMaterialSettings(); cleanupAutoStrokeLines(); }, 120);
}

function initializeMetricsHandling() {
  loadCountryNamesZH();
  initMetricController({ onMetricApplied: refreshMetricVisuals });
  // 默认加载“国家名称”指标，不占用仓库查询配额，并且不要把该标签写入搜索框（页面初始应为空）
  void applyMetricByKey(COUNTRY_NAME_METRIC.key, { suppressSync: true });
}

function refreshMetricVisuals() {
  refreshPolygons();
  updateInfoPanel(null);
}

// ========================= DATA LAYER ADAPTERS =========================
// Deprecated metric loader removed; metrics_controller applies metrics directly.

// Info panel rendering now lives in ui_panel.js

function animate() {
  state.controls.update();
  // Throttle polygon refreshes to avoid heavy work at high FPS or when zoomed
  try {
    const now = Date.now();
    if (colorTransition.isAnimating) {
      if (now - lastPolygonRefresh > POLYGON_REFRESH_INTERVAL_MS) {
        refreshPolygons();
        lastPolygonRefresh = now;
      }
    }
  } catch (e) {}
  state.renderer.render(state.scene, state.camera);

  // FPS accounting (update every 500ms)
  try {
    fpsFrameCount += 1;
    const now = Date.now();
    const elapsed = now - fpsLastTime;
    if (elapsed >= 500) {
      const fps = Math.round((fpsFrameCount / elapsed) * 1000);
      if (fpsElem) fpsElem.textContent = `FPS: ${fps}`;
      fpsLastTime = now;
      fpsFrameCount = 0;
    }
  } catch (e) {}
  requestAnimationFrame(animate);
}

// Remove Globe-provided stroke line objects that may reappear after polygonsData refresh
function cleanupAutoStrokeLines() {
  if (!state.globe) return;
  state.globe.traverse(obj => {
    if ((obj.type === 'LineSegments' || obj.type === 'Line') && obj.name !== 'neonCountryOutlines' && obj.name !== 'graticuleLines') {
      // These are thin default strokes; hide them to prevent back hemisphere artifacts
      obj.visible = false;
    }
  });
}

