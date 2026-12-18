// 몸 인식 라이브러리와 모델 (프로토타입에서는 CDN에서 불러옴)
const VISION = 'https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@0.10.14'
const MODEL = 'https://storage.googleapis.com/mediapipe-models/pose_landmarker/pose_landmarker_lite/float16/1/pose_landmarker_lite.task'

const W = 960, H = 540
const PADDLE_H = 16, PADDLE_Y = 500
const BALL_R = 10, BALL_SPEED = 380
const COLS = 10, ROWS = 5
const BRICK_W = 84, BRICK_H = 24, GAP = 8, BRICK_LEFT = 24, BRICK_TOP = 70
const RED = '#e63946', GREEN = '#2a9d5c', GOLD = '#ffcf40', CREAM = '#f4f1de'
// 선물 상자 줄마다 [상자 색, 리본 색]
const GIFTS = [[RED, GOLD], [GREEN, GOLD], [CREAM, RED], [RED, GOLD], [GREEN, GOLD]]
const BULBS = [RED, GOLD, '#4cc9f0', '#52d681']

const canvas = document.getElementById('game')
const ctx = canvas.getContext('2d')
const video = document.getElementById('cam')
const overlay = document.getElementById('overlay')
const title = document.getElementById('title')
const msg = document.getElementById('msg')
const startBtn = document.getElementById('start')
const modeBtns = document.querySelectorAll('#modes button')

const flakes = Array.from({ length: 70 }, () => ({
  x: Math.random() * W, y: Math.random() * H,
  r: 1 + Math.random() * 2.5, v: 20 + Math.random() * 40, p: Math.random() * 6.28,
}))

let state = 'menu' // 'menu' | 'play' | 'over'
let mode = 1 // 인원
let model = null, camTried = false, camOn = false
let lastVideoTime = -1, lastSeen = 0
let bricks, score, lives, players, pw, ball, launchAt
let server // 공을 띄우는 사람
const keys = {}

const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v))

function reset() {
  bricks = []
  for (let r = 0; r < ROWS; r++)
    for (let c = 0; c < COLS; c++)
      bricks.push({ x: BRICK_LEFT + c * (BRICK_W + GAP), y: BRICK_TOP + r * (BRICK_H + GAP), gift: GIFTS[r] })
  score = 0
  lives = 3
  const player = (x, color, left, right) => ({ x, target: x, color, left, right })
  if (mode === 1) {
    pw = 170
    players = [player(W / 2, RED, 'ArrowLeft', 'ArrowRight')]
  } else {
    pw = 140
    players = [player(W * 0.3, RED, 'KeyA', 'KeyD'), player(W * 0.7, GREEN, 'ArrowLeft', 'ArrowRight')]
  }
  server = 0
  resetBall()
}

// 공을 막대 위에 올려 두고 잠시 뒤 발사
function resetBall() {
  ball = { x: players[server].x, y: PADDLE_Y - BALL_R, vx: 0, vy: 0, stuck: true }
  launchAt = performance.now() + 1200
}

function end(win) {
  state = 'over'
  title.textContent = win ? '모두 깼어요! 🎉' : '게임 끝'
  msg.textContent = `점수 ${score}점`
  startBtn.textContent = '다시 하기'
  overlay.hidden = false
}

async function initCamera() {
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

// 양 어깨의 가운데를 몸 위치로 보고 막대 목표 위치를 정함
function track(now) {
  if (!model || video.readyState < 2 || video.currentTime === lastVideoTime) return
  lastVideoTime = video.currentTime
  // 거울처럼 좌우 반전한 몸 위치 (0~1)
  const xs = model.detectForVideo(video, now).landmarks.map(lm => 1 - (lm[11].x + lm[12].x) / 2)
  if (!xs.length) return
  if (xs.length >= players.length) lastSeen = now
  // 카메라 화면 가운데 60%만 움직여도 막대가 끝에서 끝까지 가도록 함
  const toTarget = x => pw / 2 + clamp((x - 0.2) / 0.6, 0, 1) * (W - pw)
  if (players.length === 1) {
    players[0].target = toTarget(xs[0])
  } else if (xs.length >= 2) {
    // 화면에서 왼쪽에 선 사람이 빨강, 오른쪽이 초록
    xs.sort((a, b) => a - b)
    players[0].target = toTarget(xs[0])
    players[1].target = toTarget(xs[1])
  } else {
    // 한 사람만 보이면 가까운 쪽 막대만 움직임
    const t = toTarget(xs[0])
    const near = Math.abs(players[0].target - t) <= Math.abs(players[1].target - t) ? players[0] : players[1]
    near.target = t
  }
}

function update(dt, now) {
  for (const p of players) {
    if (keys[p.left]) p.target -= 700 * dt
    if (keys[p.right]) p.target += 700 * dt
    p.target = clamp(p.target, pw / 2, W - pw / 2)
    p.x += (p.target - p.x) * Math.min(1, dt * 12)
  }

  if (ball.stuck) {
    ball.x = players[server].x
    if (now >= launchAt) {
      const a = (Math.random() - 0.5) * Math.PI / 3
      ball.vx = Math.sin(a) * BALL_SPEED
      ball.vy = -Math.cos(a) * BALL_SPEED
      ball.stuck = false
    }
    return
  }

  ball.x += ball.vx * dt
  ball.y += ball.vy * dt

  // 벽
  if (ball.x < BALL_R) { ball.x = BALL_R; ball.vx = Math.abs(ball.vx) }
  if (ball.x > W - BALL_R) { ball.x = W - BALL_R; ball.vx = -Math.abs(ball.vx) }
  if (ball.y < BALL_R) { ball.y = BALL_R; ball.vy = Math.abs(ball.vy) }

  // 막대: 맞은 위치에 따라 튕기는 각도가 달라짐 (최대 60도)
  if (ball.vy > 0 && ball.y + BALL_R >= PADDLE_Y && ball.y - BALL_R <= PADDLE_Y + PADDLE_H) {
    for (const p of players) {
      const off = ball.x - p.x
      if (Math.abs(off) > pw / 2 + BALL_R) continue
      const a = clamp(off / (pw / 2), -1, 1) * Math.PI / 3
      ball.vx = Math.sin(a) * BALL_SPEED
      ball.vy = -Math.cos(a) * BALL_SPEED
      ball.y = PADDLE_Y - BALL_R
      break
    }
  }

  // 바닥으로 떨어짐: 다음 공은 다른 사람이 띄움
  if (ball.y - BALL_R > H) {
    lives--
    server = (server + 1) % players.length
    if (lives === 0) end(false)
    else resetBall()
    return
  }

  // 블록
  for (let i = 0; i < bricks.length; i++) {
    const b = bricks[i]
    const dx = ball.x - clamp(ball.x, b.x, b.x + BRICK_W)
    const dy = ball.y - clamp(ball.y, b.y, b.y + BRICK_H)
    if (dx * dx + dy * dy > BALL_R * BALL_R) continue
    if (Math.abs(dx) > Math.abs(dy)) ball.vx = -ball.vx
    else ball.vy = -ball.vy
    bricks.splice(i, 1)
    score += 10
    if (!bricks.length) end(true)
    break
  }
}

function drawBackground(now) {
  const sky = ctx.createLinearGradient(0, 0, 0, H)
  sky.addColorStop(0, '#0a1a3f')
  sky.addColorStop(1, '#2b4a8a')
  ctx.fillStyle = sky
  ctx.fillRect(0, 0, W, H)

  // 카메라 영상을 거울처럼 뒤집어 배경에 흐리게 깔기
  if (camOn && video.videoWidth) {
    const s = Math.max(W / video.videoWidth, H / video.videoHeight)
    const vw = video.videoWidth * s, vh = video.videoHeight * s
    ctx.save()
    ctx.globalAlpha = 0.35
    ctx.translate(W, 0)
    ctx.scale(-1, 1)
    ctx.drawImage(video, (W - vw) / 2, (H - vh) / 2, vw, vh)
    ctx.restore()
  }

  // 눈 언덕
  ctx.fillStyle = 'rgba(255,255,255,0.85)'
  ctx.beginPath()
  ctx.moveTo(0, H)
  ctx.lineTo(0, H - 12)
  ctx.quadraticCurveTo(W * 0.25, H - 34, W * 0.5, H - 14)
  ctx.quadraticCurveTo(W * 0.75, H + 2, W, H - 22)
  ctx.lineTo(W, H)
  ctx.fill()

  // 내리는 눈
  ctx.fillStyle = 'rgba(255,255,255,0.8)'
  for (const f of flakes) {
    ctx.beginPath()
    ctx.arc(f.x + Math.sin(now / 1000 + f.p) * 12, (f.y + now / 1000 * f.v) % H, f.r, 0, Math.PI * 2)
    ctx.fill()
  }

  // 반짝이는 꼬마전구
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

// 선물 상자 모양 블록
function drawBrick(b) {
  ctx.fillStyle = b.gift[0]
  ctx.beginPath()
  ctx.roundRect(b.x, b.y, BRICK_W, BRICK_H, 5)
  ctx.fill()
  ctx.fillStyle = b.gift[1]
  ctx.fillRect(b.x + BRICK_W / 2 - 5, b.y, 10, BRICK_H)
  ctx.fillRect(b.x, b.y + BRICK_H / 2 - 2, BRICK_W, 4)
}

// 지팡이 사탕 무늬 막대
function drawPaddle(p) {
  const x = p.x - pw / 2
  ctx.save()
  ctx.beginPath()
  ctx.roundRect(x, PADDLE_Y, pw, PADDLE_H, 8)
  ctx.clip()
  ctx.fillStyle = '#fff'
  ctx.fillRect(x, PADDLE_Y, pw, PADDLE_H)
  ctx.fillStyle = p.color
  for (let s = x - PADDLE_H; s < x + pw; s += 24) {
    ctx.beginPath()
    ctx.moveTo(s, PADDLE_Y + PADDLE_H)
    ctx.lineTo(s + PADDLE_H, PADDLE_Y)
    ctx.lineTo(s + PADDLE_H + 10, PADDLE_Y)
    ctx.lineTo(s + 10, PADDLE_Y + PADDLE_H)
    ctx.fill()
  }
  ctx.restore()
}

function draw(now) {
  drawBackground(now)
  bricks.forEach(drawBrick)
  players.forEach(drawPaddle)

  // 눈덩이 공
  ctx.fillStyle = '#fff'
  ctx.beginPath()
  ctx.arc(ball.x, ball.y, BALL_R, 0, Math.PI * 2)
  ctx.fill()
  ctx.strokeStyle = '#bcd7ff'
  ctx.lineWidth = 3
  ctx.stroke()

  ctx.font = 'bold 22px "Malgun Gothic", sans-serif'
  ctx.textBaseline = 'top'
  ctx.fillStyle = '#fff'
  ctx.textAlign = 'left'
  ctx.fillText(`점수 ${score}`, 24, 30)
  ctx.fillStyle = '#ff6b7a'
  ctx.textAlign = 'right'
  ctx.fillText('❤'.repeat(lives), W - 24, 30)

  if (state !== 'play') return
  ctx.fillStyle = '#fff'
  ctx.textAlign = 'center'
  if (!camOn) ctx.fillText(mode === 1 ? '카메라 없음 · 키보드 ← → 로 움직여요' : '카메라 없음 · 빨강 A D · 초록 ← →', W / 2, 300)
  else if (now - lastSeen > 1000) ctx.fillText(mode === 1 ? '카메라 앞에 서 주세요' : '두 사람이 카메라 앞에 나란히 서 주세요', W / 2, 300)
}

let prev = performance.now()
function frame(now) {
  const dt = Math.min((now - prev) / 1000, 1 / 30)
  prev = now
  if (state === 'play') {
    track(now)
    update(dt, now)
  }
  draw(now)
  requestAnimationFrame(frame)
}

modeBtns.forEach(btn => {
  btn.onclick = () => {
    mode = Number(btn.dataset.mode)
    modeBtns.forEach(b => b.classList.toggle('on', b === btn))
  }
})

startBtn.onclick = async () => {
  if (!camTried) {
    camTried = true
    startBtn.disabled = true
    startBtn.textContent = '카메라 준비 중…'
    try { await initCamera() } catch (e) { console.warn('카메라 또는 몸 인식을 쓸 수 없음:', e) }
    startBtn.disabled = false
  }
  reset()
  state = 'play'
  overlay.hidden = true
}

// e.code를 써서 한글 입력 상태에서도 A, D 키가 동작하게 함
addEventListener('keydown', e => { keys[e.code] = true })
addEventListener('keyup', e => { keys[e.code] = false })

reset()
requestAnimationFrame(frame)
