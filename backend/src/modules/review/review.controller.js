const reviewService = require('./review.service');

async function submitReview(req, res, next) {
  try {
    const data = await reviewService.submitReview(req.user.id, req.body);
    res.status(201).json({ success: true, message: 'Gửi đánh giá thành công.', data });
  } catch (err) {
    next(err);
  }
}

async function editReview(req, res, next) {
  try {
    await reviewService.editReview(req.user.id, req.params.id, req.body);
    res.json({ success: true, message: 'Đã cập nhật đánh giá.' });
  } catch (err) {
    next(err);
  }
}

async function listAdminReviews(req, res, next) {
  try {
    const { data, pagination } = await reviewService.listAdminReviews(req.query);
    res.json({ success: true, data, pagination });
  } catch (err) {
    next(err);
  }
}

async function updateAdminReview(req, res, next) {
  try {
    await reviewService.updateAdminReview(req.params.id, req.body, req.user);
    res.json({ success: true, message: 'Cập nhật đánh giá thành công.' });
  } catch (err) {
    next(err);
  }
}

async function deleteAdminReview(req, res, next) {
  try {
    await reviewService.deleteAdminReview(req.params.id, req.user);
    res.json({ success: true, message: 'Đã xóa đánh giá.' });
  } catch (err) {
    next(err);
  }
}

module.exports = {
  submitReview,
  editReview,
  listAdminReviews,
  updateAdminReview,
  deleteAdminReview,
};
