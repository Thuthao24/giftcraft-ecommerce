import React, { useRef, useState } from 'react';
import { Camera, Loader2, X } from 'lucide-react';
import { mediaUrl, uploadPhoto } from '../utils/media';
import ProductImage from './ProductImage';

// Take or choose photos, up to `max`; `value` is the list of stored links
export default function PhotoPicker({ value, onChange, max = 3, label = 'Ảnh', onBusyChange }) {
  const inputRef = useRef(null);
  const valueRef = useRef(value);
  valueRef.current = value;
  const [uploading, setUploading] = useState(0);
  const [error, setError] = useState('');
  const room = max - value.length - uploading;

  const pick = async (e) => {
    const chosen = [...e.target.files];
    e.target.value = '';
    if (!chosen.length) return;
    const files = chosen.slice(0, room);
    setError(chosen.length > files.length ? `Chỉ gửi được tối đa ${max} ảnh.` : '');
    setUploading(files.length);
    onBusyChange?.(true);
    for (const file of files) {
      try {
        const url = await uploadPhoto(file);
        valueRef.current = [...valueRef.current, url];
        onChange(valueRef.current);
      } catch (err) {
        setError(err.message);
      }
      setUploading((n) => n - 1);
    }
    onBusyChange?.(false);
  };

  return (
    <div>
      <div className="text-xs font-semibold text-slate-600">{label}</div>
      <div className="mt-1 flex flex-wrap gap-2">
        {value.map((url, i) => (
          <div key={url} className="relative w-20 h-20">
            <ProductImage src={url} alt={`Ảnh ${i + 1}`} className="w-20 h-20 rounded-xl object-cover border border-slate-200 bg-slate-50" />
            <button
              type="button"
              aria-label={`Bỏ ảnh ${i + 1}`}
              onClick={() => onChange(value.filter((u) => u !== url))}
              className="absolute -top-2 -right-2 w-8 h-8 inline-flex items-center justify-center rounded-full bg-slate-900 text-white shadow"
            >
              <X className="w-4 h-4" aria-hidden="true" />
            </button>
          </div>
        ))}
        {uploading > 0 && (
          <div role="status" aria-label="Đang tải ảnh lên" className="w-20 h-20 rounded-xl border border-slate-200 bg-slate-50 inline-flex items-center justify-center">
            <Loader2 className="w-5 h-5 text-brand-600 animate-spin" aria-hidden="true" />
          </div>
        )}
        {room > 0 && uploading === 0 && (
          <button
            type="button"
            onClick={() => inputRef.current.click()}
            className="w-20 h-20 rounded-xl border-2 border-dashed border-slate-300 bg-white text-slate-600 text-[11px] font-semibold inline-flex flex-col items-center justify-center gap-1 hover:border-brand-500 hover:text-brand-700"
          >
            <Camera className="w-5 h-5" aria-hidden="true" /> {max > 1 ? 'Thêm ảnh' : 'Chọn ảnh'}
          </button>
        )}
      </div>
      <input ref={inputRef} type="file" accept="image/*" multiple={max > 1} onChange={pick} className="hidden" />
      {error && <p role="alert" className="mt-1 text-xs font-semibold text-red-600">{error}</p>}
    </div>
  );
}

/** Small thumbnails that open the full photo in a new tab. */
export function PhotoRow({ photos, alt = 'Ảnh khách gửi' }) {
  if (!photos.length) return null;
  return (
    <div className="mt-2 flex flex-wrap gap-2">
      {photos.map((url, i) => (
        <PhotoLink key={url} url={url} alt={`${alt} ${i + 1}`} />
      ))}
    </div>
  );
}

function PhotoLink({ url, alt }) {
  // Older requests may hold a link to a page (Drive folder, video), which cannot be shown as a picture
  const isPicture = url.startsWith('/') || /\.(jpe?g|png|webp|gif|avif)(\?|$)/i.test(url) || /drive\.google\.com\/file/.test(url);
  return (
    <a href={mediaUrl(url)} target="_blank" rel="noreferrer" className="inline-flex items-center min-h-[40px] text-xs font-semibold text-brand-700 hover:underline">
      {isPicture ? <ProductImage src={url} alt={alt} className="w-20 h-20 rounded-lg object-cover border border-slate-200 bg-slate-50" /> : 'Mở liên kết khách gửi'}
    </a>
  );
}
