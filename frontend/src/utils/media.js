import api from '../api/client';

const API_BASE = import.meta.env.VITE_API_URL || '';
// Photos stored by the shop are served by the API, which may run on another domain than this website
const API_ORIGIN = /^https?:\/\//.test(API_BASE) ? new URL(API_BASE).origin : '';
export const mediaUrl = (src) => (String(src || '').startsWith('/api/') ? `${API_ORIGIN}${src}` : String(src || ''));

/** Photos of a review or a return request; older rows only have a single link. */
export function photosOf(json, single) {
  try {
    const list = JSON.parse(json || '[]');
    if (list.length) return list;
  } catch {
    // Unreadable list: fall back to the single link
  }
  return single ? [single] : [];
}

const MAX_SIDE = 1600;
const MAX_BYTES = 700 * 1024; // the server refuses more than 800 KB

async function shrink(file) {
  const bitmap = await createImageBitmap(file, { imageOrientation: 'from-image' });
  try {
    return await compress(bitmap);
  } finally {
    bitmap.close(); // phone photos take a lot of memory until released
  }
}

async function compress(bitmap) {
  let scale = Math.min(1, MAX_SIDE / Math.max(bitmap.width, bitmap.height));
  let quality = 0.82;
  for (let attempt = 0; attempt < 6; attempt += 1) {
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(bitmap.width * scale));
    canvas.height = Math.max(1, Math.round(bitmap.height * scale));
    const ctx = canvas.getContext('2d');
    ctx.fillStyle = '#fff'; // transparent PNGs would otherwise turn black
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    const blob = await new Promise((resolve) => canvas.toBlob(resolve, 'image/jpeg', quality));
    if (blob && blob.size <= MAX_BYTES) return blob;
    scale *= 0.8;
    quality = Math.max(0.6, quality - 0.06);
  }
  throw new Error('too large');
}

/** Shrinks a photo in the browser, stores it, and returns its link. Throws an Error ready to show. */
export async function uploadPhoto(file) {
  let blob;
  try {
    blob = await shrink(file);
  } catch {
    throw new Error(`Không đọc được ảnh "${file.name}". Hãy chọn ảnh JPG, PNG hoặc WEBP.`);
  }
  try {
    const res = await api.post('/uploads', blob, { headers: { 'Content-Type': 'image/jpeg' } });
    return res.data.data.url;
  } catch (err) {
    throw new Error(err.response?.data?.message || 'Chưa tải được ảnh lên. Kiểm tra mạng rồi thử lại nhé.');
  }
}
