const ws = new WebSocket(`ws://${location.host}`);
let myId = null;
let isBroadcaster = false;
let localStream = null;
const pcs = {};
const listenersDiv = document.getElementById('listeners');

const musicSelect = document.getElementById('musicSelect');
const hostAudio = document.getElementById('hostAudio');
const btnPlay = document.getElementById('btnPlay');
const btnStop = document.getElementById('btnStop');
const fileInput = document.getElementById('fileInput');
const btnUpload = document.getElementById('btnUpload');
const uploadResult = document.getElementById('uploadResult');

// Nút mic mới
const btnMic = document.getElementById('btnMic');
const micPreview = document.getElementById('micPreview');

ws.onopen = () => {
  console.log('WS connected');
  ws.send(JSON.stringify({ type: 'register', role: 'listener' }));
  fetchMusicList();
};

ws.onmessage = async (evt) => {
  const data = JSON.parse(evt.data);

  if (data.type === 'id') {
    myId = data.id;
    return;
  }

  if (data.type === 'new-listener' && isBroadcaster) {
    await createOfferForListener(data.id);
    return;
  }

  if (data.type === 'offer' && !isBroadcaster) {
    await handleOffer(data.from, data.payload);
    return;
  }

  if (data.type === 'answer' && isBroadcaster) {
    const pc = pcs[data.from];
    if (pc) await pc.setRemoteDescription(new RTCSessionDescription(data.payload));
    return;
  }

  if (data.type === 'ice') {
    const pc = pcs[data.from];
    if (pc && data.payload) {
      try { await pc.addIceCandidate(new RTCIceCandidate(data.payload)); } catch(e) { console.warn(e); }
    }
    return;
  }
};

async function fetchMusicList() {
  const r = await fetch('/music-list');
  const j = await r.json();
  musicSelect.innerHTML = '';
  j.files.forEach(f => {
    const o = document.createElement('option');
    o.value = f;
    o.textContent = f;
    musicSelect.appendChild(o);
  });
  if (j.files.length) {
    hostAudio.src = `/music/${encodeURIComponent(j.files[0])}`;
  }
}

btnUpload.onclick = async () => {
  const file = fileInput.files[0];
  if (!file) return alert('Chọn file nhạc để upload');
  const fd = new FormData();
  fd.append('music', file);
  const res = await fetch('/upload', { method: 'POST', body: fd });
  const j = await res.json();
  uploadResult.textContent = j.ok ? 'Upload thành công' : 'Upload lỗi';
  if (j.ok) await fetchMusicList();
};

async function createPeerConnection(remoteId, addLocal=false) {
  const pc = new RTCPeerConnection();

  pc.onicecandidate = ev => {
    if (ev.candidate) {
      ws.send(JSON.stringify({ type: 'ice', to: remoteId, payload: ev.candidate }));
    }
  };

  pc.ontrack = ev => {
    if (!isBroadcaster) {
      const audio = document.createElement('audio');
      audio.autoplay = true;
      audio.controls = true;
      audio.srcObject = ev.streams[0];

      audio.addEventListener('play', () => console.log('Audio is playing'));
      audio.addEventListener('error', e => console.error('Audio play error', e));

      listenersDiv.appendChild(audio);
    }
  };

  if (addLocal && localStream) {
    localStream.getTracks().forEach(t => pc.addTrack(t, localStream));
  }

  pcs[remoteId] = pc;
  return pc;
}

async function createOfferForListener(listenerId) {
  const pc = await createPeerConnection(listenerId, true);
  const offer = await pc.createOffer();
  await pc.setLocalDescription(offer);
  ws.send(JSON.stringify({ type: 'offer', to: listenerId, payload: offer }));
}

async function handleOffer(fromId, offer) {
  const pc = await createPeerConnection(fromId, false);
  await pc.setRemoteDescription(new RTCSessionDescription(offer));
  const answer = await pc.createAnswer();
  await pc.setLocalDescription(answer);
  ws.send(JSON.stringify({ type: 'answer', to: fromId, payload: answer }));
}

btnPlay.onclick = async () => {
  if (!musicSelect.value) return alert('Chọn 1 bài trong danh sách');
  hostAudio.src = `/music/${encodeURIComponent(musicSelect.value)}`;
  hostAudio.crossOrigin = "anonymous";

  try {
    await hostAudio.play();
    localStream = hostAudio.captureStream();
    startBroadcast();
  } catch (e) {
    console.error('captureStream/play error', e);
    alert('Trình duyệt cần HTTPS hoặc localhost để stream.');
  }
};

btnStop.onclick = stopBroadcast;

// ==== Mới thêm ====
// Phát từ mic / jack 3.5
btnMic.onclick = async () => {
  try {
    const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
    micPreview.srcObject = stream;
    localStream = stream;
    startBroadcast();
  } catch (err) {
    alert('Không thể truy cập mic: ' + err.message);
  }
};

// Bắt đầu phát
function startBroadcast() {
  isBroadcaster = true;
  ws.send(JSON.stringify({ type: 'register', role: 'broadcaster' }));
  btnPlay.disabled = true;
  btnMic.disabled = true;
  btnStop.disabled = false;
}

// Dừng phát
function stopBroadcast() {
  if (localStream) {
    localStream.getTracks().forEach(t => t.stop());
    localStream = null;
  }
  isBroadcaster = false;
  ws.send(JSON.stringify({ type: 'register', role: 'listener' }));
  btnPlay.disabled = false;
  btnMic.disabled = false;
  btnStop.disabled = true;
  Object.values(pcs).forEach(pc => pc.close());
  for (const k in pcs) delete pcs[k];
}
