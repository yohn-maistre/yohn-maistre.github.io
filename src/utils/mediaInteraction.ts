interface MediaModalPayload {
  type: string
  title: string
  creator: string
  shelf: string
  year: number | null
  date: string
  score: number | null
  comment: string
  quote: string
  cover: string
  link: string
}

function populateAndOpenModal(payload: MediaModalPayload) {
  const dialog = document.getElementById('media-detail-dialog') as HTMLDialogElement | null
  if (!dialog) return

  const coverImg = dialog.querySelector<HTMLImageElement>('[data-modal-cover]')
  const fallbackEl = dialog.querySelector<HTMLElement>('[data-modal-fallback]')
  const fallbackYear = dialog.querySelector<HTMLElement>('[data-modal-fallback-year]')
  const fallbackTitle = dialog.querySelector<HTMLElement>('[data-modal-fallback-title]')
  const typeEl = dialog.querySelector<HTMLElement>('[data-modal-type]')
  const yearEl = dialog.querySelector<HTMLElement>('[data-modal-year]')
  const scoreEl = dialog.querySelector<HTMLElement>('[data-modal-score]')
  const titleEl = dialog.querySelector<HTMLElement>('[data-modal-title]')
  const creatorEl = dialog.querySelector<HTMLElement>('[data-modal-creator]')
  const shelfEl = dialog.querySelector<HTMLElement>('[data-modal-shelf]')
  const commentEl = dialog.querySelector<HTMLElement>('[data-modal-comment]')
  const quoteEl = dialog.querySelector<HTMLElement>('[data-modal-quote]')
  const linkEl = dialog.querySelector<HTMLAnchorElement>('[data-modal-link]')

  const labelMap: Record<string, string> = {
    movie: dialog.dataset.labelMovie || 'Movie',
    series: dialog.dataset.labelSeries || 'Series & Anime',
    book: dialog.dataset.labelBook || 'Book'
  }

  if (fallbackYear) fallbackYear.textContent = payload.year ? String(payload.year) : payload.type
  if (fallbackTitle) fallbackTitle.textContent = payload.title

  if (coverImg && fallbackEl) {
    if (payload.cover) {
      coverImg.onload = () => {
        coverImg.classList.remove('hidden')
        fallbackEl.classList.add('hidden')
      }
      coverImg.onerror = () => {
        coverImg.classList.add('hidden')
        fallbackEl.classList.remove('hidden')
      }
      coverImg.src = payload.cover
      coverImg.alt = payload.title
      coverImg.classList.remove('hidden')
      fallbackEl.classList.add('hidden')
    } else {
      coverImg.removeAttribute('src')
      coverImg.classList.add('hidden')
      fallbackEl.classList.remove('hidden')
    }
  }

  if (typeEl) typeEl.textContent = labelMap[payload.type] || payload.type
  if (yearEl) {
    if (payload.year) {
      yearEl.textContent = String(payload.year)
      yearEl.classList.remove('hidden')
    } else {
      yearEl.classList.add('hidden')
    }
  }
  if (scoreEl) {
    if (payload.score !== null && payload.score !== undefined) {
      scoreEl.textContent = `${payload.score}/10`
      scoreEl.classList.remove('hidden')
    } else {
      scoreEl.classList.add('hidden')
    }
  }

  if (titleEl) titleEl.textContent = payload.title

  if (creatorEl) {
    if (payload.creator) {
      const prefix =
        payload.type === 'movie'
          ? dialog.dataset.labelDirected || 'Directed by'
          : dialog.dataset.labelBy || 'By'
      creatorEl.textContent = `${prefix} ${payload.creator}`
      creatorEl.classList.remove('hidden')
    } else {
      creatorEl.classList.add('hidden')
    }
  }

  if (shelfEl) {
    const sameAsCreator =
      payload.shelf &&
      payload.creator &&
      payload.shelf.trim().toLowerCase() === payload.creator.trim().toLowerCase()
    if (payload.shelf && !sameAsCreator) {
      shelfEl.textContent = payload.shelf
      shelfEl.classList.remove('hidden')
    } else {
      shelfEl.classList.add('hidden')
    }
  }

  if (commentEl) {
    commentEl.textContent = payload.comment || dialog.dataset.labelNoNotes || ''
  }

  if (quoteEl) {
    if (payload.quote) {
      quoteEl.textContent = `“${payload.quote}”`
      quoteEl.classList.remove('hidden')
    } else {
      quoteEl.classList.add('hidden')
    }
  }

  if (linkEl) {
    if (payload.link) {
      linkEl.href = payload.link
      linkEl.classList.remove('hidden')
      linkEl.classList.add('inline-flex')
    } else {
      linkEl.classList.add('hidden')
      linkEl.classList.remove('inline-flex')
    }
  }

  if (!dialog.open) {
    dialog.showModal()
  }
}

function bindGlobalDelegation() {
  if (document.documentElement.dataset.mediaDelegated === '1') return
  document.documentElement.dataset.mediaDelegated = '1'

  document.addEventListener('click', (e) => {
    const target = e.target as HTMLElement | null
    if (!target) return

    // Open detail modal from any poster button
    const itemBtn = target.closest<HTMLButtonElement>('.media-item-btn')
    if (itemBtn) {
      e.preventDefault()
      const raw = itemBtn.getAttribute('data-media-json')
      if (raw) {
        try {
          populateAndOpenModal(JSON.parse(raw) as MediaModalPayload)
          return
        } catch {
          // ignore malformed payload
        }
      }
      const legacyId = itemBtn.getAttribute('data-dialog-id')
      if (legacyId) {
        const legacyDialog = document.getElementById(legacyId) as HTMLDialogElement | null
        legacyDialog?.showModal()
      }
      return
    }

    // Close button inside modal
    const closeBtn = target.closest('.close-dialog')
    if (closeBtn) {
      e.stopPropagation()
      const dlg = closeBtn.closest('dialog') as HTMLDialogElement | null
      dlg?.close()
      return
    }

    // Backdrop click on <dialog>
    if (target.tagName === 'DIALOG' && target.classList.contains('media-dialog')) {
      ;(target as HTMLDialogElement).close()
    }
  })
}

export function initMediaInteractions() {
  bindGlobalDelegation()

  const controls = document.getElementById('media-filter-controls')
  if (!controls || controls.dataset.bound === '1') return
  controls.dataset.bound = '1'

  const pills = Array.from(controls.querySelectorAll<HTMLButtonElement>('[data-filter-type]'))
  const searchInput = controls.querySelector<HTMLInputElement>('[data-media-search]')
  const clearBtn = controls.querySelector<HTMLButtonElement>('[data-media-clear]')
  const statusEl = document.getElementById('media-filter-status')
  const emptyEl = document.getElementById('media-empty-state')
  const resetBtn = document.getElementById('media-reset-filter')

  const cards = Array.from(document.querySelectorAll<HTMLElement>('[data-media-item]'))
  const shelves = Array.from(document.querySelectorAll<HTMLElement>('[data-media-shelf]'))
  const sections = Array.from(document.querySelectorAll<HTMLElement>('[data-media-section]'))
  const totalCount = cards.length

  let activeType = 'all'
  let query = ''

  const applyFilter = () => {
    const q = query.trim().toLowerCase()
    let visibleTotal = 0

    for (const card of cards) {
      const matchesType = activeType === 'all' || card.dataset.type === activeType
      const matchesQuery = !q || (card.dataset.search || '').includes(q)
      const show = matchesType && matchesQuery
      card.classList.toggle('hidden', !show)
      if (show) {
        visibleTotal++
        if ((q || activeType !== 'all') && visibleTotal <= 24) {
          const img = card.querySelector<HTMLImageElement>('img')
          if (img && img.loading === 'lazy') img.loading = 'eager'
        }
      }
    }

    for (const shelf of shelves) {
      const shelfCards = shelf.querySelectorAll('[data-media-item]:not(.hidden)')
      const count = shelfCards.length
      shelf.classList.toggle('hidden', count === 0)
      const countEl = shelf.querySelector<HTMLElement>('[data-shelf-count]')
      if (countEl) {
        const orig = countEl.dataset.total || String(count)
        countEl.textContent = q || activeType !== 'all' ? `(${count}/${orig})` : `(${orig})`
      }
    }

    for (const sec of sections) {
      const secCards = sec.querySelectorAll('[data-media-item]:not(.hidden)')
      sec.classList.toggle('hidden', secCards.length === 0)
    }

    if (clearBtn) {
      clearBtn.classList.toggle('hidden', q.length === 0)
    }

    if (statusEl) {
      const tplAll = statusEl.dataset.tplAll || '{total} titles'
      const tplFiltered = statusEl.dataset.tplFiltered || 'Showing {visible} of {total}'
      statusEl.textContent =
        q || activeType !== 'all'
          ? tplFiltered.replace('{visible}', String(visibleTotal)).replace('{total}', String(totalCount))
          : tplAll.replace('{total}', String(totalCount))
    }

    if (emptyEl) {
      emptyEl.classList.toggle('hidden', visibleTotal > 0)
    }
  }

  for (const pill of pills) {
    pill.addEventListener('click', () => {
      activeType = pill.dataset.filterType || 'all'
      for (const p of pills) {
        const selected = p === pill
        p.setAttribute('aria-pressed', String(selected))
        p.dataset.active = selected ? 'true' : 'false'
      }
      applyFilter()
    })
  }

  searchInput?.addEventListener('input', () => {
    query = searchInput.value
    applyFilter()
  })

  clearBtn?.addEventListener('click', () => {
    if (searchInput) {
      searchInput.value = ''
      searchInput.focus()
    }
    query = ''
    applyFilter()
  })

  resetBtn?.addEventListener('click', () => {
    activeType = 'all'
    query = ''
    if (searchInput) searchInput.value = ''
    for (const p of pills) {
      const selected = p.dataset.filterType === 'all'
      p.setAttribute('aria-pressed', String(selected))
      p.dataset.active = selected ? 'true' : 'false'
    }
    applyFilter()
  })
}