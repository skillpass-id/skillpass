const FREE_QUOTA = 100 * 1024 * 1024;

function fmtBytes(n) {
  if (!n || n <= 0) return "0 B";
  const units = ["B", "KB", "MB", "GB", "TB"];
  let v = n;
  let i = 0;
  while (v >= 1024 && i < units.length - 1) {
    v /= 1024;
    i += 1;
  }
  return `${v.toFixed(i === 0 ? 0 : 1)} ${units[i]}`;
}

async function decodeBundleBytes(buffer) {
  const bytes = new Uint8Array(buffer);
  const isGzip = bytes.length >= 2 && bytes[0] === 0x1f && bytes[1] === 0x8b;
  if (isGzip) {
    if (typeof DecompressionStream === "undefined") {
      throw new Error("A böngésző nem támogatja a gzip kibontást (használj modern Chrome/Safari/Firefox-ot).");
    }
    const ds = new DecompressionStream("gzip");
    const stream = new Blob([bytes]).stream().pipeThrough(ds);
    const text = await new Response(stream).text();
    return { parsed: JSON.parse(text), compressedSize: bytes.length };
  }
  const text = new TextDecoder().decode(bytes);
  return { parsed: JSON.parse(text), compressedSize: bytes.length };
}

function renderPortal(bundle, compressedSize) {
  const drives = Array.isArray(bundle.drives) ? bundle.drives : [];
  const quota = bundle.free_quota_bytes || FREE_QUOTA;
  const pct = Math.min(100, Math.round((compressedSize / Math.max(1, quota)) * 100));

  document.getElementById("quotaLabel").textContent = `${fmtBytes(compressedSize)} / ${fmtBytes(quota)} (${pct}%)`;
  document.getElementById("quotaFill").style.width = `${Math.max(1, pct)}%`;

  const totalFiles = drives.reduce((a, d) => a + (d.summary?.file_count || 0), 0);
  const totalUsed = drives.reduce((a, d) => a + (d.summary?.used_bytes || 0), 0);
  const bitrot = drives.reduce((a, d) => a + (d.summary?.last_bitrot_count || 0), 0);

  document.getElementById("kpiGrid").innerHTML = `
    <div class="kpi-card"><span class="muted">Szinkronizált meghajtók</span><strong>${drives.length} db</strong></div>
    <div class="kpi-card"><span class="muted">Összes indexelt fájl</span><strong>${totalFiles} db</strong></div>
    <div class="kpi-card"><span class="muted">Indexelt adatvagyon</span><strong>${fmtBytes(totalUsed)}</strong></div>
    <div class="kpi-card"><span class="muted">Bit-rot riasztások</span><strong>${bitrot} db</strong></div>
  `;

  document.getElementById("drivesGrid").innerHTML = drives
    .map((d) => {
      const s = d.summary;
      return `
        <div class="drive-card">
          <div style="display:flex;justify-content:space-between;align-items:center;">
            <strong>${s.label}</strong>
            <span class="badge ${s.last_bitrot_count > 0 ? "danger" : "ok"}">
              ${s.last_bitrot_count > 0 ? `${s.last_bitrot_count} bit-rot` : "Integritás OK"}
            </span>
          </div>
          <div class="muted" style="margin:6px 0;">
            ${s.manufacturer} · ${s.model} · <code>${s.bus_type}</code> · SN: <code>${s.serial_masked}</code>
          </div>
          <div class="muted">
            ${s.file_count} fájl · ${s.folder_count} mappa · ${fmtBytes(s.used_bytes)} foglalt
          </div>
          <div class="muted" style="margin-top:4px;">
            Utolsó gép: <strong>${s.last_device_name}</strong> (${s.last_user_label})
          </div>
        </div>
      `;
    })
    .join("");

  const topFiles = [];
  const changes = [];
  for (const d of drives) {
    for (const f of d.largest_files || []) {
      topFiles.push({ label: d.summary.label, ...f });
    }
    for (const c of d.change_events || []) {
      changes.push({ label: d.summary.label, ...c });
    }
  }
  topFiles.sort((a, b) => b.size - a.size);
  changes.sort((a, b) => b.detected_at_ms - a.detected_at_ms);

  document.getElementById("topFilesBody").innerHTML = topFiles
    .slice(0, 50)
    .map(
      (f) => `<tr><td>${f.label}</td><td><code>${f.rel_path}</code></td><td>${fmtBytes(f.size)}</td></tr>`
    )
    .join("");

  document.getElementById("changesBody").innerHTML = changes
    .slice(0, 80)
    .map(
      (c) => `<tr>
        <td>${c.label}</td>
        <td><span class="badge ${c.event_type === "bitrot" ? "danger" : "ok"}">${c.event_type}</span></td>
        <td><code>${c.rel_path}</code></td>
        <td>${new Date(c.detected_at_ms).toLocaleString()}</td>
      </tr>`
    )
    .join("");

  document.getElementById("dashboard").classList.remove("hidden");
  document.getElementById("statusMsg").textContent = `Csomag betöltve (${drives.length} meghajtó, ${fmtBytes(compressedSize)} tömörített méret).`;
}

document.getElementById("bundleFileInput").addEventListener("change", async (ev) => {
  const file = ev.target.files?.[0];
  if (!file) return;
  try {
    const buf = await file.arrayBuffer();
    const { parsed, compressedSize } = await decodeBundleBytes(buf);
    renderPortal(parsed, compressedSize);
  } catch (err) {
    document.getElementById("statusMsg").textContent = `Hiba: ${err.message || err}`;
  }
});

document.getElementById("loadUrlBtn").addEventListener("click", async () => {
  const url = document.getElementById("s3UrlInput").value.trim();
  if (!url) return;
  document.getElementById("statusMsg").textContent = "Letöltés S3-ról…";
  try {
    const resp = await fetch(url);
    if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
    const buf = await resp.arrayBuffer();
    const { parsed, compressedSize } = await decodeBundleBytes(buf);
    renderPortal(parsed, compressedSize);
  } catch (err) {
    document.getElementById("statusMsg").textContent = `S3 betöltési hiba: ${err.message || err}`;
  }
});
