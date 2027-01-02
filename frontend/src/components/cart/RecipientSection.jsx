import React from 'react';
import { MapPin } from 'lucide-react';
import { addressLine } from '../../utils/vnLocations';
import AddressFields, { FieldError, getFieldClass, labelClass } from '../AddressFields';

const MODES = [
  { gift: false, label: 'Tôi nhận hàng' },
  { gift: true, label: 'Gửi tặng người khác' },
];

export default function RecipientSection({
  isGift, onGiftChange, recipient, formKey, onRecipientChange, sender, onSenderChange,
  addresses, onPickAddress, saveAddress, onSaveAddressChange, errors = {}, idPrefix = 'checkout',
}) {
  const picked = addresses.find(
    (a) => ['province', 'ward', 'district', 'street'].every((part) => (a[part] || '') === recipient[part])
  );
  const idFor = (field) => `${idPrefix}-${field}`;
  const errIdFor = (field) => `${idPrefix}-${field}-error`;

  return (
    <fieldset className="space-y-3">
      <legend className="font-bold text-slate-900 mb-3">1. Người nhận</legend>
      <div className="grid grid-cols-2 gap-2">
        {MODES.map((m) => (
          <button
            key={m.label}
            type="button"
            aria-pressed={isGift === m.gift}
            onClick={() => onGiftChange(m.gift)}
            className={`min-h-[44px] px-2 rounded-xl border text-xs sm:text-sm font-semibold ${
              isGift === m.gift ? 'border-brand-600 bg-rose-50 text-brand-700' : 'border-slate-200 text-slate-700'
            }`}
          >
            {m.label}
          </button>
        ))}
      </div>

      {isGift && (
        <div className="p-3 rounded-xl bg-rose-50/60 border border-rose-100 grid sm:grid-cols-2 gap-3">
          <div>
            <label htmlFor={idFor('sender_name')} className={labelClass}>
              Người gửi *
            </label>
            <input
              id={idFor('sender_name')}
              value={sender.name}
              maxLength={120}
              aria-invalid={errors.sender_name ? 'true' : undefined}
              aria-describedby={errors.sender_name ? errIdFor('sender_name') : undefined}
              onChange={(e) => onSenderChange({ name: e.target.value })}
              className={getFieldClass(Boolean(errors.sender_name))}
            />
            <FieldError id={errIdFor('sender_name')} message={errors.sender_name} />
          </div>
          <div>
            <label htmlFor={idFor('sender_phone')} className={labelClass}>
              SĐT người gửi *
            </label>
            <input
              id={idFor('sender_phone')}
              type="tel"
              value={sender.phone}
              maxLength={20}
              aria-invalid={errors.sender_phone ? 'true' : undefined}
              aria-describedby={errors.sender_phone ? errIdFor('sender_phone') : undefined}
              onChange={(e) => onSenderChange({ phone: e.target.value })}
              className={getFieldClass(Boolean(errors.sender_phone))}
            />
            <FieldError id={errIdFor('sender_phone')} message={errors.sender_phone} />
          </div>
          <p className="sm:col-span-2 text-xs text-slate-600">GiftCraft gọi số này khi cần xác nhận, không gọi người nhận để giữ bất ngờ.</p>
        </div>
      )}

      {addresses.length > 0 && (
        <div>
          <div className="text-xs font-semibold text-slate-600 mb-1.5">Địa chỉ đã lưu</div>
          <div className="grid gap-2">
            {addresses.map((a) => (
              <button
                key={a.id}
                type="button"
                aria-pressed={picked?.id === a.id}
                onClick={() => onPickAddress(a)}
                className={`min-h-[44px] p-2.5 rounded-xl border text-left text-xs flex items-start gap-2 ${
                  picked?.id === a.id ? 'border-brand-600 bg-rose-50' : 'border-slate-200 hover:border-rose-300'
                }`}
              >
                <MapPin className="w-4 h-4 text-brand-600 shrink-0" aria-hidden="true" />
                <span className="min-w-0">
                  <span className="block font-semibold text-slate-900">{a.label}: {a.recipient_name}, {a.recipient_phone}</span>
                  <span className="block text-slate-600 break-words">{addressLine(a)}</span>
                </span>
              </button>
            ))}
          </div>
        </div>
      )}

      <AddressFields key={formKey} value={recipient} onChange={onRecipientChange} errors={errors} idPrefix={idPrefix} />

      {!picked && addresses.length < 3 && (
        <label className="flex items-center gap-2.5 min-h-[44px] text-xs text-slate-700 cursor-pointer">
          <input type="checkbox" checked={saveAddress} onChange={(e) => onSaveAddressChange(e.target.checked)} className="w-5 h-5 accent-brand-600" />
          Lưu địa chỉ này cho lần sau ({addresses.length}/3)
        </label>
      )}
    </fieldset>
  );
}
