/** 아직 연결되지 않은 발화 서비스는 오디오를 내보내지 않는다. */
export function createBff() {
  return (_request, response) => response.writeHead(503).end();
}
