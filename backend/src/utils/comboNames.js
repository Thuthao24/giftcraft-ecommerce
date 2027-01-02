// FIX-53: customers should read what a ready-made box is for, not "Combo Quà Tặng GiftCraft #7"
const LEGACY_COMBO_NAME = /^Combo Quà Tặng GiftCraft #\d+$/;

const splitTags = (value) => String(value || '').split(',').map((t) => t.trim()).filter(Boolean);

/** "Hộp quà Sinh nhật – Gấu bông Teddy"; adds the next item when that name is already taken. */
function buildComboName({ id = 0, occasions = '', itemNames = [] }, taken = new Set()) {
  const tags = splitTags(occasions);
  const occasion = tags.length ? tags[Number(id) % tags.length] : '';
  const prefix = `Hộp quà ${occasion}`.trim();
  const candidates = itemNames.map((_, i) => `${prefix} – ${itemNames.slice(0, i + 1).join(' & ')}`);
  const name = (candidates.find((c) => !taken.has(c)) || `${prefix} ${id}`).slice(0, 180);
  taken.add(name);
  return name;
}

module.exports = { LEGACY_COMBO_NAME, buildComboName };
