const fs = require('fs');
const path = require('path');
const { execSync } = require('child_process');

const distDir = path.join(__dirname, '../dist');
const rootDir = path.join(__dirname, '../');

// Ensure dist exists
if (!fs.existsSync(distDir)){
    fs.mkdirSync(distDir);
}

// Run webpack
console.log('Running Webpack...');
try {
    // Use npx to ensure we use the local webpack binary
    execSync('npx webpack --config webpack.prod.js', { stdio: 'inherit', cwd: rootDir });
} catch (e) {
    console.error('Webpack build failed');
    process.exit(1);
}

// Copy files
const filesToCopy = ['index.html', 'robots.txt'];

filesToCopy.forEach(file => {
    const src = path.join(rootDir, file);
    const dest = path.join(distDir, file);
    if (fs.existsSync(src)) {
        fs.copyFileSync(src, dest);
        console.log(`Copied ${file} to dist`);
    } else {
        console.warn(`Warning: ${file} not found`);
    }
});

console.log('Build complete. Output directory: dist');
