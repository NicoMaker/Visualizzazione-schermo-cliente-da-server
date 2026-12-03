/* Lato CLIENTE: sceglie cosa condividere e lo invia all'host in WebRTC. */
(() => {
  const $ = (id) => document.getElementById(id);
  const els = {
    icon: $("icon"),
    title: $("title"),
    lead: $("lead"),
    notes: $("notes"),
    line: $("statusLine"),
    dot: $("statusDot"),
    text: $("statusText"),
    msg: $("msg"),
    start: $("startBtn"),
    startTab: $("startTabBtn"),
    tabNote: $("tabNote"),
    help: $("helpBox"),
    chat: $("chat"),
    chatLog: $("chatLog"),
    chatInput: $("chatInput"),
    chatSend: $("chatSend"),
    stop: $("stopBtn"),
    home: $("homeLink"),
  };

  let ws = null;
  let retries = 0;
  let leaving = false;
  let ended = false; // sessione chiusa: niente più riconnessioni

  let cfg = { ice: [], maxFps: 15, maxBitrate: 3_000_000 };
  let hostPresent = false;
  let stream = null;
  let pc = null;
  let pcId = null;
  let pendingIce = [];
  let redialTimer = null;
  let redials = 0;

  // Controllo remoto limitato (solo scorrimento e zoom della scheda condivisa)
  let controller = null; // CaptureController
  let videoTrack = null;
  let controllable = false;
  let channel = null; // RTCDataChannel "control"
  let lastCtl = 0;
  let ctlErrorSent = false;
  const CAN_CONTROL =
    typeof window.CaptureController === "function" &&
    typeof window.CaptureController.prototype.sendWheel === "function";

  /* ------------------------------------------------------------ */
  /* Interfaccia                                                  */
  /* ------------------------------------------------------------ */
  function status(text, state) {
    els.line.hidden = false;
    els.text.textContent = text;
    els.dot.className = "dot" + (state ? " " + state : "");
  }

  function message(text, type = "error") {
    els.msg.textContent = text;
    els.msg.className = "msg " + type;
    els.msg.hidden = !text;
  }

  function renderSharing() {
    const live = !!stream;
    els.start.hidden = live;
    els.startTab.hidden = live || !CAN_CONTROL;
    els.stop.hidden = !live;
    els.notes.hidden = live;
    els.help.hidden = live;
    els.icon.dataset.state = live ? "live" : "";
    els.title.textContent = live
      ? "Stai condividendo lo schermo"
      : "Condividi il tuo schermo";
    els.lead.innerHTML = live
      ? controllable
        ? "Il tecnico vede <strong>solo</strong> la scheda che hai scelto e può <strong>scorrerla e zoomarla</strong>. Non può cliccare, scrivere né usare il resto del computer."
        : "Il tecnico vede <strong>solo</strong> ciò che hai scelto di condividere. Non può controllare il tuo computer."
      : "Il tecnico potrà <strong>vedere</strong> ciò che condividi. Se scegli una <strong>scheda</strong> potrà anche scorrerla e zoomarla; non potrà mai cliccare né usare la tastiera.";

    if (!live) {
      status(
        hostPresent ? "Collegato al tecnico" : "Codice accettato",
        hostPresent ? "on" : "",
      );
    } else if (pc && pc.connectionState === "connected") {
      status("Il tecnico sta guardando il tuo schermo", "on");
    } else if (!hostPresent) {
      status("Condivisione pronta, in attesa che il tecnico si colleghi…", "");
    } else {
      status("Collegamento con il tecnico in corso…", "");
    }
  }

  function finish(title, text) {
    ended = true;
    stopStream();
    closePc();
    els.icon.dataset.state = "locked";
    els.title.textContent = title;
    els.lead.textContent = text;
    els.notes.hidden = true;
    els.help.hidden = true;
    els.chat.hidden = true;
    els.line.hidden = true;
    els.start.hidden = true;
    els.stop.hidden = true;
    els.home.hidden = false;
    message("");
  }

  /* ------------------------------------------------------------ */
  /* Chat                                                         */
  /* ------------------------------------------------------------ */
  const timeNow = (ts) =>
    new Date(ts || Date.now()).toLocaleTimeString("it-IT", {
      hour: "2-digit",
      minute: "2-digit",
    });

  const newId = () => Math.random().toString(36).slice(2, 12);
  const sentLabels = new Map(); // id messaggio -> {el, base}
  let pendingRead = []; // id dei messaggi del tecnico non ancora segnati come letti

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
      if (!l || (l.rank || 0) >= RANK[status]) continue;
      l.rank = RANK[status];
      paint(l.el, l.base, status);
    }
  }

  // "Letto" = la pagina è aperta e in primo piano
  function flushRead() {
    if (!pendingRead.length || document.visibilityState !== "visible") return;
    if (!ws || ws.readyState !== WebSocket.OPEN) return;
    send({ type: "read", ids: pendingRead });
    pendingRead = [];
  }
  document.addEventListener("visibilitychange", flushRead);
  window.addEventListener("focus", flushRead);

  function addChat(kind, text, ts, id) {
    const empty = els.chatLog.querySelector(".chat-empty");
    if (empty) empty.remove();
    const item = document.createElement("div");
    item.className = "chat-msg " + kind;
    item.append(document.createTextNode(text));
    if (kind !== "sys") {
      const t = document.createElement("small");
      const base = (kind === "me" ? "Tu" : "Tecnico") + " · " + timeNow(ts);
      t.textContent = kind === "me" ? base + " · …" : base;
      item.append(t);
      if (kind === "me" && id) sentLabels.set(id, { el: t, base });
    }
    els.chatLog.append(item);
    els.chatLog.scrollTop = els.chatLog.scrollHeight;
  }

  function sendChat() {
    const text = els.chatInput.value.trim().slice(0, 500);
    if (!text) return;
    if (!hostPresent) {
      addChat("sys", "Il tecnico non è collegato in questo momento.");
      return;
    }
    const id = newId();
    send({ type: "chat", text, id });
    addChat("me", text, Date.now(), id);
    els.chatInput.value = "";
  }

  els.chatSend.addEventListener("click", sendChat);
  els.chatInput.addEventListener("keydown", (e) => {
    if (e.key === "Enter") {
      e.preventDefault();
      sendChat();
    }
  });
  {
    const hint = document.createElement("div");
    hint.className = "chat-empty";
    hint.textContent = "Qui puoi scrivere al tecnico. Nessun messaggio viene salvato.";
    els.chatLog.append(hint);
  }

  /* ------------------------------------------------------------ */
  /* WebSocket (signaling)                                        */
  /* ------------------------------------------------------------ */
  const send = (obj) => {
    if (ws && ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify(obj));
  };

  function connect() {
    const proto = location.protocol === "https:" ? "wss" : "ws";
    ws = new WebSocket(`${proto}://${location.host}/ws/share`);

    ws.onopen = () => {
      retries = 0;
      if (stream) send({ type: "sharing", active: true }); // dopo una riconnessione
    };

    ws.onmessage = (ev) => {
      let msg;
      try {
        msg = JSON.parse(ev.data);
      } catch {
        return;
      }
      onMessage(msg);
    };

    ws.onclose = (ev) => {
      if (leaving || ended) return;
      if (ev.code === 4001) {
        return finish(
          "Sessione terminata",
          `${ev.reason ? "Motivo: " + ev.reason + ". " : ""}La condivisione è stata chiusa.`,
        );
      }
      if (ev.code === 4002) {
        return finish(
          "Pagina aperta altrove",
          "Hai aperto questa pagina in un'altra scheda: usa quella.",
        );
      }
      if (retries >= 8) {
        return finish(
          "Connessione persa",
          "Non riesco più a raggiungere il server. Riapri il link e inserisci un nuovo codice.",
        );
      }
      retries += 1;
      if (!stream) status("Riconnessione…", "");
      setTimeout(connect, Math.min(1000 * retries, 5000));
    };
  }

  function onMessage(msg) {
    switch (msg.type) {
      case "hello":
        cfg = {
          ice: msg.ice || [],
          maxFps: msg.maxFps || cfg.maxFps,
          maxBitrate: msg.maxBitrate || cfg.maxBitrate,
        };
        setHostPresent(!!msg.hostPresent);
        break;
      case "peer":
        setHostPresent(!!msg.hostPresent);
        break;
      case "signal":
        handleSignal(msg).catch(() => {});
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
  }

  function setHostPresent(value) {
    const changed = value !== hostPresent;
    hostPresent = value;
    if (!hostPresent) {
      closePc();
    } else if (stream && (changed || !pc)) {
      redials = 0;
      negotiate();
    }
    renderSharing();
  }

  /* ------------------------------------------------------------ */
  /* WebRTC                                                       */
  /* ------------------------------------------------------------ */
  function closePc() {
    clearTimeout(redialTimer);
    if (pc) {
      pc.onicecandidate = null;
      pc.onconnectionstatechange = null;
      try {
        pc.close();
      } catch {
        /* già chiusa */
      }
    }
    pc = null;
    pcId = null;
    pendingIce = [];
    channel = null;
  }

  /* ---- Canale di controllo (solo scroll/zoom, solo se scheda del browser) ---- */
  const clamp = (v, a, b) => Math.min(b, Math.max(a, Number.isFinite(v) ? v : 0));

  function sendCtl(obj) {
    if (channel && channel.readyState === "open") channel.send(JSON.stringify(obj));
  }

  function zoomLevel() {
    try {
      return controller ? controller.getZoomLevel() : 100;
    } catch {
      return 100;
    }
  }

  function sendCaps() {
    sendCtl({ t: "caps", control: controllable, zoom: zoomLevel() });
  }

  function setupChannel(conn) {
    const ch = conn.createDataChannel("control", { ordered: true });
    channel = ch;
    ch.onopen = () => sendCaps();
    ch.onmessage = (e) => onControl(e.data);
    ch.onclose = () => {
      if (channel === ch) channel = null;
    };
  }

  async function onControl(raw) {
    if (!controllable || !controller || !videoTrack || typeof raw !== "string")
      return;
    let m;
    try {
      m = JSON.parse(raw);
    } catch {
      return;
    }
    const now = performance.now();
    if (now - lastCtl < 12) return; // max ~80 comandi al secondo
    lastCtl = now;
    try {
      if (m.t === "wheel") {
        const s = videoTrack.getSettings();
        const w = s.width || 1;
        const h = s.height || 1;
        await controller.sendWheel({
          x: Math.round(clamp(m.x, 0, 1) * w),
          y: Math.round(clamp(m.y, 0, 1) * h),
          wheelDeltaX: clamp(m.dx, -1000, 1000),
          wheelDeltaY: clamp(m.dy, -1000, 1000),
        });
      } else if (m.t === "zoom") {
        let next = 100;
        if (m.dir === 1 || m.dir === -1) {
          const levels = window.CaptureController.getSupportedZoomLevels();
          const cur = zoomLevel();
          let idx = 0;
          levels.forEach((l, i) => {
            if (Math.abs(l - cur) < Math.abs(levels[idx] - cur)) idx = i;
          });
          next = levels[clamp(idx + m.dir, 0, levels.length - 1)];
        }
        await controller.setZoomLevel(next);
        sendCaps();
      }
    } catch (err) {
      // tipico: il cliente ha negato il permesso di controllo nel browser
      if (!ctlErrorSent) {
        ctlErrorSent = true;
        sendCtl({ t: "error", name: (err && err.name) || "Error" });
        message(
          "Il browser non ha permesso al tecnico di scorrere la scheda. Se ti compare una richiesta di permesso, consentila.",
          "error",
        );
      }
    }
  }

  async function negotiate() {
    if (!stream || !hostPresent) return;
    closePc();

    const id = Math.random().toString(36).slice(2, 12);
    const conn = new RTCPeerConnection({ iceServers: cfg.ice });
    pc = conn;
    pcId = id;

    for (const track of stream.getTracks()) conn.addTrack(track, stream);
    setupChannel(conn);

    conn.onicecandidate = (e) => {
      if (e.candidate && pcId === id)
        send({ type: "signal", pc: id, data: { candidate: e.candidate } });
    };

    conn.onconnectionstatechange = () => {
      if (pc !== conn) return;
      renderSharing();
      if (
        conn.connectionState === "failed" ||
        conn.connectionState === "disconnected"
      ) {
        scheduleRedial(conn.connectionState === "failed" ? 500 : 4000);
      } else if (conn.connectionState === "connected") {
        redials = 0;
        clearTimeout(redialTimer);
      }
    };

    try {
      await conn.setLocalDescription(await conn.createOffer());
      if (pc !== conn) return;
      send({ type: "signal", pc: id, data: { sdp: conn.localDescription } });
      limitBitrate(conn);
    } catch {
      if (pc === conn) scheduleRedial(1500);
    }
  }

  async function limitBitrate(conn) {
    try {
      const sender = conn
        .getSenders()
        .find((s) => s.track && s.track.kind === "video");
      if (!sender) return;
      const params = sender.getParameters();
      if (!params.encodings || !params.encodings.length)
        params.encodings = [{}];
      params.encodings[0].maxBitrate = cfg.maxBitrate;
      params.encodings[0].maxFramerate = cfg.maxFps;
      params.degradationPreference = "maintain-resolution"; // il testo resta leggibile
      await sender.setParameters(params);
    } catch {
      /* non tutti i browser supportano tutti i parametri */
    }
  }

  function scheduleRedial(delay) {
    clearTimeout(redialTimer);
    if (!stream || !hostPresent || redials >= 5) return;
    redialTimer = setTimeout(() => {
      if (!stream || !hostPresent) return;
      if (pc && pc.connectionState === "connected") return;
      redials += 1;
      negotiate();
    }, delay);
  }

  async function handleSignal(msg) {
    if (!pc || msg.pc !== pcId) return;
    const conn = pc;
    const data = msg.data || {};

    if (data.sdp) {
      await conn.setRemoteDescription(data.sdp);
      for (const c of pendingIce) await conn.addIceCandidate(c).catch(() => {});
      pendingIce = [];
    } else if (data.candidate) {
      if (conn.remoteDescription)
        await conn.addIceCandidate(data.candidate).catch(() => {});
      else pendingIce.push(data.candidate);
    }
  }

  /* ------------------------------------------------------------ */
  /* Condivisione dello schermo                                   */
  /* ------------------------------------------------------------ */
  function stopStream() {
    if (stream) {
      for (const t of stream.getTracks()) {
        t.onended = null;
        t.stop();
      }
    }
    stream = null;
    controller = null;
    videoTrack = null;
    controllable = false;
    ctlErrorSent = false;
  }

  /** Chiede subito il permesso di scroll/zoom (appare insieme a quello di condivisione). */
  async function primeControl() {
    try {
      // operazione innocua: reimposta lo zoom al valore attuale e fa comparire la richiesta
      await controller.setZoomLevel(controller.getZoomLevel());
    } catch {
      controllable = false;
      message(
        "Il controllo (scorrimento/zoom) non è stato consentito: il tecnico potrà solo vedere.",
        "ok",
      );
    }
  }

  async function startShare(mode) {
    message("");
    els.start.disabled = true;
    els.startTab.disabled = true;
    const tabMode = mode === "tab" && CAN_CONTROL;
    try {
      if (tabMode) {
        // Scheda del browser + CaptureController: permette scroll/zoom (Chrome/Edge 136+)
        controller = new window.CaptureController();
        stream = await navigator.mediaDevices.getDisplayMedia({
          video: {
            frameRate: { ideal: cfg.maxFps, max: cfg.maxFps },
            displaySurface: "browser",
          },
          audio: false,
          controller,
          preferCurrentTab: false,
          selfBrowserSurface: "exclude",
          surfaceSwitching: "exclude",
          monitorTypeSurfaces: "exclude",
          systemAudio: "exclude",
        });
      } else {
      // Chiedo sempre l'INTERO SCHERMO: il browser mostra la scelta già
      // posizionata su "Schermo intero", al cliente basta confermare con "Condividi".
      const opts = {
        video: {
          frameRate: { ideal: cfg.maxFps, max: cfg.maxFps },
          displaySurface: "monitor",
        },
        audio: false,
        monitorTypeSurfaces: "include",
        selfBrowserSurface: "exclude",
        surfaceSwitching: "exclude",
        systemAudio: "exclude",
      };
        try {
          stream = await navigator.mediaDevices.getDisplayMedia(opts);
        } catch (e) {
          // browser che non accetta le opzioni extra: riprovo con quelle base
          if (
            e &&
            (e.name === "TypeError" || e.name === "OverconstrainedError")
          ) {
            stream = await navigator.mediaDevices.getDisplayMedia({
              video: { frameRate: { ideal: cfg.maxFps, max: cfg.maxFps } },
              audio: false,
            });
          } else {
            throw e;
          }
        }
      }
    } catch (err) {
      stream = null;
      controller = null;
      els.start.disabled = false;
      els.startTab.disabled = false;
      if (err && err.name === "NotAllowedError") {
        message(
          'Condivisione annullata. Premi di nuovo il pulsante e poi "Condividi".',
        );
      } else {
        message(
          "Non riesco ad avviare la condivisione: " +
            (err && err.message ? err.message : "errore sconosciuto"),
        );
      }
      return;
    }
    els.start.disabled = false;
    els.startTab.disabled = false;

    const [track] = stream.getVideoTracks();
    videoTrack = track;
    // controllabile solo se il cliente ha davvero scelto una scheda del browser
    const surface = track.getSettings && track.getSettings().displaySurface;
    controllable = tabMode && !!controller && surface === "browser";
    if (controllable) await primeControl();
    if (tabMode && !controllable) {
      message(
        "Hai scelto una finestra o lo schermo e non una scheda: il tecnico potrà solo vedere. Per farlo scorrere, riavvia e scegli una scheda.",
        "ok",
      );
    }
    if ("contentHint" in track) track.contentHint = "detail"; // privilegia la nitidezza del testo
    track.onended = () => stopSharingOnly(); // il cliente ha premuto "Interrompi" nel browser

    send({ type: "sharing", active: true });
    renderSharing();
    if (hostPresent) {
      redials = 0;
      negotiate();
    }
  }

  /** Smette di condividere ma resta collegato: può ripartire con il pulsante. */
  function stopSharingOnly() {
    stopStream();
    closePc();
    send({ type: "sharing", active: false });
    message("Hai interrotto la condivisione. Se vuoi, puoi riavviarla.", "ok");
    renderSharing();
  }

  async function leave() {
    leaving = true;
    ended = true;
    stopStream();
    closePc();
    try {
      await fetch("/api/logout", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "same-origin",
        body: "{}",
      });
    } catch {
      /* esco comunque */
    }
    if (ws) ws.close();
    finish(
      "Condivisione terminata",
      "Il tecnico non vede più il tuo schermo. Puoi chiudere questa pagina.",
    );
  }

  /* ------------------------------------------------------------ */
  /* Avvio                                                        */
  /* ------------------------------------------------------------ */
  els.start.addEventListener("click", () => startShare("screen"));
  els.startTab.addEventListener("click", () => startShare("tab"));
  els.stop.addEventListener("click", leave);
  window.addEventListener("beforeunload", () => {
    leaving = true;
  });

  if (!(navigator.mediaDevices && navigator.mediaDevices.getDisplayMedia)) {
    els.start.hidden = true;
    els.notes.hidden = true;
    message(
      window.isSecureContext
        ? "Questo dispositivo o browser non permette di condividere lo schermo. Usa un computer con Chrome, Edge, Firefox o Safari aggiornati (da telefono di solito non è disponibile)."
        : "Il browser consente di condividere lo schermo solo su connessioni sicure (HTTPS). Chiedi al tecnico un link che inizi con https://.",
    );
  }

  els.startTab.hidden = !CAN_CONTROL;
  els.tabNote.hidden = CAN_CONTROL || els.start.hidden;
  renderSharing();
  connect();
})();
