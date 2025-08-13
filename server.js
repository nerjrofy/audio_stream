// server.js
const express = require('express');
const http = require('http');
const WebSocket = require('ws');
const { v4: uuidv4 } = require('uuid');
const multer = require('multer');
const path = require('path');
const fs = require('fs');

const app = express();
const server = http.createServer(app);
const wss = new WebSocket.Server({ server });

// ==== Upload config ====
const musicDir = path.join(__dirname, 'public', 'music');
if (!fs.existsSync(musicDir)) fs.mkdirSync(musicDir, { recursive: true });

const storage = multer.diskStorage({
  destination: (req, file, cb) => cb(null, musicDir),
  filename: (req, file, cb) => {
    // Thêm timestamp để tránh ghi đè
    const uniqueName = Date.now() + '-' + file.originalname;
    cb(null, uniqueName);
  }
});

// Giới hạn kích thước 50MB & chỉ nhận file mp3/wav/ogg
const upload = multer({
  storage,
  limits: { fileSize: 50 * 1024 * 1024 },
  fileFilter: (req, file, cb) => {
    if (!/\.(mp3|wav|ogg)$/i.test(file.originalname)) {
      return cb(new Error('Chỉ cho phép file mp3, wav, ogg'));
    }
    cb(null, true);
  }
});

app.use(express.static('public'));

// ==== REST API ====
app.post('/upload', upload.single('music'), (req, res) => {
  if (!req.file) return res.status(400).send('No file uploaded');
  const files = fs.readdirSync(musicDir).filter(f => /\.(mp3|wav|ogg)$/i.test(f));
  res.json({ ok: true, files });
});

app.get('/music-list', (req, res) => {
  const files = fs.readdirSync(musicDir).filter(f => /\.(mp3|wav|ogg)$/i.test(f));
  res.json({ files });
});

// ==== WebSocket signaling ====
const clients = new Map();
let broadcasterId = null;

wss.on('connection', (ws) => {
  const id = uuidv4();
  ws.id = id;
  ws.role = 'listener';
  clients.set(id, ws);

  ws.send(JSON.stringify({ type: 'id', id }));

  ws.on('message', (msg) => {
    let data;
    try { data = JSON.parse(msg); } catch (e) { return; }

    if (data.type === 'register') {
      ws.role = data.role || 'listener';

      if (ws.role === 'broadcaster') {
        // Nếu đã có broadcaster cũ → hạ quyền / đóng
        if (broadcasterId && clients.has(broadcasterId) && broadcasterId !== id) {
          const oldBroadcaster = clients.get(broadcasterId);
          oldBroadcaster.role = 'listener';
          oldBroadcaster.send(JSON.stringify({ type: 'downgrade', reason: 'New broadcaster connected' }));
        }
        broadcasterId = id;
        console.log('Broadcaster registered', id);

        // Gửi danh sách listener đang chờ
        for (const [cid, cws] of clients) {
          if (cid !== id && cws.role === 'listener') {
            ws.send(JSON.stringify({ type: 'new-listener', id: cid }));
          }
        }
      } else {
        console.log('Listener registered', id);
        // Thông báo broadcaster về listener mới
        if (broadcasterId && clients.has(broadcasterId)) {
          clients.get(broadcasterId).send(JSON.stringify({ type: 'new-listener', id }));
        }
      }
      return;
    }

    // Forward offer/answer/ice
    if (['offer', 'answer', 'ice'].includes(data.type)) {
      const to = data.to;
      if (to && clients.has(to)) {
        clients.get(to).send(JSON.stringify({
          from: id,
          type: data.type,
          payload: data.payload
        }));
      }
      return;
    }
  });

  ws.on('close', () => {
    clients.delete(id);
    if (broadcasterId === id) {
      broadcasterId = null;
      console.log('Broadcaster disconnected');
    } else {
      // Thông báo broadcaster listener rời
      if (broadcasterId && clients.has(broadcasterId)) {
        clients.get(broadcasterId).send(JSON.stringify({ type: 'listener-left', id }));
      }
    }
  });
});

server.listen(3000, '0.0.0.0', () => {
  console.log('Server running on http://0.0.0.0:3000');
});
