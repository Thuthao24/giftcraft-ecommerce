import React, { useState } from 'react';
import { VN_DISTRICTS_BY_PROVINCE, VN_PROVINCES } from '../utils/vnLocations';

const OTHER = '__other__';
export const fieldClass =
  'mt-1 w-full min-h-[44px] px-3 py-2 rounded-xl border border-slate-300 bg-white text-base sm:text-sm font-normal text-slate-900 focus:outline-none focus:border-brand-500';
export const labelClass = 'block text-xs font-semibold text-slate-600';

export default function AddressFields({ value, onChange }) {
  const districts = VN_DISTRICTS_BY_PROVINCE[value.province] || [];
  const [typing, setTyping] = useState(false);
  const unknownDistrict = Boolean(value.district) && !districts.includes(value.district);
  const freeText = typing || unknownDistrict || !districts.length;

  return (
    <div className="space-y-3">
      <div className="grid sm:grid-cols-2 gap-3">
        <label className={labelClass}>
          Họ tên người nhận *
          <input
            value={value.recipient_name}
            autoComplete="name"
            maxLength={120}
            onChange={(e) => onChange({ recipient_name: e.target.value })}
            className={fieldClass}
          />
        </label>
        <label className={labelClass}>
          Số điện thoại người nhận *
          <input
            type="tel"
            value={value.recipient_phone}
            autoComplete="tel"
            maxLength={20}
            placeholder="0912345678"
            onChange={(e) => onChange({ recipient_phone: e.target.value })}
            className={fieldClass}
          />
        </label>
        <label className={labelClass}>
          Tỉnh / Thành phố *
          <select
            value={value.province}
            onChange={(e) => {
              setTyping(false);
              onChange({ province: e.target.value, district: '' });
            }}
            className={fieldClass}
          >
            <option value="">Chọn tỉnh / thành phố</option>
            {VN_PROVINCES.map((p) => <option key={p}>{p}</option>)}
          </select>
        </label>
        <div>
          <label className={labelClass}>
            Quận / Huyện / Thị xã *
            {freeText ? (
              <input
                value={value.district}
                maxLength={100}
                disabled={!value.province}
                placeholder={value.province ? 'Nhập quận / huyện' : 'Chọn tỉnh trước'}
                onChange={(e) => onChange({ district: e.target.value })}
                className={fieldClass}
              />
            ) : (
              <select
                value={value.district}
                onChange={(e) => {
                  if (e.target.value === OTHER) setTyping(true);
                  else onChange({ district: e.target.value });
                }}
                className={fieldClass}
              >
                <option value="">Chọn quận / huyện</option>
                {districts.map((d) => <option key={d}>{d}</option>)}
                <option value={OTHER}>Không có trong danh sách...</option>
              </select>
            )}
          </label>
          {freeText && districts.length > 0 && (
            <button
              type="button"
              onClick={() => {
                setTyping(false);
                onChange({ district: '' });
              }}
              className="mt-1 text-xs font-semibold text-brand-600 hover:underline"
            >
              Chọn từ danh sách
            </button>
          )}
        </div>
      </div>
      <label className={labelClass}>
        Số nhà, tên đường, phường/xã *
        <input
          value={value.street}
          autoComplete="street-address"
          maxLength={200}
          placeholder="123 Võ Văn Ngân, Phường Linh Chiểu"
          onChange={(e) => onChange({ street: e.target.value })}
          className={fieldClass}
        />
      </label>
    </div>
  );
}
