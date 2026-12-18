(() => {
  "use strict";

  // =========================================================================
  // CONSTANTS & RESTAURANT RULES (Rancho do Tio Lé - Campos do Jordão, SP)
  // =========================================================================
  const RULES = {
    PRICE_UNIQUE: 64.0,
    PRICE_INDIVIDUAL: 68.0,
    PRICE_CHILD_KG: 99.9,
    PRICE_DESSERT_KG: 69.9,
    MAX_COURTESIES: 3,
    ADULTS_PER_COURTESY: 10,
    CAPACITY_TOTAL: 250,
    LAST_GROUP_ARRIVAL_MIN: 15 * 60 + 20, // 15:20
    CLOSING_TIME_STR: "15h30",
    PEAK_START_MIN: 12 * 60, // 12:00
    PEAK_END_MIN: 14 * 60,   // 14:00
    // Reference "today" synced with environment (or real browser date if later)
    REF_YEAR: 2026
  };

  // =========================================================================
  // DOM ELEMENTS
  // =========================================================================
  const el = {
    messagesViewport: document.getElementById("messagesViewport"),
    messagesList: document.getElementById("messagesList"),
    chatForm: document.getElementById("chatForm"),
    messageInput: document.getElementById("messageInput"),
    sendBtn: document.getElementById("sendBtn"),
    headerStatus: document.getElementById("headerStatus"),
    sidebarLastPreview: document.getElementById("sidebarLastPreview"),
    sidebarLastTime: document.getElementById("sidebarLastTime"),
    infoDrawer: document.getElementById("infoDrawer"),
    btnOpenContactInfo: document.getElementById("btnOpenContactInfo"),
    btnCloseDrawer: document.getElementById("btnCloseDrawer"),
    btnHeaderCsv: document.getElementById("btnHeaderCsv"),
    btnToggleCsvSidebar: document.getElementById("btnToggleCsvSidebar"),
    btnHeaderMenu: document.getElementById("btnHeaderMenu"),
    headerDropdown: document.getElementById("headerDropdown"),
    menuContactInfo: document.getElementById("menuContactInfo"),
    menuDownloadCsv: document.getElementById("menuDownloadCsv"),
    menuThemeToggle: document.getElementById("menuThemeToggle"),
    menuResetChat: document.getElementById("menuResetChat"),
    btnThemeToggle: document.getElementById("btnThemeToggle"),
    btnResetChatSidebar: document.getElementById("btnResetChatSidebar"),
    btnRefreshCsv: document.getElementById("btnRefreshCsv"),
    csvStats: document.getElementById("csvStats"),
    csvList: document.getElementById("csvList"),
    waToast: document.getElementById("waToast")
  };

  // =========================================================================
  // CONVERSATION STATE
  // =========================================================================
  function createInitialState() {
    return {
      segment: null, // null | 'avulso' | 'grupo'
      stage: "triage", // triage | collecting | confirm | completed | avulso_chat
      expectingField: null, // helps parse short direct replies cleanly
      lastSender: null,
      booking: {
        tipo_cliente: "Grupo/Excursão",
        nome_responsavel: null,
        empresa_agencia: null,
        telefone_contato: null,
        data_evento: null,       // DD/MM/AAAA
        data_info: null,         // { ano_2027_ou_posterior, dia_semana, fim_de_semana }
        horario_chegada: null,   // HH:MM
        servico: null,           // Almoço Buffet | Café da Manhã | Combo Café + Almoço
        adultos: null,           // integer
        criancas: null,          // integer
        forma_pagamento: null,   // Pagamento Único (R$ 64,00) | Pagamento Individual (R$ 68,00) | ...
        observacoes: [],
        availability: null,      // last CSV availability result
        hasException: false,
        peakHoldRequested: false
      },
      sentPricingTable: false,
      isProcessing: false
    };
  }

  let state = createInitialState();
  let toastTimer = null;

  // =========================================================================
  // UTILITY FUNCTIONS
  // =========================================================================
  function nowTimeStr() {
    const d = new Date();
    return d.toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit" });
  }

  function escapeHtml(str) {
    return String(str)
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;")
      .replace(/'/g, "&#39;");
  }

  // Native WhatsApp formatting: *bold*, _italic_, ~strike~
  function formatWhatsAppText(raw) {
    let s = escapeHtml(raw);
    s = s.replace(/\*([^*\n]+)\*/g, "<strong>$1</strong>");
    s = s.replace(/(^|\s)_([^_\n]+)_(?=\s|[.,!?;:]|$)/g, "$1<em>$2</em>");
    s = s.replace(/~([^~\n]+)~/g, "<del>$1</del>");
    return s;
  }

  function normalizeText(str) {
    return String(str || "")
      .toLowerCase()
      .normalize("NFD")
      .replace(/[\u0300-\u036f]/g, "")
      .trim();
  }

  function formatBRL(value) {
    return "R$ " + Number(value).toFixed(2).replace(".", ",").replace(/\B(?=(\d{3})+(?!\d))/g, ".");
  }

  function calcCourtesies(adults) {
    if (!Number.isFinite(adults) || adults < RULES.ADULTS_PER_COURTESY) return 0;
    return Math.min(RULES.MAX_COURTESIES, Math.floor(adults / RULES.ADULTS_PER_COURTESY));
  }

  function timeToMinutes(hhmm) {
    if (!hhmm) return -1;
    const m = /^(\d{1,2}):(\d{2})$/.exec(hhmm);
    if (!m) return -1;
    return parseInt(m[1], 10) * 60 + parseInt(m[2], 10);
  }

  function formatTimeBR(hhmm) {
    if (!hhmm) return "";
    return hhmm.replace(":", "h");
  }

  function showToast(msg) {
    el.waToast.textContent = msg;
    el.waToast.hidden = false;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => {
      el.waToast.hidden = true;
    }, 3600);
  }

  function scrollToBottom() {
    requestAnimationFrame(() => {
      el.messagesViewport.scrollTop = el.messagesViewport.scrollHeight;
    });
  }

  function sleep(ms) {
    return new Promise((resolve) => setTimeout(resolve, ms));
  }

  // =========================================================================
  // MESSAGE RENDERING (WhatsApp Authentic Bubbles)
  // =========================================================================
  function appendMessage(sender, text) {
    const isNewSender = state.lastSender !== sender;
    state.lastSender = sender;

    const row = document.createElement("div");
    row.className = `wa-msg-row ${sender}${isNewSender ? " new-sender" : ""}`;

    const bubble = document.createElement("div");
    bubble.className = "wa-bubble";

    const time = nowTimeStr();
    const ticksHtml = sender === "out"
      ? `<span class="wa-ticks" aria-label="Lida">
           <svg viewBox="0 0 16 11" width="16" height="11" fill="currentColor">
             <path d="M11.071.653a.457.457 0 0 0-.304-.102.493.493 0 0 0-.381.178l-6.19 7.636-2.405-2.272a.463.463 0 0 0-.336-.146.47.47 0 0 0-.343.146l-.311.31a.445.445 0 0 0-.14.337c0 .136.047.25.14.343l2.996 2.996a.724.724 0 0 0 .501.203.697.697 0 0 0 .546-.266l6.646-8.417a.497.497 0 0 0 .108-.299.441.441 0 0 0-.19-.374l-.337-.273zm3.627 0a.457.457 0 0 0-.304-.102.493.493 0 0 0-.381.178l-6.19 7.636-1.2-1.133-.638.79 1.79 1.79a.724.724 0 0 0 .501.203.697.697 0 0 0 .546-.266l6.646-8.417a.497.497 0 0 0 .108-.299.441.441 0 0 0-.19-.374l-.337-.273z"/>
           </svg>
         </span>`
      : "";

    bubble.innerHTML =
      `<span class="wa-msg-text">${formatWhatsAppText(text)}</span>` +
      `<span class="wa-msg-meta"><span>${time}</span>${ticksHtml}</span>`;

    row.appendChild(bubble);
    el.messagesList.appendChild(row);

    // Update sidebar preview
    const plainPreview = text.replace(/[*_~]/g, "").replace(/\s+/g, " ").trim();
    el.sidebarLastPreview.textContent = (sender === "out" ? "Você: " : "") + plainPreview;
    el.sidebarLastTime.textContent = time;

    scrollToBottom();
  }

  function showTypingIndicator(statusLabel = "digitando...") {
    el.headerStatus.textContent = statusLabel;
    el.headerStatus.classList.add("typing");

    let row = document.getElementById("waTypingRow");
    if (!row) {
      row = document.createElement("div");
      row.id = "waTypingRow";
      row.className = "wa-msg-row in new-sender";
      row.innerHTML = `
        <div class="wa-bubble">
          <div class="wa-typing-dots" aria-label="Digitando">
            <span></span><span></span><span></span>
          </div>
        </div>`;
      el.messagesList.appendChild(row);
    }
    scrollToBottom();
  }

  function hideTypingIndicator() {
    el.headerStatus.textContent = "online";
    el.headerStatus.classList.remove("typing");
    const row = document.getElementById("waTypingRow");
    if (row) row.remove();
  }

  async function botSay(messages, checkingCsv = false) {
    const list = Array.isArray(messages) ? messages : [messages];
    const MIN_TYPING_MS = 3000;
    const MAX_TYPING_MS = 6000;
    for (let i = 0; i < list.length; i++) {
      const msg = list[i];
      if (!msg) continue;
      if (checkingCsv && i === 0) {
        showTypingIndicator("consultando agenda...");
        await sleep(600);
      }
      showTypingIndicator("digitando...");
      // Tempo natural proporcional ao tamanho da mensagem + leve variação aleatória, entre 3s e 6s
      const baseByLength = MIN_TYPING_MS + Math.min(2200, msg.length * 6);
      const jitter = Math.floor(Math.random() * 801);
      const typingDelay = Math.min(MAX_TYPING_MS, Math.max(MIN_TYPING_MS, baseByLength + jitter));
      await sleep(typingDelay);
      hideTypingIndicator();
      appendMessage("in", msg);
      if (i < list.length - 1) await sleep(350);
    }
  }

  // =========================================================================
  // BACKEND CSV API INTEGRATION + STATIC CSV FALLBACK (GitHub Pages / Offline)
  // =========================================================================
  const CSV_FILENAME = "testes Agendamentos TIO LÉ.csv";
  const CSV_STORAGE_KEY = "tiole_csv_bookings_v1";
  const CSV_HEADERS = [
    "ID", "Data_Registro", "Tipo_Cliente", "Nome_Responsavel", "Empresa_Agencia",
    "Telefone_Contato", "Data_Evento", "Horario_Chegada", "Servico",
    "Adultos_Pagantes", "Criancas", "Cortesias", "Total_Pessoas_Salao",
    "Forma_Pagamento", "Valor_Estimado_Adultos", "Observacoes", "Status"
  ];
  let useLocalFallback = false;

  function parseCsvContent(csvText) {
    const lines = String(csvText || "").replace(/^\uFEFF/, "").split(/\r?\n/).filter((l) => l.trim() !== "");
    if (lines.length <= 1) return [];
    const headers = lines[0].split(";").map((h) => h.trim());
    return lines.slice(1).map((line) => {
      const cols = line.split(";");
      const row = {};
      headers.forEach((h, idx) => {
        row[h] = (cols[idx] || "").trim();
      });
      return row;
    });
  }

  function serializeCsvContent(rows) {
    const clean = (v) => String(v == null ? "" : v).replace(/\r?\n/g, " ").replace(/;/g, ",").trim();
    const body = rows.map((r) => CSV_HEADERS.map((h) => clean(r[h])).join(";")).join("\r\n");
    return "\uFEFF" + CSV_HEADERS.join(";") + "\r\n" + (body ? body + "\r\n" : "");
  }

  async function loadFallbackRows() {
    const saved = localStorage.getItem(CSV_STORAGE_KEY);
    if (saved) {
      try {
        const parsed = JSON.parse(saved);
        if (Array.isArray(parsed)) return parsed;
      } catch (_) {}
    }
    try {
      const res = await fetch(encodeURI(CSV_FILENAME), { cache: "no-store" });
      if (res.ok) {
        const text = await res.text();
        const rows = parseCsvContent(text);
        localStorage.setItem(CSV_STORAGE_KEY, JSON.stringify(rows));
        return rows;
      }
    } catch (_) {}
    return [];
  }

  function checkAvailabilityFromRows(rows, dateBR, timeHHMM, totalPeople) {
    const m = /^(\d{2})\/(\d{2})\/(\d{4})$/.exec(dateBR || "");
    if (!m) return { ok: false, erro: "Data inválida." };
    const dt = new Date(parseInt(m[3], 10), parseInt(m[2], 10) - 1, parseInt(m[1], 10));
    const dayNames = ["domingo", "segunda-feira", "terça-feira", "quarta-feira", "quinta-feira", "sexta-feira", "sábado"];
    const dow = dt.getDay();
    const isWeekend = dow === 0 || dow === 6;
    const is2027Plus = dt.getFullYear() >= 2027;

    const capacidadeTotal = RULES.CAPACITY_TOTAL;
    const limiteContencaoPico = 160;
    const reservasDia = rows
      .filter((r) => r.Data_Evento === dateBR && !/cancelado/i.test(r.Status || ""))
      .map((r) => ({
        id: r.ID,
        horario: r.Horario_Chegada,
        empresa: r.Empresa_Agencia,
        pessoas: parseInt(r.Total_Pessoas_Salao, 10) || 0,
        status: r.Status
      }));

    const slotOccupancy = (targetMin) => {
      let occupied = 0;
      let groupsCount = 0;
      reservasDia.forEach((r) => {
        const rm = timeToMinutes(r.horario);
        if (rm >= 0 && Math.abs(rm - targetMin) < 60) {
          occupied += r.pessoas;
          groupsCount += 1;
        }
      });
      return { occupied, groupsCount };
    };

    const candidates = ["11:00", "11:30", "12:00", "12:30", "13:00", "13:30", "14:00", "14:15", "14:30", "15:00", "15:20"];
    const horariosLivres = [];
    const horariosForaPico = [];
    candidates.forEach((t) => {
      const tm = timeToMinutes(t);
      const occ = slotOccupancy(tm);
      const inPeak = tm >= RULES.PEAK_START_MIN && tm <= RULES.PEAK_END_MIN;
      const lim = inPeak ? limiteContencaoPico : capacidadeTotal;
      if (occ.occupied + (totalPeople || 0) <= lim) {
        horariosLivres.push(t);
        if (!inPeak) horariosForaPico.push(t);
      }
    });

    const result = {
      ok: true,
      data: dateBR,
      dia_semana: dayNames[dow],
      fim_de_semana: isWeekend,
      ano_2027_ou_posterior: is2027Plus,
      capacidade_total: capacidadeTotal,
      reservas_no_dia: reservasDia,
      horarios_sugeridos: horariosLivres,
      horarios_fora_pico: horariosForaPico
    };

    if (timeHHMM) {
      const reqMin = timeToMinutes(timeHHMM);
      result.horario_valido = reqMin >= 0;
      result.horario_solicitado = timeHHMM;
      if (reqMin > RULES.LAST_GROUP_ARRIVAL_MIN) {
        result.disponivel = false;
        result.bloqueio_horario_limite = true;
        result.nivel = "apos_limite";
        return result;
      }
      const slot = slotOccupancy(reqMin);
      const inPeak = reqMin >= RULES.PEAK_START_MIN && reqMin <= RULES.PEAK_END_MIN;
      const proj = slot.occupied + (totalPeople || 0);
      result.faixa_pico = inPeak;
      result.ocupacao_atual_janela_1h = slot.occupied;
      result.grupos_na_janela_1h = slot.groupsCount;
      result.vagas_restantes_salao = Math.max(0, capacidadeTotal - slot.occupied);
      result.projecao_com_grupo = proj;

      if (proj > capacidadeTotal) {
        result.disponivel = false;
        result.alta_ocupacao_pico = inPeak;
        result.nivel = "lotado";
      } else if (inPeak && (slot.occupied >= 120 || proj > limiteContencaoPico)) {
        result.disponivel = false;
        result.alta_ocupacao_pico = true;
        result.nivel = "contencao_pico";
      } else {
        result.disponivel = true;
        result.alta_ocupacao_pico = false;
        result.nivel = inPeak ? "disponivel_pico_atencao" : "disponivel";
      }
    }
    return result;
  }

  async function triggerCsvDownload() {
    if (!useLocalFallback) {
      window.location.href = "/api/csv";
      return;
    }
    const rows = await loadFallbackRows();
    const csv = serializeCsvContent(rows);
    const blob = new Blob([csv], { type: "text/csv;charset=utf-8;" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = CSV_FILENAME;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
  }

  async function apiGetBookings() {
    if (!useLocalFallback) {
      try {
        const res = await fetch("/api/agendamentos", { cache: "no-store" });
        if (res.ok) return await res.json();
      } catch (_) {}
      useLocalFallback = true;
    }
    const rows = await loadFallbackRows();
    return {
      ok: true,
      arquivo: CSV_FILENAME,
      capacidade_total: RULES.CAPACITY_TOTAL,
      total_registros: rows.length,
      agendamentos: rows
    };
  }

  async function apiCheckAvailability(dateBR, timeHHMM = "", totalPeople = 0) {
    if (!useLocalFallback) {
      try {
        const params = new URLSearchParams();
        if (dateBR) params.set("data", dateBR);
        if (timeHHMM) params.set("horario", timeHHMM);
        if (totalPeople > 0) params.set("pessoas", String(totalPeople));
        const res = await fetch(`/api/disponibilidade?${params.toString()}`, { cache: "no-store" });
        if (res.ok) return await res.json();
      } catch (_) {}
      useLocalFallback = true;
    }
    const rows = await loadFallbackRows();
    return checkAvailabilityFromRows(rows, dateBR, timeHHMM, totalPeople);
  }

  async function apiSaveBooking(payload) {
    if (!useLocalFallback) {
      try {
        const res = await fetch("/api/agendamentos", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(payload)
        });
        if (res.ok) return await res.json();
      } catch (_) {}
      useLocalFallback = true;
    }
    const rows = await loadFallbackRows();
    let nextNum = 1;
    rows.forEach((r) => {
      const m = /^AG-(\d+)$/.exec(r.ID || "");
      if (m) nextNum = Math.max(nextNum, parseInt(m[1], 10) + 1);
    });
    const now = new Date();
    const pad = (n) => String(n).padStart(2, "0");
    const adultos = parseInt(payload.adultos, 10) || 0;
    const criancas = parseInt(payload.criancas, 10) || 0;
    const cortesias = Math.min(calcCourtesies(adultos), parseInt(payload.cortesias, 10) || 0);
    const record = {
      ID: `AG-${String(nextNum).padStart(4, "0")}`,
      Data_Registro: `${pad(now.getDate())}/${pad(now.getMonth() + 1)}/${now.getFullYear()} ${pad(now.getHours())}:${pad(now.getMinutes())}`,
      Tipo_Cliente: payload.tipo_cliente || "Grupo/Excursão",
      Nome_Responsavel: payload.nome_responsavel || "",
      Empresa_Agencia: payload.empresa_agencia || "",
      Telefone_Contato: payload.telefone_contato || "",
      Data_Evento: payload.data_evento || "",
      Horario_Chegada: payload.horario_chegada || "",
      Servico: payload.servico || "",
      Adultos_Pagantes: String(adultos),
      Criancas: String(criancas),
      Cortesias: String(cortesias),
      Total_Pessoas_Salao: String(adultos + criancas + cortesias),
      Forma_Pagamento: payload.forma_pagamento || "",
      Valor_Estimado_Adultos: payload.valor_estimado_adultos || "",
      Observacoes: payload.observacoes || "",
      Status: payload.status || "Aguardando Confirmação Comercial"
    };
    rows.push(record);
    localStorage.setItem(CSV_STORAGE_KEY, JSON.stringify(rows));
    return { ok: true, agendamento: record };
  }

  async function refreshCsvDrawer() {
    try {
      const data = await apiGetBookings();
      const list = Array.isArray(data.agendamentos) ? data.agendamentos : [];
      el.csvStats.textContent = `${list.length} registro(s) na planilha • Capacidade do salão: ${data.capacidade_total || 250} lugares`;
      el.csvList.innerHTML = "";

      if (list.length === 0) {
        el.csvList.innerHTML = `<div class="wa-csv-meta">Nenhum agendamento registrado ainda.</div>`;
        return;
      }

      // Show most recent first
      [...list].reverse().forEach((row) => {
        const card = document.createElement("div");
        card.className = "wa-csv-card";
        const statusLower = normalizeText(row.Status);
        let badgeClass = "info";
        if (statusLower.includes("confirmado")) badgeClass = "ok";
        else if (statusLower.includes("excecao") || statusLower.includes("2027") || statusLower.includes("pico") || statusLower.includes("validar") || statusLower.includes("aguardando")) {
          badgeClass = "warn";
        }

        card.innerHTML = `
          <div class="wa-csv-card-top">
            <span class="wa-csv-id">${escapeHtml(row.ID)} • ${escapeHtml(row.Data_Evento)} às ${escapeHtml(formatTimeBR(row.Horario_Chegada))}</span>
            <span class="wa-csv-status ${badgeClass}">${escapeHtml(row.Status)}</span>
          </div>
          <div><strong>${escapeHtml(row.Empresa_Agencia || row.Tipo_Cliente)}</strong> — ${escapeHtml(row.Nome_Responsavel)}</div>
          <div class="wa-csv-meta">${escapeHtml(row.Servico)} • ${escapeHtml(row.Adultos_Pagantes)} adultos, ${escapeHtml(row.Criancas)} crianças, ${escapeHtml(row.Cortesias)} cortesias (Total: ${escapeHtml(row.Total_Pessoas_Salao)})</div>
          <div class="wa-csv-meta">${escapeHtml(row.Forma_Pagamento)} ${row.Valor_Estimado_Adultos ? "• " + escapeHtml(row.Valor_Estimado_Adultos) : ""}</div>
          ${row.Observacoes ? `<div class="wa-csv-meta">Obs.: ${escapeHtml(row.Observacoes)}</div>` : ""}
        `;
        el.csvList.appendChild(card);
      });
    } catch (err) {
      el.csvStats.textContent = "Não foi possível conectar ao servidor local da planilha CSV.";
      el.csvList.innerHTML = `<div class="wa-csv-meta">Execute o arquivo <strong>Iniciar Atendimento Tio Le.bat</strong> para leitura e gravação direta no CSV.</div>`;
    }
  }

  // =========================================================================
  // NATURAL LANGUAGE EXTRACTION (PT-BR)
  // =========================================================================
  const MONTHS_MAP = {
    janeiro: 1, jan: 1,
    fevereiro: 2, fev: 2,
    marco: 3, mar: 3,
    abril: 4, abr: 4,
    maio: 5, mai: 5,
    junho: 6, jun: 6,
    julho: 7, jul: 7,
    agosto: 8, ago: 8,
    setembro: 9, set: 9,
    outubro: 10, out: 10,
    novembro: 11, nov: 11,
    dezembro: 12, dez: 12
  };

  function getTodayRef() {
    const real = new Date();
    // Use real date if >= Dec 2026, otherwise align to 18/12/2026
    if (real.getFullYear() >= 2026) return real;
    return new Date(2026, 11, 18, 12, 0, 0);
  }

  function formatDateBR(dateObj) {
    const dd = String(dateObj.getDate()).padStart(2, "0");
    const mm = String(dateObj.getMonth() + 1).padStart(2, "0");
    const yyyy = dateObj.getFullYear();
    return `${dd}/${mm}/${yyyy}`;
  }

  function extractDate(raw) {
    const n = normalizeText(raw);
    const today = getTodayRef();

    // Full DD/MM/YYYY or DD/MM/YY
    const fullMatch = raw.match(/\b(\d{1,2})[\/\-](\d{1,2})[\/\-](\d{2,4})\b/);
    if (fullMatch) {
      const d = parseInt(fullMatch[1], 10);
      const m = parseInt(fullMatch[2], 10);
      let y = parseInt(fullMatch[3], 10);
      if (y < 100) y += 2000;
      if (d >= 1 && d <= 31 && m >= 1 && m <= 12 && y >= 2026 && y <= 2030) {
        return `${String(d).padStart(2, "0")}/${String(m).padStart(2, "0")}/${y}`;
      }
    }

    // DD/MM without year
    const shortMatch = raw.match(/\b(\d{1,2})\/(\d{1,2})\b/);
    if (shortMatch) {
      const d = parseInt(shortMatch[1], 10);
      const m = parseInt(shortMatch[2], 10);
      if (d >= 1 && d <= 31 && m >= 1 && m <= 12) {
        let y = today.getFullYear();
        // If month is earlier than current month (e.g. Jan when it's Dec 2026), assume next year (2027)
        if (m < today.getMonth() + 1 || (m === today.getMonth() + 1 && d < today.getDate())) {
          y += 1;
        }
        return `${String(d).padStart(2, "0")}/${String(m).padStart(2, "0")}/${y}`;
      }
    }

    // Written date: "20 de dezembro", "15 de janeiro de 2027"
    const written = n.match(/\b(\d{1,2})\s+de\s+([a-z]+)(?:\s+de\s+(\d{4}))?\b/);
    if (written && MONTHS_MAP[written[2]]) {
      const d = parseInt(written[1], 10);
      const m = MONTHS_MAP[written[2]];
      let y = written[3] ? parseInt(written[3], 10) : today.getFullYear();
      if (!written[3] && (m < today.getMonth() + 1 || (m === today.getMonth() + 1 && d < today.getDate()))) {
        y += 1;
      }
      if (d >= 1 && d <= 31) {
        return `${String(d).padStart(2, "0")}/${String(m).padStart(2, "0")}/${y}`;
      }
    }

    // Relative dates
    if (/\bdepois de amanha\b/.test(n)) {
      const dt = new Date(today);
      dt.setDate(dt.getDate() + 2);
      return formatDateBR(dt);
    }
    if (/\bamanha\b/.test(n)) {
      const dt = new Date(today);
      dt.setDate(dt.getDate() + 1);
      return formatDateBR(dt);
    }
    if (/\bhoje\b/.test(n) && (state.expectingField === "data_evento" || /\b(reservar|vaga|disponi|horario|almoco|grupo|hoje as)\b/.test(n))) {
      return formatDateBR(today);
    }

    // Weekday names (next occurrence)
    const weekdays = [
      { re: /\bdomingo\b/, dow: 0 },
      { re: /\bsegunda\b/, dow: 1 },
      { re: /\bterca\b/, dow: 2 },
      { re: /\bquarta\b/, dow: 3 },
      { re: /\bquinta\b/, dow: 4 },
      { re: /\bsexta\b/, dow: 5 },
      { re: /\bsabado\b/, dow: 6 }
    ];
    for (const wd of weekdays) {
      if (wd.re.test(n) && (state.expectingField === "data_evento" || /\b(nesse|neste|proximo|proxima|no|na|para|dia|reservar|grupo|vaga)\b/.test(n))) {
        const dt = new Date(today);
        let diff = (wd.dow - dt.getDay() + 7) % 7;
        if (diff === 0) diff = 7;
        dt.setDate(dt.getDate() + diff);
        return formatDateBR(dt);
      }
    }

    return null;
  }

  function extractTime(raw) {
    const n = normalizeText(raw);

    // Strip phone numbers so digits don't get confused
    const cleaned = n.replace(/\(?\d{2}\)?\s*9?\d{4}[-\s]?\d{4}/g, " ");

    if (/\bmeio[\s-]?dia e meia\b/.test(cleaned)) return "12:30";
    if (/\bmeio[\s-]?dia\b/.test(cleaned)) return "12:00";

    // Explicit 12h30 / 12:30 / 12h
    const m1 = cleaned.match(/\b([01]?\d|2[0-3])\s*(?:h|:)\s*([0-5]\d)\b/);
    if (m1) {
      return `${String(parseInt(m1[1], 10)).padStart(2, "0")}:${m1[2]}`;
    }
    const m2 = cleaned.match(/\b([01]?\d|2[0-3])\s*(?:h|horas?)\b/);
    if (m2) {
      const h = parseInt(m2[1], 10);
      if (h >= 6 && h <= 22) {
        return `${String(h).padStart(2, "0")}:00`;
      }
    }
    // "as 13 e meia" / "14 e meia"
    const mHalf = cleaned.match(/\b(?:as\s*)?([01]?\d|2[0-3])\s+e\s+meia\b/);
    if (mHalf) {
      return `${String(parseInt(mHalf[1], 10)).padStart(2, "0")}:30`;
    }
    // "as 13" / "para 14"
    const mAt = cleaned.match(/\b(?:as|para as|chegada as|horario)\s+([01]?\d|2[0-3])\b/);
    if (mAt) {
      const h = parseInt(mAt[1], 10);
      if (h >= 7 && h <= 22) return `${String(h).padStart(2, "0")}:00`;
    }
    // If specifically expecting time and user just typed "13" or "1130"
    if (state.expectingField === "horario_chegada") {
      const mBare = cleaned.match(/^\s*(\d{1,2})\s*$/);
      if (mBare) {
        const h = parseInt(mBare[1], 10);
        if (h >= 7 && h <= 22) return `${String(h).padStart(2, "0")}:00`;
      }
    }
    return null;
  }

  function extractPhone(raw) {
    const m = raw.match(/(?:\+?55\s*)?(?:\(?\d{2}\)?\s*)?9?\d{4}[-\s]?\d{4}\b/);
    if (!m) return null;
    const digits = m[0].replace(/\D/g, "");
    if (digits.length < 8) return null;
    return m[0].trim();
  }

  function extractCounts(raw) {
    const n = normalizeText(raw);
    const cleaned = n
      .replace(/\(?\d{2}\)?\s*9?\d{4}[-\s]?\d{4}/g, " ")
      .replace(/\b\d{1,2}[\/\-]\d{1,2}(?:[\/\-]\d{2,4})?\b/g, " ")
      .replace(/\b\d{1,2}\s*(?:h|:)\s*\d{0,2}\b/g, " ")
      .replace(/r\$\s*\d+[.,]?\d*/g, " ")
      .replace(/\b(2026|2027|2028)\b/g, " ");

    let adultos = null;
    let criancas = null;

    const mAd = cleaned.match(/\b(\d{1,3})\s*(?:adultos?|pagantes?)\b/);
    if (mAd) adultos = parseInt(mAd[1], 10);

    const mCr = cleaned.match(/\b(\d{1,3})\s*(?:criancas?|menores?|kids)\b/);
    if (mCr) criancas = parseInt(mCr[1], 10);

    if (/\b(?:sem|nenhuma|zero|nao tem|nao ha|0)\s*criancas?\b/.test(cleaned) ||
        (state.expectingField === "criancas" && /\b(?:nao|nenhuma|zero|0|sem)\b/.test(cleaned))) {
      criancas = 0;
    }

    if (adultos === null) {
      const mPess = cleaned.match(/\b(\d{1,3})\s*(?:pessoas?|passageiros?|turistas?|participantes?|pax|lugares?|integrantes?|convidados?)\b/);
      if (mPess) adultos = parseInt(mPess[1], 10);
    }

    if (adultos === null) {
      const mPara = cleaned.match(/\b(?:para|somos|grupo de|excursao de|onibus com|com)\s+(\d{1,3})\b/);
      if (mPara) {
        const val = parseInt(mPara[1], 10);
        if (val > 0 && val <= 350) adultos = val;
      }
    }

    // Direct answer when prompted specifically for adults or children
    if (adultos === null && state.expectingField === "pessoas") {
      const mJust = cleaned.match(/^\s*(\d{1,3})\s*$/);
      if (mJust) adultos = parseInt(mJust[1], 10);
    }
    if (criancas === null && state.expectingField === "criancas") {
      const mJust = cleaned.match(/^\s*(\d{1,3})\s*$/);
      if (mJust) criancas = parseInt(mJust[1], 10);
    }

    return { adultos, criancas };
  }

  function extractService(raw) {
    const n = normalizeText(raw);
    if (/\bcombo\b/.test(n) || (/\bcafe\b/.test(n) && /\balmoco\b/.test(n))) {
      return "Combo Café + Almoço";
    }
    if (/\bcafe da manha\b/.test(n) || /\bdesjejum\b/.test(n) || (state.expectingField === "servico" && /\bcafe\b/.test(n))) {
      return "Café da Manhã";
    }
    if (/\balmoco\b/.test(n) || /\bbuffet\b/.test(n) || /\bfogao a lenha\b/.test(n)) {
      return "Almoço Buffet";
    }
    return null;
  }

  function extractPayment(raw) {
    const n = normalizeText(raw);
    // Check mixing attempt first!
    const wantsMix =
      /\bmistur/.test(n) ||
      (/\bparte\b/.test(n) && /\b(outra parte|separado|individual|caixa)\b/.test(n)) ||
      (/\bmetade\b/.test(n) && /\b(metade|caixa|individual|separado)\b/.test(n)) ||
      (/\balguns?\b/.test(n) && /\b(64|unico|antecipado)\b/.test(n) && /\b(68|caixa|separado|individual)\b/.test(n)) ||
      (/\b64\b/.test(n) && /\b68\b/.test(n) && /\b(parte|alguns|outros|separado|mistur|junto)\b/.test(n));

    if (wantsMix) return { mixedAttempt: true, modality: null };

    if (/\b(pagamento unico|acerto unico|unico|tudo junto|junto|uma conta so|uma unica conta|64)\b/.test(n)) {
      return { mixedAttempt: false, modality: "Pagamento Único (R$ 64,00)" };
    }
    if (/\b(individual|cada um|separado|no caixa|cartaozinho|68)\b/.test(n)) {
      return { mixedAttempt: false, modality: "Pagamento Individual (R$ 68,00)" };
    }
    return { mixedAttempt: false, modality: null };
  }

  function extractNameAndAgency(raw) {
    let nome = null;
    let agencia = null;
    const trimmed = raw.trim();

    // Patterns like "Sou João da Agência Serra Turismo" or "Meu nome é Ana, empresa TechVale"
    const mFull = trimmed.match(/(?:meu nome [eé]|me chamo|sou (?:o |a )?)\s*([A-ZÀ-Úa-zà-ú][A-Za-zÀ-ú\s]{1,35}?)(?:\s*(?:,|da|do|de|pela|representando)\s+(?:ag[êe]ncia|empresa|excurs[ãa]o|turismo|grupo)?\s*([A-ZÀ-Úa-zà-ú0-9][A-Za-zÀ-ú0-9\s.&-]{2,45}))?(?:[.,;\n]|$)/i);
    if (mFull) {
      const candNome = mFull[1].trim();
      if (!/^(guia|responsavel|responsável|motorista|cliente|uma agencia|uma agência|um grupo)/i.test(candNome)) {
        nome = candNome;
      }
      if (mFull[2]) {
        const candAg = mFull[2].trim();
        if (!/^(telefone|tel|whatsapp|whats|zap|celular|contato|fone|email|e-mail|para|dia|no dia|quero|gostaria)/i.test(candAg)) {
          agencia = candAg;
        }
      }
    }

    // Explicit "Agência X" / "Empresa X" / "Excursão X"
    if (!agencia) {
      const mAg = trimmed.match(/\b(ag[êe]ncia|excurs[ãa]o|empresa|turismo|viagens)\s+([A-ZÀ-Úa-zà-ú0-9][A-Za-zÀ-ú0-9\s.&-]{2,40}?)(?=\s*(?:,|;|\.|para|no dia|dia|em|com|\d{2}\/|\(|$))/i);
      if (mAg) {
        const prefix = mAg[1];
        const rest = mAg[2].trim();
        if (!/^(de|para|com|que|quer|gostaria|precisa)$/i.test(rest)) {
          agencia = `${prefix.charAt(0).toUpperCase() + prefix.slice(1)} ${rest}`;
        }
      }
    }

    // When directly expecting name & agency
    if ((state.expectingField === "responsavel_agencia" || state.expectingField === "nome_responsavel") && !nome) {
      // Remove phone if user gave it together
      let clean = trimmed
        .replace(/(?:\+?55\s*)?(?:\(?\d{2}\)?\s*)?9?\d{4}[-\s]?\d{4}/g, "")
        .replace(/\b(?:telefone|whatsapp|whats|zap|celular|contato|fone)\b\s*:?/gi, "")
        .trim();
      clean = clean.replace(/^[,;\-\s]+|[,;\-\s]+$/g, "");
      if (clean.length >= 2) {
        if (state.expectingField === "nome_responsavel") {
          nome = clean;
        } else {
          const parts = clean.split(/\s*(?:,|\/|-|\bda\b|\bdo\b|\b-\b)\s*/i).filter(Boolean);
          if (parts.length >= 2) {
            nome = parts[0].trim();
            agencia = parts.slice(1).join(" - ").trim();
          } else {
            nome = clean;
          }
        }
      }
    } else if (state.expectingField === "agencia" && !agencia) {
      let clean = trimmed.replace(/(?:\+?55\s*)?(?:\(?\d{2}\)?\s*)?9?\d{4}[-\s]?\d{4}/g, "").trim();
      if (clean.length >= 2) agencia = clean;
    }

    return { nome, agencia };
  }

  function detectClientType(raw) {
    const n = normalizeText(raw);
    if (/\b(agencia|operadora|turismo|viagens)\b/.test(n)) return "Agência/Excursão";
    if (/\b(guia|excursao|onibus|van|microonibus|caravana|fretado)\b/.test(n)) return "Excursão/Guia";
    if (/\b(empresa|corporativ|confraternizacao|equipe|evento empresarial)\b/.test(n)) return "Empresa";
    if (/\b(grupo|igreja|escola|formatura|melhor idade|terceira idade)\b/.test(n)) return "Grupo";
    return null;
  }

  // =========================================================================
  // POLICY & FAQ DETECTORS
  // =========================================================================
  function detectSpecialRequests(raw) {
    const n = normalizeText(raw);
    const flags = {
      asksAudioOrAttachment: /\b(audio|voz|gravar|mandar foto|enviar foto|anexo|anexar|pdf|documento|arquivo|imagem|comprovante)\b/.test(n),
      asksDrinksOrDessert: /\b(bebida|refrigerante|suco|agua|cerveja|vinho|sobremesa|doce|pudim|incluso|inclusa|incluido)\b/.test(n),
      asksChildren: /\b(crianca|criancas|menor|menores|filho|filhos|idade|quilo|kg)\b/.test(n),
      asksCourtesy: /\b(cortesia|cortesias|guia paga|motorista paga|coordenador|gratis|gratuidade)\b/.test(n),
      asksCourtesyException:
        /\b([4-9]|[1-9]\d)\s*cortesias?\b/.test(n) ||
        /\b(mais\s*cortesia|cortesia\s*extra|marmita\s*extra|marmitas?\b|desconto\s*especial|abaixar|melhorar\s*o\s*valor|condicao\s*especial|parceria\s*especial|acima\s*do\s*teto)\b/.test(n),
      asksPrices: /\b(preco|precos|valor|valores|tabela|tarifa|quanto custa|quanto e|orcamento|cotacao)\b/.test(n),
      asksHoursOrCapacity: /\b(horario|funciona|abre|fecha|ate que horas|capacidade|quantos lugares|tempo|permanencia)\b/.test(n),
      mentionsCityTour: /\b(city\s*tour|passeio|teleferico|horto|capivari|trem|maria fumaca|horario marcado|roteiro)\b/.test(n),
      asksAvailability: /\b(disponib|vaga|vagas|livre|livres|agenda|lotado|tem vaga|tem horario|quais horarios|quais datas|consultar)\b/.test(n),
      mentions2027: /\b2027\b/.test(n),
      isAffirmative: /^(sim|s|claro|pode|pode sim|confirmo|confirmado|fechado|ok|beleza|perfeito|esta certo|ta certo|tudo certo|isso|isso mesmo|com certeza|manda ver|pode registrar|pode enviar)[\s!.,😊🤝👍]*$/i.test(n),
      isNegative: /^(nao|n|ainda nao|espera|calma|quero alterar|mudar|corrigir|cancelar)[\s!.,]*$/i.test(n)
    };
    return flags;
  }

  // =========================================================================
  // MESSAGE BUILDERS (Warm Campos do Jordão Hospitality + WhatsApp Formatting)
  // =========================================================================
  function buildWelcomeMessage() {
    return (
      `Olá! Tudo bem? Seja muito bem-vindo(a) ao *Restaurante Rancho do Tio Lé*, aqui em Campos do Jordão! 😊\n\n` +
      `Como posso te ajudar hoje? Você está planejando uma visita em família ou seria uma reserva para grupo ou excursão?`
    );
  }

  function buildAvulsoInfo() {
    return (
      `Que alegria receber vocês por aqui! 😊\n\n` +
      `Para *clientes avulsos e famílias pequenas*, funcionamos com atendimento normal no salão, sem necessidade de tarifa fechada de excursão:\n\n` +
      `• *Serviço:* Buffet à vontade no fogão à lenha\n` +
      `• *Horário de atendimento:* encerramos às *15h30*\n` +
      `• *Crianças:* pagam no quilo (*R$ 99,90/kg* — R$ 9,99 a cada 100g)\n` +
      `• *Bebidas e sobremesas:* cobradas à parte (sobremesas a *R$ 69,90/kg*)\n\n` +
      `Uma dica carinhosa: entre *12h00 e 14h00* (especialmente sábados, domingos e feriados) é o nosso horário de maior movimento. Chegando um pouquinho antes ou depois das 14h, costuma ser mais tranquilo.\n\n` +
      `Ficou com alguma dúvida sobre o restaurante, ou na verdade seria para um grupo/excursão?`
    );
  }

  function buildGroupPricingTable(is2027 = false) {
    if (is2027) {
      return (
        `Para datas a partir de *01/01/2027*, a nossa tabela tarifária está em atualização e os valores estão sujeitos a reajuste — por isso não podemos garantir as tarifas de 2026 para 2027.\n\n` +
        `Mesmo assim, já posso coletar todos os dados do seu grupo, verificar a agenda e encaminhar para o nosso time comercial te enviar a cotação vigente de 2027! 🤝`
      );
    }
    return (
      `Perfeito! Aqui estão as condições do nosso *Almoço para Grupos* (Buffet à vontade no fogão à lenha — vigência 2026):\n\n` +
      `• *Pagamento Único:* *R$ 64,00 por adulto* _(válido exclusivamente quando o responsável, guia ou agência reúne o valor e faz um único acerto pelo grupo inteiro — não é permitido misturar modalidades)_\n` +
      `• *Pagamento Individual:* *R$ 68,00 por adulto* _(cada passageiro paga direto no caixa com cartãozinho individual)_\n` +
      `• *Crianças:* pagam no quilo — *R$ 99,90/kg* *(R$ 9,99 a cada 100g)* _(não entram na tarifa adulta nem na contagem de cortesias)_\n` +
      `• *Bebidas e sobremesas:* cobradas à parte *(sobremesas: R$ 69,90/kg)*\n` +
      `• *Cortesias:* *1 cortesia a cada 10 adultos pagantes*, com teto máximo de *3 cortesias por grupo* _(guia, motorista, coordenador)_\n` +
      `• *Horário limite para chegada de grupos:* até *15h20* _(encerramos às 15h30)_`
    );
  }

  function buildAvailabilityFeedback(avail, booking) {
    if (!avail || !avail.ok) return "";
    const parts = [];
    const dataLabel = `*${avail.data}* (${avail.dia_semana})`;

    if (avail.ano_2027_ou_posterior) {
      parts.push(
        `📅 Anotei a data ${dataLabel}. Como é para *2027*, vale lembrar que a tabela vigente atual é de 2026 e os valores para 2027 estão em atualização — vou coletar seus dados e encaminhar para a equipe comercial te enviar a cotação atualizada.`
      );
    }

    if (avail.bloqueio_horario_limite) {
      const sugestoes = (avail.horarios_sugeridos || []).slice(-4).map(formatTimeBR).join(", ");
      parts.push(
        `⏰ Sobre o horário *${formatTimeBR(avail.horario_solicitado)}*: o último horário permitido para chegada de grupos é *15h20*, pois encerramos o atendimento às *15h30*.\n` +
        (sugestoes ? `Consultei nossa agenda para ${dataLabel} e temos opções antes do limite, como: *${sugestoes}*. Qual horário ficaria melhor para vocês?` : `Qual horário até *15h20* ficaria melhor para o grupo?`)
      );
      return parts.join("\n\n");
    }

    if (avail.nivel === "lotado" || avail.nivel === "contencao_pico") {
      const altList = (avail.horarios_fora_pico && avail.horarios_fora_pico.length > 0
        ? avail.horarios_fora_pico
        : avail.horarios_sugeridos || []
      ).map(formatTimeBR);

      if (avail.nivel === "contencao_pico") {
        parts.push(
          `⚠️ Consultei nossa planilha de agendamentos para ${dataLabel} às *${formatTimeBR(avail.horario_solicitado)}*.\n` +
          `Esse horário está na nossa *faixa de pico (12h00 às 14h00)* e já apresenta *alta ocupação / contenção* no salão (${avail.ocupacao_atual_janela_1h} pessoas já agendadas nessa janela de 1h, dentro dos 250 lugares compartilhados com clientes avulsos). Por isso, *não posso prometer vaga* nesse horário agora.`
        );
      } else {
        parts.push(
          `⚠️ Consultei nossa planilha de agendamentos para ${dataLabel} às *${formatTimeBR(avail.horario_solicitado)}* e a projeção ultrapassa nossa capacidade total de *250 lugares* nessa janela de 1 hora.`
        );
      }

      if (altList.length > 0) {
        parts.push(
          `Para garantir uma experiência mais tranquila ao grupo, na planilha temos horários mais livres como: *${altList.join(", ")}*.\n` +
          `Você gostaria de ajustar para um desses horários, ou prefere que eu registre a solicitação no horário atual apenas para análise de encaixe pelo time Comercial e de Salão (sem garantia prévia)?`
        );
      }
      return parts.join("\n\n");
    }

    if (avail.horario_solicitado) {
      if (avail.faixa_pico) {
        parts.push(
          `Consultei nossa agenda para ${dataLabel} às *${formatTimeBR(avail.horario_solicitado)}* e, no momento, há disponibilidade preliminar (${avail.ocupacao_atual_janela_1h} pessoas agendadas nessa janela). Como é *faixa de pico (12h00–14h00)*${avail.fim_de_semana ? " em fim de semana" : ""}, a confirmação definitiva fica sempre com o nosso time Comercial e de Salão.`
        );
      } else {
        parts.push(
          `Ótima notícia! Consultei nossa agenda para ${dataLabel} às *${formatTimeBR(avail.horario_solicitado)}* e o horário está com disponibilidade preliminar livre (${avail.ocupacao_atual_janela_1h} lugares ocupados nessa janela). 😊`
        );
      }
    } else {
      // Only date checked
      const bookedCount = (avail.reservas_no_dia || []).length;
      const foraPico = (avail.horarios_fora_pico || []).map(formatTimeBR);
      const todos = (avail.horarios_sugeridos || []).map(formatTimeBR);
      if (bookedCount > 0) {
        const resumo = avail.reservas_no_dia.map(r => `${formatTimeBR(r.horario)} (${r.pessoas} pax)`).join(", ");
        parts.push(
          `Consultei nossa agenda para ${dataLabel}: já temos ${bookedCount} grupo(s) na programação (${resumo}).\n` +
          `Horários com melhor fluidez no salão: *${(foraPico.length ? foraPico : todos).join(", ")}* (lembrando que o último horário de chegada é *15h20*).`
        );
      } else {
        parts.push(
          `Consultei nossa agenda para ${dataLabel} e o dia está bem tranquilo até o momento! Temos horários livres de *11h00 até 15h20* (lembrando que a faixa de pico é entre 12h00 e 14h00).`
        );
      }
    }

    return parts.join("\n\n");
  }

  function getMissingChecklistItems() {
    const b = state.booking;
    const is2027 = Boolean(b.data_info && b.data_info.ano_2027_ou_posterior);
    const isBreakfastOrCombo = b.servico === "Café da Manhã" || b.servico === "Combo Café + Almoço";
    const missing = [];

    if (!b.data_evento) missing.push({ key: "data_evento", label: "*Data desejada* (DD/MM/AAAA)" });
    if (!b.horario_chegada) missing.push({ key: "horario_chegada", label: "*Horário previsto de chegada* (até 15h20)" });
    if (!b.servico) missing.push({ key: "servico", label: "*Serviço* (Almoço Buffet, Café da Manhã ou Combo)" });
    if (b.adultos === null) missing.push({ key: "pessoas", label: "*Quantidade de adultos pagantes*" });
    if (b.criancas === null) missing.push({ key: "criancas", label: "*Quantidade de crianças* (se não houver, pode responder 0)" });
    if (!is2027 && !isBreakfastOrCombo && !b.forma_pagamento) {
      missing.push({ key: "forma_pagamento", label: "*Forma de pagamento* (Pagamento Único R$ 64,00 ou Pagamento Individual R$ 68,00)" });
    }
    if (!b.nome_responsavel || !b.empresa_agencia) {
      if (!b.nome_responsavel && !b.empresa_agencia) {
        missing.push({ key: "responsavel_agencia", label: "*Nome do responsável* e *nome da agência/empresa/grupo*" });
      } else if (!b.nome_responsavel) {
        missing.push({ key: "nome_responsavel", label: "*Nome do responsável*" });
      } else {
        missing.push({ key: "agencia", label: "*Nome da agência, empresa ou excursão*" });
      }
    }
    if (!b.telefone_contato) missing.push({ key: "telefone_contato", label: "*Telefone / WhatsApp de contato*" });

    return missing;
  }

  function buildNextQuestion(missing) {
    if (missing.length === 0) return "";
    state.expectingField = missing[0].key;

    if (missing.length === 1) {
      const m = missing[0];
      const singlePrompts = {
        data_evento: "Para qual *data* vocês estão planejando vir nos visitar?",
        horario_chegada: "E qual seria o *horário previsto de chegada* de vocês? _(Nosso último horário para chegada de grupos é às 15h20.)_",
        servico: "Vocês estão pensando no nosso *almoço buffet no fogão à lenha*, ou seria *café da manhã* ou *combo*?",
        pessoas: "Quantos *adultos pagantes* vêm no grupo?",
        criancas: "Vai ter *crianças* no grupo também? Se sim, quantas mais ou menos?",
        forma_pagamento: "Como vocês preferem fazer o acerto do grupo? O responsável reúne tudo em um *pagamento único* (*R$ 64,00* por adulto) ou cada passageiro prefere acertar *individualmente no caixa* (*R$ 68,00* por adulto)?",
        responsavel_agencia: "Qual o seu *nome* e o nome da *agência, empresa ou grupo* para eu deixar registrado?",
        nome_responsavel: "Qual o *nome do responsável* pela reserva?",
        agencia: "E qual o nome da *agência, empresa ou excursão*?",
        telefone_contato: "Pra fechar, qual o *telefone ou WhatsApp* para a nossa equipe confirmar tudo com você?"
      };
      return singlePrompts[m.key] || `Pode me passar ${m.label.toLowerCase()}?`;
    }

    const keys = missing.map((item) => item.key);
    const has = (k) => keys.includes(k);

    if (has("data_evento") && has("horario_chegada") && has("pessoas")) {
      return "Para eu já dar uma olhadinha na nossa agenda, me conta para qual *data* e *horário* vocês estão pensando em vir, e quantas *pessoas* seriam mais ou menos? 😊";
    }
    if (has("data_evento") && has("horario_chegada")) {
      return "Para qual *data* e *horário* vocês estão planejando a chegada do grupo? _(Lembrando que recebemos grupos até às 15h20.)_";
    }
    if (has("pessoas") && has("criancas")) {
      return "Quantos *adultos pagantes* estão previstos no grupo? E vai ter *crianças* também?";
    }
    if (has("forma_pagamento") && has("criancas")) {
      return "Me conta só se haverá *crianças* no grupo e se vocês preferem fazer o acerto no *pagamento único* (*R$ 64,00*/adulto) ou *individual no caixa* (*R$ 68,00*/adulto).";
    }
    if ((has("responsavel_agencia") || has("nome_responsavel") || has("agencia")) && has("telefone_contato")) {
      return "Para eu deixar tudo certinho e passar para a nossa equipe comercial, me informa o *nome do responsável*, o nome da *agência ou grupo* e um *telefone/WhatsApp* para contato, por favor? 😊";
    }

    // Natural conversational sentence for any remaining combination (no numbered menu)
    const friendlyNames = {
      data_evento: "a *data* desejada",
      horario_chegada: "o *horário previsto de chegada* (até 15h20)",
      servico: "qual *serviço* vocês desejam (almoço buffet, café da manhã ou combo)",
      pessoas: "quantos *adultos pagantes* vêm",
      criancas: "se haverá *crianças* no grupo",
      forma_pagamento: "se preferem *pagamento único* (R$ 64,00) ou *individual* (R$ 68,00)",
      responsavel_agencia: "o *nome do responsável* e da *agência/grupo*",
      nome_responsavel: "o *nome do responsável*",
      agencia: "o nome da *agência ou grupo*",
      telefone_contato: "um *telefone/WhatsApp* para contato"
    };

    const parts = keys.slice(0, 2).map((k) => friendlyNames[k] || k);
    return `Só para eu ir organizando tudo por aqui, pode me dizer ${parts.join(" e ")}?`;
  }

  function buildConfirmationSummary() {
    const b = state.booking;
    const is2027 = Boolean(b.data_info && b.data_info.ano_2027_ou_posterior);
    const isBreakfastOrCombo = b.servico === "Café da Manhã" || b.servico === "Combo Café + Almoço";
    const cortesias = calcCourtesies(b.adultos || 0);
    const totalSalao = (b.adultos || 0) + (b.criancas || 0) + cortesias;

    let pagamentoDisplay = b.forma_pagamento;
    let valorDisplay = "";

    if (is2027) {
      pagamentoDisplay = "Tabela 2027 em atualização";
      valorDisplay = "Sob cotação 2027 (equipe comercial)";
    } else if (isBreakfastOrCombo) {
      pagamentoDisplay = "A validar com equipe comercial";
      valorDisplay = "Sob validação comercial";
    } else if (b.forma_pagamento && b.forma_pagamento.includes("64")) {
      valorDisplay = `${formatBRL((b.adultos || 0) * RULES.PRICE_UNIQUE)} (${b.adultos} adultos × R$ 64,00)`;
    } else {
      valorDisplay = `${formatBRL((b.adultos || 0) * RULES.PRICE_INDIVIDUAL)} (${b.adultos} adultos × R$ 68,00)`;
    }

    const obsText = b.observacoes.length > 0 ? `\n• *Observações:* ${b.observacoes.join(" | ")}` : "";
    const extraNotes = [];
    if (b.peakHoldRequested) {
      extraNotes.push("_Atenção: solicitação em faixa de pico com alta ocupação — sujeita à análise de encaixe sem garantia prévia._");
    }
    if (b.hasException) {
      extraNotes.push("_Pedidos fora da política padrão (cortesias acima do teto ou condições especiais) serão submetidos à aprovação da gestão._");
    }

    return (
      `Perfeito! Confira se os dados da sua solicitação estão certinhos:\n\n` +
      `• *Responsável:* ${b.nome_responsavel}\n` +
      `• *Agência / Grupo:* ${b.empresa_agencia}\n` +
      `• *Contato:* ${b.telefone_contato}\n` +
      `• *Data:* ${b.data_evento}${b.data_info && b.data_info.dia_semana ? ` (${b.data_info.dia_semana})` : ""}\n` +
      `• *Horário previsto:* ${formatTimeBR(b.horario_chegada)}\n` +
      `• *Serviço:* ${b.servico}\n` +
      `• *Adultos pagantes:* ${b.adultos}\n` +
      `• *Crianças (no quilo R$ 99,90/kg):* ${b.criancas}\n` +
      `• *Cortesias pela regra padrão:* ${cortesias} _(1 a cada 10 adultos pagantes, máximo 3)_\n` +
      `• *Total de lugares no salão:* ${totalSalao}\n` +
      `• *Modalidade:* ${pagamentoDisplay}\n` +
      `• *Estimativa adultos:* ${valorDisplay} _(bebidas e sobremesas à parte)_` +
      obsText +
      (extraNotes.length ? `\n\n${extraNotes.join("\n")}` : "") +
      `\n\nPosso registrar essa solicitação na nossa agenda e encaminhar para o time *Comercial e de Salão* confirmar em definitivo? 🤝`
    );
  }

  // =========================================================================
  // MAIN CONVERSATIONAL ENGINE
  // =========================================================================
  async function handleUserMessage(rawText) {
    const text = rawText.trim();
    if (!text || state.isProcessing) return;

    state.isProcessing = true;
    appendMessage("out", text);

    const n = normalizeText(text);
    const flags = detectSpecialRequests(text);
    const replies = [];
    let didCheckCsv = false;

    try {
      // 0. If user mentions voice/audio/attachments
      if (flags.asksAudioOrAttachment) {
        replies.push(
          `Por aqui nosso atendimento funciona *exclusivamente por mensagens de texto digitadas* — não recebemos áudios nem anexos. Pode ficar à vontade para digitar as informações por aqui mesmo que eu já te ajudo! 😊`
        );
      }

      // 1. Handle completed state restart / new inquiry
      if (state.stage === "completed") {
        if (/\b(nova reserva|outro grupo|outro agendamento|mais um|consultar|outra data|preco|valor)\b/.test(n)) {
          const prevName = state.booking.nome_responsavel;
          const prevAgency = state.booking.empresa_agencia;
          const prevPhone = state.booking.telefone_contato;
          state = createInitialState();
          state.segment = "grupo";
          state.stage = "collecting";
          state.booking.nome_responsavel = prevName;
          state.booking.empresa_agencia = prevAgency;
          state.booking.telefone_contato = prevPhone;
        } else {
          replies.push(
            `Se precisar consultar outra data, fazer um novo agendamento de grupo ou tirar qualquer dúvida, é só me chamar por aqui! Será um prazer receber vocês no Rancho do Tio Lé. 😊`
          );
          await botSay(replies);
          state.isProcessing = false;
          return;
        }
      }

      // 2. Confirmation Stage (waiting for final "sim" to write to CSV)
      if (state.stage === "confirm") {
        if (flags.isAffirmative) {
          const b = state.booking;
          const is2027 = Boolean(b.data_info && b.data_info.ano_2027_ou_posterior);
          const isBreakfastOrCombo = b.servico === "Café da Manhã" || b.servico === "Combo Café + Almoço";
          const cortesias = calcCourtesies(b.adultos || 0);

          let status = "Aguardando Confirmação Comercial";
          let formaPag = b.forma_pagamento || "A Definir";
          let valorEst = "";

          if (is2027) {
            status = "Aguardando Cotação 2027";
            formaPag = "Tabela 2027 em Atualização";
            valorEst = "Sob cotação 2027";
          } else if (isBreakfastOrCombo) {
            status = "Aguardando Validação Café/Combo";
            formaPag = "A Validar Comercial";
            valorEst = "Sob validação comercial";
          } else {
            const unit = formaPag.includes("64") ? RULES.PRICE_UNIQUE : RULES.PRICE_INDIVIDUAL;
            valorEst = formatBRL((b.adultos || 0) * unit);
          }

          if (b.hasException) {
            status = "Encaminhado Gestão - Exceção";
          } else if (b.peakHoldRequested) {
            status = "Análise Pico (Sem Garantia)";
          }

          didCheckCsv = true;
          const savedRes = await apiSaveBooking({
            tipo_cliente: b.tipo_cliente,
            nome_responsavel: b.nome_responsavel,
            empresa_agencia: b.empresa_agencia,
            telefone_contato: b.telefone_contato,
            data_evento: b.data_evento,
            horario_chegada: b.horario_chegada,
            servico: b.servico,
            adultos: b.adultos,
            criancas: b.criancas,
            cortesias: cortesias,
            forma_pagamento: formaPag,
            valor_estimado_adultos: valorEst,
            observacoes: b.observacoes.join(" | "),
            status: status
          });

          const protoId = savedRes && savedRes.agendamento ? savedRes.agendamento.ID : "AG-REGISTRADO";
          await refreshCsvDrawer();

          replies.push(
            `Prontinho! Já deixei sua solicitação registrada na nossa agenda sob o código *${protoId}* e encaminhei tudo para o nosso time *Comercial e de Salão*. 😊\n\n` +
            `• *Status atual:* ${status}\n` +
            `• *Próximo passo:* Nossa equipe vai validar direitinho e entrar em contato pelo *${b.telefone_contato}* para a confirmação definitiva.\n\n` +
            `Só lembrando para o planejamento de vocês que o tempo médio de permanência no salão é de cerca de *1 hora* (podendo se estender um pouco se houver fila). Qualquer coisa que precisar, é só me chamar por aqui! 🤝`
          );

          state.stage = "completed";
          await botSay(replies, didCheckCsv);
          state.isProcessing = false;
          return;
        } else if (flags.isNegative) {
          state.stage = "collecting";
          state.expectingField = null;
          replies.push(
            `Sem problema! O que você gostaria de ajustar nos dados (data, horário, quantidade de pessoas, forma de pagamento ou observações)?`
          );
          await botSay(replies);
          state.isProcessing = false;
          return;
        }
        // If user sent an edit directly (e.g. "muda para 14h30" or "são 40 adultos"), fall through to extraction & re-confirm!
        state.stage = "collecting";
      }

      // 3. Triage Stage (FILTRO INICIAL — OBRIGATÓRIO antes da tabela de grupos)
      const explicitGroup =
        state.segment === "grupo" ||
        /\b(grupo|excursao|agencia|guia|empresa|onibus|van|turismo|confraternizacao|evento|excursoes|grupos|reservar para|reserva de grupo|escola|escolar|igreja|melhor idade|caravana|turma|corporativ|trabalho|fretado)\b/.test(n);

      const explicitAvulso =
        /\b(avulso|avulsa|familia|esposa|mulher|marido|namorad|casal|filho|filhos|pais|mae|pai|so eu|sozinho|sozinha|poucas pessoas|mesa pequena|2 pessoas|3 pessoas|4 pessoas|5 pessoas|6 pessoas|duas pessoas|tres pessoas|quatro pessoas|cinco pessoas|seis pessoas)\b/.test(n);

      // Check adult count signal (> 10 people usually means group)
      const earlyCounts = extractCounts(text);
      const bigParty = earlyCounts.adultos !== null && earlyCounts.adultos >= 10;

      if (state.segment === null) {
        if (explicitAvulso && !explicitGroup && !bigParty) {
          state.segment = "avulso";
          state.stage = "avulso_chat";
          replies.push(buildAvulsoInfo());
          await botSay(replies);
          state.isProcessing = false;
          return;
        }

        if (explicitGroup || bigParty) {
          state.segment = "grupo";
          state.stage = "collecting";
        } else {
          // Mandatory Triage before quoting group rates!
          if (flags.asksPrices || flags.asksAvailability || flags.asksHoursOrCapacity || /\b(oi|ola|bom dia|boa tarde|boa noite|tudo bem)\b/.test(n)) {
            replies.push(
              `Oi! Tudo ótimo por aqui, e com você? 😊 Antes de eu te passar os valores certinhos, me conta: você vem em uma visita avulsa com a família ou está organizando para um grupo, excursão ou empresa?`
            );
          } else {
            replies.push(
              `Claro, te ajudo sim! 😊 Só me confirma antes se você está vendo para uma visita avulsa em família ou se seria para um grupo, excursão ou agência, para eu te orientar direitinho.`
            );
          }
          await botSay(replies);
          state.isProcessing = false;
          return;
        }
      }

      // If currently in avulso chat, check if user switched to group or has a walk-in question
      if (state.segment === "avulso") {
        if (explicitGroup || bigParty) {
          state.segment = "grupo";
          state.stage = "collecting";
        } else {
          if (flags.asksDrinksOrDessert) {
            replies.push(`*Bebidas e sobremesas* são cobradas à parte do buffet. As sobremesas saem a *R$ 69,90/kg*. 😊`);
          } else if (flags.asksChildren) {
            replies.push(`Para *crianças*, a cobrança é no quilo: *R$ 99,90/kg* (*R$ 9,99 a cada 100g*). 😊`);
          } else if (flags.asksHoursOrCapacity) {
            replies.push(`Nosso restaurante funciona com *buffet à vontade no fogão à lenha* e encerra o atendimento às *15h30*. A faixa de maior movimento costuma ser entre *12h00 e 14h00*.`);
          } else {
            replies.push(
              `Para clientes avulsos e famílias pequenas, o atendimento é direto no salão com o nosso *buffet à vontade no fogão à lenha* até as *15h30*. Será um prazer receber vocês em Campos do Jordão! 😊\n\nSe em algum momento quiser cotar para um *grupo ou excursão*, é só me avisar.`
            );
          }
          await botSay(replies);
          state.isProcessing = false;
          return;
        }
      }

      // =====================================================================
      // GROUP / AGENCY / EXCURSION / COMPANY FLOW
      // =====================================================================
      const b = state.booking;

      // 4. Extract entities from current message
      const cType = detectClientType(text);
      if (cType) b.tipo_cliente = cType;

      const parsedDate = extractDate(text);
      const parsedTime = extractTime(text);
      const parsedCounts = extractCounts(text);
      const parsedService = extractService(text);
      const parsedPay = extractPayment(text);
      const parsedPhone = extractPhone(text);
      const parsedIdentity = extractNameAndAgency(text);

      let dateOrTimeChanged = false;

      if (parsedDate) {
        b.data_evento = parsedDate;
        dateOrTimeChanged = true;
      }
      if (parsedTime) {
        const mins = timeToMinutes(parsedTime);
        if (mins > RULES.LAST_GROUP_ARRIVAL_MIN) {
          // Do NOT save invalid time > 15:20!
          dateOrTimeChanged = true;
        } else {
          b.horario_chegada = parsedTime;
          b.peakHoldRequested = false;
          dateOrTimeChanged = true;
        }
      }

      if (parsedService) {
        b.servico = parsedService;
      } else if (!b.servico && (/\b(reservar|agendar|almoco|grupo|excursao)\b/.test(n) && !/\bcafe\b/.test(n))) {
        // Default only if user explicitly mentions lunch or asks pricing for lunch
        if (/\balmoco\b/.test(n)) b.servico = "Almoço Buffet";
      }

      if (parsedCounts.adultos !== null) {
        b.adultos = parsedCounts.adultos;
      }
      if (parsedCounts.criancas !== null) {
        b.criancas = parsedCounts.criancas;
      }
      if (parsedPhone) {
        b.telefone_contato = parsedPhone;
      }
      if (parsedIdentity.nome) {
        b.nome_responsavel = parsedIdentity.nome;
      }
      if (parsedIdentity.agencia) {
        b.empresa_agencia = parsedIdentity.agencia;
      }

      // Check if user wants to keep peak slot on hold after warning
      if (b.availability && b.availability.nivel === "contencao_pico" &&
          /\b(manter|pode registrar|analise|encaixe|lista de espera|mesmo assim|tenta|tente|esse horario|prefiro manter)\b/.test(n)) {
        b.peakHoldRequested = true;
        if (!b.observacoes.some(o => o.includes("pico"))) {
          b.observacoes.push("Solicitou análise de encaixe em faixa de pico (sem garantia prévia)");
        }
      }

      // 5. Handle specific business rule responses & mid-flow questions

      // 5a. Attempt to mix payment modalities (PROIBIDO MISTURAR)
      if (parsedPay.mixedAttempt) {
        replies.push(
          `Sobre a forma de pagamento: *não é permitido misturar modalidades* no mesmo grupo (por exemplo, parte pagar antecipado a R$ 64,00 e parte pagar separado no caixa a R$ 68,00).\n\n` +
          `• A tarifa de *R$ 64,00/adulto* vale *exclusivamente* para *Pagamento Único* (um único acerto pelo grupo inteiro).\n` +
          `• Se houver pagamentos individuais no caixa, o grupo inteiro entra na tarifa de *Pagamento Individual (R$ 68,00/adulto)*.\n\n` +
          `Qual das duas opções vocês preferem seguir?`
        );
      } else if (parsedPay.modality) {
        const is2027 = b.data_info && b.data_info.ano_2027_ou_posterior;
        if (!is2027) {
          b.forma_pagamento = parsedPay.modality;
        }
      }

      // 5b. Courtesy exception / extra discount / marmitas extras
      if (flags.asksCourtesyException) {
        b.hasException = true;
        if (!b.observacoes.some(o => o.includes("exceção"))) {
          b.observacoes.push(`Pedido de exceção para gestão: "${text.slice(0, 90)}"`);
        }
        replies.push(
          `Entendo perfeitamente o seu pedido! Pela nossa regra padrão, trabalhamos com *1 cortesia a cada 10 adultos pagantes*, com *teto máximo de 3 cortesias por grupo* (para guia, motorista e coordenador), e não consigo autorizar cortesias acima desse teto, marmitas extras ou descontos fora da tabela por aqui.\n\n` +
          `Mas já deixei sua solicitação anotada para encaminhar à *aprovação da gestão* junto com os dados do grupo. 🤝`
        );
      } else if (flags.asksCourtesy) {
        const exemplo = b.adultos !== null
          ? `\n\nPara o seu grupo de *${b.adultos} adultos pagantes*, vocês têm direito a *${calcCourtesies(b.adultos)} cortesia(s)* _(crianças não entram nessa contagem)_.`
          : "";
        replies.push(
          `Nossa política de cortesias funciona assim:\n\n` +
          `• *1 cortesia a cada 10 adultos pagantes*, com *teto máximo de 3 cortesias por grupo* _(destinadas a guia, motorista ou coordenador)_.\n` +
          `• Exemplos: 10 a 19 adultos = 1 | 20 a 29 = 2 | 30 ou mais = 3 cortesias (máximo).\n` +
          `• Crianças pagam no quilo e não entram na base de adultos pagantes.` + exemplo
        );
      }

      // 5c. Drinks & desserts question
      if (flags.asksDrinksOrDessert) {
        replies.push(
          `*Bebidas e sobremesas* não estão inclusas no buffet e são cobradas à parte. As *sobremesas* saem a *R$ 69,90/kg*. 😊`
        );
      }

      // 5d. Children pricing question
      if (flags.asksChildren && !flags.asksPrices && parsedCounts.criancas === null) {
        replies.push(
          `As *crianças* pagam no quilo: *R$ 99,90/kg* (*R$ 9,99 a cada 100g*). Elas não entram na tarifa fechada adulta (R$ 64/R$ 68) e não contam para o cálculo de cortesias.`
        );
      }

      // 5e. City Tour / stay duration note
      if (flags.mentionsCityTour) {
        if (!b.observacoes.some(o => o.includes("City Tour"))) {
          b.observacoes.push("Grupo mencionou passeio/City Tour na sequência");
        }
        replies.push(
          `Ótimo você avisar sobre o passeio/City Tour! Considere no roteiro que o *tempo médio de permanência no salão é de cerca de 1 hora* (podendo se estender um pouco se houver fila, especialmente entre 12h00 e 14h00).`
        );
      }

      // 5f. Breakfast / Combo rule (Rule 2.4)
      if (parsedService === "Café da Manhã" || parsedService === "Combo Café + Almoço") {
        replies.push(
          `Anotado: *${parsedService}*! Para café da manhã ou combo para grupos, eu vou coletar os dados completos (data, horário, quantidade de pessoas e contato) e verificar a *disponibilidade e condição atualizada* junto à nossa equipe comercial antes de confirmar valores ou fechamento. 😊`
        );
      }

      // 5g. 2027 mention without full date yet (Rule 2.5)
      if (flags.mentions2027 && !parsedDate) {
        replies.push(buildGroupPricingTable(true));
        state.sentPricingTable = true;
      }

      // 5h. Send group pricing table when first entering group flow or when asked about prices
      const is2027Date = parsedDate && parsedDate.endsWith("/2027");
      if ((!state.sentPricingTable || flags.asksPrices) && !flags.mentions2027) {
        if (parsedService !== "Café da Manhã" && parsedService !== "Combo Café + Almoço") {
          replies.push(buildGroupPricingTable(Boolean(is2027Date)));
          state.sentPricingTable = true;
        }
      }

      // 6. REAL-TIME CSV AVAILABILITY CHECK (testes Agendamentos TIO LÉ.csv)
      const timeToCheck = parsedTime || b.horario_chegada || "";
      if (b.data_evento && (dateOrTimeChanged || flags.asksAvailability || (parsedCounts.adultos !== null && b.horario_chegada))) {
        didCheckCsv = true;
        const estPessoas = (b.adultos || 0) + (b.criancas || 0) + calcCourtesies(b.adultos || 0);
        const avail = await apiCheckAvailability(b.data_evento, timeToCheck, estPessoas);

        if (avail && avail.ok) {
          b.data_info = {
            ano_2027_ou_posterior: avail.ano_2027_ou_posterior,
            dia_semana: avail.dia_semana,
            fim_de_semana: avail.fim_de_semana
          };
          b.availability = avail;

          // If date is 2027, clear any 2026 payment rate so we never guarantee 2026 rates
          if (avail.ano_2027_ou_posterior) {
            b.forma_pagamento = null;
          }

          // If user gave a time > 15:20 or lotado, clear horario_chegada so we collect a valid one
          if (avail.bloqueio_horario_limite || avail.nivel === "lotado") {
            b.horario_chegada = null;
          }

          const availMsg = buildAvailabilityFeedback(avail, b);
          if (availMsg) replies.push(availMsg);

          // If high occupancy in peak and user hasn't decided whether to switch or request hold, wait for their decision before rushing checklist
          if (avail.nivel === "contencao_pico" && !b.peakHoldRequested) {
            state.expectingField = "horario_chegada";
            await botSay(replies, didCheckCsv);
            state.isProcessing = false;
            return;
          }

          if (avail.bloqueio_horario_limite || avail.nivel === "lotado") {
            state.expectingField = "horario_chegada";
            await botSay(replies, didCheckCsv);
            state.isProcessing = false;
            return;
          }
        }
      } else if (parsedTime && !b.data_evento) {
        // User gave time > 15:20 even before giving a date!
        if (timeToMinutes(parsedTime) > RULES.LAST_GROUP_ARRIVAL_MIN) {
          replies.push(
            `⏰ Atenção ao horário: o *último horário permitido para chegada de grupos é 15h20*, pois encerramos o atendimento às *15h30*. Qual horário até 15h20 seria melhor para o seu grupo?`
          );
          state.expectingField = "horario_chegada";
          await botSay(replies);
          state.isProcessing = false;
          return;
        }
      }

      // 7. Check if all mandatory checklist fields are filled
      const missing = getMissingChecklistItems();
      if (missing.length === 0) {
        // Double-check CSV availability with final headcount if not checked with headcount yet
        if (!didCheckCsv && b.data_evento && b.horario_chegada) {
          didCheckCsv = true;
          const totalPax = (b.adultos || 0) + (b.criancas || 0) + calcCourtesies(b.adultos || 0);
          const avail = await apiCheckAvailability(b.data_evento, b.horario_chegada, totalPax);
          if (avail && avail.ok) {
            b.availability = avail;
            if ((avail.nivel === "contencao_pico" && !b.peakHoldRequested) || avail.nivel === "lotado") {
              replies.push(buildAvailabilityFeedback(avail, b));
              if (avail.nivel === "lotado") b.horario_chegada = null;
              state.expectingField = "horario_chegada";
              await botSay(replies, didCheckCsv);
              state.isProcessing = false;
              return;
            }
          }
        }

        state.stage = "confirm";
        state.expectingField = null;
        replies.push(buildConfirmationSummary());
      } else {
        // Ask next checklist items naturally (avoid duplicate question if mixing payment already asked)
        if (!parsedPay.mixedAttempt) {
          replies.push(buildNextQuestion(missing));
        }
      }

      await botSay(replies, didCheckCsv);
    } catch (err) {
      console.error(err);
      await botSay(
        `Desculpe, tive uma instabilidade momentânea ao consultar nossa planilha de agendamentos. Pode tentar enviar novamente? 😊`
      );
    } finally {
      state.isProcessing = false;
    }
  }

  // =========================================================================
  // UI EVENTS & TEXT-ONLY ENFORCEMENT
  // =========================================================================
  function autoResizeTextarea() {
    el.messageInput.style.height = "auto";
    el.messageInput.style.height = Math.min(el.messageInput.scrollHeight, 112) + "px";
  }

  el.messageInput.addEventListener("input", autoResizeTextarea);

  el.messageInput.addEventListener("keydown", (e) => {
    if (e.key === "Enter" && !e.shiftKey) {
      e.preventDefault();
      el.chatForm.requestSubmit();
    }
  });

  // Strictly block file/image paste or drag-and-drop (NO attachments / NO audio)
  el.messageInput.addEventListener("paste", (e) => {
    const items = e.clipboardData && e.clipboardData.items ? Array.from(e.clipboardData.items) : [];
    const hasFile = items.some((it) => it.kind === "file");
    if (hasFile) {
      e.preventDefault();
      showToast("Atendimento exclusivo por texto digitado. Áudios e anexos não são aceitos.");
    }
  });

  ["dragover", "drop"].forEach((evtName) => {
    document.addEventListener(evtName, (e) => {
      e.preventDefault();
      if (evtName === "drop") {
        showToast("Atendimento exclusivo por texto digitado. Áudios e anexos não são aceitos.");
      }
    });
  });

  el.chatForm.addEventListener("submit", (e) => {
    e.preventDefault();
    const val = el.messageInput.value.trim();
    if (!val || state.isProcessing) return;
    el.messageInput.value = "";
    autoResizeTextarea();
    el.messageInput.focus();
    handleUserMessage(val);
  });

  // Drawer controls
  function toggleDrawer(forceOpen) {
    const shouldOpen = typeof forceOpen === "boolean" ? forceOpen : !el.infoDrawer.classList.contains("open");
    el.infoDrawer.classList.toggle("open", shouldOpen);
    if (shouldOpen) refreshCsvDrawer();
  }

  el.btnOpenContactInfo.addEventListener("click", () => toggleDrawer(true));
  el.btnCloseDrawer.addEventListener("click", () => toggleDrawer(false));
  el.btnHeaderCsv.addEventListener("click", () => toggleDrawer());
  el.btnToggleCsvSidebar.addEventListener("click", () => toggleDrawer());
  el.btnRefreshCsv.addEventListener("click", () => refreshCsvDrawer());

  // Header menu
  el.btnHeaderMenu.addEventListener("click", (e) => {
    e.stopPropagation();
    el.headerDropdown.hidden = !el.headerDropdown.hidden;
  });

  document.addEventListener("click", () => {
    el.headerDropdown.hidden = true;
  });

  el.menuContactInfo.addEventListener("click", () => {
    el.headerDropdown.hidden = true;
    toggleDrawer(true);
  });

  el.menuDownloadCsv.addEventListener("click", () => {
    el.headerDropdown.hidden = true;
    triggerCsvDownload();
  });

  const btnDownloadCsvDrawer = document.getElementById("btnDownloadCsvDrawer");
  if (btnDownloadCsvDrawer) {
    btnDownloadCsvDrawer.addEventListener("click", (e) => {
      if (useLocalFallback) {
        e.preventDefault();
        triggerCsvDownload();
      }
    });
  }

  function toggleTheme() {
    document.body.classList.toggle("wa-dark");
    const isDark = document.body.classList.contains("wa-dark");
    localStorage.setItem("tiole_wa_theme", isDark ? "dark" : "light");
  }

  el.btnThemeToggle.addEventListener("click", toggleTheme);
  el.menuThemeToggle.addEventListener("click", () => {
    el.headerDropdown.hidden = true;
    toggleTheme();
  });

  async function resetConversation() {
    state = createInitialState();
    // Keep date chip and system chip, clear messages
    const rows = el.messagesList.querySelectorAll(".wa-msg-row");
    rows.forEach((r) => r.remove());
    hideTypingIndicator();
    await botSay(buildWelcomeMessage());
    el.messageInput.focus();
  }

  el.btnResetChatSidebar.addEventListener("click", resetConversation);
  el.menuResetChat.addEventListener("click", () => {
    el.headerDropdown.hidden = true;
    resetConversation();
  });

  // =========================================================================
  // BOOTSTRAP
  // =========================================================================
  if (localStorage.getItem("tiole_wa_theme") === "dark") {
    document.body.classList.add("wa-dark");
  }

  refreshCsvDrawer();
  botSay(buildWelcomeMessage()).then(() => {
    el.messageInput.focus();
  });
})();
