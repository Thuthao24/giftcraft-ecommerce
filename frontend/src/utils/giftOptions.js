export const RECIPIENTS = ['Người yêu', 'Bạn bè', 'Người thân', 'Đồng nghiệp', 'Sinh viên'];
export const OCCASIONS = ['Sinh nhật', 'Kỷ niệm', 'Valentine', '8/3', '20/10', 'Giáng sinh', 'Tốt nghiệp', 'Cảm ơn', 'Tân gia'];
export const HOBBIES = ['Dễ thương', 'Ấm áp', 'Lãng mạn', 'Thư giãn', 'Tối giản', 'Vintage', 'Tinh tế'];

// Budget ranges shared by the shop, combo and recommendation pages
export const PRICE_RANGES = [
  { key: '0-100000', label: 'Dưới 100k', min: 0, max: 100000 },
  { key: '100000-200000', label: '100k – 200k', min: 100000, max: 200000 },
  { key: '200000-400000', label: '200k – 400k', min: 200000, max: 400000 },
  { key: '400000-', label: 'Trên 400k', min: 400000, max: null },
];

export const findPriceRange = (key) => PRICE_RANGES.find((r) => r.key === key) || null;
