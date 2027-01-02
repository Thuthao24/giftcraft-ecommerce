import React, { useState } from 'react';
import { AlertCircle } from 'lucide-react';
import { currentProvince, HCMC_WARD_GROUPS, isHcmc, PROVINCE_OPTIONS, VN_PROVINCES } from '../utils/vnLocations';

const baseFieldClass =
  'mt-1 w-full min-h-[44px] px-3 py-2 rounded-xl border bg-white text-base sm:text-sm font-normal text-slate-900 focus:outline-none scroll-mt-28';
export const fieldClass = `${baseFieldClass} border-slate-300 focus:border-brand-500`;
export const fieldErrorClass = `${baseFieldClass} border-red-500 focus:border-red-600`;
export const getFieldClass = (hasError) => (hasError ? fieldErrorClass : fieldClass);
export const labelClass = 'block text-xs font-semibold text-slate-600';

export function FieldError({ id, message }) {
  if (!message) return null;
  return (
    <p id={id} role="alert" className="mt-1 text-xs font-medium text-red-600 flex items-start gap-1">
      <AlertCircle className="w-3.5 h-3.5 shrink-0 mt-0.5" aria-hidden="true" />
      <span>{message}</span>
    </p>
  );
}

// Mount with a new `key` when another saved address is loaded, so an old-style address shows its notice again
export default function AddressFields({ value, onChange, errors = {}, idPrefix = 'checkout' }) {
  const [useNewArea, setUseNewArea] = useState(false);
  const savedWithDistrict = Boolean(value.district) && !value.ward && !useNewArea;
  // The old-address hint only makes sense next to a ward
  const changeWard = (ward) => onChange(ward ? { ward } : { ward: '', district: '' });

  const idFor = (field) => `${idPrefix}-${field}`;
  const errIdFor = (field) => `${idPrefix}-${field}-error`;

  return (
    <div className="space-y-3">
      <div className="grid sm:grid-cols-2 gap-3">
        <div>
          <label htmlFor={idFor('recipient_name')} className={labelClass}>
            Họ tên người nhận *
          </label>
          <input
            id={idFor('recipient_name')}
            value={value.recipient_name}
            autoComplete="name"
            maxLength={120}
            aria-invalid={errors.recipient_name ? 'true' : undefined}
            aria-describedby={errors.recipient_name ? errIdFor('recipient_name') : undefined}
            onChange={(e) => onChange({ recipient_name: e.target.value })}
            className={getFieldClass(Boolean(errors.recipient_name))}
          />
          <FieldError id={errIdFor('recipient_name')} message={errors.recipient_name} />
        </div>
        <div>
          <label htmlFor={idFor('recipient_phone')} className={labelClass}>
            Số điện thoại người nhận *
          </label>
          <input
            id={idFor('recipient_phone')}
            type="tel"
            value={value.recipient_phone}
            autoComplete="tel"
            maxLength={20}
            placeholder="0912345678"
            aria-invalid={errors.recipient_phone ? 'true' : undefined}
            aria-describedby={errors.recipient_phone ? errIdFor('recipient_phone') : undefined}
            onChange={(e) => onChange({ recipient_phone: e.target.value })}
            className={getFieldClass(Boolean(errors.recipient_phone))}
          />
          <FieldError id={errIdFor('recipient_phone')} message={errors.recipient_phone} />
        </div>
      </div>

      {savedWithDistrict ? (
        <div className="p-3 rounded-xl bg-slate-50 border border-slate-200 text-xs text-slate-700">
          <p>
            Khu vực: <strong>{value.district}, {value.province}</strong>. Đây là địa chỉ cũ, vẫn giao được bình thường.
          </p>
          <button
            type="button"
            onClick={() => {
              setUseNewArea(true);
              onChange({ province: currentProvince(value.province), district: '', ward: '' });
            }}
            className="min-h-[40px] font-semibold text-brand-700 hover:underline"
          >
            Đổi sang phường / xã mới
          </button>
          <FieldError id={errIdFor('province')} message={errors.province} />
          <FieldError id={errIdFor('ward')} message={errors.ward} />
        </div>
      ) : (
        <div className="grid sm:grid-cols-2 gap-3">
          <div>
            <label htmlFor={idFor('province')} className={labelClass}>
              Tỉnh / Thành phố *
            </label>
            <select
              id={idFor('province')}
              value={value.province}
              aria-invalid={errors.province ? 'true' : undefined}
              aria-describedby={errors.province ? errIdFor('province') : undefined}
              onChange={(e) => onChange({ province: e.target.value, ward: '', district: '' })}
              className={getFieldClass(Boolean(errors.province))}
            >
              <option value="">Chọn tỉnh / thành phố</option>
              {value.province && !VN_PROVINCES.includes(value.province) && <option value={value.province}>{value.province}</option>}
              {PROVINCE_OPTIONS.map((p) => <option key={p.value} value={p.value}>{p.label}</option>)}
            </select>
            <FieldError id={errIdFor('province')} message={errors.province} />
          </div>
          <div>
            <label htmlFor={idFor('ward')} className={labelClass}>
              Phường / Xã mới *
            </label>
            {isHcmc(value.province) ? (
              <select
                id={idFor('ward')}
                value={value.ward}
                aria-invalid={errors.ward ? 'true' : undefined}
                aria-describedby={errors.ward ? errIdFor('ward') : undefined}
                onChange={(e) => changeWard(e.target.value)}
                className={getFieldClass(Boolean(errors.ward))}
              >
                <option value="">Chọn phường / xã</option>
                {HCMC_WARD_GROUPS.map((g) => (
                  <optgroup key={g.label} label={g.label}>
                    {g.options.map((w) => <option key={w.value} value={w.value}>{w.label}</option>)}
                  </optgroup>
                ))}
              </select>
            ) : (
              <input
                id={idFor('ward')}
                value={value.ward}
                maxLength={100}
                disabled={!value.province}
                placeholder={value.province ? 'Ví dụ: Phường Hoàn Kiếm' : 'Chọn tỉnh / thành phố trước'}
                aria-invalid={errors.ward ? 'true' : undefined}
                aria-describedby={errors.ward ? errIdFor('ward') : undefined}
                onChange={(e) => changeWard(e.target.value)}
                className={getFieldClass(Boolean(errors.ward))}
              />
            )}
            <FieldError id={errIdFor('ward')} message={errors.ward} />
          </div>
        </div>
      )}

      <div>
        <label htmlFor={idFor('street')} className={labelClass}>
          Số nhà, tên đường *
        </label>
        <input
          id={idFor('street')}
          value={value.street}
          autoComplete="street-address"
          maxLength={200}
          placeholder="123 Võ Văn Ngân"
          aria-invalid={errors.street ? 'true' : undefined}
          aria-describedby={errors.street ? errIdFor('street') : undefined}
          onChange={(e) => onChange({ street: e.target.value })}
          className={getFieldClass(Boolean(errors.street))}
        />
        <FieldError id={errIdFor('street')} message={errors.street} />
      </div>

      {!savedWithDistrict && value.ward && (
        <label className={labelClass}>
          Phường, quận / huyện cũ (không bắt buộc)
          <input
            value={value.district}
            maxLength={100}
            placeholder="Ví dụ: P. Linh Chiểu, TP. Thủ Đức cũ"
            onChange={(e) => onChange({ district: e.target.value })}
            className={fieldClass}
          />
          <span className="block mt-1 font-normal text-slate-500">Giúp người giao tìm nhà nhanh hơn nếu họ quen địa chỉ cũ.</span>
        </label>
      )}
    </div>
  );
}
