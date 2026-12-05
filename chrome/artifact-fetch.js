// Library artifact content fetcher (Step 3: Claude Docs, same-origin on claude.ai).
// Uses only claude.ai web-app endpoints with session cookies + X-Frame-CP: go.
// Never uses api.anthropic.com or external domains. Every failure falls back cleanly
// to the link with its reason recorded in _library_artifacts.md.

const _nodeUtils = (typeof collectArtifactRefs !== 'function' && typeof require === 'function')
  ? require('./utils.js')
  : null;

function _getUtilsFn(globalFn, name) {
  if (typeof globalFn === 'function') return globalFn;
  return _nodeUtils && typeof _nodeUtils[name] === 'function' ? _nodeUtils[name] : null;
}

function _getUtilsObj(globalObj, name) {
  if (globalObj && typeof globalObj === 'object') return globalObj;
  return _nodeUtils && _nodeUtils[name] && typeof _nodeUtils[name] === 'object' ? _nodeUtils[name] : null;
}

const FRAME_API_HEADERS = {
  'X-Frame-CP': 'go',
  'Accept': 'application/json',
};

const ARTIFACT_FETCH_TIMEOUT_MS = 15000;
const ARTIFACT_FETCH_CONCURRENCY = 2;

const DOCS_FORMAT_CONFIG = {
  markdown: { apiFormat: 'markdown', ext: '.md', binary: false },
  docx: { apiFormat: 'docx', ext: '.docx', binary: true },
  pdf: { apiFormat: 'pdf', ext: '.pdf', binary: true },
};

function _normalizeDocsFormat(format) {
  const key = typeof format === 'string' ? format.toLowerCase().trim() : 'markdown';
  return DOCS_FORMAT_CONFIG[key] ? key : 'markdown';
}

function _decodeBase64ToBytes(b64) {
  if (typeof b64 !== 'string' || !b64.length) {
    throw new Error('Empty export payload');
  }
  if (typeof atob === 'function') {
    const bin = atob(b64);
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    return bytes;
  }
  if (typeof Buffer !== 'undefined') {
    return new Uint8Array(Buffer.from(b64, 'base64'));
  }
  throw new Error('No base64 decoder available');
}

function _decodeBytesToUtf8(bytes) {
  if (typeof TextDecoder === 'function') {
    return new TextDecoder('utf-8').decode(bytes);
  }
  if (typeof Buffer !== 'undefined') {
    return Buffer.from(bytes).toString('utf8');
  }
  let out = '';
  for (let i = 0; i < bytes.length; i++) out += String.fromCharCode(bytes[i]);
  return out;
}

function _sanitizeArtifactFilename(rawName, ext, fallbackId) {
  let base = typeof rawName === 'string' ? rawName.trim() : '';
  if (ext && base.toLowerCase().endsWith(ext.toLowerCase())) {
    base = base.slice(0, -ext.length);
  }
  base = base
    .replace(/[<>:"/\\|?*\x00-\x1f]/g, '_')
    .replace(/\s+/g, ' ')
    .replace(/[. ]+$/g, '')
    .trim();
  if (!base) base = `artifact_${String(fallbackId || 'doc').slice(0, 8)}`;
  if (base.length > 100) base = base.slice(0, 100).replace(/[. ]+$/g, '').trim() || base.slice(0, 100);
  return `${base}${ext}`;
}

function _dedupeArtifactFilename(filename, usedNames) {
  if (!usedNames.has(filename)) {
    usedNames.add(filename);
    return filename;
  }
  const dot = filename.lastIndexOf('.');
  const base = dot > 0 ? filename.slice(0, dot) : filename;
  const ext = dot > 0 ? filename.slice(dot) : '';
  let counter = 1;
  let candidate = `${base}_${counter}${ext}`;
  while (usedNames.has(candidate)) {
    counter++;
    candidate = `${base}_${counter}${ext}`;
  }
  usedNames.add(candidate);
  return candidate;
}

function _formatHttpFailure(status) {
  if (status === 401) return 'Link only: fetch failed (401 unauthorized — sign in to claude.ai)';
  if (status === 403) return 'Link only: fetch failed (403 forbidden)';
  if (status === 404) return 'Link only: fetch failed (404 not found)';
  if (status === 429) return 'Link only: fetch failed (429 rate limited)';
  return `Link only: fetch failed (HTTP ${status})`;
}

async function _fetchWithTimeout(url, options, timeoutMs, fetchImpl) {
  const fn = fetchImpl || fetch;
  const controller = typeof AbortController === 'function' ? new AbortController() : null;
  let timer = null;
  const fetchOpts = controller ? { ...options, signal: controller.signal } : { ...options };
  if (controller && timeoutMs > 0) {
    timer = setTimeout(() => controller.abort(), timeoutMs);
  }
  try {
    return await fn(url, fetchOpts);
  } catch (err) {
    if (err && (err.name === 'AbortError' || /abort/i.test(err.message || ''))) {
      const timeoutErr = new Error('timeout');
      timeoutErr.code = 'TIMEOUT';
      throw timeoutErr;
    }
    throw err;
  } finally {
    if (timer) clearTimeout(timer);
  }
}

function _getExportCache(cache) {
  if (cache && typeof cache.get === 'function' && typeof cache.set === 'function') {
    return cache;
  }
  return new Map();
}

// Resolve a 22-char short viewer ID to its frame UUID via /api/frame/artifacts.
// Cached once per export in the shared cache Map.
async function _resolveShortIdToUuid(orgId, shortId, ctx) {
  if (!shortId) return null;
  const mapKey = `__shortIdMap__:${orgId}`;
  let shortMap = ctx.cache.get(mapKey);
  if (!shortMap) {
    // Store the in-flight promise so concurrent workers share one listing call.
    const promiseKey = `__shortIdMapPromise__:${orgId}`;
    let pending = ctx.cache.get(promiseKey);
    if (!pending) {
      const listUrl = `https://claude.ai/api/frame/artifacts?rel=all&empty=exclude&limit=500&org=${encodeURIComponent(orgId)}&sort=last_viewed`;
      pending = _fetchWithTimeout(
        listUrl,
        { method: 'GET', credentials: 'include', headers: FRAME_API_HEADERS },
        ctx.timeoutMs,
        ctx.fetchImpl
      ).then(async (res) => {
        const m = new Map();
        if (!res.ok) return m;
        const json = await res.json();
        const items = Array.isArray(json && json.artifacts) ? json.artifacts : [];
        for (const item of items) {
          if (!item || item.kind !== 'page' || !item.id) continue;
          const openUrl = typeof item.open_url === 'string' ? item.open_url : '';
          const match = openUrl.match(/\/artifact\/(?:[^/?#]*-)?([A-Za-z0-9]{22})(?:$|[/?#])/);
          if (match) m.set(match[1], String(item.id).toLowerCase());
        }
        return m;
      }).catch(() => new Map());
      ctx.cache.set(promiseKey, pending);
    }
    shortMap = await pending;
    ctx.cache.set(mapKey, shortMap);
    ctx.cache.delete(promiseKey);
  }
  return shortMap.get(shortId) || null;
}

// Fetch /api/frame/<UUID> metadata (cached per export by UUID).
async function _fetchFrameMetadata(orgId, uuid, ctx) {
  const metaKey = `meta:${orgId}:${uuid}`;
  if (ctx.cache.has(metaKey)) return ctx.cache.get(metaKey);

  const url = `https://claude.ai/api/frame/${encodeURIComponent(uuid)}?org=${encodeURIComponent(orgId)}&via=user_open&bk=initial&actor=id&vt=1&rw=1&signed_out_doc=1&last=docs`;
  const res = await _fetchWithTimeout(
    url,
    { method: 'GET', credentials: 'include', headers: FRAME_API_HEADERS },
    ctx.timeoutMs,
    ctx.fetchImpl
  );
  if (!res.ok) {
    const err = new Error(`HTTP ${res.status}`);
    err.status = res.status;
    throw err;
  }
  const meta = await res.json();
  ctx.cache.set(metaKey, meta);
  return meta;
}

// Resolve kind from frame metadata using utils.js classifyArtifactKind if available.
function _kindFromMetadata(meta, fallbackKind) {
  if (!meta || typeof meta !== 'object') return fallbackKind || 'unknown';
  const classifyFn = _getUtilsFn(typeof classifyArtifactKind === 'function' ? classifyArtifactKind : null, 'classifyArtifactKind');
  if (classifyFn) {
    const k = classifyFn(meta.viewerPath || '', meta);
    if (k && k !== 'unknown') return k;
  }
  const slug = typeof meta.typeSlug === 'string' ? meta.typeSlug.toLowerCase() : '';
  const typeMap = _getUtilsObj(typeof ARTIFACT_TYPE_SLUGS === 'object' ? ARTIFACT_TYPE_SLUGS : null, 'ARTIFACT_TYPE_SLUGS') || {
    'c8f0b311-af6a-4d22-a07b-61eb818fc35d': 'docs',
    '3e9dc3d6-8a10-4143-ac0b-5af4f2b03a61': 'slides',
    'c8d96734-5e32-4d19-8f44-7bfb7f01b7e0': 'sheets',
    'bcd2878f-a88d-4094-a616-8e39d8a5fd8a': 'design',
    '23336be2-ea67-47fa-abc1-ead8c645a326': 'design',
    'd72b990a-8f8a-4a2f-bfb6-004a47b7428a': 'design',
    '7dfcf06e-b15d-4b48-aeaf-1d6edfc6d7a0': 'data',
    'b4ef24ed-f310-48cd-8ab3-011fe096f376': 'whiteboard',
  };
  if (slug && typeMap[slug]) return typeMap[slug];
  const title = typeof meta.typeTitle === 'string' ? meta.typeTitle.toLowerCase() : '';
  if (title.includes('doc')) return 'docs';
  if (title.includes('slide')) return 'slides';
  if (title.includes('sheet')) return 'sheets';
  if (title.includes('design')) return 'design';
  if (title.includes('data')) return 'data';
  if (title.includes('whiteboard')) return 'whiteboard';
  return fallbackKind || 'unknown';
}

// Handler: Claude Docs (server-side MCP export on claude.ai, no new permissions).
async function _fetchDocsArtifact(orgId, ref, meta, ctx) {
  const uuid = ref.slug;
  const formatKey = _normalizeDocsFormat(ctx.docsFormat);
  const fmtCfg = DOCS_FORMAT_CONFIG[formatKey];
  const version = (meta && (meta.ver || meta.live)) || ref.version || '';
  const contentKey = `docs:${uuid}@${version}:${formatKey}:${ref.fileId || ''}`;

  if (ctx.cache.has(contentKey)) {
    return ctx.cache.get(contentKey);
  }

  const mcpToken = meta && meta.capabilities && meta.capabilities.mcp && meta.capabilities.mcp.token;
  if (!mcpToken) {
    return { ok: false, status: 'Link only: Docs export unavailable (no MCP token)' };
  }

  const input = {
    container: { kind: 'project', id: uuid },
    format: fmtCfg.apiFormat,
  };
  if (ref.fileId) input.file = ref.fileId;

  const url = `https://claude.ai/api/frame/mcp/call?org=${encodeURIComponent(orgId)}`;
  const res = await _fetchWithTimeout(
    url,
    {
      method: 'POST',
      credentials: 'include',
      headers: {
        ...FRAME_API_HEADERS,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        slug: uuid,
        server: 'Claude Docs',
        tool: 'export',
        input,
        mcpToken,
      }),
    },
    ctx.timeoutMs,
    ctx.fetchImpl
  );

  if (!res.ok) {
    return { ok: false, status: _formatHttpFailure(res.status) };
  }

  const envelope = await res.json();
  const textBlock = envelope && envelope.result && Array.isArray(envelope.result.content)
    ? envelope.result.content.find(c => c && c.type === 'text' && typeof c.text === 'string')
    : null;
  if (!textBlock) {
    return { ok: false, status: 'Link only: Docs export returned empty response' };
  }

  let payload;
  try {
    payload = JSON.parse(textBlock.text);
  } catch (e) {
    return { ok: false, status: 'Link only: Docs export returned invalid JSON' };
  }

  if (payload.verdict && payload.verdict !== 'allow') {
    const reason = payload.reason || payload.message || payload.verdict;
    return { ok: false, status: `Link only: Docs export denied (${reason})` };
  }

  const data = payload.data;
  if (!data || typeof data.bytes_b64 !== 'string' || !data.bytes_b64) {
    return { ok: false, status: 'Link only: Docs export missing file content' };
  }

  const bytes = _decodeBase64ToBytes(data.bytes_b64);
  const content = fmtCfg.binary ? bytes : _decodeBytesToUtf8(bytes);
  const suggestedName = _sanitizeArtifactFilename(
    data.name || (meta && meta.title) || ref.title,
    fmtCfg.ext,
    uuid
  );

  const result = {
    ok: true,
    filename: suggestedName,
    content,
    mime: data.mime || (formatKey === 'markdown' ? 'text/markdown' : 'application/octet-stream'),
    version,
  };
  ctx.cache.set(contentKey, result);
  return result;
}

// Per-kind content handlers. Steps 4 & 5 register slides/design/sheets/etc. here.
const ARTIFACT_CONTENT_HANDLERS = {
  docs: _fetchDocsArtifact,
};

async function _runWithConcurrency(items, limit, worker) {
  const results = new Array(items.length);
  let nextIndex = 0;
  const workerCount = Math.min(Math.max(1, limit), items.length);
  const runners = [];
  for (let w = 0; w < workerCount; w++) {
    runners.push((async () => {
      while (nextIndex < items.length) {
        const idx = nextIndex++;
        results[idx] = await worker(items[idx], idx);
      }
    })());
  }
  await Promise.all(runners);
  return results;
}

// Resolve a list of library artifact refs for a conversation.
// Returns { refs: updatedRefs[], files: [{ filename, content, refId }] }.
// Never throws — any per-artifact error degrades cleanly to a link-only status.
async function resolveArtifactRefs(orgId, refs, opts = {}) {
  const list = Array.isArray(refs) ? refs.map(r => ({ ...r })) : [];
  if (list.length === 0) return { refs: [], files: [] };

  const fetchEnabled = opts.fetchLibraryArtifacts !== false;
  if (!fetchEnabled) {
    for (const ref of list) {
      ref.status = 'Link only: fetching disabled in settings';
    }
    return { refs: list, files: [] };
  }

  if (!orgId) {
    for (const ref of list) {
      ref.status = 'Link only: missing Organization ID';
    }
    return { refs: list, files: [] };
  }

  const ctx = {
    docsFormat: _normalizeDocsFormat(opts.docsFormat || opts.docsExportFormat),
    timeoutMs: typeof opts.timeoutMs === 'number' ? opts.timeoutMs : ARTIFACT_FETCH_TIMEOUT_MS,
    concurrency: typeof opts.concurrency === 'number' ? opts.concurrency : ARTIFACT_FETCH_CONCURRENCY,
    cache: _getExportCache(opts.cache),
    fetchImpl: opts.fetchImpl || null,
  };

  const usedNames = new Set(opts.usedFilenames instanceof Set ? opts.usedFilenames : []);
  const kindLabels = _getUtilsObj(typeof ARTIFACT_KIND_LABELS === 'object' ? ARTIFACT_KIND_LABELS : null, 'ARTIFACT_KIND_LABELS') || {
    docs: 'Docs', slides: 'Slides', design: 'Design', sheets: 'Sheets', data: 'Data',
    whiteboard: 'Whiteboard', motion: 'Motion', page: 'Page', unknown: 'Unknown',
  };

  const perRefOutcomes = await _runWithConcurrency(list, ctx.concurrency, async (ref) => {
    try {
      // Skip metadata fetch when we already know this kind isn't supported yet.
      if (ref.kind && ref.kind !== 'unknown' && ref.kind !== 'page' && !ARTIFACT_CONTENT_HANDLERS[ref.kind]) {
        const label = kindLabels[ref.kind] || ref.kind;
        ref.status = `Link only: ${label} content export not supported yet`;
        return null;
      }

      // Resolve shortId → UUID if needed.
      if (!ref.slug && ref.shortId) {
        const resolvedUuid = await _resolveShortIdToUuid(orgId, ref.shortId, ctx);
        if (resolvedUuid) ref.slug = resolvedUuid;
      }

      if (!ref.slug) {
        ref.status = 'Link only: could not resolve artifact ID';
        return null;
      }

      // Fetch /api/frame/<UUID> metadata to confirm type, version, and MCP token.
      const meta = await _fetchFrameMetadata(orgId, ref.slug, ctx);
      const resolvedKind = _kindFromMetadata(meta, ref.kind);
      if (resolvedKind && resolvedKind !== 'unknown') ref.kind = resolvedKind;
      if (meta && (meta.ver || meta.live)) ref.version = meta.ver || meta.live;
      if (meta && typeof meta.title === 'string' && meta.title.trim() && (!ref.title || /^Artifact /.test(ref.title))) {
        ref.title = meta.title.trim();
      }

      const handler = ARTIFACT_CONTENT_HANDLERS[ref.kind];
      if (!handler) {
        const label = kindLabels[ref.kind] || kindLabels.unknown;
        ref.status = `Link only: ${label} content export not supported yet`;
        return null;
      }

      const outcome = await handler(orgId, ref, meta, ctx);
      if (!outcome || !outcome.ok) {
        ref.status = (outcome && outcome.status) || 'Link only: content export failed';
        return null;
      }

      return { ref, outcome };
    } catch (err) {
      if (err && err.code === 'TIMEOUT') {
        ref.status = `Link only: fetch timed out (${Math.round(ctx.timeoutMs / 1000)}s)`;
      } else if (err && typeof err.status === 'number') {
        ref.status = _formatHttpFailure(err.status);
      } else {
        ref.status = `Link only: fetch error (${(err && err.message) || 'unknown error'})`;
      }
      return null;
    }
  });

  // Assign unique filenames deterministically in artifact order.
  const files = [];
  for (const item of perRefOutcomes) {
    if (!item) continue;
    const { ref, outcome } = item;
    const filename = _dedupeArtifactFilename(outcome.filename, usedNames);
    ref.status = `Exported (${filename})`;
    files.push({
      filename,
      content: outcome.content,
      refId: ref.id,
    });
  }

  return { refs: list, files };
}

// High-level helper matching the async addConversationFilesToFolder pattern.
// Takes the synchronous output of extractArtifactFiles(data, artifactFormat),
// fetches supported library artifacts (Docs), appends downloaded files, and
// updates _library_artifacts.md with live status + resolved types.
async function resolveLibraryArtifactsForConversation(orgId, convData, artifactFiles, opts = {}) {
  if (!Array.isArray(artifactFiles) || artifactFiles.length === 0) return artifactFiles;
  const collectFn = _getUtilsFn(typeof collectArtifactRefs === 'function' ? collectArtifactRefs : null, 'collectArtifactRefs');
  const manifestFn = _getUtilsFn(typeof buildLibraryArtifactsManifest === 'function' ? buildLibraryArtifactsManifest : null, 'buildLibraryArtifactsManifest');
  if (!collectFn || !manifestFn) {
    return artifactFiles;
  }

  const refs = collectFn(convData);
  if (refs.length === 0) return artifactFiles;

  const usedFilenames = new Set(artifactFiles.map(f => f.filename));
  const { refs: resolvedRefs, files: fetchedFiles } = await resolveArtifactRefs(orgId, refs, {
    ...opts,
    usedFilenames,
  });

  // Update the manifest entry in place (last _library_artifacts*.md produced by extractArtifactFiles).
  const updated = artifactFiles.slice();
  for (let i = updated.length - 1; i >= 0; i--) {
    if (/^_library_artifacts(?:_\d+)?\.md$/.test(updated[i].filename)) {
      updated[i] = {
        ...updated[i],
        content: manifestFn(resolvedRefs, convData),
      };
      break;
    }
  }

  for (const file of fetchedFiles) {
    updated.push({
      filename: file.filename,
      content: file.content,
    });
  }

  return updated;
}

// Expose for Node/Vitest unit testing; ignored in browser extension context.
if (typeof module !== 'undefined' && module.exports) {
  module.exports = {
    FRAME_API_HEADERS,
    ARTIFACT_FETCH_TIMEOUT_MS,
    ARTIFACT_FETCH_CONCURRENCY,
    DOCS_FORMAT_CONFIG,
    ARTIFACT_CONTENT_HANDLERS,
    _normalizeDocsFormat,
    _decodeBase64ToBytes,
    _decodeBytesToUtf8,
    _sanitizeArtifactFilename,
    _dedupeArtifactFilename,
    resolveArtifactRefs,
    resolveLibraryArtifactsForConversation,
  };
}
