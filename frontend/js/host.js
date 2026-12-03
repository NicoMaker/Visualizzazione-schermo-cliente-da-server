/* Lato HOST: mostra codice/link e, quando il cliente condivide, il suo schermo (WebRTC). */
(() => {
  const $ = (id) => document.getElementById(id);
  const els = {
    body: $("body"),
    setup: $("setup"),
    live: $("live"),
    video: $("remote"),
    stage: $("stage"),
    liveInfo: $("liveInfo"),
    liveStats: $("liveStats"),
    liveKick: $("liveKick"),
    fsBtn: $("fsBtn"),
    ctlInfo: $("ctlInfo"),
    zoomIn: $("zoomIn"),
    zoomOut: $("zoomOut"),
    zoomReset: $("zoomReset"),
    chatPanel: $("chatPanel"),
    chatToggle: $("chatToggle"),
    chatBadge: $("chatBadge"),
    fsPrompt: $("fsPrompt"),
    fsAuto: $("fsAuto"),
    badge: $("stateBadge"),
    otpCode: $("otpCode"),
    otpBar: $("otpBar"),
    otpTimer: $("otpTimer"),
    otpNew: $("otpNew"),
    links: $("links"),
    linkNote: $("linkNote"),
    linkNew: $("linkNew"),
    certNote: $("certNote"),
    sessionEmpty: $("sessionEmpty"),
    sessionBox: $("sessionBox"),
    sState: $("sState"),
    sIp: $("sIp"),
    sBrowser: $("sBrowser"),
    sSince: $("sSince"),
    kickBtn: $("kickBtn"),
  };

  let state = null; // ultimo stato dal server
  let renderedLinks = "";
  let showingLive = false;

  const post = (url, body) =>
    fetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      credentials: "same-origin",
      body: JSON.stringify(body || {}),
    }).then((r) => r.json().catch(() => ({})));

  /** Copia negli appunti anche su HTTP / rete locale (dove navigator.clipboard non esiste). */
  async function copyText(text) {
    if (navigator.clipboard && window.isSecureContext) {
      try {
        await navigator.clipboard.writeText(text);
        return true;
      } catch {
        /* provo il metodo alternativo */
      }
    }
    const ta = document.createElement("textarea");
    ta.value = text;
    ta.setAttribute("readonly", "");
    ta.style.cssText =
      "position:fixed;top:0;left:0;width:1px;height:1px;opacity:0;";
    document.body.append(ta);
    ta.focus();
    ta.select();
    ta.setSelectionRange(0, text.length);
    let ok = false;
    try {
      ok = document.execCommand("copy");
    } catch {
      ok = false;
    }
    ta.remove();
    return ok;
  }

  /* ------------------------------------------------------------ */
  /* Stato (HTTP, ogni secondo): OTP, link, dati del cliente       */
  /* ------------------------------------------------------------ */
  function renderLinks(links) {
    const entries = [
      ["Da internet", links.public],
      ["Rete locale (stesso Wi-Fi/ufficio)", links.local],
      ["Prova su questo PC", links.localhost],
    ].filter(([, url]) => url);

    const signature = JSON.stringify(entries);
    if (signature === renderedLinks) return;
    renderedLinks = signature;

    els.links.textContent = "";
    for (const [label, url] of entries) {
      const item = document.createElement("div");
      item.className = "link-item";

      const text = document.createElement("div");
      const small = document.createElement("small");
      small.textContent = label;
      const code = document.createElement("code");
      code.textContent = url;
      text.append(small, code);

      const copy = document.createElement("button");
      copy.type = "button";
      copy.className = "btn ghost";
      copy.textContent = "Copia";
      copy.addEventListener("click", async () => {
        const ok = await copyText(url);
        if (!ok) {
          // ultima risorsa: seleziono il link così basta premere Ctrl+C
          const range = document.createRange();
          range.selectNodeContents(code);
          const sel = getSelection();
          sel.removeAllRanges();
          sel.addRange(range);
        }
        copy.textContent = ok ? "Copiato ✓" : "Premi Ctrl+C";
        setTimeout(() => (copy.textContent = "Copia"), 1800);
      });

      item.append(text, copy);
      els.links.append(item);
    }
  }

  function describe(s) {
    if (!s) return "Nessuno è collegato.";
    if (peer.connected === false)
      return "Il cliente ha lasciato la pagina (può ricaricarla)";
    if (!s.sharing)
      return "Ha inserito il codice, in attesa che scelga cosa condividere";
    return rtc.live
      ? "Sta condividendo lo schermo"
      : "Sta condividendo, collegamento in corso…";
  }

  function render(next) {
    state = next;
    if (!next.session) clearChat();
    else flushRead();

    els.otpCode.replaceChildren(
      ...[...state.otp.code].map((d) => {
        const c = document.createElement("span");
        c.textContent = d;
        return c;
      }),
    );
    els.otpCode.setAttribute("aria-label", "Codice " + state.otp.code);
    els.otpTimer.textContent = "Scade tra " + state.otp.remaining + " s";
    els.otpBar.style.width =
      Math.round((state.otp.remaining / state.otp.ttl) * 100) + "%";
    els.otpBar.classList.toggle("low", state.otp.remaining <= 15);

    renderLinks(state.links);
    els.linkNew.disabled = state.tokenFixed;
    els.linkNote.textContent = state.tokenFixed
      ? "Link fisso impostato nel file .env"
      : "Il link resta valido finché non lo rigeneri.";
    els.certNote.hidden = !state.selfSigned;

    const s = state.session;
    els.badge.textContent = !s
      ? "In attesa"
      : rtc.live
        ? "Schermo in diretta"
        : "Cliente collegato";
    els.badge.classList.toggle("live", !!s);
    els.sessionEmpty.hidden = !!s;
    els.sessionBox.hidden = !s;
    if (s) {
      els.sState.textContent = describe(s);
      els.sIp.textContent = s.ip;
      els.sBrowser.textContent = s.browser || "—";
      els.sSince.textContent = new Date(s.since).toLocaleTimeString("it-IT");
      els.liveInfo.textContent = s.ip;
    }
    updateView();
  }

  async function refresh() {
    try {
      const res = await fetch("/api/host/state", {
        credentials: "same-origin",
      });
      if (res.ok) render(await res.json());
      else if (res.status === 401) location.reload();
    } catch {
      els.badge.textContent = "Server non raggiungibile";
      els.badge.classList.remove("live");
    }
  }

  /** Alterna la schermata di attesa e quella dello schermo live. */
  function updateView() {
    const live = rtc.live && !!(state && state.session);
    if (live === showingLive) return;
    showingLive = live;
    els.live.hidden = !live;
    els.setup.hidden = live;
    els.body.classList.toggle("is-live", live);
    if (live) {
      els.video.play().catch(() => {});
      autoFullscreen();
    } else {
      disarmFullscreen();
      if (document.fullscreenElement) document.exitFullscreen().catch(() => {});
    }
  }

  /* ------------------------------------------------------------ */
  /* Schermo intero automatico                                    */
  /* ------------------------------------------------------------ */
  // I browser permettono il fullscreen solo dopo un gesto dell'utente (click/tasto).
  // Provo subito; se il browser rifiuta, mostro "Tocca per schermo intero" e
  // al primo click/tasto in qualsiasi punto della pagina entro in schermo intero.
  const FS_KEY = "autoFullscreen";
  const autoFsOn = () => {
    try {
      return localStorage.getItem(FS_KEY) !== "0";
    } catch {
      return true;
    }
  };
  let fsArmed = false;

  function enterFullscreen() {
    if (document.fullscreenElement) return Promise.resolve();
    const el = els.stage;
    const req = el.requestFullscreen || el.webkitRequestFullscreen;
    if (!req) return Promise.reject(new Error("non supportato"));
    return Promise.resolve(req.call(el));
  }

  function onFsGesture() {
    disarmFullscreen();
    enterFullscreen().catch(() => {});
  }

  function disarmFullscreen() {
    fsArmed = false;
    els.fsPrompt.hidden = true;
    document.removeEventListener("pointerdown", onFsGesture, true);
    document.removeEventListener("keydown", onFsGesture, true);
  }

  function armFullscreen() {
    if (fsArmed || document.fullscreenElement) return;
    fsArmed = true;
    els.fsPrompt.hidden = false;
    document.addEventListener("pointerdown", onFsGesture, true);
    document.addEventListener("keydown", onFsGesture, true);
  }

  function autoFullscreen() {
    if (!autoFsOn() || document.fullscreenElement) return;
    enterFullscreen().catch(armFullscreen);
  }

  function syncFsUi() {
    const on = !!document.fullscreenElement;
    els.fsBtn.textContent = on ? "Esci da schermo intero" : "Schermo intero";
    if (on) disarmFullscreen();
  }
  document.addEventListener("fullscreenchange", () => {
    syncFsUi();
    // se l'utente esce volontariamente con Esc, non lo rimetto in automatico
    if (!document.fullscreenElement && showingLive) disarmFullscreen();
  });

  /* ------------------------------------------------------------ */
  /* Signaling + WebRTC                                           */
  /* ------------------------------------------------------------ */
  let ws = null;
  let retries = 0;
  let iceServers = [];
  let peer = { connected: false, sharing: false };
  const rtc = { pc: null, id: null, pending: [], live: false };
  let queue = Promise.resolve(); // i messaggi di signaling vengono elaborati in ordine
  let statsTimer = null;
  /* ---- Chat (due viste: pannello di attesa e finestra sul video) ---- */
  const chatViews = [
    { log: $("chatLog"), input: $("chatInput"), btn: $("chatSend") },
    { log: $("chatLog2"), input: $("chatInput2"), btn: $("chatSend2") },
  ];
  let unread = 0;
  const timeNow = (ts) =>
    new Date(ts || Date.now()).toLocaleTimeString("it-IT", {
      hour: "2-digit",
      minute: "2-digit",
    });

  const newId = () => Math.random().toString(36).slice(2, 12);
  const sentLabels = new Map(); // id -> {els:[small,small], base}
  let pendingRead = [];

  // Stati come WhatsApp: ... (invio) -> ✓ (server) -> ✓✓ (consegnato) -> ✓✓ blu (letto)
  const RANK = { sent: 1, delivered: 2, read: 3 };
  const TICKS = { sent: " · ✓", delivered: " · ✓✓", read: " · ✓✓ Letto" };
  function paint(el, base, status) {
    el.textContent = base + TICKS[status];
    el.classList.toggle("read", status === "read");
  }
  function setStatus(ids, status) {
    for (const id of ids) {
      const l = sentLabels.get(id);
      if (!l || l.rank >= RANK[status]) continue;
      l.rank = RANK[status];
      for (const el of l.els) paint(el, l.base, status);
    }
  }

  // "Letto" = pagina in primo piano e chat visibile (pannello di attesa, oppure finestra chat aperta)
  function flushRead() {
    if (!pendingRead.length || document.visibilityState !== "visible") return;
    if (showingLive && els.chatPanel.hidden) return;
    if (!ws || ws.readyState !== WebSocket.OPEN) return;
    send({ type: "read", ids: pendingRead });
    pendingRead = [];
  }
  document.addEventListener("visibilitychange", flushRead);
  window.addEventListener("focus", flushRead);

  function clearChat() {
    sentLabels.clear();
    pendingRead = [];
    for (const v of chatViews) {
      if (!v.log.childElementCount) continue;
      v.log.textContent = "";
    }
    unread = 0;
    els.chatBadge.hidden = true;
  }

  function addChat(kind, text, ts, id) {
    const entry = { els: [], base: "", rank: 0 };
    for (const v of chatViews) {
      const item = document.createElement("div");
      item.className = "chat-msg " + kind;
      item.append(document.createTextNode(text));
      if (kind !== "sys") {
        const t = document.createElement("small");
        entry.base = (kind === "me" ? "Tu" : "Cliente") + " · " + timeNow(ts);
        t.textContent = kind === "me" ? entry.base + " · …" : entry.base;
        item.append(t);
        entry.els.push(t);
      }
      v.log.append(item);
      v.log.scrollTop = v.log.scrollHeight;
    }
    if (kind === "me" && id) sentLabels.set(id, entry);
    if (kind === "them" && els.chatPanel.hidden) {
      unread += 1;
      els.chatBadge.textContent = String(unread);
      els.chatBadge.hidden = false;
    }
  }

  function sendChat(view) {
    const text = view.input.value.trim().slice(0, 500);
    if (!text) return;
    if (!peer.connected) {
      addChat("sys", "Nessun cliente collegato.");
      return;
    }
    const id = newId();
    send({ type: "chat", text, id });
    addChat("me", text, Date.now(), id);
    view.input.value = "";
  }

  for (const v of chatViews) {
    v.btn.addEventListener("click", () => sendChat(v));
    v.input.addEventListener("keydown", (e) => {
      e.stopPropagation(); // niente scorciatoie (es. "F") mentre scrivi
      if (e.key === "Enter") {
        e.preventDefault();
        sendChat(v);
      }
    });
  }
  els.chatToggle.addEventListener("click", () => {
    els.chatPanel.hidden = !els.chatPanel.hidden;
    if (!els.chatPanel.hidden) {
      flushRead();
      unread = 0;
      els.chatBadge.hidden = true;
      chatViews[1].input.focus();
    }
  });

  let ctl = null; // data channel di controllo (scroll/zoom)
  let ctlOk = false; // il cliente ha condiviso una scheda controllabile
  let lastBytes = 0;
  let lastStatsAt = 0;

  const send = (obj) => {
    if (ws && ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify(obj));
  };

  /* ---- Controllo limitato: scroll con la rotella + zoom, sulla scheda condivisa ---- */
  function setCtl(on, zoom) {
    ctlOk = !!on;
    for (const b of [els.zoomIn, els.zoomOut, els.zoomReset]) b.hidden = !ctlOk;
    els.ctlInfo.hidden = !ctlOk;
    els.ctlInfo.textContent = ctlOk
      ? "Controllo: rotella = scorri" + (zoom ? " · zoom " + zoom + "%" : "")
      : "";
    els.video.style.cursor = ctlOk ? "ns-resize" : "";
  }

  function sendCtl(obj) {
    if (ctl && ctl.readyState === "open") ctl.send(JSON.stringify(obj));
  }

  function attachCtl(ch) {
    ctl = ch;
    ch.onmessage = (e) => {
      let m;
      try {
        m = JSON.parse(e.data);
      } catch {
        return;
      }
      if (m.t === "caps") setCtl(m.control, m.zoom);
      else if (m.t === "error")
        els.ctlInfo.textContent =
          "Il cliente non ha concesso il permesso di controllo (" + m.name + ")";
    };
    ch.onclose = () => {
      if (ctl === ch) {
        ctl = null;
        setCtl(false);
      }
    };
  }

  // Coordinate normalizzate (0..1) del puntatore dentro l'immagine del video (object-fit: contain)
  function videoPoint(ev) {
    const v = els.video;
    if (!v.videoWidth) return null;
    const r = v.getBoundingClientRect();
    const k = Math.min(r.width / v.videoWidth, r.height / v.videoHeight);
    const w = v.videoWidth * k;
    const h = v.videoHeight * k;
    const x = (ev.clientX - (r.left + (r.width - w) / 2)) / w;
    const y = (ev.clientY - (r.top + (r.height - h) / 2)) / h;
    if (x < 0 || x > 1 || y < 0 || y > 1) return null;
    return { x, y };
  }

  els.video.addEventListener(
    "wheel",
    (ev) => {
      if (!ctlOk) return;
      const p = videoPoint(ev);
      if (!p) return;
      ev.preventDefault();
      const unit = ev.deltaMode === 1 ? 16 : ev.deltaMode === 2 ? 400 : 1;
      // stesso segno usato dall'esempio ufficiale di Captured Surface Control
      sendCtl({
        t: "wheel",
        x: p.x,
        y: p.y,
        dx: -ev.deltaX * unit,
        dy: -ev.deltaY * unit,
      });
    },
    { passive: false },
  );
  els.zoomIn.addEventListener("click", () => sendCtl({ t: "zoom", dir: 1 }));
  els.zoomOut.addEventListener("click", () => sendCtl({ t: "zoom", dir: -1 }));
  els.zoomReset.addEventListener("click", () => sendCtl({ t: "zoom", dir: 0 }));

  function closePc() {
    clearInterval(statsTimer);
    ctl = null;
    setCtl(false);
    if (rtc.pc) {
      rtc.pc.ontrack = null;
      rtc.pc.onicecandidate = null;
      rtc.pc.onconnectionstatechange = null;
      try {
        rtc.pc.close();
      } catch {
        /* già chiusa */
      }
    }
    rtc.pc = null;
    rtc.id = null;
    rtc.pending = [];
    rtc.live = false;
    els.video.srcObject = null;
    els.liveStats.textContent = "";
    if (state) render(state);
    else updateView();
  }

  function startStats(pc) {
    clearInterval(statsTimer);
    lastBytes = 0;
    lastStatsAt = 0;
    statsTimer = setInterval(async () => {
      if (rtc.pc !== pc) return;
      try {
        const report = await pc.getStats();
        report.forEach((r) => {
          if (r.type !== "inbound-rtp" || r.kind !== "video") return;
          const now = performance.now();
          const kbps = lastStatsAt
            ? Math.round(
                ((r.bytesReceived - lastBytes) * 8) / (now - lastStatsAt),
              )
            : 0;
          lastBytes = r.bytesReceived;
          lastStatsAt = now;
          const size = els.video.videoWidth
            ? `${els.video.videoWidth}×${els.video.videoHeight}`
            : "";
          const fps = r.framesPerSecond
            ? `${Math.round(r.framesPerSecond)} fps`
            : "";
          els.liveStats.textContent = [size, fps, kbps ? kbps + " kbps" : ""]
            .filter(Boolean)
            .join(" · ");
        });
      } catch {
        /* statistiche non disponibili */
      }
    }, 2000);
  }

  async function onOffer(msg) {
    closePc();
    const pc = new RTCPeerConnection({ iceServers });
    rtc.pc = pc;
    rtc.id = msg.pc;

    pc.ondatachannel = (e) => {
      if (e.channel.label === "control") attachCtl(e.channel);
    };
    pc.ontrack = (e) => {
      els.video.srcObject = e.streams[0] || new MediaStream([e.track]);
      els.video.play().catch(() => {});
    };
    pc.onicecandidate = (e) => {
      if (e.candidate && rtc.pc === pc)
        send({ type: "signal", pc: msg.pc, data: { candidate: e.candidate } });
    };
    pc.onconnectionstatechange = () => {
      if (rtc.pc !== pc) return;
      if (pc.connectionState === "connected") {
        startStats(pc);
      } else if (
        pc.connectionState === "failed" ||
        pc.connectionState === "closed"
      ) {
        closePc();
      }
    };

    await pc.setRemoteDescription(msg.data.sdp);
    for (const c of rtc.pending) await pc.addIceCandidate(c).catch(() => {});
    rtc.pending = [];
    await pc.setLocalDescription(await pc.createAnswer());
    send({ type: "signal", pc: msg.pc, data: { sdp: pc.localDescription } });
  }

  async function onSignal(msg) {
    const data = msg.data || {};
    if (data.sdp && data.sdp.type === "offer") return onOffer(msg);
    if (!rtc.pc || msg.pc !== rtc.id) return;
    if (data.candidate) {
      if (rtc.pc.remoteDescription)
        await rtc.pc.addIceCandidate(data.candidate).catch(() => {});
      else rtc.pending.push(data.candidate);
    }
  }

  els.video.addEventListener("playing", () => {
    rtc.live = true;
    if (state) render(state);
    else updateView();
  });

  function connect() {
    const proto = location.protocol === "https:" ? "wss" : "ws";
    ws = new WebSocket(`${proto}://${location.host}/ws/host`);

    ws.onopen = () => {
      retries = 0;
    };

    ws.onmessage = (ev) => {
      let msg;
      try {
        msg = JSON.parse(ev.data);
      } catch {
        return;
      }
      switch (msg.type) {
        case "hello":
          iceServers = msg.ice || [];
          break;
        case "peer":
          peer = { connected: !!msg.connected, sharing: !!msg.sharing };
          if (!peer.sharing || !peer.connected) {
            // Il cliente non condivide più (o è uscito): chiudo il collegamento video
            if (rtc.pc && !peer.sharing) closePc();
          }
          if (state) render(state);
          break;
        case "signal":
          queue = queue.then(() => onSignal(msg)).catch(() => {});
          break;
        case "chat":
          if (typeof msg.text === "string") {
            addChat("them", msg.text, msg.ts);
            if (typeof msg.id === "string") {
              send({ type: "delivered", ids: [msg.id] }); // consegnato: automatico
              pendingRead.push(msg.id);
            }
            flushRead();
          }
          break;
        case "sent":
          if (typeof msg.id === "string") setStatus([msg.id], "sent");
          break;
        case "delivered":
        case "read":
          if (Array.isArray(msg.ids)) setStatus(msg.ids, msg.type);
          break;
        default:
      }
    };

    ws.onclose = (ev) => {
      closePc();
      if (ev.code === 4002) {
        els.badge.textContent = "Aperto in un'altra scheda";
        els.badge.classList.remove("live");
        return;
      }
      retries += 1;
      setTimeout(connect, Math.min(1000 * retries, 5000));
    };
  }

  /* ------------------------------------------------------------ */
  /* Azioni                                                       */
  /* ------------------------------------------------------------ */
  els.otpNew.addEventListener("click", async () => {
    await post("/api/host/otp");
    refresh();
  });

  els.linkNew.addEventListener("click", async () => {
    if (
      !confirm(
        "Rigenerando il link, quello vecchio smette di funzionare. Continuare?",
      )
    )
      return;
    const r = await post("/api/host/link");
    if (r.ok === false && r.error) alert(r.error);
    refresh();
  });

  async function kick() {
    await post("/api/host/disconnect");
    closePc();
    refresh();
  }
  els.kickBtn.addEventListener("click", kick);
  els.liveKick.addEventListener("click", kick);

  els.fsBtn.addEventListener("click", () => {
    if (document.fullscreenElement) document.exitFullscreen().catch(() => {});
    else enterFullscreen().catch(() => {});
  });
  els.video.addEventListener("dblclick", () => els.fsBtn.click());
  document.addEventListener("keydown", (e) => {
    if (
      showingLive &&
      (e.key === "f" || e.key === "F") &&
      !e.ctrlKey &&
      !e.metaKey
    )
      els.fsBtn.click();
  });

  els.fsAuto.checked = autoFsOn();
  els.fsAuto.addEventListener("change", () => {
    try {
      localStorage.setItem(FS_KEY, els.fsAuto.checked ? "1" : "0");
    } catch {
      /* ignoro */
    }
  });

  refresh();
  setInterval(refresh, 1000);
  connect();
})();
