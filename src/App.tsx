import { useEffect, useRef, useState } from 'react'
import {
  ArrowRight, BoxSelect, Circle, FilePlus2, FolderOpen, MousePointer2,
  LoaderCircle, LogOut, Plus, RectangleHorizontal, Slash, Trash2, Undo2, Upload, ZoomIn, ZoomOut,
} from 'lucide-react'
import * as pdfjsLib from 'pdfjs-dist'
import type { PDFDocumentProxy } from 'pdfjs-dist'
import type { Session } from '@supabase/supabase-js'
import { supabase } from './supabase'

pdfjsLib.GlobalWorkerOptions.workerSrc = new URL(
  'pdfjs-dist/build/pdf.worker.min.mjs',
  import.meta.url,
).toString()

type Tool = 'select' | 'area' | 'line' | 'arrow' | 'rect' | 'ellipse'
type Point = { x: number; y: number }
type Region = { x: number; y: number; width: number; height: number }
type Shape = {
  id: string
  tool: Exclude<Tool, 'select' | 'area'>
  color: string
  width: number
  start: Point
  end: Point
}
type Revision = { id: string; number: number; title: string }
type CloudProject = { id: string; name: string }
type DrawingDoc = { id: string; name: string; pdf: PDFDocumentProxy; pageCount: number; storagePath: string }
type Annotation = {
  id: string
  revisionId: string
  documentId: string
  page: number
  code: string
  region: Region
  image: string
  imageWidth: number
  imageHeight: number
  shapes: Shape[]
  comment: string
  confirmed: boolean
  regionReady: boolean
}

const COLORS = ['#e23d2f', '#f59e0b', '#1f7a5b', '#1677c8', '#6d4bd1', '#171b1a']
const uid = () => crypto.randomUUID()
const errorText = (reason: unknown, fallback: string) => {
  if (reason instanceof Error) return reason.message
  if (reason && typeof reason === 'object' && 'message' in reason && typeof reason.message === 'string') return reason.message
  return fallback
}

function App() {
  const [session, setSession] = useState<Session | null | undefined>(undefined)
  const [projects, setProjects] = useState<CloudProject[]>([])
  const [projectId, setProjectId] = useState('')
  const [showProjectDialog, setShowProjectDialog] = useState(false)
  const [newProjectName, setNewProjectName] = useState('')
  const [cloudLoading, setCloudLoading] = useState(false)
  const [documents, setDocuments] = useState<DrawingDoc[]>([])
  const [activeDocumentId, setActiveDocumentId] = useState('')
  const [activePage, setActivePage] = useState(1)
  const [revisions, setRevisions] = useState<Revision[]>([])
  const [activeRevisionId, setActiveRevisionId] = useState('')
  const [annotations, setAnnotations] = useState<Annotation[]>([])
  const [selectedAnnotationId, setSelectedAnnotationId] = useState<string | null>(null)
  const [tool, setTool] = useState<Tool>('select')
  const [color, setColor] = useState(COLORS[0])
  const [lineWidth, setLineWidth] = useState(4)
  const [zoom, setZoom] = useState(1)
  const [isPanning, setIsPanning] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const fileInput = useRef<HTMLInputElement>(null)
  const drawingScrollRef = useRef<HTMLDivElement>(null)
  const panStart = useRef({ x: 0, y: 0, left: 0, top: 0 })
  const panningRef = useRef(false)
  const saveTimers = useRef(new Map<string, number>())

  useEffect(() => {
    supabase.auth.getSession().then(({ data }) => setSession(data.session))
    const { data } = supabase.auth.onAuthStateChange((_event, nextSession) => setSession(nextSession))
    return () => data.subscription.unsubscribe()
  }, [])

  useEffect(() => {
    if (session?.user.id) void loadWorkspace(session.user.id)
    if (!session) {
      setProjects([])
      setProjectId('')
      setDocuments([])
      setRevisions([])
      setAnnotations([])
    }
  }, [session?.user.id])

  useEffect(() => {
    if (!activeRevisionId && revisions[0]) setActiveRevisionId(revisions[0].id)
  }, [activeRevisionId, revisions])

  useEffect(() => {
    const scroller = drawingScrollRef.current
    if (!scroller) return
    const handleWheel = (event: WheelEvent) => {
      event.preventDefault()
      const bounds = scroller.getBoundingClientRect()
      const pointerX = event.clientX - bounds.left
      const pointerY = event.clientY - bounds.top
      const contentX = scroller.scrollLeft + pointerX
      const contentY = scroller.scrollTop + pointerY
      const factor = event.deltaY < 0 ? 1.1 : .9
      setZoom((current) => {
        const next = Math.min(2.5, Math.max(.5, current * factor))
        const ratio = next / current
        requestAnimationFrame(() => {
          scroller.scrollLeft = contentX * ratio - pointerX
          scroller.scrollTop = contentY * ratio - pointerY
        })
        return next
      })
    }
    scroller.addEventListener('wheel', handleWheel, { passive: false })
    return () => scroller.removeEventListener('wheel', handleWheel)
  }, [activeDocumentId])

  const activeDocument = documents.find((doc) => doc.id === activeDocumentId)
  const activeRevision = revisions.find((revision) => revision.id === activeRevisionId)!
  const visibleAnnotations = annotations.filter(
    (item) => item.revisionId === activeRevisionId &&
      item.documentId === activeDocumentId && item.page === activePage,
  )
  const displayedAnnotations = selectedAnnotationId
    ? visibleAnnotations.filter((item) => item.id === selectedAnnotationId)
    : visibleAnnotations
  const activeDraft = selectedAnnotationId
    ? visibleAnnotations.find((item) => item.id === selectedAnnotationId && !item.confirmed)
    : [...visibleAnnotations].reverse().find((item) => !item.confirmed)
  const revisionHasArea = visibleAnnotations.some((item) => item.regionReady !== false)

  async function loadWorkspace(userId: string) {
    setCloudLoading(true)
    setError('')
    try {
      const { data, error: projectError } = await supabase
        .from('projects').select('id,name').order('created_at')
      if (projectError) throw projectError
      let projectList = (data ?? []) as CloudProject[]
      if (!projectList.length) {
        const newProject = { id: uid(), name: 'Teostusjoonis' }
        const created = await supabase.from('projects')
          .insert({ id: newProject.id, name: newProject.name, created_by: userId })
        if (created.error) throw created.error
        projectList = [newProject]
      }
      setProjects(projectList)
      await loadProject(projectList[0].id, userId)
    } catch (reason) {
      setError(`Projektide lugemine: ${errorText(reason, 'pilveandmete laadimine ebaõnnestus')}`)
    } finally {
      setCloudLoading(false)
    }
  }

  async function loadProject(targetProjectId: string, userId = session?.user.id) {
    if (!userId) return
    setCloudLoading(true)
    setError('')
    setProjectId(targetProjectId)
    setDocuments([])
    setRevisions([])
    setAnnotations([])
    setActiveDocumentId('')
    setActiveRevisionId('')
    setSelectedAnnotationId(null)
    let step = 'Muudatuste laadimine'
    try {
      const revisionResult = await supabase.from('revisions')
        .select('id,number,title').eq('project_id', targetProjectId).order('number')
      if (revisionResult.error) throw revisionResult.error
      let loadedRevisions = (revisionResult.data ?? []) as Revision[]
      if (!loadedRevisions.length) {
        step = 'Esimese muudatuse loomine'
        const revision: Revision = { id: uid(), number: 1, title: 'Muudatus 1' }
        const inserted = await supabase.from('revisions').insert({
          ...revision, project_id: targetProjectId, created_by: userId,
        })
        if (inserted.error) throw inserted.error
        loadedRevisions = [revision]
      }
      setRevisions(loadedRevisions)
      setActiveRevisionId(loadedRevisions[0].id)

      step = 'PDF-jooniste laadimine'
      const documentResult = await supabase.from('documents')
        .select('id,name,storage_path,page_count').eq('project_id', targetProjectId).order('sort_order')
      if (documentResult.error) throw documentResult.error
      const loadedDocuments: DrawingDoc[] = []
      for (const row of documentResult.data ?? []) {
        const download = await supabase.storage.from('drawings').download(row.storage_path)
        if (download.error) throw download.error
        const pdf = await pdfjsLib.getDocument({ data: await download.data.arrayBuffer() }).promise
        loadedDocuments.push({
          id: row.id, name: row.name, pdf, pageCount: row.page_count, storagePath: row.storage_path,
        })
      }
      setDocuments(loadedDocuments)
      setActiveDocumentId(loadedDocuments[0]?.id ?? '')
      setActivePage(1)

      step = 'Muudatuste kirjete laadimine'
      const entryResult = await supabase.from('entries').select('*')
        .eq('project_id', targetProjectId).order('created_at')
      if (entryResult.error) throw entryResult.error
      setAnnotations((entryResult.data ?? []).map((row) => ({
        id: row.id,
        revisionId: row.revision_id,
        documentId: row.document_id,
        page: row.page,
        code: row.code,
        region: row.region as Region,
        image: '',
        imageWidth: 0,
        imageHeight: 0,
        shapes: row.shapes as Shape[],
        comment: row.comment,
        confirmed: row.confirmed,
        regionReady: row.region_ready,
      })))
      setSelectedAnnotationId(null)
    } catch (reason) {
      setError(`${step}: ${errorText(reason, 'pilveandmete laadimine ebaõnnestus')}`)
    } finally {
      setCloudLoading(false)
    }
  }

  async function createProject() {
    const name = newProjectName.trim()
    if (!name || !session) return
    setBusy(true)
    setError('')
    const project: CloudProject = { id: uid(), name }
    const inserted = await supabase.from('projects').insert({
      id: project.id, name: project.name, created_by: session.user.id,
    })
    setBusy(false)
    if (inserted.error) {
      setError(inserted.error.message)
      return
    }
    setProjects((current) => [...current, project])
    setNewProjectName('')
    setShowProjectDialog(false)
    await loadProject(project.id, session.user.id)
  }

  function entryRow(annotation: Annotation) {
    return {
      id: annotation.id,
      project_id: projectId,
      revision_id: annotation.revisionId,
      document_id: annotation.documentId,
      page: annotation.page,
      code: annotation.code,
      region: annotation.region,
      shapes: annotation.shapes,
      comment: annotation.comment,
      confirmed: annotation.confirmed,
      region_ready: annotation.regionReady,
      created_by: session!.user.id,
      updated_at: new Date().toISOString(),
    }
  }

  function insertEntry(annotation: Annotation) {
    if (!projectId || !session) return
    void supabase.from('entries').insert(entryRow(annotation)).then(({ error: saveError }) => {
      if (saveError) setError(saveError.message)
    })
  }

  async function uploadPdfs(files: FileList | null) {
    if (!files?.length) return
    if (!projectId || !session) {
      setError('Projekt pole veel pilvega ühendatud.')
      return
    }
    setBusy(true)
    setError('')
    try {
      const loaded: DrawingDoc[] = []
      for (const file of Array.from(files)) {
        if (file.type !== 'application/pdf' && !file.name.toLowerCase().endsWith('.pdf')) continue
        const data = await file.arrayBuffer()
        const pdf = await pdfjsLib.getDocument({ data }).promise
        const id = uid()
        const safeName = file.name.replace(/[^a-zA-Z0-9._-]+/g, '_')
        const storagePath = `${projectId}/${id}/${safeName}`
        const upload = await supabase.storage.from('drawings').upload(storagePath, file, {
          contentType: 'application/pdf', upsert: false,
        })
        if (upload.error) throw upload.error
        const inserted = await supabase.from('documents').insert({
          id,
          project_id: projectId,
          name: file.name.replace(/\.pdf$/i, ''),
          storage_path: storagePath,
          page_count: pdf.numPages,
          sort_order: documents.length + loaded.length,
          created_by: session.user.id,
        })
        if (inserted.error) {
          await supabase.storage.from('drawings').remove([storagePath])
          throw inserted.error
        }
        loaded.push({ id, name: file.name.replace(/\.pdf$/i, ''), pdf, pageCount: pdf.numPages, storagePath })
      }
      if (!loaded.length) throw new Error('Vali vähemalt üks PDF-fail.')
      setDocuments((current) => [...current, ...loaded])
      if (!activeDocumentId) {
        setActiveDocumentId(loaded[0].id)
        setActivePage(1)
      }
    } catch (reason) {
      setError(errorText(reason, 'PDF-i avamine ebaõnnestus.'))
    } finally {
      setBusy(false)
      if (fileInput.current) fileInput.current.value = ''
    }
  }

  async function addRevision() {
    if (!projectId || !session) return
    const number = Math.max(...revisions.map((item) => item.number), 0) + 1
    const revision = { id: uid(), number, title: `Muudatus ${number}` }
    const inserted = await supabase.from('revisions').insert({
      ...revision, project_id: projectId, created_by: session.user.id,
    })
    if (inserted.error) {
      setError(inserted.error.message)
      return
    }
    setRevisions((current) => [...current, revision])
    setActiveRevisionId(revision.id)
    setSelectedAnnotationId(null)
    setTool('area')
  }

  function createAnnotation(region: Region, image: string, imageWidth: number, imageHeight: number) {
    if (!activeDocument || !activeRevision) return
    const waitingDraft = visibleAnnotations.find((item) => item.id === selectedAnnotationId && !item.confirmed && !item.regionReady)
      ?? visibleAnnotations.find((item) => !item.confirmed && !item.regionReady)
    if (waitingDraft) {
      updateAnnotation(waitingDraft.id, { region, image, imageWidth, imageHeight, regionReady: true })
      setSelectedAnnotationId(waitingDraft.id)
      setTool('arrow')
      return
    }
    const revisionItems = annotations.filter((item) => item.revisionId === activeRevisionId)
    const next = revisionItems.length + 1
    const id = uid()
    const annotation: Annotation = {
      id, revisionId: activeRevisionId, documentId: activeDocument.id,
      page: activePage, code: `M${activeRevision.number}-${String(next).padStart(2, '0')}`,
      region, image, imageWidth, imageHeight, shapes: [], comment: '', confirmed: false, regionReady: true,
    }
    setAnnotations((current) => [...current, annotation])
    insertEntry(annotation)
    setSelectedAnnotationId(id)
    setTool('arrow')
  }

  function updateAnnotation(id: string, patch: Partial<Annotation>) {
    const currentItem = annotations.find((item) => item.id === id)
    if (!currentItem) return
    const nextItem = { ...currentItem, ...patch }
    setAnnotations((current) => current.map((item) => item.id === id ? nextItem : item))
    const previousTimer = saveTimers.current.get(id)
    if (previousTimer) window.clearTimeout(previousTimer)
    saveTimers.current.set(id, window.setTimeout(() => {
      if (!projectId || !session) return
      const { id: _id, created_by: _createdBy, ...values } = entryRow(nextItem)
      void supabase.from('entries').update(values).eq('id', id).then(({ error: saveError }) => {
        if (saveError) setError(saveError.message)
      })
      saveTimers.current.delete(id)
    }, 350))
  }

  function removeAnnotation(id: string) {
    setAnnotations((current) => current.filter((item) => item.id !== id))
    if (selectedAnnotationId === id) setSelectedAnnotationId(null)
    const timer = saveTimers.current.get(id)
    if (timer) window.clearTimeout(timer)
    saveTimers.current.delete(id)
    void supabase.from('entries').delete().eq('id', id).then(({ error: deleteError }) => {
      if (deleteError) setError(deleteError.message)
    })
  }

  function confirmAnnotation(id: string) {
    const source = visibleAnnotations.find((item) => item.id === id)
    if (!source) return
    updateAnnotation(id, { confirmed: true })
    const waitingNext = visibleAnnotations.find((item) => item.id !== id && !item.confirmed && item.regionReady === false)
    if (waitingNext) {
      updateAnnotation(waitingNext.id, {
        documentId: source.documentId,
        page: source.page,
        region: source.region,
        image: source.image,
        imageWidth: source.imageWidth,
        imageHeight: source.imageHeight,
        regionReady: true,
      })
      setSelectedAnnotationId(waitingNext.id)
      setTool('select')
      return
    }
    if (!activeDocument || !activeRevision) return
    const revisionItems = annotations.filter((item) => item.revisionId === activeRevisionId)
    const next = revisionItems.length + 1
    const nextId = uid()
    const nextAnnotation: Annotation = {
      id: nextId,
      revisionId: activeRevisionId,
      documentId: source.documentId,
      page: source.page,
      code: `M${activeRevision.number}-${String(next).padStart(2, '0')}`,
      region: source.region,
      image: source.image,
      imageWidth: source.imageWidth,
      imageHeight: source.imageHeight,
      shapes: [],
      comment: '',
      confirmed: false,
      regionReady: true,
    }
    setAnnotations((current) => [...current, nextAnnotation])
    insertEntry(nextAnnotation)
    setSelectedAnnotationId(nextId)
    setTool('select')
  }

  function undoActiveShape() {
    if (!activeDraft?.shapes.length) return
    updateAnnotation(activeDraft.id, { shapes: activeDraft.shapes.slice(0, -1) })
  }

  function focusAnnotation(annotation: Annotation) {
    setSelectedAnnotationId(annotation.id)
    requestAnimationFrame(() => requestAnimationFrame(() => {
      const scroller = drawingScrollRef.current
      const stage = scroller?.querySelector<HTMLElement>('.pdf-stage')
      if (!scroller || !stage || annotation.regionReady === false) return
      const targetX = stage.offsetLeft + (annotation.region.x + annotation.region.width / 2) * stage.offsetWidth
      const targetY = stage.offsetTop + (annotation.region.y + annotation.region.height / 2) * stage.offsetHeight
      scroller.scrollTo({
        left: Math.max(0, targetX - scroller.clientWidth / 2),
        top: Math.max(0, targetY - scroller.clientHeight / 2),
        behavior: 'smooth',
      })
    }))
  }

  function startPan(event: React.PointerEvent<HTMLDivElement>) {
    if (event.button !== 2) return
    event.preventDefault()
    event.currentTarget.setPointerCapture(event.pointerId)
    panStart.current = {
      x: event.clientX,
      y: event.clientY,
      left: event.currentTarget.scrollLeft,
      top: event.currentTarget.scrollTop,
    }
    panningRef.current = true
    setIsPanning(true)
  }

  function movePan(event: React.PointerEvent<HTMLDivElement>) {
    if (!panningRef.current) return
    event.currentTarget.scrollLeft = panStart.current.left - (event.clientX - panStart.current.x)
    event.currentTarget.scrollTop = panStart.current.top - (event.clientY - panStart.current.y)
  }

  function endPan() {
    panningRef.current = false
    setIsPanning(false)
  }

  if (session === undefined) {
    return <div className="auth-loading"><LoaderCircle className="spin" size={34} /><span>Kontrollin kasutajat…</span></div>
  }

  if (!session) return <LoginPage />

  if (cloudLoading && !projectId) {
    return <div className="auth-loading"><LoaderCircle className="spin" size={34} /><span>Laen projekti…</span></div>
  }

  if (!projectId) {
    return <main className="cloud-error-page">
      <section>
        <div className="login-brand">TJ</div>
        <h1>Pilveprojekt ei avanenud</h1>
        <p>{error || 'Supabase’i projektiga ühendamine ebaõnnestus.'}</p>
        <button className="primary-button" onClick={() => void loadWorkspace(session.user.id)}>Proovi uuesti</button>
        <button className="cloud-logout" onClick={() => supabase.auth.signOut()}>Logi välja</button>
      </section>
    </main>
  }

  return (
    <div className="app-shell">
      <header className="topbar">
        <div className="brand">
          <div className="brand-mark">TJ</div>
          <div><strong>Teostusjoonis</strong><span>Muudatuste märkimine</span></div>
        </div>
        <div className="project-switcher">
          <FolderOpen size={17} />
          <select value={projectId} disabled={cloudLoading}
            onChange={(event) => void loadProject(event.target.value)} aria-label="Aktiivne projekt">
            {projects.map((project) => <option key={project.id} value={project.id}>{project.name}</option>)}
          </select>
          <button title="Loo uus projekt" onClick={() => setShowProjectDialog(true)}><Plus size={17} /></button>
        </div>
        <div className="header-actions">
          <span>{session.user.email}</span>
          <button className="primary-button" onClick={() => fileInput.current?.click()} disabled={busy || !projectId}>
            <Upload size={17} /> {busy ? 'Laen PDF-i…' : 'Lisa PDF'}
          </button>
          <button className="logout-button" title="Logi välja" onClick={() => supabase.auth.signOut()}><LogOut size={18} /></button>
        </div>
        <input ref={fileInput} hidden type="file" accept="application/pdf,.pdf" multiple
          onChange={(event) => uploadPdfs(event.target.files)} />
      </header>

      {showProjectDialog && <div className="modal-backdrop" onMouseDown={() => setShowProjectDialog(false)}>
        <form className="project-dialog" onMouseDown={(event) => event.stopPropagation()}
          onSubmit={(event) => { event.preventDefault(); void createProject() }}>
          <div className="dialog-icon"><FolderOpen size={22} /></div>
          <h2>Uus projekt</h2>
          <p>PDF-id, muudatused ja kirjed hoitakse teistest projektidest eraldi.</p>
          <label>Projekti nimi
            <input autoFocus value={newProjectName} placeholder="Näiteks Tallinna büroo"
              onChange={(event) => setNewProjectName(event.target.value)} />
          </label>
          <div className="dialog-actions">
            <button type="button" onClick={() => setShowProjectDialog(false)}>Tühista</button>
            <button className="primary-button" disabled={!newProjectName.trim() || busy}>Loo projekt</button>
          </div>
        </form>
      </div>}
      {cloudLoading && <div className="cloud-overlay"><LoaderCircle className="spin" size={27} /><span>Laen projekti…</span></div>}

      <nav className="revision-tabs" aria-label="Muudatused">
        <span className="tabs-label">Muudatus</span>
        {revisions.map((revision) => (
          <button key={revision.id}
            className={revision.id === activeRevisionId ? 'revision-tab active' : 'revision-tab'}
            onClick={() => { setActiveRevisionId(revision.id); setSelectedAnnotationId(null); setTool('select') }}>
            {revision.number}
            <span>{annotations.filter((item) => item.revisionId === revision.id).length}</span>
          </button>
        ))}
        <button className="add-tab" onClick={addRevision} title="Lisa muudatus"><Plus size={17} /></button>
      </nav>

      <section className="tool-strip">
        <ToolButton active={tool === 'select'} onClick={() => setTool('select')} icon={<MousePointer2 />} label="Vali" />
        <ToolButton active={tool === 'area'} onClick={() => setTool('area')} icon={<BoxSelect />}
          label="Märgi ala" featured disabled={revisionHasArea} />
        <div className="tool-separator" />
        <button className="tool-button" disabled={!activeDraft?.shapes.length}
          onClick={undoActiveShape} title="Võta viimane kujund tagasi">
          <Undo2 /><span>Undo</span>
        </button>
        <ToolButton active={tool === 'line'} onClick={() => setTool('line')} icon={<Slash />} label="Joon" />
        <ToolButton active={tool === 'arrow'} onClick={() => setTool('arrow')} icon={<ArrowRight />} label="Nool" />
        <ToolButton active={tool === 'rect'} onClick={() => setTool('rect')} icon={<RectangleHorizontal />} label="Ruut" />
        <ToolButton active={tool === 'ellipse'} onClick={() => setTool('ellipse')} icon={<Circle />} label="Ring" />
        <div className="tool-separator" />
        <div className="colors" aria-label="Värv">
          {COLORS.map((item) => <button key={item} aria-label={item}
            className={color === item ? 'color active' : 'color'} style={{ background: item }}
            onClick={() => setColor(item)} />)}
        </div>
        <div className="line-widths" aria-label="Joone paksus">
          {[2, 4, 7].map((width) => <button key={width}
            className={lineWidth === width ? 'active' : ''}
            aria-label={`Joone paksus ${width}`}
            onClick={() => setLineWidth(width)}>
            <i style={{ height: width }} />
          </button>)}
        </div>
        <div className="zoom-controls">
          <button onClick={() => setZoom((value) => Math.max(.6, value - .1))}><ZoomOut size={18} /></button>
          <span>{Math.round(zoom * 100)}%</span>
          <button onClick={() => setZoom((value) => Math.min(2, value + .1))}><ZoomIn size={18} /></button>
        </div>
      </section>

      {error && <div className="error-banner">{error}</div>}

      <main className="workspace">
        <section className="drawing-pane">
          {!activeDocument ? (
            <EmptyState onUpload={() => fileInput.current?.click()} />
          ) : (
            <div ref={drawingScrollRef} className={isPanning ? 'drawing-scroll panning' : 'drawing-scroll'}
              onPointerDown={startPan} onPointerMove={movePan}
              onPointerUp={endPan} onPointerCancel={endPan} onContextMenu={(event) => event.preventDefault()}>
              <PdfPage document={activeDocument} pageNumber={activePage} zoom={zoom}
                tool={tool} color={color} lineWidth={lineWidth} annotations={displayedAnnotations}
                selectedAnnotationId={selectedAnnotationId}
                onSelectAnnotation={setSelectedAnnotationId}
                onUpdateAnnotation={updateAnnotation}
                onCreateAnnotation={createAnnotation} />
            </div>
          )}
        </section>
        <aside className="comments-pane">
          <div className="panel-heading">
            <div><span>{activeRevision?.title}</span><strong>Muudatuste kirjed</strong></div>
            <b>{visibleAnnotations.length}</b>
          </div>
          {!visibleAnnotations.length ? <div className="panel-empty compact">
            <BoxSelect size={28} />
            <b>Märgi joonisel esimene ala</b>
            <span>Seejärel lisa kujundid ja kirjeldus.</span>
          </div> : <div className="record-list">
            {visibleAnnotations.map((annotation, index) => <article key={annotation.id}
              className={`change-record ${annotation.id === selectedAnnotationId ? 'selected' : ''} ${annotation.confirmed ? 'confirmed' : 'draft'}`}
              onClick={() => focusAnnotation(annotation)}>
              <div className="record-head">
                <div><strong>Kirje {index + 1}</strong><span>{annotation.code} · leht {annotation.page}</span></div>
                <em>{annotation.confirmed ? 'Kinnitatud' : 'Koostamisel'}</em>
              </div>
              {annotation.confirmed ? <>
                <p>{annotation.comment || 'Kirjeldus puudub'}</p>
                <div className="record-foot">
                  <span>{annotation.shapes.length} märgistust</span>
                  <div>
                    <button onClick={(event) => { event.stopPropagation(); updateAnnotation(annotation.id, { confirmed: false }); focusAnnotation(annotation) }}>Muuda</button>
                    <button className="icon danger" title="Kustuta" onClick={(event) => { event.stopPropagation(); removeAnnotation(annotation.id) }}><Trash2 size={15} /></button>
                  </div>
                </div>
              </> : <>
                {annotation.regionReady === false && <div className="area-needed">
                  <BoxSelect size={16} /><span>Vali joonisel selle kirje ala</span>
                </div>}
                <textarea value={annotation.comment} rows={4} placeholder="Kirjelda muudatust…"
                  onClick={(event) => event.stopPropagation()}
                  onChange={(event) => updateAnnotation(annotation.id, { comment: event.target.value })} />
                <div className="record-actions">
                  <button className="icon" title="Võta viimane kujund tagasi" disabled={!annotation.shapes.length}
                    onClick={(event) => { event.stopPropagation(); updateAnnotation(annotation.id, { shapes: annotation.shapes.slice(0, -1) }) }}>
                    <Undo2 size={16} />
                  </button>
                  <button className="icon danger" title="Kustuta" onClick={(event) => { event.stopPropagation(); removeAnnotation(annotation.id) }}><Trash2 size={16} /></button>
                  <button className="confirm-button" disabled={annotation.regionReady === false || !annotation.comment.trim()}
                    onClick={(event) => { event.stopPropagation(); confirmAnnotation(annotation.id) }}>Kinnita</button>
                </div>
              </>}
            </article>)}
          </div>}
        </aside>
      </main>

      <footer className="document-footer">
        <div className="document-tabs">
          {documents.map((doc) => <button key={doc.id}
            className={doc.id === activeDocumentId ? 'document-tab active' : 'document-tab'}
            onClick={() => { setActiveDocumentId(doc.id); setActivePage(1); setSelectedAnnotationId(null) }}>
            {doc.name}
          </button>)}
          <button className="document-add" onClick={() => fileInput.current?.click()}><FilePlus2 size={17} /></button>
        </div>
        {activeDocument && <div className="page-tabs">
          <span>Leht</span>
          {Array.from({ length: activeDocument.pageCount }, (_, index) => index + 1).map((page) =>
            <button key={page} className={page === activePage ? 'active' : ''}
              onClick={() => { setActivePage(page); setSelectedAnnotationId(null) }}>{page}</button>)}
        </div>}
      </footer>
    </div>
  )
}

function LoginPage() {
  const [identifier, setIdentifier] = useState('')
  const [password, setPassword] = useState('')
  const [loading, setLoading] = useState(false)
  const [loginError, setLoginError] = useState('')

  async function submit(event: React.FormEvent) {
    event.preventDefault()
    setLoading(true)
    setLoginError('')
    const login = identifier.trim().toLowerCase()
    const email = login.includes('@') ? login : `${login}@users.teostusjoonis.local`
    const { error } = await supabase.auth.signInWithPassword({ email, password })
    if (error) setLoginError(error.message)
    setLoading(false)
  }

  return <main className="login-page">
    <section className="login-card">
      <div className="login-brand">TJ</div>
      <span>TEOSTUSJOONIS</span>
      <h1>Logi tööruumi sisse</h1>
      <p>Ligipääs on ainult kutsutud kasutajatele.</p>
      <form onSubmit={submit}>
        <label>Kasutajanimi või e-post<input type="text" value={identifier} autoComplete="username" required
          placeholder="Näiteks adrian"
          onChange={(event) => setIdentifier(event.target.value)} /></label>
        <label>Parool<input type="password" value={password} autoComplete="current-password" required
          onChange={(event) => setPassword(event.target.value)} /></label>
        {loginError && <div className="login-error">{loginError}</div>}
        <button className="primary-button login-submit" disabled={loading}>
          {loading ? <><LoaderCircle className="spin" size={17} /> Sisenen…</> : 'Logi sisse'}
        </button>
      </form>
    </section>
  </main>
}

function ToolButton({ active, onClick, icon, label, featured = false, disabled = false }: {
  active: boolean; onClick: () => void; icon: React.ReactNode; label: string; featured?: boolean; disabled?: boolean
}) {
  return <button className={`tool-button ${active ? 'active' : ''} ${featured ? 'featured' : ''}`}
    onClick={onClick} disabled={disabled}>
    {icon}<span>{label}</span>
  </button>
}

function EmptyState({ onUpload }: { onUpload: () => void }) {
  return <div className="empty-state">
    <div className="empty-icon"><FolderOpen size={36} /></div>
    <p>Uus teostusjoonis</p>
    <h1>Lisa esimene PDF-joonis</h1>
    <span>Võid valida korraga mitu PDF-i. Iga fail ilmub alumisse sakiritta.</span>
    <button className="primary-button large" onClick={onUpload}><Upload size={19} /> Vali PDF-failid</button>
  </div>
}

function PdfPage({ document, pageNumber, zoom, tool, color, lineWidth, annotations,
  selectedAnnotationId, onSelectAnnotation, onUpdateAnnotation, onCreateAnnotation }: {
  document: DrawingDoc
  pageNumber: number
  zoom: number
  tool: Tool
  color: string
  lineWidth: number
  annotations: Annotation[]
  selectedAnnotationId: string | null
  onSelectAnnotation: (id: string | null) => void
  onUpdateAnnotation: (id: string, patch: Partial<Annotation>) => void
  onCreateAnnotation: (region: Region, image: string, width: number, height: number) => void
}) {
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const [size, setSize] = useState({ width: 800, height: 1100 })
  const [areaStart, setAreaStart] = useState<Point | null>(null)
  const [areaDraft, setAreaDraft] = useState<Region | null>(null)
  const [shapeDraft, setShapeDraft] = useState<Shape | null>(null)
  const [shapeTargetId, setShapeTargetId] = useState<string | null>(null)
  const drawable = tool === 'line' || tool === 'arrow' || tool === 'rect' || tool === 'ellipse'

  useEffect(() => {
    let cancelled = false
    async function render() {
      const page = await document.pdf.getPage(pageNumber)
      const base = page.getViewport({ scale: 1.45 })
      const canvas = canvasRef.current
      if (!canvas || cancelled) return
      const context = canvas.getContext('2d')!
      canvas.width = base.width
      canvas.height = base.height
      setSize({ width: base.width, height: base.height })
      await page.render({ canvas, canvasContext: context, viewport: base }).promise
    }
    render()
    return () => { cancelled = true }
  }, [document, pageNumber])

  function pointFromEvent(event: React.PointerEvent<SVGSVGElement>) {
    const rect = event.currentTarget.getBoundingClientRect()
    return { x: (event.clientX - rect.left) / rect.width, y: (event.clientY - rect.top) / rect.height }
  }

  function annotationAt(point: Point) {
    return [...annotations].reverse().find((item) => item.regionReady !== false && point.x >= item.region.x &&
      point.x <= item.region.x + item.region.width && point.y >= item.region.y &&
      point.y <= item.region.y + item.region.height)
  }

  function localPoint(point: Point, annotation: Annotation): Point {
    return {
      x: (point.x - annotation.region.x) / annotation.region.width,
      y: (point.y - annotation.region.y) / annotation.region.height,
    }
  }

  function pointerDown(event: React.PointerEvent<SVGSVGElement>) {
    if (event.button !== 0) return
    const point = pointFromEvent(event)
    if (tool === 'select') {
      onSelectAnnotation(annotationAt(point)?.id ?? null)
      return
    }
    if (tool === 'area') {
      event.currentTarget.setPointerCapture(event.pointerId)
      setAreaStart(point)
      setAreaDraft({ x: point.x, y: point.y, width: 0, height: 0 })
      return
    }
    if (drawable) {
      const isInside = (item: Annotation) => point.x >= item.region.x &&
        point.x <= item.region.x + item.region.width && point.y >= item.region.y &&
        point.y <= item.region.y + item.region.height
      const selected = annotations.find((item) => item.id === selectedAnnotationId && !item.confirmed && item.regionReady !== false && isInside(item))
      const target = selected ?? [...annotations].reverse().find((item) => !item.confirmed && item.regionReady !== false && isInside(item))
      if (!target) return
      event.currentTarget.setPointerCapture(event.pointerId)
      onSelectAnnotation(target.id)
      const local = localPoint(point, target)
      setShapeTargetId(target.id)
      setShapeDraft({ id: uid(), tool, color, width: lineWidth, start: local, end: local } as Shape)
    }
  }

  function pointerMove(event: React.PointerEvent<SVGSVGElement>) {
    const point = pointFromEvent(event)
    if (areaStart && tool === 'area') {
      setAreaDraft({ x: Math.min(areaStart.x, point.x), y: Math.min(areaStart.y, point.y),
        width: Math.abs(point.x - areaStart.x), height: Math.abs(point.y - areaStart.y) })
      return
    }
    if (shapeDraft && shapeTargetId) {
      const target = annotations.find((item) => item.id === shapeTargetId)
      if (target) setShapeDraft({ ...shapeDraft, end: localPoint(point, target) })
    }
  }

  function pointerUp() {
    if (shapeDraft && shapeTargetId) {
      const target = annotations.find((item) => item.id === shapeTargetId)
      if (target) onUpdateAnnotation(target.id, { shapes: [...target.shapes, shapeDraft] })
      setShapeDraft(null)
      setShapeTargetId(null)
      return
    }
    if (!areaDraft || areaDraft.width < .015 || areaDraft.height < .015) {
      setAreaStart(null); setAreaDraft(null); return
    }
    const source = canvasRef.current!
    const crop = window.document.createElement('canvas')
    const sx = Math.round(areaDraft.x * source.width)
    const sy = Math.round(areaDraft.y * source.height)
    const sw = Math.max(1, Math.round(areaDraft.width * source.width))
    const sh = Math.max(1, Math.round(areaDraft.height * source.height))
    crop.width = sw; crop.height = sh
    crop.getContext('2d')!.drawImage(source, sx, sy, sw, sh, 0, 0, sw, sh)
    onCreateAnnotation(areaDraft, crop.toDataURL('image/png'), sw, sh)
    setAreaStart(null); setAreaDraft(null)
  }

  function cancelDraft() {
    setAreaStart(null); setAreaDraft(null); setShapeDraft(null); setShapeTargetId(null)
  }

  return <div className="pdf-stage" style={{ width: size.width * zoom, height: size.height * zoom }}>
    <canvas ref={canvasRef} style={{ width: '100%', height: '100%' }} />
    <svg className={`pdf-overlay interactive tool-${tool}`}
      viewBox="0 0 1 1" preserveAspectRatio="none"
      onPointerDown={pointerDown} onPointerMove={pointerMove} onPointerUp={pointerUp}
      onPointerCancel={cancelDraft}>
      {annotations.filter((item) => item.regionReady !== false).map((item) => <g key={item.id}>
        <rect className={item.id === selectedAnnotationId ? 'saved-region selected' : 'saved-region'}
          x={item.region.x} y={item.region.y}
          width={item.region.width} height={item.region.height} vectorEffect="non-scaling-stroke" />
        <rect className="marker-bg" x={item.region.x} y={Math.max(0, item.region.y - .028)} width=".072" height=".026" rx=".005" />
        <text className="marker-text" x={item.region.x + .036} y={Math.max(.019, item.region.y - .009)}
          textAnchor="middle">{item.code}</text>
        <svg x={item.region.x} y={item.region.y} width={item.region.width} height={item.region.height}
          viewBox="0 0 1 1" preserveAspectRatio="none" overflow="visible" pointerEvents="none">
          <defs><marker id={`page-arrow-${item.id}`} markerWidth="4" markerHeight="4" refX="3.7" refY="2" orient="auto">
            <path d="M0,0 L4,2 L0,4 Z" fill="context-stroke" />
          </marker></defs>
          {item.shapes.map((shape) => <ShapeView key={shape.id} shape={shape} markerId={`page-arrow-${item.id}`} />)}
          {shapeTargetId === item.id && shapeDraft && <ShapeView shape={shapeDraft} markerId={`page-arrow-${item.id}`} />}
        </svg>
      </g>)}
      {areaDraft && <rect className="draft-region" x={areaDraft.x} y={areaDraft.y} width={areaDraft.width} height={areaDraft.height}
        vectorEffect="non-scaling-stroke" />}
    </svg>
  </div>
}

function AnnotationCard({ annotation, tool, color, lineWidth, onChange, onRemove }: {
  annotation: Annotation; tool: Tool; color: string; lineWidth: number
  onChange: (patch: Partial<Annotation>) => void; onRemove: () => void
}) {
  const svgRef = useRef<SVGSVGElement>(null)
  const [draft, setDraft] = useState<Shape | null>(null)
  const drawable = tool === 'line' || tool === 'arrow' || tool === 'rect' || tool === 'ellipse'
  const aspect = annotation.imageWidth / annotation.imageHeight

  function getPoint(event: React.PointerEvent<SVGSVGElement>) {
    const rect = event.currentTarget.getBoundingClientRect()
    return { x: (event.clientX - rect.left) / rect.width, y: (event.clientY - rect.top) / rect.height }
  }
  function down(event: React.PointerEvent<SVGSVGElement>) {
    if (!drawable) return
    event.currentTarget.setPointerCapture(event.pointerId)
    const point = getPoint(event)
    setDraft({ id: uid(), tool, color, width: lineWidth, start: point, end: point } as Shape)
  }
  function move(event: React.PointerEvent<SVGSVGElement>) {
    if (!draft) return
    setDraft({ ...draft, end: getPoint(event) })
  }
  function up() {
    if (!draft) return
    onChange({ shapes: [...annotation.shapes, draft] })
    setDraft(null)
  }
  const shapes = draft ? [...annotation.shapes, draft] : annotation.shapes
  const markerId = `arrow-${annotation.id}`

  return <article className="annotation-card">
    <div className="annotation-head">
      <div><strong>{annotation.code}</strong><span>PDF leht {annotation.page}</span></div>
      <button onClick={onRemove} title="Kustuta"><Trash2 size={16} /></button>
    </div>
    <div className={`snippet ${drawable ? 'drawable' : ''}`} style={{ aspectRatio: aspect }}>
      <img src={annotation.image} alt={`Joonise väljalõige ${annotation.code}`} />
      <svg ref={svgRef} viewBox="0 0 1 1" preserveAspectRatio="none"
        onPointerDown={down} onPointerMove={move} onPointerUp={up} onPointerCancel={() => setDraft(null)}>
        <defs><marker id={markerId} markerWidth="4" markerHeight="4" refX="3.7" refY="2" orient="auto">
          <path d="M0,0 L4,2 L0,4 Z" fill="context-stroke" />
        </marker></defs>
        {shapes.map((shape) => <ShapeView key={shape.id} shape={shape} markerId={markerId} />)}
      </svg>
    </div>
    <textarea value={annotation.comment} rows={3} placeholder="Kirjelda muudatust…"
      onChange={(event) => onChange({ comment: event.target.value })} />
    <div className="card-foot">
      <span>{annotation.shapes.length ? `${annotation.shapes.length} märgistust` : 'Vali tööriist ja joonista snipile'}</span>
      {annotation.shapes.length > 0 && <button onClick={() => onChange({ shapes: annotation.shapes.slice(0, -1) })}>Võta tagasi</button>}
    </div>
  </article>
}

function ShapeView({ shape, markerId }: { shape: Shape; markerId: string }) {
  const common = {
    stroke: shape.color,
    strokeWidth: shape.width ?? 4,
    strokeLinecap: 'round' as const,
    strokeLinejoin: 'round' as const,
    fill: 'none',
    vectorEffect: 'non-scaling-stroke' as const,
  }
  if (shape.tool === 'rect') return <rect {...common} x={Math.min(shape.start.x, shape.end.x)} y={Math.min(shape.start.y, shape.end.y)}
    width={Math.abs(shape.end.x - shape.start.x)} height={Math.abs(shape.end.y - shape.start.y)} />
  if (shape.tool === 'ellipse') return <ellipse {...common} cx={(shape.start.x + shape.end.x) / 2} cy={(shape.start.y + shape.end.y) / 2}
    rx={Math.abs(shape.end.x - shape.start.x) / 2} ry={Math.abs(shape.end.y - shape.start.y) / 2} />
  return <line {...common} x1={shape.start.x} y1={shape.start.y} x2={shape.end.x} y2={shape.end.y}
    markerEnd={shape.tool === 'arrow' ? `url(#${markerId})` : undefined} />
}

export default App
