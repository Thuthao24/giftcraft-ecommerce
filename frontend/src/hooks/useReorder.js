import { useNavigate } from 'react-router-dom';
import api from '../api/client';
import { useCart } from '../context/CartContext';

// Puts everything still on sale from an old order back into the cart; throws an Error ready to show
export function useReorder() {
  const navigate = useNavigate();
  const { refreshCart, showToast } = useCart();
  return async (orderId) => {
    let res;
    try {
      res = await api.post(`/orders/${orderId}/reorder`);
    } catch (err) {
      throw new Error(err.response?.data?.message || 'Chưa đưa được sản phẩm vào giỏ. Vui lòng thử lại.');
    }
    const { added_count: added, warnings = [] } = res.data.data;
    if (Number(added) === 0) throw new Error(res.data.message || 'Các món trong đơn này hiện không còn bán.');
    await refreshCart();
    if (warnings.length) showToast(warnings[0]);
    navigate('/cart');
  };
}
