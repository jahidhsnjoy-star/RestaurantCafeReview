import {Platform} from 'react-native';

import {API_BASE_URL} from './apiConfig';
import {
  getStoredToken,
  handleUnauthorizedResponse,
} from './authService';

export type GeneratedActivityReport = {
  filePath: string;
  savedLocation: string;
};

type BlobUtil = typeof import('react-native-blob-util').default;

const removeFileIfPresent = async (
  blobUtil: BlobUtil,
  path: string,
): Promise<void> => {
  if (await blobUtil.fs.exists(path)) {
    await blobUtil.fs.unlink(path);
  }
};

const getErrorMessage = (responseBody: string): string | null => {
  try {
    const body: unknown = JSON.parse(responseBody);
    if (
      typeof body === 'object' &&
      body !== null &&
      'message' in body &&
      typeof body.message === 'string'
    ) {
      return body.message;
    }
  } catch {
    return null;
  }
  return null;
};

export const generateMyActivityReport =
  async (): Promise<GeneratedActivityReport> => {
    const token = await getStoredToken();
    if (!token) {
      throw new Error('Please sign in again to generate your report.');
    }

    const ReactNativeBlobUtil = (await import('react-native-blob-util')).default;
    const fileName = `rc-review-activity-report-${Date.now()}.pdf`;
    const filePath = `${ReactNativeBlobUtil.fs.dirs.CacheDir}/${fileName}`;
    let response: Awaited<ReturnType<typeof ReactNativeBlobUtil.fetch>>;

    try {
      response = await ReactNativeBlobUtil.config({path: filePath}).fetch(
        'GET',
        `${API_BASE_URL}/api/reports/me`,
        {
          Accept: 'application/pdf',
          Authorization: `Bearer ${token}`,
        },
      );
    } catch {
      await removeFileIfPresent(ReactNativeBlobUtil, filePath);
      throw new Error(
        'Unable to connect to the server. Check your connection and try again.',
      );
    }

    const status = response.info().status;
    if (status === 401) {
      await removeFileIfPresent(ReactNativeBlobUtil, filePath);
      await handleUnauthorizedResponse();
    }
    if (status !== 200) {
      const message = getErrorMessage(response.data);
      await removeFileIfPresent(ReactNativeBlobUtil, filePath);
      throw new Error(
        message || `Could not generate your report (HTTP ${status}). Please try again.`,
      );
    }

    const fileContents = await ReactNativeBlobUtil.fs.readFile(filePath, 'base64');
    if (!fileContents.startsWith('JVBERi0')) {
      await removeFileIfPresent(ReactNativeBlobUtil, filePath);
      throw new Error('The server returned an invalid PDF report.');
    }

    if (Platform.OS === 'android') {
      await ReactNativeBlobUtil.media.copyToMediaStore(
        {
          name: fileName,
          parentFolder: 'RC-Review',
          mime: 'application/pdf',
        },
        'Download',
        filePath,
      );
      return {filePath, savedLocation: 'Downloads/RC-Review'};
    }

    const savedPath = `${ReactNativeBlobUtil.fs.dirs.DocumentDir}/${fileName}`;
    await ReactNativeBlobUtil.fs.cp(filePath, savedPath);
    return {filePath, savedLocation: 'the RC-Review app documents folder'};
  };

export const shareMyActivityReport = async (filePath: string): Promise<void> => {
  const Share = (await import('react-native-share')).default;
  await Share.open({
    title: 'My Activity Report',
    url: `file://${filePath}`,
    type: 'application/pdf',
    filename: 'rc-review-activity-report.pdf',
    failOnCancel: false,
  });
};
