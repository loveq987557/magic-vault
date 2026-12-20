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
    `;window.api={crypt,detail,edit,nav,save,quickSaveLink,parseLinkInfo,extractYoutubeId,buildVaultBlob,parseVaultBlob,rows:()=>rows,links,get}`
)

async function run() {
  const a = w.api
  for (let i = 0; i < 100 && !a.rows().length; i++) {
    await new Promise(r => setTimeout(r, 20))
  }

  // 0. 檢查 PWA 離線資產存在且 manifest 合法
  const manifest = JSON.parse(read('manifest.webmanifest'))
  assert.equal(manifest.display, 'standalone')
  assert.ok(manifest.share_target?.params?.url)
  assert.ok(read('sw.js').includes('magic-vault-v2'))
  assert.ok(read('icon.svg').includes('<svg'))

  // 1. 初始範例、關聯、新增道具、教學庫
  assert.equal(a.rows().length, 28)
  assert.equal(w.document.querySelectorAll('article').length, 6)
  a.detail('p0')
  assert.equal(w.document.querySelectorAll('.related').length, 5)

  a.edit({ t: 0 })
  let f = w.document.querySelector('form')
  f.elements.name.value = '測試道具'
  f.elements.category.value = '自訂'
  await f.onsubmit({ preventDefault() {} })
  assert.equal(a.rows()[0].name, '測試道具')

  a.nav(1)
  assert.equal(w.document.querySelectorAll('article').length, 13)

  // 2. 密碼加解密與錯誤密碼拒絕
  const secret = await a.crypt('test-only-pass', null, '範例字串')
  assert.equal(await a.crypt('test-only-pass', secret), '範例字串')
  await assert.rejects(a.crypt('wrong', secret))

  // 3. 主密碼兩次不一致阻擋 + 一致儲存 + 移除既有密碼
  alerts.length = 0
  a.edit({ t: 1, refs: ['p0'], category: '撲克牌' })
  f = w.document.querySelector('form')
  f.elements.name.value = '秘密教學'
  f.elements.pw.value = 'vimeo-secret-123'
  f.elements.pw.oninput()
  f.elements.pass.value = 'masterpass1'
  f.elements.pass2.value = 'masterpass2'
  await f.onsubmit({ preventDefault() {} })
  assert.ok(alerts.some(m => m.includes('不一致')))

  f.elements.pass2.value = 'masterpass1'
  await f.onsubmit({ preventDefault() {} })
  const savedLesson = a.rows().find(r => r.name === '秘密教學')
  assert.ok(savedLesson?.secret)
  assert.equal(await a.crypt('masterpass1', savedLesson.secret), 'vimeo-secret-123')

  a.edit(savedLesson)
  f = w.document.querySelector('form')
  f.elements.clearPw.checked = true
  f.elements.clearPw.onchange()
  await f.onsubmit({ preventDefault() {} })
  assert.equal(a.get(savedLesson.id).secret, undefined)

  // 4. 同一演出引用兩件道具，刪除其中一件後另一件仍可找到演出
  a.edit({ t: 2, refs: ['p0', 'p1'], category: '舞台' })
  f = w.document.querySelector('form')
  f.elements.name.value = '雙道具壓軸演出'
  f.elements.date.value = '2026-12-20'
  await f.onsubmit({ preventDefault() {} })
  const multiShow = a.rows().find(r => r.name === '雙道具壓軸演出')
  assert.deepEqual(Array.from(multiShow.refs).sort(), ['p0', 'p1'])

  confirmAnswer = true
  a.edit(a.get('p1'))
  await w.document.querySelector('#delete').onclick()
  assert.equal(a.get('p1'), undefined)
  const remainingShow = a.get(multiShow.id)
  assert.ok(remainingShow)
  assert.deepEqual(Array.from(remainingShow.refs), ['p0'])
  assert.ok(a.links(a.get('p0')).some(r => r.id === multiShow.id))

  // 5. YouTube / Google 雲端辨識 + 快速收錄魔術網址 + 從連結搜尋
  assert.equal(a.extractYoutubeId('https://youtu.be/dQw4w9WgXcQ'), 'dQw4w9WgXcQ')
  assert.equal(a.extractYoutubeId('https://www.youtube.com/shorts/abc123XYZ_-'), 'abc123XYZ_-')
  assert.equal(a.parseLinkInfo('https://drive.google.com/file/d/1AbCdEf/view').label, 'Google 雲端')

  // 快速收錄：貼整段分享文字（建立新紀錄）
  a.quickSaveLink()
  f = w.document.querySelector('#quick-form')
  f.elements.raw.value = '硬幣消失神技 https://youtu.be/dQw4w9WgXcQ'
  f.elements.raw.oninput()
  await f.onsubmit({ preventDefault() {} })
  const ytItem = a.rows().find(r => r.link === 'https://youtu.be/dQw4w9WgXcQ')
  assert.ok(ytItem)
  assert.equal(ytItem.name, '硬幣消失神技')
  assert.equal(ytItem.t, 3)

  // 詳情頁應有內嵌播放 YouTube 按鈕
  a.detail(ytItem.id)
  assert.ok(w.document.querySelector('#play-yt'))

  // 快速收錄：附加魔術相關網址到現有道具 p0
  a.quickSaveLink()
  f = w.document.querySelector('#quick-form')
  f.elements.raw.value = 'https://www.penguinmagic.com/p/12345'
  f.elements.dest.value = 'append'
  f.elements.dest.onchange()
  f.elements.targetId.value = 'p0'
  f.elements.linkTitle.value = 'Penguin Magic 道具頁'
  await f.onsubmit({ preventDefault() {} })
  assert.ok(a.get('p0').links.some(l => l.url === 'https://www.penguinmagic.com/p/12345'))

  // 從連結中搜尋：在道具庫搜 "penguinmagic" 找到 p0；在教學庫搜 "yt" 或影片 ID 找到 ytItem
  a.nav(0)
  const q = w.document.querySelector('#q')
  q.value = 'penguinmagic'
  q.oninput()
  assert.equal(w.document.querySelectorAll('article').length, 1)

  a.nav(1)
  q.value = 'dQw4w9WgXcQ'
  q.oninput()
  assert.equal(w.document.querySelectorAll('article').length, 1)

  q.value = 'yt'
  q.oninput()
  assert.ok(w.document.querySelectorAll('article').length >= 1)
  q.value = ''
  q.oninput()

  // 6. 影片與照片管理：附加、詳情檢查、備份還原（含多網址）與移除
  const samplePhoto = new File([new Uint8Array([137, 80, 78, 71, 13, 10])], 'card.png', {
    type: 'image/png'
  })
  const sampleVideo = new File([new Uint8Array([0, 0, 0, 24, 102, 116, 121, 112])], 'trick-demo.mp4', {
    type: 'video/mp4'
  })
  const mediaItem = {
    id: 'media-test-1',
    t: 3,
    name: '高階手法介紹',
    category: '撲克牌',
    date: '2026-12-20',
    link: 'https://drive.google.com/file/d/1AbCdEf/view',
    links: [{ title: '原理討論', url: 'https://example.org/forum/magic' }],
    note: '測試雲端與多網址',
    refs: ['p0'],
    photo: samplePhoto,
    file: sampleVideo,
    secret: await a.crypt('vault-master-99', null, 'vip-code-777'),
    demo: false
  }
  await a.save([mediaItem, ...a.rows()])

  a.detail(mediaItem.id)
  const videoEl = w.document.querySelector('video')
  assert.ok(videoEl)
  assert.equal(videoEl.getAttribute('preload'), 'metadata')
  assert.ok(w.document.querySelector('.media-meta').textContent.includes('trick-demo.mp4'))

  // 7. .vault 備份與還原完整往返（含附件、檔名、多網址、密碼）
  const vaultBlob = a.buildVaultBlob([a.get('p0'), mediaItem])
  const restored = await a.parseVaultBlob(vaultBlob)
  assert.equal(restored.length, 2)
  const rMedia = restored.find(x => x.id === mediaItem.id)
  assert.equal(rMedia.name, '高階手法介紹')
  assert.equal(rMedia.links.length, 1)
  assert.equal(rMedia.links[0].url, 'https://example.org/forum/magic')
  assert.deepEqual(Array.from(rMedia.refs), ['p0'])
  assert.equal(rMedia.photo.name, 'card.png')
  assert.equal(rMedia.file.name, 'trick-demo.mp4')
  assert.equal(await a.crypt('vault-master-99', rMedia.secret), 'vip-code-777')

  // 8. 向下相容：舊版 .vault（無 name 與無 links 欄位）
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
  const legacyBlob = new Blob([
    String(Buffer.byteLength(legacyJson)).padStart(12, '0'),
    legacyJson,
    new Uint8Array([0, 0, 0, 24, 102, 116, 121, 112])
  ])
  const legacyRestored = await a.parseVaultBlob(legacyBlob)
  assert.equal(legacyRestored.length, 1)
  assert.equal(legacyRestored[0].file.size, 8)

  // 9. 空陣列與異常/惡意備份拒絕（含惡意 javascript: 相關網址）
  const emptyRestored = await a.parseVaultBlob(a.buildVaultBlob([]))
  assert.deepEqual(Array.from(emptyRestored), [])
  await assert.rejects(a.parseVaultBlob(new Blob(['not-a-vault'])))
  await assert.rejects(a.parseVaultBlob(vaultBlob.slice(0, 20)))
  const badLinkJson = JSON.stringify([
    {
      id: 'bad-link-1',
      t: 0,
      name: 'bad',
      category: '其他',
      links: [{ title: 'xss', url: 'javascript:alert(1)' }]
    }
  ])
  await assert.rejects(
    a.parseVaultBlob(
      new Blob([String(Buffer.byteLength(badLinkJson)).padStart(12, '0'), badLinkJson])
    )
  )

  // 10. 編輯移除影片與照片
  a.edit(a.get(mediaItem.id))
  w.document.querySelector('#remove-photo').click()
  w.document.querySelector('#remove-video').click()
  await w.document.querySelector('form').onsubmit({ preventDefault() {} })
  const cleaned = a.get(mediaItem.id)
  assert.equal(cleaned.photo, undefined)
  assert.equal(cleaned.file, undefined)

  // 11. 網址下載影片錯誤提示
  alerts.length = 0
  w.fetch = async () => ({
    ok: true,
    status: 200,
    headers: { get: () => 'text/html; charset=utf-8' }
  })
  a.edit({ t: 3, refs: ['p0'], category: '撲克牌' })
  f = w.document.querySelector('form')
  f.elements.name.value = 'YouTube 連結測試'
  f.elements.link.value = 'https://www.youtube.com/watch?v=dQw4w9WgXcQ'
  f.elements.fetchVideo.checked = true
  await f.onsubmit({ preventDefault() {} })
  assert.ok(alerts.some(m => m.includes('不是影片檔')))

  console.log(
    'PASS: all 12 suites (PWA assets, seed, links, crypto, multi-prop delete, YT/cloud detect, quick-save URL, link search, media removal, .vault round-trip with multi-links, legacy compat, malformed rejection)'
  )
}

run().catch(e => {
  console.error(e)
  process.exitCode = 1
})
