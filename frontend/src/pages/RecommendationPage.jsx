import React, { useState } from 'react';
import { Link } from 'react-router-dom';
import { Sparkles, ShoppingBag } from 'lucide-react';
import api, { formatVND } from '../api/client';
import { useCart } from '../context/CartContext';
import ProductImage from '../components/ProductImage';

export default function RecommendationPage() {
  const [recipient, setRecipient] = useState('Người yêu');
  const [occasion, setOccasion] = useState('Sinh nhật');
  const [hobby, setHobby] = useState('Dễ thương');
  const [budgetMax, setBudgetMax] = useState(350000);
  const [result, setResult] = useState(null);
  const [loading, setLoading] = useState(false);
  const { addProduct, addCombo } = useCart();

  const handleSuggest = async (e) => {
    e.preventDefault();
    setLoading(true);
    try {
      const res = await api.post('/recommendations/suggest', {
        recipient,
        occasion,
        hobby,
        budget_max: Number(budgetMax),
      });
      setResult(res.data.data);
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="max-w-6xl mx-auto px-4 sm:px-6 py-6 sm:py-8">
      <div className="mb-6">
        <h1 className="text-2xl sm:text-3xl font-bold text-slate-900 flex items-center gap-2">
          <Sparkles className="w-6 h-6 sm:w-7 sm:h-7 text-amber-500 shrink-0" />
          <span>Gợi ý Quà Tặng Thông Minh</span>
        </h1>
        <p className="text-xs sm:text-sm text-slate-500 mt-1">
          Chọn 4 tiêu chí dưới đây để hệ thống lọc và đề xuất những món quà hoặc combo phù hợp nhất với ngân sách của bạn.
        </p>
      </div>

      <form
        onSubmit={handleSuggest}
        className="bg-white p-4 sm:p-6 rounded-2xl border border-slate-200 grid grid-cols-1 sm:grid-cols-2 md:grid-cols-5 gap-3 sm:gap-4 items-end mb-8"
      >
        <div>
          <label className="block text-xs font-semibold text-slate-600 mb-1">Người nhận</label>
          <select
            value={recipient}
            onChange={(e) => setRecipient(e.target.value)}
            className="w-full px-3 py-2.5 sm:py-2 rounded-xl border border-slate-300 text-base sm:text-sm bg-white"
          >
            {['Người yêu', 'Bạn bè', 'Người thân', 'Đồng nghiệp', 'Sinh viên'].map((x) => (
              <option key={x} value={x}>{x}</option>
            ))}
          </select>
        </div>
        <div>
          <label className="block text-xs font-semibold text-slate-600 mb-1">Dịp tặng quà</label>
          <select
            value={occasion}
            onChange={(e) => setOccasion(e.target.value)}
            className="w-full px-3 py-2.5 sm:py-2 rounded-xl border border-slate-300 text-base sm:text-sm bg-white"
          >
            {['Sinh nhật', 'Kỷ niệm', 'Tốt nghiệp', '8/3', '20/10', 'Valentine', 'Giáng sinh', 'Cảm ơn', 'Tân gia'].map((x) => (
              <option key={x} value={x}>{x}</option>
            ))}
          </select>
        </div>
        <div>
          <label className="block text-xs font-semibold text-slate-600 mb-1">Phong cách / Sở thích</label>
          <select
            value={hobby}
            onChange={(e) => setHobby(e.target.value)}
            className="w-full px-3 py-2.5 sm:py-2 rounded-xl border border-slate-300 text-base sm:text-sm bg-white"
          >
            {['Dễ thương', 'Ấm áp', 'Lãng mạn', 'Thư giãn', 'Tối giản', 'Vintage', 'Tinh tế'].map((x) => (
              <option key={x} value={x}>{x}</option>
            ))}
          </select>
        </div>
        <div>
          <label className="block text-xs font-semibold text-slate-600 mb-1">Ngân sách tối đa (VNĐ)</label>
          <input
            type="number"
            min={10000}
            step={10000}
            value={budgetMax}
            onChange={(e) => setBudgetMax(e.target.value)}
            className="w-full px-3 py-2.5 sm:py-2 rounded-xl border border-slate-300 text-base sm:text-sm"
          />
        </div>
        <button
          type="submit"
          disabled={loading}
          className="w-full py-2.5 px-4 rounded-xl bg-brand-600 text-white font-semibold text-sm hover:bg-brand-700 transition"
        >
          {loading ? 'Đang tìm...' : 'Tìm quà gợi ý'}
        </button>
      </form>

      {result && (
        <div>
          {result.hint ? (
            <div className="p-6 rounded-2xl bg-amber-50 border border-amber-200 text-amber-800 text-sm">
              {result.hint}
            </div>
          ) : (
            <div className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-4 gap-3 sm:gap-5">
              {result.suggestions.map((s) => (
                <div
                  key={`${s.kind}-${s.id}`}
                  className="bg-white rounded-2xl border border-slate-200 overflow-hidden flex flex-col hover:shadow-md transition"
                >
                  <div className="aspect-square bg-slate-50 overflow-hidden">
                    <ProductImage src={s.image_url} alt={s.name} className="w-full h-full object-cover" />
                  </div>
                  <div className="p-3 sm:p-4 flex-1 flex flex-col">
                    <div className="flex items-center justify-between text-[11px] sm:text-xs gap-1">
                      <span className="px-2 py-0.5 rounded-full bg-rose-50 text-brand-700 font-semibold truncate">
                        {s.category_name}
                      </span>
                      <span className="font-bold text-emerald-700 bg-emerald-50 px-2 py-0.5 rounded-full shrink-0">
                        Hợp {Math.min(99, Math.max(60, Math.round((Number(s.score || 10) / 110) * 100)))}%
                      </span>
                    </div>
                    {s.kind === 'product' ? (
                      <Link
                        to={`/products/${s.id}`}
                        className="font-semibold text-xs sm:text-sm text-slate-900 mt-1.5 line-clamp-2 hover:text-brand-600"
                      >
                        {s.name}
                      </Link>
                    ) : (
                      <h3 className="font-semibold text-xs sm:text-sm text-slate-900 mt-1.5 line-clamp-2">{s.name}</h3>
                    )}
                    <ul className="mt-1.5 space-y-0.5 text-[11px] text-emerald-700">
                      {(s.match_reasons || []).slice(0, 3).map((r, i) => (
                        <li key={i} className="truncate">• {r}</li>
                      ))}
                    </ul>
                    <div className="mt-auto pt-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                      <span className="font-extrabold text-sm sm:text-base text-brand-700">{formatVND(s.price)}</span>
                      <button
                        type="button"
                        onClick={() => (s.kind === 'combo' ? addCombo(s) : addProduct(s, 1))}
                        className="w-full sm:w-auto inline-flex items-center justify-center gap-1 px-3 py-2 sm:py-1.5 rounded-xl bg-brand-600 text-white text-xs font-semibold hover:bg-brand-700"
                      >
                        <ShoppingBag className="w-3.5 h-3.5" /> Thêm giỏ
                      </button>
                    </div>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
