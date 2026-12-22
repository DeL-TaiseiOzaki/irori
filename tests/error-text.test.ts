import { test } from 'node:test';
import assert from 'node:assert/strict';
import { errorText } from '../src/app/ErrorMessage';
import { setLanguage } from '../src/domain/i18n';

test('errorText shows the message without a non-Error host class prefix', () => {
  setLanguage('en');
  assert.equal(
    errorText(new Error('Error: ExternalAccessError: External connection storage is full.')),
    'External connection storage is full.',
  );
  assert.equal(
    errorText(
      new Error(
        'Error: TypeError [ERR_INVALID_ARG_TYPE]: The "path" argument must be of type string. Received undefined',
      ),
    ),
    'The "path" argument must be of type string. Received undefined',
  );
  assert.equal(errorText(new Error('Error: Error: plain failure')), 'plain failure');
  assert.equal(errorText(new Error('CONFLICT: same name')), 'CONFLICT: same name');
  assert.equal(errorText('ExternalAccessError: Missing host'), 'Missing host');
  setLanguage('ja');
});
