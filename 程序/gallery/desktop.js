const {startServer} = require('./server');
process.stdin.resume();
process.stdin.on('end', () => process.exit(0));
startServer({port: 37419})
  .catch(err => {
    if (err.code !== 'EADDRINUSE') throw err;
    return startServer({port: 0});
  })
  .then(({port}) => process.stdout.write('READY ' + port + '\n'))
  .catch(err => { console.error(err); process.exit(1); });
