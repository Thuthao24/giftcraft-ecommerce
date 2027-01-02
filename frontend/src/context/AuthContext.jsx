import React, { createContext, useContext, useState, useEffect } from 'react';
import api from '../api/client';

const AuthContext = createContext(null);

export function AuthProvider({ children }) {
  const [user, setUser] = useState(() => {
    try {
      const saved = localStorage.getItem('giftcraft_user');
      return saved ? JSON.parse(saved) : null;
    } catch {
      return null;
    }
  });
  const [loading, setLoading] = useState(() => Boolean(localStorage.getItem('giftcraft_token')) && !user);

  useEffect(() => {
    const token = localStorage.getItem('giftcraft_token');
    if (token) {
      // FIX-71: a saved profile is shown at once, then checked, because the role may have changed since
      setLoading(!user);
      api
        .get('/auth/me')
        .then((res) => {
          if (localStorage.getItem('giftcraft_token') !== token) return; // signed out or switched account meanwhile
          setUser(res.data.data);
          localStorage.setItem('giftcraft_user', JSON.stringify(res.data.data));
        })
        .catch((err) => {
          // Being rate limited or offline does not mean the session is invalid
          if (![401, 403].includes(err.response?.status) || localStorage.getItem('giftcraft_token') !== token) return;
          localStorage.removeItem('giftcraft_token');
          localStorage.removeItem('giftcraft_user');
          setUser(null);
        })
        .finally(() => setLoading(false));
    }
  }, []);

  useEffect(() => {
    const handleSessionExpired = () => {
      setUser(null);
      window.dispatchEvent(new Event('giftcraft:auth-logout'));
    };
    window.addEventListener('giftcraft:session-expired', handleSessionExpired);
    return () => window.removeEventListener('giftcraft:session-expired', handleSessionExpired);
  }, []);

  // Signing in, out or switching account in another tab also applies here
  useEffect(() => {
    const followOtherTab = (event) => {
      if (event.key !== null && event.key !== 'giftcraft_user') return;
      // A short wait lets the tab where the customer signed in take over the guest cart first
      setTimeout(() => {
        const saved = localStorage.getItem('giftcraft_user');
        if (!saved) window.dispatchEvent(new Event('giftcraft:session-expired'));
        else setUser(JSON.parse(saved));
      }, 500);
    };
    window.addEventListener('storage', followOtherTab);
    return () => window.removeEventListener('storage', followOtherTab);
  }, []);

  const persistSession = (u, token) => {
    localStorage.setItem('giftcraft_token', token);
    localStorage.setItem('giftcraft_user', JSON.stringify(u));
    setUser(u);
    return u;
  };

  const login = async (email, password) => {
    const res = await api.post('/auth/login', { email, password });
    const { user: u, token } = res.data.data;
    return persistSession(u, token);
  };

  const requestRegisterOtp = async (payload) => {
    const res = await api.post('/auth/register/request-otp', payload);
    return res.data;
  };

  const resendRegisterOtp = async (email) => {
    const res = await api.post('/auth/register/resend-otp', { email });
    return res.data;
  };

  const verifyRegisterOtp = async ({ email, otp_code }) => {
    const res = await api.post('/auth/register/verify-otp', { email, otp_code });
    const { user: u, token } = res.data.data;
    return persistSession(u, token);
  };

  const register = async (payload) => {
    const res = await api.post('/auth/register', payload);
    const { user: u, token } = res.data.data;
    return persistSession(u, token);
  };

  // Call server-side logout to revoke active JWT before clearing local session
  const logout = async () => {
    window.dispatchEvent(new Event('giftcraft:auth-logout'));
    try {
      if (localStorage.getItem('giftcraft_token')) {
        await api.post('/auth/logout');
      }
    } catch (_) {
      // Ignore network/already-expired errors when logging out locally
    } finally {
      localStorage.removeItem('giftcraft_token');
      localStorage.removeItem('giftcraft_user');
      setUser(null);
    }
  };

  const updateToken = (token) => {
    if (token) {
      localStorage.setItem('giftcraft_token', token);
    }
  };

  const refreshProfile = async () => {
    const res = await api.get('/auth/me');
    setUser(res.data.data);
    localStorage.setItem('giftcraft_user', JSON.stringify(res.data.data));
  };

  return (
    <AuthContext.Provider
      value={{
        user,
        loading,
        login,
        register,
        requestRegisterOtp,
        resendRegisterOtp,
        verifyRegisterOtp,
        logout,
        updateToken,
        refreshProfile,
      }}
    >
      {children}
    </AuthContext.Provider>
  );
}

export const useAuth = () => useContext(AuthContext);
