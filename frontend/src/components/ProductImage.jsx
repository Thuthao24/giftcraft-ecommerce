import React, { useEffect, useState } from 'react';
import { mediaUrl } from '../utils/media';

export const FALLBACK_IMAGE_URL = '/images/fallback-product.svg';

export function resolveImageUrl(rawUrl) {
  const url = String(rawUrl || '').trim();
  if (!url) return FALLBACK_IMAGE_URL;
  // Convert Google Drive share links into direct thumbnail URLs if entered manually by Admin
  const driveMatch = url.match(/drive\.google\.com\/file\/d\/([a-zA-Z0-9_-]+)/);
  if (driveMatch) {
    return `https://drive.google.com/thumbnail?id=${driveMatch[1]}&sz=w800`;
  }
  return mediaUrl(url);
}

export default function ProductImage({
  src,
  alt = 'Sản phẩm GiftCraft',
  className = 'w-full h-full object-cover',
  wrapperClassName = '',
  loading = 'lazy',
}) {
  const normalized = resolveImageUrl(src);
  const [imgSrc, setImgSrc] = useState(normalized);
  const [loaded, setLoaded] = useState(false);

  useEffect(() => {
    setImgSrc(resolveImageUrl(src));
    setLoaded(false);
  }, [src]);

  const handleError = () => {
    if (imgSrc !== FALLBACK_IMAGE_URL) {
      setImgSrc(FALLBACK_IMAGE_URL);
    }
    setLoaded(true);
  };

  const imgEl = (
    <img
      src={imgSrc}
      alt={alt}
      loading={loading}
      decoding="async"
      onLoad={() => setLoaded(true)}
      onError={handleError}
      className={`${className} transition-opacity duration-200 ${loaded ? 'opacity-100' : 'opacity-90'}`}
    />
  );

  if (wrapperClassName) {
    return <div className={`relative overflow-hidden bg-slate-50 ${wrapperClassName}`}>{imgEl}</div>;
  }
  return imgEl;
}
