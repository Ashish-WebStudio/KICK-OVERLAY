const WebSocket = require('ws');

const ws = new WebSocket('wss://ws.pusherapp.com/app/32cbd69e4b950bf97679?protocol=7&client=js&version=8.4.0&flash=false');

ws.on('open', function() {
  console.log('WS OPENED TO PUSHER ws.pusherapp.com');
  ws.send(JSON.stringify({
    event: 'pusher:subscribe',
    data: { auth: '', channel: 'chatrooms.6784032.v2' }
  }));
});

ws.on('message', function(data) {
  console.log('MSG RECEIVED:', data.toString());
  setTimeout(() => {
    ws.close();
    process.exit(0);
  }, 2000);
});

ws.on('error', function(err) {
  console.error('WS ERR:', err);
});
