// 놀이 고르기 → 인원·난이도 고르기 → 놀이의 흐름을 맡음
import { canvas, sfx, unlockAudio, initCamera, track, drawSky, drawSnow, drawHints } from './core.js'
import gifts from './games/gifts.js'
import penguin from './games/penguin.js'

// 놀이 목록: 새 놀이는 games 폴더에 파일을 만들고 여기에 추가
const GAMES = [gifts, penguin]

const overlay = document.getElementById('overlay')
const pick = document.getElementById('pick')
const setup = document.getElementById('setup')
const cards = document.getElementById('cards')
const title = document.getElementById('title')
const msg = document.getElementById('msg')
const startBtn = document.getElementById('start')

let state = 'menu' // 'menu' | 'play' | 'over'
let game = null // 고른 놀이
let mode = 1 // 인원
let level = 0 // 난이도 (하 0, 중 1, 상 2)
let camTried = false

// 놀이 카드: 각 놀이를 잠깐 진행한 장면을 찍어 그림으로 씀
for (const g of GAMES) {
  g.start(1, 0)
  g.update(1.2, 0)
  g.draw(0, 0)
  const card = document.createElement('button')
  card.className = 'card'
  const shot = document.createElement('canvas')
  shot.width = 320
  shot.height = 180
  shot.getContext('2d').drawImage(canvas, 0, 0, shot.width, shot.height)
  const name = document.createElement('strong')
  name.textContent = g.name
  const tag = document.createElement('span')
  tag.textContent = g.tag
  card.append(shot, name, tag)
  card.onclick = () => {
    game = g
    game.start(mode, level)
    showSetup(g.name, g.how, '게임 시작')
  }
  cards.append(card)
}

function showSetup(heading, text, button) {
  title.textContent = heading
  msg.textContent = text
  startBtn.textContent = button
  pick.hidden = true
  setup.hidden = false
  overlay.hidden = false
}

document.getElementById('back').onclick = () => {
  game = null
  state = 'menu'
  setup.hidden = true
  pick.hidden = false
}

// 선택 버튼 묶음 (인원, 난이도)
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
  unlockAudio()
  if (!camTried) {
    camTried = true
    startBtn.disabled = true
    startBtn.textContent = '카메라 준비 중…'
    try { await initCamera() } catch (e) { console.warn('카메라 또는 몸 인식을 쓸 수 없음:', e) }
    startBtn.disabled = false
  }
  game.start(mode, level)
  state = 'play'
  overlay.hidden = true
}

let prev = performance.now()
function frame(now) {
  const dt = Math.min((now - prev) / 1000, 1 / 30)
  prev = now
  if (state === 'play') {
    track(now, game.players)
    const result = game.update(dt, now)
    if (result) {
      state = 'over'
      if (result.win) sfx.win()
      showSetup(result.title, result.msg, '다시 하기')
    }
  }
  if (game) game.draw(now, dt)
  else {
    drawSky()
    drawSnow(now)
  }
  if (state === 'play') drawHints(now, game.players.length)
  requestAnimationFrame(frame)
}
requestAnimationFrame(frame)
