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
    PEAK_CONTAINMENT_LIMIT: 160,
    LAST_GROUP_ARRIVAL_MIN: 15 * 60 + 20, // 15:20
    CLOSING_TIME_STR: "15h30",
    PEAK_START_MIN: 12 * 60, // 12:00
    PEAK_END_MIN: 14 * 60,   // 14:00
    REF_YEAR: 2026
  };

  // =========================================================================
  // GOOGLE SHEETS LIVE SOURCE CONFIGURATION
  // =========================================================================
  const SHEETS_DEFAULTS = {
    spreadsheetId: "1gEt3r2IqUG9jXX9daJzIub0whu9hVv0dWnLIWJnz810",
    spreadsheetUrl: "https://docs.google.com/spreadsheets/d/1gEt3r2IqUG9jXX9daJzIub0whu9hVv0dWnLIWJnz810/edit?usp=sharing",
    spreadsheetTitle: "Contingência Agendamentos - Rancho do Tio Lé",
    appsScriptUrl: "",
    fallbackTabs: [
      { gid: "0", name: "DEZEMBRO 2026" },
      { gid: "202701", name: "JANEIRO 2027" },
      { gid: "1598483308", name: "MARÇO 2027" },
      { gid: "1021205289", name: "JULHO 2027" }
    ]
  };

  const PENDING_STORAGE_KEY = "tiole_sheets_pending_v2";
  const APPS_SCRIPT_STORAGE_KEY = "tiole_apps_script_url_v1";
  const MONTHS_PT_UPPER = [
    "JANEIRO", "FEVEREIRO", "MARÇO", "ABRIL", "MAIO", "JUNHO",
    "JULHO", "AGOSTO", "SETEMBRO", "OUTUBRO", "NOVEMBRO", "DEZEMBRO"
  ];

  let sheetsConfig = { ...SHEETS_DEFAULTS };
  let configLoaded = false;
  let useDirectGoogleSheets = false; // true em modo estático (GitHub Pages / sem server.ps1)
  let cachedSnapshot = null;
  let cachedSnapshotAt = 0;
  const CACHE_TTL_MS = 15000;

  let activeDrawerTab = "ALL";
  let drawerSearchTerm = "";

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
    menuOpenSheet: document.getElementById("menuOpenSheet"),
    menuDownloadCsv: document.getElementById("menuDownloadCsv"),
    menuThemeToggle: document.getElementById("menuThemeToggle"),
    menuResetChat: document.getElementById("menuResetChat"),
    btnThemeToggle: document.getElementById("btnThemeToggle"),
    btnResetChatSidebar: document.getElementById("btnResetChatSidebar"),
    btnRefreshCsv: document.getElementById("btnRefreshCsv"),
    btnOpenSheetDrawer: document.getElementById("btnOpenSheetDrawer"),
    btnDownloadCsvDrawer: document.getElementById("btnDownloadCsvDrawer"),
    sheetTabsBar: document.getElementById("sheetTabsBar"),
    sheetSearchInput: document.getElementById("sheetSearchInput"),
    csvStats: document.getElementById("csvStats"),
    csvList: document.getElementById("csvList"),
    appsScriptInput: document.getElementById("appsScriptInput"),
    btnSaveAppsScript: document.getElementById("btnSaveAppsScript"),
    appsScriptStatus: document.getElementById("appsScriptStatus"),
    waToast: document.getElementById("waToast")
  };

  // =========================================================================
  // CONVERSATION STATE
  // =========================================================================
  function createInitialState() {
    return {
      segment: null, // null | 'avulso' | 'grupo'
      stage: "triage", // triage | collecting | confirm | completed | avulso_chat
      expectingField: null,
      lastSender: null,
      booking: {
        tipo_cliente: "Grupo/Excursão",
        nome_responsavel: null,
        empresa_agencia: null,
        telefone_contato: null,
        data_evento: null,       // DD/MM/AAAA
        data_info: null,         // { ano_2027_ou_posterior, dia_semana, fim_de_semana }
        horario_chegada: null,   // HH:MM
        servico: null,           // Almoço | Café da Manhã | Café + Almoço
        adultos: null,           // integer
        criancas: null,          // integer
        reembarque: null,        // S | N | ?
        forma_pagamento: null,   // Pagamento Único (R$ 64,00) | Pagamento Individual (R$ 68,00)
        observacoes: [],
        availability: null,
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

  function nowDateTimeStr() {
    const d = new Date();
    const pad = (n) => String(n).padStart(2, "0");
    return `${pad(d.getDate())}/${pad(d.getMonth() + 1)}/${d.getFullYear()} ${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
  }

  function escapeHtml(str) {
    return String(str == null ? "" : str)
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
    const m = /^~?\s*(\d{1,2})\s*[:hH]\s*(\d{2})?$/.exec(String(hhmm).trim());
    if (!m) return -1;
    const h = parseInt(m[1], 10);
    const min = m[2] ? parseInt(m[2], 10) : 0;
    if (h < 0 || h > 23 || min < 0 || min > 59) return -1;
    return h * 60 + min;
  }

  function minutesToHHMM(mins) {
    if (mins < 0) return "";
    const h = Math.floor(mins / 60);
    const m = mins % 60;
    return `${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}`;
  }

  function formatTimeBR(hhmm) {
    if (!hhmm) return "?";
    const s = String(hhmm).trim();
    const m = /^(\d{1,2}):(\d{2})$/.exec(s);
    if (m) return `${String(parseInt(m[1], 10)).padStart(2, "0")}h${m[2]}`;
    return s;
  }

  function normalizeDateBR(rawDate) {
    if (!rawDate) return "";
    const s = String(rawDate).trim();
    const iso = /^(\d{4})[-/](\d{1,2})[-/](\d{1,2})$/.exec(s);
    if (iso) {
      const y = parseInt(iso[1], 10);
      const mo = parseInt(iso[2], 10);
      const d = parseInt(iso[3], 10);
      if (d >= 1 && d <= 31 && mo >= 1 && mo <= 12) {
        return `${String(d).padStart(2, "0")}/${String(mo).padStart(2, "0")}/${y}`;
      }
    }
    const br = /^(\d{1,2})[/-](\d{1,2})[/-](\d{2,4})$/.exec(s);
    if (br) {
      const d = parseInt(br[1], 10);
      const mo = parseInt(br[2], 10);
      let y = parseInt(br[3], 10);
      if (y < 100) y += 2000;
      if (d >= 1 && d <= 31 && mo >= 1 && mo <= 12) {
        return `${String(d).padStart(2, "0")}/${String(mo).padStart(2, "0")}/${y}`;
      }
    }
    return "";
  }

  function getDateInfo(dateBR) {
    const m = /^(\d{2})\/(\d{2})\/(\d{4})$/.exec(dateBR || "");
    if (!m) return { valid: false };
    const d = parseInt(m[1], 10);
    const mo = parseInt(m[2], 10);
    const y = parseInt(m[3], 10);
    const dt = new Date(y, mo - 1, d);
    if (dt.getFullYear() !== y || dt.getMonth() !== mo - 1 || dt.getDate() !== d) {
      return { valid: false };
    }
    const dayNames = ["domingo", "segunda-feira", "terça-feira", "quarta-feira", "quinta-feira", "sexta-feira", "sábado"];
    const dow = dt.getDay();
    return {
      valid: true,
      year: y,
      month: mo,
      day: d,
      is2027Plus: y >= 2027,
      isWeekend: dow === 0 || dow === 6,
      dayName: dayNames[dow],
      iso: `${y}-${String(mo).padStart(2, "0")}-${String(d).padStart(2, "0")}`
    };
  }

  function getTabNameForDate(dateBR) {
    const info = getDateInfo(dateBR);
    if (!info.valid) return "DEZEMBRO 2026";
    return `${MONTHS_PT_UPPER[info.month - 1]} ${info.year}`;
  }

  function parseHorarioWindow(rawTime) {
    if (!rawTime) return { hasTime: false, startMin: -1, endMin: -1, isRange: false };
    const s = normalizeText(rawTime);

    // Intervalo: "11h as 12h", "11h30 as 12h00", "12h45 as 13h00", "19h as 23h", "17h - 23h"
    const rangeM = /(\d{1,2})\s*(?:h|:)\s*(\d{2})?\s*(?:as|a|-|–|—)\s*(\d{1,2})\s*(?:h|:)?\s*(\d{2})?/i.exec(s);
    if (rangeM) {
      const h1 = parseInt(rangeM[1], 10);
      const m1 = rangeM[2] ? parseInt(rangeM[2], 10) : 0;
      const h2 = parseInt(rangeM[3], 10);
      const m2 = rangeM[4] ? parseInt(rangeM[4], 10) : 0;
      if (h1 >= 0 && h1 <= 23 && h2 >= 0 && h2 <= 23) {
        const startMin = h1 * 60 + m1;
        let rawEnd = h2 * 60 + m2;
        if (rawEnd <= startMin) rawEnd = startMin + 60;
        // Se diferença < 60min (janela de chegada, ex: 11h30 às 12h00), soma 1h de permanência;
        // Se >= 60min (ex: 11h às 12h ou 19h às 23h), usa o intervalo explícito.
        const endMin = (rawEnd - startMin) < 60 ? rawEnd + 60 : rawEnd;
        return { hasTime: true, startMin, endMin, isRange: true };
      }
    }

    const singleMin = timeToMinutes(s);
    if (singleMin >= 0) {
      return { hasTime: true, startMin: singleMin, endMin: singleMin + 60, isRange: false };
    }

    return { hasTime: false, startMin: -1, endMin: -1, isRange: false };
  }

  function showToast(msg) {
    el.waToast.textContent = msg;
    el.waToast.hidden = false;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => {
      el.waToast.hidden = true;
    }, 3800);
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

  async function botSay(messages, checkingSheet = false) {
    const list = Array.isArray(messages) ? messages : [messages];
    const MIN_TYPING_MS = 3000;
    const MAX_TYPING_MS = 6000;
    for (let i = 0; i < list.length; i++) {
      const msg = list[i];
      if (!msg) continue;
      if (checkingSheet && i === 0) {
        showTypingIndicator("consultando Google Sheets...");
        await sleep(600);
      }
      showTypingIndicator("digitando...");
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
  // RFC 4180 CSV PARSER & LIVE GOOGLE SHEETS CONNECTOR
  // =========================================================================
  function parseRfc4180Csv(csvText) {
    const rows = [];
    if (!csvText) return rows;
    const text = String(csvText).replace(/^\uFEFF/, "");
    const len = text.length;
    let currentRow = [];
    let field = "";
    let inQuotes = false;

    for (let i = 0; i < len; i++) {
      const c = text[i];
      if (inQuotes) {
        if (c === '"') {
          if (i + 1 < len && text[i + 1] === '"') {
            field += '"';
            i++;
          } else {
            inQuotes = false;
          }
        } else {
          field += c;
        }
      } else {
        if (c === '"') {
          inQuotes = true;
        } else if (c === ",") {
          currentRow.push(field);
          field = "";
        } else if (c === "\r") {
          if (i + 1 < len && text[i + 1] === "\n") i++;
          currentRow.push(field);
          field = "";
          rows.push(currentRow);
          currentRow = [];
        } else if (c === "\n") {
          currentRow.push(field);
          field = "";
          rows.push(currentRow);
          currentRow = [];
        } else {
          field += c;
        }
      }
    }

    if (field.length > 0 || currentRow.length > 0) {
      currentRow.push(field);
      rows.push(currentRow);
    }
    return rows;
  }

  async function ensureSheetsConfig() {
    if (configLoaded) return sheetsConfig;
    configLoaded = true;
    try {
      const res = await fetch(`sheets-config.json?_t=${Date.now()}`);
      if (res.ok) {
        const cfg = await res.json();
        sheetsConfig = {
          spreadsheetId: cfg.spreadsheetId || SHEETS_DEFAULTS.spreadsheetId,
          spreadsheetUrl: cfg.spreadsheetUrl || SHEETS_DEFAULTS.spreadsheetUrl,
          spreadsheetTitle: cfg.spreadsheetTitle || SHEETS_DEFAULTS.spreadsheetTitle,
          appsScriptUrl: (cfg.appsScriptUrl || "").trim(),
          fallbackTabs: Array.isArray(cfg.fallbackTabs) && cfg.fallbackTabs.length > 0
            ? cfg.fallbackTabs
            : SHEETS_DEFAULTS.fallbackTabs
        };
      }
    } catch (_) {}

    // Local browser override for Apps Script URL (útil no GitHub Pages)
    const savedUrl = (localStorage.getItem(APPS_SCRIPT_STORAGE_KEY) || "").trim();
    if (savedUrl) {
      sheetsConfig.appsScriptUrl = savedUrl;
    }

    if (el.appsScriptInput) {
      el.appsScriptInput.value = sheetsConfig.appsScriptUrl || "";
    }
    updateAppsScriptStatusUI();
    return sheetsConfig;
  }

  function getActiveAppsScriptUrl() {
    const saved = (localStorage.getItem(APPS_SCRIPT_STORAGE_KEY) || "").trim();
    return saved || (sheetsConfig.appsScriptUrl || "").trim();
  }

  function updateAppsScriptStatusUI() {
    if (!el.appsScriptStatus) return;
    const url = getActiveAppsScriptUrl();
    if (url) {
      el.appsScriptStatus.textContent = "Gravação automática ativada: novas reservas serão gravadas direto na aba do mês no Google Sheets.";
      el.appsScriptStatus.className = "wa-script-status active";
    } else {
      el.appsScriptStatus.textContent = "Leitura e consultas 100% ao vivo no Google Sheets. Para gravar novas linhas automaticamente, cole a URL do Google Apps Script abaixo (veja google-apps-script.gs).";
      el.appsScriptStatus.className = "wa-script-status";
    }
  }

  function loadPendingLocalBookings() {
    try {
      const raw = localStorage.getItem(PENDING_STORAGE_KEY);
      if (!raw) return [];
      const parsed = JSON.parse(raw);
      return Array.isArray(parsed) ? parsed : [];
    } catch (_) {
      return [];
    }
  }

  function savePendingLocalBookings(list) {
    try {
      localStorage.setItem(PENDING_STORAGE_KEY, JSON.stringify(list));
    } catch (_) {}
  }

  function normalizeSheetRecord(rawObj, abaName, idValue, origem) {
    const dateBR = normalizeDateBR(rawObj.Data);
    if (!dateBR) return null;

    const horarioRaw = String(rawObj.Horario || "").trim() || "?";
    const win = parseHorarioWindow(horarioRaw);

    const resp = String(rawObj.Responsavel_Grupo || "").trim();
    const servico = String(rawObj.Servico || "").trim() || "Almoço";
    let paxStr = String(rawObj.Pagantes_Pax != null ? rawObj.Pagantes_Pax : "").trim();
    let reembStr = String(rawObj.Reembarque || "").trim() || "?";
    const status = String(rawObj.Status || "").trim() || "Aguardando confirmação";
    const obs = String(rawObj.Observacoes || "").trim();

    let paxNum = 0;
    const paxDigits = paxStr.replace(/\./g, "");
    let paxIndefinido = !/^\d+$/.test(paxDigits);
    if (!paxIndefinido) {
      paxNum = parseInt(paxDigits, 10);
    }

    // Trata linhas com deslocamento de coluna (ex: Christian Hurbano -> Pax=?, Reembarque=46)
    if (paxIndefinido && /^\d{1,4}$/.test(reembStr)) {
      paxNum = parseInt(reembStr, 10);
      paxStr = reembStr;
      reembStr = "?";
      paxIndefinido = false;
    }

    if (paxIndefinido) {
      paxStr = "?";
      paxNum = 0;
    }

    const cancelado = /cancelad/i.test(status);
    const dateInfo = getDateInfo(dateBR);

    return {
      ID: idValue,
      Aba: abaName,
      Origem: origem,
      Data: dateBR,
      Data_ISO: dateInfo.valid ? dateInfo.iso : "",
      Dia_Semana: dateInfo.valid ? dateInfo.dayName : "",
      Horario: horarioRaw,
      Horario_HHMM: win.hasTime ? minutesToHHMM(win.startMin) : "",
      Tem_Horario: win.hasTime,
      StartMin: win.startMin,
      EndMin: win.endMin,
      Responsavel_Grupo: resp || "Grupo sem identificação",
      Servico: servico,
      Pagantes_Pax: paxStr,
      Pagantes_Num: paxNum,
      Pax_Indefinido: paxIndefinido,
      Reembarque: reembStr,
      Status: status,
      Cancelado: cancelado,
      Observacoes: obs
    };
  }

  async function discoverTabsDirect(cfg) {
    const tabs = [];
    const seen = new Set();
    try {
      const url = `https://docs.google.com/spreadsheets/d/${cfg.spreadsheetId}/htmlview?_t=${Date.now()}`;
      const res = await fetch(url);
      if (res.ok) {
        const html = await res.text();
        const re = /items\.push\(\{name:\s*"([^"]+)"[^}]*?gid:\s*"([0-9]+)"/g;
        let m;
        while ((m = re.exec(html)) !== null) {
          const decodedName = m[1].replace(/\\u([0-9a-fA-F]{4})/g, (_, hex) => String.fromCharCode(parseInt(hex, 16)));
          const gid = m[2];
          if (!seen.has(gid)) {
            seen.add(gid);
            tabs.push({ gid, name: decodedName });
          }
        }
      }
    } catch (_) {}

    if (tabs.length === 0) {
      return cfg.fallbackTabs.map((t) => ({ gid: String(t.gid), name: String(t.name) }));
    }
    return tabs;
  }

  async function fetchTabCsvDirect(spreadsheetId, gid) {
    const ts = Date.now();
    // 1) Tenta export?format=csv (preserva "?" em colunas numéricas);
    // 2) Fallback para gviz/tq?tqx=out:csv (resposta direta 200 sem redirect, CORS nativo).
    const urls = [
      `https://docs.google.com/spreadsheets/d/${spreadsheetId}/export?format=csv&gid=${encodeURIComponent(gid)}&_t=${ts}`,
      `https://docs.google.com/spreadsheets/d/${spreadsheetId}/gviz/tq?tqx=out:csv&gid=${encodeURIComponent(gid)}&_t=${ts}`
    ];
    for (const u of urls) {
      try {
        const res = await fetch(u);
        if (res.ok) {
          const text = await res.text();
          if (text && !/^\s*<!doctype html/i.test(text)) {
            return text;
          }
        }
      } catch (_) {}
    }
    throw new Error(`Não foi possível ler a aba gid=${gid} do Google Sheets.`);
  }

  async function fetchDirectGoogleSheetsSnapshot(forceRefresh = false) {
    const now = Date.now();
    if (!forceRefresh && cachedSnapshot && (now - cachedSnapshotAt) < CACHE_TTL_MS) {
      return cachedSnapshot;
    }

    const cfg = await ensureSheetsConfig();
    const tabs = await discoverTabsDirect(cfg);

    const tabResults = await Promise.all(
      tabs.map(async (tab) => {
        try {
          const csvText = await fetchTabCsvDirect(cfg.spreadsheetId, tab.gid);
          return { tab, csvText, ok: true };
        } catch (err) {
          console.warn(`Falha ao ler aba ${tab.name}:`, err);
          return { tab, csvText: "", ok: false };
        }
      })
    );

    const allRows = [];
    const abasMeta = [];
    let counter = 0;

    tabResults.forEach(({ tab, csvText, ok }) => {
      let tabCount = 0;
      let tabActivePax = 0;

      if (ok && csvText) {
        const parsed = parseRfc4180Csv(csvText);
        if (parsed.length > 1) {
          const headerRow = parsed[0];
          const colMap = {};
          headerRow.forEach((h, idx) => {
            const hk = normalizeText(h);
            if (/^data/.test(hk)) colMap.Data = idx;
            else if (/^horario/.test(hk)) colMap.Horario = idx;
            else if (/responsavel|grupo/.test(hk)) colMap.Responsavel_Grupo = idx;
            else if (/servico/.test(hk)) colMap.Servico = idx;
            else if (/pagantes|pax/.test(hk)) colMap.Pagantes_Pax = idx;
            else if (/reembarque/.test(hk)) colMap.Reembarque = idx;
            else if (/status/.test(hk)) colMap.Status = idx;
            else if (/observa/.test(hk)) colMap.Observacoes = idx;
          });

          const idxData = colMap.Data != null ? colMap.Data : 0;
          const idxHora = colMap.Horario != null ? colMap.Horario : 1;
          const idxResp = colMap.Responsavel_Grupo != null ? colMap.Responsavel_Grupo : 2;
          const idxServ = colMap.Servico != null ? colMap.Servico : 3;
          const idxPax = colMap.Pagantes_Pax != null ? colMap.Pagantes_Pax : 4;
          const idxReem = colMap.Reembarque != null ? colMap.Reembarque : 5;
          const idxStat = colMap.Status != null ? colMap.Status : 6;
          const idxObs = colMap.Observacoes != null ? colMap.Observacoes : 7;

          for (let r = 1; r < parsed.length; r++) {
            const cols = parsed[r];
            const rawData = (cols[idxData] || "").trim();
            if (!rawData || /^total/i.test(rawData)) continue;

            counter++;
            const rec = normalizeSheetRecord(
              {
                Data: rawData,
                Horario: cols[idxHora] || "",
                Responsavel_Grupo: cols[idxResp] || "",
                Servico: cols[idxServ] || "",
                Pagantes_Pax: cols[idxPax] || "",
                Reembarque: cols[idxReem] || "",
                Status: cols[idxStat] || "",
                Observacoes: cols[idxObs] || ""
              },
              tab.name,
              `GS-${String(counter).padStart(3, "0")}`,
              "google_sheets"
            );

            if (rec) {
              allRows.push(rec);
              tabCount++;
              if (!rec.Cancelado) tabActivePax += rec.Pagantes_Num;
            }
          }
        }
      }

      abasMeta.push({
        gid: tab.gid,
        name: tab.name,
        registros: tabCount,
        pax_ativos: tabActivePax
      });
    });

    // Mescla agendamentos locais pendentes de envio ao Google Sheets
    const pending = loadPendingLocalBookings();
    let pendCount = 0;
    pending.forEach((p, idx) => {
      const pDate = normalizeDateBR(p.Data);
      const pResp = normalizeText(p.Responsavel_Grupo);
      const pHora = normalizeText(p.Horario);
      const existsInSheet = allRows.some(
        (ex) => ex.Data === pDate && normalizeText(ex.Responsavel_Grupo) === pResp && normalizeText(ex.Horario) === pHora
      );
      if (!existsInSheet) {
        pendCount++;
        const rec = normalizeSheetRecord(
          p,
          p.Aba || getTabNameForDate(pDate),
          p.ID || `PEND-${String(idx + 1).padStart(3, "0")}`,
          "local_pendente"
        );
        if (rec) allRows.push(rec);
      }
    });

    const snap = {
      ok: true,
      fonte: "google_sheets",
      spreadsheet_id: cfg.spreadsheetId,
      spreadsheet_url: cfg.spreadsheetUrl,
      spreadsheet_title: cfg.spreadsheetTitle,
      apps_script_configured: Boolean(getActiveAppsScriptUrl()),
      synced_at: nowDateTimeStr(),
      capacidade_total: RULES.CAPACITY_TOTAL,
      abas: abasMeta,
      total_registros: allRows.length,
      pendentes_locais: pendCount,
      agendamentos: allRows
    };

    cachedSnapshot = snap;
    cachedSnapshotAt = now;
    return snap;
  }

  function checkAvailabilityFromSnapshot(snap, rawDate, rawTime, totalPeople) {
    const dateBR = normalizeDateBR(rawDate);
    const dateInfo = getDateInfo(dateBR);
    if (!dateInfo.valid) return { ok: false, erro: "Data inválida. Use o formato DD/MM/AAAA." };

    const rows = Array.isArray(snap.agendamentos) ? snap.agendamentos : [];
    const capacidadeTotal = RULES.CAPACITY_TOTAL;
    const limiteContencaoPico = RULES.PEAK_CONTAINMENT_LIMIT;

    const reservasDia = [];
    let gruposSemHorario = 0;
    let pessoasSemHorario = 0;
    let gruposPaxIndefinidoDia = 0;
    let totalPaxDia = 0;

    rows.forEach((r) => {
      if (r.Data === dateBR && !r.Cancelado) {
        totalPaxDia += Number(r.Pagantes_Num) || 0;
        if (r.Pax_Indefinido) gruposPaxIndefinidoDia += 1;
        if (!r.Tem_Horario) {
          gruposSemHorario += 1;
          pessoasSemHorario += Number(r.Pagantes_Num) || 0;
        }
        reservasDia.push({
          id: r.ID,
          aba: r.Aba,
          horario: r.Horario,
          tem_horario: r.Tem_Horario,
          grupo: r.Responsavel_Grupo,
          servico: r.Servico,
          pessoas: Number(r.Pagantes_Num) || 0,
          pax_raw: r.Pagantes_Pax,
          reembarque: r.Reembarque,
          status: r.Status,
          origem: r.Origem
        });
      }
    });

    const slotOccupancy = (targetMin) => {
      let occupied = 0;
      let groupsCount = 0;
      let unknownPaxGroups = 0;
      let reembarqueCount = 0;
      const targetEnd = targetMin + 60;

      rows.forEach((r) => {
        if (r.Data !== dateBR || r.Cancelado || !r.Tem_Horario) return;
        if (r.StartMin < targetEnd && targetMin < r.EndMin) {
          occupied += Number(r.Pagantes_Num) || 0;
          groupsCount += 1;
          if (r.Pax_Indefinido) unknownPaxGroups += 1;
          if (/^s/i.test(r.Reembarque || "")) reembarqueCount += 1;
        }
      });
      return { occupied, groupsCount, unknownPaxGroups, reembarqueCount };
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
      fonte: "google_sheets",
      synced_at: snap.synced_at,
      data: dateBR,
      aba_mes: getTabNameForDate(dateBR),
      dia_semana: dateInfo.dayName,
      fim_de_semana: dateInfo.isWeekend,
      ano_2027_ou_posterior: dateInfo.is2027Plus,
      capacidade_total: capacidadeTotal,
      total_pax_no_dia: totalPaxDia,
      grupos_sem_horario_no_dia: gruposSemHorario,
      pessoas_sem_horario_no_dia: pessoasSemHorario,
      grupos_pax_indefinido_dia: gruposPaxIndefinidoDia,
      reservas_no_dia: reservasDia,
      horarios_sugeridos: horariosLivres,
      horarios_fora_pico: horariosForaPico
    };

    if (rawTime) {
      const reqMin = timeToMinutes(rawTime);
      result.horario_valido = reqMin >= 0;
      result.horario_solicitado = reqMin >= 0 ? minutesToHHMM(reqMin) : rawTime;
      if (reqMin < 0) {
        result.motivo = "Horário inválido.";
        return result;
      }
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
      result.grupos_pax_indefinido_janela = slot.unknownPaxGroups;
      result.reembarques_na_janela = slot.reembarqueCount;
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

  // =========================================================================
  // UNIFIED API LAYER (Local PowerShell Server <-> Direct Google Sheets)
  // =========================================================================
  async function apiGetBookings(forceRefresh = false) {
    await ensureSheetsConfig();
    if (!useDirectGoogleSheets) {
      try {
        const res = await fetch(`/api/agendamentos${forceRefresh ? "?refresh=1" : ""}`, { cache: "no-store" });
        if (res.ok) {
          const data = await res.json();
          if (data && data.ok) return data;
        }
      } catch (_) {}
      useDirectGoogleSheets = true;
    }
    return fetchDirectGoogleSheetsSnapshot(forceRefresh);
  }

  async function apiCheckAvailability(dateBR, timeHHMM = "", totalPeople = 0, forceRefresh = false) {
    await ensureSheetsConfig();
    if (!useDirectGoogleSheets) {
      try {
        const params = new URLSearchParams();
        if (dateBR) params.set("data", dateBR);
        if (timeHHMM) params.set("horario", timeHHMM);
        if (totalPeople > 0) params.set("pessoas", String(totalPeople));
        if (forceRefresh) params.set("refresh", "1");
        const res = await fetch(`/api/disponibilidade?${params.toString()}`, { cache: "no-store" });
        if (res.ok) {
          const data = await res.json();
          if (data && data.ok) return data;
        }
      } catch (_) {}
      useDirectGoogleSheets = true;
    }
    const snap = await fetchDirectGoogleSheetsSnapshot(forceRefresh);
    return checkAvailabilityFromSnapshot(snap, dateBR, timeHHMM, totalPeople);
  }

  async function apiSearchBookings({ q = "", data = "", aba = "", forceRefresh = false } = {}) {
    await ensureSheetsConfig();
    if (!useDirectGoogleSheets) {
      try {
        const params = new URLSearchParams();
        if (q) params.set("q", q);
        if (data) params.set("data", data);
        if (aba) params.set("aba", aba);
        if (forceRefresh) params.set("refresh", "1");
        const res = await fetch(`/api/consultar?${params.toString()}`, { cache: "no-store" });
        if (res.ok) {
          const json = await res.json();
          if (json && json.ok) return json;
        }
      } catch (_) {}
      useDirectGoogleSheets = true;
    }

    const snap = await fetchDirectGoogleSheetsSnapshot(forceRefresh);
    const qNorm = normalizeText(q);
    const dateBR = data ? normalizeDateBR(data) : "";
    const abaNorm = normalizeText(aba);

    const matched = snap.agendamentos.filter((r) => {
      if (dateBR && r.Data !== dateBR) return false;
      if (abaNorm && normalizeText(r.Aba) !== abaNorm) return false;
      if (qNorm) {
        const hay = normalizeText(`${r.Data} ${r.Horario} ${r.Responsavel_Grupo} ${r.Servico} ${r.Status} ${r.Observacoes} ${r.Aba}`);
        return hay.includes(qNorm);
      }
      return true;
    });

    return {
      ok: true,
      fonte: "google_sheets",
      synced_at: snap.synced_at,
      spreadsheet_url: snap.spreadsheet_url,
      total_encontrado: matched.length,
      agendamentos: matched
    };
  }

  async function apiSaveBooking(payload) {
    await ensureSheetsConfig();
    const appsScriptUrl = getActiveAppsScriptUrl();

    if (!useDirectGoogleSheets) {
      try {
        const res = await fetch("/api/agendamentos", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ ...payload, apps_script_url: appsScriptUrl })
        });
        if (res.ok) {
          cachedSnapshot = null;
          return await res.json();
        }
      } catch (_) {}
      useDirectGoogleSheets = true;
    }

    // Modo direto no navegador (GitHub Pages / estático)
    const dateBR = normalizeDateBR(payload.data_evento || payload.data);
    const targetAba = getTabNameForDate(dateBR);
    const adultos = parseInt(payload.adultos, 10) || 0;
    const criancas = parseInt(payload.criancas, 10) || 0;
    const cortesias = Math.min(calcCourtesies(adultos), parseInt(payload.cortesias, 10) || 0);
    const totalSalao = adultos + criancas + cortesias;

    const respNome = String(payload.nome_responsavel || "").trim();
    const empresa = String(payload.empresa_agencia || "").trim();
    const respGrupo = (respNome && empresa && normalizeText(respNome) !== normalizeText(empresa))
      ? `${respNome} / ${empresa}`
      : (empresa || respNome || "Grupo");

    const horario = formatTimeBR(payload.horario_chegada || payload.horario);
    const servico = payload.servico || "Almoço";
    const reembarque = payload.reembarque || "?";
    const status = payload.status || "Aguardando confirmação";

    const obsParts = [];
    if (payload.forma_pagamento) {
      obsParts.push(payload.forma_pagamento + (payload.valor_estimado_adultos ? ` (est. ${payload.valor_estimado_adultos})` : ""));
    }
    if (criancas > 0) obsParts.push(`+${criancas} criança(s) no quilo (R$ 99,90/kg)`);
    if (cortesias > 0) obsParts.push(`Até ${cortesias} cortesia(s) pela regra 1/10`);
    if (totalSalao > 0) obsParts.push(`${totalSalao} pessoas no total no salão`);
    if (payload.telefone_contato) obsParts.push(`Contato: ${payload.telefone_contato}`);
    if (payload.observacoes) obsParts.push(String(payload.observacoes).trim());
    const obsFinal = obsParts.join(" | ");

    const sheetPayload = {
      aba: targetAba,
      data: dateBR,
      horario,
      responsavel_grupo: respGrupo,
      servico,
      pagantes: adultos,
      reembarque,
      status,
      observacoes: obsFinal
    };

    let savedToSheets = false;
    let sheetsError = "";

    if (appsScriptUrl) {
      try {
        const resp = await fetch(appsScriptUrl, {
          method: "POST",
          headers: { "Content-Type": "text/plain;charset=utf-8" },
          body: JSON.stringify(sheetPayload)
        });
        if (resp.ok) {
          const json = await resp.json().catch(() => null);
          if (!json || json.ok !== false) {
            savedToSheets = true;
          } else {
            sheetsError = json.erro || "Erro no Apps Script.";
          }
        } else {
          sheetsError = `HTTP ${resp.status}`;
        }
      } catch (err) {
        sheetsError = err.message || String(err);
      }
    }

    const now = new Date();
    const pad = (n) => String(n).padStart(2, "0");
    const protoId = `AG-${pad(now.getDate())}${pad(now.getMonth() + 1)}-${pad(now.getHours())}${pad(now.getMinutes())}`;

    const rawRec = {
      ID: protoId,
      Aba: targetAba,
      Data: dateBR,
      Horario: horario,
      Responsavel_Grupo: respGrupo,
      Servico: servico,
      Pagantes_Pax: String(adultos),
      Reembarque: reembarque,
      Status: status,
      Observacoes: obsFinal
    };

    if (!savedToSheets) {
      const pending = loadPendingLocalBookings();
      pending.push(rawRec);
      savePendingLocalBookings(pending);
    }

    cachedSnapshot = null;
    const normalized = normalizeSheetRecord(rawRec, targetAba, protoId, savedToSheets ? "google_sheets" : "local_pendente");

    return {
      ok: true,
      gravado_google_sheets: savedToSheets,
      pendente_sincronizacao: !savedToSheets,
      erro_apps_script: sheetsError,
      aba: targetAba,
      spreadsheet_url: sheetsConfig.spreadsheetUrl,
      agendamento: normalized
    };
  }

  function escapeCsvCell(val) {
    const s = String(val == null ? "" : val).replace(/\r?\n/g, " ");
    if (s.includes(",") || s.includes('"')) {
      return '"' + s.replace(/"/g, '""') + '"';
    }
    return s;
  }

  function buildRowTsvForSheets(row) {
    const cols = [
      row.Data || "",
      row.Horario || "?",
      row.Responsavel_Grupo || "",
      row.Servico || "Almoço",
      row.Pagantes_Pax || "?",
      row.Reembarque || "?",
      row.Status || "",
      row.Observacoes || ""
    ];
    return cols.map((c) => String(c).replace(/[\t\r\n]+/g, " ").trim()).join("\t");
  }

  async function triggerCsvDownload() {
    if (!useDirectGoogleSheets) {
      window.location.href = "/api/csv";
      return;
    }
    const snap = await apiGetBookings(true);
    const header = "Aba,Data,Horário,Responsável / Grupo,Serviço,Pagantes (Pax),Reembarque,Status,Observações";
    const lines = (snap.agendamentos || []).map((r) => [
      r.Aba, r.Data, r.Horario, r.Responsavel_Grupo, r.Servico,
      r.Pagantes_Pax, r.Reembarque, r.Status, r.Observacoes
    ].map(escapeCsvCell).join(","));
    const csv = "\uFEFF" + header + "\r\n" + lines.join("\r\n") + "\r\n";
    const blob = new Blob([csv], { type: "text/csv;charset=utf-8;" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = "Agendamentos Rancho do Tio Le (Google Sheets).csv";
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
  }

  // =========================================================================
  // LIVE GOOGLE SHEETS DRAWER RENDERING
  // =========================================================================
  let lastRenderedSnapshot = null;

  function renderDrawerTabs(snap) {
    if (!el.sheetTabsBar) return;
    const abas = Array.isArray(snap.abas) ? snap.abas : [];
    const totalCount = (snap.agendamentos || []).length;

    const pills = [{ key: "ALL", label: `Todas (${totalCount})` }];
    abas.forEach((a) => {
      pills.push({ key: a.name, label: `${a.name} (${a.registros})` });
    });

    el.sheetTabsBar.innerHTML = "";
    pills.forEach((p) => {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = `wa-tab-pill${activeDrawerTab === p.key ? " active" : ""}`;
      btn.textContent = p.label;
      btn.addEventListener("click", () => {
        activeDrawerTab = p.key;
        renderDrawerList(lastRenderedSnapshot);
      });
      el.sheetTabsBar.appendChild(btn);
    });
  }

  function renderDrawerList(snap) {
    if (!snap) return;
    renderDrawerTabs(snap);

    const allRows = Array.isArray(snap.agendamentos) ? snap.agendamentos : [];
    const qNorm = normalizeText(drawerSearchTerm);

    const filtered = allRows.filter((row) => {
      if (activeDrawerTab !== "ALL" && row.Aba !== activeDrawerTab) return false;
      if (qNorm) {
        const hay = normalizeText(`${row.Data} ${row.Horario} ${row.Responsavel_Grupo} ${row.Servico} ${row.Status} ${row.Observacoes} ${row.Aba} ${row.Reembarque}`);
        return hay.includes(qNorm);
      }
      return true;
    });

    const activeRows = filtered.filter((r) => !r.Cancelado);
    const totalPax = activeRows.reduce((acc, r) => acc + (Number(r.Pagantes_Num) || 0), 0);
    const pendingCount = filtered.filter((r) => r.Origem === "local_pendente").length;

    el.csvStats.textContent =
      `Google Sheets ao vivo (${snap.synced_at || nowTimeStr()}) • ` +
      `${activeRows.length} ativo(s) / ${filtered.length} total • ` +
      `${totalPax.toLocaleString("pt-BR")} pagantes` +
      (pendingCount > 0 ? ` • ${pendingCount} pendente(s) de envio` : "");

    el.csvList.innerHTML = "";

    if (filtered.length === 0) {
      el.csvList.innerHTML = `<div class="wa-csv-meta">Nenhum agendamento encontrado para este filtro na planilha Google Sheets.</div>`;
      return;
    }

    filtered.forEach((row) => {
      const card = document.createElement("div");
      card.className = `wa-csv-card${row.Cancelado ? " is-cancelled" : ""}${row.Origem === "local_pendente" ? " is-pending" : ""}`;

      const statusLower = normalizeText(row.Status);
      let badgeClass = "info";
      if (row.Cancelado) badgeClass = "cancel";
      else if (row.Origem === "local_pendente") badgeClass = "info";
      else if (statusLower.includes("confirmado") || statusLower.includes("contrato")) badgeClass = "ok";
      else if (statusLower.includes("aguardando") || statusLower.includes("analise") || statusLower.includes("pico") || statusLower.includes("excecao")) {
        badgeClass = "warn";
      }

      const reembLabel = row.Reembarque === "S" ? "Sim" : row.Reembarque === "N" ? "Não" : row.Reembarque;
      const paxLabel = row.Pax_Indefinido ? "A confirmar (?)" : `${row.Pagantes_Pax} pax`;

      card.innerHTML = `
        <div class="wa-csv-card-top">
          <span class="wa-csv-id">${escapeHtml(row.Data)} • ${escapeHtml(row.Horario)}</span>
          <span class="wa-csv-status ${badgeClass}">${escapeHtml(row.Status)}</span>
        </div>
        <div class="wa-csv-title">
          <strong>${escapeHtml(row.Responsavel_Grupo)}</strong>
          <span class="wa-aba-tag">${escapeHtml(row.Aba)}</span>
        </div>
        <div class="wa-csv-meta">${escapeHtml(row.Servico)} • <strong>${escapeHtml(paxLabel)}</strong> • Reembarque: ${escapeHtml(reembLabel)}</div>
        ${row.Observacoes ? `<div class="wa-csv-meta wa-csv-obs">${escapeHtml(row.Observacoes)}</div>` : ""}
      `;

      if (row.Origem === "local_pendente") {
        const actionsBar = document.createElement("div");
        actionsBar.className = "wa-pending-bar";
        actionsBar.innerHTML = `<span class="wa-pending-note">Salvo localmente (Apps Script não configurado)</span>`;
        const copyBtn = document.createElement("button");
        copyBtn.type = "button";
        copyBtn.className = "wa-mini-btn";
        copyBtn.textContent = "Copiar linha p/ Sheets";
        copyBtn.addEventListener("click", async () => {
          try {
            await navigator.clipboard.writeText(buildRowTsvForSheets(row));
            showToast("Linha copiada! Cole (Ctrl+V) direto na aba " + row.Aba + " da planilha Google Sheets.");
          } catch (_) {
            showToast("Não foi possível copiar automaticamente.");
          }
        });
        actionsBar.appendChild(copyBtn);
        card.appendChild(actionsBar);
      }

      el.csvList.appendChild(card);
    });
  }

  async function refreshCsvDrawer(forceRefresh = false) {
    try {
      el.csvStats.textContent = "Sincronizando dados ao vivo com Google Sheets...";
      const data = await apiGetBookings(forceRefresh);
      lastRenderedSnapshot = data;
      if (el.btnOpenSheetDrawer && data.spreadsheet_url) {
        el.btnOpenSheetDrawer.href = data.spreadsheet_url;
      }
      if (el.menuOpenSheet && data.spreadsheet_url) {
        el.menuOpenSheet.dataset.url = data.spreadsheet_url;
      }
      renderDrawerList(data);
    } catch (err) {
      console.error(err);
      el.csvStats.textContent = "Não foi possível ler a planilha Google Sheets no momento.";
      el.csvList.innerHTML = `<div class="wa-csv-meta">Verifique sua conexão com a internet e clique em <strong>Atualizar</strong> para tentar novamente.</div>`;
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

    // YYYY-MM-DD
    const isoMatch = raw.match(/\b(202[6-9]|2030)-(\d{1,2})-(\d{1,2})\b/);
    if (isoMatch) {
      const y = parseInt(isoMatch[1], 10);
      const m = parseInt(isoMatch[2], 10);
      const d = parseInt(isoMatch[3], 10);
      if (d >= 1 && d <= 31 && m >= 1 && m <= 12) {
        return `${String(d).padStart(2, "0")}/${String(m).padStart(2, "0")}/${y}`;
      }
    }

    // DD/MM/YYYY or DD/MM/YY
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
        if (m < today.getMonth() + 1 || (m === today.getMonth() + 1 && d < today.getDate())) {
          y += 1;
        }
        return `${String(d).padStart(2, "0")}/${String(m).padStart(2, "0")}/${y}`;
      }
    }

    // Written date: "20 de dezembro", "04 de janeiro de 2027"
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
    if (/\bhoje\b/.test(n) && (state.expectingField === "data_evento" || /\b(reservar|vaga|disponi|horario|almoco|grupo|hoje as|agenda|planilha)\b/.test(n))) {
      return formatDateBR(today);
    }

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

  function extractMonthTabQuery(raw) {
    const n = normalizeText(raw);
    const m = n.match(/\b(janeiro|fevereiro|marco|abril|maio|junho|julho|agosto|setembro|outubro|novembro|dezembro)(?:\s+(?:de\s+)?(202[6-9]|2030))?\b/);
    if (!m) return null;
    const monthNum = MONTHS_MAP[m[1]];
    if (!monthNum) return null;
    const today = getTodayRef();
    let year = m[2] ? parseInt(m[2], 10) : today.getFullYear();
    if (!m[2] && monthNum < (today.getMonth() + 1)) year += 1;
    return `${MONTHS_PT_UPPER[monthNum - 1]} ${year}`;
  }

  function extractTime(raw) {
    const n = normalizeText(raw);
    const cleaned = n.replace(/\(?\d{2}\)?\s*9?\d{4}[-\s]?\d{4}/g, " ");

    if (/\bmeio[\s-]?dia e meia\b/.test(cleaned)) return "12:30";
    if (/\bmeio[\s-]?dia\b/.test(cleaned)) return "12:00";

    const m1 = cleaned.match(/\b([01]?\d|2[0-3])\s*(?:h|:)\s*([0-5]\d)\b/);
    if (m1) return `${String(parseInt(m1[1], 10)).padStart(2, "0")}:${m1[2]}`;

    const m2 = cleaned.match(/\b([01]?\d|2[0-3])\s*(?:h|horas?)\b/);
    if (m2) {
      const h = parseInt(m2[1], 10);
      if (h >= 6 && h <= 22) return `${String(h).padStart(2, "0")}:00`;
    }

    const mHalf = cleaned.match(/\b(?:as\s*)?([01]?\d|2[0-3])\s+e\s+meia\b/);
    if (mHalf) return `${String(parseInt(mHalf[1], 10)).padStart(2, "0")}:30`;

    const mAt = cleaned.match(/\b(?:as|para as|chegada as|horario)\s+([01]?\d|2[0-3])\b/);
    if (mAt) {
      const h = parseInt(mAt[1], 10);
      if (h >= 7 && h <= 22) return `${String(h).padStart(2, "0")}:00`;
    }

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
      .replace(/\b(2026|2027|2028|2029|2030)\b/g, " ");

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
      return "Café + Almoço";
    }
    if (/\bcafe da manha\b/.test(n) || /\bdesjejum\b/.test(n) || (state.expectingField === "servico" && /\bcafe\b/.test(n))) {
      return "Café da Manhã";
    }
    if (/\balmoco\b/.test(n) || /\bbuffet\b/.test(n) || /\bfogao a lenha\b/.test(n)) {
      return "Almoço";
    }
    return null;
  }

  function extractReembarque(raw) {
    const n = normalizeText(raw);
    if (/\b(sem reembarque|nao precisa de reembarque|nao vai ter reembarque|reembarque nao|reembarque:\s*n|a pe|de trenzinho|fica no estacionamento)\b/.test(n)) {
      return "N";
    }
    if (/\b(com reembarque|vai ter reembarque|precisa de reembarque|reembarque sim|reembarque:\s*s|reembarque confirmado|onibus parado|continua passeio)\b/.test(n)) {
      return "S";
    }
    if (state.expectingField === "reembarque") {
      if (/^(sim|s|vai|precisa|com|teremos|sim,? vai|com certeza)\b/.test(n)) return "S";
      if (/^(nao|n|sem|nenhum|nao precisa|nao vai|vamos a pe)\b/.test(n)) return "N";
      if (/\b(nao sei|ainda nao sei|a confirmar|depois aviso|verificar)\b/.test(n)) return "?";
    }
    return null;
  }

  function extractPayment(raw) {
    const n = normalizeText(raw);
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

    if ((state.expectingField === "responsavel_agencia" || state.expectingField === "nome_responsavel") && !nome) {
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
      const clean = trimmed.replace(/(?:\+?55\s*)?(?:\(?\d{2}\)?\s*)?9?\d{4}[-\s]?\d{4}/g, "").trim();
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
  // DIRECT SHEET QUERY / CONSULTATION DETECTOR (Consulta e Leitura de Dados)
  // =========================================================================
  function detectDirectSheetQuery(raw) {
    const n = normalizeText(raw);
    const wantsNewBooking = /\b(quero reservar|gostaria de reservar|fazer uma reserva|fazer reserva|agendar um grupo|reservar para|novo agendamento|nova reserva|cotar|orcamento)\b/.test(n);
    if (wantsNewBooking) return null;

    // 1. Consulta explícita de reserva/agendamento/planilha/agenda
    const isLookupVerb = /\b(consultar|consulta|ver|listar|lista|mostrar|buscar|busca|procurar|checar|verificar|status|quais|quantos|quantas|resumo)\b/.test(n);
    const isSheetTopic = /\b(reserva|reservas|agendamento|agendamentos|planilha|agenda|google sheets|grupos agendados|programacao)\b/.test(n);

    if (!isLookupVerb || !isSheetTopic) return null;

    const dateFound = extractDate(raw);
    const monthTab = !dateFound ? extractMonthTabQuery(raw) : null;

    // Tenta extrair nome específico do grupo/responsável (ex.: "reserva da Fernanda", "agendamento do Eberth", "status da reserva CJ Trip's")
    let nameQuery = "";
    const nameMatch = raw.match(/(?:reserva|reservas|agendamento|agendamentos|grupo)\s+(?:de|da|do|das|dos|pelo|pela)\s+([A-Za-zÀ-ú0-9'\s.&/-]{2,45})/i)
      || raw.match(/(?:reserva|reservas|agendamento|agendamentos)\s+(?!(?:de|da|do|das|dos|em|no|na|para|dia|hoje|amanha|tem|com|na|da|do|para)\b)([A-Za-zÀ-ú0-9'\s.&/-]{2,45})/i);

    if (nameMatch) {
      let candidate = nameMatch[1].trim()
        .replace(/\b(no|na|para|em|dia|da planilha|na planilha|planilha|agenda|google sheets|janeiro|fevereiro|mar[çc]o|abril|maio|junho|julho|agosto|setembro|outubro|novembro|dezembro|202[6-9]|2030|\d{1,2}\/\d{1,2}(?:\/\d{2,4})?)\b.*$/i, "")
        .replace(/[?!.,;:]+$/g, "")
        .trim();
      const candNorm = normalizeText(candidate);
      const stopWords = new Set([
        "planilha", "agenda", "reservas", "reserva", "agendamentos", "agendamento",
        "grupos", "grupo", "dia", "hoje", "amanha", "mes", "disponibilidade",
        "vagas", "horarios", "horario", "dados", "todos", "todas", "google", "sheets",
        "janeiro", "fevereiro", "marco", "abril", "maio", "junho",
        "julho", "agosto", "setembro", "outubro", "novembro", "dezembro"
      ]);
      if (candidate.length >= 2 && !stopWords.has(candNorm) && !/^\d+$/.test(candNorm)) {
        nameQuery = candidate;
      }
    }

    if (nameQuery) {
      return { type: "by_name", q: nameQuery, date: dateFound, aba: monthTab };
    }
    if (dateFound) {
      return { type: "by_date", date: dateFound };
    }
    if (monthTab) {
      return { type: "by_month", aba: monthTab };
    }
    return { type: "overview" };
  }

  async function runDirectSheetQuery(queryInfo) {
    if (queryInfo.type === "by_name") {
      const res = await apiSearchBookings({
        q: queryInfo.q,
        data: queryInfo.date || "",
        aba: queryInfo.aba || "",
        forceRefresh: true
      });
      const list = res.agendamentos || [];
      if (list.length === 0) {
        return (
          `Consultei a nossa planilha do Google Sheets ao vivo agora, mas não encontrei nenhum agendamento com *"${queryInfo.q}"*` +
          (queryInfo.date ? ` para o dia *${queryInfo.date}*` : "") +
          `.\n\nVocê pode me passar outra parte do nome do responsável/agência ou a *data exata* (DD/MM/AAAA) para eu verificar novamente?`
        );
      }

      const lines = list.slice(0, 8).map((r) => {
        const reemb = r.Reembarque === "S" ? "Sim" : r.Reembarque === "N" ? "Não" : r.Reembarque;
        const pax = r.Pax_Indefinido ? "A confirmar (?)" : `${r.Pagantes_Pax} pagantes`;
        return (
          `• *${r.Data}* às *${r.Horario}* — *${r.Responsavel_Grupo}*\n` +
          `  _${r.Servico} • ${pax} • Reembarque: ${reemb} • Status: ${r.Status} (${r.Aba})_` +
          (r.Observacoes ? `\n  Obs.: ${r.Observacoes.slice(0, 180)}${r.Observacoes.length > 180 ? "..." : ""}` : "")
        );
      });

      const extra = list.length > 8 ? `\n\n_Mostrando 8 de ${list.length} registros. Você pode ver a lista completa clicando no ícone de calendário no topo._` : "";
      return (
        `📋 Consultei nossa planilha *Google Sheets* ao vivo e encontrei *${list.length} registro(s)* para *"${queryInfo.q}"*:\n\n` +
        lines.join("\n\n") +
        extra
      );
    }

    if (queryInfo.type === "by_date") {
      const avail = await apiCheckAvailability(queryInfo.date, "", 0, true);
      if (!avail || !avail.ok) {
        return `Não consegui interpretar a data informada. Pode enviar no formato *DD/MM/AAAA* (ex.: 19/12/2026)?`;
      }
      const reservas = avail.reservas_no_dia || [];
      const dataLabel = `*${avail.data}* (${avail.dia_semana})`;
      if (reservas.length === 0) {
        return (
          `📅 Consultei a planilha *Google Sheets* ao vivo para ${dataLabel} _(aba ${avail.aba_mes})_:\n\n` +
          `Não há grupos agendados nesse dia até o momento! Horários livres de *11h00 até 15h20* _(lembrando que a faixa de pico é de 12h00 às 14h00)_.`
        );
      }

      const lines = reservas.slice(0, 14).map((r) => {
        const pax = r.pax_raw === "?" ? "pax a confirmar" : `${r.pax_raw} pax`;
        const reemb = r.reembarque === "S" ? " • Reembarque: Sim" : r.reembarque === "N" ? " • Sem reembarque" : "";
        return `• *${r.horario}* — ${r.grupo} (${r.servico}, *${pax}*${reemb}) — _${r.status}_`;
      });
      const extra = reservas.length > 14 ? `\n_... e mais ${reservas.length - 14} grupo(s) no painel da planilha._` : "";
      const foraPico = (avail.horarios_fora_pico || []).map(formatTimeBR);

      return (
        `📅 Consultei a planilha *Google Sheets* ao vivo para ${dataLabel} _(aba ${avail.aba_mes})_:\n` +
        `Total ativo no dia: *${reservas.length} grupo(s)* | *${avail.total_pax_no_dia} pagantes confirmados*` +
        (avail.grupos_sem_horario_no_dia > 0 ? ` _(${avail.grupos_sem_horario_no_dia} grupo(s) ainda sem horário definido)_` : "") +
        `\n\n${lines.join("\n")}${extra}` +
        (foraPico.length > 0 ? `\n\nHorários fora do pico com melhor fluidez no salão: *${foraPico.join(", ")}*.` : "")
      );
    }

    if (queryInfo.type === "by_month") {
      const res = await apiSearchBookings({ aba: queryInfo.aba, forceRefresh: true });
      const active = (res.agendamentos || []).filter((r) => !r.Cancelado);
      if (active.length === 0) {
        return `📅 Consultei a planilha *Google Sheets* ao vivo para *${queryInfo.aba}* e não há agendamentos ativos cadastrados nessa aba até o momento.`;
      }
      const totalPax = active.reduce((acc, r) => acc + (Number(r.Pagantes_Num) || 0), 0);
      const lines = active.slice(0, 12).map((r) => `• *${r.Data}* (${r.Horario}) — ${r.Responsavel_Grupo} — *${r.Pagantes_Pax} pax* _(${r.Status})_`);
      const extra = active.length > 12 ? `\n_... e mais ${active.length - 12} agendamento(s) visíveis no painel da planilha._` : "";
      return (
        `📋 Resumo ao vivo da aba *${queryInfo.aba}* no *Google Sheets*:\n` +
        `*${active.length} grupo(s) ativo(s)* • *${totalPax.toLocaleString("pt-BR")} pagantes*\n\n` +
        lines.join("\n") + extra
      );
    }

    // Overview geral de todas as abas
    const snap = await apiGetBookings(true);
    const abasLines = (snap.abas || []).map((a) => `• *${a.name}:* ${a.registros} registro(s) • ${Number(a.pax_ativos || 0).toLocaleString("pt-BR")} pagantes ativos`);
    return (
      `📊 Consultei nossa planilha *Google Sheets* ao vivo agora _(${snap.synced_at})_:\n\n` +
      abasLines.join("\n") +
      `\n\nSe quiser consultar uma *data específica*, um *mês* ou o *nome de um grupo*, é só me mandar por aqui — ou abrir a planilha completa clicando no ícone de calendário lá em cima! 😊`
    );
  }

  // =========================================================================
  // POLICY & FAQ DETECTORS
  // =========================================================================
  function detectSpecialRequests(raw) {
    const n = normalizeText(raw);
    return {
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
  }

  // =========================================================================
  // MESSAGE BUILDERS (Warm Campos do Jordão Hospitality + WhatsApp Formatting)
  // =========================================================================
  function buildWelcomeMessage() {
    return (
      `Olá! Tudo bem? Seja muito bem-vindo(a) ao *Restaurante Rancho do Tio Lé*, aqui em Campos do Jordão! 😊\n\n` +
      `Como posso te ajudar hoje? Você está planejando uma visita em família, quer reservar para um grupo/excursão ou gostaria de consultar algum agendamento na nossa planilha?`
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
        `Mesmo assim, já posso coletar todos os dados do seu grupo, consultar nossa agenda no Google Sheets e encaminhar para o nosso time comercial te enviar a cotação vigente de 2027! 🤝`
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

  function buildAvailabilityFeedback(avail) {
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
        (sugestoes ? `Consultei nossa planilha Google Sheets para ${dataLabel} e temos opções antes do limite, como: *${sugestoes}*. Qual horário ficaria melhor para vocês?` : `Qual horário até *15h20* ficaria melhor para o grupo?`)
      );
      return parts.join("\n\n");
    }

    const extraNotes = [];
    if (avail.grupos_pax_indefinido_janela > 0) {
      extraNotes.push(`${avail.grupos_pax_indefinido_janela} grupo(s) nessa janela ainda estão com quantidade de pessoas a confirmar`);
    }
    if (avail.grupos_sem_horario_no_dia > 0) {
      extraNotes.push(`${avail.grupos_sem_horario_no_dia} grupo(s) no dia (${avail.pessoas_sem_horario_no_dia} pax) ainda estão com horário a definir`);
    }
    if (avail.reembarques_na_janela > 0) {
      extraNotes.push(`já existe(m) ${avail.reembarques_na_janela} grupo(s) com reembarque nessa janela — vaga de embarque sujeita à validação do Salão`);
    }
    const obsComplemento = extraNotes.length > 0 ? `\n_Observação da planilha: ${extraNotes.join("; ")}._` : "";

    if (avail.nivel === "lotado" || avail.nivel === "contencao_pico") {
      const altList = (avail.horarios_fora_pico && avail.horarios_fora_pico.length > 0
        ? avail.horarios_fora_pico
        : avail.horarios_sugeridos || []
      ).map(formatTimeBR);

      if (avail.nivel === "contencao_pico") {
        parts.push(
          `⚠️ Consultei nossa planilha *Google Sheets* ao vivo para ${dataLabel} às *${formatTimeBR(avail.horario_solicitado)}*.\n` +
          `Esse horário está na nossa *faixa de pico (12h00 às 14h00)* e já apresenta *alta ocupação / contenção* no salão (*${avail.ocupacao_atual_janela_1h} pagantes* já agendados nessa janela de 1h, dentro dos 250 lugares compartilhados com clientes avulsos). Por isso, *não posso prometer vaga* nesse horário agora.${obsComplemento}`
        );
      } else {
        parts.push(
          `⚠️ Consultei nossa planilha *Google Sheets* ao vivo para ${dataLabel} às *${formatTimeBR(avail.horario_solicitado)}*: já há *${avail.ocupacao_atual_janela_1h} pagantes* programados nessa janela de 1 hora, ultrapassando nossa capacidade total de *250 lugares*.${obsComplemento}`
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
          `Consultei nossa planilha *Google Sheets* ao vivo para ${dataLabel} às *${formatTimeBR(avail.horario_solicitado)}* e, no momento, há disponibilidade preliminar (*${avail.ocupacao_atual_janela_1h} pagantes* agendados nessa janela). Como é *faixa de pico (12h00–14h00)*${avail.fim_de_semana ? " em fim de semana" : ""}, a confirmação definitiva fica sempre com o nosso time Comercial e de Salão.${obsComplemento}`
        );
      } else {
        parts.push(
          `Ótima notícia! Consultei nossa planilha *Google Sheets* ao vivo para ${dataLabel} às *${formatTimeBR(avail.horario_solicitado)}* e o horário está com disponibilidade preliminar livre (*${avail.ocupacao_atual_janela_1h} lugares* ocupados nessa janela). 😊${obsComplemento}`
        );
      }
    } else {
      const bookedCount = (avail.reservas_no_dia || []).length;
      const foraPico = (avail.horarios_fora_pico || []).map(formatTimeBR);
      const todos = (avail.horarios_sugeridos || []).map(formatTimeBR);
      if (bookedCount > 0) {
        const comHorario = avail.reservas_no_dia.filter((r) => r.tem_horario);
        const resumo = comHorario.slice(0, 8).map((r) => `${r.horario} (${r.pax_raw === "?" ? "?" : r.pax_raw + " pax"})`).join(", ");
        const mais = comHorario.length > 8 ? ` e mais ${comHorario.length - 8}` : "";
        parts.push(
          `Consultei nossa planilha *Google Sheets* ao vivo para ${dataLabel}: já temos *${bookedCount} grupo(s)* na programação (*${avail.total_pax_no_dia} pagantes* no dia${resumo ? `: ${resumo}${mais}` : ""}).${obsComplemento}\n` +
          `Horários com melhor fluidez no salão: *${(foraPico.length ? foraPico : todos).join(", ")}* _(lembrando que o último horário de chegada é *15h20*)_.`
        );
      } else {
        parts.push(
          `Consultei nossa planilha *Google Sheets* ao vivo para ${dataLabel} e o dia está bem tranquilo até o momento! Temos horários livres de *11h00 até 15h20* _(lembrando que a faixa de pico é entre 12h00 e 14h00)_.`
        );
      }
    }

    return parts.join("\n\n");
  }

  function getMissingChecklistItems() {
    const b = state.booking;
    const is2027 = Boolean(b.data_info && b.data_info.ano_2027_ou_posterior);
    const isBreakfastOrCombo = b.servico === "Café da Manhã" || b.servico === "Café + Almoço";
    const missing = [];

    if (!b.data_evento) missing.push({ key: "data_evento", label: "*Data desejada* (DD/MM/AAAA)" });
    if (!b.horario_chegada) missing.push({ key: "horario_chegada", label: "*Horário previsto de chegada* (até 15h20)" });
    if (!b.servico) missing.push({ key: "servico", label: "*Serviço* (Almoço, Café da Manhã ou Café + Almoço)" });
    if (b.adultos === null) missing.push({ key: "pessoas", label: "*Quantidade de adultos pagantes*" });
    if (b.criancas === null) missing.push({ key: "criancas", label: "*Quantidade de crianças* (se não houver, pode responder 0)" });
    if (!b.reembarque) missing.push({ key: "reembarque", label: "*Reembarque* (se o ônibus/van vai reembarcar na porta após o almoço)" });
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
        servico: "Vocês estão pensando no nosso *almoço buffet no fogão à lenha*, ou seria *café da manhã* ou *combo (café + almoço)*?",
        pessoas: "Quantos *adultos pagantes* vêm no grupo?",
        criancas: "Vai ter *crianças* no grupo também? Se sim, quantas mais ou menos?",
        reembarque: "O ônibus ou van vai precisar de *reembarque* aqui no restaurante logo após o almoço (ou vocês vêm a pé / de trenzinho / sem reembarque)?",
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
      return "Para eu já consultar nossa planilha de agendamentos, me conta para qual *data* e *horário* vocês estão pensando em vir, e quantas *pessoas* seriam mais ou menos? 😊";
    }
    if (has("data_evento") && has("horario_chegada")) {
      return "Para qual *data* e *horário* vocês estão planejando a chegada do grupo? _(Lembrando que recebemos grupos até às 15h20.)_";
    }
    if (has("pessoas") && has("criancas")) {
      return "Quantos *adultos pagantes* estão previstos no grupo? E vai ter *crianças* também?";
    }
    if (has("reembarque") && has("forma_pagamento")) {
      return "Me confirma duas coisinhas: o veículo vai precisar de *reembarque* aqui após o almoço (Sim ou Não)? E vocês preferem *pagamento único* (*R$ 64,00*/adulto) ou *individual no caixa* (*R$ 68,00*/adulto)?";
    }
    if (has("forma_pagamento") && has("criancas")) {
      return "Me conta só se haverá *crianças* no grupo e se vocês preferem fazer o acerto no *pagamento único* (*R$ 64,00*/adulto) ou *individual no caixa* (*R$ 68,00*/adulto).";
    }
    if ((has("responsavel_agencia") || has("nome_responsavel") || has("agencia")) && has("telefone_contato")) {
      return "Para eu deixar tudo certinho e passar para a nossa equipe comercial, me informa o *nome do responsável*, o nome da *agência ou grupo* e um *telefone/WhatsApp* para contato, por favor? 😊";
    }

    const friendlyNames = {
      data_evento: "a *data* desejada",
      horario_chegada: "o *horário previsto de chegada* (até 15h20)",
      servico: "qual *serviço* vocês desejam (almoço, café da manhã ou combo)",
      pessoas: "quantos *adultos pagantes* vêm",
      criancas: "se haverá *crianças* no grupo",
      reembarque: "se o veículo vai precisar de *reembarque* após o almoço (Sim/Não)",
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
    const isBreakfastOrCombo = b.servico === "Café da Manhã" || b.servico === "Café + Almoço";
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

    const reembText = b.reembarque === "S" ? "Sim (validar vaga com o Salão)" : b.reembarque === "N" ? "Não" : "A confirmar";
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
      `• *Data:* ${b.data_evento}${b.data_info && b.data_info.dia_semana ? ` (${b.data_info.dia_semana})` : ""} _(aba ${getTabNameForDate(b.data_evento)})_\n` +
      `• *Horário previsto:* ${formatTimeBR(b.horario_chegada)}\n` +
      `• *Serviço:* ${b.servico}\n` +
      `• *Adultos pagantes:* ${b.adultos}\n` +
      `• *Crianças (no quilo R$ 99,90/kg):* ${b.criancas}\n` +
      `• *Cortesias pela regra padrão:* ${cortesias} _(1 a cada 10 adultos pagantes, máximo 3)_\n` +
      `• *Total de lugares no salão:* ${totalSalao}\n` +
      `• *Reembarque:* ${reembText}\n` +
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
    let didCheckSheet = false;

    try {
      // 0. If user mentions voice/audio/attachments
      if (flags.asksAudioOrAttachment) {
        replies.push(
          `Por aqui nosso atendimento funciona *exclusivamente por mensagens de texto digitadas* — não recebemos áudios nem anexos. Pode ficar à vontade para digitar as informações por aqui mesmo que eu já te ajudo! 😊`
        );
      }

      // 0.5. Direct consultation / reading of the live Google Sheet (any stage except final "sim" confirm)
      if (state.stage !== "confirm") {
        const directQuery = detectDirectSheetQuery(text);
        if (directQuery) {
          didCheckSheet = true;
          const queryReply = await runDirectSheetQuery(directQuery);
          replies.push(queryReply);
          await botSay(replies, didCheckSheet);
          state.isProcessing = false;
          return;
        }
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
            `Se precisar consultar outra data, verificar algum agendamento na planilha ou fazer uma nova reserva de grupo, é só me chamar por aqui! Será um prazer receber vocês no Rancho do Tio Lé. 😊`
          );
          await botSay(replies);
          state.isProcessing = false;
          return;
        }
      }

      // 2. Confirmation Stage (waiting for final "sim" to register)
      if (state.stage === "confirm") {
        if (flags.isAffirmative) {
          const b = state.booking;
          const is2027 = Boolean(b.data_info && b.data_info.ano_2027_ou_posterior);
          const isBreakfastOrCombo = b.servico === "Café da Manhã" || b.servico === "Café + Almoço";
          const cortesias = calcCourtesies(b.adultos || 0);

          let status = "Aguardando confirmação";
          let formaPag = b.forma_pagamento || "A definir";
          let valorEst = "";

          if (is2027) {
            status = "Aguardando cotação 2027";
            formaPag = "Tabela 2027 em atualização";
            valorEst = "Sob cotação 2027";
          } else if (isBreakfastOrCombo) {
            status = "Aguardando validação Café/Combo";
            formaPag = "A validar comercial";
            valorEst = "Sob validação comercial";
          } else {
            const unit = formaPag.includes("64") ? RULES.PRICE_UNIQUE : RULES.PRICE_INDIVIDUAL;
            valorEst = formatBRL((b.adultos || 0) * unit);
          }

          if (b.hasException) {
            status = "Encaminhado gestão (exceção)";
          } else if (b.peakHoldRequested) {
            status = "Análise pico (sem garantia)";
          } else if (b.reembarque === "?") {
            status = "Aguardando reembarque";
          }

          didCheckSheet = true;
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
            reembarque: b.reembarque || "?",
            forma_pagamento: formaPag,
            valor_estimado_adultos: valorEst,
            observacoes: b.observacoes.join(" | "),
            status: status
          });

          const protoId = savedRes && savedRes.agendamento ? savedRes.agendamento.ID : "AG-REGISTRADO";
          const targetAba = (savedRes && savedRes.aba) || getTabNameForDate(b.data_evento);
          const syncNote = savedRes && savedRes.gravado_google_sheets
            ? `• *Planilha Google Sheets:* gravado diretamente na aba *${targetAba}* ✅`
            : `• *Planilha Google Sheets (aba ${targetAba}):* registrado na fila pendente do painel lateral _(clique em "Copiar linha p/ Sheets" ou ative o Apps Script para gravação automática)_`;

          await refreshCsvDrawer(true);

          replies.push(
            `Prontinho! Já deixei sua solicitação registrada sob o código *${protoId}* e encaminhei tudo para o nosso time *Comercial e de Salão*. 😊\n\n` +
            `• *Status atual:* ${status}\n` +
            `${syncNote}\n` +
            `• *Próximo passo:* Nossa equipe vai validar direitinho e entrar em contato pelo *${b.telefone_contato}* para a confirmação definitiva.\n\n` +
            `Só lembrando para o planejamento de vocês que o tempo médio de permanência no salão é de cerca de *1 hora* (podendo se estender um pouco se houver fila). Qualquer coisa que precisar, é só me chamar por aqui! 🤝`
          );

          state.stage = "completed";
          await botSay(replies, didCheckSheet);
          state.isProcessing = false;
          return;
        } else if (flags.isNegative) {
          state.stage = "collecting";
          state.expectingField = null;
          replies.push(
            `Sem problema! O que você gostaria de ajustar nos dados (data, horário, quantidade de pessoas, reembarque, forma de pagamento ou observações)?`
          );
          await botSay(replies);
          state.isProcessing = false;
          return;
        }
        state.stage = "collecting";
      }

      // 3. Triage Stage (FILTRO INICIAL — OBRIGATÓRIO antes da tabela de grupos)
      const explicitGroup =
        state.segment === "grupo" ||
        /\b(grupo|excursao|agencia|guia|empresa|onibus|van|turismo|confraternizacao|evento|excursoes|grupos|reservar para|reserva de grupo|escola|escolar|igreja|melhor idade|caravana|turma|corporativ|trabalho|fretado)\b/.test(n);

      const explicitAvulso =
        /\b(avulso|avulsa|familia|esposa|mulher|marido|namorad|casal|filho|filhos|pais|mae|pai|so eu|sozinho|sozinha|poucas pessoas|mesa pequena|2 pessoas|3 pessoas|4 pessoas|5 pessoas|6 pessoas|duas pessoas|tres pessoas|quatro pessoas|cinco pessoas|seis pessoas)\b/.test(n);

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

      const cType = detectClientType(text);
      if (cType) b.tipo_cliente = cType;

      const parsedDate = extractDate(text);
      const parsedTime = extractTime(text);
      const parsedCounts = extractCounts(text);
      const parsedService = extractService(text);
      const parsedReemb = extractReembarque(text);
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
          dateOrTimeChanged = true;
        } else {
          b.horario_chegada = parsedTime;
          b.peakHoldRequested = false;
          dateOrTimeChanged = true;
        }
      }

      if (parsedService) {
        b.servico = parsedService;
      } else if (!b.servico && /\balmoco\b/.test(n) && !/\bcafe\b/.test(n)) {
        b.servico = "Almoço";
      }

      if (parsedCounts.adultos !== null) b.adultos = parsedCounts.adultos;
      if (parsedCounts.criancas !== null) b.criancas = parsedCounts.criancas;
      if (parsedReemb) b.reembarque = parsedReemb;
      if (parsedPhone) b.telefone_contato = parsedPhone;
      if (parsedIdentity.nome) b.nome_responsavel = parsedIdentity.nome;
      if (parsedIdentity.agencia) b.empresa_agencia = parsedIdentity.agencia;

      if (b.availability && b.availability.nivel === "contencao_pico" &&
          /\b(manter|pode registrar|analise|encaixe|lista de espera|mesmo assim|tenta|tente|esse horario|prefiro manter)\b/.test(n)) {
        b.peakHoldRequested = true;
        if (!b.observacoes.some((o) => o.includes("pico"))) {
          b.observacoes.push("Solicitou análise de encaixe em faixa de pico (sem garantia prévia)");
        }
      }

      // 5a. Attempt to mix payment modalities
      if (parsedPay.mixedAttempt) {
        replies.push(
          `Sobre a forma de pagamento: *não é permitido misturar modalidades* no mesmo grupo (por exemplo, parte pagar antecipado a R$ 64,00 e parte pagar separado no caixa a R$ 68,00).\n\n` +
          `• A tarifa de *R$ 64,00/adulto* vale *exclusivamente* para *Pagamento Único* (um único acerto pelo grupo inteiro).\n` +
          `• Se houver pagamentos individuais no caixa, o grupo inteiro entra na tarifa de *Pagamento Individual (R$ 68,00/adulto)*.\n\n` +
          `Qual das duas opções vocês preferem seguir?`
        );
      } else if (parsedPay.modality) {
        const is2027 = b.data_info && b.data_info.ano_2027_ou_posterior;
        if (!is2027) b.forma_pagamento = parsedPay.modality;
      }

      // 5b. Courtesy exception / policy
      if (flags.asksCourtesyException) {
        b.hasException = true;
        if (!b.observacoes.some((o) => o.includes("exceção"))) {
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

      // 5c. Drinks & desserts
      if (flags.asksDrinksOrDessert) {
        replies.push(
          `*Bebidas e sobremesas* não estão inclusas no buffet e são cobradas à parte. As *sobremesas* saem a *R$ 69,90/kg*. 😊`
        );
      }

      // 5d. Children pricing
      if (flags.asksChildren && !flags.asksPrices && parsedCounts.criancas === null) {
        replies.push(
          `As *crianças* pagam no quilo: *R$ 99,90/kg* (*R$ 9,99 a cada 100g*). Elas não entram na tarifa fechada adulta (R$ 64/R$ 68) e não contam para o cálculo de cortesias.`
        );
      }

      // 5e. City Tour note
      if (flags.mentionsCityTour) {
        if (!b.observacoes.some((o) => o.includes("City Tour"))) {
          b.observacoes.push("Grupo mencionou passeio/City Tour na sequência");
        }
        replies.push(
          `Ótimo você avisar sobre o passeio/City Tour! Considere no roteiro que o *tempo médio de permanência no salão é de cerca de 1 hora* (podendo se estender um pouco se houver fila, especialmente entre 12h00 e 14h00).`
        );
      }

      // 5f. Breakfast / Combo rule
      if (parsedService === "Café da Manhã" || parsedService === "Café + Almoço") {
        replies.push(
          `Anotado: *${parsedService}*! Para café da manhã ou combo para grupos, eu vou coletar os dados completos (data, horário, quantidade de pessoas, reembarque e contato) e verificar a *disponibilidade e condição atualizada* junto à nossa equipe comercial antes de confirmar valores ou fechamento. 😊`
        );
      }

      // 5g. 2027 mention without full date yet
      if (flags.mentions2027 && !parsedDate) {
        replies.push(buildGroupPricingTable(true));
        state.sentPricingTable = true;
      }

      // 5h. Group pricing table
      const is2027Date = parsedDate && /\/(202[7-9]|2030)$/.test(parsedDate);
      if ((!state.sentPricingTable || flags.asksPrices) && !flags.mentions2027) {
        if (parsedService !== "Café da Manhã" && parsedService !== "Café + Almoço") {
          replies.push(buildGroupPricingTable(Boolean(is2027Date)));
          state.sentPricingTable = true;
        }
      }

      // 6. REAL-TIME GOOGLE SHEETS AVAILABILITY CHECK
      const timeToCheck = parsedTime || b.horario_chegada || "";
      if (b.data_evento && (dateOrTimeChanged || flags.asksAvailability || (parsedCounts.adultos !== null && b.horario_chegada))) {
        didCheckSheet = true;
        const estPessoas = (b.adultos || 0) + (b.criancas || 0) + calcCourtesies(b.adultos || 0);
        const avail = await apiCheckAvailability(b.data_evento, timeToCheck, estPessoas, false);

        if (avail && avail.ok) {
          b.data_info = {
            ano_2027_ou_posterior: avail.ano_2027_ou_posterior,
            dia_semana: avail.dia_semana,
            fim_de_semana: avail.fim_de_semana
          };
          b.availability = avail;

          if (avail.ano_2027_ou_posterior) {
            b.forma_pagamento = null;
          }

          if (avail.bloqueio_horario_limite || avail.nivel === "lotado") {
            b.horario_chegada = null;
          }

          const availMsg = buildAvailabilityFeedback(avail);
          if (availMsg) replies.push(availMsg);

          if (avail.nivel === "contencao_pico" && !b.peakHoldRequested) {
            state.expectingField = "horario_chegada";
            await botSay(replies, didCheckSheet);
            state.isProcessing = false;
            return;
          }

          if (avail.bloqueio_horario_limite || avail.nivel === "lotado") {
            state.expectingField = "horario_chegada";
            await botSay(replies, didCheckSheet);
            state.isProcessing = false;
            return;
          }
        }
      } else if (parsedTime && !b.data_evento) {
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

      // 7. Check missing checklist items
      const missing = getMissingChecklistItems();
      if (missing.length === 0) {
        if (!didCheckSheet && b.data_evento && b.horario_chegada) {
          didCheckSheet = true;
          const totalPax = (b.adultos || 0) + (b.criancas || 0) + calcCourtesies(b.adultos || 0);
          const avail = await apiCheckAvailability(b.data_evento, b.horario_chegada, totalPax, true);
          if (avail && avail.ok) {
            b.availability = avail;
            if ((avail.nivel === "contencao_pico" && !b.peakHoldRequested) || avail.nivel === "lotado") {
              replies.push(buildAvailabilityFeedback(avail));
              if (avail.nivel === "lotado") b.horario_chegada = null;
              state.expectingField = "horario_chegada";
              await botSay(replies, didCheckSheet);
              state.isProcessing = false;
              return;
            }
          }
        }

        state.stage = "confirm";
        state.expectingField = null;
        replies.push(buildConfirmationSummary());
      } else {
        if (!parsedPay.mixedAttempt) {
          replies.push(buildNextQuestion(missing));
        }
      }

      await botSay(replies, didCheckSheet);
    } catch (err) {
      console.error(err);
      await botSay(
        `Desculpe, tive uma instabilidade momentânea ao consultar a planilha no Google Sheets. Pode tentar enviar novamente? 😊`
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

  // Strictly block file/image paste or drag-and-drop
  el.messageInput.addEventListener("paste", (e) => {
    const items = e.clipboardData && e.clipboardData.items ? Array.from(e.clipboardData.items) : [];
    if (items.some((it) => it.kind === "file")) {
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
    if (shouldOpen) refreshCsvDrawer(false);
  }

  el.btnOpenContactInfo.addEventListener("click", () => toggleDrawer(true));
  el.btnCloseDrawer.addEventListener("click", () => toggleDrawer(false));
  el.btnHeaderCsv.addEventListener("click", () => toggleDrawer());
  el.btnToggleCsvSidebar.addEventListener("click", () => toggleDrawer());
  el.btnRefreshCsv.addEventListener("click", () => refreshCsvDrawer(true));

  if (el.sheetSearchInput) {
    el.sheetSearchInput.addEventListener("input", (e) => {
      drawerSearchTerm = e.target.value || "";
      renderDrawerList(lastRenderedSnapshot);
    });
  }

  if (el.btnSaveAppsScript && el.appsScriptInput) {
    el.btnSaveAppsScript.addEventListener("click", async () => {
      const url = el.appsScriptInput.value.trim();
      if (url && !/^https:\/\/script\.google\.com\/macros\/s\/.+\/exec/i.test(url)) {
        showToast("Informe uma URL válida do Google Apps Script (terminando em /exec) ou deixe vazio.");
        return;
      }
      localStorage.setItem(APPS_SCRIPT_STORAGE_KEY, url);
      sheetsConfig.appsScriptUrl = url;
      if (!useDirectGoogleSheets) {
        try {
          await fetch("/api/config", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ appsScriptUrl: url })
          });
        } catch (_) {}
      }
      updateAppsScriptStatusUI();
      showToast(url ? "URL do Google Apps Script salva! Novas reservas serão gravadas direto na planilha." : "URL removida (modo leitura ao vivo + fila local).");
    });
  }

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

  if (el.menuOpenSheet) {
    el.menuOpenSheet.addEventListener("click", () => {
      el.headerDropdown.hidden = true;
      window.open(sheetsConfig.spreadsheetUrl || SHEETS_DEFAULTS.spreadsheetUrl, "_blank", "noopener,noreferrer");
    });
  }

  el.menuDownloadCsv.addEventListener("click", () => {
    el.headerDropdown.hidden = true;
    triggerCsvDownload();
  });

  if (el.btnDownloadCsvDrawer) {
    el.btnDownloadCsvDrawer.addEventListener("click", (e) => {
      if (useDirectGoogleSheets) {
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

  ensureSheetsConfig().then(() => {
    refreshCsvDrawer(true);
  });

  botSay(buildWelcomeMessage()).then(() => {
    el.messageInput.focus();
  });
})();
