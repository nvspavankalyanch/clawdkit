// Shared utility functions for ClawdKit

// Helper function to reconstruct the current branch from the message tree
function getCurrentBranch(data) {
  if (!data.chat_messages || !data.current_leaf_message_uuid) {
    return [];
  }
  
  // Create a map of UUID to message for quick lookup
  const messageMap = new Map();
  data.chat_messages.forEach(msg => {
    messageMap.set(msg.uuid, msg);
  });
  
  // Trace back from the current leaf to the root
  const branch = [];
  let currentUuid = data.current_leaf_message_uuid;
  const visited = new Set();

  while (currentUuid && messageMap.has(currentUuid)) {
    if (visited.has(currentUuid)) break; // cycle guard
    visited.add(currentUuid);
    const message = messageMap.get(currentUuid);
    branch.unshift(message); // Add to beginning to maintain order
    currentUuid = message.parent_message_uuid;

    // Stop if we hit the root (parent UUID that doesn't exist in our messages)
    if (!messageMap.has(currentUuid)) {
      break;
    }
  }
  
  return branch;
}

// Convert to markdown format
function convertToMarkdown(data, includeMetadata, conversationId = null, includeArtifacts = true, includeThinking = true) {
  console.log('🔧 convertToMarkdown - conversationId:', conversationId, 'includeArtifacts:', includeArtifacts, 'includeThinking:', includeThinking);
  let markdown = `# ${data.name || 'Untitled Conversation'}\n\n`;

  if (includeMetadata) {
    markdown += `**Created:** ${new Date(data.created_at).toLocaleString()}\n`;
    markdown += `**Updated:** ${new Date(data.updated_at).toLocaleString()}\n`;
    markdown += `**Exported:** ${new Date().toLocaleString()}\n`;
    markdown += `**Model:** ${data.model}\n`;
    if (conversationId) {
      markdown += `**Link:** [https://claude.ai/chat/${conversationId}](https://claude.ai/chat/${conversationId})\n`;
    }
    if (data.truncated !== undefined) {
      markdown += `**Truncated:** ${data.truncated}\n`;
    }
    markdown += `\n---\n\n`;
  }

  // Get only the current branch messages
  const branchMessages = getCurrentBranch(data);
  const libraryRefsByMessage = _artifactRefsByMessage(data, includeArtifacts);

  for (const message of branchMessages) {
    const sender = message.sender === 'human' ? '## User' : '## Claude';
    markdown += `${sender}\n`;

    if (includeMetadata && message.created_at) {
      markdown += `**${new Date(message.created_at).toISOString()}**\n`;
    }
    markdown += `\n`;

    // Extract artifacts from the entire message (handles both old and new formats)
    const messageArtifacts = includeArtifacts ? extractArtifactsFromMessage(message) : [];
    if (messageArtifacts.length > 0) {
      console.log('📦 Found', messageArtifacts.length, 'artifact(s) in message:', messageArtifacts.map(a => a.title));
    }

    // Render message text (excluding tool_use and artifact tags)
    if (message.content) {
      for (const content of message.content) {
        // Handle thinking blocks (extended thinking)
        if (content.type === 'thinking' && content.thinking && includeThinking) {
          markdown += `### Thinking\n\`\`\`\`\n${content.thinking}\n\`\`\`\`\n\n`;
        }
        // Handle regular text content (skip tool_use, we handle artifacts separately)
        else if (content.type === 'text' && content.text) {
          // Remove old-format artifact tags from text
          let textWithoutArtifacts = content.text.replace(/<antArtifact[^>]*>[\s\S]*?<\/antArtifact>/g, '').trim();
          if (textWithoutArtifacts) {
            markdown += `${textWithoutArtifacts}\n\n`;
          }
        }
      }
    } else if (message.text) {
      // Handle old format - remove artifact tags from text
      let textWithoutArtifacts = message.text.replace(/<antArtifact[^>]*>[\s\S]*?<\/antArtifact>/g, '').trim();
      if (textWithoutArtifacts) {
        markdown += `${textWithoutArtifacts}\n\n`;
      }
    }

    // Handle attachments (file uploads and pasted content)
    if (message.attachments && message.attachments.length > 0) {
      for (const attachment of message.attachments) {
        if (attachment.file_name) {
          // File attachment — show file metadata + extracted content if present
          let header = `### Attachment: ${attachment.file_name}`;
          const meta = [];
          if (attachment.file_size) {
            meta.push(`${(attachment.file_size / 1024).toFixed(1)} KB`);
          }
          if (attachment.file_type) {
            meta.push(attachment.file_type);
          }
          if (meta.length > 0) {
            header += ` _(${meta.join(', ')})_`;
          }
          markdown += `${header}\n`;
          if (attachment.extracted_content) {
            markdown += `\`\`\`\`\n${attachment.extracted_content}\n\`\`\`\`\n\n`;
          } else {
            markdown += `\n`;
          }
        } else if (attachment.extracted_content) {
          // Pasted content (no file_name) — legacy label
          markdown += `### Pasted\n\`\`\`\`\n${attachment.extracted_content}\n\`\`\`\`\n\n`;
        }
      }
    }

    // Render all artifacts found in the message
    for (const artifact of messageArtifacts) {
      // Inline visuals: embed the raw SVG/HTML so Obsidian/Typora render it.
      if (artifact.type === 'visual') {
        markdown += `#### 📊 Visual: ${artifact.title}\n\n`;
        markdown += `${artifact.content}\n\n`;
        continue;
      }

      markdown += `#### 📦 Artifact: ${artifact.title}\n`;
      markdown += `**Type:** ${artifact.type} | **Language:** ${artifact.language}\n\n`;

      if (artifact.type === 'code' || isProgrammingLanguage(artifact.language)) {
        markdown += `\`\`\`${artifact.language}\n${artifact.content}\n\`\`\`\n\n`;
      } else {
        markdown += `${artifact.content}\n\n`;
      }
    }

    // Library artifacts linked from this message
    for (const ref of libraryRefsByMessage.get(message.uuid) || []) {
      markdown += _artifactLinkMarkdown(ref);
    }
  }

  return markdown;
}

// Convert to plain text
function convertToText(data, includeMetadata, includeArtifacts = true, includeThinking = true) {
  let text = '';

  // Add metadata header if requested
  if (includeMetadata) {
    text += `${data.name || 'Untitled Conversation'}\n`;
    text += `Created: ${new Date(data.created_at).toLocaleString()}\n`;
    text += `Updated: ${new Date(data.updated_at).toLocaleString()}\n`;
    text += `Model: ${data.model}\n\n`;
    text += '---\n\n';
  }

  // Get only the current branch messages
  const branchMessages = getCurrentBranch(data);
  const libraryRefsByMessage = _artifactRefsByMessage(data, includeArtifacts);

  branchMessages.forEach((message) => {
    // Extract artifacts from the entire message (handles both old and new formats)
    const artifacts = includeArtifacts ? extractArtifactsFromMessage(message) : [];

    // Get the message text (excluding artifacts)
    let messageText = '';
    let thinkingText = '';
    if (message.content) {
      for (const content of message.content) {
        // Handle thinking blocks
        if (content.type === 'thinking' && content.thinking && includeThinking) {
          const summary = (content.summaries && content.summaries.length > 0
            ? content.summaries[content.summaries.length - 1].summary
            : null) ?? 'Thought process';
          thinkingText += `[Thinking: ${summary}]\n${content.thinking}\n[End Thinking]\n\n`;
        }
        // Only include text content, skip tool_use
        else if (content.type === 'text' && content.text) {
          // Remove old-format artifact tags
          messageText += content.text.replace(/<antArtifact[^>]*>[\s\S]*?<\/antArtifact>/g, '').trim() + ' ';
        }
      }
    } else if (message.text) {
      // Handle old format - remove artifact tags
      messageText = message.text.replace(/<antArtifact[^>]*>[\s\S]*?<\/antArtifact>/g, '').trim();
    }

    messageText = messageText.trim();

    // Use full label for all messages
    let senderLabel;
    if (message.sender === 'human') {
      senderLabel = 'User';
    } else {
      senderLabel = 'Claude';
    }

    // Add thinking text if present
    if (thinkingText) {
      text += thinkingText;
    }

    text += `${senderLabel}: ${messageText}\n`;

    // Add artifacts if present
    if (artifacts.length > 0) {
      for (const artifact of artifacts) {
        const label = artifact.type === 'visual' ? 'Visual' : 'Artifact';
        text += `\n[${label}: ${artifact.title} (${artifact.language})]\n`;
        text += `${artifact.content}\n`;
        text += `[End ${label}]\n`;
      }
    }

    // Library artifacts linked from this message
    for (const ref of libraryRefsByMessage.get(message.uuid) || []) {
      text += _artifactLinkText(ref);
    }

    // Add pasted content if present
    if (message.attachments && message.attachments.length > 0) {
      for (const attachment of message.attachments) {
        if (attachment.extracted_content) {
          const size = attachment.file_size ? ` (${attachment.file_size} bytes)` : '';
          text += `\n[Pasted content${size}]\n`;
          text += `${attachment.extracted_content}\n`;
          text += `[End Pasted content]\n`;
        }
      }
    }

    text += `\n`;
  });

  return text.trim();
}

// ============================================================================
// PDF / HTML Export
// ============================================================================

// Internal: escape HTML entities.
function _htmlEsc(s) {
  return String(s)
    .replace(/&/g, '&amp;').replace(/</g, '&lt;')
    .replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

// Internal: apply inline Markdown → HTML to an already-HTML-escaped string.
// Handles inline code, bold+italic, bold, italic, links, and strikethrough.
function _inlineHtml(s) {
  s = s.replace(/`([^`\n]+)`/g, '<code>$1</code>');
  s = s.replace(/\*\*\*([^*]+)\*\*\*/g, '<strong><em>$1</em></strong>');
  s = s.replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>');
  s = s.replace(/\*([^*\n]+)\*/g, '<em>$1</em>');
  s = s.replace(/\[([^\]]+)\]\(([^)]+)\)/g, '<a href="$2">$1</a>');
  s = s.replace(/~~([^~]+)~~/g, '<s>$1</s>');
  return s;
}

// Internal: convert Markdown to HTML for use in the PDF output.
// Line-by-line block parser: headings, lists, blockquotes, tables, HR, code
// fences, and paragraphs. Inline transforms (bold, italic, links, etc.) are
// applied per block via _inlineHtml. Covers the patterns Claude actually uses.
function _mdToHtml(text) {
  if (!text) return '';
  const codes = [];
  // Extract fenced code blocks first so their content is never re-processed.
  let s = text
    .replace(/```(\w*)\n([\s\S]*?)```/g, (_, lang, c) => { codes.push(_htmlEsc(c)); return `\x01${codes.length - 1}`; })
    .replace(/```([\s\S]*?)```/g,         (_, c)       => { codes.push(_htmlEsc(c)); return `\x01${codes.length - 1}`; });

  const lines = s.split('\n');
  const blocks = [];
  const paraBuf = [];
  let i = 0;

  const flush = () => { if (paraBuf.length) { blocks.push({ type: 'para', lines: paraBuf.splice(0) }); } };

  while (i < lines.length) {
    const raw = lines[i];
    // Standalone code-block placeholder
    if (/^\x01\d+$/.test(raw.trim())) {
      flush(); blocks.push({ type: 'code', idx: +raw.trim().slice(1) }); i++; continue;
    }
    // Blank line → paragraph break
    if (!raw.trim()) { flush(); i++; continue; }
    // Heading: # → h2, ## → h3, ###/#### → h4 (h1 is reserved for the doc title)
    const hm = raw.match(/^(#{1,4})\s+(.*)/);
    if (hm) { flush(); blocks.push({ type: 'h', level: Math.min(hm[1].length + 1, 4), text: hm[2] }); i++; continue; }
    // HR
    if (/^[-*_]{3,}\s*$/.test(raw.trim())) { flush(); blocks.push({ type: 'hr' }); i++; continue; }
    // Blockquote
    if (/^> ?/.test(raw)) {
      flush();
      const bq = [];
      while (i < lines.length && /^> ?/.test(lines[i])) { bq.push(lines[i].replace(/^> ?/, '')); i++; }
      blocks.push({ type: 'bq', lines: bq }); continue;
    }
    // Unordered list
    if (/^[ \t]*[-*] /.test(raw)) {
      flush();
      const items = [];
      while (i < lines.length && /^[ \t]*[-*] /.test(lines[i])) { items.push(lines[i].replace(/^[ \t]*[-*] /, '')); i++; }
      blocks.push({ type: 'ul', items }); continue;
    }
    // Ordered list
    if (/^[ \t]*\d+\. /.test(raw)) {
      flush();
      const items = [];
      while (i < lines.length && /^[ \t]*\d+\. /.test(lines[i])) { items.push(lines[i].replace(/^[ \t]*\d+\. /, '')); i++; }
      blocks.push({ type: 'ol', items }); continue;
    }
    // Table (header row followed immediately by a separator row)
    if (/^\s*\|/.test(raw) && i + 1 < lines.length && /^\s*\|[\s\-:|]+\|/.test(lines[i + 1])) {
      flush();
      const rows = [];
      while (i < lines.length && /^\s*\|/.test(lines[i])) { rows.push(lines[i]); i++; }
      blocks.push({ type: 'table', rows }); continue;
    }
    paraBuf.push(raw); i++;
  }
  flush();

  // HTML-escape a text fragment and apply inline transforms.
  const esc = t => _inlineHtml(_htmlEsc(t));
  // For a line that may contain \x01N placeholders mid-text, escape each non-placeholder part.
  const escLine = line => line.split(/(\x01\d+)/).map(p => /^\x01\d+$/.test(p) ? p : _inlineHtml(_htmlEsc(p))).join('');

  const out = blocks.map(b => {
    if (b.type === 'code')  return `<pre><code>${codes[b.idx]}</code></pre>`;
    if (b.type === 'hr')    return '<hr>';
    if (b.type === 'h')     return `<h${b.level}>${esc(b.text)}</h${b.level}>`;
    if (b.type === 'bq')    return `<blockquote>${b.lines.map(escLine).join('<br>')}</blockquote>`;
    if (b.type === 'ul')    return `<ul>${b.items.map(it => `<li>${esc(it)}</li>`).join('')}</ul>`;
    if (b.type === 'ol')    return `<ol>${b.items.map(it => `<li>${esc(it)}</li>`).join('')}</ol>`;
    if (b.type === 'table') {
      const rows = b.rows.map(r => r.trim().replace(/^\||\|$/g, '').split('|').map(c => c.trim()));
      return '<table>' + rows.map((cells, ri) => {
        if (ri === 1) return ''; // separator row
        const tag = ri === 0 ? 'th' : 'td';
        return '<tr>' + cells.map(c => `<${tag}>${esc(c)}</${tag}>`).join('') + '</tr>';
      }).join('') + '</table>';
    }
    return `<p>${b.lines.map(escLine).join('<br>')}</p>`;
  }).join('');

  // Restore any code placeholders that survived into non-code blocks (edge case).
  return out.replace(/\x01(\d+)/g, (_, idx) => `<pre><code>${codes[+idx]}</code></pre>`);
}

// CSS for the generated print HTML — embedded so the file is self-contained.
const _PDF_CSS = `
*,*::before,*::after{box-sizing:border-box;margin:0;padding:0}
:root{
  --bg:#fefefe;--text:#1c1a17;--muted:#72685e;--border:#e4ded5;
  --code-bg:#f4f1eb;--accent:#c2603d;--accent2:#9d4c2e;
}
/* Theme is baked in via <html data-theme="..."> because Chrome's print engine
   forces prefers-color-scheme to light — a dark media query never matches in the
   print preview, so attribute selectors are the only way a dark PDF can render. */
:root[data-theme="dark"]{
  color-scheme:dark;
  --bg:#1a1713;--text:#e8e2d8;--muted:#9a9080;--border:#302822;
  --code-bg:#252018;--accent:#d77a52;--accent2:#e89068;
}
@media(prefers-color-scheme:dark){
  :root:not([data-theme="light"]){
    --bg:#1a1713;--text:#e8e2d8;--muted:#9a9080;--border:#302822;
    --code-bg:#252018;--accent:#d77a52;--accent2:#e89068;
  }
}
html{background:var(--bg);}
body{
  background:var(--bg);color:var(--text);
  font-family:Georgia,'Times New Roman',serif;
  font-size:14px;line-height:1.78;
  max-width:820px;margin:0 auto;padding:0;
}
.print-bar{
  position:sticky;top:0;background:var(--bg);
  border-bottom:1px solid var(--border);
  padding:11px 32px;display:flex;align-items:center;gap:14px;
  font-family:system-ui,sans-serif;font-size:13px;z-index:100;
}
.print-bar button{
  padding:7px 16px;background:var(--accent);color:#fff;
  border:none;border-radius:8px;cursor:pointer;
  font-weight:600;font-size:13px;font-family:inherit;
  transition:background .15s;
}
.print-bar button:hover{background:var(--accent2);}
.print-bar .hint{color:var(--muted);font-size:12px;}
.conversation{padding:36px 32px 60px;}
h1{font-size:26px;font-weight:700;letter-spacing:-.02em;margin-bottom:6px;}
.meta{
  font-family:system-ui,sans-serif;font-size:12px;color:var(--muted);
  display:flex;gap:8px;flex-wrap:wrap;align-items:center;margin-bottom:38px;
}
.meta a{color:var(--muted);text-decoration:underline;}
.sep{opacity:.35;}
.message{padding:22px 0;border-top:1px solid var(--border);}
.label{
  font-family:system-ui,sans-serif;font-size:10.5px;font-weight:700;
  letter-spacing:.1em;text-transform:uppercase;color:var(--muted);margin-bottom:10px;
}
.label-claude{color:var(--accent);}
.text-content p{margin-top:.72em;}
.text-content p:first-child{margin-top:0;}
pre{
  background:var(--code-bg);border-radius:7px;padding:14px 16px;
  margin:12px 0;font-size:12.5px;line-height:1.55;
  white-space:pre-wrap;word-break:break-word;overflow-x:auto;
}
code{
  font-family:'Courier New',Courier,monospace;font-size:12.5px;
  background:var(--code-bg);padding:1px 5px;border-radius:3px;
}
pre code{background:none;padding:0;font-size:inherit;}
.thinking{
  margin:12px 0;padding:12px 16px;
  border-left:3px solid var(--border);color:var(--muted);
}
.thinking-label{
  font-family:system-ui,sans-serif;font-size:10px;font-weight:700;
  text-transform:uppercase;letter-spacing:.08em;margin-bottom:6px;
}
.attachment{
  margin:12px 0;padding:10px 14px;background:var(--code-bg);
  border-radius:7px;font-family:system-ui,sans-serif;font-size:12.5px;
}
.att-name{font-weight:600;}
.att-meta{color:var(--muted);margin-left:8px;font-size:11px;}
.att-content{margin-top:8px;}
.artifact{
  margin:16px 0;border:1px solid var(--border);
  border-radius:9px;overflow:hidden;
}
.artifact-hd{
  padding:9px 14px;background:var(--code-bg);
  font-family:system-ui,sans-serif;font-size:11.5px;font-weight:600;
  border-bottom:1px solid var(--border);
}
.artifact-lang{font-weight:400;opacity:.65;}
.artifact pre{border-radius:0;margin:0;}
.visual{margin:16px 0;border:1px solid var(--border);border-radius:9px;overflow:hidden;break-inside:avoid;}
.visual-frame{display:block;width:100%;border:0;background:#FAF9F5;}
.text-content h2{font-size:20px;font-weight:700;letter-spacing:-.01em;margin:1.1em 0 .35em;}
.text-content h3{font-size:17px;font-weight:600;margin:1em 0 .3em;}
.text-content h4{font-size:15px;font-weight:600;margin:.9em 0 .25em;}
.text-content ul,.text-content ol{margin:.6em 0 .6em 1.5em;padding:0;}
.text-content li{margin:.2em 0;line-height:1.7;}
.text-content blockquote{margin:.7em 0;padding:.5em .9em;border-left:3px solid var(--accent);color:var(--muted);font-style:italic;}
.text-content hr{border:none;border-top:1px solid var(--border);margin:1.2em 0;}
.text-content table{border-collapse:collapse;width:100%;margin:.8em 0;font-size:13px;}
.text-content th,.text-content td{border:1px solid var(--border);padding:6px 10px;text-align:left;}
.text-content th{background:var(--code-bg);font-weight:600;}
.text-content a{color:var(--accent);text-decoration:underline;}
.text-content s{opacity:.6;}
/* Zero the browser page margins so the themed background bleeds to the sheet
   edge (otherwise dark pages get a mismatched frame from the default white/dark
   margin band). Text spacing is handled by .conversation padding instead. */
@page{margin:0;}
@media print{
  /* Render backgrounds/borders exactly so code blocks and shaded UI survive
     into the PDF. Colors follow the user's active theme (dark or light) rather
     than being overridden — so dark-mode users get a dark PDF, light-mode users
     get a light PDF. Messages are allowed to break across pages so a very long
     response doesn't push everything to page 2, leaving page 1 blank. */
  *,*::before,*::after{-webkit-print-color-adjust:exact!important;print-color-adjust:exact!important;}
  html,body{background:var(--bg)!important;}
  .print-bar{display:none!important;}
  body{max-width:100%;font-size:11pt;}
  .conversation{padding:16mm 18mm;}
  pre{font-size:9pt;white-space:pre-wrap;word-break:break-word;}
  a{color:inherit!important;text-decoration:none;}
}
`.trim();

// Stylesheet for Claude's inline visuals (visualize:show_widget). The widget
// markup references claude.ai's host CSS — pre-built SVG classes (t/ts/th,
// box/arr/leader, c-{ramp} color classes) and --color-* variables — none of
// which exist outside claude.ai. Reconstructed here from the visualize tool's
// own design-system spec, pinned to the light-mode palette so visuals always
// look like they do in Claude chat regardless of the export theme.
// Ramp stops: [50 fill, 600 stroke/subtitle, 800 title]
const _VISUAL_RAMPS = {
  purple: ['#EEEDFE', '#534AB7', '#3C3489'],
  teal:   ['#E1F5EE', '#0F6E56', '#085041'],
  coral:  ['#FAECE7', '#993C1D', '#712B13'],
  pink:   ['#FBEAF0', '#993556', '#72243E'],
  gray:   ['#F1EFE8', '#5F5E5A', '#444441'],
  blue:   ['#E6F1FB', '#185FA5', '#0C447C'],
  green:  ['#EAF3DE', '#3B6D11', '#27500A'],
  amber:  ['#FAEEDA', '#854F0B', '#633806'],
  red:    ['#FCEBEB', '#A32D2D', '#791F1F'],
};

const _VISUAL_CSS = `
svg,:root{
  --color-background-primary:#FFFFFF;--color-background-secondary:#F5F4EF;--color-background-tertiary:#F0EEE5;
  --color-background-info:#E6F1FB;--color-background-danger:#FCEBEB;--color-background-success:#EAF3DE;--color-background-warning:#FAEEDA;
  --color-text-primary:#1A1915;--color-text-secondary:#5F5E5A;--color-text-tertiary:#888780;
  --color-text-info:#0C447C;--color-text-danger:#791F1F;--color-text-success:#27500A;--color-text-warning:#633806;
  --color-border-primary:rgba(26,25,21,.4);--color-border-secondary:rgba(26,25,21,.3);--color-border-tertiary:rgba(26,25,21,.15);
  --color-border-info:#378ADD;--color-border-danger:#E24B4A;--color-border-success:#97C459;--color-border-warning:#EF9F27;
  --font-sans:system-ui,-apple-system,'Segoe UI',sans-serif;--font-serif:Georgia,serif;--font-mono:ui-monospace,monospace;
  --border-radius-md:8px;--border-radius-lg:12px;--border-radius-xl:16px;
  --p:#1A1915;--s:#5F5E5A;--t:rgba(26,25,21,.15);--bg2:#F5F4EF;--b:rgba(26,25,21,.3);
}
svg text{font-family:var(--font-sans);}
svg .t{font-size:14px;font-weight:400;fill:#1A1915;}
svg .ts{font-size:12px;font-weight:400;fill:#5F5E5A;}
svg .th{font-size:14px;font-weight:500;fill:#1A1915;}
svg .box{fill:#F5F4EF;stroke:rgba(26,25,21,.3);}
svg .arr{stroke:rgba(26,25,21,.3);stroke-width:1.5;fill:none;}
svg .leader{stroke:rgba(26,25,21,.15);stroke-width:.5;stroke-dasharray:4 3;fill:none;}
` + Object.entries(_VISUAL_RAMPS).map(([name, [fill, stroke, title]]) => `
g.c-${name}>rect,g.c-${name}>circle,g.c-${name}>ellipse,rect.c-${name},circle.c-${name},ellipse.c-${name}{fill:${fill};stroke:${stroke};}
g.c-${name}>text.th,g.c-${name}>text.t,g.c-${name}>.th,g.c-${name}>.t{fill:${title};}
g.c-${name}>text.ts,g.c-${name}>.ts{fill:${stroke};}`).join('') + `
`;

// Bake the host stylesheet into a standalone SVG so it renders correctly
// outside claude.ai (PDF iframe, exported .svg files, Obsidian embeds).
function _styleSvgVisual(code) {
  if (code.includes(_VISUAL_CSS)) return code;
  // Widgets are authored as HTML fragments where the SVG namespace is implied;
  // a standalone .svg file needs it explicitly or browsers render raw XML.
  return code.replace(/(<svg\b[^>]*?)(\s*\/?>)/i, (m, open, close) =>
    `${/\bxmlns\s*=/.test(open) ? open : open + ' xmlns="http://www.w3.org/2000/svg"'}${close}<style>${_VISUAL_CSS}</style>`);
}

// Render an inline visual (visualize:show_widget SVG/HTML) for the PDF page.
// The markup comes from conversation data, so it is untrusted — it is embedded
// in a fully sandboxed iframe (no scripts, opaque origin) rather than inlined,
// because the browse-page print tab shares the extension's origin.
function _visualHtml(art) {
  const code = art.content;
  let sizing = 'height:480px;';
  const vb = code.match(/viewBox\s*=\s*["']\s*[\d.+-]+[\s,]+[\d.+-]+[\s,]+([\d.+-]+)[\s,]+([\d.+-]+)/i);
  if (vb && +vb[1] > 0 && +vb[2] > 0) sizing = `aspect-ratio:${+vb[1]}/${+vb[2]};height:auto;`;
  // Fixed light claude.ai-style canvas regardless of export theme — visuals
  // are designed against Claude chat's palette, not the PDF's.
  const doc = `<!DOCTYPE html><html><head><meta charset="utf-8"><style>html,body{margin:0;padding:8px;background:#FAF9F5;color:#1A1915;font-family:system-ui,sans-serif}svg{display:block;width:100%;height:auto}${_VISUAL_CSS}</style></head><body>${code}</body></html>`;
  return `<div class="visual"><div class="artifact-hd">📊 ${_htmlEsc(art.title)}<span class="artifact-lang"> · visual</span></div><iframe class="visual-frame" sandbox style="${sizing}" srcdoc="${_htmlEsc(doc)}"></iframe></div>`;
}

// Generate a self-contained, print-ready HTML document for a single conversation.
// Opening the returned HTML in a browser tab and clicking "Print" produces a clean PDF.
function convertToHTML(data, conversationId, options) {
  const includeArtifacts = !options || options.includeArtifacts !== false;
  const includeThinking  = !options || options.includeThinking  !== false;
  const theme = options && (options.theme === 'dark' || options.theme === 'light') ? options.theme : '';

  const title   = data.name || 'Untitled Conversation';
  const model   = typeof formatModelName === 'function' ? formatModelName(data.model || inferModel(data)) : (data.model || '');
  const created = data.created_at
    ? new Date(data.created_at).toLocaleDateString(undefined, { year: 'numeric', month: 'long', day: 'numeric' })
    : '';
  const link = conversationId ? `https://claude.ai/chat/${conversationId}` : '';

  const branch = getCurrentBranch(data);
  const libraryRefsByMessage = _artifactRefsByMessage(data, includeArtifacts);
  let messagesHtml = '';

  for (const message of branch) {
    const isHuman  = message.sender === 'human';
    const label    = isHuman ? 'User' : 'Claude';
    let contentHtml = '';

    // Text blocks
    if (message.content) {
      for (const c of message.content) {
        if (c.type === 'thinking' && c.thinking && includeThinking) {
          contentHtml += `<div class="thinking"><div class="thinking-label">Thinking</div>${_htmlEsc(c.thinking)}</div>`;
        } else if (c.type === 'text' && c.text) {
          const cleaned = c.text.replace(/<antArtifact[^>]*>[\s\S]*?<\/antArtifact>/g, '').trim();
          if (cleaned) contentHtml += `<div class="text-content">${_mdToHtml(cleaned)}</div>`;
        }
      }
    } else if (message.text) {
      const cleaned = message.text.replace(/<antArtifact[^>]*>[\s\S]*?<\/antArtifact>/g, '').trim();
      if (cleaned) contentHtml += `<div class="text-content">${_mdToHtml(cleaned)}</div>`;
    }

    // Attachments
    if (message.attachments) {
      for (const att of message.attachments) {
        if (att.file_name) {
          const meta = [att.file_type, att.file_size ? `${(att.file_size / 1024).toFixed(1)} KB` : ''].filter(Boolean).join(' · ');
          contentHtml += `<div class="attachment"><span class="att-name">${_htmlEsc(att.file_name)}</span>${meta ? `<span class="att-meta">${_htmlEsc(meta)}</span>` : ''}${att.extracted_content ? `<pre class="att-content">${_htmlEsc(att.extracted_content)}</pre>` : ''}</div>`;
        } else if (att.extracted_content) {
          contentHtml += `<div class="attachment"><span class="att-name">Pasted content</span><pre class="att-content">${_htmlEsc(att.extracted_content)}</pre></div>`;
        }
      }
    }

    // Artifacts (and inline visuals)
    if (includeArtifacts) {
      const artifacts = typeof extractArtifactsFromMessage === 'function' ? extractArtifactsFromMessage(message) : [];
      for (const art of artifacts) {
        if (art.type === 'visual') {
          contentHtml += _visualHtml(art);
          continue;
        }
        contentHtml += `<div class="artifact"><div class="artifact-hd">📦 ${_htmlEsc(art.title)}<span class="artifact-lang"> · ${_htmlEsc(art.language || art.type || '')}</span></div><pre><code>${_htmlEsc(art.content)}</code></pre></div>`;
      }
      // Library artifacts linked from this message
      for (const ref of libraryRefsByMessage.get(message.uuid) || []) {
        contentHtml += _artifactLinkHtml(ref);
      }
    }

    messagesHtml += `<div class="message message-${isHuman ? 'user' : 'claude'}"><div class="label label-${isHuman ? 'user' : 'claude'}">${label}</div><div class="content">${contentHtml}</div></div>`;
  }

  const metaParts = [
    created && `<span>${_htmlEsc(created)}</span>`,
    model   && `<span>${_htmlEsc(model)}</span>`,
    link    && `<a href="${_htmlEsc(link)}" target="_blank">Open in Claude</a>`,
  ].filter(Boolean).join('<span class="sep"> · </span>');

  return `<!DOCTYPE html>
<html lang="en"${theme ? ` data-theme="${theme}"` : ''}>
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>${_htmlEsc(title)}</title>
<style>${_PDF_CSS}</style>
</head>
<body>
<div class="print-bar">
  <button id="cc-print-btn">Print / Save as PDF</button>
  <span class="hint">In the print dialog, choose <strong>Save as PDF</strong> as the destination.</span>
</div>
<div class="conversation">
  <h1>${_htmlEsc(title)}</h1>
  <div class="meta">${metaParts}</div>
  <div class="messages">${messagesHtml}</div>
</div>
</body>
</html>`;
}

// Open a print-ready HTML document in a new tab for a single conversation.
// Used by browse.js (and any other non-content-script context). Throws if
// window.open is blocked. Returns { filename } on success.
function exportConversationToPdf(data, conversationId, options) {
  const html = convertToHTML(data, conversationId, options);
  const win = window.open('about:blank', '_blank');
  if (!win) throw new Error('PDF preview was blocked. Allow popups for this page and try again.');
  win.document.open();
  win.document.write(html);
  win.document.close();
  // Wire the print button from the opener context — about:blank may inherit CSP from the opener.
  const printBtn = win.document.getElementById('cc-print-btn');
  if (printBtn) printBtn.addEventListener('click', () => win.print());
  win.focus();
  const safeTitle = (options && options.filename) || data.name || conversationId || 'conversation';
  return { filename: `${safeTitle}.pdf` };
}

// Convert to Obsidian-compatible Markdown: standard Markdown body with YAML frontmatter.
// Reuses convertToMarkdown() for the body — metadata header is omitted since frontmatter covers it.
function convertToObsidian(data, conversationId, options = {}) {
  const model = data.model || inferModel(data);
  const date = new Date(data.created_at).toISOString().split('T')[0];
  const title = (data.name || 'Untitled Conversation').replace(/"/g, '\\"');
  const frontmatter = [
    '---',
    `title: "${title}"`,
    `date: ${date}`,
    `model: ${model}`,
    `source: https://claude.ai/chat/${conversationId || ''}`,
    `tags: []`,
    '---',
    ''
  ].join('\n');
  const includeArtifacts = options.includeArtifacts !== false;
  const includeThinking = options.includeThinking !== false;
  return frontmatter + convertToMarkdown(data, false, conversationId, includeArtifacts, includeThinking);
}

// Build a filename for an Obsidian export using a template string.
// Supported tokens: {{date}} (YYYY-MM-DD from created_at), {{title}} (sanitized name).
// Default template: '{{date}}-{{title}}'
function obsidianFilename(data, template) {
  const t = (template && template.trim()) ? template.trim() : '{{date}}-{{title}}';
  const date = new Date(data.created_at).toISOString().split('T')[0];
  const raw = data.name || 'Untitled Conversation';
  const title = raw.replace(/[<>:"/\\|?*\n\r]/g, '_').replace(/\s+/g, ' ').trim();
  return t
    .replace(/\{\{date\}\}/g, date)
    .replace(/\{\{title\}\}/g, title)
    .replace(/\.md$/i, '') + '.md';
}

// Download file utility
function downloadFile(content, filename, type = 'application/json') {
  const blob = new Blob([content], { type });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}

// ============================================================================
// Artifact Extraction Functions
// ============================================================================

// Extract artifacts from message content (supports both old and new formats)
function extractArtifactsFromMessage(message) {
  const artifacts = [];

  // Check if message has content array (new format)
  if (message.content && Array.isArray(message.content)) {
    for (const content of message.content) {
      // NEW FORMAT: tool_use with display_content.
      // Allowlist real file/artifact producers:
      //   - `artifacts` — legacy artifacts tool (still used when
      //     `enabled_artifacts_attachments` is true)
      //   - `create_file` — skills-runner MCP tool that replaced artifacts
      //     when `enabled_artifacts_attachments` is false. Same json_block
      //     display_content shape (language / code / filename).
      // bash, web_search, repl, view, list_directory, etc. are filtered out.
      if (content.type === 'tool_use' &&
          (content.name === 'artifacts' || content.name === 'create_file') &&
          content.display_content) {
        const displayContent = content.display_content;

        // Check for code_block format (newer artifact format)
        if (displayContent.type === 'code_block' && displayContent.code) {
          const language = displayContent.language || 'txt';
          const code = displayContent.code || '';
          const filename = displayContent.filename || 'artifact';

          // Extract title from filename (remove path and extension)
          const title = filename.split('/').pop().replace(/\.[^.]+$/, '');

          artifacts.push({
            title: title || 'Untitled',
            language: language,
            type: isProgrammingLanguage(language) ? 'code' : 'document',
            identifier: null,
            content: code.trim(),
          });
        }
        // Check for json_block format (older artifact format)
        else if (displayContent.type === 'json_block' && displayContent.json_block) {
          try {
            const artifactData = JSON.parse(displayContent.json_block);

            // Only treat as artifact if it has a filename (real artifacts, not tool uses like bash)
            if (artifactData.filename) {
              // Extract artifact details
              const language = artifactData.language || 'txt';
              const code = artifactData.code || '';
              const filename = artifactData.filename;

              // Extract title from filename (remove path and extension)
              const title = filename.split('/').pop().replace(/\.[^.]+$/, '');

              artifacts.push({
                title: title || 'Untitled',
                language: language,
                type: isProgrammingLanguage(language) ? 'code' : 'document',
                identifier: null,
                content: code.trim(),
              });
            }
          } catch (e) {
            // JSON parse failed, skip this artifact
            console.warn('Failed to parse artifact json_block:', e);
          }
        }
      }

      // Analysis Tool / Computer Use create_file: output via input.path + input.file_text
      // (distinct from the skills-runner create_file that uses display_content, handled
      // above — skip when display_content exists or the artifact would be duplicated)
      if (content.type === 'tool_use' && content.name === 'create_file' && content.input && !content.display_content) {
        const path = content.input.path || '';
        const fileText = content.input.file_text || '';
        if (path && fileText) {
          const filename = path.split('/').pop() || 'artifact';
          const extMatch = filename.match(/\.([^.]+)$/);
          const ext = extMatch ? extMatch[1].toLowerCase() : 'txt';
          const title = filename.replace(/\.[^.]+$/, '') || 'artifact';
          const extToLang = {
            md: 'markdown', txt: 'text', js: 'javascript', ts: 'typescript',
            py: 'python', rb: 'ruby', sh: 'bash', kt: 'kotlin',
            cs: 'csharp', rs: 'rust', tex: 'latex', mmd: 'mermaid',
          };
          const language = extToLang[ext] || ext;
          artifacts.push({
            title,
            language,
            type: isProgrammingLanguage(language) ? 'code' : 'document',
            identifier: null,
            content: fileText.trim(),
          });
        }
      }

      // Claude's inline visuals ("custom visuals in chat"): visualize:show_widget
      // carries the rendered SVG/HTML markup in input.widget_code.
      // visualize:read_me is just the tool loading its instructions — the
      // widget_code guard skips it.
      if (content.type === 'tool_use' && content.name === 'visualize:show_widget' &&
          content.input && content.input.widget_code) {
        const code = String(content.input.widget_code).trim();
        const isSvg = /^<svg[\s>]/i.test(code);
        artifacts.push({
          title: content.input.title || 'visual',
          language: isSvg ? 'svg' : 'html',
          type: 'visual',
          identifier: null,
          content: isSvg ? _styleSvgVisual(code) : code,
        });
      }

      // OLD FORMAT: Check text content for <antArtifact> tags
      if (content.text) {
        const textArtifacts = extractArtifactsFromText(content.text);
        artifacts.push(...textArtifacts);
      }
    }
  }

  // Fallback: Check message.text directly (older format)
  if (message.text) {
    const textArtifacts = extractArtifactsFromText(message.text);
    artifacts.push(...textArtifacts);
  }

  return artifacts;
}

// Extract artifacts from text using regex (OLD FORMAT: <antArtifact> tags)
function extractArtifactsFromText(text) {
  const artifactRegex = /<antArtifact[^>]*>([\s\S]*?)<\/antArtifact>/g;
  const artifacts = [];
  let match;

  while ((match = artifactRegex.exec(text)) !== null) {
    const fullTag = match[0];
    const content = match[1];

    // Extract attributes - handle both old and new formats
    const titleMatch = fullTag.match(/title="([^"]*)"/);
    const typeMatch = fullTag.match(/type="([^"]*)"/);
    const languageMatch = fullTag.match(/language="([^"]*)"/);
    const identifierMatch = fullTag.match(/identifier="([^"]*)"/);

    // Determine the artifact type and language
    let artifactType = 'text';
    let language = 'txt';

    if (typeMatch) {
      const type = typeMatch[1];
      // Map type to language/format
      if (type === 'text/html') {
        language = 'html';
        artifactType = 'code';
      } else if (type === 'text/markdown') {
        language = 'markdown';
        artifactType = 'document';
      } else if (type === 'application/vnd.ant.code') {
        language = languageMatch ? languageMatch[1] : 'txt';
        artifactType = 'code';
      } else if (type === 'text/css') {
        language = 'css';
        artifactType = 'code';
      } else if (type === 'application/vnd.ant.mermaid') {
        language = 'mermaid';
        artifactType = 'document';
      } else if (type === 'application/vnd.ant.react') {
        language = 'jsx';
        artifactType = 'code';
      } else if (type === 'image/svg+xml') {
        language = 'svg';
        artifactType = 'code';
      }
    } else if (languageMatch) {
      // Old format - just language attribute
      language = languageMatch[1];
      artifactType = 'code';
    }

    artifacts.push({
      title: titleMatch ? titleMatch[1] : 'Untitled',
      language: language,
      type: artifactType,
      identifier: identifierMatch ? identifierMatch[1] : null,
      content: content.trim(),
    });
  }

  return artifacts;
}

// Legacy function name for backward compatibility
function extractArtifacts(text) {
  return extractArtifactsFromText(text);
}

// Get file extension from language
function getFileExtension(language) {
  const languageToExt = {
    javascript: '.js',
    html: '.html',
    css: '.css',
    python: '.py',
    java: '.java',
    c: '.c',
    cpp: '.cpp',
    'c++': '.cpp',
    ruby: '.rb',
    php: '.php',
    swift: '.swift',
    go: '.go',
    rust: '.rs',
    typescript: '.ts',
    tsx: '.tsx',
    jsx: '.jsx',
    shell: '.sh',
    bash: '.sh',
    sql: '.sql',
    kotlin: '.kt',
    scala: '.scala',
    r: '.r',
    matlab: '.m',
    json: '.json',
    xml: '.xml',
    yaml: '.yaml',
    yml: '.yml',
    markdown: '.md',
    md: '.md',
    text: '.txt',
    txt: '.txt',
    latex: '.tex',
    tex: '.tex',
    bibtex: '.bib',
    bib: '.bib',
    mermaid: '.mmd',
    svg: '.svg',
    csv: '.csv',
    toml: '.toml',
    ini: '.ini',
    perl: '.pl',
    lua: '.lua',
    dart: '.dart',
    elixir: '.ex',
    erlang: '.erl',
    haskell: '.hs',
    clojure: '.clj',
    fsharp: '.fs',
    'f#': '.fs',
    'c#': '.cs',
    csharp: '.cs',
    'objective-c': '.m',
    ocaml: '.ml',
    scheme: '.scm',
    lisp: '.lisp',
    fortran: '.f90',
    assembly: '.asm',
    asm: '.asm',
    scss: '.scss',
    sass: '.sass',
    less: '.less',
    stylus: '.styl',
    dockerfile: '.dockerfile',
    makefile: '.mk',
    gradle: '.gradle',
    groovy: '.groovy',
  };
  return languageToExt[language.toLowerCase()] || '.txt';
}

// Check if a language is a programming language (should be saved in original format only)
function isProgrammingLanguage(language) {
  const programmingLanguages = [
    'javascript', 'typescript', 'python', 'java', 'c', 'cpp', 'c++', 'ruby', 'php',
    'swift', 'go', 'rust', 'jsx', 'tsx', 'shell', 'bash', 'sql', 'kotlin', 'scala',
    'r', 'perl', 'lua', 'dart', 'elixir', 'erlang', 'haskell', 'clojure', 'fsharp',
    'f#', 'c#', 'csharp', 'objective-c', 'ocaml', 'scheme', 'lisp', 'fortran',
    'assembly', 'asm', 'groovy', 'html', 'css', 'scss', 'sass', 'less', 'stylus'
  ];
  return programmingLanguages.includes(language.toLowerCase());
}

// Convert artifact content and filename based on selected format
function convertArtifactFormat(content, language, baseFilename, format) {
  // Get original extension
  const originalExtension = getFileExtension(language);

  // Keep code files and non-markdown files in original format
  if (isProgrammingLanguage(language) || originalExtension !== '.md') {
    return {
      filename: `${baseFilename}${originalExtension}`,
      content: content
    };
  }

  // For markdown documents, convert based on selected format
  switch (format) {
    case 'markdown':
    case 'original':
      // Keep as markdown
      return {
        filename: `${baseFilename}.md`,
        content: content
      };

    case 'text':
      // Convert to plain text (remove markdown formatting)
      let plainText = content;

      // Remove code blocks
      plainText = plainText.replace(/```[\s\S]*?```/g, (match) => {
        // Extract just the code content without backticks and language
        return match.replace(/```\w*\n?/, '').replace(/\n?```$/, '');
      });

      // Remove inline code
      plainText = plainText.replace(/`([^`]+)`/g, '$1');

      // Remove bold/italic
      plainText = plainText.replace(/\*\*([^*]+)\*\*/g, '$1');
      plainText = plainText.replace(/\*([^*]+)\*/g, '$1');
      plainText = plainText.replace(/__([^_]+)__/g, '$1');
      plainText = plainText.replace(/_([^_]+)_/g, '$1');

      // Remove headers (replace with just the text)
      plainText = plainText.replace(/^#{1,6}\s+(.+)$/gm, '$1');

      // Remove links but keep text
      plainText = plainText.replace(/\[([^\]]+)\]\([^\)]+\)/g, '$1');

      // Remove images
      plainText = plainText.replace(/!\[([^\]]*)\]\([^\)]+\)/g, '');

      // Remove horizontal rules
      plainText = plainText.replace(/^[-*_]{3,}$/gm, '');

      // Clean up excessive newlines
      plainText = plainText.replace(/\n{3,}/g, '\n\n');

      return {
        filename: `${baseFilename}.txt`,
        content: plainText.trim()
      };

    case 'json':
      // Convert to JSON format
      const jsonData = {
        title: baseFilename,
        language: language,
        content: content,
        format: 'markdown'
      };

      return {
        filename: `${baseFilename}.json`,
        content: JSON.stringify(jsonData, null, 2)
      };

    default:
      // Default to original format
      return {
        filename: `${baseFilename}${originalExtension}`,
        content: content
      };
  }
}

// Extract all artifacts from a conversation into separate files
function extractArtifactFiles(data, artifactFormat = 'original') {
  const artifactFiles = [];
  const usedFilenames = new Set();

  // Get only the current branch messages
  const branchMessages = getCurrentBranch(data);

  for (const message of branchMessages) {
    const artifacts = extractArtifactsFromMessage(message);

    for (const artifact of artifacts) {
      // Generate filename from title and language
      let baseFilename = artifact.title || 'artifact';
      // Sanitize filename (remove invalid characters)
      baseFilename = baseFilename.replace(/[<>:"/\\|?*]/g, '_');

      // Convert artifact based on selected format
      const converted = convertArtifactFormat(
        artifact.content,
        artifact.language,
        baseFilename,
        artifactFormat
      );

      let filename = converted.filename;

      // Inline visuals get their own subfolder; JSZip treats the path
      // separator as a nested folder at every assembly site.
      if (artifact.type === 'visual') filename = `visuals/${filename}`;

      // Handle duplicate filenames
      let counter = 1;
      const extensionMatch = filename.match(/(\.[^.]+)$/);
      const extension = extensionMatch ? extensionMatch[1] : '';
      const nameWithoutExt = extension ? filename.slice(0, -extension.length) : filename;

      while (usedFilenames.has(filename)) {
        filename = `${nameWithoutExt}_${counter}${extension}`;
        counter++;
      }

      usedFilenames.add(filename);

      artifactFiles.push({
        filename: filename,
        content: converted.content
      });
    }
  }

  // Library artifacts (linked, not embedded): list them in one manifest so
  // the export never drops them silently, and so callers count the chat as
  // having artifacts.
  const libraryRefs = collectArtifactRefs(data);
  if (libraryRefs.length > 0) {
    let filename = '_library_artifacts.md';
    let counter = 1;
    while (usedFilenames.has(filename)) {
      filename = `_library_artifacts_${counter}.md`;
      counter++;
    }
    usedFilenames.add(filename);
    artifactFiles.push({
      filename,
      content: buildLibraryArtifactsManifest(libraryRefs, data)
    });
  }

  return artifactFiles;
}

// ============================================================================
// Library artifact references (claude.ai/artifacts, since Sep 2026)
// ============================================================================
// New chat artifacts (Docs, Slides, Design, Sheets, Data, Whiteboards, Motion)
// are saved to the user's artifacts library; the conversation JSON only links
// to them. These helpers find those links so exports can list them instead of
// silently dropping them. Fetching their content is not implemented yet.

// claude.ai/artifact/<id> or claude.ai/code/artifact/<id>, optionally with a
// title prefix ("my-doc-<id>"). The id is 22 alphanumerics or a UUID. The
// lookahead rejects partial matches of longer ids. Requiring "claude.ai/"
// right after the scheme rules out lookalike hosts such as claude.ai.example.com.
const ARTIFACT_LINK_RE = /https:\/\/claude\.ai\/(code\/)?artifact\/(?:[^\/\s"'`()<>\[\]\\|]*-)?([A-Za-z0-9]{22}|[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12})(?![A-Za-z0-9-])/;

// Tool calls whose output the legacy extractor already exports in full.
const _LEGACY_ARTIFACT_TOOLS = new Set(['artifacts', 'create_file', 'visualize:show_widget']);

const ARTIFACT_KIND_LABELS = {
  docs: 'Docs', slides: 'Slides', design: 'Design', sheets: 'Sheets', data: 'Data',
  whiteboard: 'Whiteboard', motion: 'Motion', page: 'Page', unknown: 'Unknown',
};

// Core library artifact type UUIDs from /api/frame/types (live-verified Dec 2026).
// These identify artifact *types* (e.g. Artifact tool_result's structured_content.type.url),
// never user artifacts themselves.
const ARTIFACT_TYPE_SLUGS = {
  'c8f0b311-af6a-4d22-a07b-61eb818fc35d': 'docs',
  '3e9dc3d6-8a10-4143-ac0b-5af4f2b03a61': 'slides',
  'c8d96734-5e32-4d19-8f44-7bfb7f01b7e0': 'sheets',
  'bcd2878f-a88d-4094-a616-8e39d8a5fd8a': 'design',
  '23336be2-ea67-47fa-abc1-ead8c645a326': 'design', // Design System
  'd72b990a-8f8a-4a2f-bfb6-004a47b7428a': 'design', // Migrated Design
  '7dfcf06e-b15d-4b48-aeaf-1d6edfc6d7a0': 'data',
  'b4ef24ed-f310-48cd-8ab3-011fe096f376': 'whiteboard',
};

const _UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const _UUID_ANYWHERE_RE = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i;

function _normalizeUuid(val) {
  if (typeof val !== 'string') return null;
  const trimmed = val.trim();
  return _UUID_RE.test(trimmed) ? trimmed.toLowerCase() : null;
}

function _extractUuidFromUrl(url) {
  if (typeof url !== 'string') return null;
  const m = url.match(_UUID_ANYWHERE_RE);
  return m ? m[0].toLowerCase() : null;
}

function _extractShortIdFromUrl(url) {
  if (typeof url !== 'string') return null;
  const m = url.match(ARTIFACT_LINK_RE);
  if (!m) return null;
  return m[2].length === 22 ? m[2] : null;
}

function _isViewerArtifactUrl(url) {
  return typeof url === 'string' && /^https:\/\/claude\.ai\/artifact\//.test(url);
}

// Extract the first balanced JSON object from the start of a string
// (mcp__Claude_Docs__batch tool_result text starts with JSON followed by prose).
function _parseLeadingJsonObject(text) {
  if (typeof text !== 'string') return null;
  const start = text.indexOf('{');
  if (start === -1 || start > 4) return null;
  let depth = 0;
  let inString = false;
  let escaped = false;
  for (let i = start; i < text.length; i++) {
    const ch = text[i];
    if (inString) {
      if (escaped) {
        escaped = false;
      } else if (ch === '\\') {
        escaped = true;
      } else if (ch === '"') {
        inString = false;
      }
      continue;
    }
    if (ch === '"') {
      inString = true;
    } else if (ch === '{') {
      depth++;
    } else if (ch === '}') {
      depth--;
      if (depth === 0) {
        try { return JSON.parse(text.slice(start, i + 1)); } catch (e) { return null; }
      }
    }
  }
  return null;
}

// Fallback keyword hints when no exact type_slug is available.
const _ARTIFACT_KIND_HINTS = [
  ['whiteboard', /\bwhiteboards?\b/],
  ['slides', /\b(slides?|decks?|presentations?)\b/],
  ['sheets', /\b(sheets?|spreadsheets?)\b/],
  ['design', /\bdesigns?\b/],
  ['motion', /\b(motion|videos?)\b/],
  ['data', /\b(data|dashboards?)\b/],
  ['docs', /\b(docs?|documents?)\b/],
];

// Classify an artifact link from exact type_slug / type.url first, then type-like
// hint fields, falling back to 'page' for untyped /code/artifact/ links.
function classifyArtifactKind(url, hints) {
  if (hints && typeof hints === 'object') {
    const rawTypeSlug =
      _normalizeUuid(hints.type_slug) ||
      _normalizeUuid(hints.typeSlug) ||
      (hints.type && typeof hints.type === 'object' ? _extractUuidFromUrl(hints.type.url) : null);
    if (rawTypeSlug && ARTIFACT_TYPE_SLUGS[rawTypeSlug]) {
      return ARTIFACT_TYPE_SLUGS[rawTypeSlug];
    }
    for (const field of ['type_title', 'typeTitle', 'type', 'artifact_type', 'kind', 'template', 'template_type', 'integration_name']) {
      const value = hints[field];
      if (typeof value !== 'string') continue;
      const normalized = value.toLowerCase().replace(/[^a-z]+/g, ' ');
      for (const [kind, re] of _ARTIFACT_KIND_HINTS) {
        if (re.test(normalized)) return kind;
      }
    }
  }
  if (/^https:\/\/claude\.ai\/code\/artifact\//.test(url || '')) return 'page';
  return 'unknown';
}

// Title used when nothing better is known: the link's title prefix
// ("q3-launch-plan-<id>" → "q3 launch plan") or "Artifact <first 8 of id>".
// A better title found later replaces it.
function _artifactFallbackTitle(id, url) {
  const marker = 'artifact/';
  const at = (url || '').indexOf(marker);
  if (at !== -1 && id) {
    const prefix = url.slice(at + marker.length, url.length - id.length)
      .replace(/-+$/, '').replace(/-+/g, ' ').trim();
    if (prefix) {
      try { return decodeURIComponent(prefix); } catch (e) { return prefix; }
    }
  }
  return `Artifact ${(id || '').slice(0, 8)}`;
}

function _isArtifactFallbackTitle(ref) {
  if (!ref || !ref.title) return true;
  const candidates = [ref.id, ref.slug, ref.shortId].filter(Boolean);
  for (const key of candidates) {
    if (ref.title === `Artifact ${key.slice(0, 8)}`) return true;
    if (ref.url && ref.title === _artifactFallbackTitle(key, ref.url)) return true;
  }
  return false;
}

// Normalize a regex match of ARTIFACT_LINK_RE to { id, url, isCode, slug, shortId }.
function _artifactLinkFromMatch(match) {
  const rawId = match[2];
  const isShort = rawId.length === 22;
  const id = isShort ? rawId : rawId.toLowerCase();
  return {
    id,
    url: match[0],
    isCode: !!match[1],
    slug: isShort ? null : id,
    shortId: isShort ? id : null,
  };
}

// Map artifact id → title from Markdown links like [Title](https://claude.ai/artifact/…).
function _artifactTitlesFromText(text) {
  const titles = new Map();
  const mdLink = /\[([^\]\n]{1,300})\]\((https:\/\/claude\.ai\/[^)\s]+)\)/g;
  let m;
  while ((m = mdLink.exec(text)) !== null) {
    const link = m[2].match(ARTIFACT_LINK_RE);
    if (!link) continue;
    const title = m[1].replace(/\s+/g, ' ').trim();
    if (!title || /^https?:\/\//i.test(title)) continue;
    const { id } = _artifactLinkFromMatch(link);
    if (!titles.has(id)) titles.set(id, title);
  }
  return titles;
}

function _kindRank(kind) {
  if (!kind || kind === 'unknown') return 0;
  if (kind === 'page') return 1;
  return 2;
}

// Registry that deduplicates artifact refs across both UUID (slug) and 22-char
// viewer ID (shortId), merging two previously separate entries if a later block
// reveals they belong to the same artifact.
function _createArtifactRefRegistry() {
  const refs = [];
  const byKey = new Map();

  const keysOf = r => [r.slug, r.shortId, r.id].filter(Boolean);

  const registerKeys = ref => {
    for (const k of keysOf(ref)) byKey.set(k, ref);
  };

  const mergeInto = (target, incoming) => {
    if (incoming.slug && !target.slug) {
      target.slug = incoming.slug;
      target.id = incoming.slug;
    }
    if (incoming.shortId && !target.shortId) {
      target.shortId = incoming.shortId;
    }
    if (!target.url && incoming.url) {
      target.url = incoming.url;
    } else if (incoming.url && _isViewerArtifactUrl(incoming.url) && !_isViewerArtifactUrl(target.url)) {
      target.url = incoming.url;
    }
    if (incoming.typeSlug && !target.typeSlug) target.typeSlug = incoming.typeSlug;
    if (incoming.fileId && !target.fileId) target.fileId = incoming.fileId;
    if (incoming.version && !target.version) target.version = incoming.version;
    if (_kindRank(incoming.kind) > _kindRank(target.kind)) target.kind = incoming.kind;

    const targetIsGeneric = !target.title || _isArtifactFallbackTitle(target);
    const incomingIsGeneric = !incoming.title || _isArtifactFallbackTitle(incoming);
    if (targetIsGeneric && !incomingIsGeneric) {
      target.title = incoming.title;
    } else if (target.title && /^Artifact [A-Za-z0-9-]{8}$/.test(target.title) && incoming.title && !/^Artifact [A-Za-z0-9-]{8}$/.test(incoming.title)) {
      target.title = incoming.title;
    }

    registerKeys(target);
  };

  const upsert = candidate => {
    if (!candidate) return;
    const slug = _normalizeUuid(candidate.slug) || (_normalizeUuid(candidate.id) || null);
    const shortId = candidate.shortId || (typeof candidate.id === 'string' && candidate.id.length === 22 ? candidate.id : null);
    const id = slug || shortId || candidate.id;
    if (!id) return;
    // Never register an Anthropic core type_slug UUID as a user artifact.
    if (slug && ARTIFACT_TYPE_SLUGS[slug]) return;

    const url = candidate.url || (shortId ? `https://claude.ai/artifact/${shortId}` : `https://claude.ai/code/artifact/${id}`);
    const normalized = {
      id,
      url,
      slug: slug || null,
      shortId: shortId || null,
      typeSlug: _normalizeUuid(candidate.typeSlug) || null,
      fileId: typeof candidate.fileId === 'string' && candidate.fileId.trim() ? candidate.fileId.trim() : null,
      version: typeof candidate.version === 'string' && candidate.version.trim() ? candidate.version.trim() : null,
      title: (typeof candidate.title === 'string' && candidate.title.trim()) ? candidate.title.trim() : _artifactFallbackTitle(shortId || id, url),
      kind: candidate.kind || 'unknown',
      source: candidate.source || 'unknown',
      messageUuid: candidate.messageUuid,
    };

    const matches = [];
    for (const k of keysOf(normalized)) {
      const hit = byKey.get(k);
      if (hit && !matches.includes(hit)) matches.push(hit);
    }

    if (matches.length === 0) {
      refs.push(normalized);
      registerKeys(normalized);
      return;
    }

    // Keep the earliest-appearing ref as canonical; fold any secondary alias into it.
    matches.sort((a, b) => refs.indexOf(a) - refs.indexOf(b));
    const primary = matches[0];
    for (let i = 1; i < matches.length; i++) {
      const dup = matches[i];
      mergeInto(primary, dup);
      const idx = refs.indexOf(dup);
      if (idx !== -1) refs.splice(idx, 1);
      for (const k of keysOf(dup)) byKey.set(k, primary);
    }
    mergeInto(primary, normalized);
  };

  return { refs, upsert };
}

// Find library artifact links in one message. Returns refs shaped
// { id, url, slug, shortId, typeSlug, fileId, version, title, kind, source, messageUuid }.
// Human messages are skipped (a pasted link is not output of this chat), as are
// thinking blocks and anything the legacy extractor already exports.
function extractArtifactRefsFromMessage(message) {
  if (!message || message.sender === 'human') return [];

  const registry = _createArtifactRefRegistry();

  const scan = (str, source, hints) => {
    if (!str) return;
    const titles = _artifactTitlesFromText(str);
    const re = new RegExp(ARTIFACT_LINK_RE.source, 'g');
    let m;
    while ((m = re.exec(str)) !== null) {
      const { id, url, slug, shortId } = _artifactLinkFromMatch(m);
      if (slug && ARTIFACT_TYPE_SLUGS[slug]) continue;
      const hintTitle = hints && typeof hints.title === 'string' && hints.title.trim() ? hints.title.trim() : null;
      const title = titles.get(id) || hintTitle || _artifactFallbackTitle(id, url);
      const kind = classifyArtifactKind(url, hints);
      registry.upsert({ id, url, slug, shortId, title, kind, source, messageUuid: message.uuid });
    }
  };

  const stripLegacy = text => String(text).replace(/<antArtifact[^>]*>[\s\S]*?<\/antArtifact>/g, '');

  if (Array.isArray(message.content)) {
    const toolUsesById = new Map();
    for (const block of message.content) {
      if (block && block.type === 'tool_use' && block.id) {
        toolUsesById.set(block.id, block);
      }
    }

    for (const block of message.content) {
      if (!block || typeof block !== 'object') continue;
      if (block.type === 'thinking' || block.type === 'redacted_thinking') continue;
      if (block.type === 'tool_use' && _LEGACY_ARTIFACT_TOOLS.has(block.name)) continue;

      if (block.type === 'text') {
        scan(stripLegacy(block.text || ''), 'text', null);
        continue;
      }

      if (block.type === 'tool_use') {
        const input = block.input && typeof block.input === 'object' ? block.input : null;
        const isClaudeDocs = /^mcp__Claude_Docs__/i.test(block.name || '') || block.integration_name === 'Claude Docs';
        if (isClaudeDocs && input && input.container && typeof input.container === 'object') {
          const slug = _normalizeUuid(input.container.id);
          if (slug && !ARTIFACT_TYPE_SLUGS[slug]) {
            const title = input.container.create && typeof input.container.create.name === 'string'
              ? input.container.create.name
              : null;
            registry.upsert({
              id: slug,
              slug,
              url: `https://claude.ai/code/artifact/${slug}`,
              title,
              kind: 'docs',
              source: 'tool_use',
              messageUuid: message.uuid,
            });
          }
        }
        let serialized;
        try { serialized = JSON.stringify(block); } catch (e) { continue; }
        const hints = input ? { ...input, ...(block.integration_name ? { integration_name: block.integration_name } : {}) } : null;
        scan(serialized, 'tool_use', hints);
        continue;
      }

      if (block.type === 'tool_result') {
        const pairedToolUse = block.tool_use_id ? toolUsesById.get(block.tool_use_id) : null;
        if (pairedToolUse && _LEGACY_ARTIFACT_TOOLS.has(pairedToolUse.name)) continue;

        let handledStructured = false;

        // 1. Artifact tool_result carries structured_content with exact artifact_id, title, and type.url.
        const sc = block.structured_content;
        if (sc && typeof sc === 'object') {
          const slug = _normalizeUuid(sc.artifact_id);
          if (slug && !ARTIFACT_TYPE_SLUGS[slug]) {
            const typeSlug = sc.type && typeof sc.type === 'object' ? _extractUuidFromUrl(sc.type.url) : null;
            const pairedUrl = pairedToolUse && pairedToolUse.input && typeof pairedToolUse.input.url === 'string'
              ? pairedToolUse.input.url
              : null;
            const shortId = _extractShortIdFromUrl(pairedUrl) || _extractShortIdFromUrl(sc.url);
            const url = (shortId && _isViewerArtifactUrl(pairedUrl) ? pairedUrl : null)
              || (typeof sc.url === 'string' && ARTIFACT_LINK_RE.test(sc.url) ? sc.url : null)
              || `https://claude.ai/code/artifact/${slug}`;
            const kind = classifyArtifactKind(url, sc);
            registry.upsert({
              id: slug,
              slug,
              shortId,
              typeSlug,
              url,
              title: typeof sc.title === 'string' ? sc.title : null,
              kind,
              source: 'tool_result',
              messageUuid: message.uuid,
            });
            handledStructured = true;
          }
        }

        // 2. mcp__Claude_Docs__* tool_result starts with JSON containing frame.slug, frame.url, and lids.f (tab fileId).
        const firstText = Array.isArray(block.content)
          ? (block.content.find(c => c && c.type === 'text' && typeof c.text === 'string')?.text || '')
          : (typeof block.content === 'string' ? block.content : '');
        const parsed = _parseLeadingJsonObject(firstText);
        if (parsed && typeof parsed === 'object') {
          const slug = _normalizeUuid(parsed.frame && parsed.frame.slug)
            || _normalizeUuid(parsed.created && parsed.created.minted)
            || _normalizeUuid(pairedToolUse && pairedToolUse.input && pairedToolUse.input.container && pairedToolUse.input.container.id);
          const viewerUrl = (parsed.frame && (parsed.frame.url || parsed.frame.artifactUrl)) || null;
          const shortId = _extractShortIdFromUrl(viewerUrl);
          if ((slug && !ARTIFACT_TYPE_SLUGS[slug]) || shortId) {
            const isClaudeDocs = /^mcp__Claude_Docs__/i.test(block.name || '')
              || block.integration_name === 'Claude Docs'
              || (pairedToolUse && (/^mcp__Claude_Docs__/i.test(pairedToolUse.name || '') || pairedToolUse.integration_name === 'Claude Docs'));
            const fileId = (parsed.lids && typeof parsed.lids.f === 'string' && parsed.lids.f)
              || (Array.isArray(parsed.acks) && parsed.acks[0] && typeof parsed.acks[0].minted === 'string' ? parsed.acks[0].minted : null);
            const title = (pairedToolUse && pairedToolUse.input && pairedToolUse.input.container && pairedToolUse.input.container.create && typeof pairedToolUse.input.container.create.name === 'string')
              ? pairedToolUse.input.container.create.name
              : null;
            const url = (viewerUrl && ARTIFACT_LINK_RE.test(viewerUrl) ? viewerUrl : null)
              || (shortId ? `https://claude.ai/artifact/${shortId}` : `https://claude.ai/code/artifact/${slug}`);
            registry.upsert({
              id: slug || shortId,
              slug,
              shortId,
              fileId,
              url,
              title,
              kind: isClaudeDocs ? 'docs' : classifyArtifactKind(url, block),
              source: 'tool_result',
              messageUuid: message.uuid,
            });
            handledStructured = true;
          }
        }

        if (!handledStructured) {
          let serialized;
          try { serialized = JSON.stringify(block); } catch (e) { continue; }
          scan(serialized, 'tool_result', null);
        }
        continue;
      }

      let serialized;
      try { serialized = JSON.stringify(block); } catch (e) { continue; }
      scan(serialized, block.type || 'unknown', null);
    }
  }
  if (typeof message.text === 'string') {
    scan(stripLegacy(message.text), 'text', null);
  }

  return registry.refs;
}

// All library artifact references on the conversation's current branch,
// one per artifact (unifying UUID and 22-char viewer ID), in order of first appearance.
function collectArtifactRefs(data) {
  const registry = _createArtifactRefRegistry();
  for (const message of getCurrentBranch(data)) {
    for (const ref of extractArtifactRefsFromMessage(message)) {
      registry.upsert(ref);
    }
  }
  return registry.refs;
}

// Group refs by the message they first appeared in, for the renderers.
function _artifactRefsByMessage(data, includeArtifacts) {
  const byMessage = new Map();
  if (!includeArtifacts) return byMessage;
  for (const ref of collectArtifactRefs(data)) {
    if (!byMessage.has(ref.messageUuid)) byMessage.set(ref.messageUuid, []);
    byMessage.get(ref.messageUuid).push(ref);
  }
  return byMessage;
}

const LIBRARY_ARTIFACT_LINK_ONLY = 'Link only: content export not supported yet';

// Markdown file listing a conversation's library artifacts. Written into the
// artifacts folder of ZIP exports as _library_artifacts.md.
function buildLibraryArtifactsManifest(refs, data) {
  const cell = s => String(s == null ? '' : s)
    .replace(/\\/g, '\\\\')
    .replace(/\|/g, '\\|')
    .replace(/[\r\n]+/g, ' ')
    .trim();
  const lines = ['# Library artifacts', ''];
  if (data && data.name) lines.push(`**Conversation:** ${cell(data.name)}  `);
  if (data && data.uuid) lines.push(`**Chat link:** https://claude.ai/chat/${data.uuid}  `);
  if (lines.length > 2) lines.push('');
  lines.push(
    `This conversation links to ${refs.length} artifact${refs.length === 1 ? '' : 's'} saved in your Claude artifacts library (https://claude.ai/artifacts). ` +
    'Their content lives in the library, not in the conversation, so this export lists them by link. ' +
    'Open a link while signed in to claude.ai to view or export the artifact.'
  );
  lines.push('');
  lines.push('| Title | Type | Link | Status |');
  lines.push('| --- | --- | --- | --- |');
  for (const ref of refs) {
    const type = ARTIFACT_KIND_LABELS[ref.kind] || ARTIFACT_KIND_LABELS.unknown;
    lines.push(`| ${cell(ref.title)} | ${type} | <${ref.url}> | ${cell(ref.status || LIBRARY_ARTIFACT_LINK_ONLY)} |`);
  }
  lines.push('');
  return lines.join('\n');
}

function _artifactKindSuffix(ref) {
  return ref.kind && ref.kind !== 'unknown' ? ` (${ARTIFACT_KIND_LABELS[ref.kind] || ref.kind})` : '';
}

// One-line link renderings, used where the artifact appeared in the chat.
function _artifactLinkMarkdown(ref) {
  const title = ref.title.replace(/([\[\]\\])/g, '\\$1');
  return `> 🔗 **Artifact${_artifactKindSuffix(ref)}:** [${title}](${ref.url}) _(library artifact, link only)_\n\n`;
}

function _artifactLinkText(ref) {
  return `\n[Artifact link: ${ref.title}${_artifactKindSuffix(ref)} ${ref.url}]\n`;
}

function _artifactLinkHtml(ref) {
  const label = ARTIFACT_KIND_LABELS[ref.kind] || ARTIFACT_KIND_LABELS.unknown;
  // Inline style (not _PDF_CSS) so chats without library artifacts keep byte-identical HTML.
  return `<div class="artifact artifact-link"><div class="artifact-hd" style="border-bottom:0">🔗 <a href="${_htmlEsc(ref.url)}" target="_blank" rel="noopener">${_htmlEsc(ref.title)}</a><span class="artifact-lang"> · ${_htmlEsc(label)} · library artifact, link only</span></div></div>`;
}

// ----- Model utilities -----

// Default model timeline for null models — each entry is when that model became the default
// on claude.ai (the free/Pro web product). API defaults may differ.
// Source: https://platform.claude.com/docs/en/models/overview
const DEFAULT_MODEL_TIMELINE = [
  { date: new Date('2024-01-01'), model: 'claude-3-sonnet-20240229' },
  { date: new Date('2024-06-20'), model: 'claude-3-5-sonnet-20240620' },
  { date: new Date('2024-10-22'), model: 'claude-3-5-sonnet-20241022' },
  { date: new Date('2025-02-24'), model: 'claude-3-7-sonnet-20250219' },
  { date: new Date('2025-05-22'), model: 'claude-sonnet-4-20250514' },
  { date: new Date('2025-09-29'), model: 'claude-sonnet-4-5-20250929' },
  { date: new Date('2026-02-17'), model: 'claude-sonnet-4-6' },
  // 5.x generation — context window expanded to 1M tokens
  { date: new Date('2026-04-01'), model: 'claude-opus-5' },
  { date: new Date('2026-05-15'), model: 'claude-sonnet-5' },
  { date: new Date('2026-07-01'), model: 'claude-fable-5' },
  { date: new Date('2026-08-01'), model: 'claude-opus-5-5' },
  { date: new Date('2026-09-01'), model: 'claude-sonnet-5-5' },
  { date: new Date('2026-09-15'), model: 'claude-haiku-5-5' },
  { date: new Date('2026-10-01'), model: 'claude-fable-5-1' },
  // Mythos 5.2 (Nov 9, 2026) is restricted access, never a claude.ai default
  { date: new Date('2026-11-09'), model: 'claude-fable-5-2' },
];

// Returns conversation.model if set; otherwise infers from created_at via the timeline
function inferModel(conversation) {
  if (conversation.model) {
    return conversation.model;
  }
  const conversationDate = new Date(conversation.created_at);
  for (let i = DEFAULT_MODEL_TIMELINE.length - 1; i >= 0; i--) {
    if (conversationDate >= DEFAULT_MODEL_TIMELINE[i].date) {
      return DEFAULT_MODEL_TIMELINE[i].model;
    }
  }
  return DEFAULT_MODEL_TIMELINE[0].model;
}

// Format a model ID like `claude-sonnet-4-5-20250929` into "Claude Sonnet 4.5".
// Schema reference: https://platform.claude.com/docs/en/about-claude/models/model-ids-and-versions
// Handles three documented shapes for the sonnet/opus/haiku/fable/mythos families:
//   - Dateless 4.6+:        claude-{name}-{major}-{minor}            (canonical snapshot)
//   - Dated pre-4.6:        claude-{name}-{major}-{minor}-{YYYYMMDD}
//   - Convenience alias:    claude-{name}-{major}-{minor}            (resolves to most recent dated snapshot)
// Unknown families (anything not in the regex) fall through to raw display.
function formatModelName(model) {
  if (!model || !model.startsWith('claude-')) {
    return model || 'Unknown';
  }

  // New format: claude-{type}-{major}[-{minor}][-{date}]
  const newFormatMatch = model.match(/^claude-(sonnet|opus|haiku|fable|mythos)-(\d+)(?:-(\d{1,2}))?(?:-\d{8})?$/i);
  if (newFormatMatch) {
    const [, modelType, major, minor] = newFormatMatch;
    const modelName = modelType.charAt(0).toUpperCase() + modelType.slice(1);
    const version = minor ? `${major}.${minor}` : major;
    return `Claude ${modelName} ${version}`;
  }

  // Old format: claude-{major}[-{minor}]-{type}-{date}
  const oldFormatMatch = model.match(/^claude-(\d+)(?:-(\d+))?-(sonnet|opus|haiku|fable|mythos)-\d{8}$/i);
  if (oldFormatMatch) {
    const [, major, minor, modelType] = oldFormatMatch;
    const modelName = modelType.charAt(0).toUpperCase() + modelType.slice(1);
    const version = minor ? `${major}.${minor}` : major;
    return `Claude ${modelName} ${version}`;
  }

  return model;
}

// Returns CSS badge class name based on the model family
function getModelBadgeClass(model) {
  if (!model) return '';
  if (model.includes('sonnet')) return 'sonnet';
  if (model.includes('opus')) return 'opus';
  if (model.includes('haiku')) return 'haiku';
  if (model.includes('fable')) return 'fable';
  if (model.includes('mythos')) return 'mythos';
  return '';
}

// ----- Extension data backup / restore -----

// Download all extension storage (local + sync) as a structured JSON file.
// onComplete(success, message) reports the result so each caller can show it
// its own way (options page status line vs. browse-page toast).
function backupExtensionData(onComplete) {
  chrome.storage.local.get(null, (local) => {
    chrome.storage.sync.get(null, (sync) => {
      const backup = {
        _meta: {
          app: 'claude-exporter',
          backupVersion: 1,
          extensionVersion: chrome.runtime.getManifest().version,
          createdAt: new Date().toISOString()
        },
        local: local || {},
        sync: sync || {}
      };
      const blob = new Blob([JSON.stringify(backup, null, 2)], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      const now = new Date();
      const ymd = `${now.getFullYear()}${String(now.getMonth() + 1).padStart(2, '0')}${String(now.getDate()).padStart(2, '0')}`;
      const hms = `${String(now.getHours()).padStart(2, '0')}${String(now.getMinutes()).padStart(2, '0')}${String(now.getSeconds()).padStart(2, '0')}`;
      a.download = `claude-exporter-backup-${ymd}-${hms}.json`;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      URL.revokeObjectURL(url);
      const snapCount = Object.keys(backup.local.modelSnapshots || {}).length;
      const exportCount = Object.keys(backup.local.exportTimestamps || {}).length;
      if (onComplete) onComplete(true, `Backup exported — ${snapCount} model snapshot(s), ${exportCount} export record(s).`);
    });
  });
}

// Conservative merge: for each top-level key in `backup`, if the key is absent
// locally, copy it over; if both sides are plain objects (UUID-keyed records
// like exportTimestamps / modelSnapshots), merge their sub-keys with local
// winning on overlap. Scalar conflicts (org ID, date format, etc.) keep the
// local value untouched.
function mergeStorageData(current, backup) {
  const isPlainObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
  const result = { ...current };
  for (const [key, backupVal] of Object.entries(backup || {})) {
    if (!(key in current)) {
      result[key] = backupVal;
    } else if (isPlainObject(current[key]) && isPlainObject(backupVal)) {
      result[key] = { ...backupVal, ...current[key] };
    }
    // else: scalar conflict — current value is already in result, keep it
  }
  return result;
}

// Show a modal letting the user choose merge vs replace BEFORE the OS file
// picker opens. onConfirm(mode) fires with 'merge' / 'replace' when the user
// commits, or null on Cancel / Esc / overlay click. The caller is responsible
// for opening the file picker after a non-null mode.
function showImportModeModal(onConfirm) {
  if (!document.getElementById('claude-exporter-modal-styles')) {
    const style = document.createElement('style');
    style.id = 'claude-exporter-modal-styles';
    style.textContent = `
      .ce-modal-overlay {
        position: fixed; inset: 0; background: rgba(0, 0, 0, 0.55);
        display: flex; align-items: center; justify-content: center;
        z-index: 100000; font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif;
      }
      .ce-modal {
        background: var(--bg-body, #ffffff);
        color: var(--text-primary, #2c313a);
        padding: 22px 24px;
        border-radius: 8px;
        max-width: 480px; width: 90%;
        box-shadow: 0 12px 40px rgba(0, 0, 0, 0.35);
        border: 1px solid var(--border-color, #e2e4e9);
      }
      .ce-modal h2 { margin: 0 0 14px; font-size: 17px; font-weight: 600; }
      .ce-modal-info {
        background: var(--section-bg, var(--bg-card, #f8f9fa));
        padding: 10px 12px;
        border-radius: 5px;
        margin-bottom: 14px;
        font-size: 13px;
        line-height: 1.5;
        border: 1px solid var(--border-color, #e2e4e9);
      }
      .ce-modal-option {
        display: block; padding: 10px 12px; border-radius: 5px;
        margin-bottom: 8px; cursor: pointer;
        border: 1px solid var(--border-color, #e2e4e9);
        background: var(--bg-body, #ffffff);
        font-size: 13px;
      }
      .ce-modal-option:hover { border-color: var(--primary-color, #5d44e8); }
      .ce-modal-option input { margin-right: 6px; vertical-align: middle; }
      .ce-modal-option strong { font-weight: 600; }
      .ce-modal-option-desc {
        display: block; margin: 4px 0 0 22px;
        font-size: 12px;
        color: var(--text-secondary, #666666);
      }
      .ce-modal-actions {
        display: flex; justify-content: flex-end; gap: 10px; margin-top: 16px;
      }
      .ce-modal-actions button {
        padding: 8px 16px; border-radius: 5px; border: none;
        cursor: pointer; font-size: 14px;
        display: inline-flex; align-items: center; justify-content: center;
        line-height: 1;
      }
      .ce-modal-cancel {
        background: var(--section-bg, var(--bg-card, #e9ecef));
        color: var(--text-primary, #2c313a);
        border: 1px solid var(--border-color, #e2e4e9) !important;
      }
      .ce-modal-import {
        background: var(--primary-color, #5d44e8);
        color: #ffffff;
      }
      .ce-modal-import:hover { background: var(--primary-hover, #4a35ba); }
    `;
    document.head.appendChild(style);
  }

  // Remove any stale modal before showing a new one
  const stale = document.querySelector('.ce-modal-overlay');
  if (stale) stale.remove();

  const overlay = document.createElement('div');
  overlay.className = 'ce-modal-overlay';
  overlay.innerHTML = `
    <div class="ce-modal" role="dialog" aria-modal="true" aria-labelledby="ce-modal-title">
      <h2 id="ce-modal-title">Import Backup</h2>
      <div class="ce-modal-info">
        Choose how the imported data should be combined with your current data, then pick a backup file.
      </div>
      <label class="ce-modal-option">
        <input type="radio" name="ce-import-mode" value="merge" checked>
        <strong>Merge with current data</strong>
        <span class="ce-modal-option-desc">Adds entries not present locally; keeps your current values when they overlap.</span>
      </label>
      <label class="ce-modal-option">
        <input type="radio" name="ce-import-mode" value="replace">
        <strong>Replace all current data</strong>
        <span class="ce-modal-option-desc">Overwrites everything with this backup's contents.</span>
      </label>
      <div class="ce-modal-actions">
        <button type="button" class="ce-modal-cancel">Cancel</button>
        <button type="button" class="ce-modal-import">Choose File&hellip;</button>
      </div>
    </div>
  `;

  document.body.appendChild(overlay);

  const cleanup = (mode) => {
    overlay.remove();
    document.removeEventListener('keydown', onKey);
    onConfirm(mode);
  };
  const onKey = (e) => {
    if (e.key === 'Escape') cleanup(null);
    else if (e.key === 'Enter') cleanup(overlay.querySelector('input[name="ce-import-mode"]:checked').value);
  };
  document.addEventListener('keydown', onKey);

  overlay.querySelector('.ce-modal-cancel').addEventListener('click', () => cleanup(null));
  overlay.querySelector('.ce-modal-import').addEventListener('click', () => {
    cleanup(overlay.querySelector('input[name="ce-import-mode"]:checked').value);
  });
  overlay.addEventListener('click', (e) => { if (e.target === overlay) cleanup(null); });

  // Focus the default radio so keyboard users can act immediately
  const firstRadio = overlay.querySelector('input[name="ce-import-mode"]');
  if (firstRadio) firstRadio.focus();
}

// Import extension storage from a file produced by backupExtensionData.
// Validates the file, then writes to local + sync using the supplied mode
// ('merge' or 'replace'). The mode choice is made BEFORE the file picker
// opens (see showImportModeModal), so this function just executes.
function importBackup(file, mode, onComplete) {
  const reader = new FileReader();
  reader.onload = (e) => {
    let backup;
    try {
      backup = JSON.parse(e.target.result);
    } catch (err) {
      if (onComplete) onComplete(false, 'Import failed: the file is not valid JSON.');
      return;
    }

    if (!backup || typeof backup !== 'object' || !backup._meta ||
        backup._meta.app !== 'claude-exporter' || typeof backup.local !== 'object') {
      if (onComplete) onComplete(false, 'Import failed: this does not look like a ClawdKit backup file.');
      return;
    }

    const snapCount = Object.keys(backup.local.modelSnapshots || {}).length;
    const exportCount = Object.keys(backup.local.exportTimestamps || {}).length;
    const syncData = (backup.sync && typeof backup.sync === 'object') ? backup.sync : {};

    if (mode === 'replace') {
      chrome.storage.local.set(backup.local, () => {
        chrome.storage.sync.set(syncData, () => {
          if (onComplete) onComplete(true, `Import complete (replace) — ${snapCount} model snapshot(s), ${exportCount} export record(s) restored. Reload any open Claude pages and the browse page to see the changes.`);
        });
      });
    } else {
      // Merge: missing keys added, conflicts keep local
      chrome.storage.local.get(null, (currentLocal) => {
        chrome.storage.sync.get(null, (currentSync) => {
          const mergedLocal = mergeStorageData(currentLocal || {}, backup.local);
          const mergedSync = mergeStorageData(currentSync || {}, syncData);
          chrome.storage.local.set(mergedLocal, () => {
            chrome.storage.sync.set(mergedSync, () => {
              if (onComplete) onComplete(true, `Import complete (merge) — added missing entries from backup, kept your current values on overlap. Reload any open Claude pages and the browse page to see the changes.`);
            });
          });
        });
      });
    }
  };
  reader.readAsText(file);
}

// ----- Error capture & diagnostics -----
// Captures unhandled errors and rejected promises into a ring buffer in
// chrome.storage.local. The user can later download a sanitized diagnostics
// bundle (Options page → Contact & Diagnostics) to attach to a bug report.
// Sanitization runs at capture time: any UUID-looking substring (chat / org /
// project IDs that may appear in fetch URLs or stack traces) is replaced with
// "<id>" so we never persist identifiers.

const CE_UUID_REGEX = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi;
const CE_ERROR_LOG_MAX = 50;

function sanitizeForDiagnostics(value) {
  if (typeof value !== 'string') return value;
  return value.replace(CE_UUID_REGEX, '<id>');
}

function initErrorCapture(context) {
  if (typeof chrome === 'undefined' || !chrome.storage || !chrome.storage.local) return;

  // Re-entry guard: if our own push() throws, don't loop into the listener.
  let suppressed = false;

  const push = (entry) => {
    if (suppressed) return;
    suppressed = true;
    try {
      chrome.storage.local.get(['errorLog'], (result) => {
        try {
          const log = Array.isArray(result.errorLog) ? result.errorLog : [];
          log.push(entry);
          if (log.length > CE_ERROR_LOG_MAX) {
            log.splice(0, log.length - CE_ERROR_LOG_MAX);
          }
          chrome.storage.local.set({ errorLog: log }, () => { suppressed = false; });
        } catch (e) { suppressed = false; }
      });
    } catch (e) { suppressed = false; }
  };

  const target = (typeof globalThis !== 'undefined') ? globalThis : self;

  target.addEventListener('error', (event) => {
    push({
      ts: new Date().toISOString(),
      level: 'error',
      context,
      msg: sanitizeForDiagnostics(String(event.message || '')),
      source: event.filename ? sanitizeForDiagnostics(String(event.filename)) : null,
      line: event.lineno || null,
      col: event.colno || null,
      stack: event.error && event.error.stack ? sanitizeForDiagnostics(String(event.error.stack)) : null
    });
  });

  target.addEventListener('unhandledrejection', (event) => {
    const reason = event.reason;
    const msg = reason && reason.message ? String(reason.message)
              : (reason !== undefined ? String(reason) : '(no reason)');
    push({
      ts: new Date().toISOString(),
      level: 'unhandledrejection',
      context,
      msg: sanitizeForDiagnostics(msg),
      stack: reason && reason.stack ? sanitizeForDiagnostics(String(reason.stack)) : null
    });
  });
}

// Build a sanitized diagnostics bundle and trigger a download. Callers may
// pass an onComplete(success, message) callback for status reporting.
function generateDiagnostics(onComplete) {
  const manifest = chrome.runtime.getManifest();

  chrome.storage.local.get(
    ['errorLog', 'modelSnapshots', 'exportTimestamps', 'dateFormat', 'timeFormat', 'modelDisplay'],
    (local) => {
      chrome.storage.sync.get(['organizationId'], (sync) => {
        const errorLog = Array.isArray(local.errorLog) ? local.errorLog : [];
        const diagnostics = {
          _meta: {
            app: 'claude-exporter',
            diagnosticsVersion: 1,
            generatedAt: new Date().toISOString()
          },
          extension: {
            name: manifest.name,
            version: manifest.version
          },
          environment: {
            userAgent: (typeof navigator !== 'undefined' && navigator.userAgent) || null,
            platform: (typeof navigator !== 'undefined' && navigator.platform) || null,
            language: (typeof navigator !== 'undefined' && navigator.language) || null
          },
          preferences: {
            dateFormat: local.dateFormat || 'mdy',
            timeFormat: local.timeFormat || '12h',
            modelDisplay: local.modelDisplay === 'current' ? 'current' : 'original',
            orgIdConfigured: !!(sync && sync.organizationId)
          },
          counts: {
            modelSnapshots: Object.keys(local.modelSnapshots || {}).length,
            exportTimestamps: Object.keys(local.exportTimestamps || {}).length,
            errors: errorLog.length
          },
          errors: errorLog
        };

        const now = new Date();
        const ymd = `${now.getFullYear()}${String(now.getMonth() + 1).padStart(2, '0')}${String(now.getDate()).padStart(2, '0')}`;
        const hms = `${String(now.getHours()).padStart(2, '0')}${String(now.getMinutes()).padStart(2, '0')}${String(now.getSeconds()).padStart(2, '0')}`;

        const blob = new Blob([JSON.stringify(diagnostics, null, 2)], { type: 'application/json' });
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = `claude-exporter-diagnostics-${ymd}-${hms}.json`;
        document.body.appendChild(a);
        a.click();
        document.body.removeChild(a);
        URL.revokeObjectURL(url);

        if (onComplete) {
          onComplete(true, `Diagnostics downloaded — ${errorLog.length} error(s) captured, all IDs redacted.`);
        }
      });
    }
  );
}

function extractAttachmentFiles(data) {
  const branch = getCurrentBranch(data);
  const files = [];
  const binaryItems = [];
  const usedNames = new Set();
  for (const message of branch) {
    if (!message.attachments || !message.attachments.length) continue;
    for (const att of message.attachments) {
      if (!att.file_name) continue;
      if (att.extracted_content) {
        let name = att.file_name;
        if (usedNames.has(name)) {
          const dot = name.lastIndexOf('.');
          const base = dot > 0 ? name.slice(0, dot) : name;
          const ext  = dot > 0 ? name.slice(dot)  : '';
          let i = 2;
          while (usedNames.has(`${base}_${i}${ext}`)) i++;
          name = `${base}_${i}${ext}`;
        }
        usedNames.add(name);
        files.push({ filename: name, content: att.extracted_content });
      } else {
        const size = att.file_size
          ? `${(att.file_size / 1024).toFixed(1)} KB`
          : 'unknown size';
        binaryItems.push(
          `- **${att.file_name}** (${size}${att.file_type ? `, ${att.file_type}` : ''})`
        );
      }
    }
  }
  const manifest = binaryItems.length > 0
    ? `# Binary Uploads\n\nThese files cannot be exported (binary/image files are not returned by the Claude API).\n\n${binaryItems.join('\n')}\n`
    : null;
  return { files, manifest };
}

// Collect unique uploaded files from the current branch of a conversation.
// Returns an array of file objects from message.files (deduplicated by file_uuid).
// file_kind: 'image' → downloadable via /preview; 'document' → via /document_pdf; 'blob' → no endpoint.
function collectConversationFiles(data) {
  const branch = getCurrentBranch(data);
  const files = [];
  const seenUuids = new Set();
  for (const message of branch) {
    if (!message.files || !message.files.length) continue;
    for (const file of message.files) {
      if (!file.file_uuid || seenUuids.has(file.file_uuid)) continue;
      seenUuids.add(file.file_uuid);
      files.push(file);
    }
  }
  return files;
}

// ---------------------------------------------------------------------------
// Memory export
//
// claude.ai has two memory systems, and an account uses one of them
// (GET /memory/settings -> memory_mode):
//   - file based memory ("melange"): POST /melange/list returns file metadata,
//     POST /melange/read {path} returns one file with its content. Project
//     memory lives under the path prefix /projects/<uuid>/.
//   - classic memory: GET /memory returns one text blob, ?project_uuid= scopes
//     it to a project.
// Personal preferences (Settings > General) come from GET /api/account_profile.
// Everything is read only, same-origin claude.ai with the session cookies.

const MEMORY_READ_CONCURRENCY = 3;

function _memorySafePath(path) {
  const segs = String(path || '')
    .split('/')
    .map(s => s.trim())
    .filter(s => s && s !== '.' && s !== '..')
    .map(s => s.replace(/[<>:"\\|?*\x00-\x1f]/g, '_'));
  return segs.length ? segs.join('/') : null;
}

async function _memoryJson(fetchImpl, url, init = {}) {
  const headers = { 'Accept': 'application/json' };
  if (init.body) headers['Content-Type'] = 'application/json';
  const res = await fetchImpl(url, { credentials: 'include', ...init, headers });
  if (!res.ok) {
    const err = new Error(`HTTP ${res.status}`);
    err.status = res.status;
    throw err;
  }
  return res.json();
}

// Fetch everything memory related for the account, or for one project when
// options.projectUuid is set. Never throws: problems land in data.errors.
async function fetchMemoryData(orgId, options = {}) {
  // Firefox content scripts: content.fetch sends requests as the page (same-origin)
  const pageFetch = (typeof content !== 'undefined' && content && typeof content.fetch === 'function') ? content.fetch.bind(content) : null;
  const fetchImpl = options.fetchImpl || pageFetch || (typeof fetch === 'function' ? fetch.bind(globalThis) : null);
  const projectUuid = options.projectUuid || null;
  const base = `https://claude.ai/api/organizations/${orgId}`;
  const data = {
    scope: projectUuid ? 'project' : 'account',
    projectUuid,
    settings: null,
    files: [],
    categories: [],
    classic: null,
    profile: null,
    errors: [],
  };
  if (!fetchImpl || !orgId) {
    data.errors.push('Memory: no organization or fetch available');
    return data;
  }

  try {
    data.settings = await _memoryJson(fetchImpl, `${base}/memory/settings`);
  } catch (e) {
    if (e.status !== 404) data.errors.push(`Memory settings: ${e.message}`);
  }

  try {
    const body = projectUuid ? { path_prefix: `/projects/${projectUuid}/` } : {};
    const list = await _memoryJson(fetchImpl, `${base}/melange/list`, { method: 'POST', body: JSON.stringify(body) });
    const items = Array.isArray(list && list.data) ? list.data.filter(i => i && i.path) : [];
    data.categories = Array.isArray(list && list.categories) ? list.categories : [];
    for (let i = 0; i < items.length; i += MEMORY_READ_CONCURRENCY) {
      const batch = items.slice(i, i + MEMORY_READ_CONCURRENCY);
      const results = await Promise.all(batch.map(async (item) => {
        try {
          const full = await _memoryJson(fetchImpl, `${base}/melange/read`, {
            method: 'POST',
            body: JSON.stringify({ path: item.path }),
          });
          return { ...item, content: typeof (full && full.content) === 'string' ? full.content : '' };
        } catch (e) {
          data.errors.push(`Memory file ${item.path}: ${e.message}`);
          return { ...item, content: null };
        }
      }));
      data.files.push(...results);
    }
  } catch (e) {
    // 404/405 just means this account has no file based memory
    if (e.status !== 404 && e.status !== 405) data.errors.push(`Memory files: ${e.message}`);
  }

  try {
    const q = projectUuid ? `?project_uuid=${encodeURIComponent(projectUuid)}` : '';
    data.classic = await _memoryJson(fetchImpl, `${base}/memory${q}`);
  } catch (e) {
    if (e.status !== 404) data.errors.push(`Classic memory: ${e.message}`);
  }

  if (!projectUuid) {
    try {
      data.profile = await _memoryJson(fetchImpl, 'https://claude.ai/api/account_profile');
    } catch (e) {
      data.errors.push(`Personal preferences: ${e.message}`);
    }
  }

  return data;
}

function _memoryDate(value) {
  return typeof value === 'string' && value.length >= 10 ? value.slice(0, 10) : '';
}

// Turn fetchMemoryData() output into files for a "memory" folder.
// Returns { files: [{ path, content }], fileCount, hasClassic, hasPreferences, isEmpty }.
function buildMemoryExportFiles(data, options = {}) {
  data = data || {};
  const exportedAt = options.exportedAt || new Date().toLocaleString();
  const out = [];
  const used = new Set();
  const add = (path, content) => {
    let p = path;
    if (used.has(p)) {
      const dot = p.lastIndexOf('.');
      const slash = p.lastIndexOf('/');
      const hasExt = dot > slash + 1;
      const stem = hasExt ? p.slice(0, dot) : p;
      const ext = hasExt ? p.slice(dot) : '';
      let n = 2;
      while (used.has(`${stem}_${n}${ext}`)) n++;
      p = `${stem}_${n}${ext}`;
    }
    used.add(p);
    out.push({ path: p, content });
    return p;
  };
  used.add('README.md');

  // Memory files, with the project prefix dropped for project scoped exports
  const projectPrefix = data.projectUuid ? `projects/${data.projectUuid}/` : null;
  const rows = [];
  for (const f of data.files || []) {
    let rel = _memorySafePath(f.path);
    if (!rel) continue;
    if (projectPrefix && rel.startsWith(projectPrefix)) rel = rel.slice(projectPrefix.length) || 'memory.md';
    const saved = typeof f.content === 'string' ? add(`files/${rel}`, f.content) : null;
    rows.push({ file: f, saved, rel });
  }

  const classicText = data.classic && typeof data.classic.memory === 'string' ? data.classic.memory.trim() : '';
  let classicSaved = null;
  if (classicText) {
    classicSaved = add('classic_memory.md', `# Memory\n\n${classicText}\n`);
  }
  const controls = data.classic && Array.isArray(data.classic.controls) ? data.classic.controls : [];
  let controlsSaved = null;
  if (controls.length) {
    controlsSaved = add('classic_memory_controls.json', JSON.stringify(controls, null, 2));
  }

  const profile = data.profile || {};
  const prefs = typeof profile.conversation_preferences === 'string' ? profile.conversation_preferences.trim() : '';
  let prefsSaved = null;
  if (prefs) {
    prefsSaved = add('personal_preferences.md', `# Personal preferences\n\nWhat Claude is asked to consider in every response (claude.ai Settings > General).\n\n${prefs}\n`);
  }
  const coworkInstr = typeof profile.cowork_global_instructions === 'string' ? profile.cowork_global_instructions.trim() : '';
  let coworkSaved = null;
  if (coworkInstr) {
    coworkSaved = add('cowork_instructions.md', `# Cowork instructions\n\n${coworkInstr}\n`);
  }

  // README index
  const lines = [];
  const isProject = data.scope === 'project';
  lines.push(isProject ? `# Project memory${options.projectName ? `: ${options.projectName}` : ''}` : '# Claude memory');
  lines.push('');
  lines.push(`Exported from claude.ai on ${exportedAt}.`);
  const mode = data.settings && data.settings.memory_mode;
  if (mode) {
    lines.push(`Memory system: \`${mode}\`${mode === 'melange' ? ' (file based memory)' : ''}.`);
  }
  lines.push('');

  const savedRows = rows.filter(r => r.saved);
  if (savedRows.length) {
    lines.push(`## Memory files (${savedRows.length})`);
    lines.push('');
    const cats = (data.categories || []).slice().sort((a, b) => (a.sort_order || 0) - (b.sort_order || 0));
    const catName = new Map(cats.map(c => [c.id, c.display_name || c.id]));
    const groups = new Map();
    for (const c of cats) groups.set(c.id, []);
    for (const r of savedRows) {
      const key = catName.has(r.file.category_id) ? r.file.category_id : '__other';
      if (!groups.has(key)) groups.set(key, []);
      groups.get(key).push(r);
    }
    for (const [key, list] of groups) {
      if (!list.length) continue;
      lines.push(`### ${key === '__other' ? 'Other' : catName.get(key)}`);
      lines.push('');
      for (const r of list.sort((a, b) => a.saved.localeCompare(b.saved))) {
        const name = r.file.display_name || r.rel;
        const desc = typeof r.file.description === 'string' && r.file.description.trim()
          ? ` - ${r.file.description.trim().replace(/\s+/g, ' ')}`
          : '';
        const date = _memoryDate(r.file.updated_at);
        lines.push(`- [${name}](${encodeURI(r.saved)})${desc}${date ? ` _(updated ${date})_` : ''}`);
      }
      lines.push('');
    }
  }

  const extras = [];
  if (classicSaved) extras.push(`- [Memory summary](${classicSaved})${_memoryDate(data.classic.updated_at) ? ` _(updated ${_memoryDate(data.classic.updated_at)})_` : ''}`);
  if (controlsSaved) extras.push(`- [Memory edits](${controlsSaved})`);
  if (prefsSaved) extras.push(`- [Personal preferences](${prefsSaved})`);
  if (coworkSaved) extras.push(`- [Cowork instructions](${coworkSaved})`);
  if (extras.length) {
    lines.push('## Other');
    lines.push('');
    lines.push(...extras);
    lines.push('');
  }

  const isEmpty = savedRows.length === 0 && extras.length === 0;
  if (isEmpty) {
    lines.push(isProject ? '_This project has no memory yet._' : '_No memory or personal preferences found for this account._');
    lines.push('');
  }

  const errors = (data.errors || []).slice();
  for (const r of rows) {
    if (!r.saved && !errors.some(e => e.includes(r.file.path))) errors.push(`Memory file ${r.file.path}: not readable`);
  }
  if (errors.length) {
    lines.push('## Problems');
    lines.push('');
    for (const e of errors) lines.push(`- ${e}`);
    lines.push('');
  }

  return {
    files: [{ path: 'README.md', content: lines.join('\n') }, ...out],
    fileCount: savedRows.length,
    hasClassic: !!classicSaved,
    hasPreferences: !!prefsSaved,
    isEmpty,
  };
}

// Write memory files into a JSZip folder. options.data skips the fetch
// (used when the browse page got the data through the content script).
async function addMemoryToZipFolder(folder, orgId, options = {}) {
  const data = options.data || await fetchMemoryData(orgId, options);
  const built = buildMemoryExportFiles(data, options);
  for (const f of built.files) folder.file(f.path, f.content);
  return built;
}

// ---------------------------------------------------------------------------
// Claude Code sessions and Cowork projects export
//
// Neither shows up in chat_conversations. Both live on the claude.ai /v1/code
// API, which wants the anthropic-version, anthropic-beta and
// x-organization-uuid headers (it answers 400 without anthropic-version):
//   GET /v1/code/sessions?limit=100              sessions, paged by next_cursor
//   GET /v1/code/sessions/<id>/events?limit=200  events, newest first, ?cursor=
//   GET /v1/code/channels?scope=all              Cowork projects
//   GET /v1/code/channels/<id>/timeline          project feed, newest first
//   GET /v1/code/channels/<id>/threads/<root>    one thread, oldest first
//   GET /v1/code/channels/<id>/artifacts         artifacts made in the project
// Read only: never POST anything to /v1/code (that starts sessions or sends messages).

const CODE_API_BASE = 'https://claude.ai/v1/code';
const CODE_API_BETA = 'ccr-byoc-2025-07-29,ccr-triggers-2026-01-30';
const CODE_FETCH_CONCURRENCY = 3;
const CODE_MAX_PAGES = 500;
const CODE_TOOL_TEXT_LIMIT = 4000;

async function _codeJson(fetchImpl, orgId, path) {
  const res = await fetchImpl(`${CODE_API_BASE}${path}`, {
    credentials: 'include',
    headers: {
      'Accept': 'application/json',
      'anthropic-version': '2023-06-01',
      'anthropic-beta': CODE_API_BETA,
      'x-organization-uuid': orgId,
    },
  });
  if (!res.ok) {
    const err = new Error(`HTTP ${res.status}`);
    err.status = res.status;
    throw err;
  }
  return res.json();
}

// GET a list endpoint and follow next_cursor until it runs out.
async function _codePaged(fetchImpl, orgId, path, limit = null) {
  const items = [];
  const seen = new Set();
  let cursor = null;
  for (let page = 0; page < CODE_MAX_PAGES; page++) {
    const params = [];
    if (limit) params.push(`limit=${limit}`);
    if (cursor) params.push(`cursor=${encodeURIComponent(cursor)}`);
    const url = params.length ? `${path}${path.includes('?') ? '&' : '?'}${params.join('&')}` : path;
    const body = await _codeJson(fetchImpl, orgId, url);
    const data = Array.isArray(body && body.data) ? body.data : [];
    items.push(...data);
    const next = body && body.next_cursor;
    if (!next || !data.length || seen.has(String(next))) break;
    seen.add(String(next));
    cursor = next;
  }
  return items;
}

async function _codeInBatches(items, fn) {
  const out = [];
  for (let i = 0; i < items.length; i += CODE_FETCH_CONCURRENCY) {
    out.push(...await Promise.all(items.slice(i, i + CODE_FETCH_CONCURRENCY).map(fn)));
  }
  return out;
}

// Fetch every Claude Code session and Cowork project with their messages.
// options.onProgress(text) gets short status lines. Never throws: problems
// land in data.errors.
async function fetchCodeSessionsData(orgId, options = {}) {
  const pageFetch = (typeof content !== 'undefined' && content && typeof content.fetch === 'function') ? content.fetch.bind(content) : null;
  const fetchImpl = options.fetchImpl || pageFetch || (typeof fetch === 'function' ? fetch.bind(globalThis) : null);
  const progress = typeof options.onProgress === 'function' ? options.onProgress : () => {};
  const data = { sessions: [], projects: [], errors: [] };
  if (!fetchImpl || !orgId) {
    data.errors.push('Sessions: no organization or fetch available');
    return data;
  }

  let projects = [];
  try {
    const body = await _codeJson(fetchImpl, orgId, '/channels?scope=all');
    projects = Array.isArray(body && body.data) ? body.data.filter(p => p && p.id) : [];
  } catch (e) {
    if (e.status !== 404) data.errors.push(`Cowork projects: ${e.message}`);
  }

  let sessions = [];
  try {
    sessions = await _codePaged(fetchImpl, orgId, '/sessions', 100);
  } catch (e) {
    if (e.status !== 404) data.errors.push(`Claude Code sessions: ${e.message}`);
  }
  // A project's own agent session is exported with the project, not twice
  const projectSessionIds = new Set();
  for (const p of projects) {
    if (p.channel_session_id) projectSessionIds.add(p.channel_session_id);
    if (p.overview_session_id) projectSessionIds.add(p.overview_session_id);
  }
  const seenSessions = new Set();
  sessions = sessions.filter(s => {
    if (!s || !s.id || seenSessions.has(s.id) || projectSessionIds.has(s.id)) return false;
    seenSessions.add(s.id);
    return true;
  });

  let done = 0;
  data.sessions = await _codeInBatches(sessions, async (session) => {
    let events = null;
    try {
      events = await _codePaged(fetchImpl, orgId, `/sessions/${encodeURIComponent(session.id)}/events`, 200);
    } catch (e) {
      data.errors.push(`Session "${session.title || session.id}": ${e.message}`);
    }
    done++;
    progress(`Exporting Claude Code sessions (${done}/${sessions.length})...`);
    return { session, events };
  });

  done = 0;
  data.projects = await _codeInBatches(projects, async (project) => {
    const id = encodeURIComponent(project.id);
    const label = project.name || project.id;
    const entry = { project, timeline: [], threads: {}, artifacts: [], agentEvents: null };
    try {
      entry.timeline = await _codePaged(fetchImpl, orgId, `/channels/${id}/timeline`);
    } catch (e) {
      data.errors.push(`Cowork project "${label}" messages: ${e.message}`);
    }
    for (const msg of entry.timeline) {
      if (!msg || !msg.id || !(Number(msg.reply_count) > 0)) continue;
      try {
        entry.threads[msg.id] = await _codePaged(fetchImpl, orgId, `/channels/${id}/threads/${encodeURIComponent(msg.id)}`);
      } catch (e) {
        data.errors.push(`Cowork project "${label}" thread ${msg.id}: ${e.message}`);
      }
    }
    try {
      const body = await _codeJson(fetchImpl, orgId, `/channels/${id}/artifacts`);
      entry.artifacts = Array.isArray(body && body.data) ? body.data : [];
    } catch (e) {
      if (e.status !== 404) data.errors.push(`Cowork project "${label}" artifacts: ${e.message}`);
    }
    const agentSession = project.channel_session_id || project.overview_session_id;
    if (agentSession) {
      try {
        entry.agentEvents = await _codePaged(fetchImpl, orgId, `/sessions/${encodeURIComponent(agentSession)}/events`, 200);
      } catch (e) {
        data.errors.push(`Cowork project "${label}" agent log: ${e.message}`);
      }
    }
    done++;
    progress(`Exporting Cowork projects (${done}/${projects.length})...`);
    return entry;
  });

  return data;
}

function _codeStr(value) {
  return typeof value === 'string' && value.trim() ? value.trim() : '';
}

function _codeDateTime(value) {
  const s = _codeStr(value);
  return s.length >= 16 ? `${s.slice(0, 10)} ${s.slice(11, 16)} UTC` : s;
}

function _codeText(value) {
  if (typeof value === 'string') return value;
  if (Array.isArray(value)) {
    return value.map(b => {
      if (!b) return '';
      if (b.type === 'text') return b.text || '';
      if (b.type === 'image') return '[image]';
      return JSON.stringify(b);
    }).join('\n');
  }
  if (value == null) return '';
  return JSON.stringify(value, null, 2);
}

function _codeClip(text, limit = CODE_TOOL_TEXT_LIMIT) {
  if (text.length <= limit) return text;
  return `${text.slice(0, limit)}\n... (${text.length - limit} more characters)`;
}

// Fence that can't be closed early by backticks inside the text
function _codeFence(text, lang = '') {
  const longest = Math.max(2, ...(text.match(/`+/g) || []).map(s => s.length));
  const fence = '`'.repeat(longest + 1);
  return `${fence}${lang}\n${text}\n${fence}`;
}

function _codeSortEvents(events) {
  const seen = new Set();
  const out = [];
  for (const e of events || []) {
    if (!e || typeof e !== 'object') continue;
    if (e.event_id) {
      if (seen.has(e.event_id)) continue;
      seen.add(e.event_id);
    }
    out.push(e);
  }
  return out.sort((a, b) => {
    const d = (Number(a.sequence_num) || 0) - (Number(b.sequence_num) || 0);
    return d || String(a.created_at || '').localeCompare(String(b.created_at || ''));
  });
}

// Cowork agents answer through tools; show those posts as plain messages
function _codeProjectPost(block) {
  const name = String(block.name || '');
  const text = block.input && _codeStr(block.input.text);
  if (!text) return null;
  if (/post_message$/.test(name)) return `**Posted to the project:**\n\n${text}`;
  if (/message_thread$/.test(name)) return `**Posted to a thread:**\n\n${text}`;
  return null;
}

// Turn session events into Markdown lines. Keeps user, assistant and tool
// traffic; drops control, rate limit and telemetry events.
function codeEventsToMarkdown(events, options = {}) {
  const includeThinking = !!options.includeThinking;
  const toolNames = new Map();
  const lines = [];
  let speaker = null;
  const head = (who) => {
    if (speaker === who) return;
    lines.push(`## ${who}`, '');
    speaker = who;
  };

  for (const e of _codeSortEvents(events)) {
    const p = e.payload || {};
    const type = e.event_type || p.type;
    const msg = p.message || {};
    if (type === 'user') {
      if (p.isMeta || p.isSynthetic) continue;
      const body = msg.content;
      if (typeof body === 'string') {
        const text = body.trim();
        if (!text) continue;
        if (/^<wake[\s>]/.test(text)) {
          head('Project event');
          lines.push(_codeFence(text), '');
        } else {
          head('You');
          lines.push(text, '');
        }
        continue;
      }
      for (const b of Array.isArray(body) ? body : []) {
        if (!b) continue;
        if (b.type === 'text' && _codeStr(b.text)) {
          head('You');
          lines.push(b.text.trim(), '');
        } else if (b.type === 'image') {
          head('You');
          lines.push('_[image]_', '');
        } else if (b.type === 'tool_result') {
          head('Claude');
          const name = toolNames.get(b.tool_use_id) || 'tool';
          lines.push('<details>', `<summary>${b.is_error ? 'Error from' : 'Result of'} ${name}</summary>`, '', _codeFence(_codeClip(_codeText(b.content))), '', '</details>', '');
        }
      }
    } else if (type === 'assistant') {
      const blocks = Array.isArray(msg.content) ? msg.content : [];
      for (const b of blocks) {
        if (!b) continue;
        if (b.type === 'text' && _codeStr(b.text)) {
          head('Claude');
          lines.push(b.text.trim(), '');
        } else if (b.type === 'thinking' && includeThinking && _codeStr(b.thinking)) {
          head('Claude');
          lines.push('<details>', '<summary>Thinking</summary>', '', b.thinking.trim(), '', '</details>', '');
        } else if (b.type === 'tool_use') {
          head('Claude');
          if (b.id) toolNames.set(b.id, b.name || 'tool');
          const posted = _codeProjectPost(b);
          if (posted) {
            lines.push(posted, '');
          } else {
            lines.push(`**Tool:** \`${b.name || 'tool'}\``, '', _codeFence(_codeClip(JSON.stringify(b.input == null ? {} : b.input, null, 2)), 'json'), '');
          }
        }
      }
    } else if (type === 'result' && p.is_error) {
      head('Claude');
      lines.push(`> Turn ended with an error${p.subtype ? ` (${p.subtype})` : ''}.`, '');
    }
  }
  return lines;
}

function _codeRepos(sources) {
  const out = [];
  for (const src of Array.isArray(sources) ? sources : []) {
    const url = src && _codeStr(src.url);
    if (!url) continue;
    const rev = _codeStr(src.revision).replace(/^refs\/heads\//, '');
    out.push(rev ? `${url} (${rev})` : url);
  }
  return out;
}

function buildCodeSessionMarkdown(entry, options = {}) {
  const s = (entry && entry.session) || {};
  const cfg = s.config || {};
  const lines = [`# ${_codeStr(s.title) || 'Untitled session'}`, ''];
  if (s.id) lines.push(`- Session: \`${s.id}\``);
  if (_codeStr(s.created_at)) lines.push(`- Created: ${_codeDateTime(s.created_at)}`);
  const last = _codeStr(s.last_event_at) || _codeStr(s.updated_at);
  if (last) lines.push(`- Last activity: ${_codeDateTime(last)}`);
  if (_codeStr(cfg.origin)) lines.push(`- Started from: ${cfg.origin}`);
  if (_codeStr(s.environment_kind)) lines.push(`- Environment: ${s.environment_kind}`);
  if (_codeStr(cfg.model)) lines.push(`- Model: ${cfg.model}`);
  const repos = _codeRepos(cfg.sources);
  if (repos.length) lines.push(`- Repository: ${repos.join(', ')}`);
  if (_codeStr(s.status)) lines.push(`- Status: ${s.status}${_codeStr(s.status_bucket) ? ` (${s.status_bucket})` : ''}`);
  lines.push('', '---', '');
  if (!Array.isArray(entry && entry.events)) {
    lines.push('_The messages of this session could not be downloaded._', '');
  } else {
    const body = codeEventsToMarkdown(entry.events, options);
    if (body.length) lines.push(...body);
    else lines.push('_No messages in this session._', '');
  }
  return lines.join('\n');
}

function _codeAuthor(msg, project, members) {
  if (msg.author_agent_id) return 'Claude';
  const acct = msg.author_account_id;
  if (acct && project.membership && project.membership.account_id === acct) return 'You';
  if (acct && members.has(acct)) return members.get(acct);
  return acct ? 'Member' : 'Unknown';
}

function _codeProjectMessage(msg, project, members, lines, options = {}) {
  const when = _codeDateTime(msg.created_at);
  lines.push(`### ${_codeAuthor(msg, project, members)}${when ? `, ${when}` : ''}`, '');
  const body = _codeStr(msg.body);
  if (body) lines.push(body, '');
  const attachments = Array.isArray(msg.attachments) ? msg.attachments : [];
  if (attachments.length) {
    lines.push('Attachments:');
    for (const a of attachments) {
      const size = Number(a && a.size_bytes);
      lines.push(`- ${(a && (a.filename || a.file_id)) || 'file'}${size ? ` (${Math.round(size / 1024)} KB)` : ''}`);
    }
    lines.push('');
  }
  const outputs = Array.isArray(msg.attached_outputs) ? msg.attached_outputs : [];
  if (outputs.length) {
    lines.push('Outputs:');
    for (const o of outputs) {
      const name = (o && (o.filename || o.path || o.id)) || 'output';
      lines.push(o && _codeStr(o.href) ? `- [${name}](${o.href})` : `- ${name}`);
    }
    lines.push('');
  }
  if (options.threadLink) lines.push(options.threadLink, '');
}

function _codeSafeName(name, fallback) {
  const s = String(name || '').replace(/[<>:"/\\|?*\x00-\x1f]/g, '_').replace(/\s+/g, ' ').trim().slice(0, 100).replace(/[. ]+$/, '');
  return s || fallback;
}

// Turn fetchCodeSessionsData() output into files.
// Returns { files: [{ path, content }], sessionCount, projectCount, isEmpty }.
// Paths are relative to the export root: _claude_code_sessions/ and _cowork_projects/.
function buildCodeSessionsExportFiles(data, options = {}) {
  data = data || {};
  const exportedAt = options.exportedAt || new Date().toLocaleString();
  const files = [];
  const used = new Set();
  const unique = (dir, base, ext) => {
    let name = `${base}${ext}`;
    let n = 2;
    while (used.has(`${dir}/${name}`.toLowerCase())) name = `${base}_${n++}${ext}`;
    used.add(`${dir}/${name}`.toLowerCase());
    return `${dir}/${name}`;
  };

  // Claude Code sessions, newest first in the index
  const sessions = (data.sessions || []).filter(e => e && e.session)
    .sort((a, b) => String(b.session.created_at || '').localeCompare(String(a.session.created_at || '')));
  const sessionRows = [];
  for (const entry of sessions) {
    const s = entry.session;
    const date = _memoryDate(s.created_at);
    const base = _codeSafeName(`${date ? `${date} ` : ''}${s.title || s.id}`, 'session');
    const path = unique('_claude_code_sessions', base, '.md');
    files.push({ path, content: buildCodeSessionMarkdown(entry, options) });
    sessionRows.push({ s, rel: path.slice('_claude_code_sessions/'.length) });
  }
  if (sessionRows.length) {
    const idx = ['# Claude Code sessions', '', `Exported from claude.ai on ${exportedAt}.`, '', `${sessionRows.length} session${sessionRows.length === 1 ? '' : 's'}, newest first.`, ''];
    for (const { s, rel } of sessionRows) {
      const bits = [_memoryDate(s.created_at), _codeStr(s.config && s.config.origin), _codeStr(s.environment_kind)].filter(Boolean);
      idx.push(`- [${_codeStr(s.title) || s.id}](${encodeURI(rel)})${bits.length ? ` _(${bits.join(', ')})_` : ''}`);
    }
    idx.push('');
    files.unshift({ path: '_claude_code_sessions/README.md', content: idx.join('\n') });
  }

  // Cowork projects: one folder each
  const projects = (data.projects || []).filter(e => e && e.project);
  const projectRows = [];
  for (const entry of projects) {
    const p = entry.project;
    const dir = unique('_cowork_projects', _codeSafeName(p.name || p.id, 'project'), '');
    const members = new Map();
    for (const m of [...(Array.isArray(p.members) ? p.members : []), ...(Array.isArray(p.guests) ? p.guests : [])]) {
      const acct = m && (m.account_id || m.id);
      const name = m && (_codeStr(m.display_name) || _codeStr(m.full_name) || _codeStr(m.name));
      if (acct && name) members.set(acct, name);
    }

    const lines = [`# ${_codeStr(p.name) || 'Untitled project'}`, ''];
    if (_codeStr(p.topic)) lines.push(p.topic.trim(), '');
    if (_codeStr(p.created_at)) lines.push(`- Created: ${_codeDateTime(p.created_at)}`);
    if (_codeStr(p.last_activity_at)) lines.push(`- Last activity: ${_codeDateTime(p.last_activity_at)}`);
    if (_codeStr(p.visibility)) lines.push(`- Visibility: ${p.visibility}`);
    if (typeof p.memory_enabled === 'boolean') lines.push(`- Project memory: ${p.memory_enabled ? 'on' : 'off'}`);
    if (p.archived_at) lines.push(`- Archived: ${_codeDateTime(p.archived_at)}`);
    lines.push('');

    const timeline = (entry.timeline || []).filter(Boolean)
      .sort((a, b) => String(a.created_at || '').localeCompare(String(b.created_at || '')));
    let threadCount = 0;
    lines.push('## Messages', '');
    if (!timeline.length) lines.push('_No messages._', '');
    for (const msg of timeline) {
      const thread = entry.threads && entry.threads[msg.id];
      let threadLink = '';
      if (Array.isArray(thread) && thread.length) {
        threadCount++;
        const tpath = `threads/${_codeSafeName(msg.id, `thread_${threadCount}`)}.md`;
        const tlines = [`# Thread in ${_codeStr(p.name) || 'project'}`, ''];
        const sorted = thread.filter(Boolean).sort((a, b) => String(a.created_at || '').localeCompare(String(b.created_at || '')));
        for (const t of sorted) _codeProjectMessage(t, p, members, tlines);
        files.push({ path: `${dir}/${tpath}`, content: tlines.join('\n') });
        const replies = Math.max(0, sorted.length - 1);
        threadLink = `_Thread with ${replies} ${replies === 1 ? 'reply' : 'replies'}: [open](${tpath})_`;
      }
      _codeProjectMessage(msg, p, members, lines, { threadLink });
    }

    const artifacts = (entry.artifacts || []).filter(Boolean);
    if (artifacts.length) {
      lines.push('## Artifacts', '');
      for (const a of artifacts) {
        const title = _codeStr(a.title) || a.slug || 'artifact';
        const date = _memoryDate(a.updated_at);
        lines.push(`${_codeStr(a.url) ? `- [${title}](${a.url})` : `- ${title}`}${date ? ` _(updated ${date})_` : ''}`);
      }
      lines.push('');
    }

    const agentBody = Array.isArray(entry.agentEvents) ? codeEventsToMarkdown(entry.agentEvents, options) : [];
    if (agentBody.length) {
      files.push({
        path: `${dir}/agent_log.md`,
        content: [`# Agent log: ${_codeStr(p.name) || 'project'}`, '', 'What the project agent saw and did behind the messages: wake ups, tool calls and results.', '', '---', '', ...agentBody].join('\n'),
      });
      lines.push('Agent work log: [agent_log.md](agent_log.md)', '');
    }

    files.push({ path: `${dir}/README.md`, content: lines.join('\n') });
    projectRows.push({ p, rel: dir.slice('_cowork_projects/'.length), count: timeline.length });
  }
  if (projectRows.length) {
    const idx = ['# Cowork projects', '', `Exported from claude.ai on ${exportedAt}.`, ''];
    for (const { p, rel, count } of projectRows) {
      idx.push(`- [${_codeStr(p.name) || p.id}](${encodeURI(rel)}/README.md) _(${count} message${count === 1 ? '' : 's'})_`);
    }
    idx.push('');
    files.push({ path: '_cowork_projects/README.md', content: idx.join('\n') });
  }

  const errors = data.errors || [];
  if (errors.length) {
    const target = sessionRows.length || !projectRows.length ? '_claude_code_sessions/_problems.md' : '_cowork_projects/_problems.md';
    files.push({ path: target, content: ['# Problems during export', '', ...errors.map(e => `- ${e}`), ''].join('\n') });
  }

  return {
    files,
    sessionCount: sessionRows.length,
    projectCount: projectRows.length,
    isEmpty: sessionRows.length === 0 && projectRows.length === 0,
  };
}

// Write sessions and Cowork projects into the root of a JSZip archive.
// options.data skips the fetch (the browse page gets built files instead).
async function addCodeSessionsToZip(zip, orgId, options = {}) {
  const data = options.data || await fetchCodeSessionsData(orgId, options);
  const built = buildCodeSessionsExportFiles(data, options);
  for (const f of built.files) zip.file(f.path, f.content);
  return built;
}

// ---------------------------------------------------------------------------
// Export All progress
//
// Export All runs in the claude.ai tab's content script, not in the popup, so
// it keeps going when the popup closes. The content script reports progress to
// background.js, which keeps it in chrome.storage.local under exportAllState
// (and on the toolbar badge). The popup reads it back with this helper.
//
// State: { status: 'running' | 'done' | 'error' | 'stopped', phase: 'list' |
// 'chats' | 'memory' | 'sessions' | 'zip', current, total, message, count,
// warnings, error, startedAt, updatedAt, finishedAt, tabId, seen }

const EXPORT_ALL_STATE_KEY = 'exportAllState';
const EXPORT_ALL_RECENT_MS = 10 * 60 * 1000;

function exportAllPercent(state) {
  if (!state || state.status !== 'running' || state.phase !== 'chats') return null;
  const total = Number(state.total) || 0;
  if (total <= 0) return null;
  return Math.max(0, Math.min(99, Math.floor((Number(state.current) || 0) / total * 100)));
}

// Popup status line for the stored state. Returns null when there's nothing
// worth showing (no export yet, or the last one ended a while ago).
function describeExportAllState(state, now = Date.now()) {
  if (!state || typeof state !== 'object' || !state.status) return null;
  if (state.status === 'running') {
    return {
      running: true,
      type: 'info',
      text: `${state.message || 'Export All is running...'} You can close this popup: progress also shows on the claude.ai page. Keep that tab open until the ZIP downloads.`,
    };
  }
  const ended = Date.parse(state.finishedAt || state.updatedAt || '');
  if (!ended || now - ended > EXPORT_ALL_RECENT_MS) return null;
  const when = new Date(ended).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
  if (state.status === 'done') {
    if (state.warnings) {
      return { running: false, type: 'info', text: `Export All finished at ${when}. ${state.warnings}` };
    }
    const n = Number(state.count) || 0;
    return { running: false, type: 'success', text: `Export All finished at ${when}: ${n} conversation${n === 1 ? '' : 's'} exported. The ZIP is in your downloads.` };
  }
  if (state.status === 'stopped') {
    return { running: false, type: 'error', text: `Export All stopped at ${when}. ${state.message || 'The claude.ai tab running it was closed or reloaded.'}` };
  }
  return { running: false, type: 'error', text: `Export All failed at ${when}: ${state.error || state.message || 'unknown error'}` };
}

// ---------------------------------------------------------------------------
// Rating and GitHub star prompt
//
// A small card in the popup, never on claude.ai pages. It only shows to people
// who clearly use the extension (installed a few days ago, several chats
// exported), never while an export runs or right after one failed. Rating or
// starring ends it for good, "Not now" waits 30 days, "Don't ask again" ends it.
// If the card is simply ignored on 3 different days it backs off for 30 days,
// and after 3 back-offs it stops asking. State lives in chrome.storage.local.

const FEEDBACK_STATE_KEY = 'feedbackPrompt';
const FEEDBACK_MIN_DAYS = 3;
const FEEDBACK_MIN_EXPORTS = 5;
const FEEDBACK_SNOOZE_DAYS = 30;
const FEEDBACK_MAX_SNOOZES = 3;
const FEEDBACK_VIEW_DAYS = 3;
const GITHUB_REPO_URL = 'https://github.com/nvspavankalyanch/clawdkit';
const _FEEDBACK_DAY_MS = 24 * 60 * 60 * 1000;

// ctx: { feedback, installedAt, exportedCount, exportAllState }
function shouldShowFeedbackPrompt(ctx = {}, now = Date.now()) {
  const fb = (ctx && ctx.feedback) || {};
  if (fb.done || fb.neverAsk) return false;
  if ((Number(fb.snoozeCount) || 0) >= FEEDBACK_MAX_SNOOZES) return false;
  const snoozeUntil = Date.parse(fb.snoozeUntil || '');
  if (snoozeUntil && snoozeUntil > now) return false;
  const installed = Date.parse((ctx && ctx.installedAt) || '');
  if (!installed || now - installed < FEEDBACK_MIN_DAYS * _FEEDBACK_DAY_MS) return false;
  if ((Number(ctx.exportedCount) || 0) < FEEDBACK_MIN_EXPORTS) return false;
  const ex = ctx.exportAllState;
  if (ex && ex.status === 'running') return false;
  if (ex && (ex.status === 'error' || ex.status === 'stopped') && !ex.seen) return false;
  return true;
}

// action: 'view' (card was shown), 'rate', 'star', 'later', 'never'
function nextFeedbackState(fb, action, now = Date.now()) {
  const s = { ...(fb || {}) };
  const iso = new Date(now).toISOString();
  if (action === 'rate' || action === 'star') {
    s.done = true;
    s[action === 'rate' ? 'ratedAt' : 'starredAt'] = iso;
  } else if (action === 'never') {
    s.neverAsk = true;
  } else if (action === 'later') {
    s.snoozeCount = (Number(s.snoozeCount) || 0) + 1;
    s.snoozeUntil = new Date(now + FEEDBACK_SNOOZE_DAYS * _FEEDBACK_DAY_MS).toISOString();
    s.viewDays = 0;
    delete s.lastViewAt;
  } else if (action === 'view') {
    const last = Date.parse(s.lastViewAt || '');
    if (!last || now - last >= 20 * 60 * 60 * 1000) {
      s.viewDays = (Number(s.viewDays) || 0) + 1;
      s.lastViewAt = iso;
    }
    // Shown on enough days without an answer: take the hint and back off
    if (s.viewDays >= FEEDBACK_VIEW_DAYS) return nextFeedbackState(s, 'later', now);
  }
  return s;
}

// Review page of this extension's store listing. runtimeId is chrome.runtime.id:
// the Chrome Web Store item ID, or the add-on GUID on Firefox (AMO accepts it).
function feedbackStoreUrl(runtimeId, isFirefox) {
  if (isFirefox) return `https://addons.mozilla.org/firefox/addon/${encodeURIComponent(runtimeId || '')}/reviews/`;
  return `https://chromewebstore.google.com/detail/${encodeURIComponent(runtimeId || '')}/reviews`;
}

// Functions are available globally in the browser context
// In Node (vitest), expose them via module.exports for testing
if (typeof module !== 'undefined' && module.exports) {
  module.exports = {
    getCurrentBranch,
    convertToMarkdown,
    convertToText,
    convertToObsidian,
    obsidianFilename,
    _mdToHtml,
    _inlineHtml,
    convertToHTML,
    exportConversationToPdf,
    downloadFile,
    extractArtifactsFromMessage,
    extractArtifactsFromText,
    extractArtifacts,
    getFileExtension,
    isProgrammingLanguage,
    convertArtifactFormat,
    extractArtifactFiles,
    ARTIFACT_LINK_RE,
    ARTIFACT_KIND_LABELS,
    ARTIFACT_TYPE_SLUGS,
    classifyArtifactKind,
    extractArtifactRefsFromMessage,
    collectArtifactRefs,
    buildLibraryArtifactsManifest,
    extractAttachmentFiles,
    collectConversationFiles,
    fetchMemoryData,
    buildMemoryExportFiles,
    addMemoryToZipFolder,
    fetchCodeSessionsData,
    codeEventsToMarkdown,
    buildCodeSessionMarkdown,
    buildCodeSessionsExportFiles,
    addCodeSessionsToZip,
    EXPORT_ALL_STATE_KEY,
    exportAllPercent,
    describeExportAllState,
    FEEDBACK_STATE_KEY,
    GITHUB_REPO_URL,
    shouldShowFeedbackPrompt,
    nextFeedbackState,
    feedbackStoreUrl,
    DEFAULT_MODEL_TIMELINE,
    inferModel,
    formatModelName,
    getModelBadgeClass,
    backupExtensionData,
    importBackup,
    mergeStorageData,
    sanitizeForDiagnostics,
  };
}
