export function readCloudConfig(value) {
  if (!value) return null;
  try {
    const { apiKey, appId, authDomain, projectId } = JSON.parse(value);
    if ([apiKey, appId, authDomain, projectId].some(field => typeof field !== 'string' || !field)
        || !/^[a-z0-9-]+(?:\.[a-z0-9-]+)+$/i.test(authDomain) || !/^[a-z0-9-]{1,63}$/.test(projectId)) return null;
    return { apiKey, appId, authDomain, projectId };
  } catch {
    return null;
  }
}
