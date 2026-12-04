export async function fetchPublicTiers(url: string, refresh: boolean) {
  function request(method: 'GET' | 'POST') {
    return fetch(url, {
      method, credentials: 'omit', cache: 'no-store',
      signal: AbortSignal.timeout(method === 'POST' ? 65_000 : 10_000)
    });
  }

  try {
    if (!refresh) {
      const cached = await request('GET');
      if (cached.status !== 204) return cached;
    }
    return await request('POST');
  } catch (error) {
    if (error instanceof TypeError) throw new Error('티어 서버에 연결할 수 없어 기존 자료를 표시합니다.');
    if (error instanceof DOMException && error.name === 'TimeoutError') throw new Error('티어 서버 응답이 늦어 기존 자료를 표시합니다.');
    throw error;
  }
}
