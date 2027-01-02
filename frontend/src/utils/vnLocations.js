// Vietnam has 34 provinces and two levels only (province, ward/commune) since 01/07/2025.
// HCMC_WARDS and the delivery rules below mirror backend/src/utils/deliveryAreas.js; a backend test compares them.
export const HCMC = 'TP. Hồ Chí Minh';

// [current name, old provinces merged into it]
const PROVINCES = [
  [HCMC, ['Bình Dương', 'Bà Rịa - Vũng Tàu']],
  ['Hà Nội', []],
  ['Đà Nẵng', ['Quảng Nam']],
  ['Hải Phòng', ['Hải Dương']],
  ['Cần Thơ', ['Sóc Trăng', 'Hậu Giang']],
  ['Huế', ['Thừa Thiên Huế']],
  ['An Giang', ['Kiên Giang']],
  ['Bắc Ninh', ['Bắc Giang']],
  ['Cà Mau', ['Bạc Liêu']],
  ['Cao Bằng', []],
  ['Đắk Lắk', ['Phú Yên']],
  ['Điện Biên', []],
  ['Đồng Nai', ['Bình Phước']],
  ['Đồng Tháp', ['Tiền Giang']],
  ['Gia Lai', ['Bình Định']],
  ['Hà Tĩnh', []],
  ['Hưng Yên', ['Thái Bình']],
  ['Khánh Hòa', ['Ninh Thuận']],
  ['Lai Châu', []],
  ['Lâm Đồng', ['Đắk Nông', 'Bình Thuận']],
  ['Lạng Sơn', []],
  ['Lào Cai', ['Yên Bái']],
  ['Nghệ An', []],
  ['Ninh Bình', ['Hà Nam', 'Nam Định']],
  ['Phú Thọ', ['Vĩnh Phúc', 'Hòa Bình']],
  ['Quảng Ngãi', ['Kon Tum']],
  ['Quảng Ninh', []],
  ['Quảng Trị', ['Quảng Bình']],
  ['Sơn La', []],
  ['Tây Ninh', ['Long An']],
  ['Thái Nguyên', ['Bắc Kạn']],
  ['Thanh Hóa', []],
  ['Tuyên Quang', ['Hà Giang']],
  ['Vĩnh Long', ['Bến Tre', 'Trà Vinh']],
];

export const VN_PROVINCES = PROVINCES.map(([name]) => name);
export const PROVINCE_OPTIONS = PROVINCES.map(([name, merged]) => ({
  value: name,
  label: merged.length && name !== 'Huế' ? `${name} (gồm ${merged.join(', ')} cũ)` : name,
}));
const CURRENT_NAME = new Map(PROVINCES.flatMap(([name, merged]) => [name, ...merged].map((n) => [n.toLowerCase(), name])));

/** Current province for an old or current name; unknown names are returned unchanged. */
export const currentProvince = (name) => CURRENT_NAME.get(String(name || '').trim().toLowerCase()) || name;

const wards = (prefix, text) => text.split(',').map((name) => `${prefix} ${name.trim()}`);

export const HCMC_WARDS = {
  core: [
    ...wards(
      'Phường',
      `Sài Gòn, Tân Định, Bến Thành, Cầu Ông Lãnh, Bàn Cờ, Xuân Hòa, Nhiêu Lộc, Xóm Chiếu, Khánh Hội, Vĩnh Hội,
       Chợ Quán, An Đông, Chợ Lớn, Bình Tây, Bình Tiên, Bình Phú, Phú Lâm, Tân Thuận, Phú Thuận, Tân Mỹ, Tân Hưng,
       Chánh Hưng, Phú Định, Bình Đông, Diên Hồng, Vườn Lài, Hòa Hưng, Minh Phụng, Bình Thới, Hòa Bình, Phú Thọ,
       Đông Hưng Thuận, Trung Mỹ Tây, Tân Thới Hiệp, Thới An, An Phú Đông, An Lạc, Tân Tạo, Bình Tân, Bình Trị Đông,
       Bình Hưng Hòa, Gia Định, Bình Thạnh, Bình Lợi Trung, Thạnh Mỹ Tây, Bình Quới, Hạnh Thông, An Nhơn, Gò Vấp,
       An Hội Đông, Thông Tây Hội, An Hội Tây, Đức Nhuận, Cầu Kiệu, Phú Nhuận, Tân Sơn Hòa, Tân Sơn Nhất, Tân Hòa,
       Bảy Hiền, Tân Bình, Tân Sơn, Tây Thạnh, Tân Sơn Nhì, Phú Thọ Hòa, Tân Phú, Phú Thạnh, Hiệp Bình, Thủ Đức,
       Tam Bình, Linh Xuân, Tăng Nhơn Phú, Long Bình, Long Phước, Long Trường, Cát Lái, Bình Trưng, Phước Long,
       An Khánh`
    ),
    ...wards(
      'Xã',
      `Vĩnh Lộc, Tân Vĩnh Lộc, Bình Lợi, Tân Nhựt, Bình Chánh, Hưng Long, Bình Hưng, Bình Khánh, An Thới Đông, Cần Giờ,
       Thạnh An, Củ Chi, Tân An Hội, Thái Mỹ, An Nhơn Tây, Nhuận Đức, Phú Hòa Đông, Bình Mỹ, Đông Thạnh, Hóc Môn,
       Xuân Thới Sơn, Bà Điểm, Nhà Bè, Hiệp Phước`
    ),
  ],
  'Bình Dương': [
    ...wards(
      'Phường',
      `Đông Hòa, Dĩ An, Tân Đông Hiệp, An Phú, Bình Hòa, Lái Thiêu, Thuận An, Thuận Giao, Thủ Dầu Một, Phú Lợi,
       Chánh Hiệp, Bình Dương, Hòa Lợi, Phú An, Tây Nam, Long Nguyên, Bến Cát, Chánh Phú Hòa, Vĩnh Tân, Bình Cơ,
       Tân Uyên, Tân Hiệp, Tân Khánh, Thới Hòa`
    ),
    ...wards(
      'Xã',
      `Thường Tân, Bắc Tân Uyên, Phú Giáo, Phước Hòa, Phước Thành, An Long, Trừ Văn Thố, Bàu Bàng, Long Hòa, Thanh An,
       Dầu Tiếng, Minh Thạnh`
    ),
  ],
  'Bà Rịa - Vũng Tàu': [
    ...wards(
      'Phường',
      `Vũng Tàu, Tam Thắng, Rạch Dừa, Phước Thắng, Bà Rịa, Long Hương, Tam Long, Phú Mỹ, Tân Thành, Tân Phước, Tân Hải`
    ),
    ...wards(
      'Xã',
      `Châu Pha, Long Hải, Long Điền, Phước Hải, Đất Đỏ, Nghĩa Thành, Ngãi Giao, Kim Long, Châu Đức, Bình Giã, Xuân Sơn,
       Hồ Tràm, Xuyên Mộc, Hòa Hội, Bàu Lâm, Hòa Hiệp, Bình Châu, Long Sơn`
    ),
    'Đặc khu Côn Đảo',
  ],
};

const key = (value) => String(value || '').normalize('NFC').trim().toLowerCase().replace(/\s+/g, ' ');

export function isHcmc(province) {
  const clean = key(province);
  return clean.includes('hồ chí minh') || ['ho chi minh', 'tp.hcm', 'tphcm', 'hcm'].includes(clean);
}

const areaOfWard = new Map(Object.entries(HCMC_WARDS).flatMap(([area, list]) => list.map((ward) => [key(ward), area])));

const AREA_LABEL = { core: 'Khu vực TP.HCM trước đây', 'Bình Dương': 'Bình Dương cũ', 'Bà Rịa - Vũng Tàu': 'Bà Rịa - Vũng Tàu cũ' };

// Name first, so typing "Bến" on a keyboard jumps to "Bến Thành (phường)"
export const HCMC_WARD_GROUPS = Object.entries(HCMC_WARDS).map(([area, list]) => ({
  label: AREA_LABEL[area],
  options: list
    .map((ward) => {
      const [, kind, name] = ward.match(/^(Phường|Xã|Đặc khu) (.+)$/);
      return { value: ward, label: `${name} (${kind.toLowerCase()})` };
    })
    .sort((a, b) => a.label.localeCompare(b.label, 'vi')),
}));

// Same list as backend/src/utils/deliveryAreas.js: old districts outside the former TP.HCM (a test compares the results)
const OLD_OUTER_DISTRICTS = new Set(
  ('thủ dầu một, dĩ an, thuận an, bến cát, tân uyên, bắc tân uyên, bàu bàng, dầu tiếng, phú giáo, ' +
    'vũng tàu, bà rịa, phú mỹ, tân thành, châu đức, long điền, đất đỏ, long đất, xuyên mộc, côn đảo').split(', ')
);
const bareDistrict = (value) => key(value).replace(/^(thành phố|thị xã|quận|huyện|tp\.?|tx\.?|h\.|q\.)\s*/, '');

const isOldInnerDistrict = (district) =>
  /^(quận|q\.)/.test(key(district)) || ['bình chánh', 'cần giờ', 'củ chi', 'hóc môn', 'nhà bè', 'thủ đức'].includes(bareDistrict(district));

/** Price zone: 'Ho Chi Minh' is the inner city; the old Bình Dương and Vũng Tàu wards are priced like another province. */
export function deliveryHubOf({ province, ward, district }) {
  if (isHcmc(province)) {
    if (district && OLD_OUTER_DISTRICTS.has(bareDistrict(district))) return 'Tinh khac';
    if (district && isOldInnerDistrict(district)) return 'Ho Chi Minh';
    const area = ward ? areaOfWard.get(key(ward)) : 'core';
    return !area || area === 'core' ? 'Ho Chi Minh' : 'Tinh khac';
  }
  return ['hà nội', 'ha noi'].includes(key(province)) ? 'Ha Noi' : 'Tinh khac';
}

/** Too far for the 2–4 hour delivery; the list comes from the shop settings. */
export function isExpressExcluded({ ward, district }, excludedAreas) {
  const areas = excludedAreas || [];
  const excluded = new Set(areas.map(key));
  const excludedDistricts = new Set(areas.filter((place) => bareDistrict(place) !== key(place)).map(bareDistrict));
  return Boolean(ward && excluded.has(key(ward))) || Boolean(district && (excluded.has(key(district)) || excludedDistricts.has(bareDistrict(district))));
}

export function hubToDefaultProvince(hub) {
  if (hub === 'Ho Chi Minh') return HCMC;
  if (hub === 'Ha Noi') return 'Hà Nội';
  return '';
}

/** Splits the single-line address of older profiles into the form's fields. */
export function parseStructuredAddress(rawAddress) {
  const parts = String(rawAddress || '')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
  if (parts.length < 3) return { province: '', district: '', ward: '', street: String(rawAddress || '').trim() };
  const last = parts[parts.length - 1];
  const province = isHcmc(last) ? HCMC : VN_PROVINCES.find((p) => key(p) === key(last)) || last;
  const area = parts[parts.length - 2];
  const isWard = isHcmc(province) ? areaOfWard.has(key(area)) : /^(phường|xã|đặc khu) /i.test(area);
  return { province, district: isWard ? '' : area, ward: isWard ? area : '', street: parts.slice(0, -2).join(', ') };
}

export const isKnownProvince = (name) => CURRENT_NAME.has(key(name));

/** "12 Nguyễn Huệ, Phường Sài Gòn, TP. Hồ Chí Minh" */
export const addressLine = (a) => [a.street, a.ward, a.district, a.province].filter(Boolean).join(', ');
