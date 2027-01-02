import { useEffect, useState } from 'react';
import api from '../api/client';

// Used until the server answers; the server checks every order again with the live values
const DEFAULTS = { delivery_max_days: 60, confirm_alert_hours: 4, express_excluded_areas: [] };

export function useShopSettings() {
  const [settings, setSettings] = useState(DEFAULTS);
  useEffect(() => {
    let current = true;
    api.get('/settings').then((r) => current && setSettings({ ...DEFAULTS, ...r.data.data })).catch(() => {});
    return () => {
      current = false;
    };
  }, []);
  return settings;
}
