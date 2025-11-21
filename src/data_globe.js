import ThreeGlobe from "three-globe";
import { WebGLRenderer, Scene, SphereGeometry, MeshBasicMaterial, Mesh, AdditiveBlending, NormalBlending, Vector3, Group, BufferGeometry, LineSegments, LineBasicMaterial, ShaderMaterial, BufferAttribute, Points, PointsMaterial, Float32BufferAttribute } from "three";
import {
  PerspectiveCamera,
  AmbientLight,
  DirectionalLight,
  Color,
  Fog,
  PointLight,
} from "three";
import { EffectComposer } from 'three/examples/jsm/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/examples/jsm/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/examples/jsm/postprocessing/UnrealBloomPass.js';
import { Raycaster, Vector2 } from "three";
import { OrbitControls } from "three/examples/jsm/controls/OrbitControls.js";
import { createGlowMesh } from "three-glow-mesh";
// Use Natural Earth GeoJSON with country boundaries
import countries from "./files/ne_110m_admin_0_countries.geojson";
import travelHistory from "./files/my-flights.json";
import airportHistory from "./files/my-airports.json";
import { LineSegments2 } from 'three/examples/jsm/lines/LineSegments2.js';
import { LineMaterial } from 'three/examples/jsm/lines/LineMaterial.js';
import { LineSegmentsGeometry } from 'three/examples/jsm/lines/LineSegmentsGeometry.js';

let renderer, camera, scene, controls, composer, bloomPass;
let Globe;
let raycaster, mouseCoords, selectedFeature = null, hoverFeature = null;
let globeMesh = null;

// 颜色过渡动画相关变量
let colorTransition = {
  isAnimating: false,
  startTime: 0,
  duration: 300, // 颜色过渡时间 300ms (Quick fade-in)
  fromColor: null,
  toColor: null,
  targetFeature: null
};

// 高度动画相关变量
let altitudeTransition = {
  isAnimating: false,
  startTime: 0,
  duration: 600, // 高度动画时间 600ms
  fromAltitude: 0.0,
  toAltitude: 0.06,
  targetFeature: null
};

// 存储已渲染的几何体引用
let polygonMeshes = new Map(); // feature -> mesh
let isDirectManipulation = false;

init();
initGlobe();
onWindowResize();
animate();

// SECTION Initializing core ThreeJS elements
function init() {
  // Initialize renderer
  renderer = new WebGLRenderer({ antialias: true });
  renderer.setPixelRatio(window.devicePixelRatio);
  renderer.setSize(window.innerWidth, window.innerHeight);
  document.body.appendChild(renderer.domElement);

  // Initialize scene, light
  scene = new Scene();
  // Ambient similar to `src/index.js` for consistent lighting — increase to soften shadows
  // Increased ambient light to reduce eye strain from high contrast
  scene.add(new AmbientLight(0xbbbbbb, 0.15));
  // Background matched to reference index
  scene.background = new Color(0x040d21);

  // Initialize camera, light (match index.js approach)
  camera = new PerspectiveCamera();
  camera.aspect = window.innerWidth / window.innerHeight;
  camera.updateProjectionMatrix();

  // Main directional light (softened)
  const dLight = new DirectionalLight(0xffffff, 0.2);
  dLight.position.set(-800, 2000, 400);
  camera.add(dLight);
  // Secondary directional light (reduced intensity)
  const dLight1 = new DirectionalLight(0x7982f6, 0.2);
  dLight1.position.set(-200, 500, 200);
  camera.add(dLight1);
  // Fill point light softened to reduce harsh specular spots
  const dLight2 = new PointLight(0x8566cc, 0.1);
  dLight2.position.set(-200, 500, 200);
  camera.add(dLight2);

  camera.position.z = 400;
  camera.position.x = 0;
  camera.position.y = 0;

  scene.add(camera);

  // Add starfield background
  createStarfield();

  // Additional effects
  // Use a less aggressive fog so the globe is not immediately obscured
  scene.fog = new Fog(0x535ef3, 400, 2000);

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

  // 取消极角限制，允许自由上下旋转
  controls.minPolarAngle = 0;
  controls.maxPolarAngle = Math.PI;

  // Postprocessing: composer + bloom
  composer = new EffectComposer(renderer);
  const renderPass = new RenderPass(scene, camera);
  renderPass.clear = true; // Explicitly ensure clearing to prevent trails/ghosting
  composer.addPass(renderPass);
  bloomPass = new UnrealBloomPass(new Vector3(window.innerWidth, window.innerHeight), 0.75, 0.45, 0.1);
  bloomPass.threshold = 0.25; // raise threshold to limit bloom to very bright areas only
  bloomPass.strength = 0.3; // reduced bloom intensity significantly to reduce glare
  bloomPass.radius = 0.5; // softer bloom spread
  composer.addPass(bloomPass);

  window.addEventListener("resize", onWindowResize, false);
}

// Ensure polygon materials do not write to depth buffer so transparent caps don't occlude lines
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
            if (c.__data && (c.__data.__selected || c.__data.__hover)) {
              m.depthWrite = false; // keep interactive polygons non-occluding for glow/hover
            } else {
              m.depthWrite = true; // allow non-interactive polygons to occlude back-face lines
            }
            m.depthTest = true;
            
            // 根据状态调整 polygonOffset，减少穿插与视觉漂浮
            m.polygonOffset = true;
            if (c.__data && c.__data.__selected) {
              m.polygonOffsetFactor = -5.0;
              m.polygonOffsetUnits = -8.0;
            } else if (c.__data && c.__data.__hover) {
              m.polygonOffsetFactor = -2.0; // 悬停时轻偏移 + 微高度，降低漂浮感
              m.polygonOffsetUnits = -3.0;
            } else {
              m.polygonOffsetFactor = -1.0; // 贴面最小偏移
              m.polygonOffsetUnits = -1.0;
            }

            // Apply fluorescent glow effect to selected country
            let targetIntensity = 0.0;
            if (c.__data && c.__data.__selected) targetIntensity = 0.8; // Reduced from 1.2 for comfort
            
            // If animating, interpolate emissive intensity to prevent flicker
            if (colorTransition.isAnimating && c.__data === colorTransition.targetFeature) {
               const elapsed = Date.now() - colorTransition.startTime;
               const progress = Math.min(elapsed / colorTransition.duration, 1);
               // Use same easing as color
               const eased = progress < 0.5 ? 4 * progress * progress * progress : 1 - Math.pow(-2 * progress + 2, 3) / 2;
               
               if (c.__data.__selected) {
                 // Fading IN: 0.0 -> 0.8
                 m.emissiveIntensity = 0.0 + (0.8 - 0.0) * eased;
               } else {
                 // Fading OUT: 0.8 -> 0.0
                 m.emissiveIntensity = 0.8 - (0.8 - 0.0) * eased;
               }
               
               // Ensure emissive color is set to match the fading color
               if (m.color) m.emissive.copy(m.color);
               // Ensure opacity matches the fade (though polygonCapColor handles this mostly)
               // m.opacity = ... (handled by color alpha)
               
            } else {
               // Static state
               m.emissiveIntensity = targetIntensity;
               if (targetIntensity > 0 && m.color) {
                 m.emissive.copy(m.color);
                 m.opacity = 0.4;
               } else {
                 m.emissive.setHex(0x000000);
               }
            }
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

// Reapply material settings repeatedly for a short duration to catch late-created meshes
function applyPolygonMaterialSettingsWithPolling(durationMs = 800) {
  applyPolygonMaterialSettings();
  const start = Date.now();
  const iv = setInterval(() => {
    applyPolygonMaterialSettings();
    if (Date.now() - start > durationMs) clearInterval(iv);
  }, 60);
}

// Create additive neon LineSegments for all country exterior rings
function buildNeonCountryOutlines({ attachToInternal = false } = {}) {
  if (!countries || !countries.features || !Globe) return;

  // Prefer the actual globe mesh radius if available
  let baseRadius = 100;
  if (globeMesh && globeMesh.geometry && globeMesh.geometry.boundingSphere) {
    baseRadius = globeMesh.geometry.boundingSphere.radius;
  }
  // Add a tiny micro-lift (0.01%) to prevent z-fighting artifacts without looking "floating"
  const radius = baseRadius * 1.0001; 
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

  function lonLatToVec(lon, lat) {
    const latRad = lat * Math.PI / 180;
    // Invert longitude to match three-globe coordinate system (based on raycaster logic)
    const lonRad = -lon * Math.PI / 180;
    const cosLat = Math.cos(latRad);
    return new Vector3(
      radius * cosLat * Math.cos(lonRad),
      radius * Math.sin(latRad),
      radius * cosLat * Math.sin(lonRad)
    );
  }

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
    color: 0x44aadd, // slightly softer blue
    linewidth: 2.5, // Physical width in pixels
    resolution: new Vector2(window.innerWidth, window.innerHeight), // Necessary for LineMaterial
    dashed: false,
    alphaToCoverage: false, // Disable to prevent artifacts (black lines) inside the fat lines
    worldUnits: false,
    transparent: true,
    opacity: 0.5, // reduced opacity to blend better
    blending: NormalBlending,
    depthTest: true,
    depthWrite: false,
    polygonOffset: true,
    polygonOffsetFactor: -2.0, // Reduced offset since we have micro-lift
    polygonOffsetUnits: -4.0
  });

  // Inject custom shader logic for edge fading (Fresnel effect)
  mat.onBeforeCompile = (shader) => {
    shader.vertexShader = `
      varying float vDot;
      ${shader.vertexShader}
    `.replace(
      '#include <fog_vertex>',
      `
      #include <fog_vertex>
      // Calculate view-dependent fade based on normal of the segment center
      vec3 centerPos = (instanceStart + instanceEnd) * 0.5;
      vec3 normal = normalize(centerPos);
      vec3 transformedNormal = normalize(normalMatrix * normal);
      vec4 mvPositionCenter = modelViewMatrix * vec4(centerPos, 1.0);
      vec3 viewDir = normalize(-mvPositionCenter.xyz);
      vDot = dot(transformedNormal, viewDir);
      `
    );
    shader.fragmentShader = `
      varying float vDot;
      ${shader.fragmentShader}
    `.replace(
      '#include <fog_fragment>',
      `
      #include <fog_fragment>
      float front = smoothstep(0.05, 0.55, vDot);
      float fade;
      if (vDot >= 0.0) {
        fade = front;
      } else {
        float backSuppression = smoothstep(-0.2, 0.0, vDot);
        fade = backSuppression * 0.15; // retain minimal horizon hint
      }
      gl_FragColor.a *= fade;
      `
    );
  };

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

// Create a starfield background
function createStarfield() {
  const vertices = [];
  const count = 3000;
  for (let i = 0; i < count; i++) {
    // Random positions in a large cube
    const x = (Math.random() - 0.5) * 4000;
    const y = (Math.random() - 0.5) * 4000;
    const z = (Math.random() - 0.5) * 4000;
    // Avoid placing stars too close to the center (globe)
    if (Math.abs(x) < 500 && Math.abs(y) < 500 && Math.abs(z) < 500) {
      i--;
      continue;
    }
    vertices.push(x, y, z);
  }
  
  const geometry = new BufferGeometry();
  geometry.setAttribute('position', new Float32BufferAttribute(vertices, 3));
  
  // Simple white points
  const material = new PointsMaterial({ 
    color: 0x88ccff, // slight blue tint
    size: 1.5, // smaller stars
    sizeAttenuation: true,
    transparent: true, 
    opacity: 0.3, // reduced opacity for less visual noise
    blending: AdditiveBlending
  });
  
  const stars = new Points(geometry, material);
  stars.name = 'starfield';
  scene.add(stars);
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
      // 如果正在进行高度动画，且当前特征是目标特征
      if (altitudeTransition.isAnimating && feat === altitudeTransition.targetFeature) {
        const now = Date.now();
        const elapsed = now - altitudeTransition.startTime;
        const progress = Math.min(elapsed / altitudeTransition.duration, 1);
        
        // 调试时间计算
        if (elapsed < 100) {
          console.log(`Time debug: now=${now}, startTime=${altitudeTransition.startTime}, elapsed=${elapsed}ms, progress=${progress.toFixed(3)}`);
        }
        
        // 使用缓动函数使过渡更平滑
        const easedProgress = 1 - Math.pow(1 - progress, 3); // easeOutCubic
        
        // 插值高度
        const interpolatedAltitude = altitudeTransition.fromAltitude + 
          (altitudeTransition.toAltitude - altitudeTransition.fromAltitude) * easedProgress;
        
        // 调试信息 - 只在开始几帧打印
        if (elapsed < 100) {
          console.log(`Altitude interpolation: elapsed=${elapsed}ms, progress=${progress.toFixed(3)}, altitude=${interpolatedAltitude.toFixed(4)} at:`, now);
        }
        
        // 动画结束时清除动画状态
        if (progress >= 1) {
          altitudeTransition.isAnimating = false;
          console.log("Altitude animation completed at:", now);
          // Fall through to static logic to ensure correct final state (e.g. hover altitude)
        } else {
          return interpolatedAltitude;
        }
      }
      
      // 默认高度计算：选中抬升；悬停给予极小抬升避免与球面穿插；其余贴面
      if (feat && feat.__selected) return 0.06;
      if (feat && feat.__hover) return 0.003; // 微抬升防止 hover 填充与球面 z-fighting
      const altitude = 0.0;
      return altitude;
    })
    // 不渲染填充与侧面，仅渲染边线（stroke）
    .polygonCapColor((feat) => {
      // Handle color transition animation
      if (colorTransition.isAnimating && feat === colorTransition.targetFeature) {
        const now = Date.now();
        const elapsed = now - colorTransition.startTime;
        const progress = Math.min(elapsed / colorTransition.duration, 1);
        
        if (progress >= 1) {
          colorTransition.isAnimating = false; // Mark as finished
          // Fall through to static logic
        } else {
          return interpolateColor(colorTransition.fromColor, colorTransition.toColor, progress);
        }
      }
      // Static state
      if (feat.__selected) return "rgba(50, 220, 255, 0.4)";
      if (feat.__hover) return "rgba(50, 220, 255, 0.15)"; // faint hover fill
      return "rgba(0,0,0,0)";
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
    console.log("CLICK DETECTED IMMEDIATELY at:", Date.now());
    
    if (!globeMesh) {
      // eslint-disable-next-line no-console
      console.warn("Globe mesh not found yet; click ignored.");
      return;
    }

    // Raycast against the globe mesh to get the intersection point on the sphere
    const rect = renderer.domElement.getBoundingClientRect();
    mouseCoords.x = ((evt.clientX - rect.left) / rect.width) * 2 - 1;
    mouseCoords.y = -((evt.clientY - rect.top) / rect.height) * 2 + 1;
    raycaster.setFromCamera(mouseCoords, camera);
    const intersects = raycaster.intersectObject(globeMesh, true);
    // eslint-disable-next-line no-console
    console.log("pointerdown (globe): intersects", intersects.length);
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
    console.log(`click lat/lon: ${lat.toFixed(4)}, ${lon.toFixed(4)}`);

    // Find the feature that contains this lon/lat
    const foundFeat = findFeatureAt(lon, lat);
    if (foundFeat) {
      // eslint-disable-next-line no-console
      console.log("found feature:", foundFeat.properties && (foundFeat.properties.ADMIN || foundFeat.properties.name));
      
      // 清除之前选中的国家
      if (selectedFeature && selectedFeature !== foundFeat) {
        selectedFeature.__selected = false;
        selectedFeature.__hover = false; // Ensure old selection is not hovered
        
        // Old selection deselects -> goes to 0.0 (not hovered)
        startAltitudeTransition(selectedFeature, false); 
        startColorTransition(selectedFeature, false);
      }
      
      // 更新选中状态
      const willBeSelected = !foundFeat.__selected;
      foundFeat.__selected = willBeSelected;
      selectedFeature = willBeSelected ? foundFeat : null;
      
      // Update hover state based on selection
      if (willBeSelected) {
        // Selected: treat as not hovered for styling (glow handles it)
        // But we know we came from hover, so animations will handle the transition from hover state
        foundFeat.__hover = false;
        if (hoverFeature === foundFeat) hoverFeature = null;
      } else {
        // Deselected: we are still over it, so it is hovered
        foundFeat.__hover = true;
        hoverFeature = foundFeat;
      }
      
      console.log("Clicked feature, starting animations immediately:", 
        foundFeat.properties?.ADMIN || foundFeat.properties?.name);
      
      if (tryDirectManipulation(foundFeat, willBeSelected)) {
        console.log("Using direct geometry manipulation");
        isDirectManipulation = true;
      } else {
        console.log("Falling back to polygonsData method");
        isDirectManipulation = false;
        
        // 同时启动高度和颜色动画
        startAltitudeTransition(foundFeat, willBeSelected);
        startColorTransition(foundFeat, willBeSelected);
        
        // 立即触发一次更新
        console.log("Triggering immediate update at:", Date.now());
        Globe.polygonsData(countries.features);
        applyPolygonMaterialSettingsWithPolling();
      }
    } else {
      // eslint-disable-next-line no-console
      console.log("no feature found at click - clicked on ocean");
      // 点击海洋时，清除所有选中的国家
      if (selectedFeature) {
        const prevSelected = selectedFeature;
        
        console.log("Clicked ocean, clearing selection immediately");
        
        // 更新状态
        selectedFeature.__selected = false;
        selectedFeature.__hover = false; // Ensure hover is false
        selectedFeature = null;
        if (hoverFeature === prevSelected) hoverFeature = null;
        
        // 同时启动高度和颜色动画
        startAltitudeTransition(prevSelected, false);
        startColorTransition(prevSelected, false);
        
        // 立即触发一次更新
        console.log("Triggering immediate update for ocean click at:", Date.now());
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
  // Helper to compute simple centroid of feature
  function centroidOfFeature(f) {
    try {
      const geom = f.geometry;
      if (!geom) return [0, 0];
      let coords = null;
      if (geom.type === "Polygon") coords = geom.coordinates[0];
      else if (geom.type === "MultiPolygon") coords = geom.coordinates[0] && geom.coordinates[0][0];
      if (!coords || !coords.length) return [0, 0];
      let sx = 0, sy = 0, n = 0;
      for (let i = 0; i < coords.length; i++) {
        const c = coords[i];
        sx += c[0];
        sy += c[1];
        n++;
      }
      return [sx / n, sy / n];
    } catch (e) {
      return [0, 0];
    }
  }

  // Apply calm scheme statically (dropdown removed)
  const s = {
    ocean: 0x9be0f8,
    oceanEmissive: 0xbeeef6,
    atmosphereColor: "#d7f4ff",
    atmosphereAltitude: 0.06,
    // Land: use a lighter variant of the ocean color (less saturated, lighter)
    land: "rgba(117,100,173,1)",
    raised: "rgba(245,240,230,0.995)",
    side: "rgba(30,50,80,0.88)",
    stroke: "rgba(34,48,72,0.92)",
    altitude: { normal: 0.0, raised: 0.06 }
  };

  // Apply static polygon settings (side and stroke colors only, other settings are configured earlier)
  // Globe.polygonAltitude((feat) => (feat && feat.__selected ? s.altitude.raised : s.altitude.normal)); // 移除重复设置
  // Globe.polygonCapColor((feat) => (feat && feat.__selected ? s.raised : s.land)); // 移除重复设置，使用前面的颜色过渡逻辑
  Globe.polygonSideColor(() => s.side);
  Globe.polygonStrokeColor(() => s.stroke);

  // --- 科技蓝发光风格材质 ---
  try {
    const globeMaterialOverride = Globe.globeMaterial();
    // 深色内核 + 更强发光
    globeMaterialOverride.color = new Color(0x0b1224);
    globeMaterialOverride.emissive = new Color(0x0d4bff);
    globeMaterialOverride.emissiveIntensity = 0.1; // reduce core emissive brightness further
    globeMaterialOverride.metalness = 0.6;
    globeMaterialOverride.roughness = 0.12;
    globeMaterialOverride.clearcoat = 0.8;
    globeMaterialOverride.clearcoatRoughness = 0.08;
    globeMaterialOverride.transparent = true;
    globeMaterialOverride.opacity = 0.85;
    // Atmosphere tuned for bloom
    Globe.showAtmosphere(true);
    Globe.atmosphereColor("#0d4bff"); // darker atmosphere color
    Globe.atmosphereAltitude(0.15); // slightly reduced altitude
  } catch (e) {}

  scene.add(Globe);

  // Outer glow shell slightly larger sphere
  if (!globeMesh) {
    // Attempt to locate after initial add
    scene.traverse((obj) => { if (obj && obj.__globeObjType === 'globe') globeMesh = obj; });
  }
  const baseRadius = 100; // three-globe default radius assumption
  const glowGeo = new SphereGeometry(baseRadius * 1.025, 64, 64);
  const glowMat = new MeshBasicMaterial({
    color: 0x1c6fd6, // deeper blue
    transparent: true,
    opacity: 0.05, // reduced glow shell opacity
    blending: AdditiveBlending,
    depthWrite: false
  });
  const glowShell = new Mesh(glowGeo, glowMat);
  glowShell.name = 'glowShell';
  glowShell.renderOrder = 15;
  scene.add(glowShell);

  // Removed early build; will build after globe ready to follow initial animation
  // Debug log to confirm globe was added
  // eslint-disable-next-line no-console
  console.log("Globe added to scene:", Globe);

  // After globe internal meshes are ready, aggressively reapply material settings
  if (typeof Globe.onGlobeReady === 'function') {
    Globe.onGlobeReady(() => {
      console.log('Globe ready callback - applying polygon material settings with polling');
      applyPolygonMaterialSettingsWithPolling(1000);
      // Ensure any stale outlines are removed before rebuilding
      const existing = Globe.getObjectByName('neonCountryOutlines');
      if (existing) existing.parent.remove(existing);
      // Rebuild outlines attached to Globe
      buildNeonCountryOutlines();
    });
  } else {
    // Fallback: schedule polling & delayed outline build
    setTimeout(() => {
      applyPolygonMaterialSettingsWithPolling(800);
      const existing = Globe.getObjectByName('neonCountryOutlines');
      if (existing) existing.parent.remove(existing);
      buildNeonCountryOutlines();
    }, 300);
  }

  // Find the actual globe mesh object in the scene (three-globe sets __globeObjType = 'globe')
  scene.traverse((obj) => {
    if (obj && obj.__globeObjType === "globe") {
      globeMesh = obj;
      // eslint-disable-next-line no-console
      console.log("Found globe mesh:", globeMesh);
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
            m.polygonOffsetFactor = 1.0;
            m.polygonOffsetUnits = 1.0;
            // Ensure depthTest remains enabled but bias prevents z-fighting
            m.depthTest = true;
            // If this mesh is a polygon cap/side, make transparent and avoid writing depth so back lines remain visible
            try {
                if ((m.userData && m.userData.__globeObjType === 'polygon') || c.__globeObjType === 'polygon') {
                  m.transparent = true;
                  if (c.__data && (c.__data.__selected || c.__data.__hover)) {
                    m.depthWrite = false;
                  } else {
                    m.depthWrite = true;
                  }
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
  if (composer) composer.setSize(window.innerWidth, window.innerHeight);
  if (bloomPass) bloomPass.setSize(window.innerWidth, window.innerHeight);
  
  // Update resolution for Fat Lines
  const lines = scene.getObjectByName('neonCountryOutlines');
  if (lines && lines.material && lines.material.resolution) {
    lines.material.resolution.set(window.innerWidth, window.innerHeight);
  }
}

// 尝试直接操作几何体实现立即响应
function tryDirectManipulation(feature, toSelected) {
  try {
    // 遍历Globe中的所有子对象，寻找对应的多边形网格
    let foundMesh = null;
    
    Globe.traverse((child) => {
      if (child.isMesh && child.__globeObjType === 'polygon') {
        // 检查这个mesh是否对应我们要操作的feature
        if (child.__data === feature) {
          foundMesh = child;
        }
      }
    });
    
    if (foundMesh) {
      console.log("Found mesh for direct manipulation at:", Date.now());
      
      // 直接修改mesh的位置/缩放来实现隆起效果
      const targetScale = toSelected ? 1.2 : 1.0;  // 再次降低缩放倍数
      const startScale = foundMesh.scale.y;
      
      // 使用简单的补间动画
      const animateScale = () => {
        const progress = Math.min((Date.now() - altitudeTransition.startTime) / altitudeTransition.duration, 1);
        const currentScale = startScale + (targetScale - startScale) * progress;
        
        foundMesh.scale.setY(currentScale);
        
        if (progress < 1) {
          requestAnimationFrame(animateScale);
        } else {
          console.log("Direct animation completed");
        }
      };
      
      altitudeTransition.startTime = Date.now();
      requestAnimationFrame(animateScale);
      
      return true; // 成功使用直接操作
    }
    
    return false; // 没找到对应的mesh
    
  } catch (error) {
    console.error("Direct manipulation failed:", error);
    return false;
  }
}

// 颜色过渡辅助函数
function startColorTransition(feature, toSelected) {
  // Use a bright Cyber Blue/Cyan for selected state
  const baseColor = "50, 220, 255";
  const selectedColor = `rgba(${baseColor}, 0.4)`;
  const hoverColor = `rgba(${baseColor}, 0.15)`;
  const transparentColor = `rgba(${baseColor}, 0.0)`;
  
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

// 高度过渡辅助函数
function startAltitudeTransition(feature, toSelected) {
  let fromAltitude, toAltitude;
  
  if (toSelected) {
    // Selecting: Start from hover height (0.003) if we clicked it, go to selected height (0.06)
    fromAltitude = 0.003; 
    toAltitude = 0.06;
  } else {
    // Deselecting: Start from selected height (0.06)
    fromAltitude = 0.06;
    // If we are still hovering over it (e.g. clicked to deselect), go to hover height (0.003)
    // Otherwise (e.g. clicked ocean), go to ground (0.0)
    toAltitude = feature.__hover ? 0.003 : 0.0;
  }
  
  console.log(`STARTING altitude animation NOW: ${fromAltitude} -> ${toAltitude} at:`, Date.now());
  
  altitudeTransition.isAnimating = true;
  altitudeTransition.startTime = Date.now();
  altitudeTransition.fromAltitude = fromAltitude;
  altitudeTransition.toAltitude = toAltitude;
  altitudeTransition.targetFeature = feature;
  
  console.log(`Altitude transition started for:`, 
    feature.properties?.ADMIN || feature.properties?.name);
}

function getUnselectedColor(feat) {
  // 复制原来的颜色计算逻辑
  function centroidOfFeature(f) {
    try {
      const geom = f.geometry;
      if (!geom) return [0, 0];
      let coords = null;
      if (geom.type === "Polygon") coords = geom.coordinates[0];
      else if (geom.type === "MultiPolygon") coords = geom.coordinates[0] && geom.coordinates[0][0];
      if (!coords || !coords.length) return [0, 0];
      let sx = 0, sy = 0, n = 0;
      for (let i = 0; i < coords.length; i++) {
        const c = coords[i];
        sx += c[0];
        sy += c[1];
        n++;
      }
      return [sx / n, sy / n];
    } catch (e) {
      return [0, 0];
    }
  }

  const [lon, lat] = centroidOfFeature(feat || { geometry: null });
  const lonNorm = (lon + 180) / 360;
  const latNorm = (lat + 90) / 180;

  const hue = 200 + (lonNorm - 0.5) * 6 + (latNorm - 0.5) * 3;
  const saturation = 50 + (lonNorm - 0.5) * 6;
  const lightness = 78 + (1 - Math.abs(latNorm - 0.5)) * 4;

  return `hsl(${Math.round(hue)}, ${Math.round(saturation)}%, ${Math.round(lightness)}%)`;
}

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

function animate() {
  // No automatic camera movement/zoom — rely on OrbitControls for manual interaction
  controls.update();
  
  // 优化：减少不必要的polygonsData调用来减少闪烁
  let needsUpdate = false;
  
  if (altitudeTransition.isAnimating) {
    needsUpdate = true;
  }
  
  if (colorTransition.isAnimating) {
    // Update every frame for smooth fast transition (300ms)
    needsUpdate = true;
  }
  
  if (needsUpdate) {
    Globe.polygonsData(countries.features);
    // polygonsData may recreate meshes/materials asynchronously — reapply settings several times shortly after
    applyPolygonMaterialSettings();
    setTimeout(applyPolygonMaterialSettings, 50);
    setTimeout(applyPolygonMaterialSettings, 150);
    setTimeout(applyPolygonMaterialSettings, 350);
  }
  
  if (composer) {
    composer.render();
  } else {
    renderer.render(scene, camera);
  }
  requestAnimationFrame(animate);
}

