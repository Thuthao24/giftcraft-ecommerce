import React, { Suspense, lazy, useEffect } from 'react';
import { BrowserRouter, Routes, Route, Navigate, useLocation } from 'react-router-dom';
import { AuthProvider, useAuth } from './context/AuthContext';
import { CartProvider } from './context/CartContext';
import Navbar from './components/Navbar';
import Footer from './components/Footer';
import ErrorBoundary from './components/ErrorBoundary';
import ServerWakeNotice from './components/ServerWakeNotice';
import HomePage from './pages/HomePage';
import ProductsPage from './pages/ProductsPage';

const CombosPage = lazy(() => import('./pages/CombosPage'));
const ProductDetailPage = lazy(() => import('./pages/ProductDetailPage'));
const GiftBoxBuilderPage = lazy(() => import('./pages/GiftBoxBuilderPage'));
const RecommendationPage = lazy(() => import('./pages/RecommendationPage'));
const CartCheckoutPage = lazy(() => import('./pages/CartCheckoutPage'));
const PaymentResultPage = lazy(() => import('./pages/PaymentResultPage'));
const VnpaySandboxPage = lazy(() => import('./pages/VnpaySandboxPage'));
const OrdersPage = lazy(() => import('./pages/OrdersPage'));
const AuthPage = lazy(() => import('./pages/ProfileAuthPages').then((m) => ({ default: m.AuthPage })));
const ProfilePage = lazy(() => import('./pages/ProfileAuthPages').then((m) => ({ default: m.ProfilePage })));
const PolicyPage = lazy(() => import('./pages/PolicyPage'));
const AdminDashboardPage = lazy(() => import('./pages/AdminDashboardPage'));

function PageLoader() {
  return (
    <div className="min-h-[50vh] flex flex-col items-center justify-center gap-3 text-slate-500">
      <div className="w-9 h-9 rounded-full border-4 border-rose-200 border-t-rose-600 animate-spin" />
      <p className="text-sm font-medium">Đang tải nội dung...</p>
    </div>
  );
}

function AdminRoute({ children }) {
  const { user } = useAuth();
  const location = useLocation();
  if (!user || user.role !== 'admin') {
    return (
      <Navigate
        to="/auth"
        replace
        state={{
          from: location.pathname + location.search,
          reason: 'Vui lòng đăng nhập bằng tài khoản Quản trị viên để truy cập trang này.',
        }}
      />
    );
  }
  return children;
}

function AuthRoute({ children, reason = 'Vui lòng đăng nhập để tiếp tục. Nếu chưa có tài khoản, hãy đăng ký ngay tại đây.' }) {
  const { user } = useAuth();
  const location = useLocation();
  if (!user) {
    return (
      <Navigate
        to="/auth"
        replace
        state={{
          from: location.pathname + location.search,
          reason,
        }}
      />
    );
  }
  return children;
}

function CustomerOnlyRoute({ children, adminRedirect = '/admin', requireLogin = false, reason }) {
  const { user } = useAuth();
  const location = useLocation();
  if (user?.role === 'admin') {
    return <Navigate to={adminRedirect} replace />;
  }
  if (requireLogin && !user) {
    return (
      <Navigate
        to="/auth"
        replace
        state={{
          from: location.pathname + location.search,
          reason: reason || 'Vui lòng đăng nhập để tiếp tục. Nếu chưa có tài khoản, hãy đăng ký ngay tại đây.',
        }}
      />
    );
  }
  return children;
}

function AppShell() {
  const location = useLocation();
  const isBuilder = location.pathname === '/builder';

  useEffect(() => {
    window.scrollTo({ top: 0, left: 0, behavior: 'auto' });
  }, [location.pathname]);

  return (
    <div
      className={`min-h-screen flex flex-col overflow-x-hidden ${
        isBuilder ? 'pb-36 md:pb-20 lg:pb-0' : 'pb-20 md:pb-0'
      }`}
    >
      <Navbar />
      <main className="flex-1">
        <Suspense fallback={<PageLoader />}>
          <Routes>
          <Route path="/" element={<CustomerOnlyRoute><HomePage /></CustomerOnlyRoute>} />
          <Route path="/combos" element={<CustomerOnlyRoute><CombosPage /></CustomerOnlyRoute>} />
          <Route path="/products" element={<CustomerOnlyRoute><ProductsPage /></CustomerOnlyRoute>} />
          <Route path="/products/:id" element={<CustomerOnlyRoute><ProductDetailPage /></CustomerOnlyRoute>} />
          <Route path="/builder" element={<CustomerOnlyRoute><GiftBoxBuilderPage /></CustomerOnlyRoute>} />
          <Route path="/recommend" element={<CustomerOnlyRoute><RecommendationPage /></CustomerOnlyRoute>} />
          <Route
            path="/cart"
            element={
              <CustomerOnlyRoute
                requireLogin
                adminRedirect="/admin?tab=orders"
                reason="Vui lòng đăng nhập để xem giỏ hàng và đặt mua. Nếu chưa có tài khoản, hãy chọn tab Đăng ký ngay tại đây."
              >
                <CartCheckoutPage />
              </CustomerOnlyRoute>
            }
          />
          <Route path="/vnpay-sandbox" element={<VnpaySandboxPage />} />
          <Route path="/payment-result" element={<PaymentResultPage />} />
          <Route
            path="/orders"
            element={
              <CustomerOnlyRoute requireLogin adminRedirect="/admin?tab=orders">
                <OrdersPage />
              </CustomerOnlyRoute>
            }
          />
          <Route path="/profile" element={<AuthRoute><ProfilePage /></AuthRoute>} />
          <Route path="/auth" element={<AuthPage />} />
          <Route path="/policy/:slug" element={<PolicyPage />} />
          <Route path="/admin" element={<AdminRoute><AdminDashboardPage /></AdminRoute>} />
        </Routes>
        </Suspense>
      </main>
      <Footer />
      <ServerWakeNotice />
    </div>
  );
}

export default function App() {
  return (
    <ErrorBoundary>
      <AuthProvider>
        <BrowserRouter>
          <CartProvider>
            <AppShell />
          </CartProvider>
        </BrowserRouter>
      </AuthProvider>
    </ErrorBoundary>
  );
}
