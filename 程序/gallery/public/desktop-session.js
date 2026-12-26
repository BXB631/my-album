if (typeof EventSource !== 'undefined') {
  const connect = () => new EventSource('/api/desktop-session');
  let session = connect();
  window.addEventListener('pageshow', (event) => {
    if (event.persisted) session = connect();
  });
  window.addEventListener('pagehide', () => session?.close());
}
