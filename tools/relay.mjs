// A tiny stand-in for the public relays that introduce players, for testing on one machine.
// Needs: npm i --no-save ws. Then: node tools/relay.mjs 7777
import { WebSocketServer } from 'ws';
const subs = new Map();
const matches = (f, e) => (!f.kinds || f.kinds.includes(e.kind)) && (!f.since || e.created_at >= f.since) && Object.entries(f).every(([k, v]) => !k.startsWith('#') || e.tags.some((t) => t[0] === k.slice(1) && v.includes(t[1])));
new WebSocketServer({ port: Number(process.argv[2] ?? 7777) }).on('connection', (ws) => {
  subs.set(ws, new Map());
  ws.on('close', () => subs.delete(ws));
  ws.on('message', (raw) => {
    const [type, a, ...filters] = JSON.parse(raw);
    if (type === 'REQ') { subs.get(ws).set(a, filters); ws.send(JSON.stringify(['EOSE', a])); }
    if (type === 'CLOSE') subs.get(ws).delete(a);
    if (type === 'EVENT') {
      ws.send(JSON.stringify(['OK', a.id, true, '']));
      for (const [other, list] of subs) for (const [id, fs] of list) if (fs.some((f) => matches(f, a))) other.send(JSON.stringify(['EVENT', id, a]));
    }
  });
});
