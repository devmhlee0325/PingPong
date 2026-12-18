// 눈덩이 선물 깨기: 막대로 눈덩이를 튕겨 선물 상자를 깸
import { W, H, RED, GREEN, GOLD, CREAM, NAVY, ctx, clamp, tone, sfx, makePlayers, steer, drawSky, drawSnow, drawHeads, label, hudFont } from '../core.js'

const PADDLE_H = 18, PADDLE_Y = 500
const BALL_R = 10
const COLS = 10, ROWS = 4
const BRICK_W = 84, BRICK_H = 34, GAP = 8, BRICK_LEFT = 24, BRICK_TOP = 74
// 선물 상자 종류: 상자 색과 리본 색
const GIFTS = [
  { box: RED, ribbon: GOLD },
  { box: GREEN, ribbon: GOLD },
  { box: CREAM, ribbon: RED },
  { box: '#4d9de0', ribbon: '#ffffff' },
]
// 난이도 하·중·상: 공 속도와 막대 길이 비율
const LEVELS = [{ speed: 380, paddle: 1 }, { speed: 470, paddle: 0.85 }, { speed: 560, paddle: 0.7 }]

let bits = [] // 선물이 부서질 때 흩날리는 조각
let bricks, score, lives, players, pw, speed, ball, launchAt
let server // 공을 띄우는 사람

const hitBrick = () => { tone(988, 0.12, 'triangle', 0.16); tone(1480, 0.2, 'triangle', 0.12, 0.06) } // 딩동
const hitPaddle = () => tone(260, 0.08, 'square', 0.06) // 통

function start(mode, level) {
  bricks = []
  for (let r = 0; r < ROWS; r++)
    for (let c = 0; c < COLS; c++)
      bricks.push({ x: BRICK_LEFT + c * (BRICK_W + GAP), y: BRICK_TOP + r * (BRICK_H + GAP), gift: GIFTS[(r + c) % GIFTS.length] })
  bits = []
  score = 0
  lives = 3
  speed = LEVELS[level].speed
  pw = (mode === 1 ? 170 : 140) * LEVELS[level].paddle
  players = makePlayers(mode)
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

// 놀이가 끝나면 결과(제목, 설명)를 돌려줌
function update(dt, now) {
  for (const p of players) steer(p, dt, pw / 2, W - pw / 2)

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
      hitPaddle()
      break
    }
  }

  // 바닥으로 떨어짐: 다음 공은 다른 사람이 띄움
  if (ball.y - BALL_R > H) {
    lives--
    sfx.miss()
    server = (server + 1) % players.length
    if (lives === 0) return { title: '게임 끝', msg: `점수 ${score}점` }
    resetBall()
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
    hitBrick()
    score += 10
    if (!bricks.length) return { win: true, title: '모두 깼어요! 🎉', msg: `점수 ${score}점` }
    break
  }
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

function draw(now, dt) {
  updateBits(dt)
  drawSky()

  // 눈 언덕
  ctx.fillStyle = 'rgba(255,255,255,0.85)'
  ctx.beginPath()
  ctx.moveTo(0, H)
  ctx.lineTo(0, H - 12)
  ctx.quadraticCurveTo(W * 0.25, H - 34, W * 0.5, H - 14)
  ctx.quadraticCurveTo(W * 0.75, H + 2, W, H - 22)
  ctx.lineTo(W, H)
  ctx.fill()

  drawSnow(now)
  bricks.forEach(drawBrick)
  drawBits()
  drawHeads()
  players.forEach(drawPaddle)

  // 눈덩이 공
  ctx.fillStyle = '#fff'
  ctx.strokeStyle = NAVY
  ctx.lineWidth = 3
  ctx.beginPath()
  ctx.arc(ball.x, ball.y, BALL_R, 0, Math.PI * 2)
  ctx.fill()
  ctx.stroke()

  hudFont()
  ctx.textAlign = 'left'
  label(`점수 ${score}`, 24, 30)
  ctx.textAlign = 'right'
  label('❤'.repeat(lives), W - 24, 30, '#ff6b7a')
}

export default {
  name: '눈덩이 선물 깨기',
  tag: '눈덩이를 튕겨 선물 깨기',
  how: '손을 좌우로 움직여 지팡이 사탕 막대를 옮기고, 눈덩이를 튕겨 선물 상자를 모두 깨 보세요.',
  get players() { return players },
  start, update, draw,
}
