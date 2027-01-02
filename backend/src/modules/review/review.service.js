const db = require('../../config/db');
const { AppError } = require('../../middlewares/error.middleware');
const { sanitizePlainText, parsePositiveInt, dbTimeToMs } = require('../../utils/sanitize');
const { logAdminAudit } = require('../../utils/auditLog');
const { createAdminNotification } = require('../../utils/orderNotifier');
const { sendAdminUrgentAlertEmail } = require('../../utils/mailer');
const { parsePhotoUrls } = require('../../utils/photos');
const reviewRepository = require('./review.repository');

const EDIT_WINDOW_DAYS = 7;

const isStar = (n) => Number.isInteger(n) && n >= 1 && n <= 5;

function parseReviewBody(body = {}, cur = {}) {
  const rating = Number(body.rating ?? cur.rating);
  const rawPackaging = body.packaging_rating === undefined ? cur.packaging_rating : body.packaging_rating;
  const packaging = rawPackaging === null || rawPackaging === undefined || rawPackaging === '' ? null : Number(rawPackaging);
  if (!isStar(rating) || (packaging !== null && !isStar(packaging))) {
    throw new AppError(400, 'Thông tin đánh giá không hợp lệ (số sao từ 1 đến 5).');
  }
  const saved = cur.image_urls_json ? JSON.parse(cur.image_urls_json) : cur.image_url;
  const photos = parsePhotoUrls(body.image_urls ?? body.image_url ?? saved, 'Ảnh đánh giá');
  return {
    rating,
    packaging_rating: packaging,
    comment: sanitizePlainText(body.comment ?? cur.comment ?? '', { maxLength: 1000 }),
    image_url: photos[0] || '',
    image_urls_json: photos.length ? JSON.stringify(photos) : null,
  };
}

// FIX-25: ratings of 3 stars or less need a follow-up
async function alertLowRating(orderId, productId, rating, comment) {
  if (rating > 3) return;
  const info = await reviewRepository.findOrderAndProductForAlert(orderId, productId);
  const title = `Đánh giá ${rating} sao: ${info.name}`;
  const message = comment || 'Khách không để lại nhận xét.';
  await createAdminNotification(db, { type: 'LOW_RATING', orderId, orderCode: info.order_code, title, message });
  sendAdminUrgentAlertEmail({ type: 'LOW_RATING', title, message, orderCode: info.order_code }).catch(() => {});
}

async function submitReview(userId, body = {}) {
  const orderId = Number(body.order_id);
  const productId = Number(body.product_id);
  if (!orderId || !productId) throw new AppError(400, 'Thông tin đánh giá không hợp lệ.');
  const input = parseReviewBody(body);

  const order = await reviewRepository.findCompletedOrderForCustomer(orderId, userId);
  if (!order) {
    throw new AppError(403, 'Chỉ được đánh giá sản phẩm thuộc đơn hàng đã Hoàn thành của bạn.');
  }

  const inSingle = await reviewRepository.findProductInOrderSingle(orderId, productId);
  const inBox = await reviewRepository.findProductInOrderBox(orderId, productId);
  const inComboSnapshot = await reviewRepository.findProductInOrderComboSnapshot(orderId, productId);
  const inComboLegacy = await reviewRepository.findProductInOrderComboLegacy(orderId, productId);
  if (!inSingle && !inBox && !inComboSnapshot && !inComboLegacy) {
    throw new AppError(403, 'Sản phẩm này không nằm trong đơn hàng đã hoàn thành của bạn.');
  }

  const existing = await reviewRepository.findExistingReview(userId, orderId, productId);
  if (existing) {
    throw new AppError(409, 'Bạn đã đánh giá sản phẩm này cho đơn hàng trên rồi.');
  }

  const id = await reviewRepository.createReview({
    userId,
    orderId,
    productId,
    comboId: inComboSnapshot?.combo_id ?? inComboLegacy?.combo_id ?? null,
    rating: input.rating,
    packagingRating: input.packaging_rating,
    comment: input.comment,
    imageUrl: input.image_url,
    imageUrlsJson: input.image_urls_json,
  });
  await alertLowRating(orderId, productId, input.rating, input.comment);
  return { id };
}

async function editReview(userId, rawId, body = {}) {
  const id = parsePositiveInt(rawId, 'ID đánh giá');
  const cur = await reviewRepository.findReviewByIdAndUser(id, userId);
  if (!cur) throw new AppError(404, 'Không tìm thấy đánh giá của bạn.');
  if (Number(cur.edit_count) >= 1) throw new AppError(400, 'Mỗi đánh giá chỉ được sửa 1 lần.');
  if (Date.now() - dbTimeToMs(cur.created_at) > EDIT_WINDOW_DAYS * 86400000) {
    throw new AppError(400, `Chỉ có thể sửa đánh giá trong ${EDIT_WINDOW_DAYS} ngày kể từ lúc gửi.`);
  }
  const input = parseReviewBody(body, cur);
  const affectedRows = await reviewRepository.updateCustomerReviewOnce(id, input);
  if (!affectedRows) throw new AppError(409, 'Đánh giá này vừa được sửa ở nơi khác.');
  if (input.rating < Number(cur.rating)) {
    await alertLowRating(cur.order_id, cur.product_id, input.rating, input.comment);
  }
}

async function listAdminReviews(query = {}) {
  const includeSimulated = String(query.include_simulated || '0') === '1';
  let rating = null;
  if (query.rating) {
    rating = Number(query.rating);
    if (!isStar(rating)) throw new AppError(400, 'Bộ lọc số sao không hợp lệ.');
  }
  let maxRating = null;
  if (query.max_rating) {
    maxRating = Number(query.max_rating);
    if (!isStar(maxRating)) throw new AppError(400, 'Bộ lọc số sao không hợp lệ.');
  }
  const unreplied = String(query.unreplied || '') === '1';
  const limit = Math.min(Math.max(Math.trunc(Number(query.limit) || 20), 1), 200);
  const page = Math.max(Math.trunc(Number(query.page) || 1), 1);
  const offset = (page - 1) * limit;

  const { rows, total } = await reviewRepository.findAdminReviews({
    includeSimulated,
    rating,
    maxRating,
    unreplied,
    limit,
    offset,
  });

  return {
    data: rows,
    pagination: { total, page, limit, total_pages: Math.ceil(total / limit) },
  };
}

async function updateAdminReview(rawId, body = {}, actor) {
  const id = parsePositiveInt(rawId, 'ID đánh giá');
  const cur = await reviewRepository.findReviewById(id);
  if (!cur) throw new AppError(404, 'Không tìm thấy đánh giá.');
  const nextStatus = body.status !== undefined ? String(body.status) : cur.status;
  if (!['VISIBLE', 'HIDDEN'].includes(nextStatus)) {
    throw new AppError(400, 'Trạng thái đánh giá chỉ nhận VISIBLE hoặc HIDDEN.');
  }
  const nextReply =
    body.admin_reply !== undefined
      ? sanitizePlainText(body.admin_reply, { maxLength: 1000 })
      : cur.admin_reply;
  await reviewRepository.updateAdminReview(id, { status: nextStatus, admin_reply: nextReply });
  if (nextStatus !== cur.status) {
    await logAdminAudit({
      actor,
      action: 'REVIEW_VISIBILITY',
      entityType: 'review',
      entityId: id,
      summary: `${nextStatus === 'HIDDEN' ? 'Ẩn' : 'Hiện lại'} đánh giá ${cur.rating} sao`,
    });
  }
}

async function deleteAdminReview(rawId, actor) {
  const id = parsePositiveInt(rawId, 'ID đánh giá');
  const cur = await reviewRepository.findReviewSummaryById(id);
  if (!cur) throw new AppError(404, 'Không tìm thấy đánh giá.');
  await reviewRepository.deleteReviewById(id);
  await logAdminAudit({
    actor,
    action: 'REVIEW_DELETE',
    entityType: 'review',
    entityId: id,
    summary: `Xóa đánh giá ${cur.rating} sao`,
    before: { rating: Number(cur.rating), comment: cur.comment },
  });
}

module.exports = {
  submitReview,
  editReview,
  listAdminReviews,
  updateAdminReview,
  deleteAdminReview,
};
