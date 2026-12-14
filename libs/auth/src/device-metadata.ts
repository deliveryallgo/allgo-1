export interface SessionDeviceMetadata {
  installationId: string;
  deviceName: string;
  deviceType: string;
  os: string | null;
  browser: string | null;
  appVersion: string | null;
  userAgent: string | null;
}

const KNOWN_DEVICE_TYPES = new Set(['web', 'ios', 'android', 'mobile', 'tablet']);

function inferDeviceType(headers: Headers | null | undefined, userAgent: string | null): string {
  const rawType = headers?.get('x-device-type')?.trim().toLowerCase() ?? '';
  if (KNOWN_DEVICE_TYPES.has(rawType)) {
    return rawType;
  }

  const platform = headers?.get('x-app-platform')?.trim().toLowerCase() ?? '';
  if (platform === 'ios' || platform === 'android' || platform === 'mobile') {
    return platform;
  }

  if (userAgent) {
    if (/okhttp|dalvik/i.test(userAgent)) {
      return 'android';
    }
    if (/cfnetwork|darwin/i.test(userAgent) && !/mozilla\//i.test(userAgent)) {
      return 'ios';
    }
    if (/expo/i.test(userAgent)) {
      if (/android/i.test(userAgent)) return 'android';
      if (/ios|darwin|cfnetwork/i.test(userAgent)) return 'ios';
      return 'mobile';
    }
  }

  return 'web';
}

function inferOs(
  headers: Headers | null | undefined,
  deviceType: string,
  userAgent: string | null,
): string | null {
  const rawOs = headers?.get('x-device-os')?.trim();
  if (rawOs) {
    return rawOs.slice(0, 64);
  }

  if (deviceType === 'ios') return 'iOS';
  if (deviceType === 'android') return 'Android';

  if (userAgent) {
    if (/iphone|ipad|ipod/i.test(userAgent)) return 'iOS';
    if (/android/i.test(userAgent)) return 'Android';
    if (/mac os x|macintosh/i.test(userAgent)) return 'macOS';
    if (/windows/i.test(userAgent)) return 'Windows';
    if (/linux/i.test(userAgent)) return 'Linux';
  }

  return null;
}

function inferBrowserName(userAgent: string | null): string | null {
  if (!userAgent) return null;
  if (/edg\//i.test(userAgent)) return 'Edge';
  if (/opr\//i.test(userAgent) || /opera/i.test(userAgent)) return 'Opera';
  if (/chrome\//i.test(userAgent) && !/chromium/i.test(userAgent)) return 'Chrome';
  if (/firefox\//i.test(userAgent)) return 'Firefox';
  if (/safari\//i.test(userAgent) && !/chrome\//i.test(userAgent)) return 'Safari';
  return null;
}

export function resolveSessionDeviceMetadata(
  headers: Headers | null | undefined,
  sessionUserAgent: string | null | undefined,
  sessionId: string,
): SessionDeviceMetadata {
  const userAgent = sessionUserAgent?.trim() || headers?.get('user-agent')?.trim() || null;
  const deviceType = inferDeviceType(headers, userAgent);
  const os = inferOs(headers, deviceType, userAgent);

  const rawDeviceName = headers?.get('x-device-name')?.trim();
  let deviceName: string;
  if (rawDeviceName) {
    deviceName = rawDeviceName.slice(0, 120);
  } else if (deviceType === 'ios') {
    deviceName = 'iOS Device';
  } else if (deviceType === 'android') {
    deviceName = 'Android Device';
  } else if (deviceType === 'mobile') {
    deviceName = 'Mobile Device';
  } else {
    const browserName = inferBrowserName(userAgent);
    deviceName = browserName ? (os ? `${browserName} on ${os}` : browserName) : 'Browser Session';
  }

  const rawDeviceId = headers?.get('x-device-id')?.trim();
  const installationId = rawDeviceId || `${deviceType}-${sessionId}`;
  const appVersion = headers?.get('x-app-version')?.trim() || null;

  return {
    installationId,
    deviceName,
    deviceType,
    os,
    browser: userAgent ? userAgent.slice(0, 120) : null,
    appVersion,
    userAgent,
  };
}
