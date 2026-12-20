const { JSDOM } = require('jsdom')
const fs = require('fs')
const assert = require('node:assert/strict')
const read = p => fs.readFileSync('./dist/' + p, 'utf8')

const alerts = []
let confirmAnswer = true

const w = new JSDOM(read('index.html'), {
  url: 'https://example.org',
  runScripts: 'outside-only'
}).window

Object.defineProperty(w, 'crypto', { value: crypto })
Object.assign(w, {
  indexedDB: require('fake-indexeddb').indexedDB,
  TextEncoder,
  TextDecoder,
  Blob,
  File,
  alert: msg => alerts.push(String(msg)),
  confirm: () => confirmAnswer,
  scrollTo() {}
})
w.URL.createObjectURL = () => 'blob:mock-' + Math.random().toString(36).slice(2)
w.URL.revokeObjectURL = () => {}

w.HTMLDialogElement.prototype.showModal = function () {
  this.open = true
}
w.HTMLDialogElement.prototype.close = function () {
  this.open = false
  if (typeof this.onclose === 'function') this.onclose()
}

w.eval(read('icons.js'))
w.eval(
  read('app.js') +
    `;window.api={crypt,detail,edit,nav,filter,filterStatus,save,quickSaveLink,parseLinkInfo,extractYoutubeId,deriveThumbUrl,hasUnsavedBackup,buildVaultBlob,parseVaultBlob,rows:()=>rows,links,get}`
)

async function run() {
  const a = w.api
  for (let i = 0; i < 100 && !a.rows().length; i++) {
    await new Promise(r => setTimeout(r, 20))
  }

  // 0. 檢查 PWA 離線資產與 5 分頁導覽
  const manifest = JSON.parse(read('manifest.webmanifest'))
  assert.equal(manifest.display, 'standalone')
  assert.ok(manifest.share_target?.params?.url)
  assert.ok(read('sw.js').includes('magic-vault-v3'))
  assert.ok(read('icon.svg').includes('<svg'))
  assert.equal(w.document.querySelectorAll('nav button').length, 5)

  // 1. 初始範例、關聯、新增道具、影片專區
  assert.equal(a.rows().length, 28)
  assert.equal(w.document.querySelectorAll('article').length, 6)
  // 範例插圖不應誤顯示「照片」徽章
  assert.equal(w.document.querySelectorAll('.mbadge.photo').length, 0)

  a.detail('p0')
  assert.equal(w.document.querySelectorAll('.related').length, 5)

  a.edit({ t: 0 })
  let f = w.document.querySelector('form')
  f.elements.name.value = '測試道具'
  f.elements.category.value = '自訂'
  await f.onsubmit({ preventDefault() {} })
  assert.equal(a.rows()[0].name, '測試道具')
  assert.equal(a.hasUnsavedBackup(), true)

  a.nav(1)
  assert.equal(w.document.querySelectorAll('article').length, 13)
  assert.ok(w.document.querySelector('#vq-input'), '影片專區應顯示快捷貼網址收錄欄')

  // 2. 筆記本（t = 4）新增、分類與顯示
  a.nav(3)
  a.edit({ t: 4 })
  f = w.document.querySelector('form')
  f.elements.name.value = '尾牙演出流程筆記'
  f.elements.category.value = '演出流程'
  f.elements.note.value = '開場用消失絲巾，中段接氣球互動。'
  await f.onsubmit({ preventDefault() {} })
  const savedNote = a.rows().find(r => r.name === '尾牙演出流程筆記')
  assert.equal(savedNote.t, 4)
  a.nav(3)
  assert.equal(w.document.querySelectorAll('article').length, 1)

  // 3. 造型氣球紀錄（我會的、氣球用料）與氣球教學影片（有興趣）+ 狀態篩選
  a.edit({ t: 0 })
  f = w.document.querySelector('form')
  f.elements.name.value = '貴賓狗造型氣球'
  f.elements.category.value = '氣球'
  f.elements.category.dispatchEvent(new w.Event('input'))
  assert.equal(w.document.querySelector('#balloon-box').hidden, false)
  f.elements.status.value = 'mastered'
  f.elements.balloonSpec.value = '260 粉紅×1'
  await f.onsubmit({ preventDefault() {} })

  a.nav(0)
  a.filter('氣球')
  a.filterStatus('mastered')
  assert.equal(w.document.querySelectorAll('article').length, 1)
  assert.ok(w.document.querySelector('.mbadge.st-mastered').textContent.includes('我會的'))

  // 用用料關鍵字 260 搜尋也能找到
  a.filter('全部')
  a.filterStatus('all')
  const q = w.document.querySelector('#q')
  q.value = '260'
  q.oninput()
  assert.equal(w.document.querySelectorAll('article').length, 1)
  q.value = ''
  q.oninput()

  // 4. 影片預覽圖自動產生 + 快速收錄氣球教學 YouTube 影片
  assert.equal(
    a.deriveThumbUrl('https://youtu.be/dQw4w9WgXcQ'),
    'https://i.ytimg.com/vi/dQw4w9WgXcQ/hqdefault.jpg'
  )
  assert.equal(
    a.deriveThumbUrl('https://drive.google.com/file/d/1AbCdEfGhIjKl/view'),
    'https://drive.google.com/thumbnail?id=1AbCdEfGhIjKl&sz=w800'
  )

  a.quickSaveLink()
  f = w.document.querySelector('#quick-form')
  f.elements.raw.value = '恐龍氣球教學 https://youtu.be/dQw4w9WgXcQ'
  f.elements.raw.oninput()
  assert.ok(w.document.querySelector('#quick-preview img'))
  f.elements.category.value = '氣球教學'
  f.elements.status.value = 'want'
  await f.onsubmit({ preventDefault() {} })
  const ytBalloon = a.rows().find(r => r.name === '恐龍氣球教學')
  assert.equal(ytBalloon.thumb, 'https://i.ytimg.com/vi/dQw4w9WgXcQ/hqdefault.jpg')
  assert.equal(ytBalloon.status, 'want')

  a.nav(1)
  a.filter('氣球教學')
  a.filterStatus('want')
  assert.equal(w.document.querySelectorAll('article').length, 1)
  assert.ok(w.document.querySelector('.mbadge.video'))
  assert.ok(w.document.querySelector('.mbadge.st-want'))
  assert.ok(w.document.querySelector('.play-badge'))

  // 5. 名稱上方照片／影片／密碼徽章驗證 + .vault 完整往返（含 t=4, thumb, status, balloonSpec）
  const samplePhoto = new File([new Uint8Array([137, 80, 78, 71, 13, 10])], 'dog.png', {
    type: 'image/png'
  })
  const sampleVideo = new File([new Uint8Array([0, 0, 0, 24, 102, 116, 121, 112])], 'demo.mp4', {
    type: 'video/mp4'
  })
  const secret = await a.crypt('vault-master-99', null, 'vip-code-777')
  assert.equal(await a.crypt('vault-master-99', secret), 'vip-code-777')
  await assert.rejects(a.crypt('wrong', secret))

  const richItem = {
    id: 'rich-1',
    t: 0,
    name: '含圖影密道具',
    category: '氣球',
    status: 'done',
    balloonSpec: '260 藍×2',
    link: 'https://drive.google.com/file/d/1AbCdEfGhIjKl/view',
    thumb: 'https://drive.google.com/thumbnail?id=1AbCdEfGhIjKl&sz=w800',
    links: [{ title: '材料連結', url: 'https://example.org/balloon' }],
    photo: samplePhoto,
    file: sampleVideo,
    secret,
    note: '完整測試',
    refs: [],
    demo: false
  }
  await a.save([richItem, ...a.rows()])
  a.nav(0)
  q.value = '含圖影密道具'
  q.oninput()
  assert.equal(w.document.querySelectorAll('article').length, 1)
  const card = w.document.querySelector('article')
  assert.ok(card.querySelector('.mbadge.photo'), '應顯示照片標記')
  assert.ok(card.querySelector('.mbadge.video'), '應顯示本機影片標記')
  assert.ok(card.querySelector('.mbadge.cloud'), '應顯示雲端標記')
  assert.ok(card.querySelector('.mbadge.lock'), '應顯示密碼標記')
  assert.ok(card.querySelector('.mbadge.st-done'), '應顯示折過／練過標記')

  // .vault 往返
  const vaultBlob = a.buildVaultBlob([richItem, savedNote, ytBalloon])
  const restored = await a.parseVaultBlob(vaultBlob)
  assert.equal(restored.length, 3)
  const rRich = restored.find(x => x.id === 'rich-1')
  assert.equal(rRich.status, 'done')
  assert.equal(rRich.balloonSpec, '260 藍×2')
  assert.equal(rRich.photo.name, 'dog.png')
  assert.equal(rRich.file.name, 'demo.mp4')
  assert.equal(await a.crypt('vault-master-99', rRich.secret), 'vip-code-777')
  assert.equal(restored.find(x => x.t === 4).name, '尾牙演出流程筆記')

  // 6. 舊版 .vault 向下相容（無 thumb / status / balloonSpec / links）+ 惡意 thumb / status 拒絕
  const legacyJson = JSON.stringify([
    {
      id: 'legacy-1',
      t: 1,
      name: '舊版教學',
      category: '硬幣',
      refs: [],
      file: { offset: 0, size: 8, type: 'video/mp4', kind: 'Blob' }
    }
  ])
  const legacyRestored = await a.parseVaultBlob(
    new Blob([
      String(Buffer.byteLength(legacyJson)).padStart(12, '0'),
      legacyJson,
      new Uint8Array([0, 0, 0, 24, 102, 116, 121, 112])
    ])
  )
  assert.equal(legacyRestored.length, 1)

  const badThumbJson = JSON.stringify([
    { id: 'bad-t', t: 3, name: 'x', category: 'y', refs: [], thumb: 'javascript:alert(1)' }
  ])
  await assert.rejects(
    a.parseVaultBlob(
      new Blob([String(Buffer.byteLength(badThumbJson)).padStart(12, '0'), badThumbJson])
    )
  )

  const badStatusJson = JSON.stringify([
    { id: 'bad-s', t: 0, name: 'x', category: 'y', status: 'hacked' }
  ])
  await assert.rejects(
    a.parseVaultBlob(
      new Blob([String(Buffer.byteLength(badStatusJson)).padStart(12, '0'), badStatusJson])
    )
  )

  console.log(
    'PASS: all suites (PWA v3, 5-tab nav, notebook t=4, balloon spec & status filter, YT/Drive thumb preview, header media badges, crypto, .vault round-trip & legacy compat)'
  )
}

run().catch(e => {
  console.error(e)
  process.exitCode = 1
})
