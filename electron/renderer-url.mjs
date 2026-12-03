export const pagesURL = 'https://dev-parkjh.github.io/di-ddak/';

export function rendererURL(packaged, developmentURL) {
  if (packaged || !developmentURL) return pagesURL;
  const url = new URL(developmentURL);
  if (url.protocol !== 'http:' || url.hostname !== '127.0.0.1' || url.href !== url.origin + '/') {
    throw new Error('로컬 개발 서버 주소를 확인해 주세요.');
  }
  return url.href;
}
