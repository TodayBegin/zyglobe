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
  // Softer ambient for daylight-ish look with cool fill
  scene.add(new AmbientLight(0xbfdff3, 0.35));
  // Subtle deep-teal background to complement ocean tones
  scene.background = new Color(0x071726);

  // Initialize camera, light
  camera = new PerspectiveCamera(45, window.innerWidth / window.innerHeight, 1, 5000);
  camera.updateProjectionMatrix();

  const dLight = new DirectionalLight(0xffffff, 0.8);
  dLight.position.set(-800, 2000, 400);
  camera.add(dLight);

  const dLight1 = new DirectionalLight(0x7982f6, 1);
  dLight1.position.set(-200, 500, 200);
  camera.add(dLight1);

  const dLight2 = new PointLight(0x8566cc, 0.5);
  dLight2.position.set(-200, 500, 200);
  camera.add(dLight2);

  camera.position.z = 400;
  camera.position.x = 0;
  camera.position.y = 0;

  scene.add(camera);

  // Additional effects
  // Use a less aggressive fog so the globe is not immediately obscured
  scene.fog = new Fog(0x535ef3, 800, 2000);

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
    // small altitude so polygons appear as plates
    .polygonAltitude((feat) => (feat && feat.__selected ? 0.03 : 0.005))
    // top color (cap) — derive a gentle light-blue hue from the country's centroid
    // so neighboring countries have similar but distinct shades in a light-blue palette.
    .polygonCapColor((feat) => {
      // If selected, use a stronger accent
      if (feat && feat.__selected) return "rgba(255,200,0,0.98)";

      // Helper: compute a simple centroid (lon, lat) for the feature
      function centroidOfFeature(f) {
        try {
          const geom = f.geometry;
          if (!geom) return [0, 0];
          // Support Polygon and MultiPolygon; use first polygon's first ring
          let coords = null;
          if (geom.type === "Polygon") coords = geom.coordinates[0];
          else if (geom.type === "MultiPolygon") coords = geom.coordinates[0] && geom.coordinates[0][0];
          if (!coords || !coords.length) return [0, 0];
          let sx = 0, sy = 0, n = 0;
          for (let i = 0; i < coords.length; i++) {
            const c = coords[i];
            sx += c[0]; // lon
            sy += c[1]; // lat
            n++;
          }
          return [sx / n, sy / n];
        } catch (e) {
          return [0, 0];
        }
      }

      // Convert centroid lon/lat to an HSL color near a base purple
      const [lon, lat] = centroidOfFeature(feat || { geometry: null });
      // Normalize lon/lat
      const lonNorm = (lon + 180) / 360; // 0..1
      const latNorm = (lat + 90) / 180; // 0..1

        // Switch to land-tone palette: sandy / beige base with small variation
        const baseHue = 38; // warm sandy hue
        const hue = (baseHue + (lonNorm - 0.5) * 8 + (latNorm - 0.5) * 4 + 360) % 360;
        const saturation = 18 + (lonNorm - 0.5) * 6; // low saturation for natural look
        const lightness = 82 + (latNorm - 0.5) * 4; // bright/light sandy tones
        const alpha = 1.0;

        return `hsla(${Math.round(hue)}, ${Math.round(saturation)}%, ${Math.round(lightness)}%, ${alpha})`;
    })
    // side color gives a subtle depth cue (darker blue, slightly transparent)
    // side color gives a natural shadow (soft brown/grey)
    .polygonSideColor(() => "rgba(45,38,30,0.45)")
    // stroke color used for country boundaries (subtle dark edge)
    .polygonStrokeColor(() => "rgba(30,30,30,0.18)")
    .polygonsTransitionDuration(600)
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
      if (selectedFeature && selectedFeature !== foundFeat) selectedFeature.__selected = false;
      foundFeat.__selected = !foundFeat.__selected;
      selectedFeature = foundFeat.__selected ? foundFeat : null;
      Globe.polygonsData(countries.features);
    } else {
      // eslint-disable-next-line no-console
      console.log("no feature found at click");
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
  const globeMaterial = Globe.globeMaterial();
  // Oceanic base: soft sea-blue material to represent water; keep low emissive for depth
  globeMaterial.color = new Color(0x7fcfe6);
  globeMaterial.emissive = new Color(0x1a7fa8);
  globeMaterial.emissiveIntensity = 0.06;
  globeMaterial.shininess = 10;

  // Slight rim glow removed for a more natural, non-neon aesthetic.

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
}



function onWindowResize() {
  camera.aspect = window.innerWidth / window.innerHeight;
  camera.updateProjectionMatrix();
  renderer.setSize(window.innerWidth, window.innerHeight);
}

function animate() {
  // No automatic camera movement/zoom — rely on OrbitControls for manual interaction
  controls.update();
  renderer.render(scene, camera);
  requestAnimationFrame(animate);
}

