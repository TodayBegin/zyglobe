const fs = require("fs");
const path = require("path");

const csvPath = path.join(__dirname, "../src/files/各国数据2024年.csv");
const text = fs.readFileSync(csvPath, "utf8");
const firstLine = text.split(/\r?\n/)[0];

const headers = [];
let current = "";
let inside = false;
for (let i = 0; i < firstLine.length; i += 1) {
  const ch = firstLine[i];
  if (inside) {
    if (ch === '"') {
      if (firstLine[i + 1] === '"') {
        current += '"';
        i += 1;
      } else {
        inside = false;
      }
    } else {
      current += ch;
    }
  } else if (ch === ',') {
    headers.push(current);
    current = "";
  } else if (ch === '"') {
    inside = true;
  } else {
    current += ch;
  }
}
headers.push(current);

const matches = headers
  .map((header, index) => ({ index, header }))
  .filter(({ header }) => header.includes("森林"));

console.log("森林相关指标数量:", matches.length);
matches.forEach(({ index, header }) => {
  console.log(index, header);
});
