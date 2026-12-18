// 몸 인식 라이브러리와 모델 (프로토타입에서는 CDN에서 불러옴)
const VISION = 'https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@0.10.14'
const MODEL = 'https://storage.googleapis.com/mediapipe-models/pose_landmarker/pose_landmarker_lite/float16/1/pose_landmarker_lite.task'

const W = 960, H = 540
const PADDLE_H = 16, PADDLE_Y = 500
const BALL_R = 10, BALL_SPEED = 380
const COLS = 10, ROWS = 5
const BRICK_W = 84, BRICK_H = 24, GAP = 8, BRICK_LEFT = 24, BRICK_TOP = 70
const RED = '#e63946', GREEN = '#2a9d5c', GOLD = '#ffcf40', CREAM = '#f4f1de', NAVY = '#0a1a3f'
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
let heads = [] // 화면에 보이는 사람들의 머리 (루돌프 뿔을 그릴 자리)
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
  // wrist: 따라갈 손목 번호(15 왼손, 16 오른손), hand: 화면에서의 손 위치
  const player = (x, color, left, right) => ({ x, target: x, color, left, right, wrist: 15, hand: null })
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

// 화면에 보이는 손 위치 바로 아래로 막대가 따라가게 함
function track(now) {
  if (!model || video.readyState < 2 || video.currentTime === lastVideoTime) return
  lastVideoTime = video.currentTime
  const people = model.detectForVideo(video, now).landmarks
  for (const p of players) p.hand = null
  heads = []
  if (!people.length) return
  if (people.length >= players.length) lastSeen = now

  // 영상 좌표(0~1)를 거울처럼 뒤집힌 화면 좌표로 바꿈 (배경에 그리는 방식과 같음)
  const s = Math.max(W / video.videoWidth, H / video.videoHeight)
  const sx = x => W / 2 + (0.5 - x) * video.videoWidth * s
  const sy = y => H / 2 + (y - 0.5) * video.videoHeight * s

  // 양쪽 귀(7, 8)로 머리 위치, 크기, 기울기를 구함
  heads = people.map(lm => {
    const ax = sx(lm[7].x), ay = sy(lm[7].y), bx = sx(lm[8].x), by = sy(lm[8].y)
    return { x: (ax + bx) / 2, y: (ay + by) / 2, size: Math.hypot(bx - ax, by - ay), tilt: Math.atan2(by - ay, bx - ax) }
  })
  const follow = (p, lm) => {
    // 더 높이 든 손을 따라감. 두 손 높이가 비슷할 때 왔다 갔다 하지 않도록 여유를 둠
    const other = p.wrist === 15 ? 16 : 15
    if (lm[other].y < lm[p.wrist].y - 0.08) p.wrist = other
    p.hand = { x: sx(lm[p.wrist].x), y: sy(lm[p.wrist].y) }
    p.target = p.hand.x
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
    // 한 사람만 보이면 가까운 쪽 막대만 움직임
    const x = bodyX(people[0])
    follow(Math.abs(players[0].target - x) <= Math.abs(players[1].target - x) ? players[0] : players[1], people[0])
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

  // 카메라 영상을 거울처럼 뒤집어 배경에 깔기 (글자와 공이 보이도록 살짝만 어둡게)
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

// 머리 위 루돌프 뿔. 귀 사이 거리를 1로 놓고 그림
function drawAntlers(h) {
  ctx.save()
  ctx.translate(h.x, h.y)
  ctx.rotate(h.tilt)
  ctx.scale(h.size, h.size)
  ctx.translate(0, -0.75) // 귀 높이에서 정수리 쪽으로
  ctx.scale(1.7, 1.7) // 뿔을 머리보다 크게
  ctx.lineCap = 'round'
  ctx.lineJoin = 'round'
  for (const [color, width] of [['#4a2c12', 0.2], ['#a8703a', 0.12]]) {
    ctx.strokeStyle = color
    ctx.lineWidth = width
    for (const side of [1, -1]) {
      ctx.beginPath()
      ctx.moveTo(side * 0.25, 0)
      ctx.quadraticCurveTo(side * 0.3, -0.5, side * 0.6, -0.9) // 큰 가지
      ctx.moveTo(side * 0.32, -0.38)
      ctx.lineTo(side * 0.1, -0.65) // 안쪽 가지
      ctx.moveTo(side * 0.45, -0.68)
      ctx.lineTo(side * 0.8, -0.72) // 바깥 가지
      ctx.stroke()
    }
  }
  ctx.restore()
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
  ctx.strokeStyle = NAVY
  ctx.lineWidth = 2
  ctx.beginPath()
  ctx.roundRect(x, PADDLE_Y, pw, PADDLE_H, 8)
  ctx.stroke()

  // 따라가고 있는 손 표시
  if (!p.hand) return
  ctx.fillStyle = 'rgba(255,255,255,0.35)'
  ctx.strokeStyle = p.color
  ctx.lineWidth = 4
  ctx.beginPath()
  ctx.arc(p.hand.x, p.hand.y, 16, 0, Math.PI * 2)
  ctx.fill()
  ctx.stroke()
}

// 밝은 카메라 영상 위에서도 읽히도록 테두리를 두른 글자
function label(text, x, y, color = '#fff') {
  ctx.strokeStyle = NAVY
  ctx.lineWidth = 5
  ctx.lineJoin = 'round'
  ctx.strokeText(text, x, y)
  ctx.fillStyle = color
  ctx.fillText(text, x, y)
}

function draw(now) {
  drawBackground(now)
  bricks.forEach(drawBrick)
  heads.forEach(drawAntlers)
  players.forEach(drawPaddle)

  // 눈덩이 공
  ctx.fillStyle = '#fff'
  ctx.strokeStyle = NAVY
  ctx.lineWidth = 3
  ctx.beginPath()
  ctx.arc(ball.x, ball.y, BALL_R, 0, Math.PI * 2)
  ctx.fill()
  ctx.stroke()

  ctx.font = 'bold 22px "Malgun Gothic", sans-serif'
  ctx.textBaseline = 'top'
  ctx.textAlign = 'left'
  label(`점수 ${score}`, 24, 30)
  ctx.textAlign = 'right'
  label('❤'.repeat(lives), W - 24, 30, '#ff6b7a')

  if (state !== 'play') return
  ctx.textAlign = 'center'
  if (!camOn) label(mode === 1 ? '카메라 없음 · 키보드 ← → 로 움직여요' : '카메라 없음 · 빨강 A D · 초록 ← →', W / 2, 300)
  else if (now - lastSeen > 1000) label(mode === 1 ? '카메라 앞에 서 주세요' : '두 사람이 카메라 앞에 나란히 서 주세요', W / 2, 300)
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
