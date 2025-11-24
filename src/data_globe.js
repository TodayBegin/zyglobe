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
      if (colorTransition.isAnimating && feat === colorTransition.targetFeature) {
        const progress = computeColorProgress();
        if (progress >= 1) {
          colorTransition.isAnimating = false;
        } else {
          return interpolateColor(colorTransition.fromColor, colorTransition.toColor, progress);
        }
      }
      // Static minimalist state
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
    if (!intersects.length) return;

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
      
      // 清除之前选中的国家
      if (selectedFeature && selectedFeature !== foundFeat) {
        selectedFeature.__selected = false;
        selectedFeature.__hover = false; // Ensure old selection is not hovered
        
        // Old selection deselects
        startColorTransition(selectedFeature, false);
      }
      
      // 更新选中状态
      const willBeSelected = !foundFeat.__selected;
      foundFeat.__selected = willBeSelected;
      selectedFeature = willBeSelected ? foundFeat : null;
      
      // Update hover state based on selection
      if (willBeSelected) {
        foundFeat.__hover = false;
        if (hoverFeature === foundFeat) hoverFeature = null;
        ensureSelectedOutline(foundFeat);
      } else {
        foundFeat.__hover = true;
        hoverFeature = foundFeat;
        removeSelectedOutline();
      }
      
      // 启动颜色动画
      startColorTransition(foundFeat, willBeSelected);
      Globe.polygonsData(countries.features);
      applyPolygonMaterialSettingsWithPolling();
    } else {
      // eslint-disable-next-line no-console
      // ocean click
      // 点击海洋时，清除所有选中的国家
      if (selectedFeature) {
        const prevSelected = selectedFeature;
        prevSelected.__selected = false;
        prevSelected.__hover = false;
        selectedFeature = null;
        if (hoverFeature === prevSelected) hoverFeature = null;
        removeSelectedOutline();
        startColorTransition(prevSelected, false);
        Globe.polygonsData(countries.features);
        applyPolygonMaterialSettingsWithPolling();
      }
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
      // Ensure any stale outlines are removed before rebuilding
      const existing = Globe.getObjectByName('neonCountryOutlines');
      if (existing) existing.parent.remove(existing);
      // Rebuild outlines attached to Globe
      buildNeonCountryOutlines();
      buildGraticule();
    });
  } else {
    // Fallback: schedule polling & delayed outline build
    setTimeout(() => {
      applyPolygonMaterialSettingsWithPolling(800);
      const existing = Globe.getObjectByName('neonCountryOutlines');
      if (existing) existing.parent.remove(existing);
      buildNeonCountryOutlines();
      buildGraticule();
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

