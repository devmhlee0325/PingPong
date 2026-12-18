// 몸 인식 라이브러리와 모델 (프로토타입에서는 CDN에서 불러옴)
const VISION = 'https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@0.10.14'
const MODEL = 'https://storage.googleapis.com/mediapipe-models/pose_landmarker/pose_landmarker_lite/float16/1/pose_landmarker_lite.task'

const W = 960, H = 540
const PADDLE_H = 18, PADDLE_Y = 500
const BALL_R = 10
const COLS = 10, ROWS = 4
const BRICK_W = 84, BRICK_H = 34, GAP = 8, BRICK_LEFT = 24, BRICK_TOP = 74
const RED = '#e63946', GREEN = '#2a9d5c', GOLD = '#ffcf40', CREAM = '#f4f1de', NAVY = '#0a1a3f'
// 선물 상자 종류: 상자 색과 리본 색
const GIFTS = [
  { box: RED, ribbon: GOLD },
  { box: GREEN, ribbon: GOLD },
  { box: CREAM, ribbon: RED },
  { box: '#4d9de0', ribbon: '#ffffff' },
]
// 난이도 하·중·상: 공 속도와 막대 길이 비율
const LEVELS = [{ speed: 380, paddle: 1 }, { speed: 470, paddle: 0.85 }, { speed: 560, paddle: 0.7 }]
const BULBS = [RED, GOLD, '#4cc9f0', '#52d681']

const canvas = document.getElementById('game')
const ctx = canvas.getContext('2d')
const video = document.getElementById('cam')
const overlay = document.getElementById('overlay')
const title = document.getElementById('title')
const msg = document.getElementById('msg')
const startBtn = document.getElementById('start')

const flakes = Array.from({ length: 70 }, () => ({
  x: Math.random() * W, y: Math.random() * H,
  r: 1 + Math.random() * 2.5, v: 20 + Math.random() * 40, p: Math.random() * 6.28,
}))

let state = 'menu' // 'menu' | 'play' | 'over'
let mode = 1 // 인원
let level = 0 // 난이도 (LEVELS의 순번)
let model = null, camTried = false, camOn = false
let lastVideoTime = -1, lastSeen = 0
let heads = [] // 화면에 보이는 사람들의 머리 (루돌프 뿔을 그릴 자리)
let bits = [] // 선물이 부서질 때 흩날리는 조각
let audio // 효과음용 AudioContext (첫 버튼 클릭 때 만듦)
let bricks, score, lives, players, pw, speed, ball, launchAt
let server // 공을 띄우는 사람
const keys = {}

const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v))

// 효과음: 음원 파일 없이 소리를 합성함
function tone(freq, dur, type, vol, delay = 0, slideTo) {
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
const sfx = {
  brick() { tone(988, 0.12, 'triangle', 0.16); tone(1480, 0.2, 'triangle', 0.12, 0.06) }, // 딩동
  paddle() { tone(260, 0.08, 'square', 0.06) }, // 통
  miss() { tone(330, 0.45, 'sawtooth', 0.08, 0, 110) }, // 내려가는 소리
  win() { [523, 659, 784, 1047].forEach((f, i) => tone(f, 0.25, 'triangle', 0.15, i * 0.12)) },
}

function reset() {
  bricks = []
  for (let r = 0; r < ROWS; r++)
    for (let c = 0; c < COLS; c++)
      bricks.push({ x: BRICK_LEFT + c * (BRICK_W + GAP), y: BRICK_TOP + r * (BRICK_H + GAP), gift: GIFTS[(r + c) % GIFTS.length] })
  bits = []
  score = 0
  lives = 3
  speed = LEVELS[level].speed
  pw = (mode === 1 ? 170 : 140) * LEVELS[level].paddle
  // wrist: 따라갈 손목 번호(15 왼손, 16 오른손)
  const player = (x, color, dark, left, right) => ({ x, target: x, color, dark, left, right, wrist: 15 })
  if (mode === 1) {
    players = [player(W / 2, RED, '#8f1d27', 'ArrowLeft', 'ArrowRight')]
  } else {
    players = [
      player(W * 0.3, RED, '#8f1d27', 'KeyA', 'KeyD'),
      player(W * 0.7, GREEN, '#17603a', 'ArrowLeft', 'ArrowRight'),
    ]
  }
  server = 0
  resetBall()
}

// 선물이 부서질 때 상자 색과 리본 색 조각을 사방으로 흩뿌림
function burst(b) {
  for (let i = 0; i < 16; i++) {
    const a = Math.random() * Math.PI * 2, v = 80 + Math.random() * 220
    bits.push({
      x: b.x + Math.random() * BRICK_W, y: b.y + Math.random() * BRICK_H,
      vx: Math.cos(a) * v, vy: Math.sin(a) * v - 120,
      rot: Math.random() * 6.28, spin: (Math.random() - 0.5) * 14,
      size: 4 + Math.random() * 6, color: i % 3 ? b.gift.box : b.gift.ribbon, life: 0.7,
    })
  }
}

function updateBits(dt) {
  for (const p of bits) {
    p.vy += 700 * dt
    p.x += p.vx * dt
    p.y += p.vy * dt
    p.rot += p.spin * dt
    p.life -= dt
  }
  bits = bits.filter(p => p.life > 0)
}

// 공을 막대 위에 올려 두고 잠시 뒤 발사
function resetBall() {
  ball = { x: players[server].x, y: PADDLE_Y - BALL_R, vx: 0, vy: 0, stuck: true }
  launchAt = performance.now() + 1200
}

function end(win) {
  state = 'over'
  if (win) sfx.win()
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
    p.target = sx(lm[p.wrist].x)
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
      ball.vx = Math.sin(a) * speed
      ball.vy = -Math.cos(a) * speed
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
      ball.vx = Math.sin(a) * speed
      ball.vy = -Math.cos(a) * speed
      ball.y = PADDLE_Y - BALL_R
      sfx.paddle()
      break
    }
  }

  // 바닥으로 떨어짐: 다음 공은 다른 사람이 띄움
  if (ball.y - BALL_R > H) {
    lives--
    sfx.miss()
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
    burst(b)
    sfx.brick()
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

// 선물 상자 그림을 종류마다 한 번만 그려 두고 블록마다 찍어 냄
const GIFT_PAD = 9 // 상자 위로 튀어나오는 리본 매듭 자리
function makeGift({ box, ribbon }) {
  const c = document.createElement('canvas')
  c.width = BRICK_W + GIFT_PAD * 2
  c.height = BRICK_H + GIFT_PAD * 2
  const g = c.getContext('2d')
  g.translate(GIFT_PAD, GIFT_PAD)
  const dark = 'rgba(0,0,0,0.4)'

  // 상자 몸통과 입체감
  g.save()
  g.beginPath()
  g.roundRect(0, 0, BRICK_W, BRICK_H, 7)
  g.clip()
  g.fillStyle = box
  g.fillRect(0, 0, BRICK_W, BRICK_H)
  // 물방울 무늬
  g.fillStyle = 'rgba(255,255,255,0.28)'
  for (let y = 16; y < BRICK_H; y += 10)
    for (let x = (y % 20 ? 6 : 12); x < BRICK_W; x += 12) {
      g.beginPath()
      g.arc(x, y, 1.8, 0, Math.PI * 2)
      g.fill()
    }
  const shade = g.createLinearGradient(0, 0, 0, BRICK_H)
  shade.addColorStop(0, 'rgba(255,255,255,0.35)')
  shade.addColorStop(0.45, 'rgba(255,255,255,0)')
  shade.addColorStop(1, 'rgba(0,0,0,0.22)')
  g.fillStyle = shade
  g.fillRect(0, 0, BRICK_W, BRICK_H)
  // 뚜껑
  g.fillStyle = 'rgba(255,255,255,0.18)'
  g.fillRect(0, 0, BRICK_W, 10)
  g.fillStyle = 'rgba(0,0,0,0.22)'
  g.fillRect(0, 10, BRICK_W, 1.5)
  // 세로 리본
  g.fillStyle = ribbon
  g.fillRect(BRICK_W / 2 - 7, 0, 14, BRICK_H)
  g.fillStyle = 'rgba(255,255,255,0.4)'
  g.fillRect(BRICK_W / 2 - 7, 0, 3, BRICK_H)
  g.fillStyle = 'rgba(0,0,0,0.15)'
  g.fillRect(BRICK_W / 2 + 4, 0, 3, BRICK_H)
  g.restore()
  g.strokeStyle = dark
  g.lineWidth = 1.5
  g.beginPath()
  g.roundRect(0, 0, BRICK_W, BRICK_H, 7)
  g.stroke()

  // 리본 매듭: 양쪽 고리와 가운데 매듭
  g.fillStyle = ribbon
  g.lineWidth = 1.2
  for (const side of [-1, 1]) {
    g.beginPath()
    g.ellipse(BRICK_W / 2 + side * 10, -1, 10, 6, side * 0.45, 0, Math.PI * 2)
    g.fill()
    g.stroke()
    g.save()
    g.fillStyle = 'rgba(0,0,0,0.22)'
    g.beginPath()
    g.ellipse(BRICK_W / 2 + side * 10, -1, 5, 2.5, side * 0.45, 0, Math.PI * 2)
    g.fill()
    g.restore()
  }
  g.beginPath()
  g.arc(BRICK_W / 2, 1, 4.5, 0, Math.PI * 2)
  g.fill()
  g.stroke()
  return c
}
for (const gift of GIFTS) gift.sprite = makeGift(gift)

function drawBrick(b) {
  ctx.drawImage(b.gift.sprite, b.x - GIFT_PAD, b.y - GIFT_PAD)
}

// 부서진 선물 조각: 돌면서 떨어지다 사라짐
function drawBits() {
  for (const p of bits) {
    ctx.save()
    ctx.globalAlpha = Math.min(1, p.life / 0.3)
    ctx.translate(p.x, p.y)
    ctx.rotate(p.rot)
    ctx.fillStyle = p.color
    ctx.fillRect(-p.size / 2, -p.size / 2, p.size, p.size * 0.6)
    ctx.restore()
  }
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

// 윤기 나는 지팡이 사탕 막대
function drawPaddle(p) {
  const x = p.x - pw / 2, y = PADDLE_Y, r = PADDLE_H / 2
  const pill = () => { ctx.beginPath(); ctx.roundRect(x, y, pw, PADDLE_H, r) }

  // 그림자와 흰 바탕
  ctx.save()
  ctx.shadowColor = 'rgba(0,0,0,0.4)'
  ctx.shadowBlur = 8
  ctx.shadowOffsetY = 3
  ctx.fillStyle = '#fff'
  pill()
  ctx.fill()
  ctx.restore()

  ctx.save()
  pill()
  ctx.clip()
  // 사선 줄무늬
  ctx.fillStyle = p.color
  for (let s = x - PADDLE_H; s < x + pw; s += 26) {
    ctx.beginPath()
    ctx.moveTo(s, y + PADDLE_H)
    ctx.lineTo(s + PADDLE_H, y)
    ctx.lineTo(s + PADDLE_H + 12, y)
    ctx.lineTo(s + 12, y + PADDLE_H)
    ctx.fill()
  }
  // 위쪽 윤기와 아래쪽 그늘
  const gloss = ctx.createLinearGradient(0, y, 0, y + PADDLE_H)
  gloss.addColorStop(0, 'rgba(255,255,255,0.75)')
  gloss.addColorStop(0.45, 'rgba(255,255,255,0)')
  gloss.addColorStop(1, 'rgba(0,0,0,0.25)')
  ctx.fillStyle = gloss
  ctx.fillRect(x, y, pw, PADDLE_H)
  ctx.restore()

  ctx.strokeStyle = p.dark
  ctx.lineWidth = 2
  pill()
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
  drawBits()
  heads.forEach(drawRudolph)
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
  updateBits(dt)
  draw(now)
  requestAnimationFrame(frame)
}

// 시작 화면의 선택 버튼 묶음 (인원, 난이도)
function choices(id, set) {
  const btns = document.querySelectorAll(`#${id} button`)
  btns.forEach(btn => {
    btn.onclick = () => {
      set(Number(btn.dataset.value))
      btns.forEach(b => b.classList.toggle('on', b === btn))
    }
  })
}
choices('modes', v => { mode = v })
choices('levels', v => { level = v })

startBtn.onclick = async () => {
  audio ??= new AudioContext() // 소리는 사용자가 버튼을 누른 뒤에만 낼 수 있음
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
