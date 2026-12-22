// 浏览器可能复用进程。每个页面各自持有一条连接，最小化不会断开。
if (typeof EventSource !== 'undefined') {
  const connect = () => new EventSource('/api/desktop-session');
  let session = connect();
  window.addEventListener('pageshow', (event) => {
    if (event.persisted) session = connect();
  });
  window.addEventListener('pagehide', () => session?.close());
}
