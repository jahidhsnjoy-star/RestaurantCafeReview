import React from 'react';
import {Text, TouchableOpacity} from 'react-native';
import ReactTestRenderer from 'react-test-renderer';
import ProfileScreen from '../src/screens/ProfileScreen';
import {getStoredSession} from '../src/services/authService';
import {
  generateMyActivityReport,
  shareMyActivityReport,
} from '../src/services/activityReportService';

jest.mock('../src/services/authService', () => ({
  getStoredSession: jest.fn(),
  logout: jest.fn(),
  updateStoredSessionUser: jest.fn(),
}));

jest.mock(
  '../src/services/reservationService',
  () => ({
    getMyReservations: jest.fn().mockResolvedValue([]),
    cancelReservation: jest.fn(),
  }),
  {virtual: true},
);

jest.mock('../src/services/activityReportService', () => ({
  generateMyActivityReport: jest.fn(),
  shareMyActivityReport: jest.fn(),
}));

const mockedGetStoredSession = jest.mocked(getStoredSession);
const mockedGenerateMyActivityReport = jest.mocked(generateMyActivityReport);
const mockedShareMyActivityReport = jest.mocked(shareMyActivityReport);

const createProfileScreen = async () => {
  let renderer: ReactTestRenderer.ReactTestRenderer;
  await ReactTestRenderer.act(async () => {
    renderer = ReactTestRenderer.create(
      <ProfileScreen
        navigation={{navigate: jest.fn(), reset: jest.fn()} as never}
        route={{} as never}
      />,
    );
    await Promise.resolve();
    await Promise.resolve();
  });
  return renderer!;
};

beforeEach(() => {
  mockedGetStoredSession.mockReset().mockResolvedValue({
    token: 'test-token',
    user: {
      user_id: 7,
      name: 'Reviewer',
      username: 'reviewer_7',
      email: 'reviewer@example.com',
      role: 'user',
    },
  });
  mockedGenerateMyActivityReport.mockReset();
  mockedShareMyActivityReport.mockReset();
});

test('generates a personal PDF and offers to open or share the saved report', async () => {
  mockedGenerateMyActivityReport.mockResolvedValue({
    filePath: '/cache/activity-report.pdf',
    savedLocation: 'Downloads/RC-Review',
  });
  const renderer = await createProfileScreen();
  const reportButton = renderer.root.findAllByType(TouchableOpacity).find(
    button => button.props.accessibilityLabel === 'Generate My Report (PDF)',
  );

  await ReactTestRenderer.act(async () => {
    await reportButton!.props.onPress();
  });

  expect(mockedGenerateMyActivityReport).toHaveBeenCalledTimes(1);
  expect(
    renderer.root.findAllByType(Text).some(
      text => text.props.children === 'Report saved to Downloads/RC-Review.',
    ),
  ).toBe(true);

  const shareButton = renderer.root.findAllByType(TouchableOpacity).find(
    button => button.props.accessibilityLabel === 'Open or share PDF',
  );
  await ReactTestRenderer.act(async () => {
    await shareButton!.props.onPress();
  });
  expect(mockedShareMyActivityReport).toHaveBeenCalledWith(
    '/cache/activity-report.pdf',
  );
});

test('shows a useful error when report generation fails', async () => {
  mockedGenerateMyActivityReport.mockRejectedValue(
    new Error('Unable to connect to the server. Check your connection and try again.'),
  );
  const renderer = await createProfileScreen();
  const reportButton = renderer.root.findAllByType(TouchableOpacity).find(
    button => button.props.accessibilityLabel === 'Generate My Report (PDF)',
  );

  await ReactTestRenderer.act(async () => {
    await reportButton!.props.onPress();
  });

  expect(
    renderer.root.findAllByType(Text).some(
      text =>
        text.props.children ===
        'Unable to connect to the server. Check your connection and try again.',
    ),
  ).toBe(true);
});
