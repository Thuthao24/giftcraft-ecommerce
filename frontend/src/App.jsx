import React, { Suspense, lazy, useEffect } from 'react';
import { BrowserRouter, Routes, Route, Navigate, Link, useLocation } from 'react-router-dom';
import { AuthProvider, useAuth } from './context/AuthContext';
import { CartProvider } from './context/CartContext';
import Navbar from './components/Navbar';
import Footer from './components/Footer';
import SupportFloatingButton from './components/SupportFloatingButton';
import ErrorBoundary from './components/ErrorBoundary';
import ServerWakeNotice from './components/ServerWakeNotice';
import { isShopAccount, isStoreView } from './utils/adminNav';
import HomePage from './pages/HomePage';
import ProductsPage from './pages/ProductsPage';

const CombosPage = lazy(() => import('./pages/CombosPage'));
const ComboDetailPage = lazy(() => import('./pages/ComboDetailPage'));
const OrderSuccessPage = lazy(() => import('./pages/OrderSuccessPage'));
const ProductDetailPage = lazy(() => import('./pages/ProductDetailPage'));
const GiftBoxBuilderPage = lazy(() => import('./pages/GiftBoxBuilderPage'));
const RecommendationPage = lazy(() => import('./pages/RecommendationPage'));
const CartCheckoutPage = lazy(() => import('./pages/CartCheckoutPage'));
const PaymentResultPage = lazy(() => import('./pages/PaymentResultPage'));
const VnpaySandboxPage = lazy(() => import('./pages/VnpaySandboxPage'));
const OrdersPage = lazy(() => import('./pages/OrdersPage'));
const AuthPage = lazy(() => import('./pages/ProfileAuthPages').then((m) => ({ default: m.AuthPage })));
const ProfilePage = lazy(() => import('./pages/ProfilePage'));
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

function NotFoundPage() {
  return (
    <div className="min-h-[60vh] flex items-center justify-center px-4 py-12">
      <div className="max-w-md w-full bg-white rounded-2xl border border-slate-200 p-8 text-center space-y-4 shadow-sm">
        <div className="text-5xl font-black text-brand-600 tracking-tight">404</div>
        <h1 className="text-xl font-bold text-slate-900">Không tìm thấy trang này</h1>
        <p className="text-sm text-slate-600">
          Đường dẫn có thể đã thay đổi hoặc không còn tồn tại. Bạn có thể quay về trang chủ để tiếp tục chọn quà nhé.
        </p>
        <div className="pt-2">
          <Link
            to="/"
            className="inline-flex items-center justify-center min-h-[44px] px-6 py-2.5 rounded-xl bg-brand-600 hover:bg-brand-700 text-white text-sm font-semibold transition-colors"
          >
            Về trang chủ
          </Link>
        </div>
      </div>
    </div>
  );
}

function AdminRoute({ children }) {
  const { user, loading } = useAuth();
  const location = useLocation();
  if (loading) return <PageLoader />;
  if (!isShopAccount(user)) {
    return (
      <Navigate
        to="/auth"
        replace
        state={{
          from: location.pathname + location.search,
          reason: 'Vui lòng đăng nhập bằng tài khoản quản trị hoặc nhân viên để truy cập trang này.',
        }}
      />
    );
  }
  return children;
}

function AuthRoute({ children, reason = 'Vui lòng đăng nhập để tiếp tục. Nếu chưa có tài khoản, hãy đăng ký ngay tại đây.' }) {
  const { user, loading } = useAuth();
  const location = useLocation();
  if (loading) return <PageLoader />;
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

function CustomerOnlyRoute({ children, adminRedirect = '/admin', requireLogin = false, browsable = false, reason }) {
  const { user, loading } = useAuth();
  const location = useLocation();
  if (loading) return <PageLoader />;
  // FIX-29: "Xem cửa hàng" lets the shop team browse the storefront in its own tab
  if (isShopAccount(user) && !(browsable && isStoreView())) {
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
    window.scrollTo(0, 0);
  }, [location.pathname]);

  return (
    <div
      className={`min-h-screen flex flex-col overflow-x-clip ${
        isBuilder ? 'pb-36 md:pb-20 lg:pb-0' : 'pb-20 md:pb-0'
      }`}
    >
      <a
        href="#main-content"
        className="sr-only focus:not-sr-only focus:fixed focus:top-2 focus:left-2 focus:z-[90] focus:px-4 focus:py-3 focus:rounded-xl focus:bg-slate-900 focus:text-white focus:text-sm focus:font-semibold"
      >
        Chuyển tới nội dung chính
      </a>
      <Navbar />
      <main id="main-content" tabIndex={-1} className="flex-1 focus:outline-none">
        <Suspense fallback={<PageLoader />}>
          <Routes>
          <Route path="/" element={<CustomerOnlyRoute browsable><HomePage /></CustomerOnlyRoute>} />
          <Route path="/combos" element={<CustomerOnlyRoute browsable><CombosPage /></CustomerOnlyRoute>} />
          <Route path="/combos/:id" element={<CustomerOnlyRoute browsable><ComboDetailPage /></CustomerOnlyRoute>} />
          <Route path="/products" element={<CustomerOnlyRoute browsable><ProductsPage /></CustomerOnlyRoute>} />
          <Route path="/products/:id" element={<CustomerOnlyRoute browsable><ProductDetailPage /></CustomerOnlyRoute>} />
          <Route path="/builder" element={<CustomerOnlyRoute browsable><GiftBoxBuilderPage /></CustomerOnlyRoute>} />
          <Route path="/recommend" element={<CustomerOnlyRoute browsable><RecommendationPage /></CustomerOnlyRoute>} />
          <Route
            path="/cart"
            element={
              <CustomerOnlyRoute adminRedirect="/admin?tab=orders">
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
          <Route
            path="/order-success/:id"
            element={
              <CustomerOnlyRoute requireLogin adminRedirect="/admin?tab=orders">
                <OrderSuccessPage />
              </CustomerOnlyRoute>
            }
          />
          <Route path="/profile" element={<AuthRoute><ProfilePage /></AuthRoute>} />
          <Route path="/auth" element={<AuthPage />} />
          <Route path="/policy/:slug" element={<PolicyPage />} />
          <Route path="/admin" element={<AdminRoute><AdminDashboardPage /></AdminRoute>} />
          <Route path="*" element={<NotFoundPage />} />
        </Routes>
        </Suspense>
      </main>
      <Footer />
      <SupportFloatingButton />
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
