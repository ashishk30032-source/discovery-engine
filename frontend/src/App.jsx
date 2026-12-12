import React, { useEffect, useRef, useState } from 'react'
import {
  ArrowUp,
  Check,
  ChevronDown,
  ChevronRight,
  Copy,
  Database,
  Download,
  ExternalLink,
  FileText,
  Lock,
  Play,
  Plus,
  Search,
  Sparkles,
  Trash2,
  X,
} from 'lucide-react'

const API_BASE = ''

function formatSourceLabel(src) {
  const map = {
    play_store: 'Play Store',
    app_store: 'App Store',
    reddit: 'Reddit',
    earnings_transcript: 'News',
    forum_youtube: 'YouTube',
    customer_interview: 'Interview',
    social_media: 'Social Media',
    trustpilot: 'Trustpilot / MS',
    consumer_complaints: 'Complaint Forum',
    custom: 'Manual',
  }
  return map[src] || src
}

const LEVER_OPTIONS = [
  ['P_need (Need Recognition & Timing)', 'Need reminder (forgot upkeep)'],
  ['P_recall (Category Recall & Mental Availability)', "Didn't know UC does this"],
  ['P_choose_uc (Choosing UC vs Local Alternatives)', 'Used watchman / local instead'],
  ['P_complete (Booking Clarity & Completion)', 'App / booking was confusing'],
  ['Out of Scope (Pricing / Discounts / Pro Ops)', 'Price / ops issue (ignore)'],
]

function formatLeverInfo(rawLever) {
  if (!rawLever) return { title: '—', desc: '' }
  if (rawLever.startsWith('P_need')) {
    return {
      title: 'Timely Need Recognition',
      desc: 'Customer realizes a maintenance need is due before something breaks',
    }
  }
  if (rawLever.startsWith('P_recall')) {
    return {
      title: 'Category Recall',
      desc: 'Customer remembers UC offers other services beyond their first booking',
    }
  }
  if (rawLever.startsWith('P_choose_uc')) {
    return {
      title: 'Choosing UC vs. Locals',
      desc: 'Customer picks UC over local bhaiya, watchman, maid, or WhatsApp',
    }
  }
  if (rawLever.startsWith('P_complete')) {
    return {
      title: 'Booking Clarity',
      desc: 'Customer finds the right service package without confusion',
    }
  }
  return {
    title: 'Pricing / Ops (Excluded)',
    desc: 'Outside customer-side scope (discounts, pricing, or pro operations)',
  }
}

function mapLeverCountsToPlain(counts) {
  const out = {}
  for (const [k, v] of Object.entries(counts || {})) {
    const info = formatLeverInfo(k)
    out[info.title] = (out[info.title] || 0) + v
  }
  return out
}

const REDDIT_QUERY_CHIPS = [
  'Urban Company salon',
  'AC service Urban Company vs local',
  'deep cleaning maid',
  'society watchman plumber electrician',
  'Urban Company Worth it',
]

const SOURCE_CONFIG = {
  forum_youtube: {
    tip: 'Paste YouTube comments or transcript lines about home services.',
    sample:
      'Booked UC bathroom deep cleaning after watching a YouTube review. Turned out spotless, though I wish the app told me when to schedule hard-water descaling again.\n---\nGood AC technicians, but once summer ends we forget about servicing until April next year.',
  },
  reddit: {
    tip: 'Paste discussion threads from Indian city subreddits or Quora.',
    sample:
      'I use Urban Company for salon every 6 weeks, works great. For plumbing or electrical issues though, I just ask our apartment watchman.\n---\nBooked UC deep cleaning when moving in. Since then my daily maid handles regular cleaning so I have not opened UC in 4 months.',
  },
  customer_interview: {
    tip: 'Paste anonymized interview notes (post-service behavior & alternatives).',
    sample:
      'Respondent R2 (AC + Salon): Loved the AC service, paid and moved on. Later needed chimney cleaning—asked society WhatsApp group because she forgot UC does chimneys.\n---\nRespondent R4 (Plumbing): Sink leak fixed well. Small fixes go to local hardware shop.',
  },
  earnings_transcript: {
    tip: 'Paste excerpts from UC shareholder letters, DRHP, or earnings calls.',
    sample:
      '~84% of net transaction value comes from repeat customers; expanding multi-category adoption beyond a customer\'s first anchor category is a core growth lever.\n---\nEpisodic categories like home repairs and deep cleaning show lower natural frequency unless triggered.',
  },
  social_media: {
    tip: 'Paste public posts/replies from X, Instagram, or society forums.',
    sample:
      'Anyone know a reliable person for kitchen chimney cleaning in Indiranagar? Used UC for sofa cleaning before, didn\'t realize they do chimney too.\n---\nUsually we just ping our RWA WhatsApp group for carpenter or plumber.',
  },
  trustpilot: {
    tip: 'Paste Trustpilot or MouthShut customer reviews.',
    sample:
      'AC foam jet service was smooth and professional. Wish the app kept a simple service log for my appliances.\n---\nGood carpenter for wardrobe hinge repair. For small fixes later I called the local shop guy.',
  },
  consumer_complaints: {
    tip: 'Paste complaint forum posts to test how the Bias Filter isolates service failures.',
    sample:
      'Technician cancelled 15 minutes before the slot and support took 4 days to refund.\n---\nPro demanded extra cash outside the app and refused to start work.',
  },
}

function BarList({ data, muted = false, compareTo = null }) {
  const entries = Object.entries(data || {}).sort((a, b) => b[1] - a[1])
  const max = Math.max(1, ...entries.map(([, v]) => v))
  if (entries.length === 0) {
    return <p className="helper">No data yet.</p>
  }
  return (
    <div>
      {entries.map(([label, val]) => {
        const prevVal = compareTo ? compareTo[label] : null
        const delta = prevVal !== null && prevVal !== undefined ? val - prevVal : 0
        return (
          <div key={label} className="bar-row">
            <div className="bar-meta">
              <span>{label}</span>
              <span>
                <strong>{val}</strong>
                {delta !== 0 && (
                  <span style={{ marginLeft: '6px', fontSize: '11px', color: '#64748b' }}>
                    ({delta > 0 ? `+${delta}` : delta})
                  </span>
                )}
              </span>
            </div>
            <div className="bar-track">
              <div
                className={`bar-fill ${muted ? 'muted' : ''}`}
                style={{ width: `${Math.round((val / max) * 100)}%` }}
              />
            </div>
          </div>
        )
      })}
    </div>
  )
}

export default function App() {
  const [activeTab, setActiveTab] = useState('ingest')
  const [error, setError] = useState('')
  const [loading, setLoading] = useState(false)
  const [fetchProgress, setFetchProgress] = useState(null)
  const [sourceStatus, setSourceStatus] = useState({})
  const [fetchAbortCtrl, setFetchAbortCtrl] = useState(null)
  const [analysisProgress, setAnalysisProgress] = useState(null)
  const [abortCtrl, setAbortCtrl] = useState(null)

  // Sources config
  const [useReddit, setUseReddit] = useState(true)
  const [redditLimit, setRedditLimit] = useState(20)
  const [usePlayStore, setUsePlayStore] = useState(true)
  const [playCount, setPlayCount] = useState(25)
  const [useAppStore, setUseAppStore] = useState(true)
  const [appCount, setAppCount] = useState(15)
  const [useNews, setUseNews] = useState(true)
  const [newsLimit, setNewsLimit] = useState(10)
  const [samplePreset, setSamplePreset] = useState('balanced')
  const [editReddit, setEditReddit] = useState(false)
  const [redditDays, setRedditDays] = useState(365)
  const [redditQueries, setRedditQueries] = useState(
    'Urban Company\ndeep cleaning\nAC service\nplumber electrician'
  )

  // Manual import drawer
  const [drawerOpen, setDrawerOpen] = useState(false)
  const [importTab, setImportTab] = useState('paste')
  const [customSource, setCustomSource] = useState('forum_youtube')
  const [customBlob, setCustomBlob] = useState('')
  const [isDragging, setIsDragging] = useState(false)

  // Dataset state
  const [rawItems, setRawItems] = useState([])
  const [skippedLastFetch, setSkippedLastFetch] = useState(0)
  const [includeNewsInAnalysis, setIncludeNewsInAnalysis] = useState(false)
  const [queueFilter, setQueueFilter] = useState('all')
  const [searchQuery, setSearchQuery] = useState('')
  const [expandedIds, setExpandedIds] = useState({})
  const [newRowIds, setNewRowIds] = useState(new Set())
  const tableScrollRef = useRef(null)
  const [summary, setSummary] = useState(null)
  const [analyzedItems, setAnalyzedItems] = useState([])
  const [askMinimized, setAskMinimized] = useState(true)
  const [askInput, setAskInput] = useState('')
  const [askHistory, setAskHistory] = useState([])
  const [askLoading, setAskLoading] = useState(false)
  const [copiedIdx, setCopiedIdx] = useState(null)
  const [analyzedMeta, setAnalyzedMeta] = useState({ ingested: 0, skippedContext: 0 })
  const [drilldownDrawer, setDrilldownDrawer] = useState(null)
  const [showOppTop, setShowOppTop] = useState(false)
  const [showDrawerTop, setShowDrawerTop] = useState(false)
  const oppScrollRef = useRef(null)
  const drawerScrollRef = useRef(null)

  // Golden dataset state
  const [goldenItems, setGoldenItems] = useState([])
  const [goldenSourceMode, setGoldenSourceMode] = useState('starter')
  const [goldenEval, setGoldenEval] = useState(null)
  const [evalProgress, setEvalProgress] = useState(false)
  const [evalAbortCtrl, setEvalAbortCtrl] = useState(null)

  function applySamplePreset(preset) {
    setSamplePreset(preset)
    if (preset === 'quick') {
      setRedditLimit(10)
      setPlayCount(10)
      setAppCount(5)
      setNewsLimit(5)
    } else if (preset === 'balanced') {
      setRedditLimit(20)
      setPlayCount(25)
      setAppCount(15)
      setNewsLimit(10)
    } else if (preset === 'deep') {
      setRedditLimit(45)
      setPlayCount(60)
      setAppCount(30)
      setNewsLimit(20)
    }
  }

  useEffect(() => {
    fetch(`${API_BASE}/api/golden-set/sample`)
      .then((r) => r.json())
      .then((d) => setGoldenItems(d.items || []))
      .catch(() => {})
  }, [])

  async function handleFetchPublic() {
    setError('')
    setLoading(true)
    const controller = new AbortController()
    setFetchAbortCtrl(controller)
    const queries = redditQueries
      .split('\n')
      .map((q) => q.trim())
      .filter(Boolean)

    const tasks = [
      useReddit && { key: 'reddit', payload: { play_store_count: 0, app_store_count: 0, reddit_limit: Number(redditLimit), reddit_days: Number(redditDays), news_limit: 0, reddit_queries: queries } },
      usePlayStore && { key: 'play_store', payload: { play_store_count: Number(playCount), play_store_ratings: [3, 4, 5, 1, 2], app_store_count: 0, reddit_limit: 0, news_limit: 0, reddit_queries: [] } },
      useAppStore && { key: 'app_store', payload: { play_store_count: 0, app_store_count: Number(appCount), reddit_limit: 0, news_limit: 0, reddit_queries: [] } },
      useNews && { key: 'news', payload: { play_store_count: 0, app_store_count: 0, reddit_limit: 0, news_limit: Number(newsLimit), reddit_queries: [] } },
    ].filter(Boolean)

    const initStatus = {}
    tasks.forEach((t) => {
      initStatus[t.key] = 'fetching'
    })
    setSourceStatus(initStatus)
    setFetchProgress({ current: 0, total: tasks.length })
    setSkippedLastFetch(0)

    const seenIds = new Set(rawItems.map((x) => x.id))
    const seenText = new Set(rawItems.map((x) => x.text.slice(0, 120).toLowerCase().trim()))
    let completed = 0
    let totalFetched = 0
    let totalAdded = 0
    let totalDupes = 0

    try {
      await Promise.all(
        tasks.map(async (task) => {
          try {
            const res = await fetch(`${API_BASE}/api/ingest/public`, {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify(task.payload),
              signal: controller.signal,
            })
            const data = await res.json()
            if (!res.ok) throw new Error(data.detail || 'Fetch failed')

            const incoming = data.items || []
            totalFetched += incoming.length
            const fresh = []
            let dupesThisSource = 0

            for (const item of incoming) {
              const norm = item.text.slice(0, 120).toLowerCase().trim()
              if (seenIds.has(item.id) || seenText.has(norm)) {
                dupesThisSource += 1
              } else {
                seenIds.add(item.id)
                seenText.add(norm)
                fresh.push(item)
              }
            }

            if (fresh.length > 0) {
              totalAdded += fresh.length
              setRawItems((prev) => [...prev, ...fresh])
            }
            if (dupesThisSource > 0) {
              totalDupes += dupesThisSource
              setSkippedLastFetch((d) => d + dupesThisSource)
            }

            setSourceStatus((prev) => ({
              ...prev,
              [task.key]: `done:${incoming.length}:${fresh.length}`,
            }))
          } catch (err) {
            if (err.name === 'AbortError') return
            setSourceStatus((prev) => ({ ...prev, [task.key]: 'error' }))
          } finally {
            completed += 1
            setFetchProgress({ current: completed, total: tasks.length })
          }
        })
      )

    } catch (e) {
      setError(e.message)
    } finally {
      setLoading(false)
      setFetchProgress(null)
      setFetchAbortCtrl(null)
    }
  }

  function prependWithDedupe(incoming, labelPrefix) {
    let added = []
    let dupes = 0
    setRawItems((prev) => {
      const seenIds = new Set(prev.map((x) => x.id))
      const seenText = new Set(prev.map((x) => x.text.slice(0, 120).toLowerCase().trim()))
      for (const item of incoming) {
        const norm = item.text.slice(0, 120).toLowerCase().trim()
        if (seenIds.has(item.id) || seenText.has(norm)) {
          dupes += 1
        } else {
          seenIds.add(item.id)
          seenText.add(norm)
          added.push(item)
        }
      }
      if (dupes > 0) setSkippedLastFetch(dupes)
      return [...added, ...prev]
    })
    setQueueFilter('all')
    setSearchQuery('')
    if (added.length > 0) {
      const ids = new Set(added.map((x) => x.id))
      setNewRowIds(ids)
      setTimeout(() => setNewRowIds(new Set()), 2500)
      setTimeout(() => {
        if (tableScrollRef.current) tableScrollRef.current.scrollTop = 0
      }, 50)
    }
  }

  async function handleAddCustom() {
    if (!customBlob.trim()) return
    setError('')
    setLoading(true)
    try {
      const res = await fetch(`${API_BASE}/api/ingest/custom`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          source: customSource,
          raw_blob: customBlob,
          delimiter: '---',
          import_mode: 'multiple',
        }),
      })
      const data = await res.json()
      if (!res.ok) throw new Error(data.detail || 'Import failed')
      if (data.count > 0) {
        prependWithDedupe(data.items || [], 'Imported')
        setCustomBlob('')
        setDrawerOpen(false)
      }
    } catch (e) {
      setError(e.message)
    } finally {
      setLoading(false)
    }
  }

  async function uploadFileObject(file) {
    if (!file) return
    setError('')
    setLoading(true)
    try {
      const formData = new FormData()
      formData.append('file', file)
      formData.append('source', customSource)
      const res = await fetch(`${API_BASE}/api/ingest/file`, {
        method: 'POST',
        body: formData,
      })
      const data = await res.json()
      if (!res.ok) throw new Error(data.detail || 'File upload failed')
      prependWithDedupe(data.items || [], `Imported from ${file.name}`)
      setDrawerOpen(false)
    } catch (err) {
      setError(err.message)
    } finally {
      setLoading(false)
    }
  }

  const itemsToAnalyze = includeNewsInAnalysis
    ? rawItems
    : rawItems.filter((x) => x.source !== 'earnings_transcript')

  async function handleRunAnalysis() {
    if (itemsToAnalyze.length === 0) return
    setError('')
    setLoading(true)
    const controller = new AbortController()
    setAbortCtrl(controller)
    const batchSize = 12
    const totalBatches = Math.ceil(itemsToAnalyze.length / batchSize)
    const allAnalyzed = []
    try {
      for (let i = 0; i < itemsToAnalyze.length; i += batchSize) {
        if (controller.signal.aborted) break
        const batch = itemsToAnalyze.slice(i, i + batchSize)
        const batchNum = Math.floor(i / batchSize) + 1
        setAnalysisProgress({ batch: batchNum, totalBatches, done: allAnalyzed.length, total: itemsToAnalyze.length })
        const res = await fetch(`${API_BASE}/api/analyze`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ items: batch }),
          signal: controller.signal,
        })
        const data = await res.json()
        if (!res.ok) throw new Error(data.detail || 'Analysis failed')
        allAnalyzed.push(...(data.items || []))
        setAnalysisProgress({ batch: batchNum, totalBatches, done: allAnalyzed.length, total: itemsToAnalyze.length })
      }

      const sumRes = await fetch(`${API_BASE}/api/summarize`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(allAnalyzed),
        signal: controller.signal,
      })
      const sumData = await sumRes.json()
      if (!sumRes.ok) throw new Error(sumData.detail || 'Summary failed')

      setSummary(sumData.summary)
      setAnalyzedItems(allAnalyzed)
      setAskHistory([])
      setAnalyzedMeta({
        ingested: rawItems.length,
        skippedContext: rawItems.length - itemsToAnalyze.length,
      })
      setActiveTab('opportunities')
    } catch (e) {
      if (e.name !== 'AbortError') {
        setError(e.message)
      }
    } finally {
      setLoading(false)
      setAnalysisProgress(null)
      setAbortCtrl(null)
    }
  }

  async function handleAskQuestion(qText) {
    const q = (qText ?? askInput).trim()
    if (!q || analyzedItems.length === 0) return
    setError('')
    setAskLoading(true)
    setAskMinimized(false)
    try {
      const res = await fetch(`${API_BASE}/api/ask`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ question: q, items: analyzedItems }),
      })
      const data = await res.json()
      if (!res.ok) throw new Error(data.detail || 'Question failed')
      setAskHistory((prev) => [{ question: q, ...data }, ...prev])
      if (!qText) setAskInput('')
    } catch (e) {
      setError(e.message)
    } finally {
      setAskLoading(false)
    }
  }

  async function handleLoadSampleGolden() {
    setError('')
    setLoading(true)
    try {
      const res = await fetch(`${API_BASE}/api/golden-set/sample`)
      const data = await res.json()
      setGoldenItems(data.items || [])
    } catch (e) {
      setError(e.message)
    } finally {
      setLoading(false)
    }
  }

  function handleSampleGoldenFromLive() {
    const feedbackPool = rawItems.filter((x) => x.source !== 'earnings_transcript')
    if (feedbackPool.length < 20) {
      setError('Collect at least 20 customer feedback records in Step 1 first.')
      return
    }
    // Stratified sample across sources
    const bySource = {}
    for (const item of feedbackPool) {
      if (!bySource[item.source]) bySource[item.source] = []
      bySource[item.source].push(item)
    }
    const sampled = []
    const sources = Object.keys(bySource)
    let idx = 0
    while (sampled.length < 20 && sources.length > 0) {
      const s = sources[idx % sources.length]
      if (bySource[s].length > 0) {
        sampled.push(bySource[s].shift())
      } else {
        sources.splice(idx % sources.length, 1)
        continue
      }
      idx += 1
    }
    const mapped = sampled.map((item, i) => {
      const lower = item.text.toLowerCase()
      const looksLikeFailure =
        item.rating === 1 ||
        /(refund|cancel|worst|scam|cheat|fraud|rude|pathetic|useless|horrible)/.test(lower)
      let defaultLever = 'P_recall (Category Recall & Mental Availability)'
      if (looksLikeFailure || /(price|expensive|cost|charge|fee|coupon|discount|solar|overvoltage)/.test(lower)) {
        defaultLever = 'Out of Scope (Pricing / Discounts / Pro Ops)'
      } else if (/(watchman|local|maid|bhaiya|whatsapp|diy|myself)/.test(lower)) {
        defaultLever = 'P_choose_uc (Choosing UC vs Local Alternatives)'
      } else if (/(app|slot|book|support|ai reply|ui|package|confus|glitch)/.test(lower)) {
        defaultLever = 'P_complete (Booking Clarity & Completion)'
      } else if (/(remind|forgot|later|after|maintenance|schedule|month)/.test(lower)) {
        defaultLever = 'P_need (Need Recognition & Timing)'
      }
      return {
        id: `live_gs_${i + 1}`,
        source: item.source,
        rating: item.rating ?? null,
        text: item.text,
        human_category: 'Multi-Category / General',
        human_is_failure_rant: looksLikeFailure,
        human_repeat_behavior: looksLikeFailure ? 'Churned Due to Service Failure' : 'One-Time / Silent Churn Risk',
        human_metric_lever: defaultLever,
        human_notes: 'Sampled from live dataset — verify human label before running evaluation.',
      }
    })
    setGoldenItems(mapped)
    setGoldenSourceMode('live')
    setGoldenEval(null)
  }

  async function handleSwitchToStarterGolden() {
    try {
      const res = await fetch(`${API_BASE}/api/golden-set/sample`)
      const data = await res.json()
      setGoldenItems(data.items || [])
      setGoldenSourceMode('starter')
      setGoldenEval(null)
    } catch (e) {
      setError(e.message)
    }
  }

  async function handleRunGoldenEval() {
    if (goldenItems.length === 0) return
    setError('')
    setLoading(true)
    setEvalProgress(true)
    const controller = new AbortController()
    setEvalAbortCtrl(controller)
    try {
      const res = await fetch(`${API_BASE}/api/golden-set/evaluate`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ items: goldenItems }),
        signal: controller.signal,
      })
      const data = await res.json()
      if (!res.ok) throw new Error(data.detail || 'Evaluation failed')
      setGoldenEval(data)
    } catch (e) {
      if (e.name !== 'AbortError') {
        setError(e.message)
      }
    } finally {
      setLoading(false)
      setEvalProgress(false)
      setEvalAbortCtrl(null)
    }
  }

  function exportEvidenceLogMarkdown() {
    const lines = [
      '# AI Evidence Log — Urban Company 90-Day Repeat Discovery Engine',
      '',
      '## 1. Sources & Volume Analyzed',
    ]
    if (summary) {
      lines.push(`- Total items analyzed: **${summary.total_items}**`)
      lines.push(`- Service failure rants filtered out: **${summary.failure_rants_count}**`)
      lines.push(`- Non-failure behavioral items: **${summary.non_failure_count}**`)
      lines.push(`- Controllable customer-side signals: **${summary.controllable_non_failure_count}**`)
      lines.push(`- Source breakdown: \`${JSON.stringify(summary.source_breakdown)}\``)
    } else {
      lines.push('- Run analysis in Step 1 to populate corpus volume.')
    }
    lines.push('', '## 2. Golden Dataset Evaluation (20 Hand-Labelled Items)')
    if (goldenEval) {
      const a = goldenEval.agreement_rates
      lines.push(`- Items evaluated: **${goldenEval.total_evaluated}**`)
      lines.push(`- Failure-Rant Filter Agreement: **${a.failure_rant_filter_pct}%**`)
      lines.push(`- Growth Driver (Reason) Agreement: **${a.metric_lever_pct}%**`)
      if (a.category_pct !== null && a.category_pct !== undefined) {
        lines.push(`- Category Agreement: **${a.category_pct}%**`)
      }
      lines.push(`- **Overall Agreement: ${a.overall_avg_pct}%**`)
      lines.push('', '### Mismatches Where Human & AI Disagreed')
      const mismatches = goldenEval.comparisons.filter((c) => !c.lever_match || !c.rant_match)
      if (mismatches.length === 0) {
        lines.push('- Zero mismatches on Growth Driver and Failure Filter.')
      } else {
        mismatches.forEach((c) => {
          const idx = goldenEval.comparisons.findIndex((x) => x.id === c.id) + 1
          const hLabel = formatLeverInfo(c.human_metric_lever).title
          const aLabel = formatLeverInfo(c.ai_metric_lever).title
          lines.push(
            `- **Item #${idx}**: "${c.text.slice(0, 120).replace(/\n/g, ' ')}..." | Human: **${hLabel}** (Failure: ${c.human_is_failure_rant ? 'Yes' : 'No'}) vs AI: **${aLabel}** (Failure: ${c.ai_is_failure_rant ? 'Yes' : 'No'})`
          )
        })
      }
    } else {
      lines.push('- Run Test AI Accuracy in Step 4 to populate agreement metrics.')
    }
    lines.push(
      '',
      '## 3. Examples Where Human Rejected or Corrected AI / Engine Output',
      '1. **Off-Topic Reddit Threads:** Rejected threads like `r/SolarDIY` or `r/interiordesignsindia` that matched generic "service/carpenter" keywords but were not Urban Company customer experiences.',
      '2. **Non-UC Brand Complaints (`r/Chennai` Whirlpool):** Corrected to `Out of Scope` since it was a third-party brand warranty delay rather than a UC booking.',
      '3. **Severe Service Failures Tagged as Booking Clarity:** On 1-star "Worst app & service" rants, AI sometimes picked `App / booking was confusing`; corrected to `Failure / Out of Scope` so operational failures do not pollute customer-side growth themes.'
    )
    const blob = new Blob([lines.join('\n')], { type: 'text/markdown' })
    const url = URL.createObjectURL(blob)
    const a = document.createElement('a')
    a.href = url
    a.download = 'UC_AI_Evidence_Log.md'
    a.click()
    URL.revokeObjectURL(url)
  }

  function renderSourceStatus(key, limitVal, isEnabled) {
    const st = sourceStatus[key]
    if (st) {
      if (st === 'waiting') return <span className="limit-pill">· waiting</span>
      if (st === 'fetching') return <span className="limit-pill" style={{ color: '#0f766e' }}>◌ fetching…</span>
      if (st === 'error') return <span className="limit-pill" style={{ color: '#be123c' }}>⚠ failed</span>
      const [, found, added] = st.split(':')
      return (
        <span className="limit-pill" style={{ color: '#0f766e' }}>
          ✓ {found} found · {added} new
        </span>
      )
    }
    return null
  }
  const ratedItems = rawItems.filter((x) => typeof x.rating === 'number')
  const oneStarPct = ratedItems.length
    ? Math.round((ratedItems.filter((x) => x.rating === 1).length / ratedItems.length) * 100)
    : 0
  const fourFivePct = ratedItems.length
    ? Math.round((ratedItems.filter((x) => x.rating >= 4).length / ratedItems.length) * 100)
    : 0
  const activeSourceCount = new Set(rawItems.map((x) => x.source)).size
  const totalRequested =
    (useReddit ? Number(redditLimit || 0) : 0) +
    (usePlayStore ? Number(playCount || 0) : 0) +
    (useAppStore ? Number(appCount || 0) : 0) +
    (useNews ? Number(newsLimit || 0) : 0)

  const detectedPasteCount = !customBlob.trim()
    ? 0
    : customBlob.includes('---')
      ? customBlob.split('---').filter((c) => c.trim().length >= 3).length
      : customBlob.split('\n').filter((c) => c.trim().length >= 3).length

  const filteredRows = rawItems.filter((item) => {
    if (queueFilter === 'manual') {
      if (['play_store', 'app_store', 'reddit', 'earnings_transcript'].includes(item.source)) {
        return false
      }
    } else if (queueFilter !== 'all' && item.source !== queueFilter) {
      return false
    }
    if (searchQuery.trim()) {
      return item.text.toLowerCase().includes(searchQuery.trim().toLowerCase())
    }
    return true
  })

  return (
    <div className="container">
      <header className="topbar">
        <div>
          <div className="title-row">
            <h1>Urban Company — AI Customer Discovery Engine</h1>
            {error && (
              <div className="inline-toast err">
                <span>{error}</span>
                <button className="icon-btn" onClick={() => setError('')} aria-label="Dismiss error">
                  <X size={13} />
                </button>
              </div>
            )}
          </div>
          <p>90-day repeat research with 1-star &amp; silent-churn bias mitigation</p>
        </div>
        <nav className="stepper">
          <button
            className={`step-btn ${activeTab === 'ingest' ? 'active' : ''}`}
            onClick={() => setActiveTab('ingest')}
          >
            1. Ingest ({rawItems.length})
          </button>
          <span className="step-sep">→</span>
          <button
            className={`step-btn ${activeTab === 'opportunities' ? 'active' : ''}`}
            onClick={() => setActiveTab('opportunities')}
            disabled={!summary}
            title={!summary ? 'Analyze dataset first' : ''}
          >
            {!summary && <Lock size={13} />} 2. Discover{summary ? ` (${summary.opportunity_clusters.length})` : ''}
          </button>
          <span className="step-sep">→</span>
          <button
            className={`step-btn ${activeTab === 'bias' ? 'active' : ''}`}
            onClick={() => setActiveTab('bias')}
            disabled={!summary}
            title={!summary ? 'Analyze dataset first' : ''}
          >
            {!summary && <Lock size={13} />} 3. Validate
          </button>
          <span className="step-sep">→</span>
          <button
            className={`step-btn ${activeTab === 'golden' ? 'active' : ''}`}
            onClick={() => setActiveTab('golden')}
          >
            4. Golden Dataset{goldenEval ? ` (${goldenEval.agreement_rates.overall_avg_pct}%)` : ''}
          </button>
        </nav>
      </header>

      {activeTab === 'ingest' && (
        <div className="workspace-2col">
          {/* LEFT: SOURCES (32%) */}
          <div className="card">
            <h2>Sources</h2>
            <p className="helper" style={{ marginBottom: '6px' }}>Sample size</p>
            <div className="filter-pills" style={{ marginBottom: '10px' }}>
              {[
                ['quick', 'Quick (30)'],
                ['balanced', 'Balanced (70)'],
                ['deep', 'Deep (155)'],
                ['custom', 'Custom'],
              ].map(([key, label]) => (
                <button
                  key={key}
                  type="button"
                  disabled={loading}
                  className={`filter-pill ${samplePreset === key ? 'active' : ''}`}
                  onClick={() => applySamplePreset(key)}
                >
                  {label}
                </button>
              ))}
            </div>

            <div className="sources-body">
              <div className="source-group-lbl">Discussions</div>
              <div className="source-row">
                <label>
                  <input
                    type="checkbox"
                    checked={useReddit}
                    disabled={loading}
                    onChange={(e) => setUseReddit(e.target.checked)}
                  />
                  Reddit (India)
                </label>
                {renderSourceStatus('reddit') || (samplePreset === 'custom' ? (
                  <input
                    type="number"
                    value={redditLimit}
                    onChange={(e) => setRedditLimit(e.target.value)}
                    disabled={!useReddit || loading}
                    min={0}
                    max={60}
                  />
                ) : (
                  <span className="limit-pill">{useReddit ? `${redditLimit} max` : 'Off'}</span>
                ))}
              </div>

              {useReddit && (
                <div className="reddit-subbox">
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '8px', marginBottom: editReddit ? '8px' : '4px' }}>
                    <span className="helper" style={{ margin: 0 }}>
                      {redditQueries.split('\n').filter((q) => q.trim()).length} queries ·{' '}
                      {redditDays === 90 ? 'Last 90 days' : redditDays === 365 ? 'Last 12 months' : 'All time'}
                      {sourceStatus.reddit?.startsWith('done:') && Number(sourceStatus.reddit.split(':')[1]) < 6 && (
                        <span style={{ display: 'block', color: '#b45309' }}>
                          Thin results — try broader queries or "All time".
                        </span>
                      )}
                    </span>
                    <button
                      type="button"
                      className="btn-link"
                      onClick={() => setEditReddit((v) => !v)}
                    >
                      {editReddit ? 'Done ▴' : 'Edit queries ▾'}
                    </button>
                  </div>
                  {editReddit && (
                    <>
                      <label>Time window</label>
                      <select value={redditDays} onChange={(e) => setRedditDays(Number(e.target.value))}>
                        <option value={90}>Last 90 days (Anchor window)</option>
                        <option value={365}>Last 12 months</option>
                        <option value={0}>All time</option>
                      </select>
                      <label>Search queries (one per line)</label>
                      <textarea
                        rows={Math.max(4, Math.min(8, redditQueries.split('\n').length))}
                        style={{ marginBottom: '6px' }}
                        value={redditQueries}
                        onChange={(e) => setRedditQueries(e.target.value)}
                      />
                      <div className="filter-pills" style={{ marginBottom: '6px' }}>
                        {REDDIT_QUERY_CHIPS.filter(
                          (chip) =>
                            !redditQueries
                              .split('\n')
                              .map((q) => q.trim().toLowerCase())
                              .includes(chip.toLowerCase())
                        ).map((chip) => (
                          <button
                            key={chip}
                            type="button"
                            className="filter-pill"
                            onClick={() =>
                              setRedditQueries((prev) => (prev.trim() ? `${prev.trim()}\n${chip}` : chip))
                            }
                          >
                            + {chip}
                          </button>
                        ))}
                      </div>
                    </>
                  )}
                </div>
              )}

              <div className="source-group-lbl">Reviews</div>
              <div className="source-row">
                <label>
                  <input
                    type="checkbox"
                    checked={usePlayStore}
                    disabled={loading}
                    onChange={(e) => setUsePlayStore(e.target.checked)}
                  />
                  Play Store (1★–5★)
                </label>
                {renderSourceStatus('play_store') || (samplePreset === 'custom' ? (
                  <input
                    type="number"
                    value={playCount}
                    onChange={(e) => setPlayCount(e.target.value)}
                    disabled={!usePlayStore || loading}
                    min={0}
                    max={100}
                  />
                ) : (
                  <span className="limit-pill">{usePlayStore ? `${playCount} max` : 'Off'}</span>
                ))}
              </div>

              <div className="source-row">
                <label>
                  <input
                    type="checkbox"
                    checked={useAppStore}
                    disabled={loading}
                    onChange={(e) => setUseAppStore(e.target.checked)}
                  />
                  App Store India
                </label>
                {renderSourceStatus('app_store') || (samplePreset === 'custom' ? (
                  <input
                    type="number"
                    value={appCount}
                    onChange={(e) => setAppCount(e.target.value)}
                    disabled={!useAppStore || loading}
                    min={0}
                    max={50}
                  />
                ) : (
                  <span className="limit-pill">{useAppStore ? `${appCount} max` : 'Off'}</span>
                ))}
              </div>

              <div className="source-group-lbl">News</div>
              <div className="source-row">
                <label>
                  <input
                    type="checkbox"
                    checked={useNews}
                    disabled={loading}
                    onChange={(e) => setUseNews(e.target.checked)}
                  />
                  News (RSS)
                </label>
                {renderSourceStatus('news') || (samplePreset === 'custom' ? (
                  <input
                    type="number"
                    value={newsLimit}
                    onChange={(e) => setNewsLimit(e.target.value)}
                    disabled={!useNews || loading}
                    min={0}
                    max={30}
                  />
                ) : (
                  <span className="limit-pill">{useNews ? `${newsLimit} max` : 'Off'}</span>
                ))}
              </div>
            </div>

            <div className="pinned-footer">
              {fetchProgress ? (
                <div style={{ display: 'flex', gap: '8px', alignItems: 'center' }}>
                  <button className="btn" style={{ flex: 1, justifyContent: 'center' }} disabled>
                    ◌ Fetching… {fetchProgress.current} of {fetchProgress.total} sources
                  </button>
                  <button
                    type="button"
                    className="btn btn-secondary"
                    onClick={() => fetchAbortCtrl?.abort()}
                  >
                    Cancel
                  </button>
                </div>
              ) : (
                <button
                  className="btn"
                  style={{ width: '100%', justifyContent: 'center' }}
                  onClick={handleFetchPublic}
                  disabled={loading || totalRequested === 0}
                >
                  <Database size={15} /> Fetch Live Data
                </button>
              )}
              <span className="helper" style={{ margin: 0, textAlign: 'center' }}>
                Will fetch up to <strong>{totalRequested}</strong> records
              </span>
            </div>
          </div>

          {/* RIGHT: DATASET HERO (68%) */}
          <div className="card">
            <div className="dataset-top">
              <div>
                <h2>Collected Dataset ({rawItems.length})</h2>
              </div>
              {rawItems.length > 0 && (
                <div className="stats-inline">
                  <span className="stat-chip">
                    <strong>{activeSourceCount}</strong> sources
                  </span>
                  <span className="stat-chip">
                    <strong>{skippedLastFetch}</strong> skipped (last fetch)
                  </span>
                  <span className="stat-chip">
                    1★ vs 4–5★ share:{' '}
                    <strong>{ratedItems.length ? `${oneStarPct}% / ${fourFivePct}%` : 'N/A'}</strong>
                  </span>
                </div>
              )}
            </div>

            {ratedItems.length >= 5 && oneStarPct > 35 && (
              <div className="bias-warn-strip">
                <strong>Sampling guardrail:</strong> {oneStarPct}% of rated reviews are 1★. Step 3
                will separate operational failure rants from non-failure churn signals.
              </div>
            )}

            {rawItems.length > 0 && (
              <div className="dataset-toolbar">
                <div className="filter-pills">
                  {[
                    ['all', 'All'],
                    ['play_store', 'Play Store'],
                    ['app_store', 'App Store'],
                    ['reddit', 'Reddit'],
                    ['earnings_transcript', 'News'],
                    ['manual', 'Manual'],
                  ].map(([key, label]) => (
                    <button
                      key={key}
                      className={`filter-pill ${queueFilter === key ? 'active' : ''}`}
                      onClick={() => setQueueFilter(key)}
                    >
                      {label}
                    </button>
                  ))}
                  <button
                    className="filter-pill"
                    style={{ color: '#be123c', borderColor: '#fecdd3' }}
                    disabled={loading}
                    onClick={() => {
                      setRawItems([])
                      setSkippedLastFetch(0)
                      setSourceStatus({})
                      setQueueFilter('all')
                      setSearchQuery('')
                    }}
                  >
                    Clear
                  </button>
                </div>
                <div className="search-box">
                  <Search size={14} />
                  <input
                    type="text"
                    placeholder="Search dataset..."
                    value={searchQuery}
                    onChange={(e) => setSearchQuery(e.target.value)}
                  />
                </div>
              </div>
            )}

            {rawItems.length === 0 ? (
              <div className="empty-state">
                <strong style={{ color: '#0f172a', fontSize: '14px' }}>
                  Your research dataset is empty
                </strong>
                <span className="helper" style={{ maxWidth: '380px', margin: 0 }}>
                  Click <strong>Fetch Live Data</strong> on the left to collect Reddit, Play Store,
                  App Store, and News records—or add your own transcripts and PDFs.
                </span>
              </div>
            ) : (
              <div className="scroll-box" ref={tableScrollRef}>
                <table>
                  <thead>
                    <tr>
                      <th style={{ width: '105px' }}>Source</th>
                      <th style={{ width: '92px' }}>Date</th>
                      <th style={{ width: '44px' }}>★</th>
                      <th>Text</th>
                      <th style={{ width: '32px' }}></th>
                    </tr>
                  </thead>
                  <tbody>
                    {filteredRows.map((item) => {
                      const isExp = Boolean(expandedIds[item.id])
                      return (
                        <tr key={item.id} className={newRowIds.has(item.id) ? 'row-highlight' : ''}>
                          <td>
                            <span className="pill">{formatSourceLabel(item.source)}</span>
                          </td>
                          <td style={{ color: '#64748b', fontSize: '12px', whiteSpace: 'nowrap' }}>
                            {item.created_at || '—'}
                          </td>
                          <td style={{ whiteSpace: 'nowrap', fontWeight: 500 }}>
                            {item.rating ? `${item.rating}★` : '—'}
                          </td>
                          <td
                            style={{ cursor: 'pointer' }}
                            onClick={() =>
                              setExpandedIds((prev) => ({ ...prev, [item.id]: !prev[item.id] }))
                            }
                          >
                            <div className={isExp ? '' : 'clamp-2'}>
                              {item.text}
                              {item.url && (
                                <a
                                  href={item.url}
                                  target="_blank"
                                  rel="noreferrer"
                                  onClick={(e) => e.stopPropagation()}
                                  style={{ marginLeft: '6px', color: '#0f766e' }}
                                  title="Open original source"
                                >
                                  <ExternalLink size={12} />
                                </a>
                              )}
                            </div>
                          </td>
                          <td>
                            <button
                              className="icon-btn"
                              title="Remove row"
                              disabled={loading}
                              onClick={() =>
                                setRawItems((prev) => prev.filter((x) => x.id !== item.id))
                              }
                            >
                              <Trash2 size={14} />
                            </button>
                          </td>
                        </tr>
                      )
                    })}
                  </tbody>
                </table>
              </div>
            )}

            <div className="card-footer">
              <button
                type="button"
                className="btn btn-secondary"
                disabled={loading}
                onClick={() => setDrawerOpen(true)}
              >
                <Plus size={15} /> Add your own data
              </button>

              {analysisProgress ? (
                <div className="progress-wrap" style={{ maxWidth: '420px' }}>
                  <span style={{ fontSize: '12px', fontWeight: 600, color: '#0f766e', whiteSpace: 'nowrap' }}>
                    Analyzing batch {analysisProgress.batch}/{analysisProgress.totalBatches}…
                  </span>
                  <div className="progress-track">
                    <div
                      className="progress-fill"
                      style={{
                        width: `${Math.round((analysisProgress.done / Math.max(1, analysisProgress.total)) * 100)}%`,
                      }}
                    />
                  </div>
                  <button
                    type="button"
                    className="btn btn-secondary"
                    style={{ padding: '6px 10px', fontSize: '12px' }}
                    onClick={() => abortCtrl?.abort()}
                  >
                    Cancel
                  </button>
                </div>
              ) : (
                  <div style={{ display: 'flex', alignItems: 'center', gap: '12px', flexWrap: 'wrap' }}>
                    <label style={{ display: 'inline-flex', alignItems: 'center', gap: '6px', margin: 0, fontSize: '12px', color: '#64748b', cursor: 'pointer' }}>
                      <input
                        type="checkbox"
                        checked={includeNewsInAnalysis}
                        onChange={(e) => setIncludeNewsInAnalysis(e.target.checked)}
                      />
                      Include News context ({rawItems.filter((x) => x.source === 'earnings_transcript').length})
                    </label>
                    <button
                      className="btn"
                      onClick={handleRunAnalysis}
                      disabled={loading || itemsToAnalyze.length === 0}
                      title={itemsToAnalyze.length === 0 ? 'Collect or import at least 1 feedback record first' : ''}
                    >
                      <Sparkles size={15} /> Analyze {itemsToAnalyze.length} Feedback Records →
                    </button>
                  </div>
              )}
            </div>
          </div>
        </div>
      )}

      {/* SLIDE-OVER DRAWER FOR MANUAL IMPORT */}
      {drawerOpen && (
        <div className="drawer-backdrop" onClick={() => setDrawerOpen(false)}>
          <div className="drawer" onClick={(e) => e.stopPropagation()}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '4px' }}>
              <h2 style={{ margin: 0, fontSize: '16px' }}>Add your own data</h2>
              <button className="icon-btn" onClick={() => setDrawerOpen(false)}>
                <X size={18} />
              </button>
            </div>
            <p className="helper">
              Import YouTube transcripts, Reddit/Quora threads, interview notes, or PDFs.
            </p>

            <div className="sub-tabs">
              <button
                type="button"
                className={`sub-tab ${importTab === 'paste' ? 'active' : ''}`}
                onClick={() => setImportTab('paste')}
              >
                Paste feedback
              </button>
              <button
                type="button"
                className={`sub-tab ${importTab === 'upload' ? 'active' : ''}`}
                onClick={() => setImportTab('upload')}
              >
                Upload files (.txt / .pdf)
              </button>
            </div>

            <label>Source</label>
            <select value={customSource} onChange={(e) => setCustomSource(e.target.value)}>
              <option value="forum_youtube">YouTube Transcript / Comments</option>
              <option value="reddit">Reddit / Quora Thread</option>
              <option value="customer_interview">Customer Interview Notes</option>
              <option value="earnings_transcript">Earnings / Shareholder / News</option>
              <option value="social_media">Social Media (X / IG / WhatsApp)</option>
              <option value="trustpilot">Trustpilot / MouthShut Reviews</option>
              <option value="consumer_complaints">Consumer Complaint Forum</option>
            </select>
            <p className="helper" style={{ marginTop: '-4px' }}>
              {(SOURCE_CONFIG[customSource] || SOURCE_CONFIG.forum_youtube).tip}
            </p>

            {importTab === 'paste' ? (
              <>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '4px' }}>
                  <label style={{ margin: 0 }}>Paste feedback (1 per line, or separate with ---)</label>
                  {detectedPasteCount > 0 && (
                    <span style={{ fontSize: '12px', fontWeight: 600, color: '#0f766e' }}>
                      {detectedPasteCount} detected
                    </span>
                  )}
                </div>
                <textarea
                  rows={8}
                  style={{ flex: 1 }}
                  placeholder="Paste matching reviews or comments here..."
                  value={customBlob}
                  onChange={(e) => setCustomBlob(e.target.value)}
                />
                <div className="card-footer">
                  <button
                    className="btn"
                    onClick={handleAddCustom}
                    disabled={loading || !customBlob.trim()}
                  >
                    <FileText size={15} /> Add to Dataset
                  </button>
                  <button
                    type="button"
                    className="btn-link"
                    onClick={() =>
                      setCustomBlob((SOURCE_CONFIG[customSource] || SOURCE_CONFIG.forum_youtube).sample)
                    }
                    disabled={loading}
                  >
                    <Sparkles size={14} /> Try Sample Data
                  </button>
                </div>
              </>
            ) : (
              <div
                className={`dropzone ${isDragging ? 'dragging' : ''}`}
                onDragOver={(e) => {
                  e.preventDefault()
                  setIsDragging(true)
                }}
                onDragLeave={() => setIsDragging(false)}
                onDrop={async (e) => {
                  e.preventDefault()
                  setIsDragging(false)
                  await uploadFileObject(e.dataTransfer.files?.[0])
                }}
              >
                <strong style={{ color: '#0f172a' }}>Drag &amp; drop a .txt or .pdf file here</strong>
                <span className="helper" style={{ margin: 0 }}>
                  Long documents are automatically split into analyzable paragraphs.
                </span>
                <label className="btn btn-secondary" style={{ margin: 0, cursor: 'pointer' }}>
                  Browse Files
                  <input
                    type="file"
                    accept=".txt,.md,.csv,.pdf"
                    onChange={async (e) => {
                      await uploadFileObject(e.target.files?.[0])
                      e.target.value = ''
                    }}
                    style={{ display: 'none' }}
                  />
                </label>
              </div>
            )}
          </div>
        </div>
      )}

      {activeTab === 'opportunities' && summary && (
        <div
          ref={oppScrollRef}
          onScroll={(e) => setShowOppTop(e.currentTarget.scrollTop > 120)}
          className="tab-scroll-page"
          style={!askMinimized || drilldownDrawer ? { overflowY: 'hidden' } : undefined}
        >
          <div className="grid-4" style={{ gridTemplateColumns: 'repeat(5, minmax(0, 1fr))' }}>
            <div className="stat-card">
              <div className="stat-label">1. Ingested</div>
              <div className="stat-value">{analyzedMeta.ingested || summary.total_items}</div>
              <div className="stat-sub">
                {analyzedMeta.skippedContext > 0
                  ? `${analyzedMeta.skippedContext} News skipped`
                  : 'All records'}
              </div>
            </div>
            <div className="stat-card">
              <div className="stat-label">2. Analyzed</div>
              <div className="stat-value">{summary.total_items}</div>
              <div className="stat-sub">Customer feedback</div>
            </div>
            <div
              className="stat-card"
              style={{ cursor: 'pointer' }}
              onClick={() =>
                setDrilldownDrawer({
                  title: 'Filtered Service Failure Rants',
                  subtitle: 'Excluded so operational failures do not mask silent churn.',
                  records: (summary.excluded_records || []).filter((r) => r.bucket === 'Service Failure Rant'),
                })
              }
            >
              <div className="stat-label">3a. Failure Rants</div>
              <div className="stat-value">{summary.failure_rants_count}</div>
              <div className="stat-sub" style={{ color: '#0f766e' }}>View excluded →</div>
            </div>
            <div
              className="stat-card"
              style={{ cursor: 'pointer' }}
              onClick={() =>
                setDrilldownDrawer({
                  title: 'Out-of-Scope (Pricing / Discounts / Pro Ops)',
                  subtitle: 'Excluded per project constraints (no pricing/coupon/ops changes).',
                  records: (summary.excluded_records || []).filter((r) => r.bucket !== 'Service Failure Rant'),
                })
              }
            >
              <div className="stat-label">3b. Out-of-Scope</div>
              <div className="stat-value">{summary.out_of_scope_count}</div>
              <div className="stat-sub" style={{ color: '#0f766e' }}>View excluded →</div>
            </div>
            <div className="stat-card" style={{ borderColor: '#99f6e4', background: '#f0fdfa' }}>
              <div className="stat-label">4. Controllable</div>
              <div className="stat-value" style={{ color: '#0f766e' }}>
                {summary.controllable_non_failure_count}
              </div>
              <div className="stat-sub">
                {summary.failure_rants_count} + {summary.out_of_scope_count} + {summary.controllable_non_failure_count} = {summary.total_items}
              </div>
            </div>
          </div>

          <div className="card" style={{ overflow: 'visible' }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '8px', marginBottom: '6px' }}>
              <div>
                <h2>Customer-Side Opportunity Clusters (Bias-Corrected)</h2>
                <p className="helper" style={{ margin: 0 }}>
                  Excludes {summary.failure_rants_count} failure rants &amp; {summary.out_of_scope_count} pricing/ops items. Click "View" to inspect evidence.
                </p>
              </div>
              <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap' }}>
                <button
                  type="button"
                  className="btn btn-secondary"
                  disabled={analyzedItems.length === 0}
                  onClick={() => setAskMinimized(false)}
                >
                  <Sparkles size={14} /> Ask Your Data{askHistory.length ? ` (${askHistory.length})` : ''}
                </button>
                <button
                  type="button"
                  className="btn"
                  onClick={() => setActiveTab('bias')}
                >
                  Validate Findings →
                </button>
              </div>
            </div>
            <table>
              <thead>
                <tr>
                  <th>Theme</th>
                  <th style={{ width: '90px' }}>Type</th>
                  <th style={{ width: '64px' }}>Count</th>
                  <th style={{ width: '155px' }}>Evidence Strength</th>
                  <th style={{ width: '230px' }}>Repeat Growth Driver</th>
                  <th style={{ width: '130px' }}>Alternative Used</th>
                  <th style={{ width: '80px' }}>Evidence</th>
                </tr>
              </thead>
              <tbody>
                {summary.opportunity_clusters.map((c) => {
                  const leverInfo = formatLeverInfo(c.primary_lever)
                  return (
                    <tr key={c.theme}>
                      <td>
                        <strong>{c.theme}</strong>
                        {c.sample_quotes?.[0] && (
                          <div className="quote" style={{ marginTop: '4px' }}>"{c.sample_quotes[0]}"</div>
                        )}
                      </td>
                      <td>
                        <span className={`pill ${c.signal_type === 'Strength' ? 'green' : 'amber'}`}>
                          {c.signal_type === 'Strength' ? 'Strength' : 'Friction'}
                        </span>
                      </td>
                      <td><strong>{c.count}</strong></td>
                      <td>
                        {c.low_evidence ? (
                          <span
                            className="pill"
                            title="Fewer than 3 records — treat as directional signal, not a trend"
                          >
                            Early signal (&lt;3)
                          </span>
                        ) : (
                          <span className="pill green">{c.share_of_controllable_pct}% of signals</span>
                        )}
                      </td>
                      <td>
                        <div style={{ fontWeight: 500 }}>{leverInfo.title}</div>
                        {leverInfo.desc && <div className="helper" style={{ margin: 0 }}>{leverInfo.desc}</div>}
                      </td>
                      <td>{c.top_alternative}</td>
                      <td>
                        <button
                          type="button"
                          className="btn-link"
                          onClick={() =>
                            setDrilldownDrawer({
                              title: c.theme,
                              subtitle: `${c.count} record(s) · ${leverInfo.title}`,
                              records: c.records || [],
                            })
                          }
                        >
                          View ({c.count})
                        </button>
                      </td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </div>

          <div className="grid-2">
            <div className="card">
              <h3>Non-Failure Signals by Specific Category</h3>
              <p className="helper">Excludes generic "Multi-Category / General" so category patterns stand out.</p>
              <BarList data={summary.category_breakdown} />
            </div>
            <div className="card">
              <h3>External Alternatives Chosen Instead of UC</h3>
              <p className="helper">Based on {summary.alternatives_mentions_count || 0} explicit alternative mention(s).</p>
              <BarList data={summary.alternatives_breakdown} muted />
            </div>
          </div>
        </div>
      )}

      {!askMinimized && (
        <div className="drawer-backdrop" onClick={() => setAskMinimized(true)}>
          <div className="drawer" onClick={(e) => e.stopPropagation()}>
            <div className="drawer-header-sticky">
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '4px' }}>
                <h2 style={{ margin: 0, fontSize: '16px' }}>Ask Your Discovery Data ({analyzedItems.length})</h2>
                <button className="icon-btn" onClick={() => setAskMinimized(true)}>
                  <X size={18} />
                </button>
              </div>
              <p className="helper" style={{ margin: 0 }}>
                Ask any research question grounded in your analyzed customer feedback.
              </p>
            </div>

            <div style={{ display: 'flex', gap: '8px', marginBottom: '8px' }}>
              <input
                type="text"
                style={{ margin: 0, flex: 1 }}
                placeholder="Ask anything (e.g. What do customers do outside UC?)"
                value={askInput}
                onChange={(e) => setAskInput(e.target.value)}
                onKeyDown={(e) => e.key === 'Enter' && handleAskQuestion()}
              />
              <button
                type="button"
                className="btn"
                disabled={askLoading || !askInput.trim()}
                onClick={() => handleAskQuestion()}
              >
                <Sparkles size={14} /> {askLoading ? 'Thinking…' : 'Ask'}
              </button>
            </div>

            <div className="filter-pills" style={{ marginBottom: '12px' }}>
              {[
                'What do customers expect after booking?',
                'What do they do outside the app?',
                'What separates repeaters from churners?',
                'How does this vary by category & city?',
              ].map((chip) => (
                <button
                  key={chip}
                  type="button"
                  className="filter-pill"
                  disabled={askLoading}
                  onClick={() => handleAskQuestion(chip)}
                >
                  {chip}
                </button>
              ))}
            </div>

            {askHistory.length > 0 && (
              <div style={{ display: 'flex', flexDirection: 'column', gap: '8px', flex: 1, overflowY: 'auto' }}>
                {askHistory.length > 1 && (
                  <div style={{ display: 'flex', justifyContent: 'flex-end' }}>
                    <button
                      type="button"
                      className="btn-link"
                      style={{ color: '#be123c', padding: 0 }}
                      onClick={() => setAskHistory([])}
                    >
                      Clear all ({askHistory.length})
                    </button>
                  </div>
                )}
                {askHistory.map((item, idx) => (
                  <div key={idx} style={{ border: '1px solid #e2e8f0', borderRadius: '8px', padding: '10px', background: '#f8fafc' }}>
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: '8px', marginBottom: '4px' }}>
                      <div style={{ fontWeight: 600, fontSize: '13px' }}>Q: {item.question}</div>
                      <div style={{ display: 'inline-flex', gap: '4px', flexShrink: 0 }}>
                        <button
                          type="button"
                          className="icon-btn"
                          title="Copy answer"
                          onClick={() => {
                            const quotes = (item.sample_quotes || []).map((q) => `> "${q}"`).join('\n')
                            navigator.clipboard?.writeText(`Q: ${item.question}\n${item.answer}${quotes ? `\n${quotes}` : ''}`)
                            setCopiedIdx(idx)
                            setTimeout(() => setCopiedIdx(null), 1500)
                          }}
                        >
                          {copiedIdx === idx ? <Check size={13} style={{ color: '#0f766e' }} /> : <Copy size={13} />}
                        </button>
                        <button
                          type="button"
                          className="icon-btn"
                          title="Delete answer"
                          onClick={() => setAskHistory((prev) => prev.filter((_, i) => i !== idx))}
                        >
                          <Trash2 size={13} />
                        </button>
                      </div>
                    </div>
                    <p style={{ margin: '0 0 4px', fontSize: '13px', color: '#334155' }}>{item.answer}</p>
                    {(item.sample_quotes || []).map((q, qi) => (
                      <div key={qi} className="quote">"{q}"</div>
                    ))}
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      )}

      {showOppTop && activeTab === 'opportunities' && !drilldownDrawer && askMinimized && (
        <button
          type="button"
          className="back-to-top"
          onClick={() => oppScrollRef.current?.scrollTo({ top: 0, behavior: 'smooth' })}
        >
          <ArrowUp size={14} /> Top
        </button>
      )}

      {drilldownDrawer && (
        <div className="drawer-backdrop" onClick={() => { setDrilldownDrawer(null); setShowDrawerTop(false) }}>
          <div
            ref={drawerScrollRef}
            onScroll={(e) => setShowDrawerTop(e.currentTarget.scrollTop > 120)}
            className="drawer"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="drawer-header-sticky">
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '4px' }}>
                <h2 style={{ margin: 0, fontSize: '16px' }}>{drilldownDrawer.title}</h2>
                <button className="icon-btn" onClick={() => { setDrilldownDrawer(null); setShowDrawerTop(false) }}>
                  <X size={18} />
                </button>
              </div>
              <p className="helper" style={{ margin: 0 }}>{drilldownDrawer.subtitle}</p>
            </div>
            <div style={{ display: 'flex', flexDirection: 'column', gap: '10px' }}>
              {(drilldownDrawer.records || []).map((r) => (
                <div key={r.id} style={{ border: '1px solid #e2e8f0', borderRadius: '8px', padding: '10px', background: '#f8fafc', overflowWrap: 'anywhere' }}>
                  <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: '4px' }}>
                    <span className="pill">{formatSourceLabel(r.source)}</span>
                    {r.rating ? <span className="helper" style={{ margin: 0 }}>{r.rating}★</span> : null}
                  </div>
                  <p style={{ margin: '0 0 4px', fontSize: '13px' }}>{r.raw_text}</p>
                  {r.reason && (
                    <p className="helper" style={{ margin: 0, color: '#0f766e' }}>
                      AI note: {r.reason}
                    </p>
                  )}
                </div>
              ))}
            </div>
            {showDrawerTop && (
              <button
                type="button"
                className="back-to-top"
                onClick={() => drawerScrollRef.current?.scrollTo({ top: 0, behavior: 'smooth' })}
              >
                <ArrowUp size={14} /> Top
              </button>
            )}
          </div>
        </div>
      )}

      {activeTab === 'bias' && summary && (
        <div className="tab-scroll-page">
          <div className="grid-2">
            <div className="card">
              <span className="pill amber" style={{ alignSelf: 'flex-start', marginBottom: '6px' }}>
                Bias 1: Angry 1-Star Over-Representation
              </span>
              <p className="helper" style={{ margin: 0 }}>
                Play Store reviews are balanced across 1★–5★ ratings, and severe service-failure
                complaints are separated out so they don't drown out why <strong>satisfied</strong>{' '}
                customers fail to return.
              </p>
            </div>
            <div className="card">
              <span className="pill" style={{ alignSelf: 'flex-start', marginBottom: '6px' }}>
                Bias 2: Silent Churn Leaves No Trace
              </span>
              <p className="helper" style={{ margin: 0 }}>
                Silent churners rarely write app reviews. Indian city Reddit threads reveal how
                households handle cleaning, plumbing, and AC upkeep day-to-day.
              </p>
            </div>
          </div>

          {(() => {
            const rawPlain = mapLeverCountsToPlain(summary.raw_lever_counts)
            const correctedPlain = mapLeverCountsToPlain(summary.bias_corrected_lever_counts)
            const controllableOnly = Object.fromEntries(
              Object.entries(correctedPlain).filter(([k]) => !k.startsWith('Pricing / Ops'))
            )
            const excludedOut = correctedPlain['Pricing / Ops (Excluded)'] || 0
            const topDriver = Object.entries(controllableOnly).sort((a, b) => b[1] - a[1])[0]
            return (
              <>
                <div className="grid-3">
                  <div className="card">
                    <h3>Raw Public Corpus (Unfiltered)</h3>
                    <BarList data={rawPlain} muted />
                  </div>
                  <div className="card">
                    <h3>Bias-Corrected (Controllable Drivers)</h3>
                    <BarList data={controllableOnly} compareTo={rawPlain} />
                    {excludedOut > 0 && (
                      <p className="helper" style={{ margin: '6px 0 0' }}>
                        Excluded {excludedOut} non-failure Pricing / Ops item(s).
                      </p>
                    )}
                  </div>
                  <div className="card">
                    <h3>Repeat vs. Churn Breakdown</h3>
                    <BarList data={summary.repeat_behavior_breakdown} muted />
                  </div>
                </div>

                <div
                  className="card"
                  style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', gap: '16px', flexWrap: 'wrap', background: '#f8fafc' }}
                >
                  <p className="helper" style={{ margin: 0, maxWidth: '720px', color: '#334155' }}>
                    <strong>What changed after bias correction:</strong> Removing{' '}
                    {summary.failure_rants_count} severe failure rants and {summary.out_of_scope_count}{' '}
                    pricing/ops items leaves{' '}
                    <strong>{summary.controllable_non_failure_count} controllable signals</strong>
                    {topDriver ? (
                      <>
                        {' '}— led by <strong>{topDriver[0]} ({topDriver[1]})</strong>.
                      </>
                    ) : (
                      '.'
                    )}
                  </p>
                  <button
                    type="button"
                    className="btn btn-secondary"
                    onClick={() => setActiveTab('golden')}
                  >
                    Review golden dataset ({goldenItems.length} items) →
                  </button>
                </div>
              </>
            )
          })()}
        </div>
      )}

      {activeTab === 'golden' && (
        <div className="tab-scroll-page">
          <div className="card">
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '10px' }}>
              <div>
                <h2>AI Accuracy Check (20-Review Test)</h2>
                <p className="helper" style={{ margin: 0 }}>
                  Prove the AI is reliable: tick <strong>Failure?</strong> for angry service complaints, pick why in <strong>Your Tag (Reason)</strong>, then click <strong>Test AI Accuracy</strong>.
                </p>
              </div>
              <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap', alignItems: 'center' }}>
                {evalProgress ? (
                  <div style={{ display: 'inline-flex', gap: '8px', alignItems: 'center' }}>
                    <button className="btn" disabled>
                      ◌ Testing AI…
                    </button>
                    <button
                      type="button"
                      className="btn btn-secondary"
                      onClick={() => evalAbortCtrl?.abort()}
                    >
                      Cancel
                    </button>
                  </div>
                ) : (
                  <button
                    className="btn"
                    onClick={handleRunGoldenEval}
                    disabled={loading || goldenItems.length === 0}
                  >
                    <Play size={15} /> Test AI Accuracy
                  </button>
                )}
                <button className="btn btn-secondary" onClick={exportEvidenceLogMarkdown}>
                  <Download size={15} /> Download Evidence Report
                </button>
              </div>
            </div>
          </div>

          {goldenEval && (
            <div className="grid-4">
              <div className="stat-card">
                <div className="stat-label">Overall Agreement</div>
                <div className="stat-value" style={{ color: '#0f766e' }}>
                  {goldenEval.agreement_rates.overall_avg_pct}%
                </div>
                <div className="stat-sub">Across {goldenEval.total_evaluated} items</div>
              </div>
              <div className="stat-card">
                <div className="stat-label">Failure-Rant Filter</div>
                <div className="stat-value">{goldenEval.agreement_rates.failure_rant_filter_pct}%</div>
                <div className="stat-sub">Bias-filter accuracy</div>
              </div>
              <div className="stat-card">
                <div className="stat-label">Growth Driver Match</div>
                <div className="stat-value">{goldenEval.agreement_rates.metric_lever_pct}%</div>
                <div className="stat-sub">Need / Recall / Choice / Clarity</div>
              </div>
              <div className="stat-card">
                <div className="stat-label">Category Match</div>
                <div className="stat-value">
                  {goldenEval.agreement_rates.category_pct !== null
                    ? `${goldenEval.agreement_rates.category_pct}%`
                    : '—'}
                </div>
                <div className="stat-sub">
                  {goldenEval.agreement_rates.category_pct !== null
                    ? 'Service category accuracy'
                    : 'Only on pre-labelled set'}
                </div>
              </div>
            </div>
          )}

          <div className="card">
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '8px', marginBottom: '8px' }}>
              <div className="filter-pills">
                <button
                  type="button"
                  className={`filter-pill ${goldenSourceMode === 'starter' ? 'active' : ''}`}
                  onClick={handleSwitchToStarterGolden}
                >
                  Starter benchmark (20)
                </button>
                <button
                  type="button"
                  className={`filter-pill ${goldenSourceMode === 'live' ? 'active' : ''}`}
                  onClick={handleSampleGoldenFromLive}
                  disabled={loading || rawItems.filter((x) => x.source !== 'earnings_transcript').length < 20}
                  title={
                    rawItems.filter((x) => x.source !== 'earnings_transcript').length < 20
                      ? 'Collect at least 20 feedback records in Step 1 first'
                      : 'Test on 20 real records from your live dataset'
                  }
                >
                  From my live dataset (20)
                </button>
              </div>
              <label className="btn-link" style={{ margin: 0, cursor: 'pointer' }}>
                Upload JSON
                <input
                  type="file"
                  accept=".json"
                  style={{ display: 'none' }}
                  onChange={async (e) => {
                    const f = e.target.files?.[0]
                    if (!f) return
                    try {
                      const parsed = JSON.parse(await f.text())
                      if (!Array.isArray(parsed)) throw new Error('JSON must be an array')
                      setGoldenItems(parsed)
                      setGoldenSourceMode('custom')
                      setGoldenEval(null)
                    } catch (err) {
                      setError(`Invalid JSON: ${err.message}`)
                    } finally {
                      e.target.value = ''
                    }
                  }}
                />
              </label>
            </div>
            <div className="scroll-box">
              <table>
                <thead>
                  <tr>
                    <th style={{ width: '40px' }}>No.</th>
                    <th style={{ width: '95px' }}>Source</th>
                    <th>Customer Review / Post (click to expand)</th>
                    <th style={{ width: '72px' }}>Failure?</th>
                    <th style={{ width: '215px' }}>Your Tag (Reason)</th>
                    {goldenEval && <th style={{ width: '195px' }}>AI Tag (Reason)</th>}
                    {goldenEval && <th style={{ width: '88px' }}>Result</th>}
                  </tr>
                </thead>
                <tbody>
                  {goldenItems.map((g, idx) => {
                    const comp =
                      goldenEval?.comparisons?.find((c) => c.id === g.id) ||
                      goldenEval?.comparisons?.[idx]
                    const isExp = Boolean(expandedIds[g.id])
                    return (
                      <tr key={g.id}>
                        <td><strong>{idx + 1}</strong></td>
                        <td><span className="pill">{formatSourceLabel(g.source)}</span></td>
                        <td
                          style={{ cursor: 'pointer' }}
                          onClick={() =>
                            setExpandedIds((prev) => ({ ...prev, [g.id]: !prev[g.id] }))
                          }
                        >
                          <div className={isExp ? '' : 'clamp-2'}>{g.text}</div>
                        </td>
                        <td>
                          <input
                            type="checkbox"
                            title="Check if this is a severe service-failure complaint (late pro, damage, refund)"
                            checked={Boolean(g.human_is_failure_rant)}
                            onChange={(e) => {
                              const checked = e.target.checked
                              setGoldenItems((prev) =>
                                prev.map((item) =>
                                  item.id === g.id ? { ...item, human_is_failure_rant: checked } : item
                                )
                              )
                              setGoldenEval(null)
                            }}
                          />
                        </td>
                        <td>
                          <select
                            style={{ margin: 0, padding: '4px 6px', fontSize: '12px' }}
                            value={g.human_metric_lever}
                            onChange={(e) => {
                              const val = e.target.value
                              setGoldenItems((prev) =>
                                prev.map((item) =>
                                  item.id === g.id ? { ...item, human_metric_lever: val } : item
                                )
                              )
                              setGoldenEval(null)
                            }}
                          >
                            {LEVER_OPTIONS.map(([val, lbl]) => (
                              <option key={val} value={val}>{lbl}</option>
                            ))}
                          </select>
                        </td>
                        {goldenEval && (
                          <td>
                            {comp ? formatLeverInfo(comp.ai_metric_lever).title : '—'}
                          </td>
                        )}
                        {goldenEval && (
                          <td>
                            {comp ? (
                              comp.lever_match ? (
                                <span className="pill green">Match</span>
                              ) : (
                                <span className="pill red">Mismatch</span>
                              )
                            ) : (
                              '—'
                            )}
                          </td>
                        )}
                      </tr>
                    )
                  })}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}
    </div>
  )
}
