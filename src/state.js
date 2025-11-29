const appState = {
  renderer: null,
  camera: null,
  scene: null,
  controls: null,
  globe: null,
  raycaster: null,
  mouseCoords: null,
  selectedFeature: null,
  hoverFeature: null,
  globeMesh: null,
  selectedOutlineMesh: null,
  colorTransition: {
    isAnimating: false,
    startTime: 0,
    duration: 300,
    fromColor: null,
    toColor: null,
    targetFeature: null
  },
  currentMetric: null,
  metricMaxValue: 0,
  metricLoaded: false,
  metricMeta: null,
  metricNormalizationMode: "linear",
  metricsIndex: null,
  countryNamesZh: null,
  warehouseCSV: null,
  warehouseCSVLoadedAt: null,
  warehouseCSVError: null
};

export default appState;
