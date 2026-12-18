// 모든 놀이가 함께 쓰는 부분: 화면, 카메라와 몸 인식, 소리, 공통 그림

// 몸 인식 라이브러리와 모델 (프로토타입에서는 CDN에서 불러옴)
const VISION = 'https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@0.10.14'
const MODEL = 'https://storage.googleapis.com/mediapipe-models/pose_landmarker/pose_landmarker_lite/float16/1/pose_landmarker_lite.task'

export const W = 960, H = 540
export const RED = '#e63946', GREEN = '#2a9d5c', GOLD = '#ffcf40', CREAM = '#f4f1de', NAVY = '#0a1a3f'
const BULBS = [RED, GOLD, '#4cc9f0', '#52d681']

export const canvas = document.getElementById('game')
export const ctx = canvas.getContext('2d')
const video = document.getElementById('cam')

const flakes = Array.from({ length: 70 }, () => ({
  x: Math.random() * W, y: Math.random() * H,
  r: 1 + Math.random() * 2.5, v: 20 + Math.random() * 40, p: Math.random() * 6.28,
}))

let model = null, camOn = false
let lastVideoTime = -1, lastSeen = 0
let heads = [] // 화면에 보이는 사람들의 머리 (루돌프 뿔을 그릴 자리)
let audio // 효과음용 AudioContext (첫 버튼 클릭 때 만듦)

export const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v))

// e.code를 써서 한글 입력 상태에서도 A, D 키가 동작하게 함
const keys = {}
addEventListener('keydown', e => { keys[e.code] = true })
addEventListener('keyup', e => { keys[e.code] = false })

// 소리는 사용자가 버튼을 누른 뒤에만 낼 수 있음
export function unlockAudio() {
  audio ??= new AudioContext()
}

// 효과음: 음원 파일 없이 소리를 합성함
export function tone(freq, dur, type, vol, delay = 0, slideTo) {
  if (!audio) return
  const t = audio.currentTime + delay
  const osc = audio.createOscillator(), gain = audio.createGain()
  osc.type = type
  osc.frequency.setValueAtTime(freq, t)
  if (slideTo) osc.frequency.exponentialRampToValueAtTime(slideTo, t + dur)
  gain.gain.setValueAtTime(vol, t)
  gain.gain.exponentialRampToValueAtTime(0.001, t + dur)
  osc.connect(gain).connect(audio.destination)
  osc.start(t)
  osc.stop(t + dur)
}
export const sfx = {
  miss() { tone(330, 0.45, 'sawtooth', 0.08, 0, 110) }, // 내려가는 소리
  win() { [523, 659, 784, 1047].forEach((f, i) => tone(f, 0.25, 'triangle', 0.15, i * 0.12)) },
}

// 놀이하는 사람: 1인용은 빨강, 2인용은 왼쪽 빨강과 오른쪽 초록
// wrist: 따라갈 손목 번호(15 왼손, 16 오른손)
export function makePlayers(mode) {
  const player = (x, color, dark, left, right) => ({ x, target: x, color, dark, left, right, wrist: 15 })
  return mode === 1
    ? [player(W / 2, RED, '#8f1d27', 'ArrowLeft', 'ArrowRight')]
    : [
      player(W * 0.25, RED, '#8f1d27', 'KeyA', 'KeyD'),
      player(W * 0.75, GREEN, '#17603a', 'ArrowLeft', 'ArrowRight'),
    ]
}

// 키보드 입력을 더하고, 목표 위치(손 위치)로 부드럽게 따라가게 함
export function steer(p, dt, lo, hi) {
  if (keys[p.left]) p.target -= 700 * dt
  if (keys[p.right]) p.target += 700 * dt
  p.target = clamp(p.target, lo, hi)
  p.x += (p.target - p.x) * Math.min(1, dt * 12)
}

export async function initCamera() {
  const stream = await navigator.mediaDevices.getUserMedia({
    audio: false,
    video: { width: { ideal: 1280 }, height: { ideal: 720 }, facingMode: 'user' },
  })
  video.srcObject = stream
  await video.play()
  const { FilesetResolver, PoseLandmarker } = await import(`${VISION}/vision_bundle.mjs`)
  const files = await FilesetResolver.forVisionTasks(`${VISION}/wasm`)
  model = await PoseLandmarker.createFromOptions(files, {
    baseOptions: { modelAssetPath: MODEL, delegate: 'CPU' },
    runningMode: 'VIDEO',
    numPoses: 2,
  })
  camOn = true
}

// 화면에 보이는 손바닥 위치를 각 사람의 목표 위치(target)로 넣어 줌
export function track(now, players) {
  if (!model || video.readyState < 2 || video.currentTime === lastVideoTime) return
  lastVideoTime = video.currentTime
  const people = model.detectForVideo(video, now).landmarks
  heads = []
  if (!people.length) return
  if (people.length >= players.length) lastSeen = now

  // 영상 좌표(0~1)를 거울처럼 뒤집힌 화면 좌표로 바꿈 (배경에 그리는 방식과 같음)
  const s = Math.max(W / video.videoWidth, H / video.videoHeight)
  const sx = x => W / 2 + (0.5 - x) * video.videoWidth * s
  const sy = y => H / 2 + (y - 0.5) * video.videoHeight * s

  // 양쪽 귀(7, 8)로 머리 위치, 크기, 기울기를 구하고 코(0) 위치를 함께 기억함
  heads = people.map(lm => {
    const ax = sx(lm[7].x), ay = sy(lm[7].y), bx = sx(lm[8].x), by = sy(lm[8].y)
    return {
      x: (ax + bx) / 2, y: (ay + by) / 2, size: Math.hypot(bx - ax, by - ay), tilt: Math.atan2(by - ay, bx - ax),
      noseX: sx(lm[0].x), noseY: sy(lm[0].y),
    }
  })
  const follow = (p, lm) => {
    // 더 높이 든 손을 따라감. 두 손 높이가 비슷할 때 왔다 갔다 하지 않도록 여유를 둠
    const other = p.wrist === 15 ? 16 : 15
    if (lm[other].y < lm[p.wrist].y - 0.08) p.wrist = other
    // 손바닥 자리: 손목, 새끼손가락, 집게손가락 뿌리의 가운데
    const w = p.wrist
    p.target = sx((lm[w].x + lm[w + 2].x + lm[w + 4].x) / 3)
  }
  const bodyX = lm => sx((lm[11].x + lm[12].x) / 2)

  if (players.length === 1) {
    follow(players[0], people[0])
  } else if (people.length >= 2) {
    // 화면에서 왼쪽에 선 사람이 빨강, 오른쪽이 초록
    people.sort((a, b) => bodyX(a) - bodyX(b))
    follow(players[0], people[0])
    follow(players[1], people[1])
  } else {
    // 한 사람만 보이면 가까운 쪽만 움직임
    const x = bodyX(people[0])
    follow(Math.abs(players[0].target - x) <= Math.abs(players[1].target - x) ? players[0] : players[1], people[0])
  }
}

// 밤하늘과, 거울처럼 뒤집은 카메라 영상 (글자와 그림이 보이도록 살짝만 어둡게)
export function drawSky() {
  const sky = ctx.createLinearGradient(0, 0, 0, H)
  sky.addColorStop(0, '#0a1a3f')
  sky.addColorStop(1, '#2b4a8a')
  ctx.fillStyle = sky
  ctx.fillRect(0, 0, W, H)

  if (camOn && video.videoWidth) {
    const s = Math.max(W / video.videoWidth, H / video.videoHeight)
    const vw = video.videoWidth * s, vh = video.videoHeight * s
    ctx.save()
    ctx.globalAlpha = 0.85
    ctx.translate(W, 0)
    ctx.scale(-1, 1)
    ctx.drawImage(video, (W - vw) / 2, (H - vh) / 2, vw, vh)
    ctx.restore()
  }
}

// 내리는 눈과 반짝이는 꼬마전구
export function drawSnow(now) {
  ctx.fillStyle = 'rgba(255,255,255,0.8)'
  for (const f of flakes) {
    ctx.beginPath()
    ctx.arc(f.x + Math.sin(now / 1000 + f.p) * 12, (f.y + now / 1000 * f.v) % H, f.r, 0, Math.PI * 2)
    ctx.fill()
  }

  ctx.strokeStyle = '#1b2a1b'
  ctx.lineWidth = 2
  ctx.beginPath()
  for (let i = 0; i <= 24; i++) ctx.lineTo(i * 40, 8 + (i % 2) * 8)
  ctx.stroke()
  for (let i = 0; i < 24; i++) {
    ctx.globalAlpha = 0.55 + 0.45 * Math.sin(now / 400 + i * 1.7)
    ctx.fillStyle = BULBS[i % BULBS.length]
    ctx.beginPath()
    ctx.arc(i * 40 + 20, 15, 5, 0, Math.PI * 2)
    ctx.fill()
  }
  ctx.globalAlpha = 1
}

// 머리 위 짧은 루돌프 뿔과 빨간 코. 귀 사이 거리를 1로 놓고 그림
function drawRudolph(h) {
  ctx.save()
  ctx.translate(h.x, h.y)
  ctx.rotate(h.tilt)
  ctx.scale(h.size, h.size)
  ctx.translate(0, -0.75) // 귀 높이에서 정수리 쪽으로
  ctx.lineCap = 'round'
  ctx.lineJoin = 'round'
  for (const [color, width] of [['#4a2c12', 0.26], ['#a8703a', 0.17]]) {
    ctx.strokeStyle = color
    ctx.lineWidth = width
    for (const side of [1, -1]) {
      ctx.beginPath()
      ctx.moveTo(side * 0.28, 0)
      ctx.quadraticCurveTo(side * 0.3, -0.3, side * 0.48, -0.5) // 큰 가지
      ctx.moveTo(side * 0.33, -0.3)
      ctx.lineTo(side * 0.16, -0.46) // 안쪽 가지
      ctx.stroke()
    }
  }
  ctx.restore()

  // 빨간 코와 반짝임
  const r = h.size * 0.17
  ctx.fillStyle = RED
  ctx.strokeStyle = '#8f1d27'
  ctx.lineWidth = r * 0.2
  ctx.beginPath()
  ctx.arc(h.noseX, h.noseY, r, 0, Math.PI * 2)
  ctx.fill()
  ctx.stroke()
  ctx.fillStyle = 'rgba(255,255,255,0.8)'
  ctx.beginPath()
  ctx.arc(h.noseX - r * 0.35, h.noseY - r * 0.35, r * 0.28, 0, Math.PI * 2)
  ctx.fill()
}

export function drawHeads() {
  heads.forEach(drawRudolph)
}

// 밝은 카메라 영상 위에서도 읽히도록 테두리를 두른 글자
export function label(text, x, y, color = '#fff') {
  ctx.strokeStyle = NAVY
  ctx.lineWidth = 5
  ctx.lineJoin = 'round'
  ctx.strokeText(text, x, y)
  ctx.fillStyle = color
  ctx.fillText(text, x, y)
}

export function hudFont() {
  ctx.font = 'bold 22px "Malgun Gothic", sans-serif'
  ctx.textBaseline = 'top'
}

// 놀이 중 안내: 카메라가 없거나 사람이 안 보일 때
export function drawHints(now, count) {
  hudFont()
  ctx.textAlign = 'center'
  if (!camOn) label(count === 1 ? '카메라 없음 · 키보드 ← → 로 움직여요' : '카메라 없음 · 빨강 A D · 초록 ← →', W / 2, 300)
  else if (now - lastSeen > 1000) label(count === 1 ? '카메라 앞에 서 주세요' : '두 사람이 카메라 앞에 나란히 서 주세요', W / 2, 300)
}
