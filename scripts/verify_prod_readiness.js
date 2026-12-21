const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const ROOT = path.resolve(__dirname, '..');
const strictImages = process.argv.includes('--strict-images');

let errors = 0;
let warnings = 0;

function pass(msg) {
  console.log(`[PASS] ${msg}`);
}

function warn(msg) {
  warnings += 1;
  console.warn(`[WARN] ${msg}`);
}

function fail(msg) {
  errors += 1;
  console.error(`[FAIL] ${msg}`);
}

// 1. Check critical project & deployment files
const requiredFiles = [
  'package.json',
  '.gitignore',
  '.dockerignore',
  'Dockerfile',
  'render.yaml',
  '.github/workflows/ci.yml',
  'backend/.env.example',
  'backend/src/server.js',
  'backend/src/app.js',
  'backend/src/config/env.js',
  'frontend/.env.example',
  'frontend/vercel.json',
  'frontend/public/robots.txt',
  'frontend/index.html',
  'frontend/dist/index.html',
  'database/schema.sql',
  'database/products_master_data.json',
];

for (const rel of requiredFiles) {
  const full = path.join(ROOT, rel);
  if (fs.existsSync(full)) {
    pass(`File tồn tại: ${rel}`);
  } else {
    fail(`Thiếu file bắt buộc: ${rel}`);
  }
}

// 2. Check for stray zero-byte files in backend root
const strayCandidates = ['cd', 'node', 'npm', 'giftcraft-backend@1.0.0'];
const foundStray = strayCandidates.filter((f) => fs.existsSync(path.join(ROOT, 'backend', f)));
if (foundStray.length === 0) {
  pass('Không có tệp rác shell trong backend/');
} else {
  fail(`Còn tệp rác trong backend/: ${foundStray.join(', ')}`);
}

// 3. Check .env.example completeness
const backendEnvExample = fs.readFileSync(path.join(ROOT, 'backend/.env.example'), 'utf8');
for (const key of ['JWT_SECRET=', 'FRONTEND_URL=', 'CORS_ORIGINS=', 'ALLOW_DEMO_VNPAY=', 'SERVE_FRONTEND=', 'SEED_ON_BOOT=', 'ADMIN_INITIAL_PASSWORD=']) {
  if (!backendEnvExample.includes(key)) {
    fail(`backend/.env.example thiếu khóa ${key}`);
  }
}
const frontendEnvExample = fs.readFileSync(path.join(ROOT, 'frontend/.env.example'), 'utf8');
if (!frontendEnvExample.includes('VITE_API_URL=')) {
  fail('frontend/.env.example thiếu khóa VITE_API_URL=');
} else {
  pass('File mẫu biến môi trường Backend & Frontend đầy đủ');
}

// 4. Verify product images exist & check duplicate MD5 hashes
const masterPath = path.join(ROOT, 'database/products_master_data.json');
if (fs.existsSync(masterPath)) {
  const parsedMaster = JSON.parse(fs.readFileSync(masterPath, 'utf8'));
  const masterProducts = Array.isArray(parsedMaster) ? parsedMaster : (parsedMaster.products || []);
  const hashMap = new Map();
  let missingCount = 0;

  for (const prod of masterProducts) {
    const imgRel = String(prod.image_url || '').replace(/^\/+/, '');
    const imgFull = path.join(ROOT, 'frontend/public', imgRel);
    if (!imgRel || !fs.existsSync(imgFull)) {
      missingCount += 1;
      fail(`Thiếu ảnh sản phẩm ${prod.sku}: ${prod.image_url}`);
      continue;
    }
    const md5 = crypto.createHash('md5').update(fs.readFileSync(imgFull)).digest('hex');
    if (!hashMap.has(md5)) hashMap.set(md5, []);
    hashMap.get(md5).push(prod.sku);
  }

  if (missingCount === 0) {
    pass(`Tất cả ${masterProducts.length} ảnh sản phẩm trong products_master_data.json đều tồn tại.`);
  }

  const dupGroups = [...hashMap.values()].filter((skus) => skus.length > 1);
  if (dupGroups.length === 0) {
    pass('Không có ảnh sản phẩm bị trùng lặp nội dung (MD5).');
  } else {
    const msg = `Phát hiện ${dupGroups.length} cặp ảnh trùng MD5 (${dupGroups.map((g) => g.join(' == ')).join('; ')}). Cần thay ảnh gốc trước khi bán thật.`;
    if (strictImages) fail(msg);
    else warn(msg);
  }
}

console.log(`\nTổng kết check:prod -> ${errors} lỗi nghiêm trọng, ${warnings} cảnh báo.`);
if (errors > 0) {
  process.exit(1);
}
