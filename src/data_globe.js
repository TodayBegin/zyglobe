import ThreeGlobe from "three-globe";
import { WebGLRenderer, Scene } from "three";
import {
  PerspectiveCamera,
  AmbientLight,
  DirectionalLight,
  Color,
  Fog,
  PointLight,
} from "three";
import { Raycaster, Vector2 } from "three";
import { OrbitControls } from "three/examples/jsm/controls/OrbitControls.js";
import { createGlowMesh } from "three-glow-mesh";
// Use Natural Earth GeoJSON with country boundaries
import countries from "./files/ne_110m_admin_0_countries.geojson";
import travelHistory from "./files/my-flights.json";
import airportHistory from "./files/my-airports.json";

let renderer, camera, scene, controls;
let Globe;
let raycaster, mouseCoords, selectedFeature = null;
let globeMesh = null;

// 颜色过渡动画相关变量
let colorTransition = {
  isAnimating: false,
  startTime: 0,
  duration: 1800, // 颜色过渡时间 1800ms
  fromColor: null,
  toColor: null,
  targetFeature: null
};

// 高度动画相关变量
let altitudeTransition = {
  isAnimating: false,
  startTime: 0,
  duration: 600, // 高度动画时间 600ms
  fromAltitude: 0.02,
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
  scene.add(new AmbientLight(0xbbbbbb, 0.45));
  // Background matched to reference index
  scene.background = new Color(0x040d21);

  // Initialize camera, light (match index.js approach)
  camera = new PerspectiveCamera();
  camera.aspect = window.innerWidth / window.innerHeight;
  camera.updateProjectionMatrix();

  // Main directional light (softened)
  const dLight = new DirectionalLight(0xffffff, 0.5);
  dLight.position.set(-800, 2000, 400);
  camera.add(dLight);
  // Secondary directional light (reduced intensity)
  const dLight1 = new DirectionalLight(0x7982f6, 0.6);
  dLight1.position.set(-200, 500, 200);
  camera.add(dLight1);
  // Fill point light softened to reduce harsh specular spots
  const dLight2 = new PointLight(0x8566cc, 0.25);
  dLight2.position.set(-200, 500, 200);
  camera.add(dLight2);

  camera.position.z = 400;
  camera.position.x = 0;
  camera.position.y = 0;

  scene.add(camera);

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

  controls.minPolarAngle = Math.PI / 3.5;
  controls.maxPolarAngle = Math.PI - Math.PI / 3;

  window.addEventListener("resize", onWindowResize, false);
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
        }
        
        return interpolatedAltitude;
      }
      
      // 默认高度计算 - 再次降低高度差值
      const altitude = feat && feat.__selected ? 0.06 : 0.02;
      return altitude;
    })
    .polygonCapColor((feat) => {
      // 如果正在进行颜色过渡动画，且当前特征是目标特征
      if (colorTransition.isAnimating && feat === colorTransition.targetFeature) {
        const now = Date.now();
        const elapsed = now - colorTransition.startTime;
        const progress = Math.min(elapsed / colorTransition.duration, 1);
        
        // 使用缓动函数使过渡更平滑
        const easedProgress = 1 - Math.pow(1 - progress, 3); // easeOutCubic
        
        // 插值颜色
        const interpolatedColor = interpolateColor(colorTransition.fromColor, colorTransition.toColor, easedProgress);
        
        // 动画结束时清除动画状态
        if (progress >= 1) {
          colorTransition.isAnimating = false;
        }
        
        return interpolatedColor;
      }
      
      // Selected country: warm off-white (米白)
      if (feat && feat.__selected) return "rgba(245,240,230,0.995)";

      // Unselected: light cyan/blue base with tiny variation by centroid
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

      // Light blue/cyan: hue ~195..205, saturation moderate, lightness high
      const hue = 200 + (lonNorm - 0.5) * 6 + (latNorm - 0.5) * 3;
      const saturation = 50 + (lonNorm - 0.5) * 6;
      const lightness = 78 + (1 - Math.abs(latNorm - 0.5)) * 4;

      return `hsl(${Math.round(hue)}, ${Math.round(saturation)}%, ${Math.round(lightness)}%)`;
    })
    // side color: softer shadow to reduce harsh contrast but keep reasonably opaque
    .polygonSideColor(() => "rgba(30,50,80,0.88)")
    // stronger stroke so country boundaries are clear against ocean and neighbors (more opaque to avoid flicker)
    .polygonStrokeColor(() => "rgba(34,48,72,0.92)")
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
      }
      
      // 更新选中状态
      const willBeSelected = !foundFeat.__selected;
      foundFeat.__selected = willBeSelected;
      selectedFeature = willBeSelected ? foundFeat : null;
      
      console.log("Clicked feature, starting animations immediately:", 
        foundFeat.properties?.ADMIN || foundFeat.properties?.name);
      
      // 尝试直接操作几何体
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
        selectedFeature = null;
        
        // 同时启动高度和颜色动画
        startAltitudeTransition(prevSelected, false);
        startColorTransition(prevSelected, false);
        
        // 立即触发一次更新
        console.log("Triggering immediate update for ocean click at:", Date.now());
        Globe.polygonsData(countries.features);
      }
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
    altitude: { normal: 0.02, raised: 0.06 }
  };

  // Apply static polygon settings (side and stroke colors only, other settings are configured earlier)
  // Globe.polygonAltitude((feat) => (feat && feat.__selected ? s.altitude.raised : s.altitude.normal)); // 移除重复设置
  // Globe.polygonCapColor((feat) => (feat && feat.__selected ? s.raised : s.land)); // 移除重复设置，使用前面的颜色过渡逻辑
  Globe.polygonSideColor(() => s.side);
  Globe.polygonStrokeColor(() => s.stroke);

  // --- 科技蓝发光风格材质 ---
  try {
    const globeMaterialOverride = Globe.globeMaterial();
    // 使用MeshPhysicalMaterial参数增强科技感
    globeMaterialOverride.color = new Color(0x142a5c); // 深蓝主色
    globeMaterialOverride.emissive = new Color(0x1e90ff); // 强蓝色发光
    globeMaterialOverride.emissiveIntensity = 0.55; // 发光强度提升
    globeMaterialOverride.metalness = 0.85; // 高金属度
    globeMaterialOverride.roughness = 0.18; // 低粗糙度
    globeMaterialOverride.clearcoat = 0.7; // 增加清漆层
    globeMaterialOverride.clearcoatRoughness = 0.12;
    globeMaterialOverride.transparent = true;
    globeMaterialOverride.opacity = 0.75; // 半透明效果
    // shininess/specular参数仅在MeshPhongMaterial有效，MeshPhysicalMaterial不需要

    // 大气层参数：亮蓝色光晕，增强科技感
    Globe.showAtmosphere(true);
    Globe.atmosphereColor("#4fc3f7"); // 亮蓝色
    Globe.atmosphereAltitude(0.38); // 光晕更大
  } catch (e) {
    // ignore if globe material not accessible yet
  }

  scene.add(Globe);
  // Debug log to confirm globe was added
  // eslint-disable-next-line no-console
  console.log("Globe added to scene:", Globe);

  // Find the actual globe mesh object in the scene (three-globe sets __globeObjType = 'globe')
  scene.traverse((obj) => {
    if (obj && obj.__globeObjType === "globe") {
      globeMesh = obj;
      // eslint-disable-next-line no-console
      console.log("Found globe mesh:", globeMesh);
    }
  });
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
  // 获取实际的起始和目标颜色
  const actualFromColor = toSelected ? getUnselectedColor(feature) : "rgba(245,240,230,0.995)";
  const actualToColor = toSelected ? "rgba(245,240,230,0.995)" : getUnselectedColor(feature);
  
  // 立即启动颜色动画，不再延迟
  colorTransition.isAnimating = true;
  colorTransition.startTime = Date.now();
  colorTransition.fromColor = actualFromColor;
  colorTransition.toColor = actualToColor;
  colorTransition.targetFeature = feature;
}

// 高度过渡辅助函数
function startAltitudeTransition(feature, toSelected) {
  const fromAltitude = toSelected ? 0.02 : 0.06;  // 起始高度（再次降低）
  const toAltitude = toSelected ? 0.06 : 0.02;    // 目标高度（再次降低）
  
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
      const values = colorStr.match(/\d+/g);
      return [parseInt(values[0]), parseInt(values[1]), parseInt(values[2])];
    } else if (colorStr.startsWith('hsl(')) {
      // 简化处理，返回默认的蓝色基础色
      return [117, 100, 173];
    }
    // 默认返回蓝色
    return [117, 100, 173];
  }
  
  // RGB转换到感知线性空间
  function srgbToLinear(c) {
    c = c / 255;
    return c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4);
  }
  
  // 从感知线性空间转换回RGB
  function linearToSrgb(c) {
    c = c <= 0.0031308 ? 12.92 * c : 1.055 * Math.pow(c, 1 / 2.4) - 0.055;
    return Math.round(Math.max(0, Math.min(1, c)) * 255);
  }
  
  const [r1, g1, b1] = parseColor(fromColor);
  const [r2, g2, b2] = parseColor(toColor);
  
  // 转换到线性空间进行插值
  const lr1 = srgbToLinear(r1);
  const lg1 = srgbToLinear(g1);
  const lb1 = srgbToLinear(b1);
  
  const lr2 = srgbToLinear(r2);
  const lg2 = srgbToLinear(g2);
  const lb2 = srgbToLinear(b2);
  
  // 使用更平滑的缓动函数
  const easedProgress = progress < 0.5 
    ? 4 * progress * progress * progress 
    : 1 - Math.pow(-2 * progress + 2, 3) / 2; // easeInOutCubic
  
  // 在线性空间中插值
  const lr = lr1 + (lr2 - lr1) * easedProgress;
  const lg = lg1 + (lg2 - lg1) * easedProgress;
  const lb = lb1 + (lb2 - lb1) * easedProgress;
  
  // 转换回sRGB空间
  const r = linearToSrgb(lr);
  const g = linearToSrgb(lg);
  const b = linearToSrgb(lb);
  
  return `rgba(${r},${g},${b},0.995)`;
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
    // 颜色动画的更新频率可以低一些
    const elapsed = Date.now() - colorTransition.startTime;
    if (elapsed % 33 < 16) { // 约本30fps而不是60fps
      needsUpdate = true;
    }
  }
  
  if (needsUpdate) {
    Globe.polygonsData(countries.features);
  }
  
  renderer.render(scene, camera);
  requestAnimationFrame(animate);
}

