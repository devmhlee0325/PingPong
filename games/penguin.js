// 펭귄 얼음길 달리기: 뒤에서 본 펭귄을 좌우로 움직여 다가오는 장애물을 피함
import { W, H, RED, NAVY, ctx, clamp, tone, makePlayers, steer, drawSky, drawSnow, drawHeads, label, hudFont } from '../core.js'

const HORIZON = 150, FOOT_Y = 478 // 길이 사라지는 높이, 펭귄이 서 있는 높이
const FAR = 64, FOCAL = 18 // 장애물이 나타나는 거리, 원근 세기
const ROAD_END = 200, NEAR = -4 // 길을 그리는 가장 먼 거리와 가장 가까운 거리
const GOAL = 1500 // 도착까지의 거리
const HIT = 60 // 펭귄과 장애물이 부딪히는 좌우 간격
// 난이도 하·중·상: 달리는 속도, 장애물 줄 사이 거리, 한 줄에 놓이는 장애물 수
const LEVELS = [
  { speed: 22, gap: 24, min: 1, max: 2 },
  { speed: 29, gap: 24, min: 2, max: 3 },
  { speed: 36, gap: 26, min: 3, max: 4 },
]

let mode, level, lanes, players, obstacles, dist, spawnIn

// 거리 d에 있는 것이 화면에서 얼마나 크게, 어느 높이에 보이는지
const scale = d => FOCAL / (FOCAL + d)
const groundY = d => HORIZON + (FOOT_Y - HORIZON) * scale(d)

const bump = () => tone(180, 0.22, 'square', 0.1, 0, 70) // 쿵

function start(m, l) {
  mode = m
  level = LEVELS[l]
  lanes = mode === 1 ? 5 : 3
  players = makePlayers(mode)
  // cx, hw: 각자 달리는 길의 가운데와 반쪽 너비
  for (const p of players) Object.assign(p, { cx: p.x, hw: mode === 1 ? 360 : 185, lives: 3, safeUntil: 0 })
  obstacles = []
  dist = 0
  let d = 34
  for (; d <= FAR; d += level.gap) addRow(d)
  spawnIn = d - FAR
}

// 장애물 한 줄: 적어도 한 칸은 비워 둠. 2인용은 두 길에 같은 장애물이 나옴
function addRow(d) {
  const n = level.min + Math.floor(Math.random() * (level.max - level.min + 1))
  const free = [...Array(lanes).keys()]
  for (let i = 0; i < Math.min(n, lanes - 1); i++) {
    const lane = free.splice(Math.floor(Math.random() * free.length), 1)[0]
    obstacles.push({
      d, u: (lane + 0.5) / lanes * 2 - 1, // u: 길 가운데 0, 양 끝 -1과 1
      sprite: SPRITES[Math.floor(Math.random() * SPRITES.length)], hit: [],
    })
  }
}

const meters = () => Math.max(0, Math.ceil((GOAL - dist) / 3))

// 놀이가 끝나면 결과(제목, 설명)를 돌려줌
function update(dt, now) {
  const v = level.speed * (1 + 0.3 * dist / GOAL) // 갈수록 조금씩 빨라짐
  dist += v * dt
  for (const o of obstacles) o.d -= v * dt
  obstacles = obstacles.filter(o => o.d > -8)
  spawnIn -= v * dt
  if (spawnIn <= 0) {
    if (dist + FAR < GOAL) addRow(FAR + spawnIn)
    spawnIn += level.gap
  }

  players.forEach((p, i) => {
    steer(p, dt, p.cx - p.hw + 30, p.cx + p.hw - 30)
    if (now < p.safeUntil) return // 부딪힌 직후에는 잠깐 봐줌
    for (const o of obstacles) {
      if (o.hit[i] || o.d > 0.8 || o.d < -1.2) continue
      if (Math.abs(p.cx + o.u * p.hw - p.x) > HIT) continue
      o.hit[i] = true
      p.lives--
      p.safeUntil = now + 1200
      bump()
      break
    }
  })

  const [a, b] = players
  if (mode === 1) {
    if (!a.lives) return { title: '게임 끝', msg: `도착까지 ${meters()}m 남았어요` }
    if (dist >= GOAL) return { win: true, title: '도착! 🎉', msg: `목숨 ${a.lives}개를 남기고 도착했어요` }
  } else if (!a.lives || !b.lives || dist >= GOAL) {
    // 대결: 먼저 목숨이 다 떨어지면 지고, 함께 도착하면 목숨이 많은 쪽이 이김
    const msg = dist >= GOAL ? `빨강 ❤${a.lives} · 초록 ❤${b.lives}` : `도착까지 ${meters()}m 남았어요`
    if (a.lives === b.lives) return { title: '비겼어요', msg }
    return { win: true, title: a.lives > b.lives ? '빨강 펭귄 승리! 🎉' : '초록 펭귄 승리! 🎉', msg }
  }
}

// 장애물 그림을 한 번만 그려 두고, 거리에 맞춰 크기를 바꿔 찍어 냄
const SPRITE = 160, SPRITE_GROUND = 144 // 그림 크기와, 그림 안에서 바닥에 닿는 높이
function makeSprite(paint) {
  const c = document.createElement('canvas')
  c.width = c.height = SPRITE
  const g = c.getContext('2d')
  g.lineJoin = 'round'
  paint(g)
  return c
}
const dot = (g, x, y, r) => { g.beginPath(); g.arc(x, y, r, 0, Math.PI * 2); g.fill() }
const shadow = g => {
  g.fillStyle = 'rgba(0,0,40,0.25)'
  g.beginPath()
  g.ellipse(80, SPRITE_GROUND, 56, 10, 0, 0, Math.PI * 2)
  g.fill()
}

const SPRITES = [
  // 눈사람
  makeSprite(g => {
    shadow(g)
    g.strokeStyle = '#8fa8c9'
    g.lineWidth = 3
    for (const [y, r] of [[104, 42], [50, 28]]) {
      const snow = g.createRadialGradient(80 - r * 0.3, y - r * 0.3, r * 0.2, 80, y, r)
      snow.addColorStop(0, '#ffffff')
      snow.addColorStop(1, '#d3e4f7')
      g.fillStyle = snow
      g.beginPath()
      g.arc(80, y, r, 0, Math.PI * 2)
      g.fill()
      g.stroke()
    }
    // 목도리
    g.fillStyle = RED
    g.beginPath()
    g.roundRect(52, 68, 56, 13, 6.5)
    g.roundRect(92, 74, 11, 26, 4)
    g.fill()
    // 모자
    g.fillStyle = NAVY
    g.beginPath()
    g.roundRect(64, 8, 32, 20, 3)
    g.roundRect(54, 25, 52, 6, 3)
    g.fill()
    // 눈, 단추, 당근 코
    dot(g, 70, 46, 3.5)
    dot(g, 90, 46, 3.5)
    dot(g, 80, 94, 3.5)
    dot(g, 80, 112, 3.5)
    g.fillStyle = '#f77f00'
    g.beginPath()
    g.moveTo(78, 51)
    g.lineTo(100, 58)
    g.lineTo(78, 61)
    g.fill()
  }),
  // 얼음 기둥
  makeSprite(g => {
    shadow(g)
    const ice = g.createLinearGradient(0, 20, 0, SPRITE_GROUND)
    ice.addColorStop(0, '#e3f6ff')
    ice.addColorStop(1, '#58aee6')
    g.strokeStyle = '#2f7fb8'
    g.lineWidth = 3
    for (const [tipX, tipY, left, right] of [[46, 64, 26, 70], [116, 76, 92, 134], [80, 18, 54, 106]]) {
      g.fillStyle = ice
      g.beginPath()
      g.moveTo(tipX, tipY)
      g.lineTo(right, SPRITE_GROUND)
      g.lineTo(left, SPRITE_GROUND)
      g.closePath()
      g.fill()
      g.stroke()
      // 왼쪽 면의 반짝임
      g.fillStyle = 'rgba(255,255,255,0.6)'
      g.beginPath()
      g.moveTo(tipX, tipY + 10)
      g.lineTo((tipX + left) / 2 + 4, SPRITE_GROUND - 10)
      g.lineTo(left + 5, SPRITE_GROUND - 10)
      g.fill()
    }
  }),
  // 얼음 구멍
  makeSprite(g => {
    g.fillStyle = '#12356b'
    g.strokeStyle = '#f2faff'
    g.lineWidth = 6
    g.beginPath()
    g.ellipse(80, 132, 64, 16, 0, 0, Math.PI * 2)
    g.fill()
    g.stroke()
    g.fillStyle = '#2f6fc0'
    g.beginPath()
    g.ellipse(80, 137, 48, 8, 0, 0, Math.PI * 2)
    g.fill()
    g.fillStyle = 'rgba(255,255,255,0.7)'
    g.beginPath()
    g.ellipse(62, 135, 12, 2.5, 0, 0, Math.PI * 2)
    g.fill()
  }),
]

function drawObstacle(p, o) {
  const s = scale(o.d), size = 120 * s
  ctx.globalAlpha = clamp((FAR - o.d) / 10, 0, 1) // 멀리서 서서히 나타남
  ctx.drawImage(o.sprite, p.cx + o.u * p.hw * s - size / 2, groundY(o.d) - size * SPRITE_GROUND / SPRITE, size, size)
  ctx.globalAlpha = 1
}

// 뒤에서 본 펭귄: 털모자와 목도리가 자기 색
function drawPenguin(p, now) {
  const sway = Math.sin(now / 110 + p.cx) // 뒤뚱거림
  const oval = (x, y, rx, ry) => { ctx.beginPath(); ctx.ellipse(x, y, rx, ry, 0, 0, Math.PI * 2); ctx.fill() }
  ctx.save()
  if (now < p.safeUntil && Math.floor(now / 90) % 2) ctx.globalAlpha = 0.35 // 부딪히면 깜빡임
  ctx.translate(p.x, FOOT_Y)
  ctx.fillStyle = 'rgba(0,0,40,0.3)'
  oval(0, 2, 36, 8)
  ctx.rotate(sway * 0.08 + clamp((p.target - p.x) / 200, -0.25, 0.25)) // 가는 쪽으로 몸을 기울임

  // 발
  ctx.fillStyle = '#ff9f1c'
  for (const side of [-1, 1]) oval(side * 14, -3 - Math.max(0, side * sway) * 7, 11, 6)
  // 날개
  ctx.fillStyle = '#1b2850'
  for (const side of [-1, 1]) {
    ctx.save()
    ctx.translate(side * 26, -58)
    ctx.rotate(-side * (0.55 + 0.2 * sway * side))
    oval(0, 16, 9, 22)
    ctx.restore()
  }
  // 몸과 머리
  ctx.fillStyle = '#26365f'
  ctx.strokeStyle = '#101a38'
  ctx.lineWidth = 2.5
  oval(0, -40, 30, 38)
  ctx.stroke()
  oval(0, -86, 22, 22)
  ctx.stroke()
  ctx.fillStyle = 'rgba(255,255,255,0.13)'
  oval(-10, -48, 8, 18)
  // 뒤에서 살짝 보이는 흰 뺨
  ctx.fillStyle = '#fff'
  for (const side of [-1, 1]) oval(side * 19, -80, 3.5, 7)
  // 꼬리
  ctx.fillStyle = '#101a38'
  ctx.beginPath()
  ctx.moveTo(-8, -6)
  ctx.lineTo(8, -6)
  ctx.lineTo(0, 5)
  ctx.fill()

  // 목도리
  ctx.fillStyle = p.color
  ctx.strokeStyle = p.dark
  ctx.lineWidth = 2
  ctx.beginPath()
  ctx.roundRect(8, -66, 11, 26 + sway * 3, 4)
  ctx.fill()
  ctx.stroke()
  ctx.beginPath()
  ctx.roundRect(-25, -73, 50, 12, 6)
  ctx.fill()
  ctx.stroke()
  // 털모자
  ctx.beginPath()
  ctx.arc(0, -92, 22, Math.PI, 0)
  ctx.fill()
  ctx.stroke()
  ctx.fillStyle = '#fff'
  ctx.strokeStyle = '#b9c7dc'
  ctx.beginPath()
  ctx.roundRect(-25, -96, 50, 10, 5)
  ctx.fill()
  ctx.stroke()
  ctx.beginPath()
  ctx.arc(0, -116, 7, 0, Math.PI * 2)
  ctx.fill()
  ctx.stroke()
  ctx.restore()
}

// 한 사람의 얼음길과 그 위의 것들
function drawTrack(p, i, now) {
  ctx.save()
  if (mode === 2) {
    ctx.beginPath()
    ctx.rect(i * W / 2, 0, W / 2, H)
    ctx.clip()
  }
  const edge = (d, side) => p.cx + side * p.hw * scale(d)
  const band = (d1, d2) => {
    ctx.beginPath()
    ctx.moveTo(edge(d1, -1), groundY(d1))
    ctx.lineTo(edge(d1, 1), groundY(d1))
    ctx.lineTo(edge(d2, 1), groundY(d2))
    ctx.lineTo(edge(d2, -1), groundY(d2))
    ctx.fill()
  }

  // 얼음길: 뒤의 사람이 비치도록 반투명. 밝은 띠가 다가오며 달리는 느낌을 줌
  ctx.fillStyle = 'rgba(205,232,255,0.5)'
  band(ROAD_END, NEAR)
  ctx.fillStyle = 'rgba(255,255,255,0.25)'
  for (let d = -(dist % 16); d < ROAD_END; d += 16) if (d + 8 > NEAR) band(Math.max(d, NEAR), d + 8)
  ctx.strokeStyle = '#fff'
  ctx.lineWidth = 4
  for (const side of [-1, 1]) {
    ctx.beginPath()
    ctx.moveTo(edge(ROAD_END, side), groundY(ROAD_END))
    ctx.lineTo(edge(NEAR, side), groundY(NEAR))
    ctx.stroke()
  }

  // 도착 현수막
  const fd = GOAL - dist
  if (fd < ROAD_END && fd > NEAR) {
    const s = scale(fd), y = groundY(fd), top = y - 170 * s
    ctx.fillStyle = '#8a5a2b'
    for (const side of [-1, 1]) ctx.fillRect(edge(fd, side) - 4 * s, top, 8 * s, 170 * s)
    ctx.fillStyle = RED
    ctx.fillRect(edge(fd, -1), top, p.hw * 2 * s, 46 * s)
    ctx.fillStyle = '#fff'
    ctx.font = `bold ${34 * s}px "Malgun Gothic", sans-serif`
    ctx.textAlign = 'center'
    ctx.textBaseline = 'middle'
    ctx.fillText('도착', p.cx, top + 24 * s)
  }

  // 먼 것부터 그리고, 펭귄을 지나친 장애물은 펭귄 앞에 그림
  for (let k = obstacles.length - 1; k >= 0; k--) if (obstacles[k].d >= 0) drawObstacle(p, obstacles[k])
  drawPenguin(p, now)
  for (const o of obstacles) if (o.d < 0) drawObstacle(p, o)
  ctx.restore()
}

function draw(now) {
  drawSky()
  drawHeads()
  players.forEach((p, i) => drawTrack(p, i, now))
  if (mode === 2) {
    ctx.fillStyle = 'rgba(255,255,255,0.85)'
    ctx.fillRect(W / 2 - 2, 60, 4, H - 60)
  }
  drawSnow(now)

  hudFont()
  const hearts = p => '❤'.repeat(Math.max(0, p.lives))
  if (mode === 1) {
    ctx.textAlign = 'left'
    label(`도착까지 ${meters()}m`, 24, 30)
    ctx.textAlign = 'right'
    label(hearts(players[0]), W - 24, 30, '#ff6b7a')
  } else {
    ctx.textAlign = 'left'
    label(hearts(players[0]), 24, 30, '#ff6b7a')
    ctx.textAlign = 'right'
    label(hearts(players[1]), W - 24, 30, '#6fe39b')
    ctx.textAlign = 'center'
    label(`도착까지 ${meters()}m`, W / 2, 30)
  }
}

export default {
  name: '펭귄 얼음길 달리기',
  tag: '장애물을 요리조리 피하기',
  how: '손바닥을 좌우로 움직여 펭귄을 옮기고, 다가오는 눈사람과 얼음을 피해 끝까지 달려 보세요.',
  get players() { return players },
  start, update, draw,
}
