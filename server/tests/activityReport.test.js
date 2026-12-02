const assert = require('node:assert/strict');
const {afterEach, beforeEach, mock, test} = require('node:test');
const express = require('express');
const http = require('node:http');
const jwt = require('jsonwebtoken');

process.env.JWT_SECRET = 'activity-report-test-secret';

const mysql = require('mysql2');
const testPool = {
  query() {},
  getConnection(callback) {
    callback(null, {release() {}});
  },
  end(callback) {
    callback();
  },
};
mysql.createPool = () => testPool;

const db = require('../config/db');
const activityReportRoutes = require('../routes/activityReportRoutes');

let server;
let queries;
let userRows;

const makeToken = userId =>
  jwt.sign({user_id: userId}, process.env.JWT_SECRET);

const extractPdfText = pdf => {
  const contents = pdf.toString('latin1')
    .match(/stream\r?\n([\s\S]*?)\r?\nendstream/g) || [];
  return contents
    .flatMap(stream => [...stream.matchAll(/<([0-9a-f]{2,})>/gi)])
    .map(([, encoded]) => Buffer.from(encoded, 'hex').toString('latin1'))
    .join('');
};

const request = (path, userId = 7, options = {}) =>
  new Promise((resolve, reject) => {
    const token = userId === null ? null : makeToken(userId);
    const serializedBody = options.body === undefined
      ? ''
      : JSON.stringify(options.body);
    const req = http.request(
      {
        hostname: '127.0.0.1',
        port: server.address().port,
        path: `/api/reports${path}`,
        method: options.method || 'GET',
        agent: false,
        headers: {
          ...(token ? {Authorization: `Bearer ${token}`} : {}),
          ...(options.body === undefined ? {} : {'Content-Type': 'application/json'}),
          'Content-Length': Buffer.byteLength(serializedBody),
        },
      },
      res => {
        const chunks = [];
        res.on('data', chunk => chunks.push(chunk));
        res.on('end', () => resolve({
          status: res.statusCode,
          headers: res.headers,
          body: Buffer.concat(chunks),
        }));
      },
    );

    req.on('error', reject);
    req.end(serializedBody);
  });

beforeEach(async () => {
  queries = [];
  userRows = [{
    username: 'reviewer_7',
    name: 'Report Reviewer',
    email: 'reviewer@example.com',
    account_created_at: '2024-01-15',
    total_reviews: 12,
    total_likes: 8,
    total_dislikes: 2,
    total_favorites: 4,
    total_reservations: 3,
    password: 'must-not-appear',
  }];
  mock.method(db, 'query', (sql, values, callback) => {
    queries.push({sql, values});
    callback(null, values[0] === 7 ? userRows : []);
  });

  const app = express();
  app.use(express.json());
  app.use('/api/reports', activityReportRoutes);
  server = app.listen(0, '127.0.0.1');
  server.unref();
  await new Promise(resolve => server.once('listening', resolve));
});

afterEach(() => {
  mock.restoreAll();
  if (server) {
    const activeServer = server;
    server = null;
    activeServer.closeAllConnections();
    activeServer.close();
  }
});

test('requires a valid authenticated user before querying report data', async () => {
  const missingToken = await request('/me', null);
  assert.equal(missingToken.status, 401);
  assert.equal(queries.length, 0);

  const invalidToken = await new Promise((resolve, reject) => {
    const req = http.request({
      hostname: '127.0.0.1',
      port: server.address().port,
      path: '/api/reports/me',
      method: 'GET',
      agent: false,
      headers: {Authorization: 'Bearer invalid-token'},
    }, res => {
      res.resume();
      res.on('end', () => resolve(res.statusCode));
    });
    req.on('error', reject);
    req.end();
  });

  assert.equal(invalidToken, 401);
  assert.equal(queries.length, 0);
});

test('generates a private PDF using only the verified token user', async () => {
  const response = await request('/me?user_id=8', 7);
  assert.equal(response.status, 200);
  assert.equal(response.headers['content-type'], 'application/pdf');
  assert.match(response.headers['content-disposition'], /attachment;.*\.pdf/);
  assert.match(response.headers['cache-control'], /no-store/);
  assert.match(response.headers['x-content-type-options'], /nosniff/);
  assert.match(response.body.toString('latin1', 0, 8), /^%PDF-/);
  assert.equal(queries.length, 1);
  assert.deepEqual(queries[0].values, [7]);
  assert.match(queries[0].sql, /WHERE u\.user_id = \?/);
  assert.doesNotMatch(queries[0].sql, /u\.password/i);

  const pdfText = extractPdfText(response.body);
  for (const expected of [
    'RC-Review User Activity Report',
    'reviewer_7',
    'Report Reviewer',
    'reviewer@example.com',
    'Reviews Submitted',
    'Likes Given',
    'Dislikes Given',
    'Favorite Restaurants',
    'Reservations',
    '12',
    '8',
    '2',
    '4',
    '3',
  ]) {
    assert.ok(pdfText.includes(expected), `PDF should contain ${expected}`);
  }
  assert.equal(pdfText.includes('must-not-appear'), false);
});

test('does not let caller-provided identity parameters select another report', async () => {
  const response = await request('/me?user_id=8&other_user_id=8', 7, {
    body: {user_id: 8},
  });

  assert.equal(response.status, 200);
  assert.deepEqual(queries[0].values, [7]);
  assert.ok(extractPdfText(response.body).includes('reviewer_7'));
});

test('returns not found when the authenticated account no longer exists', async () => {
  const response = await request('/me', 8);

  assert.equal(response.status, 404);
  assert.deepEqual(JSON.parse(response.body.toString()), {message: 'User not found'});
});
