import { beforeEach, expect, jest, test } from '@jest/globals';
import { fireEvent, render, screen } from '@testing-library/react-native';
import Pair from '../src/app/pair';
import { setLanguage } from '../src/core/i18n';
import { ToastProvider } from '../src/ui/toast';

jest.mock(
  'react-native-safe-area-context',
  () => require('react-native-safe-area-context/jest/mock').default,
);
jest.mock('expo-router', () => ({
  Stack: { Screen: () => null },
  useRouter: () => ({}),
}));
jest.mock('../src/ui/computers', () => ({ useComputers: () => ({}) }));
jest.mock('expo-camera', () => ({
  useCameraPermissions: () => [{ granted: true }],
  CameraView: (props: object) => {
    const { View } = require('react-native');
    return <View {...props} testID="camera" />;
  },
}));

const page = 'https://irori-ai.com/remote/';
const link = `${page}#r=wss%3A%2F%2Frelay.irori-ai.com&h=${'a'.repeat(22)}&p=${'b'.repeat(22)}.${'A'.repeat(43)}`;

beforeEach(async () => {
  setLanguage('ja');
  await render(
    <ToastProvider>
      <Pair />
    </ToastProvider>,
  );
});

test('the camera reads the original QR link when the display text lacks the fragment', async () => {
  await fireEvent(screen.getByTestId('camera'), 'barcodeScanned', {
    type: 'qr',
    data: page,
    raw: link,
  });
  expect(screen.queryByRole('alert')).toBeNull();
  expect(screen.getByTestId('pair-confirm')).toBeTruthy();
});

test('a camera that only supplies data can still read a pairing link', async () => {
  await fireEvent(screen.getByTestId('camera'), 'barcodeScanned', { type: 'qr', data: link });
  expect(screen.getByTestId('pair-confirm')).toBeTruthy();
});

test('an incomplete scan is refused and a complete link can still be pasted', async () => {
  await fireEvent(screen.getByTestId('camera'), 'barcodeScanned', {
    type: 'qr',
    data: page,
    raw: link.slice(0, -1),
  });
  expect(screen.getByText('irori のペアリング用 QR コードではありません。')).toBeTruthy();
  expect(screen.queryByTestId('pair-confirm')).toBeNull();
  await fireEvent.changeText(screen.getByTestId('pair-link'), link);
  await fireEvent.press(screen.getByTestId('pair-read'));
  expect(screen.getByTestId('pair-confirm')).toBeTruthy();
});
