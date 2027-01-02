import React, { useState } from 'react';
import { Link } from 'react-router-dom';
import { AlertTriangle, Mail, Pencil, RefreshCw, Trash2, X } from 'lucide-react';
import { formatVND } from '../../api/client';
import { useCart } from '../../context/CartContext';
import ProductImage from '../ProductImage';
import QuantityStepper from '../QuantityStepper';

// One flat list: { key, kind, id, line, name, image, unitPrice, max } for products, combos and custom boxes
export function toCartLines(cart) {
  return [
    ...cart.custom_boxes.map((b) => ({
      key: `b-${b.id}`, kind: 'custom_boxes', id: b.id, line: b, name: b.box_name,
      image: b.box_image_url || b.items?.[0]?.image_url, unitPrice: Number(b.total_box_price), max: Number(b.max_qty) || 99,
    })),
    ...cart.combos.map((c) => ({
      key: `c-${c.uid}`, kind: 'combos', id: c.uid, line: c, name: c.name,
      image: c.image_url, unitPrice: Number(c.price), max: Number(c.max_qty) || 99,
    })),
    ...cart.items.map((i) => ({
      key: `p-${i.product_id}`, kind: 'items', id: i.product_id, line: i, name: i.name,
      image: i.image_url, unitPrice: Number(i.price), max: Number(i.stock) || 99,
    })),
  ];
}

const KIND_LABEL = { custom_boxes: 'Hộp tự thiết kế', combos: 'Hộp có sẵn', items: 'Quà lẻ' };

function MessageEditor({ initial, onSave, onCancel }) {
  const [text, setText] = useState(initial);
  const [busy, setBusy] = useState(false);
  return (
    <form
      className="mt-2 space-y-2"
      onSubmit={async (e) => {
        e.preventDefault();
        setBusy(true);
        if (await onSave(text)) onCancel();
        else setBusy(false);
      }}
    >
      <label className="block text-xs font-semibold text-slate-600">
        <span className="flex justify-between">
          Lời chúc trên thiệp <span className="font-normal tabular-nums">{text.length}/100</span>
        </span>
        <textarea
          rows={2}
          maxLength={100}
          value={text}
          onChange={(e) => setText(e.target.value)}
          className="mt-1 w-full px-3 py-2 rounded-xl border border-slate-300 text-base sm:text-sm font-normal"
        />
      </label>
      <div className="flex gap-2 text-xs font-semibold">
        <button type="submit" disabled={busy} className="min-h-[40px] px-4 rounded-lg bg-brand-600 text-white disabled:opacity-50">
          {busy ? 'Đang lưu...' : 'Lưu lời chúc'}
        </button>
        <button type="button" onClick={onCancel} className="min-h-[40px] px-4 rounded-lg border border-slate-300 text-slate-700">
          Bỏ qua
        </button>
      </div>
    </form>
  );
}

function CartLine({ entry, selected, onToggle, conflict }) {
  const { setQty, removeLine, updateComboMessage, removeComboUpgrade, updateCustomBox } = useCart();
  const [editing, setEditing] = useState(false);
  const { kind, id, line, name, image, unitPrice, max } = entry;
  const unavailable = Boolean(line.unavailable);
  const canWriteMessage = kind === 'combos' || (kind === 'custom_boxes' && line.card_product_id);
  const actionClass =
    'min-h-[40px] px-3 inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white text-xs font-semibold text-slate-700 hover:border-brand-500 hover:text-brand-700';

  return (
    <li className={`p-3 sm:p-4 ${conflict ? 'bg-red-50' : unavailable ? 'bg-slate-50' : ''}`}>
      <div className={`flex items-start gap-3 ${unavailable ? 'opacity-60' : ''}`}>
        <label className="min-w-[32px] min-h-[44px] flex items-center cursor-pointer">
          <input
            type="checkbox"
            checked={selected}
            disabled={unavailable}
            onChange={onToggle}
            aria-label={`Chọn mua ${name}`}
            className="w-5 h-5 accent-brand-600"
          />
        </label>
        <ProductImage src={image} alt="" className="w-16 h-16 sm:w-20 sm:h-20 rounded-xl object-cover bg-slate-50 border border-slate-100 shrink-0" />
        <div className="min-w-0 flex-1">
          <div className="text-[11px] font-semibold text-brand-600">{KIND_LABEL[kind]}</div>
          <div className="font-semibold text-sm text-slate-900 break-words">
            {kind === 'custom_boxes' ? name : (
              <Link to={kind === 'combos' ? `/combos/${line.combo_id}` : `/products/${line.product_id}`} className="hover:text-brand-600">{name}</Link>
            )}
          </div>
          {kind === 'custom_boxes' && (
            <p className="text-xs text-slate-600 mt-0.5 break-words">
              {line.items.map((x) => `${x.name} ×${x.quantity}`).join(', ')}
              {line.card_name ? ` · ${line.card_name}` : ''}
              {line.wrap_name ? ` · ${line.wrap_name}` : ''}
            </p>
          )}
          {kind === 'combos' && line.items_summary && <p className="text-xs text-slate-600 mt-0.5 line-clamp-2">{line.items_summary}</p>}
          {line.upgrades?.length > 0 && (
            <ul className="mt-1 space-y-0.5 text-xs text-slate-700">
              {line.upgrades.map((u) => (
                <li key={u.id} className="flex items-center gap-1">
                  <span className="min-w-0">+ {u.name} ({formatVND(u.price)})</span>
                  <button
                    type="button"
                    aria-label={`Bỏ ${u.name} khỏi ${name}`}
                    onClick={() => removeComboUpgrade(id, u.id)}
                    className="min-w-[36px] min-h-[36px] inline-flex items-center justify-center text-slate-400 hover:text-red-600 shrink-0"
                  >
                    <X className="w-3.5 h-3.5" aria-hidden="true" />
                  </button>
                </li>
              ))}
            </ul>
          )}
          {!editing && line.card_message && (
            <p className="text-xs italic text-brand-700 mt-1 break-words">Lời chúc: {line.card_message}</p>
          )}
          <div className="text-sm font-bold text-brand-700 mt-1 tabular-nums">{formatVND(unitPrice)}</div>
        </div>
        <button
          type="button"
          aria-label={`Xóa ${name} khỏi giỏ`}
          onClick={() => removeLine(kind, id)}
          className="min-w-[44px] min-h-[44px] -mt-1 -mr-1 inline-flex items-center justify-center text-slate-400 hover:text-red-600 shrink-0"
        >
          <Trash2 className="w-4 h-4" aria-hidden="true" />
        </button>
      </div>

      <div className="sm:pl-[140px]">
        {conflict && (
          <p role="alert" className="mt-2 text-xs font-semibold text-red-700 flex items-start gap-1.5">
            <AlertTriangle className="w-4 h-4 shrink-0" aria-hidden="true" />
            Các dòng đang chọn cần {conflict.needed} "{conflict.name}" nhưng chỉ còn {conflict.available}. Giảm số lượng hoặc bỏ chọn bớt nhé.
          </p>
        )}
        {unavailable ? (
          <div className="mt-2 space-y-2">
            <p className="text-xs font-semibold text-amber-900 flex items-start gap-1.5">
              <AlertTriangle className="w-4 h-4 shrink-0" aria-hidden="true" />
              <span>
                {line.unavailable_items?.length ? `Đang hết: ${line.unavailable_items.join(', ')}.` : `${line.unavailable_reason}.`}{' '}
                <span className="font-normal">
                  {line.discontinued ? 'Bạn có thể tự thiết kế một hộp tương tự.' : 'Dòng này được giữ lại và đặt được ngay khi có hàng trở lại.'}
                </span>
              </span>
            </p>
            <Link
              to={kind === 'combos' ? `/builder?comboId=${line.combo_id}` : `/builder?editCartItem=${encodeURIComponent(id)}`}
              className={actionClass}
            >
              <RefreshCw className="w-3.5 h-3.5" aria-hidden="true" /> {kind === 'combos' ? 'Tự thiết kế hộp thay thế' : 'Đổi món này'}
            </Link>
          </div>
        ) : editing ? (
          <MessageEditor
            initial={line.card_message || ''}
            onCancel={() => setEditing(false)}
            onSave={(text) => (kind === 'combos' ? updateComboMessage(id, text) : updateCustomBox(id, { card_message: text }))}
          />
        ) : (
          <div className="mt-2 flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap gap-2">
              {kind === 'custom_boxes' && (
                <Link to={`/builder?editCartItem=${encodeURIComponent(id)}`} className={actionClass}>
                  <Pencil className="w-3.5 h-3.5" aria-hidden="true" /> Sửa hộp
                </Link>
              )}
              {canWriteMessage && (
                <button type="button" onClick={() => setEditing(true)} className={actionClass}>
                  <Mail className="w-3.5 h-3.5" aria-hidden="true" /> {line.card_message ? 'Sửa lời chúc' : 'Viết lời chúc'}
                </button>
              )}
            </div>
            <div className="ml-auto text-right">
              <QuantityStepper value={line.quantity} max={max} onChange={(q) => setQty(kind, id, q)} label={name} maxHint="Đã chọn hết số hàng còn lại" />
              {line.quantity >= max && (
                <div className="text-[11px] text-amber-700 font-medium mt-1">
                  Tối đa {max}{line.limiting_product_name ? ` (${line.limiting_product_name} sắp hết)` : ''}
                </div>
              )}
            </div>
          </div>
        )}
      </div>
    </li>
  );
}

export default function CartLines({ lines, isSelected, onToggle, onToggleAll, conflictFor }) {
  const buyable = lines.filter((l) => !l.line.unavailable);
  const allSelected = buyable.length > 0 && buyable.every((l) => isSelected(l.key));
  return (
    <section aria-label="Sản phẩm trong giỏ" className="bg-white rounded-2xl border border-slate-200 overflow-hidden">
      <label className="flex items-center gap-3 px-3 sm:px-4 min-h-[48px] border-b border-slate-100 bg-slate-50 text-sm font-semibold text-slate-800 cursor-pointer">
        <input type="checkbox" checked={allSelected} disabled={!buyable.length} onChange={() => onToggleAll(!allSelected)} className="w-5 h-5 accent-brand-600" />
        Chọn tất cả ({buyable.length})
      </label>
      <ul className="divide-y divide-slate-100">
        {lines.map((entry) => (
          <CartLine
            key={entry.key}
            entry={entry}
            selected={isSelected(entry.key)}
            onToggle={() => onToggle(entry.key)}
            conflict={isSelected(entry.key) ? conflictFor(entry) : null}
          />
        ))}
      </ul>
    </section>
  );
}
