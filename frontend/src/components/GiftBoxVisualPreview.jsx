import React from 'react';
import { Gift, Ribbon, Sparkles, Mail, X, Plus, Minus, Package } from 'lucide-react';
import ProductImage from './ProductImage';
import { formatVND } from '../api/client';

function getBoxVisualTheme(box) {
  const name = String(box?.name || '').toLowerCase();
  if (name.includes('hồng')) {
    return {
      frame: 'bg-rose-200 border-rose-300',
      tray: 'bg-gradient-to-br from-rose-50 via-white to-pink-50 border-rose-200',
      ribbon: 'bg-brand-600',
      badge: 'bg-rose-100 text-brand-700',
      liningDot: 'radial-gradient(#fda4af 1px, transparent 1px)',
    };
  }
  if (name.includes('navy')) {
    return {
      frame: 'bg-blue-950 border-blue-900',
      tray: 'bg-gradient-to-br from-slate-50 via-white to-blue-50/70 border-blue-200',
      ribbon: 'bg-amber-500',
      badge: 'bg-blue-100 text-blue-900',
      liningDot: 'radial-gradient(#93c5fd 1px, transparent 1px)',
    };
  }
  if (name.includes('trắng') || name.includes('ngọc trai')) {
    return {
      frame: 'bg-slate-200 border-slate-300',
      tray: 'bg-gradient-to-br from-white via-slate-50 to-rose-50/40 border-slate-200',
      ribbon: 'bg-rose-500',
      badge: 'bg-slate-100 text-slate-700',
      liningDot: 'radial-gradient(#cbd5e1 1px, transparent 1px)',
    };
  }
  if (name.includes('đỏ')) {
    return {
      frame: 'bg-rose-900 border-rose-950',
      tray: 'bg-gradient-to-br from-rose-50 via-white to-amber-50/60 border-rose-200',
      ribbon: 'bg-amber-400',
      badge: 'bg-rose-100 text-rose-800',
      liningDot: 'radial-gradient(#fca5a5 1px, transparent 1px)',
    };
  }
  if (name.includes('kem') || name.includes('hoàng gia')) {
    return {
      frame: 'bg-amber-200 border-amber-300',
      tray: 'bg-gradient-to-br from-amber-50/80 via-white to-yellow-50 border-amber-200',
      ribbon: 'bg-amber-600',
      badge: 'bg-amber-100 text-amber-800',
      liningDot: 'radial-gradient(#fcd34d 1px, transparent 1px)',
    };
  }
  if (name.includes('rêu')) {
    return {
      frame: 'bg-emerald-900 border-emerald-950',
      tray: 'bg-gradient-to-br from-emerald-50/70 via-white to-amber-50/50 border-emerald-200',
      ribbon: 'bg-red-600',
      badge: 'bg-emerald-100 text-emerald-800',
      liningDot: 'radial-gradient(#86efac 1px, transparent 1px)',
    };
  }
  if (name.includes('đen')) {
    return {
      frame: 'bg-slate-900 border-slate-950',
      tray: 'bg-gradient-to-br from-slate-100 via-white to-amber-50/30 border-slate-300',
      ribbon: 'bg-amber-500',
      badge: 'bg-slate-800 text-amber-300',
      liningDot: 'radial-gradient(#94a3b8 1px, transparent 1px)',
    };
  }
  if (name.includes('gỗ')) {
    return {
      frame: 'bg-amber-800 border-amber-900',
      tray: 'bg-gradient-to-br from-amber-50 via-orange-50/40 to-white border-amber-300',
      ribbon: 'bg-red-700',
      badge: 'bg-amber-100 text-amber-900',
      liningDot: 'radial-gradient(#d97706 1px, transparent 1px)',
    };
  }
  // Default Kraft theme
  return {
    frame: 'bg-amber-700/80 border-amber-800/70',
    tray: 'bg-gradient-to-br from-amber-50 via-orange-50/40 to-white border-amber-200',
    ribbon: 'bg-amber-800',
    badge: 'bg-amber-100 text-amber-900',
    liningDot: 'radial-gradient(#d6a77a 1px, transparent 1px)',
  };
}

function getWrapRibbonColor(wrapObj, fallback) {
  const name = String(wrapObj?.name || '').toLowerCase();
  if (!name) return fallback;
  if (name.includes('hồng')) return 'bg-rose-500';
  if (name.includes('vàng')) return 'bg-amber-500';
  if (name.includes('navy')) return 'bg-blue-900';
  if (name.includes('led')) return 'bg-yellow-400';
  if (name.includes('kraft')) return 'bg-amber-800';
  return fallback;
}

const TILE_TILTS = ['-rotate-1', 'rotate-1', '-rotate-2', 'rotate-2', 'rotate-0', '-rotate-1'];

export default function GiftBoxVisualPreview({
  selectedBox,
  selectedGiftEntries,
  cardObj,
  cardMessage,
  wrapObj,
  usedCapacity,
  maxCapacity,
  remaining,
  onChangeQty,
  onRemoveItem,
  compact = false,
}) {
  const theme = getBoxVisualTheme(selectedBox);
  const ribbonBg = getWrapRibbonColor(wrapObj, theme.ribbon);
  const hasLedWrap = String(wrapObj?.name || '').toLowerCase().includes('led');
  const pct = maxCapacity ? Math.min(100, Math.round((usedCapacity / maxCapacity) * 100)) : 0;
  const totalUnitPieces = selectedGiftEntries.reduce((s, e) => s + e.qty, 0);

  // Determine how many visual empty slots to show so user feels box capacity spatially
  const emptyHintSlots = selectedGiftEntries.length === 0
    ? 4
    : remaining > 0
      ? Math.min(2, Math.max(1, Math.floor(remaining / 2)))
      : 0;

  return (
    <div className="space-y-3">
      {/* Header label */}
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-1.5 min-w-0">
          <Sparkles className="w-4 h-4 text-brand-600 shrink-0" />
          <span className="text-xs sm:text-sm font-bold text-slate-900 truncate">
            Xem trước hộp quà trực quan
          </span>
        </div>
        <span className={`px-2 py-0.5 rounded-full text-[11px] font-bold shrink-0 ${theme.badge}`}>
          {totalUnitPieces} món · {pct}% đầy
        </span>
      </div>

      {/* Interactive Open-Box Top-Down Stage */}
      <div className={`relative rounded-2xl p-2.5 sm:p-3.5 border-2 shadow-inner transition-all duration-300 ${theme.frame}`}>
        {/* Decorative Corner Ribbon & Bow Accent */}
        <div className={`pointer-events-none absolute top-0 left-1/2 -translate-x-1/2 w-12 sm:w-16 h-2.5 rounded-b-full opacity-90 ${ribbonBg}`} />
        <div className={`pointer-events-none absolute bottom-0 left-1/2 -translate-x-1/2 w-12 sm:w-16 h-2.5 rounded-t-full opacity-90 ${ribbonBg}`} />

        {/* LED Fairy Lights Glow when LED Wrap selected */}
        {hasLedWrap && (
          <div className="pointer-events-none absolute inset-1.5 rounded-xl ring-2 ring-amber-300/80 shadow-[0_0_18px_rgba(251,191,36,0.45)]" />
        )}

        {/* Inner Box Paper-Lined Tray */}
        <div
          className={`relative rounded-xl border p-3 sm:p-4 transition-all duration-300 ${theme.tray} ${compact ? 'min-h-[156px]' : 'min-h-[220px] sm:min-h-[260px]'}`}
          style={{
            backgroundImage: theme.liningDot,
            backgroundSize: '14px 14px',
          }}
        >
          {/* Box Top Metadata Pill */}
          <div className="flex flex-wrap items-center justify-between gap-1.5 mb-3">
            <div className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-white/90 backdrop-blur border border-slate-200/80 text-[11px] font-semibold text-slate-700 shadow-sm max-w-full">
              <Package className="w-3.5 h-3.5 text-brand-600 shrink-0" />
              <span className="truncate">{selectedBox?.name || 'Đang tải mẫu hộp...'}</span>
            </div>
            {wrapObj && (
              <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-white/90 border border-rose-200 text-[10px] font-semibold text-brand-700 shadow-sm">
                <Ribbon className="w-3 h-3 shrink-0" aria-hidden="true" /> {wrapObj.name.replace(/^Gói\s+/i, '').slice(0, 22)}
              </span>
            )}
          </div>

          {/* Real Product Photos Arranged Inside Box */}
          {selectedGiftEntries.length === 0 ? (
            <div className="flex flex-col items-center justify-center text-center py-6 sm:py-9 px-3 rounded-xl border-2 border-dashed border-rose-200/90 bg-white/70">
              <div className="w-12 h-12 rounded-2xl bg-rose-50 flex items-center justify-center mb-2.5">
                <Gift className="w-6 h-6 text-brand-500" />
              </div>
              <p className="text-xs sm:text-sm font-bold text-slate-800">Hộp quà của bạn đang sẵn sàng!</p>
              <p className="text-[11px] sm:text-xs text-slate-500 mt-1 max-w-[240px]">
                Nhấn nút <strong>+ Thêm</strong> ở danh sách sản phẩm bên dưới để xếp ảnh quà thật trực tiếp vào trong hộp.
              </p>
            </div>
          ) : (
            <div
              className={`grid gap-2.5 sm:gap-3 ${
                selectedGiftEntries.length === 1
                  ? 'grid-cols-2'
                  : selectedGiftEntries.length <= 4
                    ? 'grid-cols-2 sm:grid-cols-2'
                    : 'grid-cols-2 sm:grid-cols-3'
              }`}
            >
              {selectedGiftEntries.map(({ gift, qty }, idx) => (
                <div
                  key={gift.id}
                  className={`group relative bg-white rounded-xl p-1.5 shadow-md border border-rose-100 transition-all duration-200 hover:scale-[1.03] hover:z-10 ${TILE_TILTS[idx % TILE_TILTS.length]}`}
                >
                  {/* Quick remove button */}
                  <button
                    type="button"
                    aria-label={`Bỏ ${gift.name} khỏi hộp`}
                    onClick={() => onRemoveItem(gift.id)}
                    className="absolute -top-2 -right-2 z-20 w-7 h-7 before:absolute before:-inset-2 before:content-[''] rounded-full bg-slate-900/85 text-white flex items-center justify-center shadow hover:bg-red-600 transition"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>

                  {/* Quantity badge */}
                  <span className="absolute top-2.5 left-2.5 z-10 px-1.5 py-0.5 rounded-md bg-brand-600 text-white text-[10px] font-extrabold shadow">
                    ×{qty}
                  </span>

                  <div className="aspect-square rounded-lg overflow-hidden bg-slate-50">
                    <ProductImage
                      src={gift.image_url}
                      alt={gift.name}
                      className="w-full h-full object-cover"
                    />
                  </div>

                  <div className="mt-1.5 px-0.5">
                    <div className="text-[11px] font-semibold text-slate-800 line-clamp-1" title={gift.name}>
                      {gift.name}
                    </div>
                    <div className="mt-1">
                      <span className="block text-[11px] font-bold text-brand-700 tabular-nums">
                        {formatVND(Number(gift.price) * qty)}
                      </span>
                      <div className="mt-1 flex items-center justify-between bg-slate-100 rounded-lg p-0.5">
                        <button
                          type="button"
                          aria-label={`Giảm ${gift.name}`}
                          onClick={() => onChangeQty(gift, -1)}
                          className="w-11 h-11 lg:w-8 lg:h-8 rounded-md flex items-center justify-center hover:bg-white text-slate-700"
                        >
                          <Minus className="w-4 h-4" aria-hidden="true" />
                        </button>
                        <span className="text-xs font-bold text-slate-800 tabular-nums">{qty}</span>
                        <button
                          type="button"
                          aria-label={`Tăng ${gift.name}`}
                          disabled={qty >= Number(gift.stock) || Number(gift.capacity_units) > remaining}
                          onClick={() => onChangeQty(gift, 1)}
                          className="w-11 h-11 lg:w-8 lg:h-8 rounded-md flex items-center justify-center hover:bg-white text-brand-700 disabled:opacity-30"
                        >
                          <Plus className="w-4 h-4" aria-hidden="true" />
                        </button>
                      </div>
                    </div>
                  </div>
                </div>
              ))}

              {/* Subtle Empty Capacity Slot Hints */}
              {emptyHintSlots > 0 &&
                Array.from({ length: emptyHintSlots }).map((_, idx) => (
                  <div
                    key={`slot-${idx}`}
                    className="rounded-xl border-2 border-dashed border-slate-300/80 bg-white/45 flex flex-col items-center justify-center p-3 text-center min-h-[112px]"
                  >
                    <Plus className="w-5 h-5 text-slate-400 mb-1" />
                    <span className="text-[10px] font-semibold text-slate-500">
                      Còn trống {remaining} đv
                    </span>
                  </div>
                ))}
            </div>
          )}

          {/* Live Greeting Card Tucked Into Box Corner */}
          {cardObj && (
            <div className="mt-3 p-2.5 sm:p-3 rounded-xl bg-white/95 backdrop-blur border border-rose-200 shadow-sm flex items-start gap-2.5">
              <div className="w-10 h-10 rounded-lg overflow-hidden border border-rose-100 shrink-0 bg-rose-50">
                <ProductImage src={cardObj.image_url} alt={cardObj.name} className="w-full h-full object-cover" />
              </div>
              <div className="min-w-0 flex-1">
                <div className="flex items-center gap-1 text-[11px] font-bold text-brand-700">
                  <Mail className="w-3 h-3 shrink-0" />
                  <span className="truncate">{cardObj.name}</span>
                </div>
                <p className="text-[11px] italic text-slate-600 mt-0.5 break-words">
                  {cardMessage.trim()
                    ? `"${cardMessage.trim()}"`
                    : 'Chưa ghi lời chúc — nhập lời chúc (≤ 100 ký tự) ở Bước 3'}
                </p>
              </div>
            </div>
          )}
        </div>
      </div>

      {/* Capacity Progress Bar */}
      <div className="bg-slate-50 rounded-xl p-3 border border-slate-200/80">
        <div className="flex justify-between text-xs font-semibold mb-1.5">
          <span className="text-slate-700">Sức chứa hộp quà</span>
          <span className={pct >= 90 ? 'text-brand-600 font-bold' : 'text-slate-800'}>
            {usedCapacity} / {maxCapacity} đơn vị ({remaining} trống)
          </span>
        </div>
        <div className="w-full h-2.5 bg-slate-200 rounded-full overflow-hidden">
          <div
            className={`h-full rounded-full transition-all duration-300 ${
              pct >= 95 ? 'bg-amber-500' : 'bg-brand-600'
            }`}
            style={{ width: `${pct}%` }}
          />
        </div>
      </div>
    </div>
  );
}
