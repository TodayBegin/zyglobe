const fs = require('fs');
const path = require('path');

// Mock browser environment for data_layer logic
const state = {
  countryNamesZh: null,
  warehouseCSV: null
};

// Simplified logic from data_layer.js to test unit conversion
async function testUnitConversion() {
  const csvPath = path.join(__dirname, '../src/files/ADB各国進出口数据.csv');
  if (!fs.existsSync(csvPath)) {
    console.error("ADB CSV not found");
    return;
  }

  const text = fs.readFileSync(csvPath, 'utf8');
  const lines = text.split(/\r?\n/).filter(l => l.trim().length > 0);
  const headerLine = lines[0];
  
  // Parse header
  const header = parseCSVLine(headerLine);
  
  // Identify metric columns and apply conversion logic
  const metricCols = [];
  for (let i = 4; i < header.length; i++) {
    const name = header[i].trim();
    let unit = null;
    const match = name.match(/[（(]([^（）()]{1,40})[）)]/);
    if (match) {
      unit = match[1].trim();
    }
    
    let scaleFactor = 1;
    let originalUnit = unit;
    
    // The logic we added to data_layer.js
    if (unit === "百万美元") {
      unit = "亿美元";
      scaleFactor = 0.01;
    }
    
    metricCols.push({ index: i, name, unit, originalUnit, scaleFactor });
  }

  console.log(`Found ${metricCols.length} metrics.`);
  
  // Check a few specific metrics
  const sampleMetrics = metricCols.slice(0, 5);
  sampleMetrics.forEach(m => {
    console.log(`Metric: ${m.name}`);
    console.log(`  Original Unit: ${m.originalUnit}`);
    console.log(`  New Unit:      ${m.unit}`);
    console.log(`  Scale Factor:  ${m.scaleFactor}`);
  });

  // Test value conversion on first data row
  const firstRow = parseCSVLine(lines[1]);
  console.log("\nValue Conversion Test (First Row):");
  sampleMetrics.forEach(m => {
    const rawValue = parseFloat(firstRow[m.index].replace(/,/g, ''));
    const newValue = rawValue * m.scaleFactor;
    console.log(`  ${m.name}: ${rawValue} -> ${newValue.toFixed(4)} ${m.unit}`);
  });
}

function parseCSVLine(line) {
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

testUnitConversion();
