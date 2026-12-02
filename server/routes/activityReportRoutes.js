const express = require('express');
const PDFDocument = require('pdfkit');

const db = require('../config/db');
const authenticateToken = require('../middleware/authMiddleware');

const router = express.Router();

const query = (sql, values) => new Promise((resolve, reject) => {
  db.query(sql, values, (error, results) => {
    if (error) {
      reject(error);
      return;
    }

    resolve(results);
  });
});

const formatAccountDate = value => {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) {
    return 'Not available';
  }

  const [year, month, day] = value.split('-').map(Number);
  return new Date(Date.UTC(year, month - 1, day)).toLocaleDateString('en-US', {
    year: 'numeric',
    month: 'long',
    day: 'numeric',
    timeZone: 'UTC',
  });
};

const formatReportDate = date => `${date.toLocaleString('en-US', {
  year: 'numeric',
  month: 'long',
  day: 'numeric',
  hour: 'numeric',
  minute: '2-digit',
  timeZone: 'UTC',
})} UTC`;

const formatCount = value => {
  const count = Number(value);
  return Number.isSafeInteger(count) && count >= 0 ? count.toLocaleString('en-US') : '0';
};

const addSectionHeading = (document, title, y) => {
  document
    .font('Helvetica-Bold')
    .fontSize(13)
    .fillColor('#252B36')
    .text(title, 52, y);
  document
    .moveTo(52, y + 22)
    .lineTo(560, y + 22)
    .lineWidth(1)
    .strokeColor('#E6E9EF')
    .stroke();
};

const addSummaryCard = (document, x, y, width, label, value) => {
  document
    .roundedRect(x, y, width, 66, 8)
    .fillAndStroke('#F7F9FC', '#E6E9EF');
  document
    .font('Helvetica-Bold')
    .fontSize(20)
    .fillColor('#D35400')
    .text(value, x + 12, y + 9, {width: width - 24, ellipsis: true});
  document
    .font('Helvetica')
    .fontSize(9)
    .fillColor('#596273')
    .text(label, x + 12, y + 39, {width: width - 24, ellipsis: true});
};

const createReportPdf = report => new Promise((resolve, reject) => {
  const generatedAt = new Date();
  const generatedAtText = formatReportDate(generatedAt);
  const document = new PDFDocument({
    size: 'A4',
    margin: 52,
    compress: false,
    info: {
      Title: 'RC-Review User Activity Report',
      Author: 'RC-Review',
    },
  });
  const chunks = [];

  document.on('data', chunk => chunks.push(chunk));
  document.on('error', reject);
  document.on('end', () => resolve(Buffer.concat(chunks)));

  document
    .font('Helvetica-Bold')
    .fontSize(21)
    .fillColor('#252B36')
    .text('RC-Review User Activity Report', 52, 52, {width: 508});
  document
    .font('Helvetica')
    .fontSize(10)
    .fillColor('#596273')
    .text(`Generated on ${generatedAtText}`, 52, 82);

  addSectionHeading(document, 'Personal Information', 122);
  const personalRows = [
    ['Username', report.username || 'Not set'],
    ['Full Name', report.name],
    ['Email Address', report.email],
    ['Account Creation Date', formatAccountDate(report.account_created_at)],
  ];

  personalRows.forEach(([label, value], index) => {
    const y = 158 + index * 30;
    document
      .font('Helvetica-Bold')
      .fontSize(10)
      .fillColor('#596273')
      .text(label, 52, y, {width: 150});
    document
      .font('Helvetica')
      .fontSize(10)
      .fillColor('#252B36')
      .text(String(value || 'Not available'), 210, y, {
        width: 350,
        ellipsis: true,
        lineBreak: false,
      });
    document
      .moveTo(52, y + 22)
      .lineTo(560, y + 22)
      .lineWidth(0.5)
      .strokeColor('#EEF0F4')
      .stroke();
  });

  addSectionHeading(document, 'Activity Summary', 292);
  const summary = [
    ['Reviews Submitted', formatCount(report.total_reviews)],
    ['Likes Given', formatCount(report.total_likes)],
    ['Dislikes Given', formatCount(report.total_dislikes)],
    ['Favorite Restaurants', formatCount(report.total_favorites)],
    ['Reservations', formatCount(report.total_reservations)],
  ];
  const cardWidth = 247;
  const cardGap = 14;
  summary.forEach(([label, value], index) => {
    const row = Math.floor(index / 2);
    const column = index % 2;
    addSummaryCard(
      document,
      52 + column * (cardWidth + cardGap),
      328 + row * 78,
      cardWidth,
      label,
      value,
    );
  });

  addSectionHeading(document, 'Report Information', 574);
  document
    .font('Helvetica-Bold')
    .fontSize(10)
    .fillColor('#596273')
    .text('Report Title', 52, 610, {width: 150});
  document
    .font('Helvetica')
    .fontSize(10)
    .fillColor('#252B36')
    .text('RC-Review User Activity Report', 210, 610, {width: 350});
  document
    .font('Helvetica-Bold')
    .fontSize(10)
    .fillColor('#596273')
    .text('Generated', 52, 636, {width: 150});
  document
    .font('Helvetica')
    .fontSize(10)
    .fillColor('#252B36')
    .text(generatedAtText, 210, 636, {width: 350});

  document.end();
});

router.get('/me', authenticateToken, async (req, res) => {
  try {
    const reports = await query(
      `SELECT
         u.username,
         u.name,
         u.email,
         DATE_FORMAT(u.created_at, '%Y-%m-%d') AS account_created_at,
         (SELECT COUNT(*) FROM reviews rv WHERE rv.user_id = u.user_id) AS total_reviews,
         (SELECT COUNT(*) FROM restaurant_reactions rr
           WHERE rr.user_id = u.user_id AND rr.reaction_type = 'like') AS total_likes,
         (SELECT COUNT(*) FROM restaurant_reactions rr
           WHERE rr.user_id = u.user_id AND rr.reaction_type = 'dislike') AS total_dislikes,
         (SELECT COUNT(*) FROM favorites f WHERE f.user_id = u.user_id) AS total_favorites,
         (SELECT COUNT(*) FROM reservations rv WHERE rv.user_id = u.user_id) AS total_reservations
       FROM users u
       WHERE u.user_id = ?
       LIMIT 1`,
      [req.user.user_id],
    );

    if (reports.length === 0) {
      return res.status(404).json({message: 'User not found'});
    }

    const pdf = await createReportPdf(reports[0]);
    return res
      .status(200)
      .set({
        'Cache-Control': 'private, no-store, max-age=0',
        'Content-Disposition': 'attachment; filename="rc-review-activity-report.pdf"',
        'Content-Type': 'application/pdf',
        'Pragma': 'no-cache',
        'X-Content-Type-Options': 'nosniff',
      })
      .send(pdf);
  } catch (error) {
    console.error('Error generating user activity report:', error?.code || 'report generation error');
    return res.status(500).json({message: 'Could not generate your activity report'});
  }
});

module.exports = router;
