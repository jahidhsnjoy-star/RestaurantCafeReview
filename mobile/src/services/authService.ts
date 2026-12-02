import AsyncStorage from '@react-native-async-storage/async-storage';
import {API_BASE_URL} from './apiConfig';

const AUTH_TOKEN_KEY = '@restaurant-review/auth-token';
const AUTH_USER_KEY = '@restaurant-review/auth-user';

export type AuthUser = {
  user_id: number;
  name: string;
  username?: string | null;
  email: string;
  role: string;
};

export type AuthSession = {
  token: string;
  user: AuthUser;
};

type LoginResponse = {
  message?: unknown;
  token?: unknown;
  user_id?: unknown;
  name?: unknown;
  username?: unknown;
  email?: unknown;
  role?: unknown;
};

let sessionExpiredHandler: (() => void) | null = null;

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null;

const isAuthUser = (value: unknown): value is AuthUser => {
  if (!isRecord(value)) {
    return false;
  }

  return (
    typeof value.user_id === 'number' &&
    Number.isInteger(value.user_id) &&
    value.user_id > 0 &&
    typeof value.name === 'string' &&
    value.name.trim().length > 0 &&
    (!('username' in value) ||
      value.username === null ||
      typeof value.username === 'string') &&
    typeof value.email === 'string' &&
    value.email.trim().length > 0 &&
    typeof value.role === 'string' &&
    value.role.trim().length > 0
  );
};

const readJson = async (response: Response): Promise<LoginResponse> => {
  const body: unknown = await response.json().catch(() => null);
  return isRecord(body) ? (body as LoginResponse) : {};
};

const responseMessage = (body: LoginResponse, fallback: string): string =>
  typeof body.message === 'string' && body.message.trim()
    ? body.message
    : fallback;

export const login = async (
  email: string,
  password: string,
): Promise<AuthSession> => {
  let response: Response;

  try {
    response = await fetch(`${API_BASE_URL}/api/users/login`, {
      method: 'POST',
      headers: {'Content-Type': 'application/json'},
      body: JSON.stringify({email, password}),
    });
  } catch {
    throw new Error(
      'Unable to connect to the server. Check your connection and try again.',
    );
  }

  const body = await readJson(response);
  if (!response.ok) {
    throw new Error(responseMessage(body, 'Login failed. Please try again.'));
  }

  const user: AuthUser = {
    user_id: body.user_id as number,
    name: body.name as string,
    username: typeof body.username === 'string' ? body.username : null,
    email: body.email as string,
    role: body.role as string,
  };
  if (typeof body.token !== 'string' || !body.token.trim() || !isAuthUser(user)) {
    throw new Error('The server returned an invalid login response. Please try again.');
  }

  const session: AuthSession = {token: body.token, user};
  try {
    await AsyncStorage.multiSet([
      [AUTH_TOKEN_KEY, session.token],
      [AUTH_USER_KEY, JSON.stringify(session.user)],
    ]);
  } catch {
    try {
      await AsyncStorage.multiRemove([AUTH_TOKEN_KEY, AUTH_USER_KEY]);
    } catch {
      // Best effort cleanup; do not expose stored credentials in logs.
    }
    throw new Error('Login succeeded, but the session could not be saved. Please try again.');
  }

  return session;
};

export const getStoredSession = async (): Promise<AuthSession | null> => {
  const [[, token], [, serializedUser]] = await AsyncStorage.multiGet([
    AUTH_TOKEN_KEY,
    AUTH_USER_KEY,
  ]);

  if (!token?.trim() || !serializedUser) {
    if (token || serializedUser) {
      await AsyncStorage.multiRemove([AUTH_TOKEN_KEY, AUTH_USER_KEY]);
    }
    return null;
  }

  try {
    const user: unknown = JSON.parse(serializedUser);
    if (!isAuthUser(user)) {
      await AsyncStorage.multiRemove([AUTH_TOKEN_KEY, AUTH_USER_KEY]);
      return null;
    }
    return {token, user};
  } catch {
    await AsyncStorage.multiRemove([AUTH_TOKEN_KEY, AUTH_USER_KEY]);
    return null;
  }
};

export const updateStoredSessionUser = async (
  updatedUser: Pick<AuthUser, 'user_id' | 'name' | 'username'>,
): Promise<void> => {
  const session = await getStoredSession();
  if (!session || session.user.user_id !== updatedUser.user_id) {
    throw new Error('Your session could not be updated. Please sign in again.');
  }

  await AsyncStorage.setItem(
    AUTH_USER_KEY,
    JSON.stringify({
      ...session.user,
      name: updatedUser.name,
      username: updatedUser.username,
    }),
  );
};

export const getStoredToken = async (): Promise<string | null> => {
  const token = await AsyncStorage.getItem(AUTH_TOKEN_KEY);
  return token?.trim() ? token : null;
};

export const authenticatedFetch = async (
  input: RequestInfo,
  init: RequestInit = {},
): Promise<Response> => {
  const token = await getStoredToken();
  const headers = new Headers(init.headers);

  if (token) {
    headers.set('Authorization', `Bearer ${token}`);
  }

  const response = await fetch(input, {...init, headers});

  if (response.status === 401) {
    await handleUnauthorizedResponse();
  }

  return response;
};

export const handleUnauthorizedResponse = async (): Promise<never> => {
  await logout();
  sessionExpiredHandler?.();
  throw new Error('Your session has expired or is invalid. Please sign in again.');
};

export const setSessionExpiredHandler = (
  handler: (() => void) | null,
): void => {
  sessionExpiredHandler = handler;
};

export const logout = async (): Promise<void> => {
  await AsyncStorage.multiRemove([AUTH_TOKEN_KEY, AUTH_USER_KEY]);
};
