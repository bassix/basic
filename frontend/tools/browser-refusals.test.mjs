import assert from 'node:assert/strict';
import { it } from 'node:test';

import {
  consumeClosedCommentError,
  consumeNewsletterLimit,
  expectedRefusal,
  submitClosedComment,
  withNewsletterLimit,
} from '../e2e/helpers/browser.ts';

it('allows one exact newsletter limit only for the submitting page and endpoint', async () => {
  const page = { url: () => 'http://localhost/admin/newsletter/subscribers' };
  const text =
    'Failed to load resource: the server responded with a status of 429 (Too Many Requests)';
  for (const endpoint of ['subscribers', 'imports']) {
    const url = 'http://localhost/api/admin/newsletter/' + endpoint;
    assert.equal(expectedRefusal(text, url), false);
    await withNewsletterLimit(page, endpoint, () => {
      assert.equal(consumeNewsletterLimit({ ...page }, text, url), false);
      assert.equal(consumeNewsletterLimit(page, text, url.replace('localhost', 'other')), false);
      assert.equal(consumeNewsletterLimit(page, text, url + '/other'), false);
      assert.equal(consumeNewsletterLimit(page, text.replace('429', '500'), url), false);
      assert.equal(consumeNewsletterLimit(page, text + ' extra', url), false);
      assert.equal(consumeNewsletterLimit(page, text, url), true);
      assert.equal(consumeNewsletterLimit(page, text, url), false);
      return Promise.resolve();
    });
    await withNewsletterLimit(page, endpoint, () => Promise.resolve());
    assert.equal(consumeNewsletterLimit(page, text, url), false);
  }
});

it('allows a contact page 404 only during the disabled Contact visit', () => {
  const message = 'Failed to load resource: the server responded with a status of 404 (Not Found)';
  assert.equal(expectedRefusal(message, '/en/contact', true), true);
  assert.equal(expectedRefusal(message, '/en/contact'), false);
  assert.equal(expectedRefusal(message, '/api/contact', true), false);
  assert.equal(expectedRefusal(message, '/en/contact/other', true), false);
  assert.equal(expectedRefusal(message.replace('404', '500'), '/en/contact', true), false);
});

it('allows only dead invitation, reset and e-mail change API 410 resource errors', () => {
  const message = 'Failed to load resource: the server responded with a status of 410 (Gone)';
  assert.equal(expectedRefusal(message, 'http://localhost/api/invitations/check'), true);
  assert.equal(expectedRefusal(message, 'http://localhost/api/password/check'), true);
  assert.equal(expectedRefusal(message, 'http://localhost/api/account/email/admin/check'), true);
  assert.equal(expectedRefusal(message, 'http://localhost/api/account/email/other/check'), true);
  assert.equal(expectedRefusal(message, 'http://localhost/api/account/email'), false);
  assert.equal(expectedRefusal(message, 'http://localhost/api/account/email-other/check'), false);
  assert.equal(expectedRefusal(message, 'http://localhost/admin/email?token=invalid'), false);
  assert.equal(expectedRefusal(message, 'http://localhost/admin/login'), false);
  assert.equal(expectedRefusal(message, 'http://localhost/admin/email/other'), false);
  assert.equal(
    expectedRefusal(
      message.replace('410', '500'),
      'http://localhost/api/account/email/admin/check',
    ),
    false,
  );
  assert.equal(
    expectedRefusal('Unexpected error 410', 'http://localhost/api/account/email/admin/check'),
    false,
  );
});

it('allows only the deliberate e-mail change 422 resource error', () => {
  const message =
    'Failed to load resource: the server responded with a status of 422 (Unprocessable Content)';
  assert.equal(expectedRefusal(message, 'http://localhost/api/me/email'), true);
  assert.equal(expectedRefusal(message, 'http://localhost/api/me/password'), false);
  assert.equal(expectedRefusal(message, 'http://localhost/api/me/email/other'), false);
  assert.equal(
    expectedRefusal(message.replace('422', '500'), 'http://localhost/api/me/email'),
    false,
  );
  assert.equal(expectedRefusal('Unexpected error 422', 'http://localhost/api/me/email'), false);
});

it('allows only the individual device sign-out 403 resource error for password step-up', () => {
  const message = 'Failed to load resource: the server responded with a status of 403 (Forbidden)';
  const url = 'http://localhost/api/me/devices/12345678-1234-1234-1234-123456789abc/end';
  assert.equal(expectedRefusal(message, url), true);
  assert.equal(expectedRefusal(message, 'http://localhost/api/me/devices'), false);
  assert.equal(expectedRefusal(message, 'http://localhost/api/me/devices/end-others'), false);
  assert.equal(expectedRefusal(message, 'http://localhost/api/me/devices/device'), false);
  assert.equal(expectedRefusal(message, 'http://localhost/api/me/devices/device/end/other'), false);
  assert.equal(expectedRefusal(message, 'http://localhost/api/login/confirm'), false);
  assert.equal(expectedRefusal(message.replace('403', '500'), url), false);
  assert.equal(expectedRefusal('Unexpected error 403', url), false);
});

it('allows one closed-post 403 on the submitting page only during submission', async () => {
  const page = { url: () => 'http://localhost/en/post' };
  const url = 'http://localhost/api/comments/submissions';
  const text = 'Failed to load resource: the server responded with a status of 403 (Forbidden)';
  assert.equal(consumeClosedCommentError(page, text, url), false);
  await submitClosedComment(page, async () => {
    assert.equal(consumeClosedCommentError({ ...page }, text, url), false);
    assert.equal(consumeClosedCommentError(page, text, url + '/other'), false);
    assert.equal(consumeClosedCommentError(page, text, url.replace('localhost', 'other')), false);
    assert.equal(consumeClosedCommentError(page, text.replace('403', '500'), url), false);
    assert.equal(consumeClosedCommentError(page, 'Unexpected 403', url), false);
    assert.equal(consumeClosedCommentError(page, text, url), true);
    assert.equal(consumeClosedCommentError(page, text, url), false);
  });
  await submitClosedComment(page, async () => {});
  assert.equal(consumeClosedCommentError(page, text, url), false);
});
