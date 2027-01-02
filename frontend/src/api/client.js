import axios from 'axios';

const api = axios.create({
  baseURL: import.meta.env.VITE_API_URL || '/api',
  timeout: 60000,
});

const slowRequestIds = new Set();
let wakeSeq = 0;

function emitWakeState() {
  if (typeof window === 'undefined') return;
  window.dispatchEvent(
    new CustomEvent('giftcraft:server-waking', {
      detail: { waking: slowRequestIds.size > 0 },
    })
  );
}

function finishWakeTracking(config) {
  if (!config) return;
  if (config.__wakeTimer) {
    clearTimeout(config.__wakeTimer);
    config.__wakeTimer = null;
  }
  if (config.__wakeId && slowRequestIds.delete(config.__wakeId)) {
    emitWakeState();
  }
}

api.interceptors.request.use((config) => {
  const token = localStorage.getItem('giftcraft_token');
  if (token) {
    config.headers.Authorization = `Bearer ${token}`;
  }
  if (typeof window !== 'undefined') {
    const id = ++wakeSeq;
    config.__wakeId = id;
    config.__wakeTimer = setTimeout(() => {
      slowRequestIds.add(id);
      emitWakeState();
    }, 4000);
  }
  return config;
});

api.interceptors.response.use(
  (response) => {
    finishWakeTracking(response?.config);
    return response;
  },
  (error) => {
    finishWakeTracking(error?.config);
    const status = error?.response?.status;
    const reqUrl = String(error?.config?.url || '');
    const isAuthAttempt =
      reqUrl.includes('/auth/login') ||
      reqUrl.includes('/auth/register') ||
      reqUrl.includes('/auth/logout');
    if (status === 401 && !isAuthAttempt && localStorage.getItem('giftcraft_token')) {
      localStorage.removeItem('giftcraft_token');
      localStorage.removeItem('giftcraft_user');
      window.dispatchEvent(new Event('giftcraft:session-expired'));
    }
    return Promise.reject(error);
  }
);

// Rate limit replies say why and how long to wait; anything else is most likely the connection
export function loadErrorMessage(err, what) {
  if (err?.response?.status === 429 && err.response.data?.message) return err.response.data.message;
  return `Chưa tải được ${what}. Kiểm tra kết nối mạng rồi tải lại trang nhé.`;
}

export function formatVND(amount) {
  return `${Number(amount || 0).toLocaleString('vi-VN')}đ`;
}

export default api;
