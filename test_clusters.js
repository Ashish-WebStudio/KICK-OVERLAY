const WebSocket = require('ws');

const clusters = ['us2', 'us3', 'mt1', 'eu', 'ap1', 'ap2', 'ap3', 'ap4', 'sa1'];
const key = '32cbd69e4b950bf97679';

for (const cluster of clusters) {
  const host = cluster === 'mt1' ? 'ws.pusherapp.com' : `ws-${cluster}.pusher.com`;
  const url = `wss://${host}/app/${key}?protocol=7&client=js&version=8.4.0&flash=false`;
  try {
    const ws = new WebSocket(url);
    ws.on('open', () => {
      console.log(`[${cluster}] Connected!`);
      ws.send(JSON.stringify({ event: 'pusher:subscribe', data: { auth: '', channel: 'chatrooms.6784032.v2' } }));
    });
    ws.on('message', (d) => {
      console.log(`[${cluster}] Message:`, d.toString());
    });
    ws.on('error', (e) => {
      // ignore
    });
  } catch (e) {}
}
