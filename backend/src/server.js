const app = require('./app');
const env = require('./config/env');
const db = require('./config/db');
const { runRuntimeMigrations } = require('./config/migrate');
const logger = require('./utils/logger');
const { isEmailConfigured, isSmtpLikelyBlocked } = require('./utils/mailer');
const { seedDatabase } = require('../../database/seed');
const { refreshSampleOrders } = require('../../database/sample_orders');

let httpServer = null;
let isShuttingDown = false;

async function verifyCoreTablesExist() {
  for (const table of ['users', 'products', 'orders']) {
    await db.query(`SELECT 1 FROM ${table} LIMIT 1`);
  }
}

async function gracefulShutdown(signal, exitCode = 0) {
  if (isShuttingDown) return;
  isShuttingDown = true;
  logger.warn(`Nhận tín hiệu ${signal}, bắt đầu đóng server an toàn...`);

  const forceTimer = setTimeout(() => {
    logger.error('Graceful shutdown quá thời gian (10s), buộc thoát tiến trình.');
    process.exit(1);
  }, 10000);
  forceTimer.unref();

  try {
    if (httpServer) {
      const closePromise = new Promise((resolve) => httpServer.close(resolve));
      httpServer.closeIdleConnections?.();
      await closePromise;
    }
    await db.closeDb();
    logger.info('Đã đóng HTTP server và kết nối cơ sở dữ liệu an toàn.');
    process.exit(exitCode);
  } catch (err) {
    logger.error('Lỗi khi thực hiện graceful shutdown', { error: err.message });
    process.exit(1);
  }
}

process.on('SIGINT', () => gracefulShutdown('SIGINT', 0));
process.on('SIGTERM', () => gracefulShutdown('SIGTERM', 0));
process.on('unhandledRejection', (reason) => {
  logger.error('Unhandled Promise Rejection', { error: reason?.message || String(reason) });
});
process.on('uncaughtException', (err) => {
  logger.error('Uncaught Exception', { error: err.message, stack: err.stack });
  gracefulShutdown('UNCAUGHT_EXCEPTION', 1);
});

async function startServer() {
  try {
    env.validateProductionEnv();
  } catch (err) {
    logger.error('Kiểm tra cấu hình môi trường thất bại', { env: env.nodeEnv, error: err.message });
    process.exit(1);
  }

  try {
    if (env.seedOnBoot) {
      // Dev/test (hoặc khi bật SEED_ON_BOOT=true): tự động đảm bảo bảng & seed dữ liệu khi DB rỗng
      await seedDatabase({ silent: false });
      db.initDb();
      await runRuntimeMigrations({ silent: false });
    } else {
      db.initDb();
      await db.pingDb();
      await verifyCoreTablesExist();
      await runRuntimeMigrations({ silent: false });
      logger.info('Đã xác thực kết nối cơ sở dữ liệu & bảng cốt lõi (chế độ Production, tắt auto-seed).');
    }
  } catch (err) {
    logger.error('Không thể kết nối hoặc xác thực cơ sở dữ liệu. Kiểm tra MySQL, biến .env hoặc chạy "npm run seed" trước!', {
      dbClient: env.dbClient,
      host: env.db.host,
      port: env.db.port,
      database: env.db.database,
      error: err.message,
    });
    process.exit(1);
  }

  // Sample orders only illustrate the reports, so a problem here must never keep the shop offline
  try {
    const { updated } = await refreshSampleOrders();
    if (updated) logger.info(`Đã cập nhật ${updated} đơn mẫu về 30 ngày gần nhất (không đụng đơn thật).`);
  } catch (err) {
    logger.warn('Chưa cập nhật được đơn mẫu, dữ liệu cũ vẫn giữ nguyên.', { error: err.message });
  }

  httpServer = app.listen(env.port, '0.0.0.0', () => {
    logger.info(`GiftCraft Backend API listening on http://localhost:${env.port} (LAN enabled on 0.0.0.0)`, {
      env: env.nodeEnv,
      dbClient: env.dbClient,
      serveFrontend: env.serveFrontend,
      allowDemoVnpay: env.allowDemoVnpay,
    });
  });

  // FIX-30: without working email nobody can register, so say it at startup instead of after the first complaint
  if (isSmtpLikelyBlocked()) {
    logger.warn('Máy chủ này (Render miễn phí hoặc Railway dưới gói Pro) chặn đường gửi thư của Gmail. Hãy điền GAS_MAIL_URL và GAS_MAIL_SECRET (hoặc Brevo), nếu không khách sẽ không nhận được mã đăng ký.');
  } else if (env.nodeEnv === 'production' && !isEmailConfigured()) {
    logger.warn('Chưa cấu hình gửi thư: khách không đăng ký và không đặt lại mật khẩu được. Hãy điền GAS_MAIL_URL và GAS_MAIL_SECRET (hoặc Brevo).');
  }

  // Giữ kết nối vượt ngưỡng Reverse Proxy / Load Balancer (Nginx, Cloudflare, Render, Railway)
  httpServer.keepAliveTimeout = 65000;
  httpServer.headersTimeout = 66000;
}

startServer();
