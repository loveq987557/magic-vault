const $ = s => document.querySelector(s),
  D = $('dialog'),
  OUT = $('output'),
  icon = n => '<i data-lucide="' + n + '"></i>',
  esc = s => String(s ?? '').replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;')

const types = ['道具', '教學', '表演', '介紹影片', '筆記'],
  names = ['道具庫', '影片專區', '表演', '筆記本', '收藏'],
  symbols = ['box', 'video', 'clapperboard', 'notebook-pen', 'heart'],
  cats = ['撲克牌', '硬幣', '氣球', '舞台', '近距離', '心靈', '其他'],
  noteCats = ['演出流程', '道具點子', '台詞口白', '採購清單', '觀眾反應', '氣球筆記', '隨手記'],
  videoCats = ['氣球教學', '撲克牌', '硬幣', '舞台', '近距離', '心靈', '其他'],
  STATUS_META = {
    mastered: { label: '我會的', cls: 'st-mastered', icon: 'check' },
    done: { label: '折過／練過', cls: 'st-done', icon: 'sparkles' },
    want: { label: '有興趣', cls: 'st-want', icon: 'star' }
  },
  VALID_STATUS = ['', 'mastered', 'done', 'want']

let rows = [],
  page = 0,
  cat = '全部',
  statusFilter = 'all',
  db,
  listUrls = [],
  modalUrls = [],
  mode = localStorage.mode || 'grid',
  toastTimer = null,
  lockTimer = null,
  modalGuard = null,
  pendingShareHandled = false

const props = () => rows.filter(x => !x.t),
  links = x => rows.filter(y => y.refs?.includes(x.id)),
  get = id => rows.find(x => x.id === id)

function formatBytes(n) {
  if (!Number.isFinite(n) || n <= 0) return '0 B'
  const u = ['B', 'KB', 'MB', 'GB']
  let i = 0
  while (n >= 1024 && i < u.length - 1) {
    n /= 1024
    i++
  }
  return (i ? n.toFixed(n >= 100 ? 0 : 1) : n) + ' ' + u[i]
}

function formatTime(ts) {
  const n = Number(ts)
  if (!n) return '尚未備份'
  try {
    return new Date(n).toLocaleString('zh-TW', {
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit'
    })
  } catch {
    return new Date(n).toISOString().slice(0, 16).replace('T', ' ')
  }
}

function hasUnsavedBackup() {
  const changed = Number(localStorage.lastChangedAt || 0)
  const backed = Number(localStorage.lastBackupAt || 0)
  return changed > 0 && changed > backed
}

function updateBackupDot() {
  const dot = $('#backup-dot')
  if (dot) dot.hidden = !hasUnsavedBackup()
}

function extractYoutubeId(rawUrl) {
  if (!rawUrl || typeof rawUrl !== 'string') return ''
  try {
    const u = new URL(rawUrl.trim())
    const host = u.hostname.toLowerCase().replace(/^www\./, '').replace(/^m\./, '')
    if (host === 'youtu.be') {
      const id = u.pathname.split('/').filter(Boolean)[0] || ''
      return /^[a-zA-Z0-9_-]{11}$/.test(id) ? id : ''
    }
    if (host === 'youtube.com' || host === 'youtube-nocookie.com') {
      const v = u.searchParams.get('v')
      if (v && /^[a-zA-Z0-9_-]{11}$/.test(v)) return v
      const m = u.pathname.match(/^\/(?:shorts|embed|live|v)\/([a-zA-Z0-9_-]{11})/)
      if (m) return m[1]
    }
  } catch {}
  return ''
}

function extractDriveId(rawUrl) {
  if (!rawUrl || typeof rawUrl !== 'string') return ''
  try {
    const u = new URL(rawUrl.trim())
    const host = u.hostname.toLowerCase()
    if (host !== 'drive.google.com') return ''
    const m = u.pathname.match(/\/file\/d\/([a-zA-Z0-9_-]{10,})/)
    if (m) return m[1]
    const id = u.searchParams.get('id')
    if (id && /^[a-zA-Z0-9_-]{10,}$/.test(id)) return id
  } catch {}
  return ''
}

function deriveThumbUrl(rawUrl) {
  const ytId = extractYoutubeId(rawUrl)
  if (ytId) return 'https://i.ytimg.com/vi/' + ytId + '/hqdefault.jpg'
  const driveId = extractDriveId(rawUrl)
  if (driveId) return 'https://drive.google.com/thumbnail?id=' + driveId + '&sz=w800'
  return ''
}

async function fetchLinkPreview(rawUrl) {
  const fallbackThumb = deriveThumbUrl(rawUrl)
  const info = parseLinkInfo(rawUrl)
  if (!info || navigator.onLine === false) {
    return { thumb: fallbackThumb, title: '' }
  }
  try {
    if (info.ytId && typeof fetch === 'function') {
      const r = await fetch('https://www.youtube.com/oembed?url=' + encodeURIComponent(info.url) + '&format=json', {
        credentials: 'omit',
        referrerPolicy: 'no-referrer'
      })
      if (r.ok) {
        const j = await r.json()
        return {
          thumb: (typeof j.thumbnail_url === 'string' && j.thumbnail_url.startsWith('https://') ? j.thumbnail_url : fallbackThumb),
          title: typeof j.title === 'string' ? j.title.trim() : ''
        }
      }
    } else if (info.label === 'Vimeo' && typeof fetch === 'function') {
      const r = await fetch('https://vimeo.com/api/oembed.json?url=' + encodeURIComponent(info.url), {
        credentials: 'omit',
        referrerPolicy: 'no-referrer'
      })
      if (r.ok) {
        const j = await r.json()
        return {
          thumb: typeof j.thumbnail_url === 'string' && j.thumbnail_url.startsWith('https://') ? j.thumbnail_url : '',
          title: typeof j.title === 'string' ? j.title.trim() : ''
        }
      }
    }
  } catch {}
  return { thumb: fallbackThumb, title: '' }
}

function parseLinkInfo(rawUrl) {
  if (!rawUrl || typeof rawUrl !== 'string') return null
  const trimmed = rawUrl.trim()
  if (!/^https?:\/\//i.test(trimmed)) return null
  let u
  try {
    u = new URL(trimmed)
  } catch {
    return null
  }
  const host = u.hostname.toLowerCase().replace(/^www\./, '').replace(/^m\./, '')
  const ytId = extractYoutubeId(trimmed)
  if (ytId || host === 'youtube.com' || host === 'youtu.be') {
    return {
      url: trimmed,
      host,
      label: 'YouTube',
      kind: 'yt',
      ytId,
      keywords: 'youtube yt 影片 ' + ytId + ' ' + trimmed
    }
  }
  if (host === 'drive.google.com' || host === 'docs.google.com' || host === 'photos.google.com') {
    return {
      url: trimmed,
      host,
      label: 'Google 雲端',
      kind: 'cloud',
      ytId: '',
      keywords: 'google drive gdrive 雲端 雲端硬碟 ' + trimmed
    }
  }
  if (
    host.includes('dropbox.com') ||
    host.includes('onedrive.live.com') ||
    host === '1drv.ms' ||
    host.includes('icloud.com') ||
    host.includes('mega.nz') ||
    host.includes('box.com')
  ) {
    return {
      url: trimmed,
      host,
      label: '雲端硬碟',
      kind: 'cloud',
      ytId: '',
      keywords: 'cloud 雲端 雲端硬碟 ' + host + ' ' + trimmed
    }
  }
  if (host.includes('vimeo.com')) {
    return {
      url: trimmed,
      host,
      label: 'Vimeo',
      kind: 'yt',
      ytId: '',
      keywords: 'vimeo 影片 ' + trimmed
    }
  }
  if (host.includes('bilibili.com') || host === 'b23.tv') {
    return {
      url: trimmed,
      host,
      label: 'Bilibili',
      kind: 'yt',
      ytId: '',
      keywords: 'bilibili b站 影片 ' + trimmed
    }
  }
  if (host.includes('instagram.com')) {
    return { url: trimmed, host, label: 'Instagram', kind: 'web', ytId: '', keywords: 'instagram ig ' + trimmed }
  }
  if (host.includes('tiktok.com')) {
    return { url: trimmed, host, label: 'TikTok', kind: 'web', ytId: '', keywords: 'tiktok 抖音 ' + trimmed }
  }
  return {
    url: trimmed,
    host,
    label: host,
    kind: 'web',
    ytId: '',
    keywords: '網址 網頁 ' + host + ' ' + trimmed
  }
}

function extractUrlFromText(text) {
  if (!text || typeof text !== 'string') return { url: '', title: '' }
  const m = text.match(/https?:\/\/[^\s<>"{}|\\^`[\]]+/i)
  if (!m) return { url: '', title: text.trim() }
  const foundUrl = m[0].replace(/[),.;!?]+$/, '')
  const rest = text.replace(m[0], '').replace(/\s+/g, ' ').trim()
  return { url: foundUrl, title: rest }
}

function getAllLinks(x) {
  const arr = []
  if (x.link) {
    const info = parseLinkInfo(x.link)
    arr.push({
      title: info ? info.label + ' 連結' : '主要連結',
      url: x.link,
      primary: true,
      info
    })
  }
  if (Array.isArray(x.links)) {
    for (const item of x.links) {
      if (item && typeof item.url === 'string' && /^https?:\/\//i.test(item.url)) {
        arr.push({
          title: (item.title || '').trim() || parseLinkInfo(item.url)?.label || '相關網址',
          url: item.url.trim(),
          primary: false,
          info: parseLinkInfo(item.url)
        })
      }
    }
  }
  return arr
}

function toast(msg) {
  clearTimeout(toastTimer)
  if (D.open) {
    let box = D.querySelector('.dialog-toast')
    if (!box) {
      box = document.createElement('div')
      box.className = 'dialog-toast'
      box.setAttribute('role', 'status')
      const body = D.querySelector('.modal-body') || D
      body.appendChild(box)
    }
    box.textContent = msg
    box.hidden = false
    toastTimer = setTimeout(() => {
      if (box.isConnected) box.remove()
    }, 2400)
    return
  }
  if (!OUT) return
  OUT.textContent = msg
  OUT.hidden = false
  toastTimer = setTimeout(() => {
    OUT.hidden = true
  }, 2400)
}

function clearTimers() {
  if (lockTimer) {
    clearInterval(lockTimer)
    lockTimer = null
  }
}

function revokeList(arr) {
  arr.forEach(u => {
    try {
      URL.revokeObjectURL(u)
    } catch {}
  })
  arr.length = 0
}

function url(blob, scope = 'list') {
  const v = URL.createObjectURL(blob)
  ;(scope === 'modal' ? modalUrls : listUrls).push(v)
  return v
}

async function copyText(text, okMsg = '已複製') {
  try {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text)
      toast(okMsg)
      return true
    }
  } catch {}
  toast('請長按手動複製')
  return false
}

function updateNetworkBadge() {
  const badge = $('#net-badge')
  if (!badge) return
  badge.hidden = navigator.onLine !== false
}

window.addEventListener('online', () => {
  updateNetworkBadge()
  toast('已恢復網路連線')
})
window.addEventListener('offline', () => {
  updateNetworkBadge()
  toast('已切換為離線模式，本機資料與拍照皆可正常使用')
})
updateNetworkBadge()
updateBackupDot()

if ('serviceWorker' in navigator && location.protocol !== 'file:') {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('./sw.js').catch(() => {})
  })
}

function seed() {
  return ['經典撲克牌', '中國連環圈', '古典杯球', '消失絲巾', '銀幣組', '魔術高帽'].flatMap((name, i) => {
    let id = 'p' + i,
      category = ['撲克牌', '舞台', '近距離', '舞台', '硬幣', '舞台'][i]
    return [
      { id, name, category, t: 0, art: i, demo: true, fav: i === 0 || i === 3 },
      ...['道具介紹', '基礎手法', '舞台演出', '流程練習', '進階技巧']
        .slice(0, [5, 3, 4, 3, 4, 3][i])
        .map((title, j) => ({
          id: id + j,
          name: name + '・' + title,
          t: [3, 1, 2, 2, 1][j],
          category,
          refs: [id],
          demo: true,
          note: [
            '可加入 YouTube 或雲端介紹影片網址，方便演出前快速複習。',
            '分段練習動作，再配合口白完整演練。',
            '上台前確認觀眾視角、燈光和道具擺位。',
            '錄下完整流程，檢查節奏和停頓。',
            '從正面與側面檢查手勢。'
          ][j]
        }))
    ]
  })
}

const req = indexedDB.open('magic-vault', 1)
req.onupgradeneeded = () => req.result.createObjectStore('data')
req.onerror = () => alert('無法使用本機儲存，請確認瀏覽器設定。')
req.onsuccess = () => {
  db = req.result
  db.transaction('data').objectStore('data').get('rows').onsuccess = e => {
    rows = e.target.result ?? seed()
    render()
    checkIncomingShare()
  }
}

async function save(next, opts = {}) {
  await new Promise((ok, no) => {
    let settled = false
    const fail = err => {
      if (settled) return
      settled = true
      const name = err?.name || ''
      if (name === 'QuotaExceededError') {
        no(Error('儲存空間不足，請先移除部分本機影片或匯出備份後清理空間。'))
      } else {
        no(Error('儲存失敗，請確認手機剩餘空間。'))
      }
    }
    const tx = db.transaction('data', 'readwrite')
    tx.oncomplete = () => {
      if (!settled) {
        settled = true
        ok()
      }
    }
    tx.onerror = () => fail(tx.error)
    tx.onabort = () => fail(tx.error)
    tx.objectStore('data').put(next, 'rows')
  })
  rows = next
  if (opts.fromRestore) {
    const now = String(Date.now())
    localStorage.lastBackupAt = now
    localStorage.lastChangedAt = now
  } else {
    localStorage.lastChangedAt = String(Date.now())
  }
  updateBackupDot()
  render()
}

function getThumbFor(x) {
  if (x.thumb && typeof x.thumb === 'string' && x.thumb.startsWith('https://')) return x.thumb
  return deriveThumbUrl(x.link)
}

function art(x, scope = 'list') {
  const thumb = !x.photo ? getThumbFor(x) : ''
  const a = x.photo || thumb || x.art != null ? x : get(x.refs?.[0]) || x
  const primaryInfo = parseLinkInfo(x.link)
  let inner = ''
  if (a.photo) {
    inner = '<img alt="" src="' + url(a.photo, scope) + '">'
  } else if (thumb) {
    inner =
      '<img alt="" loading="lazy" src="' +
      esc(thumb) +
      '" onerror="this.hidden=true;if(this.nextElementSibling)this.nextElementSibling.hidden=false">' +
      '<span hidden>' +
      icon(symbols[x.t] || 'video') +
      '</span>'
  } else if (a.art != null) {
    inner =
      '<div class=tile style="background-position:' +
      (a.art % 2) * 100 +
      '% ' +
      Math.floor(a.art / 2) * 50 +
      '%"></div>'
  } else {
    inner = icon(symbols[x.t] || 'video')
  }

  let playBadge = ''
  if (x.file) {
    playBadge = '<span class="play-badge">' + icon('play') + '影片</span>'
  } else if (primaryInfo && (primaryInfo.kind === 'yt' || primaryInfo.kind === 'cloud')) {
    playBadge = '<span class="play-badge">' + icon('play') + esc(primaryInfo.label) + '</span>'
  }
  return '<div class="art">' + inner + playBadge + '</div>'
}

function nav(p) {
  page = p
  cat = '全部'
  statusFilter = 'all'
  $('#q').value = ''
  render()
  window.scrollTo(0, 0)
}

function filter(c) {
  cat = c
  render()
}

function filterStatus(st) {
  statusFilter = st
  render()
}

function pageDefaultType(p) {
  return [0, 3, 2, 4, 0][p] ?? 0
}

function buildSearchHaystack(x) {
  const allLinks = getAllLinks(x)
  const linkTokens = allLinks.flatMap(l => [l.title, l.url, l.info?.keywords || ''])
  const stLabel = x.status && STATUS_META[x.status] ? STATUS_META[x.status].label : ''
  return [
    x.name,
    x.category,
    x.note,
    x.date,
    x.balloonSpec,
    stLabel,
    ...(x.refs || []).map(i => get(i)?.name),
    ...linkTokens
  ]
    .join(' ')
    .toLowerCase()
}

function renderMediaBadges(x) {
  const badges = []
  if (x.photo) {
    badges.push('<span class="mbadge photo">' + icon('camera') + '照片</span>')
  }
  if (x.file) {
    badges.push('<span class="mbadge video">' + icon('film') + '本機影片</span>')
  }
  const allLinks = getAllLinks(x)
  if (allLinks.length) {
    const first = allLinks[0].info
    if (first?.kind === 'yt') {
      badges.push('<span class="mbadge video">' + icon('play') + esc(first.label) + '</span>')
    } else if (first?.kind === 'cloud') {
      badges.push('<span class="mbadge cloud">' + icon('cloud') + esc(first.label) + '</span>')
    } else {
      badges.push('<span class="mbadge">' + icon('external-link') + '網址</span>')
    }
    if (allLinks.length > 1) {
      badges.push('<span class="mbadge">+' + (allLinks.length - 1) + ' 網址</span>')
    }
  }
  if (x.secret) {
    badges.push('<span class="mbadge lock">' + icon('lock') + '密碼</span>')
  }
  if (x.status && STATUS_META[x.status]) {
    const m = STATUS_META[x.status]
    badges.push('<span class="mbadge ' + m.cls + '">' + icon(m.icon) + esc(m.label) + '</span>')
  }
  return badges.length ? '<div class="media-badges">' + badges.join('') + '</div>' : ''
}

function renderVideoQuickBar() {
  const box = $('#video-quick')
  if (!box) return
  if (page !== 1) {
    box.hidden = true
    box.innerHTML = ''
    return
  }
  box.hidden = false
  box.innerHTML =
    '<input type="url" id="vq-input" placeholder="貼上 YouTube／Google 雲端／氣球教學影片網址，立即抓取預覽圖…">' +
    '<button type="button" class="primary btn-sm" id="vq-go">' +
    icon('plus') +
    '預覽收錄</button>'
  $('#vq-go').onclick = () => {
    const raw = $('#vq-input').value.trim()
    quickSaveLink({ url: raw, defaultType: 3 })
  }
  $('#vq-input').onkeydown = e => {
    if (e.key === 'Enter') {
      e.preventDefault()
      $('#vq-go').click()
    }
  }
}

function renderStatusBar() {
  const bar = $('#status-bar')
  if (!bar) return
  if (page !== 0 && page !== 1) {
    bar.hidden = true
    bar.innerHTML = ''
    return
  }
  bar.hidden = false
  const opts = [
    ['all', '全部狀態'],
    ['mastered', '我會的'],
    ['done', '折過／練過'],
    ['want', '有興趣想學']
  ]
  bar.innerHTML = opts
    .map(
      ([k, label]) =>
        '<button type="button" onclick="filterStatus(\'' +
        k +
        '\')" class="' +
        (statusFilter === k ? 'on' : '') +
        '">' +
        label +
        '</button>'
    )
    .join('')
}

function render() {
  revokeList(listUrls)
  updateBackupDot()
  $('nav').innerHTML = names
    .map(
      (n, i) =>
        '<button type="button" onclick="nav(' +
        i +
        ')" class="' +
        (page === i ? 'on' : '') +
        '">' +
        icon(symbols[i]) +
        n +
        '</button>'
    )
    .join('')
  $('h1').textContent = names[page]
  const defT = pageDefaultType(page)
  $('#add').innerHTML = icon('plus') + '新增' + (page === 1 ? '影片' : types[defT])
  $('#q').placeholder =
    page === 4
      ? '搜尋收藏名稱、氣球、YT/雲端連結或筆記…'
      : page === 3
        ? '搜尋筆記標題、分類、內文或相關道具…'
        : '搜尋名稱、氣球、YT/雲端連結、狀態或筆記…'

  const all = rows.filter(x =>
    page === 4 ? x.fav : page === 1 ? x.t === 1 || x.t === 3 : page === 3 ? x.t === 4 : x.t === page
  )

  const baseChoices =
    page === 1
      ? ['教學', '介紹影片', '氣球教學', ...cats.filter(c => all.some(x => x.category === c))]
      : page === 3
        ? [...noteCats.filter(c => all.some(x => x.category === c))]
        : ['氣球', ...cats.filter(c => c !== '氣球' && all.some(x => x.category === c))]
  const choices = ['全部', ...new Set([...baseChoices, ...all.map(x => x.category)])]
  if (!choices.includes(cat)) cat = '全部'
  $('#cats').innerHTML = choices
    .map(c => '<button type="button" onclick="filter(this.textContent)" class="' + (cat === c ? 'on' : '') + '">' + esc(c) + '</button>')
    .join('')

  renderStatusBar()
  renderVideoQuickBar()

  const kw = $('#q').value.trim().toLowerCase()
  const shown = all.filter(
    x =>
      (cat === '全部' || x.category === cat || types[x.t] === cat) &&
      (statusFilter === 'all' || x.status === statusFilter) &&
      (!kw || buildSearchHaystack(x).includes(kw))
  )
  $('#count').textContent = shown.length + (page ? ' 筆' : ' 件')
  for (const m of ['list', 'grid']) $('#' + m).className = m === mode ? 'on' : ''
  $('section').className = mode
  $('section').innerHTML =
    shown
      .map(x => {
        const l = links(x),
          stats =
            x.t === 4
              ? icon('notebook-pen') +
                '筆記' +
                (x.date ? ' ' + esc(x.date) : '') +
                (x.refs?.length ? ' · ' + esc(get(x.refs[0])?.name || '') : '')
              : x.t
                ? icon(symbols[x.t] || 'video') +
                  types[x.t] +
                  ' ' +
                  esc(x.date || get(x.refs?.[0])?.name)
                : icon('book-open') +
                  l.filter(y => y.t === 1 || y.t === 3).length +
                  ' 影片<b></b>' +
                  icon('clapperboard') +
                  l.filter(y => y.t === 2).length +
                  ' 表演' +
                  (x.balloonSpec ? '<b></b>' + esc(x.balloonSpec) : '')
        return `<article tabindex="0" onkeydown="if(event.key==='Enter'&&event.target===this)this.click()" onclick="detail('${x.id}')">${art(x, 'list')}<button type="button" aria-label="收藏" aria-pressed="${!!x.fav}" class="fav ${x.fav ? 'liked' : ''}" onclick="event.stopPropagation();favorite('${x.id}')">${icon('heart')}</button><div class=body>${renderMediaBadges(x)}<div class=row><h3>${esc(x.name)}</h3><span class=tag>${esc(x.category)}</span></div><div class="stats row">${stats}</div></div></article>`
      })
      .join('') || '<p class=empty>目前沒有符合的紀錄</p>'
  icons()
}

function favorite(id) {
  const target = get(id)
  return save(rows.map(x => (x.id === id ? { ...x, fav: !x.fav } : x)))
    .then(() => {
      if (target) toast(target.fav ? '已取消收藏' : '已加入收藏')
    })
    .catch(e => alert(e.message))
}

$('#q').oninput = render
for (const m of ['list', 'grid'])
  $('#' + m).onclick = () => {
    localStorage.mode = mode = m
    render()
  }
$('#add').onclick = () => {
  const defT = pageDefaultType(page)
  const preCat = cat !== '全部' && !types.includes(cat) ? cat : ''
  edit({ t: defT, category: preCat })
}
if ($('#quick-link')) $('#quick-link').onclick = () => quickSaveLink()

function requestCloseModal() {
  if (modalGuard && !modalGuard()) return
  modalGuard = null
  D.close()
}

function modal(title, body, opts = {}) {
  clearTimers()
  revokeList(modalUrls)
  modalGuard = opts.guardClose || null
  D.dataset.backdropClose = opts.backdropClose === false ? '0' : '1'
  D.innerHTML =
    '<div class="row modal-head"><h2>' +
    esc(title) +
    '</h2><button type="button" aria-label="關閉" id="modal-close">' +
    icon('x') +
    '</button></div><div class="modal-body">' +
    body +
    '</div>'
  $('#modal-close').onclick = requestCloseModal
  if (!D.open) D.showModal()
  const mb = D.querySelector('.modal-body')
  if (mb) mb.scrollTop = 0
  icons()
}

D.addEventListener('cancel', e => {
  if (modalGuard && !modalGuard()) e.preventDefault()
})

D.addEventListener('click', e => {
  if (e.target === D && D.dataset.backdropClose !== '0') requestCloseModal()
})

D.onclose = () => {
  clearTimers()
  revokeList(modalUrls)
  modalGuard = null
  D.innerHTML = ''
  render()
}

function detail(id) {
  const x = get(id)
  if (!x) return D.close()
  const related = x.t ? props().filter(y => x.refs?.includes(y.id)) : links(x)
  const videoUrl = x.file ? url(x.file, 'modal') : ''
  const videoName = x.file?.name || 'video.mp4'
  const videoSize = x.file ? formatBytes(x.file.size) : ''
  const allLinks = getAllLinks(x)
  const primaryYt = allLinks.find(l => l.info?.ytId)?.info?.ytId || ''
  const thumb = getThumbFor(x)

  modal(
    x.name,
    `${renderMediaBadges(x)}
<div class=row><span class=tag>${types[x.t]} · ${esc(x.category)}</span>${esc(x.date)} ${x.demo ? '<small>範例</small>' : ''}<button type="button" class="fav2 ${x.fav ? 'liked' : ''}" aria-label="收藏" onclick="favorite('${id}').then(()=>detail('${id}'))">${icon('heart')}</button><button type="button" style="margin-left:auto" onclick="edit(get('${id}'))">${icon('pencil')}編輯</button></div>
${x.balloonSpec ? '<div class="spec-chip">氣球用料：' + esc(x.balloonSpec) + '</div>' : ''}
${!x.t || x.photo || thumb ? art(x, 'modal') : ''}
${
  primaryYt
    ? '<div id="yt-area"><button type="button" class="secondary" id="play-yt">' +
      icon('play') +
      '內嵌播放 YouTube 影片</button></div>'
    : ''
}
${
  videoUrl
    ? '<video controls playsinline preload="metadata" src="' +
      videoUrl +
      '"></video><div class="media-meta"><span>' +
      esc(videoName) +
      ' · ' +
      esc(videoSize) +
      '</span><a class="secondary btn-sm" download="' +
      esc(videoName) +
      '" href="' +
      videoUrl +
      '">' +
      icon('download') +
      '儲存到裝置</a></div>'
    : ''
}
<p>${esc(x.note)}</p>
${
  allLinks.length
    ? '<h4>影片與相關網址</h4><div class="link-list">' +
      allLinks
        .map(
          (l, idx) =>
            `<div class="link-item">${
              l.info ? '<span class="source-pill ' + l.info.kind + '">' + esc(l.info.label) + '</span>' : ''
            }<a target="_blank" rel="noopener noreferrer" href="${esc(l.url)}"><span>${esc(l.title)}<small>${esc(l.url)}</small></span></a><button type="button" class="secondary btn-sm copy-link-btn" data-idx="${idx}">複製</button></div>`
        )
        .join('') +
      '</div>'
    : ''
}
${x.secret ? '<button type="button" class=secondary id=unlock>' + icon('lock') + '解鎖密碼</button>' : ''}
<h4>${x.t ? '相關道具' : '相關影片、表演與筆記'}</h4>
${related.map(y => `<button type="button" class=related onclick="detail('${y.id}')">${icon(symbols[y.t] || 'video')}<span class=tag>${types[y.t]}</span>${esc(y.name)}</button>`).join('') || '<small>尚無關聯紀錄</small>'}
${x.t ? '' : '<div class=row style="margin-top:12px">' + [1, 3, 2, 4].map(t => `<button type="button" class=secondary onclick="edit({t:${t},refs:['${id}'],category:get('${id}').category})">＋${types[t]}</button>`).join('') + '</div>'}`
  )

  if ($('#play-yt') && primaryYt) {
    $('#play-yt').onclick = () => {
      if (navigator.onLine === false) {
        toast('目前為離線模式，連線後即可播放 YouTube 影片')
        return
      }
      $('#yt-area').innerHTML =
        '<div class="yt-box"><iframe src="https://www.youtube-nocookie.com/embed/' +
        primaryYt +
        '" title="YouTube 影片播放器" allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture" allowfullscreen></iframe></div>'
    }
  }

  D.querySelectorAll('.copy-link-btn').forEach(btn => {
    btn.onclick = () => {
      const target = allLinks[+btn.dataset.idx]
      if (target) copyText(target.url, '已複製網址')
    }
  })

  if (x.secret) $('#unlock').onclick = () => reveal(x)
}

function quickSaveLink(prefill = {}) {
  const initialUrl = prefill.url || ''
  const initialTitle = prefill.title || ''
  const defaultType = prefill.defaultType ?? 3
  let detectedThumb = ''
  const existingOptions = rows
    .map(r => `<option value="${r.id}">[${types[r.t]}] ${esc(r.name)}</option>`)
    .join('')

  modal(
    '快速收錄影片／魔術網址',
    `<form id="quick-form" autocomplete="off">
<p class="status-note">貼上 YouTube、Vimeo、Google 雲端或魔術／氣球網頁連結，將自動產生預覽圖並收錄。</p>
<label>網址（支援直接貼整段分享文字）
  <div class="row" style="margin-top:6px">
    <input type="text" name="raw" required placeholder="https://youtu.be/... 或貼上分享內容" value="${esc(initialUrl)}" style="margin-top:0;flex:1">
    <button type="button" class="secondary btn-sm" id="paste-url">貼上</button>
  </div>
</label>
<div id="link-detect" class="status-note"></div>
<div id="quick-preview"></div>
<label>收錄方式
  <select name="dest">
    <option value="new">建立為新的紀錄</option>
    <option value="append">加入現有道具／紀錄的「相關網址」</option>
  </select>
</label>
<div id="append-box" hidden>
  <label>選擇要附加的紀錄<select name="targetId">${existingOptions || '<option value="">尚無紀錄</option>'}</select></label>
  <label>網址標題（選填）<input type="text" name="linkTitle" placeholder="例如：購買連結、參考演出、雲端影片" value="${esc(initialTitle)}"></label>
</div>
<div id="new-box">
  <label>紀錄類型<select name="t">${types.map((s, i) => '<option value=' + i + (i === defaultType ? ' selected' : '') + '>' + s + '</option>').join('')}</select></label>
  <label>名稱<input type="text" name="name" maxlength="80" placeholder="例如：氣球貴賓狗教學、硬幣消失" value="${esc(initialTitle)}"></label>
  <label>分類<input type="text" name="category" list="quick-cats" value="${esc(prefill.category || '氣球教學')}"></label>
  <datalist id="quick-cats">${[...new Set([...videoCats, ...cats, ...noteCats, ...rows.map(r => r.category)])].map(c => '<option value="' + esc(c) + '"></option>').join('')}</datalist>
  <label>學習／作品狀態
    <select name="status">
      <option value="">不標記</option>
      <option value="want" selected>有興趣想學</option>
      <option value="done">折過／練過</option>
      <option value="mastered">我會的</option>
    </select>
  </label>
  <label>關聯道具（選填）<select name="propRef"><option value="">不關聯</option>${props().map(p => `<option value="${p.id}">${esc(p.name)}</option>`).join('')}</select></label>
  <label>筆記（選填）<textarea name="note" rows="2" placeholder="重點、時間點或用料備註…"></textarea></label>
</div>
<button class="primary">立即收錄</button>
</form>`,
    { backdropClose: false }
  )

  const f = $('#quick-form'),
    a = f.elements
  let previewSeq = 0

  const renderPreviewCard = (info, thumb) => {
    const pv = $('#quick-preview')
    if (!pv) return
    if (!info) {
      pv.innerHTML = ''
      return
    }
    if (thumb) {
      pv.innerHTML =
        '<div class="preview-card"><img alt="影片預覽圖" src="' +
        esc(thumb) +
        '" onerror="this.hidden=true"><div class="preview-cap"><span class="source-pill ' +
        info.kind +
        '">' +
        esc(info.label) +
        '</span><span>已自動載入預覽圖</span></div></div>'
    } else {
      pv.innerHTML =
        '<div class="preview-card"><div class="preview-cap"><span class="source-pill ' +
        info.kind +
        '">' +
        esc(info.label) +
        '</span><span>' +
        esc(info.host) +
        '</span></div></div>'
    }
  }

  const detect = () => {
    const parsed = extractUrlFromText(a.raw.value)
    const info = parseLinkInfo(parsed.url)
    const box = $('#link-detect')
    if (!info) {
      detectedThumb = ''
      box.innerHTML = a.raw.value.trim() ? '請輸入以 http:// 或 https:// 開頭的有效網址' : ''
      renderPreviewCard(null, '')
      return null
    }
    box.innerHTML =
      '已辨識來源：<span class="source-pill ' + info.kind + '">' + esc(info.label) + '</span>'
    if (parsed.title && !a.name.value.trim()) a.name.value = parsed.title.slice(0, 80)
    if (parsed.title && !a.linkTitle.value.trim()) a.linkTitle.value = parsed.title.slice(0, 80)
    if (info.kind === 'yt' || info.kind === 'cloud') {
      if (!a.t.dataset.touched) a.t.value = '3'
    } else if (!a.t.dataset.touched) {
      a.t.value = '1'
    }
    detectedThumb = deriveThumbUrl(info.url)
    renderPreviewCard(info, detectedThumb)

    const seq = ++previewSeq
    fetchLinkPreview(info.url).then(res => {
      if (seq !== previewSeq || !f.isConnected) return
      if (res.thumb) {
        detectedThumb = res.thumb
        renderPreviewCard(info, detectedThumb)
      }
      if (res.title && !a.name.value.trim()) a.name.value = res.title.slice(0, 80)
      if (res.title && !a.linkTitle.value.trim()) a.linkTitle.value = res.title.slice(0, 80)
    })
    return { parsed, info }
  }

  a.t.onchange = () => {
    a.t.dataset.touched = '1'
  }
  a.raw.oninput = detect
  a.dest.onchange = () => {
    const isAppend = a.dest.value === 'append'
    $('#append-box').hidden = !isAppend
    $('#new-box').hidden = isAppend
  }

  $('#paste-url').onclick = async () => {
    try {
      if (navigator.clipboard?.readText) {
        const txt = await navigator.clipboard.readText()
        if (txt) {
          a.raw.value = txt
          detect()
          toast('已貼上剪貼簿內容')
        }
      } else {
        toast('請長按輸入框貼上網址')
      }
    } catch {
      toast('瀏覽器未授權讀取剪貼簿，請手動貼上')
    }
  }

  detect()

  f.onsubmit = async e => {
    e.preventDefault()
    const res = detect()
    if (!res) return alert('請輸入有效的 http 或 https 網址')
    const { parsed, info } = res
    if (a.dest.value === 'append') {
      const target = get(a.targetId.value)
      if (!target) return alert('請先選擇要附加的紀錄')
      const nextLinks = [
        ...(Array.isArray(target.links) ? target.links : []),
        { title: a.linkTitle.value.trim() || info.label, url: info.url }
      ]
      await save(rows.map(r => (r.id === target.id ? { ...r, links: nextLinks, demo: false } : r)))
      detail(target.id)
      toast('已加入相關網址')
      return
    }
    const t = +a.t.value
    const name = a.name.value.trim() || parsed.title || info.label + ' 魔術資料'
    const category = a.category.value.trim() || '其他'
    const refId = a.propRef.value
    const item = {
      id: crypto.randomUUID(),
      t,
      name: name.slice(0, 80),
      category,
      date: '',
      link: info.url,
      thumb: detectedThumb || deriveThumbUrl(info.url) || undefined,
      status: a.status.value || undefined,
      links: [],
      note: a.note.value,
      refs: t && refId ? [refId] : [],
      demo: false
    }
    await save([item, ...rows])
    nav(t === 3 ? 1 : t === 4 ? 3 : t)
    detail(item.id)
    toast('已收錄到' + (t === 1 || t === 3 ? '影片專區' : names[t === 4 ? 3 : t]))
  }
}

function checkIncomingShare() {
  if (pendingShareHandled) return
  pendingShareHandled = true
  try {
    const sp = new URLSearchParams(location.search)
    const raw = sp.get('share_url') || sp.get('url') || sp.get('share_text') || ''
    const title = sp.get('share_title') || sp.get('title') || ''
    if (!raw && !title) return
    const parsed = extractUrlFromText(raw)
    if (history.replaceState) {
      const clean = location.pathname + location.hash
      history.replaceState(null, '', clean)
    }
    quickSaveLink({ url: parsed.url || raw, title: title || parsed.title })
  } catch {}
}

const enc = new TextEncoder()
async function crypt(pass, secret, value) {
  if (!crypto?.subtle) throw Error('此環境不支援密碼加密，請使用 HTTPS 或 localhost 開啟。')
  const salt = secret?.salt || crypto.getRandomValues(new Uint8Array(16)),
    iv = secret?.iv || crypto.getRandomValues(new Uint8Array(12)),
    c = crypto.subtle
  const base = await c.importKey('raw', enc.encode(pass), 'PBKDF2', false, ['deriveKey'])
  const key = await c.deriveKey(
    { name: 'PBKDF2', hash: 'SHA-256', salt, iterations: 600000 },
    base,
    { name: 'AES-GCM', length: 256 },
    false,
    ['encrypt', 'decrypt']
  )
  const alg = { name: 'AES-GCM', iv }
  return secret
    ? new TextDecoder().decode(await c.decrypt(alg, key, secret.data))
    : { iv, salt, data: await c.encrypt(alg, key, enc.encode(value)) }
}

function bindPwToggle(root) {
  root.querySelectorAll('.pw-toggle').forEach(btn => {
    btn.onclick = () => {
      const inp = btn.previousElementSibling
      if (!inp) return
      const show = inp.type === 'password'
      inp.type = show ? 'text' : 'password'
      btn.setAttribute('aria-label', show ? '隱藏密碼' : '顯示密碼')
    }
  })
}

function reveal(x) {
  modal(
    '解鎖密碼',
    `<form><div class="pw-wrap"><input type=password required placeholder="輸入此筆的主密碼"><button type="button" class="pw-toggle" aria-label="顯示密碼">${icon('eye')}</button></div><button class=primary>解鎖</button></form><button type="button" class="secondary" id=back>返回</button>`,
    { backdropClose: false }
  )
  bindPwToggle(D)
  $('#back').onclick = () => detail(x.id)
  $('form').onsubmit = async e => {
    e.preventDefault()
    const btn = $('form button.primary')
    btn.disabled = true
    btn.textContent = '解鎖中…'
    try {
      const v = await crypt($('form input').value, x.secret)
      if (!$('#back')) return
      let masked = false,
        left = 30
      $('form').innerHTML = `<div class="secret-box"><p class="secret-val" id="secret-text"></p><div class="row"><button type="button" class="primary btn-sm" id="copy-pw">複製密碼</button><button type="button" class="secondary btn-sm" id="mask-pw">${icon('eye')}隱藏</button></div><p class="status-note" id="lock-cd">30 秒後將自動重新鎖定</p></div>`
      const textEl = $('#secret-text')
      textEl.textContent = v
      $('#mask-pw').onclick = () => {
        masked = !masked
        textEl.textContent = masked ? '•'.repeat(Math.max(8, v.length)) : v
        $('#mask-pw').innerHTML = icon('eye') + (masked ? '顯示' : '隱藏')
        icons()
      }
      $('#copy-pw').onclick = () => copyText(v, '已複製密碼')
      clearTimers()
      lockTimer = setInterval(() => {
        left--
        const cd = $('#lock-cd')
        if (!cd) return clearTimers()
        if (left <= 0) {
          clearTimers()
          reveal(x)
          toast('已自動重新鎖定密碼')
        } else {
          cd.textContent = left + ' 秒後將自動重新鎖定'
        }
      }, 1000)
      icons()
    } catch (err) {
      alert(err?.message?.includes('HTTPS') ? err.message : '主密碼錯誤')
      btn.disabled = false
      btn.textContent = '解鎖'
    }
  }
}

async function compressPhoto(file) {
  if (!file || file.size <= 500 * 1024 || typeof createImageBitmap !== 'function' || typeof document === 'undefined') {
    return file
  }
  try {
    const bmp = await createImageBitmap(file)
    const maxSide = 1600
    const scale = Math.min(1, maxSide / Math.max(bmp.width, bmp.height))
    const w = Math.max(1, Math.round(bmp.width * scale))
    const h = Math.max(1, Math.round(bmp.height * scale))
    const canvas = document.createElement('canvas')
    canvas.width = w
    canvas.height = h
    const ctx = canvas.getContext('2d')
    if (!ctx) {
      bmp.close?.()
      return file
    }
    ctx.drawImage(bmp, 0, 0, w, h)
    bmp.close?.()
    const blob = await new Promise(res => canvas.toBlob(res, 'image/jpeg', 0.82))
    if (!blob || blob.size >= file.size) return file
    const baseName = (file.name || 'photo').replace(/\.[^.]+$/, '') + '.jpg'
    return typeof File === 'function' ? new File([blob], baseName, { type: 'image/jpeg' }) : blob
  } catch {
    return file
  }
}

function edit(x) {
  let dirty = false
  let photo = x.photo || null
  let artIndex = x.art
  let currentFile = x.file || null
  let removedFile = false
  let thumbUrl = x.thumb || ''
  let extraLinks = Array.isArray(x.links) ? x.links.map(l => ({ title: l.title || '', url: l.url || '' })) : []
  const isNote = x.t === 4

  const field = (label, key, type = 'text', ph = '') =>
    `<label>${label}<input type="${type}" name="${key}" value="${esc(x[key])}" ${ph ? 'placeholder="' + esc(ph) + '"' : ''} ${key === 'name' ? 'required maxlength=80' : ''}></label>`

  const catOptions = [
    ...new Set([
      ...(isNote ? noteCats : x.t === 1 || x.t === 3 ? videoCats : cats),
      ...cats,
      ...noteCats,
      ...rows.map(r => r.category)
    ])
  ]

  modal(
    (x.id ? '編輯' : '新增') + types[x.t],
    `<form autocomplete=off>
<select name=t aria-label="紀錄類型">${types.map((s, i) => '<option value=' + i + (i === x.t ? ' selected' : '') + '>' + s + '</option>').join('')}</select>
${field(isNote ? '筆記標題' : '名稱', 'name')}
<div class="row cam-actions">
  <label class="file cam-primary">${icon('camera')}手機拍照<input hidden type=file accept="image/*" capture=environment name=cam></label>
  <label class="file">${icon('image')}從相簿選取<input hidden type=file accept="image/*" name=pic></label>
</div>
<div id=photo></div>
<label>分類<input required name=category list=categories placeholder="${isNote ? '選擇或輸入筆記分類（如演出流程、道具點子）' : '選擇或輸入自訂分類（如氣球、氣球教學）'}" value="${esc(x.category)}"></label><datalist id=categories>${catOptions.map(c => '<option value="' + esc(c) + '"></option>').join('')}</datalist>
<label>學習／作品狀態（氣球、魔術皆可標記）
  <select name="status">
    <option value="" ${!x.status ? 'selected' : ''}>不標記</option>
    <option value="mastered" ${x.status === 'mastered' ? 'selected' : ''}>我會的（已熟練／能上台）</option>
    <option value="done" ${x.status === 'done' ? 'selected' : ''}>折過／練過</option>
    <option value="want" ${x.status === 'want' ? 'selected' : ''}>有興趣／想學</option>
  </select>
</label>
<div id="balloon-box" hidden>
  <label>氣球用料／規格（選填）<input type="text" name="balloonSpec" placeholder="例如：260 紅×2、160 白×1、5吋圓球" value="${esc(x.balloonSpec)}"></label>
</div>
<div id=relations><fieldset><legend>相關道具（可複選）</legend>${props().map(p => `<label><input type=checkbox name=ref value="${p.id}" ${x.refs?.includes(p.id) ? 'checked' : ''}><span>${esc(p.name)}</span></label>`).join('') || '<small>尚無道具</small>'}</fieldset>${field('日期', 'date', 'date')}</div>
${field('主要影片／雲端／YouTube 網址', 'link', 'url', 'https://youtu.be/... 或 Google 雲端分享連結')}
<div id="primary-link-hint" class="status-note"></div>
<div id="edit-link-preview"></div>
<div>
  <div class="row" style="justify-content:space-between;margin-top:12px">
    <strong>魔術相關網址（選填，可多筆）</strong>
    <button type="button" class="secondary btn-sm" id="add-extra-link">${icon('plus')}新增網址</button>
  </div>
  <div id="extra-links"></div>
</div>
<label>密碼${x.secret ? '（留空保留原密碼）' : ''}<div class="pw-wrap"><input type=password name=pw autocomplete=new-password><button type="button" class="pw-toggle" aria-label="顯示密碼">${icon('eye')}</button></div></label>
${x.secret ? '<label class="check-row"><input type=checkbox name=clearPw> 移除已儲存的密碼</label>' : ''}
<div hidden id=master>
  <label>主密碼<div class="pw-wrap"><input type=password minlength=8 name=pass autocomplete=new-password placeholder="至少 8 個字元"><button type="button" class="pw-toggle" aria-label="顯示密碼">${icon('eye')}</button></div></label>
  <label>確認主密碼<div class="pw-wrap"><input type=password minlength=8 name=pass2 autocomplete=new-password placeholder="再輸入一次主密碼"><button type="button" class="pw-toggle" aria-label="顯示密碼">${icon('eye')}</button></div></label>
  <small>用來加密這筆密碼，請自行牢記，遺失無法復原。</small>
</div>
<details class="adv-box"${x.file ? ' open' : ''}>
  <summary>進階：本機離線影片（選用）</summary>
  <label>匯入本機影片${x.file ? '（已儲存，選取可替換）' : ''}<input type=file accept="video/*" name=movie></label>
  <div id=video-info></div>
  <label class="check-row"><input type=checkbox name=fetchVideo> 從上方網址下載影片並存到本機</label><small>平常建議僅存 YouTube／雲端連結以節省手機空間；此功能僅限允許跨站下載的影片直連。</small>
</details>
<label>${isNote ? '筆記內容' : '筆記'}<textarea name=note rows="${isNote ? 8 : 3}" placeholder="${isNote ? '自由記錄表演流程、道具點子、台詞、觀眾反應、氣球步驟…' : '手法、道具位置、演出流程…'}">${esc(x.note)}</textarea></label>
<button class=primary>儲存紀錄</button></form>
${x.id ? '<button type="button" class=danger id=delete>' + icon('trash-2') + '刪除紀錄</button>' : ''}`,
    {
      backdropClose: false,
      guardClose: () => !dirty || confirm('尚有未儲存的修改，確定要離開嗎？')
    }
  )

  const f = $('form'),
    a = f.elements
  bindPwToggle(D)

  const syncBalloonBox = () => {
    const show = /氣球|balloon/i.test(a.category.value) || !!a.balloonSpec.value.trim()
    $('#balloon-box').hidden = !show
  }
  a.category.addEventListener('input', syncBalloonBox)
  syncBalloonBox()

  let linkSeq = 0
  const updatePrimaryHint = () => {
    const info = parseLinkInfo(a.link.value)
    const hint = $('#primary-link-hint')
    const pv = $('#edit-link-preview')
    if (!info) {
      hint.innerHTML = ''
      pv.innerHTML = ''
      thumbUrl = ''
      return
    }
    hint.innerHTML =
      '已辨識：<span class="source-pill ' + info.kind + '">' + esc(info.label) + '</span>（支援用關鍵字或連結片段直接搜尋）'
    const quickThumb = deriveThumbUrl(info.url)
    thumbUrl = quickThumb || thumbUrl
    const renderPv = t => {
      pv.innerHTML = t
        ? '<div class="preview-card"><img alt="影片預覽圖" src="' +
          esc(t) +
          '" onerror="this.hidden=true"><div class="preview-cap"><span>影片預覽圖（將顯示於影片專區卡片）</span></div></div>'
        : ''
    }
    renderPv(thumbUrl)
    const seq = ++linkSeq
    fetchLinkPreview(info.url).then(res => {
      if (seq !== linkSeq || !f.isConnected) return
      if (res.thumb) {
        thumbUrl = res.thumb
        renderPv(thumbUrl)
      }
      if (res.title && !a.name.value.trim()) a.name.value = res.title.slice(0, 80)
    })
  }
  a.link.oninput = updatePrimaryHint
  updatePrimaryHint()

  const renderExtraLinks = () => {
    const container = $('#extra-links')
    if (!extraLinks.length) {
      container.innerHTML = '<small>可記錄購買頁、論壇討論、備用雲端或參考演出連結。</small>'
      return
    }
    container.innerHTML = extraLinks
      .map(
        (item, idx) => `<div class="extra-link-row" data-idx="${idx}">
          <div class="row">
            <small>相關網址 #${idx + 1}</small>
            <button type="button" class="danger btn-sm rm-extra" data-idx="${idx}">移除</button>
          </div>
          <input type="text" class="ex-title" data-idx="${idx}" placeholder="標題（例如：購買連結、手法討論）" value="${esc(item.title)}">
          <input type="url" class="ex-url" data-idx="${idx}" placeholder="https://..." value="${esc(item.url)}">
        </div>`
      )
      .join('')
    container.querySelectorAll('.ex-title').forEach(inp => {
      inp.oninput = () => {
        extraLinks[+inp.dataset.idx].title = inp.value
        dirty = true
      }
    })
    container.querySelectorAll('.ex-url').forEach(inp => {
      inp.oninput = () => {
        extraLinks[+inp.dataset.idx].url = inp.value
        dirty = true
      }
    })
    container.querySelectorAll('.rm-extra').forEach(btn => {
      btn.onclick = () => {
        extraLinks.splice(+btn.dataset.idx, 1)
        dirty = true
        renderExtraLinks()
      }
    })
  }
  $('#add-extra-link').onclick = () => {
    extraLinks.push({ title: '', url: '' })
    dirty = true
    renderExtraLinks()
  }
  renderExtraLinks()

  const renderPhotoPreview = () => {
    const el = $('#photo')
    if (!photo && artIndex == null) {
      el.innerHTML = ''
      return
    }
    el.innerHTML =
      art({ photo, art: artIndex, t: +a.t.value }, 'modal') +
      '<div class="media-meta"><span>' +
      (photo ? esc(photo.name || '已拍攝／選取照片') + ' · ' + formatBytes(photo.size) : '預設範例插圖') +
      '</span><button type="button" class="danger btn-sm" id="remove-photo">' +
      icon('trash-2') +
      '移除照片</button></div>'
    $('#remove-photo').onclick = () => {
      photo = null
      artIndex = null
      dirty = true
      renderPhotoPreview()
    }
    icons()
  }

  const renderVideoInfo = () => {
    const el = $('#video-info')
    const picked = a.movie.files[0]
    const target = picked || (removedFile ? null : currentFile)
    if (!target) {
      el.innerHTML = ''
      return
    }
    el.innerHTML =
      '<div class="media-meta"><span>' +
      icon('video') +
      ' ' +
      esc(target.name || '已儲存影片') +
      ' · ' +
      formatBytes(target.size) +
      '</span><button type="button" class="danger btn-sm" id="remove-video">' +
      icon('trash-2') +
      '移除影片</button></div>'
    $('#remove-video').onclick = () => {
      a.movie.value = ''
      currentFile = null
      removedFile = true
      dirty = true
      renderVideoInfo()
    }
    icons()
  }

  renderPhotoPreview()
  renderVideoInfo()

  if (x.id) a.t.disabled = true
  ;(a.t.onchange = () => {
    $('#relations').hidden = a.t.value === '0'
  })()

  f.addEventListener('input', () => {
    dirty = true
  })
  f.addEventListener('change', () => {
    dirty = true
  })

  a.pw.oninput = () => {
    const hasPw = !!a.pw.value
    $('#master').hidden = !hasPw
    a.pass.required = hasPw
    a.pass2.required = hasPw
    if (hasPw && a.clearPw) a.clearPw.checked = false
  }

  if (a.clearPw) {
    a.clearPw.onchange = () => {
      if (a.clearPw.checked) {
        a.pw.value = ''
        a.pass.value = ''
        a.pass2.value = ''
        $('#master').hidden = true
        a.pass.required = false
        a.pass2.required = false
      }
    }
  }

  a.movie.onchange = () => {
    if (a.movie.files[0]) {
      removedFile = false
      a.fetchVideo.checked = false
    }
    renderVideoInfo()
  }

  for (const input of [a.pic, a.cam]) {
    input.onchange = () => {
      if (input.files[0]) {
        photo = input.files[0]
        artIndex = null
        dirty = true
        renderPhotoPreview()
      }
    }
  }

  if (x.id) {
    $('#delete').onclick = async () => {
      if (confirm('確定刪除此筆紀錄？相關紀錄將保留。')) {
        await save(
          rows
            .filter(y => x.id !== y.id)
            .map(y => ({ ...y, refs: y.refs?.filter(i => i !== x.id) }))
        )
        dirty = false
        D.close()
        toast('已刪除紀錄')
      }
    }
  }

  f.onsubmit = async e => {
    e.preventDefault()
    const b = f.querySelector('button.primary'),
      t = +a.t.value,
      link = a.link.value.trim(),
      name = a.name.value.trim(),
      category = a.category.value.trim()
    if (!name || !category) return alert('請填寫名稱和分類')
    if (link && !/^https?:\/\//i.test(link)) return alert('請輸入 http 或 https 網址')

    const cleanedExtraLinks = []
    for (const item of extraLinks) {
      const u = (item.url || '').trim()
      const title = (item.title || '').trim()
      if (!u && !title) continue
      if (!/^https?:\/\//i.test(u)) return alert('相關網址請輸入完整的 http:// 或 https:// 連結')
      cleanedExtraLinks.push({ title: title || parseLinkInfo(u)?.label || '相關網址', url: u })
    }

    if (a.pw.value) {
      if (a.pass.value.length < 8) return alert('主密碼至少需要 8 個字元')
      if (a.pass.value !== a.pass2.value) return alert('兩次輸入的主密碼不一致，請重新確認。')
    }
    b.disabled = true
    b.textContent = '儲存中…'
    try {
      let file = a.movie.files[0] || (removedFile ? null : currentFile)
      if (a.fetchVideo.checked) {
        if (!link) throw Error('請先輸入影片直連網址，或取消勾選「從上方網址下載影片」。')
        if (a.movie.files.length) throw Error('已選取本機影片，請取消勾選「從上方網址下載影片」再儲存。')
        b.textContent = '正在下載影片…'
        let r
        const ac = new AbortController()
        const dlTimer = setTimeout(() => ac.abort(), 180000)
        try {
          r = await fetch(link, {
            credentials: 'omit',
            referrerPolicy: 'no-referrer',
            signal: ac.signal
          })
        } catch (err) {
          throw Error(
            err?.name === 'AbortError' || err?.name === 'TimeoutError'
              ? '影片下載逾時，請確認網路狀況或改為本機匯入。'
              : '無法跨站下載此網址（網站不允許跨域讀取或網路錯誤），請取消勾選以保留網址。'
          )
        } finally {
          clearTimeout(dlTimer)
        }
        const ct = r.headers.get('content-type') || ''
        if (!r.ok) throw Error('影片下載失敗（HTTP ' + r.status + '），請確認連結有效。')
        if (!ct.toLowerCase().startsWith('video/')) {
          throw Error('此網址回傳的不是影片檔（可能是網頁），請取消勾選以保留網址。')
        }
        const dlBlob = await r.blob()
        const ext = (ct.split('/')[1] || 'mp4').split(';')[0].replace(/[^a-z0-9]/gi, '') || 'mp4'
        file =
          typeof File === 'function'
            ? new File([dlBlob], name.slice(0, 40) + '.' + ext, { type: dlBlob.type || ct })
            : dlBlob
        b.textContent = '儲存中…'
      }

      if (photo && photo !== x.photo) {
        b.textContent = '處理照片中…'
      }
      const finalPhoto = photo && photo !== x.photo ? await compressPhoto(photo) : photo
      let secret = x.secret
      if (a.clearPw?.checked) {
        secret = null
      } else if (a.pw.value) {
        b.textContent = '加密密碼中…'
        secret = await crypt(a.pass.value, null, a.pw.value)
        b.textContent = '儲存中…'
      }

      const finalThumb = link ? thumbUrl || deriveThumbUrl(link) || undefined : undefined
      const item = {
        ...x,
        id: x.id || crypto.randomUUID(),
        t,
        photo: finalPhoto || undefined,
        art: finalPhoto ? undefined : artIndex,
        category,
        name,
        status: a.status.value || undefined,
        balloonSpec: a.balloonSpec.value.trim() || undefined,
        date: t ? a.date.value : '',
        link,
        thumb: finalThumb,
        links: cleanedExtraLinks,
        secret: secret || undefined,
        file: file || undefined,
        note: a.note.value,
        refs: t ? new FormData(f).getAll('ref') : [],
        demo: false
      }
      if (!f.isConnected || !D.open) return
      await save(x.id ? rows.map(y => (y.id === x.id ? item : y)) : [item, ...rows])
      dirty = false
      nav(t === 3 ? 1 : t === 4 ? 3 : t)
      detail(item.id)
      toast('已儲存紀錄')
    } catch (err) {
      alert(err.message || '儲存失敗')
    } finally {
      b.disabled = false
      b.textContent = '儲存紀錄'
    }
  }
}

function isBinary(v) {
  if (!v || typeof v !== 'object') return false
  if (v instanceof Blob || v instanceof ArrayBuffer || ArrayBuffer.isView(v)) return true
  const tag = Object.prototype.toString.call(v)
  return (
    tag === '[object Blob]' ||
    tag === '[object File]' ||
    tag === '[object ArrayBuffer]' ||
    tag === '[object Uint8Array]'
  )
}

function buildVaultBlob(list) {
  const parts = []
  let offset = 0
  const data = JSON.stringify(list, (k, v) => {
    if (isBinary(v)) {
      const size = v.size ?? v.byteLength
      const part = { offset, size, type: v.type || '', kind: v.constructor?.name || 'Blob' }
      if (typeof v.name === 'string' && v.name) part.name = v.name
      offset += size
      parts.push(v)
      return part
    }
    return v
  })
  const headerLen = String(new Blob([data]).size).padStart(12, '0')
  return new Blob([headerLen, data, ...parts], { type: 'application/octet-stream' })
}

async function parseVaultBlob(f) {
  if (!f || f.size < 14) throw Error('備份檔格式無效')
  const prefix = await f.slice(0, 12).text()
  if (!/^\d{12}$/.test(prefix)) throw Error('備份檔標頭格式錯誤')
  const jsonSize = Number(prefix)
  const start = 12 + jsonSize
  if (!Number.isSafeInteger(start) || start > f.size) throw Error('備份檔已損毀或截斷')
  const items = JSON.parse(await f.slice(12, start).text())
  if (!Array.isArray(items)) throw Error('備份內容不是有效的紀錄清單')

  async function part(p, kind) {
    if (
      !p ||
      !Number.isSafeInteger(p.offset) ||
      !Number.isSafeInteger(p.size) ||
      p.offset < 0 ||
      p.size < 0 ||
      start + p.offset + p.size > f.size
    ) {
      throw Error('備份附件區段越界或損毀')
    }
    const rawType = typeof p.type === 'string' ? p.type.trim().toLowerCase() : ''
    if (kind) {
      if (rawType === 'image/svg+xml') throw Error('不支援 SVG 附件')
      const mime = rawType || (kind === 'image' ? 'image/jpeg' : 'video/mp4')
      if (!mime.startsWith(kind + '/')) throw Error('附件類型不相符')
      const blob = f.slice(start + p.offset, start + p.offset + p.size, mime)
      if (typeof p.name === 'string' && p.name.trim() && typeof File === 'function') {
        return new File([blob], p.name.trim(), { type: mime })
      }
      return blob
    }
    const blob = f.slice(start + p.offset, start + p.offset + p.size)
    return new Uint8Array(await blob.arrayBuffer())
  }

  for (const x of items) {
    if (
      !x ||
      typeof x !== 'object' ||
      typeof x.id !== 'string' ||
      !/^[a-zA-Z0-9_-]{1,64}$/.test(x.id) ||
      ![0, 1, 2, 3, 4].includes(x.t) ||
      typeof x.name !== 'string' ||
      typeof x.category !== 'string' ||
      (x.link && (typeof x.link !== 'string' || !/^https?:\/\//i.test(x.link))) ||
      (x.thumb != null && (typeof x.thumb !== 'string' || !/^https:\/\//i.test(x.thumb))) ||
      (x.status != null && !VALID_STATUS.includes(x.status)) ||
      (x.balloonSpec != null && typeof x.balloonSpec !== 'string') ||
      (x.art != null && (!Number.isInteger(x.art) || x.art < 0 || x.art > 5)) ||
      (x.t && (!Array.isArray(x.refs) || !x.refs.every(r => typeof r === 'string')))
    ) {
      throw Error('備份紀錄欄位驗證失敗')
    }
    if (x.links != null) {
      if (
        !Array.isArray(x.links) ||
        !x.links.every(
          l =>
            l &&
            typeof l === 'object' &&
            typeof l.url === 'string' &&
            /^https?:\/\//i.test(l.url) &&
            (l.title == null || typeof l.title === 'string')
        )
      ) {
        throw Error('備份中的相關網址格式無效')
      }
    }
    if (!x.t) x.refs = []
    if (x.secret) {
      for (const k of ['salt', 'iv', 'data']) x.secret[k] = await part(x.secret[k])
    }
    if (x.photo) x.photo = await part(x.photo, 'image')
    if (x.file) x.file = await part(x.file, 'video')
  }
  return items
}

async function shareOrDownloadVault(preferShare = false) {
  const blob = buildVaultBlob(rows)
  const fileName = 'MagicVault-' + new Date().toISOString().slice(0, 10) + '.vault'
  if (preferShare && typeof File === 'function' && navigator.share) {
    const vaultFile = new File([blob], fileName, { type: 'application/octet-stream' })
    if (!navigator.canShare || navigator.canShare({ files: [vaultFile] })) {
      try {
        await navigator.share({
          files: [vaultFile],
          title: '幻術藏閣備份（含照片）',
          text: '請儲存到 Google 雲端硬碟或 iCloud Drive，換手機時可直接還原所有照片與資料。'
        })
        localStorage.lastBackupAt = String(Date.now())
        updateBackupDot()
        toast('已完成雲端分享備份')
        return
      } catch (err) {
        if (err?.name === 'AbortError') return
      }
    }
  }
  const dlUrl = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = dlUrl
  a.download = fileName
  a.click()
  setTimeout(() => URL.revokeObjectURL(dlUrl), 10000)
  localStorage.lastBackupAt = String(Date.now())
  updateBackupDot()
  toast('已開始下載備份檔（' + formatBytes(blob.size) + '）')
}

$('#settings').onclick = () => {
  const mediaBytes = rows.reduce((sum, x) => sum + (x.photo?.size || 0) + (x.file?.size || 0), 0)
  const photoCount = rows.filter(x => x.photo).length
  const linkCount = rows.reduce((sum, x) => sum + getAllLinks(x).length, 0)
  const secretCount = rows.filter(x => x.secret).length
  const swReady = 'serviceWorker' in navigator && location.protocol !== 'file:'
  const needBackup = hasUnsavedBackup()
  modal(
    '資料管理與換機備份',
    `<p>所有資料與拍照照片都保存在這支手機中，支援離線開啟。<strong>換手機前請先點下方「分享備份到雲端」存進 Google 雲端硬碟或 iCloud</strong>，新手機匯入該 .vault 檔即可 100% 還原所有照片與筆記。</p>
<div class="storage-card">
  <div>目前共 <strong>${rows.length}</strong> 筆紀錄（道具 ${props().length}、照片 ${photoCount}、網址 ${linkCount}、密碼 ${secretCount}）</div>
  <div class="status-note">本機照片／附件約佔 ${formatBytes(mediaBytes)}</div>
  <div class="status-note ${needBackup ? 'backup-warn' : ''}">上次備份：${esc(formatTime(localStorage.lastBackupAt))}${needBackup ? '（有新資料尚未備份）' : ''}</div>
  <div class="status-note">離線快取：${swReady ? '已啟用（可「加入主畫面」離線使用）' : '需透過 HTTPS 網址開啟以啟用離線快取'}</div>
  <div id="quota-info" class="status-note">正在查詢裝置可用空間…</div>
</div>
<button type="button" class="primary" id="share-cloud">${icon('share-2')}分享備份到雲端（Google 雲端／iCloud）</button>
<button type="button" class=secondary id=export>${icon('download')}下載備份檔（.vault）</button>
<label class=file>還原備份（.vault）<input hidden type=file id=restore accept=".vault"></label>
${rows.some(x => x.demo) ? '<button type="button" class=danger id=clear>' + icon('trash-2') + '移除所有範例</button>' : ''}`
  )

  if (navigator.storage?.estimate) {
    navigator.storage
      .estimate()
      .then(({ usage = 0, quota = 0 }) => {
        const el = $('#quota-info')
        if (!el) return
        if (quota > 0) {
          const pct = Math.min(100, Math.round((usage / quota) * 100))
          el.innerHTML =
            '<div class="storage-bar"><i style="width:' +
            pct +
            '%"></i></div>瀏覽器已使用 ' +
            formatBytes(usage) +
            ' / ' +
            formatBytes(quota) +
            '（' +
            pct +
            '%）'
        } else {
          el.textContent = '瀏覽器未提供空間配額資訊'
        }
      })
      .catch(() => {
        const el = $('#quota-info')
        if (el) el.textContent = ''
      })
  } else {
    const el = $('#quota-info')
    if (el) el.textContent = ''
  }

  if ($('#clear')) {
    $('#clear').onclick = async () => {
      if (confirm('移除未編輯的範例及其關聯？')) {
        await save(
          rows
            .filter(x => !x.demo)
            .map(y => ({ ...y, refs: y.refs?.filter(id => !get(id)?.demo) }))
        )
        D.close()
        toast('已移除所有範例')
      }
    }
  }

  $('#share-cloud').onclick = () => shareOrDownloadVault(true)
  $('#export').onclick = () => shareOrDownloadVault(false)

  $('#restore').onchange = async e => {
    const f = e.target.files[0]
    e.target.value = ''
    if (!f) return
    try {
      const items = await parseVaultBlob(f)
      const msg = items.length
        ? '以備份的 ' + items.length + ' 筆紀錄取代本機所有資料？'
        : '此備份檔沒有任何紀錄（0 筆），確定清空本機所有資料？'
      if (confirm(msg)) {
        await save(items, { fromRestore: true })
        D.close()
        nav(0)
        toast('已還原 ' + items.length + ' 筆紀錄（含所有照片）')
      }
    } catch (err) {
      alert('無法還原：' + (err?.message || '請確認備份檔及儲存空間。'))
    }
  }
}
