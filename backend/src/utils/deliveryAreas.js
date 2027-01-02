// FIX-40: since 01/07/2025 Vietnam has 34 provinces and two levels only (no districts).
// The new TP.HCM also covers the old Bình Dương and Bà Rịa – Vũng Tàu, which are far outside the shop's own delivery area,
// so the delivery price depends on the ward, not only on the province.
// frontend/src/utils/vnLocations.js holds the same list for the address form (a test compares the two).
const HCMC = 'TP. Hồ Chí Minh';

const words = (text) => text.split(',').map((w) => w.trim());
const withPrefix = (prefix, text) => words(text).map((name) => `${prefix} ${name}`);

const HCMC_WARDS = {
  // Old TP.HCM: priced as inner city
  core: [
    ...withPrefix(
      'Phường',
      `Sài Gòn, Tân Định, Bến Thành, Cầu Ông Lãnh, Bàn Cờ, Xuân Hòa, Nhiêu Lộc, Xóm Chiếu, Khánh Hội, Vĩnh Hội, Chợ Quán,
       An Đông, Chợ Lớn, Bình Tây, Bình Tiên, Bình Phú, Phú Lâm, Tân Thuận, Phú Thuận, Tân Mỹ, Tân Hưng, Chánh Hưng, Phú Định,
       Bình Đông, Diên Hồng, Vườn Lài, Hòa Hưng, Minh Phụng, Bình Thới, Hòa Bình, Phú Thọ, Đông Hưng Thuận, Trung Mỹ Tây,
       Tân Thới Hiệp, Thới An, An Phú Đông, An Lạc, Tân Tạo, Bình Tân, Bình Trị Đông, Bình Hưng Hòa, Gia Định, Bình Thạnh,
       Bình Lợi Trung, Thạnh Mỹ Tây, Bình Quới, Hạnh Thông, An Nhơn, Gò Vấp, An Hội Đông, Thông Tây Hội, An Hội Tây, Đức Nhuận,
       Cầu Kiệu, Phú Nhuận, Tân Sơn Hòa, Tân Sơn Nhất, Tân Hòa, Bảy Hiền, Tân Bình, Tân Sơn, Tây Thạnh, Tân Sơn Nhì, Phú Thọ Hòa,
       Tân Phú, Phú Thạnh, Hiệp Bình, Thủ Đức, Tam Bình, Linh Xuân, Tăng Nhơn Phú, Long Bình, Long Phước, Long Trường, Cát Lái,
       Bình Trưng, Phước Long, An Khánh`
    ),
    ...withPrefix(
      'Xã',
      `Vĩnh Lộc, Tân Vĩnh Lộc, Bình Lợi, Tân Nhựt, Bình Chánh, Hưng Long, Bình Hưng, Bình Khánh, An Thới Đông, Cần Giờ, Thạnh An,
       Củ Chi, Tân An Hội, Thái Mỹ, An Nhơn Tây, Nhuận Đức, Phú Hòa Đông, Bình Mỹ, Đông Thạnh, Hóc Môn, Xuân Thới Sơn, Bà Điểm,
       Nhà Bè, Hiệp Phước`
    ),
  ],
  'Bình Dương': [
    ...withPrefix(
      'Phường',
      `Đông Hòa, Dĩ An, Tân Đông Hiệp, An Phú, Bình Hòa, Lái Thiêu, Thuận An, Thuận Giao, Thủ Dầu Một, Phú Lợi, Chánh Hiệp,
       Bình Dương, Hòa Lợi, Phú An, Tây Nam, Long Nguyên, Bến Cát, Chánh Phú Hòa, Vĩnh Tân, Bình Cơ, Tân Uyên, Tân Hiệp,
       Tân Khánh, Thới Hòa`
    ),
    ...withPrefix(
      'Xã',
      `Thường Tân, Bắc Tân Uyên, Phú Giáo, Phước Hòa, Phước Thành, An Long, Trừ Văn Thố, Bàu Bàng, Long Hòa, Thanh An, Dầu Tiếng,
       Minh Thạnh`
    ),
  ],
  'Bà Rịa - Vũng Tàu': [
    ...withPrefix(
      'Phường',
      'Vũng Tàu, Tam Thắng, Rạch Dừa, Phước Thắng, Bà Rịa, Long Hương, Tam Long, Phú Mỹ, Tân Thành, Tân Phước, Tân Hải'
    ),
    ...withPrefix(
      'Xã',
      `Châu Pha, Long Hải, Long Điền, Phước Hải, Đất Đỏ, Nghĩa Thành, Ngãi Giao, Kim Long, Châu Đức, Bình Giã, Xuân Sơn, Hồ Tràm,
       Xuyên Mộc, Hòa Hội, Bàu Lâm, Hòa Hiệp, Bình Châu, Long Sơn`
    ),
    'Đặc khu Côn Đảo',
  ],
};

// Too far for a 2–4 hour delivery. The admin can change this list in the delivery settings.
const DEFAULT_EXPRESS_EXCLUDED = [
  ...withPrefix('Xã', 'Bình Khánh, An Thới Đông, Cần Giờ, Thạnh An, Củ Chi, Tân An Hội, Thái Mỹ, An Nhơn Tây, Nhuận Đức, Phú Hòa Đông, Bình Mỹ'),
  'Huyện Cần Giờ',
  'Huyện Củ Chi',
];

const key = (value) => String(value || '').normalize('NFC').trim().toLowerCase().replace(/\s+/g, ' ');
const bare = (value) => key(value).replace(/^(phường|xã|đặc khu|thị trấn|p\.|x\.)\s*/, '');
const isHcmc = (province) => {
  const clean = key(province);
  return clean.includes('hồ chí minh') || ['ho chi minh', 'tp.hcm', 'tphcm', 'hcm'].includes(clean);
};

const wardIndex = new Map();
for (const [area, wards] of Object.entries(HCMC_WARDS)) {
  for (const ward of wards) wardIndex.set(key(ward), { area, ward });
}

/** Official name and old area of a TP.HCM ward; the "Phường/Xã" prefix may be missing when the name is unambiguous. */
function findHcmcWard(input) {
  const exact = wardIndex.get(key(input));
  if (exact) return exact;
  const matches = [...wardIndex.values()].filter((w) => bare(w.ward) === bare(input));
  return matches.length === 1 ? matches[0] : null;
}

// FIX-67: addresses saved before 01/07/2025 name a district instead of a new ward. These are outside the old TP.HCM.
const OLD_OUTER_DISTRICTS = {
  'Bình Dương': words('Bình Dương, Thủ Dầu Một, Dĩ An, Thuận An, Bến Cát, Tân Uyên, Bắc Tân Uyên, Bàu Bàng, Dầu Tiếng, Phú Giáo'),
  'Bà Rịa - Vũng Tàu': words('Bà Rịa, Vũng Tàu, Phú Mỹ, Tân Thành, Long Hải, Châu Đức, Long Điền, Đất Đỏ, Long Đất, Xuyên Mộc, Côn Đảo'),
};
const bareDistrict = (value) => key(value).replace(/^(thành phố|thị xã|quận|huyện|đặc khu|tp\.?|tx\.?|h\.|q\.)\s*/, '');
const areaOfOldDistrict = (district) => {
  const clean = key(district);
  const stripped = bareDistrict(district);
  if (!clean) return undefined;
  return Object.keys(OLD_OUTER_DISTRICTS).find((area) =>
    OLD_OUTER_DISTRICTS[area].some((name) => {
      const target = key(name);
      return stripped === target || clean.includes(target);
    })
  );
};

// Ward names repeat across the old provinces, so an old TP.HCM district settles it
const isOldInnerDistrict = (district) =>
  /^(quận|q\.)/.test(key(district)) || ['bình chánh', 'cần giờ', 'củ chi', 'hóc môn', 'nhà bè', 'thủ đức'].includes(bareDistrict(district));

/** Hub name used for pricing: 'Ho Chi Minh' is the inner-city zone, anything else is priced as another province. */
function resolveDeliveryHub({ province, ward, district }) {
  if (!isHcmc(province)) return String(province || '').trim();
  const area = (district && (areaOfOldDistrict(district) || (isOldInnerDistrict(district) && 'core'))) || (ward && findHcmcWard(ward)?.area) || 'core';
  return area === 'core' ? 'Ho Chi Minh' : `${area} (cũ), ${HCMC}`;
}

function isExpressExcluded({ ward, district }, excludedList) {
  const excludedKeys = new Set(excludedList.map(key));
  const excludedBareWards = new Set(excludedList.map(bare).filter(Boolean));
  const excludedBareDistricts = new Set(excludedList.map(bareDistrict).filter(Boolean));
  const isWordName = (v) => Boolean(v) && !/^\d+$/.test(v);

  const wardMatched = Boolean(
    ward && (excludedKeys.has(key(ward)) || excludedBareWards.has(bare(ward)) || (isWordName(bare(ward)) && excludedBareDistricts.has(bare(ward))))
  );
  const districtMatched = Boolean(
    district &&
      (excludedKeys.has(key(district)) ||
        excludedBareDistricts.has(bareDistrict(district)) ||
        (isWordName(bareDistrict(district)) && excludedBareWards.has(bareDistrict(district))))
  );
  return wardMatched || districtMatched;
}

module.exports = { HCMC, HCMC_WARDS, DEFAULT_EXPRESS_EXCLUDED, isHcmc, findHcmcWard, resolveDeliveryHub, isExpressExcluded };
