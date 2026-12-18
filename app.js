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
    REF_YEAR: 2026
  };

  // =========================================================================
  // SUPABASE LIVE BACKEND CONFIGURATION (PUBLIC KEY ONLY — NO PRIVILEGED READS)
  // =========================================================================
  const SUPABASE_DEFAULTS = {
    projectRef: "dfvqawrcpdfpcosczcql",
    supabaseUrl: "https://dfvqawrcpdfpcosczcql.supabase.co",
    publishableKey: "sb_publishable_Lym0vcvAT8HyL_oOBDhAvg_5oyQU1xR",
    tableName: "agendamentos",
    chatFunctionUrl: "https://dfvqawrcpdfpcosczcql.supabase.co/functions/v1/chat-tiole"
  };

  const MONTHS_PT_UPPER = [
    "JANEIRO", "FEVEREIRO", "MARÇO", "ABRIL", "MAIO", "JUNHO",
    "JULHO", "AGOSTO", "SETEMBRO", "OUTUBRO", "NOVEMBRO", "DEZEMBRO"
  ];

  let sbConfig = { ...SUPABASE_DEFAULTS };
  let configLoaded = false;
  let useDirectSupabase = false; // true em modo estático (GitHub Pages / sem server.ps1)
  let geminiUnavailable = false; // evita retentativas lentas se a Edge Function ainda não foi implantada
  const chatHistory = [];        // histórico multi-turn para a API do Gemini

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
    btnThemeToggle: document.getElementById("btnThemeToggle"),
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
  let lastSidebarPreviewText = "";

  // =========================================================================
  // UTILITY FUNCTIONS
  // =========================================================================
  function nowTimeStr() {
    return new Date().toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit" });
  }

  function escapeHtml(str) {
    return String(str == null ? "" : str)
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;")
      .replace(/'/g, "&#39;");
  }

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
    const iso = /^(\d{4})[-/](\d{1,2})[-/](\d{1,2})/.exec(s);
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
    if (!rawTime) return { hasTime: false, startMin: null, endMin: null };
    const s = normalizeText(rawTime);
    const rangeM = /(\d{1,2})\s*(?:h|:)\s*(\d{2})?\s*(?:as|a|-|\u2013|\u2014)\s*(\d{1,2})\s*(?:h|:)?\s*(\d{2})?/i.exec(s);
    if (rangeM) {
      const h1 = parseInt(rangeM[1], 10);
      const m1 = rangeM[2] ? parseInt(rangeM[2], 10) : 0;
      const h2 = parseInt(rangeM[3], 10);
      const m2 = rangeM[4] ? parseInt(rangeM[4], 10) : 0;
      if (h1 >= 0 && h1 <= 23 && h2 >= 0 && h2 <= 23) {
        const startMin = h1 * 60 + m1;
        let rawEnd = h2 * 60 + m2;
        if (rawEnd <= startMin) rawEnd = startMin + 60;
        const endMin = (rawEnd - startMin) < 60 ? rawEnd + 60 : rawEnd;
        return { hasTime: true, startMin, endMin: Math.min(1440, endMin) };
      }
    }
    const singleMin = timeToMinutes(s);
    if (singleMin >= 0) {
      return { hasTime: true, startMin: singleMin, endMin: Math.min(1440, singleMin + 60) };
    }
    return { hasTime: false, startMin: null, endMin: null };
  }

  function generateProtocolCode() {
    const now = new Date();
    const pad = (n) => String(n).padStart(2, "0");
    const rand = Math.floor(100 + Math.random() * 900);
    return `TL-${pad(now.getDate())}${pad(now.getMonth() + 1)}-${rand}`;
  }

  function pick(list) {
    return list[Math.floor(Math.random() * list.length)];
  }

  function getGreetingByHour() {
    const h = new Date().getHours();
    if (h >= 5 && h < 12) return "Bom dia";
    if (h >= 12 && h < 18) return "Boa tarde";
    return "Boa noite";
  }

  function showToast(msg) {
    el.waToast.textContent = msg;
    el.waToast.hidden = false;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => {
      el.waToast.hidden = true;
    }, 4000);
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
  // MESSAGE RENDERING (WhatsApp Authentic Bubbles & Synchronized Sidebar)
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
    lastSidebarPreviewText = (sender === "out" ? "Você: " : "") + plainPreview;
    el.sidebarLastPreview.textContent = lastSidebarPreviewText;
    el.sidebarLastPreview.classList.remove("typing");
    el.sidebarLastTime.textContent = time;

    scrollToBottom();
  }

  function showTypingIndicator(statusLabel = "digitando...") {
    const sidebarLabel = statusLabel.charAt(0).toUpperCase() + statusLabel.slice(1);
    el.headerStatus.textContent = statusLabel;
    el.headerStatus.classList.add("typing");

    if (el.sidebarLastPreview) {
      el.sidebarLastPreview.textContent = sidebarLabel;
      el.sidebarLastPreview.classList.add("typing");
    }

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
    if (el.sidebarLastPreview) {
      el.sidebarLastPreview.classList.remove("typing");
      el.sidebarLastPreview.textContent = lastSidebarPreviewText;
    }
    const row = document.getElementById("waTypingRow");
    if (row) row.remove();
  }

  // Divide automaticamente qualquer mensagem longa em balões curtos naturais de WhatsApp
  function splitLongWhatsAppMessage(rawText, maxLen = 210) {
    const clean = String(rawText || "").trim();
    if (!clean) return [];

    const chunks = [];
    const explicitParts = clean.split(/\s*\|\|\|\s*/).map((p) => p.trim()).filter(Boolean);

    const flushBySentences = (para) => {
      if (para.length <= maxLen) {
        chunks.push(para);
        return;
      }

      // Se tiver várias linhas (ex.: lista com •), agrupa linha a linha sem quebrar no meio
      const lines = para.split(/\n+/).map((l) => l.trim()).filter(Boolean);
      if (lines.length > 1) {
        let buf = "";
        for (const line of lines) {
          if (buf && (buf.length + 1 + line.length) > maxLen) {
            chunks.push(buf);
            buf = line;
          } else {
            buf = buf ? `${buf}\n${line}` : line;
          }
        }
        if (buf) {
          if (buf.length <= maxLen) chunks.push(buf);
          else flushSentenceText(buf);
        }
        return;
      }

      flushSentenceText(para);
    };

    const flushSentenceText = (textBlock) => {
      const sentences = textBlock.split(/(?<=[.!?😊🤝😋])\s+/).map((s) => s.trim()).filter(Boolean);
      let buf = "";
      for (const sent of sentences) {
        if (sent.length > maxLen) {
          if (buf) {
            chunks.push(buf);
            buf = "";
          }
          // Quebra frase muito longa em vírgula/travessão/espaço sem cortar palavras
          let rest = sent;
          while (rest.length > maxLen) {
            let cut = rest.lastIndexOf(" — ", maxLen);
            if (cut < Math.floor(maxLen * 0.45)) cut = rest.lastIndexOf(", ", maxLen);
            if (cut < Math.floor(maxLen * 0.45)) cut = rest.lastIndexOf(" ", maxLen);
            if (cut <= 0) cut = maxLen;
            chunks.push(rest.slice(0, cut + (rest[cut] === "," ? 1 : 0)).trim());
            rest = rest.slice(cut + (rest[cut] === "," ? 1 : 0)).trim();
          }
          if (rest) buf = rest;
        } else if (buf && (buf.length + 1 + sent.length) > maxLen) {
          chunks.push(buf);
          buf = sent;
        } else {
          buf = buf ? `${buf} ${sent}` : sent;
        }
      }
      if (buf) chunks.push(buf);
    };

    for (const part of explicitParts) {
      if (part.length <= maxLen) {
        chunks.push(part);
        continue;
      }
      const paragraphs = part.split(/\n\s*\n/).map((p) => p.trim()).filter(Boolean);
      for (const para of paragraphs) {
        flushBySentences(para);
      }
    }

    return chunks;
  }

  async function botSay(messages) {
    const rawList = Array.isArray(messages) ? messages : [messages];
    const list = [];
    rawList.forEach((item) => {
      if (Array.isArray(item)) {
        item.forEach((sub) => {
          list.push(...splitLongWhatsAppMessage(sub));
        });
      } else {
        list.push(...splitLongWhatsAppMessage(item));
      }
    });

    for (let i = 0; i < list.length; i++) {
      const msg = list[i];
      showTypingIndicator("digitando...");
      const minMs = i === 0 ? 1800 : 1100;
      const maxMs = i === 0 ? 3600 : 2400;
      const baseByLength = minMs + Math.min(1500, msg.length * 8);
      const jitter = Math.floor(Math.random() * 450);
      const typingDelay = Math.min(maxMs, Math.max(minMs, baseByLength + jitter));
      await sleep(typingDelay);
      hideTypingIndicator();
      appendMessage("in", msg);
      if (i < list.length - 1) await sleep(320);
    }
  }

  // =========================================================================
  // SUPABASE PRIVATE-SAFE CLIENT (RPC AVAILABILITY + WRITE-ONLY INSERT)
  // =========================================================================
  async function ensureSupabaseConfig() {
    if (configLoaded) return sbConfig;
    configLoaded = true;
    try {
      const res = await fetch(`supabase-config.json?_t=${Date.now()}`);
      if (res.ok) {
        const cfg = await res.json();
        sbConfig = {
          projectRef: cfg.projectRef || SUPABASE_DEFAULTS.projectRef,
          supabaseUrl: (cfg.supabaseUrl || SUPABASE_DEFAULTS.supabaseUrl).replace(/\/$/, ""),
          publishableKey: (cfg.publishableKey || SUPABASE_DEFAULTS.publishableKey).trim(),
          tableName: cfg.tableName || SUPABASE_DEFAULTS.tableName,
          chatFunctionUrl: (cfg.chatFunctionUrl || SUPABASE_DEFAULTS.chatFunctionUrl).trim()
        };
      }
    } catch (_) {}
    return sbConfig;
  }

  function buildSupabaseHeaders(apiKey, extra = {}) {
    const headers = {
      apikey: apiKey,
      Accept: "application/json",
      ...extra
    };
    if (/^eyJ/.test(apiKey)) {
      headers.Authorization = `Bearer ${apiKey}`;
    }
    return headers;
  }

  async function apiChatWithGemini(userText) {
    if (geminiUnavailable) return null;
    await ensureSupabaseConfig();

    const payload = {
      message: userText,
      history: chatHistory.slice(-24)
    };

    // 1) Tenta /api/chat no servidor local (quando rodando via server.ps1)
    if (!useDirectSupabase) {
      try {
        const res = await fetch("/api/chat", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(payload)
        });
        if (res.ok) {
          const data = await res.json();
          if (data && data.ok && data.reply) return data.reply;
        } else if (res.status === 404) {
          useDirectSupabase = true;
        } else if (res.status === 503) {
          geminiUnavailable = true;
          return null;
        }
      } catch (_) {
        useDirectSupabase = true;
      }
    }

    // 2) Chama a Supabase Edge Function (chat-tiole) diretamente do navegador (GitHub Pages)
    const fnUrl = sbConfig.chatFunctionUrl || SUPABASE_DEFAULTS.chatFunctionUrl;
    if (!fnUrl) return null;

    try {
      const res = await fetch(fnUrl, {
        method: "POST",
        headers: buildSupabaseHeaders(sbConfig.publishableKey, { "Content-Type": "application/json" }),
        body: JSON.stringify(payload)
      });
      if (res.ok) {
        const data = await res.json();
        if (data && data.ok && data.reply) return data.reply;
      } else if (res.status === 404 || res.status === 503) {
        geminiUnavailable = true;
      }
    } catch (_) {}

    return null;
  }

  async function apiCheckAvailability(dateBR, timeHHMM = "", totalPeople = 0) {
    await ensureSupabaseConfig();

    if (!useDirectSupabase) {
      try {
        const params = new URLSearchParams();
        if (dateBR) params.set("data", dateBR);
        if (timeHHMM) params.set("horario", timeHHMM);
        if (totalPeople > 0) params.set("pessoas", String(totalPeople));
        const res = await fetch(`/api/disponibilidade?${params.toString()}`, { cache: "no-store" });
        if (res.ok) {
          const data = await res.json();
          if (data && data.ok) return data;
        } else if (res.status === 404) {
          useDirectSupabase = true;
        }
      } catch (_) {
        useDirectSupabase = true;
      }
    }

    const normDate = normalizeDateBR(dateBR);
    const info = getDateInfo(normDate);
    if (!info.valid) return { ok: false, erro: "Data inválida." };

    const reqMin = timeHHMM ? timeToMinutes(timeHHMM) : null;
    const rpcBody = {
      p_data: info.iso,
      p_horario_min: (reqMin !== null && reqMin >= 0) ? reqMin : null,
      p_pessoas: Math.max(0, Number(totalPeople) || 0)
    };

    const res = await fetch(`${sbConfig.supabaseUrl}/rest/v1/rpc/verificar_disponibilidade`, {
      method: "POST",
      headers: buildSupabaseHeaders(sbConfig.publishableKey, { "Content-Type": "application/json" }),
      body: JSON.stringify(rpcBody)
    });

    if (!res.ok) {
      throw new Error(`Erro ao verificar disponibilidade (${res.status}).`);
    }
    return await res.json();
  }

  async function apiSaveBooking(payload) {
    await ensureSupabaseConfig();

    if (!useDirectSupabase) {
      try {
        const res = await fetch("/api/agendamentos", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(payload)
        });
        if (res.ok) return await res.json();
        if (res.status === 404) useDirectSupabase = true;
      } catch (_) {
        useDirectSupabase = true;
      }
    }

    const dateBR = normalizeDateBR(payload.data_evento || payload.data);
    const dateInfo = getDateInfo(dateBR);
    if (!dateInfo.valid) throw new Error("Data inválida para registro.");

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
    const win = parseHorarioWindow(horario);
    const servico = payload.servico || "Almoço";
    const reembarque = payload.reembarque || "?";
    const status = payload.status || "Aguardando confirmação";
    const protocolo = generateProtocolCode();

    const obsParts = [`Protocolo: ${protocolo}`];
    if (payload.forma_pagamento) {
      obsParts.push(payload.forma_pagamento + (payload.valor_estimado_adultos ? ` (est. ${payload.valor_estimado_adultos})` : ""));
    }
    if (criancas > 0) obsParts.push(`+${criancas} criança(s) no quilo (R$ 99,90/kg)`);
    if (cortesias > 0) obsParts.push(`Até ${cortesias} cortesia(s) pela regra 1/10`);
    if (totalSalao > 0) obsParts.push(`${totalSalao} pessoas no total no salão`);
    if (payload.telefone_contato) obsParts.push(`Contato: ${payload.telefone_contato}`);
    if (payload.observacoes) obsParts.push(String(payload.observacoes).trim());
    const obsFinal = obsParts.join(" | ");

    const insertRow = {
      aba: targetAba,
      data_evento: dateInfo.iso,
      horario,
      horario_inicio_min: win.startMin,
      horario_fim_min: win.endMin,
      responsavel_grupo: respGrupo,
      servico,
      pagantes_pax: adultos,
      criancas,
      cortesias,
      reembarque,
      forma_pagamento: payload.forma_pagamento || null,
      telefone_contato: payload.telefone_contato || null,
      status,
      cancelado: false,
      observacoes: obsFinal,
      origem: "whatsapp_ia"
    };

    // Usa Prefer: return=minimal para gravar sem necessitar permissão de SELECT para anon
    const res = await fetch(`${sbConfig.supabaseUrl}/rest/v1/${sbConfig.tableName}`, {
      method: "POST",
      headers: buildSupabaseHeaders(sbConfig.publishableKey, {
        "Content-Type": "application/json",
        Prefer: "return=minimal"
      }),
      body: JSON.stringify(insertRow)
    });

    if (!res.ok) {
      throw new Error(`Erro ao registrar solicitação (${res.status}).`);
    }

    return {
      ok: true,
      protocolo
    };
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

    const isoMatch = raw.match(/\b(202[6-9]|2030)-(\d{1,2})-(\d{1,2})\b/);
    if (isoMatch) {
      const y = parseInt(isoMatch[1], 10);
      const m = parseInt(isoMatch[2], 10);
      const d = parseInt(isoMatch[3], 10);
      if (d >= 1 && d <= 31 && m >= 1 && m <= 12) {
        return `${String(d).padStart(2, "0")}/${String(m).padStart(2, "0")}/${y}`;
      }
    }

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
    if (/\bhoje\b/.test(n) && (state.expectingField === "data_evento" || /\b(reservar|vaga|disponi|horario|almoco|grupo|hoje as)\b/.test(n))) {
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
    if (/\bcombo\b/.test(n) || (/\bcafe\b/.test(n) && /\balmoco\b/.test(n))) return "Café + Almoço";
    if (/\bcafe da manha\b/.test(n) || /\bdesjejum\b/.test(n) || (state.expectingField === "servico" && /\bcafe\b/.test(n))) return "Café da Manhã";
    if (/\balmoco\b/.test(n) || /\bbuffet\b/.test(n) || /\bfogao a lenha\b/.test(n)) return "Almoço";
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
  // PRIVACY GUARD — BLOQUEIA INFORMAÇÕES PRIVILEGIADAS / INTERNAS PARA CLIENTES
  // =========================================================================
  function detectPrivilegedInfoRequest(raw) {
    const n = normalizeText(raw);

    // Perguntas sobre quantidade de reservas/grupos/pessoas agendadas, lotação exata ou vagas restantes
    const asksCountsOrOccupancy =
      /\bquantas?\s+(?:reservas?|agendamentos?|excursoes?|vagas?\s+(?:restam|sobram|restantes|livres|tem)|mesas?\s+(?:reservadas?|ocupadas?)|pessoas?\s+(?:ja|estao|tem|vao|agendadas?|reservadas?))\b/.test(n) ||
      /\bquantos?\s+(?:grupos?|onibus|agendamentos?|clientes?|pagantes?|pax|lugares?\s+(?:ocupados?|restam|sobram|livres)|pessoas?\s+(?:ja|estao|agendadas?))\b/.test(n) ||
      /\b(?:qual|como esta|me diga|me passa|informa)\s+(?:a\s+|o\s+)?(?:lotacao|ocupacao|movimento|numero de reservas|total de reservas|total de grupos|total de pax|total de pagantes)\b/.test(n) ||
      /\b(?:tem\s+muitas?\s+reservas?|tem\s+muitos?\s+grupos?|esta\s+muito\s+cheio|esta\s+lotado\s+(?:hoje|amanha|sabado|domingo))\b/.test(n);

    // Pedidos de listagem, consulta de agenda interna, planilha, banco ou dados de terceiros
    const asksListOrOthers =
      /\b(?:quais|lista|listar|mostrar|mostra|ver|consultar|consulta|resumo|puxar|enviar|passar)\s+(?:as\s+|os\s+|a\s+|o\s+)?(?:reservas?|agendamentos?|grupos?\s+agendados?|agenda|planilha|programacao|banco|supabase|dados)\b/.test(n) ||
      /\b(?:quem\s+(?:ja\s+)?(?:reservou|agendou|vai|esta\s+agendado|pagou))\b/.test(n) ||
      /\b(?:status|consultar|ver|buscar|procurar|checar|verificar)\s+(?:da\s+|do\s+|a\s+|o\s+)?(?:reserva|agendamento)\b/.test(n) ||
      /\b(?:planilha\s+de\s+agendamentos?|dados\s+internos?|faturamento|receita|quanto\s+fatur|sinal\s+pago\s+por|lista\s+de\s+clientes?)\b/.test(n);

    if (!asksCountsOrOccupancy && !asksListOrOthers) return null;

    // Permite quando o cliente está claramente pedindo para RESERVAR o próprio grupo com dados (ex.: "quero reservar para 40 pessoas amanhã")
    const isOwnNewBookingIntent =
      /\b(quero reservar|gostaria de reservar|fazer uma reserva|fazer reserva|agendar um grupo|reservar para meu grupo|reservar para um grupo)\b/.test(n) &&
      !asksCountsOrOccupancy;

    if (isOwnNewBookingIntent) return null;

    return {
      asksExistingLookup: /\b(minha reserva|meu agendamento|status|consultar|ver|buscar|verificar)\s+(?:da\s+|do\s+|a\s+|o\s+|minha\s+|meu\s+)?(?:reserva|agendamento)\b/.test(n)
    };
  }

  function buildPrivilegedInfoRefusal(info) {
    if (info && info.asksExistingLookup) {
      return [
        `Por questão de segurança, por aqui a gente não consegue abrir nem passar detalhes de reservas que já estão cadastradas 😊`,
        `Para confirmar ou ajustar uma reserva que você já tem, o pessoal do nosso *Comercial* fala direto pelo contato que foi cadastrado. Mas se quiser fazer uma reserva nova ou tirar qualquer dúvida do restaurante, pode falar comigo!`
      ];
    }
    return [
      `Por privacidade, a gente não passa número de reservas, lotação nem dados de outros grupos agendados por aqui 😊`,
      `Mas posso olhar certinho pra *vocês*! Você vem com a família ou tá organizando um grupo/excursão? Se for grupo, me fala a data, o horário que pretendem chegar e quantas pessoas são que eu já confiro.`
    ];
  }

  // =========================================================================
  // POLICY & FAQ DETECTORS
  // =========================================================================
  function detectSpecialRequests(raw) {
    const n = normalizeText(raw);
    return {
      asksAudioOrAttachment: /\b(audio|voz|gravar|mandar foto|enviar foto|anexo|anexar|pdf|documento|arquivo|imagem|comprovante)\b/.test(n),
      asksMarmita: /\b(marmita|marmitas|marmitex|quentinha|quentinhas)\b/.test(n),
      asksDrinksOrDessert: /\b(bebida|refrigerante|suco|agua|cerveja|vinho|sobremesa|doce|pudim|incluso|inclusa|incluido)\b/.test(n),
      asksChildren: /\b(crianca|criancas|menor|menores|filho|filhos|idade|quilo|kg)\b/.test(n),
      asksCourtesy: /\b(cortesia|cortesias|guia paga|motorista paga|coordenador|gratis|gratuidade)\b/.test(n),
      asksCourtesyException:
        /\b([4-9]|[1-9]\d)\s*cortesias?\b/.test(n) ||
        /\b(mais\s*cortesia|cortesia\s*extra|desconto\s*especial|abaixar|melhorar\s*o\s*valor|condicao\s*especial|parceria\s*especial|acima\s*do\s*teto)\b/.test(n),
      asksPrices: /\b(preco|precos|valor|valores|tabela|tarifa|quanto custa|quanto e|orcamento|cotacao)\b/.test(n),
      asksHoursOrCapacity: /\b(horario|funciona|abre|fecha|ate que horas|capacidade|quantos lugares|tempo|permanencia)\b/.test(n),
      asksFoodOrMenu: /\b(cardapio|comida|prato|pratos|o que tem|o que servem|serve o que|mineira|churrasco|carne|salada|vegetariano|vegano|self service|buffet|fogao a lenha)\b/.test(n),
      asksLocation: /\b(endereco|onde fica|localizacao|como chegar|bairro|rua|perto de|capivari|centro)\b/.test(n),
      asksParking: /\b(estacionamento|estacionar|parar onibus|vaga de onibus|vaga para onibus|cabe onibus)\b/.test(n),
      asksPaymentMethods: /\b(pix|cartao|credito|debito|dinheiro|formas? de pagamento|aceita)\b/.test(n),
      asksPet: /\b(pet|pets|cachorro|cao|gato|animal|animais)\b/.test(n),
      asksContactPhone: /\b(telefone|numero|ligar|contato|whatsapp)\b/.test(n),
      isGreetingOnly: /^(oi+|ola+|opa|e ai|eai|bom dia|boa tarde|boa noite|tudo bem|td bem|td certo|tudo certo|ola tudo bem|oi tudo bem)[\s!?,😊]*$/i.test(n),
      isThanksOrBye: /\b(obrigad[oa]|valeu|brigad[oa]|agradec|muito bem atendid|tchau|ate logo|ate mais|ate breve|bom trabalho|otimo dia|boa semana)\b/.test(n) && !/\b(mas|porem|quero|preciso|reserva|grupo|data|dia|horario)\b/.test(n),
      mentionsCityTour: /\b(city\s*tour|passeio|teleferico|horto|capivari|trem|maria fumaca|horario marcado|roteiro)\b/.test(n),
      asksAvailability: /\b(disponib|vaga|vagas|livre|livres|tem vaga|tem horario|quais horarios|quais datas|conseguem atender)\b/.test(n),
      mentions2027: /\b2027\b/.test(n),
      isAffirmative: /^(sim|s|claro|pode|pode sim|confirmo|confirmado|fechado|ok|beleza|perfeito|esta certo|ta certo|tudo certo|isso|isso mesmo|com certeza|manda ver|pode registrar|pode enviar)[\s!.,😊🤝👍]*$/i.test(n),
      isNegative: /^(nao|n|ainda nao|espera|calma|quero alterar|mudar|corrigir|cancelar)[\s!.,]*$/i.test(n)
    };
  }

  // =========================================================================
  // MESSAGE BUILDERS (WARM, NATURAL WHATSAPP HUMAN STYLE)
  // =========================================================================
  function buildMarmitaRedirect() {
    return [
      `Para *marmitas*, a gente atende direto por outro canal pra conseguir te responder mais rápido 😊`,
      `É só chamar no telefone *(12) 3663-1355* ou no WhatsApp *(12) 99792-6587* que o pessoal te ajuda na hora!`
    ];
  }

  function buildWelcomeMessage() {
    const greet = getGreetingByHour();
    return [
      `Oi, ${greet.toLowerCase()}! Tudo bem por aí? 😊`,
      `Aqui é do *Rancho do Tio Lé*, em Campos do Jordão. Como posso te ajudar hoje?`
    ];
  }

  function buildGeneralFaqReply(flags, n) {
    if (flags.isThanksOrBye) {
      return [pick([
        `Imagina, eu que agradeço! 😊 Qualquer coisa é só dar um oi por aqui. Até breve no Rancho do Tio Lé!`,
        `Por nada! Se surgir mais alguma dúvida, pode chamar aqui sem cerimônia. Um abraço e até logo! 😊`,
        `Disponha sempre! Vai ser um prazer receber vocês aqui em Campos do Jordão 😊`
      ])];
    }

    if (flags.isGreetingOnly) {
      const greet = getGreetingByHour();
      return [pick([
        `${greet}! Tudo ótimo por aqui, obrigado por perguntar 😊 Me conta, como posso te ajudar hoje?`,
        `Oi! Tudo certinho por aqui, e com você? 😊 Tá planejando vir almoçar com a gente em Campos do Jordão?`,
        `Olá, tudo ótimo! 😊 Me fala o que você precisa que eu já te ajudo por aqui.`
      ])];
    }

    if (flags.asksFoodOrMenu && !flags.asksPrices) {
      return [
        `Aqui no *Rancho do Tio Lé* a gente trabalha com *buffet à vontade feito no fogão à lenha*, aquela comida caseira quentinha bem tradicional de Campos do Jordão! 😋`,
        `Tem bastante variedade de pratos quentes e saladas, e bebidas e sobremesas ficam à parte (*sobremesas a R$ 69,90/kg*). Vocês estão pensando em vir em família ou com algum grupo?`
      ];
    }

    if (flags.asksLocation) {
      return [
        `Ficamos aqui em *Campos do Jordão (SP)*! Se precisar de alguma referência certinha pra chegar com carro ou ônibus, pode ligar no *(12) 3663-1355* ou mandar um alô no *(12) 99792-6587*.`,
        `Você tá planejando vir passear em família ou trazendo um grupo? 😊`
      ];
    }

    if (flags.asksParking) {
      return [
        `Recebemos ônibus e vans de excursão todo dia por aqui! Para grupos, a gente sempre combina antes se o veículo vai precisar de *reembarque* aqui na porta logo depois do almoço ou se o grupo vem a pé/de trenzinho.`,
        `Vocês estão organizando alguma excursão ou visita em família? 😊`
      ];
    }

    if (flags.asksPet) {
      return [
        `Para confirmar direitinho como está o espaço para pets no dia da sua visita, dá uma ligadinha pra gente no *(12) 3663-1355* ou chama no *(12) 99792-6587* que o pessoal do salão te orienta na hora! 😊`
      ];
    }

    if (flags.asksContactPhone && !flags.asksPrices && !flags.asksAvailability) {
      return [
        `Nosso telefone é *(12) 3663-1355* e também atendemos no WhatsApp *(12) 99792-6587*. Mas se quiser ver reserva para grupo ou tirar dúvidas sobre o restaurante, pode falar comigo por aqui mesmo! 😊`
      ];
    }

    if (flags.asksDrinksOrDessert && !flags.asksPrices) {
      return [
        `As *bebidas e sobremesas* são cobradas à parte do buffet — as sobremesas saem a *R$ 69,90/kg* 😊 Posso te ajudar com mais alguma dúvida?`
      ];
    }

    if (flags.asksChildren && !flags.asksPrices) {
      return [
        `As *crianças* pagam no quilo: *R$ 99,90/kg* (*R$ 9,99 a cada 100g*) 😊 Você tá vendo para uma visita em família ou para algum grupo?`
      ];
    }

    if (flags.asksHoursOrCapacity && !flags.asksPrices && !flags.asksAvailability) {
      return [
        `A gente serve o buffet no fogão à lenha e encerra às *15h30* (para grupos de excursão, o último horário de chegada é *15h20*). Entre *12h e 14h* costuma ser o horário de maior movimento 😊`,
        `Você vem em família ou tá planejando para um grupo?`
      ];
    }

    if (flags.asksPaymentMethods && !flags.asksPrices) {
      return [
        `Aceitamos os principais meios de pagamento no caixa (Pix, cartão e dinheiro) 😊 Se for para *grupo ou excursão*, a gente ainda tem condição especial para pagamento único ou individual — você vem com família ou com grupo?`
      ];
    }

    return null;
  }

  function buildAvulsoInfo() {
    return [
      `Que legal! Vai ser um prazer receber vocês aqui 😊 Para família e visitas avulsas não precisa de reserva fechada de grupo — é só chegar direto no salão pro nosso *buffet à vontade no fogão à lenha* (a gente encerra às *15h30*).`,
      `Só pra você já ir sabendo: *crianças* pagam no quilo (*R$ 99,90/kg* — R$ 9,99 cada 100g) e bebidas e sobremesas são à parte (*sobremesas R$ 69,90/kg*). Ah, uma dica: das *12h às 14h* costuma encher mais, então chegando antes ou depois das 14h é bem mais tranquilo!`
    ];
  }

  function buildGroupPricingTable(is2027 = false) {
    if (is2027) {
      return [
        `Como é para *2027*, a nossa tabela ainda vai passar por atualização, então ainda não consigo te garantir os valores de 2026.`,
        `Mas já posso anotar tudo do seu grupo e ver a agenda aqui, pra nossa equipe comercial te mandar o orçamento certinho de 2027! 😊`
      ];
    }
    return [
      `Show! Pro nosso *almoço no fogão à lenha para grupos* (2026), fica assim:`,
      `• *R$ 64/adulto* no *pagamento único* (tudo numa conta só, sem misturar formatos)\n• *R$ 68/adulto* se cada um pagar *separado no caixa*`,
      `Crianças pagam no quilo (*R$ 99,90/kg* — R$ 9,99/100g) e bebidas/sobremesas são à parte (*sobremesas R$ 69,90/kg*).`,
      `Também temos *1 cortesia a cada 10 adultos pagantes* (máx. 3) e recebemos grupos até *15h20* 😊`
    ];
  }

  function buildAvailabilityFeedback(avail) {
    if (!avail || !avail.ok) return [];
    const msgs = [];
    const dataLabel = `*${avail.data}* (${avail.dia_semana})`;

    if (avail.ano_2027_ou_posterior) {
      msgs.push(
        `Anotei ${dataLabel}! Como é pra *2027*, os valores ainda estão sendo atualizados, mas já consigo ver a agenda e encaminhar pro pessoal do comercial te mandar a cotação certinha 😊`
      );
    }

    if (avail.bloqueio_horario_limite) {
      const sugestoes = (avail.horarios_sugeridos || []).slice(-4).map(formatTimeBR).join(", ");
      msgs.push(
        `Sobre o horário das *${formatTimeBR(avail.horario_solicitado)}*: a gente fecha às *15h30*, então o último horário pra chegada de grupos é *15h20*. ` +
        (sugestoes ? `Pra ${dataLabel} temos horários antes disso como *${sugestoes}* — algum desses fica bom pra vocês?` : `Qual horário até *15h20* funcionaria melhor pro grupo?`)
      );
      return msgs;
    }

    if (avail.nivel === "lotado" || avail.nivel === "contencao_pico") {
      const altList = (avail.horarios_fora_pico && avail.horarios_fora_pico.length > 0
        ? avail.horarios_fora_pico
        : avail.horarios_sugeridos || []
      ).map(formatTimeBR);

      if (avail.nivel === "contencao_pico") {
        msgs.push(
          `Dei uma olhadinha aqui pra ${dataLabel} às *${formatTimeBR(avail.horario_solicitado)}* — esse horário cai bem no nosso pico (*12h às 14h*) e já tá bem concorrido, então não consigo te garantir vaga agora.`
        );
      } else {
        msgs.push(
          `Dei uma olhadinha aqui pra ${dataLabel} às *${formatTimeBR(avail.horario_solicitado)}* e, poxa, nesse horário a gente já não tem mais vaga pro grupo.`
        );
      }

      if (altList.length > 0) {
        msgs.push(
          `Mas pra receber vocês com calma, temos horários mais tranquilos como *${altList.join(", ")}*! Algum desses encaixa no roteiro de vocês, ou prefere que eu deixe anotado no horário original só pro pessoal do salão tentar um encaixe (sem garantia)?`
        );
      } else {
        msgs.push(`Vocês teriam alguma outra data ou horário alternativo pra eu dar uma olhada?`);
      }
      return msgs;
    }

    if (avail.horario_solicitado) {
      if (avail.faixa_pico) {
        msgs.push(
          `Olhei aqui pra ${dataLabel} às *${formatTimeBR(avail.horario_solicitado)}* e a princípio dá pra analisar o encaixe sim! Como fica no horário de pico (*12h–14h*)${avail.fim_de_semana ? " de fim de semana" : ""}, a confirmação final fica sempre com nossa equipe do comercial e do salão.`
        );
      } else {
        msgs.push(
          pick([
            `Boa notícia! Olhei aqui pra ${dataLabel} às *${formatTimeBR(avail.horario_solicitado)}* e tá tranquilo pra receber vocês 😊 _(só lembrando que a confirmação final vem do nosso comercial e salão)_`,
            `Dei uma olhada aqui e pra ${dataLabel} às *${formatTimeBR(avail.horario_solicitado)}* temos disponibilidade sim! 😊 _(sujeito só à confirmação final da nossa equipe)_`
          ])
        );
      }
    } else {
      const foraPico = (avail.horarios_fora_pico || []).map(formatTimeBR);
      const todos = (avail.horarios_sugeridos || []).map(formatTimeBR);
      const opcoes = foraPico.length > 0 ? foraPico : todos;
      if (opcoes.length > 0) {
        msgs.push(
          `Dei uma olhada aqui pra ${dataLabel}! Os horários mais tranquilos no salão estão em *${opcoes.join(", ")}* _(a gente recebe grupos até 15h20 e o pico costuma ser entre 12h e 14h)_.`
        );
      } else {
        msgs.push(
          `Dei uma olhada pra ${dataLabel} e esse dia tá bem corrido pro tamanho do grupo. Qual horário vocês tinham em mente, ou tem outra data possível?`
        );
      }
    }

    return msgs;
  }

  function getMissingChecklistItems() {
    const b = state.booking;
    const is2027 = Boolean(b.data_info && b.data_info.ano_2027_ou_posterior);
    const isBreakfastOrCombo = b.servico === "Café da Manhã" || b.servico === "Café + Almoço";
    const missing = [];

    if (!b.data_evento) missing.push({ key: "data_evento", label: "*Data desejada*" });
    if (!b.horario_chegada) missing.push({ key: "horario_chegada", label: "*Horário previsto de chegada* (até 15h20)" });
    if (!b.servico) missing.push({ key: "servico", label: "*Serviço* (Almoço, Café da Manhã ou Combo)" });
    if (b.adultos === null) missing.push({ key: "pessoas", label: "*Quantidade de adultos pagantes*" });
    if (b.criancas === null) missing.push({ key: "criancas", label: "*Quantidade de crianças*" });
    if (!b.reembarque) missing.push({ key: "reembarque", label: "*Reembarque*" });
    if (!is2027 && !isBreakfastOrCombo && !b.forma_pagamento) {
      missing.push({ key: "forma_pagamento", label: "*Forma de pagamento*" });
    }
    if (!b.nome_responsavel || !b.empresa_agencia) {
      if (!b.nome_responsavel && !b.empresa_agencia) {
        missing.push({ key: "responsavel_agencia", label: "*Nome do responsável* e *agência/grupo*" });
      } else if (!b.nome_responsavel) {
        missing.push({ key: "nome_responsavel", label: "*Nome do responsável*" });
      } else {
        missing.push({ key: "agencia", label: "*Nome da agência ou grupo*" });
      }
    }
    if (!b.telefone_contato) missing.push({ key: "telefone_contato", label: "*Telefone/WhatsApp*" });

    return missing;
  }

  function buildNextQuestion(missing) {
    if (missing.length === 0) return "";
    state.expectingField = missing[0].key;

    if (missing.length === 1) {
      const m = missing[0];
      const singlePrompts = {
        data_evento: pick([
          "Pra qual *data* vocês estão pensando em vir?",
          "Me fala qual *dia* vocês estão planejando passar por aqui 😊"
        ]),
        horario_chegada: pick([
          "E que *horas* mais ou menos vocês pretendem chegar? _(recebemos grupos até 15h20)_",
          "Qual *horário de chegada* ficaria melhor pro grupo? _(lembrando que o limite é 15h20)_"
        ]),
        servico: "Vocês querem o nosso *almoço buffet no fogão à lenha*, ou seria *café da manhã* ou *combo*?",
        pessoas: "Mais ou menos quantos *adultos pagantes* vêm no grupo?",
        criancas: "Vai ter *crianças* no grupo também? Se não tiver, pode mandar um 0 mesmo 😊",
        reembarque: "O ônibus ou van vai precisar de *reembarque* aqui na porta logo após o almoço, ou o pessoal vem a pé/sem reembarque?",
        forma_pagamento: "Como fica melhor pra vocês acertarem: tudo junto num *pagamento único* (*R$ 64*/adulto) ou cada um pagando *no caixa* (*R$ 68*/adulto)?",
        responsavel_agencia: "Me passa seu *nome* e o nome da *agência ou grupo* pra eu deixar anotado aqui?",
        nome_responsavel: "Qual o *seu nome* pra eu colocar como responsável?",
        agencia: "E qual o nome da *agência, empresa ou grupo*?",
        telefone_contato: "Pra fechar, qual o melhor *WhatsApp/telefone* pra nossa equipe confirmar tudo com você?"
      };
      return singlePrompts[m.key] || `Pode me passar ${m.label.toLowerCase()}?`;
    }

    const keys = missing.map((item) => item.key);
    const has = (k) => keys.includes(k);

    if (has("data_evento") && has("horario_chegada") && has("pessoas")) {
      return pick([
        "Pra eu já dar uma olhada na agenda aqui, pra qual *data* e *horário* vocês tão pensando em vir, e quantas *pessoas* seriam mais ou menos? 😊",
        "Me conta qual *data*, que *horas* pretendem chegar e mais ou menos quantas *pessoas* vêm no grupo que eu já vejo pra vocês!"
      ]);
    }
    if (has("data_evento") && has("horario_chegada")) {
      return "Qual *data* e *horário* ficariam bons pro grupo chegar? _(até 15h20)_";
    }
    if (has("pessoas") && has("criancas")) {
      return "Quantos *adultos pagantes* vêm mais ou menos? E vai ter *crianças* também?";
    }
    if (has("reembarque") && has("forma_pagamento")) {
      return "Só pra eu deixar certinho: o ônibus/van vai precisar de *reembarque* aqui na porta depois do almoço (Sim ou Não)? E vocês preferem *pagamento único* (*R$ 64*) ou *individual no caixa* (*R$ 68*)?";
    }
    if (has("forma_pagamento") && has("criancas")) {
      return "Vai ter *crianças* no grupo também? E vocês preferem fazer o acerto *único* (*R$ 64*/adulto) ou *individual no caixa* (*R$ 68*/adulto)?";
    }
    if ((has("responsavel_agencia") || has("nome_responsavel") || has("agencia")) && has("telefone_contato")) {
      return "Pra eu encaminhar certinho pro nosso comercial, me passa seu *nome*, o nome da *agência/grupo* e um *WhatsApp* de contato? 😊";
    }

    const friendlyNames = {
      data_evento: "a *data*",
      horario_chegada: "o *horário de chegada* (até 15h20)",
      servico: "se seria *almoço, café da manhã ou combo*",
      pessoas: "quantos *adultos pagantes* vêm",
      criancas: "se haverá *crianças*",
      reembarque: "se o veículo vai precisar de *reembarque* aqui após o almoço (Sim/Não)",
      forma_pagamento: "se preferem *pagamento único* (R$ 64) ou *individual* (R$ 68)",
      responsavel_agencia: "seu *nome* e o da *agência/grupo*",
      nome_responsavel: "o *nome do responsável*",
      agencia: "o nome da *agência ou grupo*",
      telefone_contato: "um *WhatsApp/telefone* pra contato"
    };

    const parts = keys.slice(0, 2).map((k) => friendlyNames[k] || k);
    return `Me fala só ${parts.join(" e ")} pra eu ir montando tudo certinho aqui 😊`;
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
      valorDisplay = "Orçamento 2027 com o comercial";
    } else if (isBreakfastOrCombo) {
      pagamentoDisplay = "A combinar com o comercial";
      valorDisplay = "Sob consulta comercial";
    } else if (b.forma_pagamento && b.forma_pagamento.includes("64")) {
      valorDisplay = `${formatBRL((b.adultos || 0) * RULES.PRICE_UNIQUE)} (${b.adultos} × R$ 64)`;
    } else {
      valorDisplay = `${formatBRL((b.adultos || 0) * RULES.PRICE_INDIVIDUAL)} (${b.adultos} × R$ 68)`;
    }

    const reembText = b.reembarque === "S" ? "Sim" : b.reembarque === "N" ? "Não" : "A confirmar";
    const obsText = b.observacoes.length > 0 ? `\n• *Obs.:* ${b.observacoes.join(" | ")}` : "";
    const extraNotes = [];
    if (b.peakHoldRequested) {
      extraNotes.push("_Obs.: como é no horário de pico, vai para tentativa de encaixe sem garantia prévia._");
    }
    if (b.hasException) {
      extraNotes.push("_Os pedidos especiais ficam sujeitos à aprovação da gerência._");
    }

    return [
      `Anotei tudo aqui! Dá uma conferida se ficou certinho:`,
      `• *Responsável:* ${b.nome_responsavel} (${b.empresa_agencia})\n• *Contato:* ${b.telefone_contato}\n• *Data e hora:* ${b.data_evento}${b.data_info && b.data_info.dia_semana ? ` (${b.data_info.dia_semana})` : ""} às *${formatTimeBR(b.horario_chegada)}*`,
      `• *Serviço:* ${b.servico}\n• *Pessoas:* ${b.adultos} adultos, ${b.criancas} criança(s) e ${cortesias} cortesia(s) _(total: ${totalSalao})_\n• *Reembarque:* ${reembText}\n• *Acerto:* ${pagamentoDisplay} — *${valorDisplay}*` + obsText,
      (extraNotes.length ? `${extraNotes.join("\n")}\n\n` : "") + `Tudo certo? Posso registrar e passar pra nossa equipe confirmar com você? 😊`
    ];
  }

  // =========================================================================
  // MAIN CONVERSATIONAL ENGINE
  // =========================================================================
  async function handleUserMessage(rawText) {
    const text = rawText.trim();
    if (!text || state.isProcessing) return;

    state.isProcessing = true;
    appendMessage("out", text);
    showTypingIndicator("digitando...");

    const n = normalizeText(text);
    const flags = detectSpecialRequests(text);
    const replies = [];

    try {
      // 0. Voice/audio/attachments
      if (flags.asksAudioOrAttachment) {
        replies.push(
          `Ah, por aqui eu só consigo ler mensagem digitada mesmo (não abre áudio nem foto/arquivo) 😊 Pode mandar por texto que eu já te respondo!`
        );
      }

      // 0.5. PRIVACY GUARD — NUNCA expõe dados privilegiados/internos a clientes
      if (state.stage !== "confirm") {
        const privCheck = detectPrivilegedInfoRequest(text);
        if (privCheck) {
          const refusal = buildPrivilegedInfoRefusal(privCheck);
          chatHistory.push({ role: "user", text });
          chatHistory.push({ role: "model", text: refusal.join("\n\n") });
          replies.push(...refusal);
          await botSay(replies);
          state.isProcessing = false;
          return;
        }
      }

      // 0.75. GEMINI API (responde qualquer pergunta de forma natural com ferramentas reais do Supabase)
      const geminiReply = await apiChatWithGemini(text);
      if (geminiReply) {
        chatHistory.push({ role: "user", text });
        chatHistory.push({ role: "model", text: geminiReply.replace(/\s*\|\|\|\s*/g, "\n\n") });
        await botSay([geminiReply]);
        state.isProcessing = false;
        return;
      }

      // 0.85. Marmitas — direciona diretamente para telefone/WhatsApp oficial
      if (flags.asksMarmita && state.stage !== "confirm") {
        const marmitaMsgs = buildMarmitaRedirect();
        replies.push(...marmitaMsgs);
        if (state.segment !== "grupo") {
          chatHistory.push({ role: "user", text });
          chatHistory.push({ role: "model", text: marmitaMsgs.join("\n\n") });
          await botSay(replies);
          state.isProcessing = false;
          return;
        }
      }

      // 1. Completed state restart / new inquiry
      if (state.stage === "completed") {
        if (/\b(nova reserva|outro grupo|outro agendamento|mais um|outra data|preco|valor)\b/.test(n)) {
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
            pick([
              `Imagina! Qualquer coisa que precisar, seja outra reserva ou dúvida sobre o restaurante, é só chamar por aqui 😊`,
              `Combinado! Se precisar de mais alguma coisa, tô por aqui. Até breve no Rancho do Tio Lé! 😊`
            ])
          );
          await botSay(replies);
          state.isProcessing = false;
          return;
        }
      }

      // 2. Confirmation Stage (insert automatically into Supabase)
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

          const protoCode = (savedRes && savedRes.protocolo) ? savedRes.protocolo : generateProtocolCode();

          replies.push(
            `Prontinho! Já registrei tudo certinho (código *${protoCode}*) e passei pra nossa equipe do Comercial e do Salão 😊`,
            `Eles vão validar e te dar um retorno no *${b.telefone_contato}* pra confirmar em definitivo. Ah, só lembrando pro roteiro de vocês: o pessoal costuma ficar cerca de *1 horinha* no salão. Qualquer coisa, só me chamar aqui! 🤝`
          );

          state.stage = "completed";
          await botSay(replies);
          state.isProcessing = false;
          return;
        } else if (flags.isNegative) {
          state.stage = "collecting";
          state.expectingField = null;
          replies.push(
            `Sem problema nenhum! O que você quer mudar? Pode mandar direto por aqui (data, horário, quantidade de pessoas, pagamento...) 😊`
          );
          await botSay(replies);
          state.isProcessing = false;
          return;
        }
        state.stage = "collecting";
      }

      // 3. Triage Stage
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
          replies.push(...buildAvulsoInfo());
          await botSay(replies);
          state.isProcessing = false;
          return;
        }

        if (explicitGroup || bigParty) {
          state.segment = "grupo";
          state.stage = "collecting";
        } else {
          // Responde dúvidas gerais e cumprimentos com naturalidade antes de insistir em triagem
          const faqReply = buildGeneralFaqReply(flags, n);
          if (faqReply) {
            replies.push(...faqReply);
            await botSay(replies);
            state.isProcessing = false;
            return;
          }

          if (flags.asksPrices || flags.asksAvailability) {
            replies.push(
              pick([
                `Claro! Pra eu te passar tudo certinho, vocês vêm em família/poucas pessoas ou seria pra um *grupo ou excursão*? 😊`,
                `Te passo sim! Só me conta antes se é uma visita em família ou se você tá organizando pra um *grupo, agência ou empresa* 😊`
              ])
            );
          } else {
            replies.push(
              pick([
                `Me conta um pouquinho mais do que você precisa! 😊 Você tá pensando em vir passear com a família aqui em Campos do Jordão ou quer organizar um *grupo/excursão*?`,
                `Pode falar! Você tá querendo tirar alguma dúvida sobre o restaurante ou tá planejando vir com a família / com um grupo? 😊`
              ])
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
          const faqReply = buildGeneralFaqReply(flags, n);
          if (faqReply) {
            replies.push(...faqReply);
          } else {
            replies.push(
              pick([
                `Fica super à vontade! Pra família e visitas avulsas é só chegar direto no salão até as *15h30* pro nosso buffet no fogão à lenha 😊 Se tiver mais alguma dúvida, pode mandar!`,
                `Qualquer outra dúvida sobre o almoço, horários ou Campos do Jordão, é só me chamar aqui! Vai ser muito bom receber vocês 😊`
              ])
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

      if (parsedPay.mixedAttempt) {
        replies.push(
          `Sobre o acerto: a gente não consegue misturar os dois formatos no mesmo grupo 😊 O valor de *R$ 64* vale só quando fecha tudo num *pagamento único*; se alguém pagar separado no caixa, o grupo todo entra nos *R$ 68/adulto*. Qual fica melhor pra vocês?`
        );
      } else if (parsedPay.modality) {
        const is2027 = b.data_info && b.data_info.ano_2027_ou_posterior;
        if (!is2027) b.forma_pagamento = parsedPay.modality;
      }

      if (flags.asksCourtesyException) {
        b.hasException = true;
        if (!b.observacoes.some((o) => o.includes("exceção"))) {
          b.observacoes.push(`Pedido de exceção para gestão: "${text.slice(0, 90)}"`);
        }
        replies.push(
          `Entendo super! Pela nossa regra, a gente trabalha com *1 cortesia a cada 10 adultos pagantes* (máximo de *3* por grupo), então por aqui eu não consigo aprovar acima disso ou mudar a tabela — mas já deixo anotado certinho pra nossa gerência avaliar junto com o seu pedido! 🤝`
        );
      } else if (flags.asksCourtesy) {
        const exemplo = b.adultos !== null
          ? ` No seu caso, com *${b.adultos} adultos pagantes*, vocês já têm direito a *${calcCourtesies(b.adultos)} cortesia(s)* 😊`
          : "";
        replies.push(
          `Funciona assim: a cada *10 adultos pagantes* vocês ganham *1 cortesia*, com máximo de *3 cortesias por grupo* (pra guia, motorista ou coordenador). Crianças pagam no quilo e não entram nessa conta.${exemplo}`
        );
      }

      if (flags.asksDrinksOrDessert) {
        replies.push(
          `As *bebidas e sobremesas* são cobradas à parte — as sobremesas saem a *R$ 69,90/kg* 😊`
        );
      }

      if (flags.asksChildren && !flags.asksPrices && parsedCounts.criancas === null) {
        replies.push(
          `*Crianças* pagam no quilo: *R$ 99,90/kg* (*R$ 9,99* cada 100g) — elas não entram na tarifa de adulto nem na contagem de cortesias 😊`
        );
      }

      if (flags.mentionsCityTour) {
        if (!b.observacoes.some((o) => o.includes("City Tour"))) {
          b.observacoes.push("Grupo mencionou passeio/City Tour na sequência");
        }
        replies.push(
          `Que bom que você avisou do passeio! Considera no roteiro cerca de *1 horinha* de permanência no salão (podendo levar um pouquinho mais se tiver fila entre 12h e 14h) 😊`
        );
      }

      if (parsedService === "Café da Manhã" || parsedService === "Café + Almoço") {
        replies.push(
          `Legal, anotei *${parsedService}*! Como café da manhã e combo variam conforme o dia e o grupo, vou pegar os dados com você pra nossa equipe comercial te passar a disponibilidade e o valor certinho 😊`
        );
      }

      if (flags.mentions2027 && !parsedDate) {
        replies.push(...buildGroupPricingTable(true));
        state.sentPricingTable = true;
      }

      const is2027Date = parsedDate && /\/(202[7-9]|2030)$/.test(parsedDate);
      if ((!state.sentPricingTable || flags.asksPrices) && !flags.mentions2027) {
        if (parsedService !== "Café da Manhã" && parsedService !== "Café + Almoço") {
          replies.push(...buildGroupPricingTable(Boolean(is2027Date)));
          state.sentPricingTable = true;
        }
      }

      // 6. REAL-TIME SAFE AVAILABILITY CHECK (NO PRIVILEGED DATA RETURNED)
      let checkedAvailability = false;
      const timeToCheck = parsedTime || b.horario_chegada || "";
      if (b.data_evento && (dateOrTimeChanged || flags.asksAvailability || (parsedCounts.adultos !== null && b.horario_chegada))) {
        checkedAvailability = true;
        const estPessoas = (b.adultos || 0) + (b.criancas || 0) + calcCourtesies(b.adultos || 0);
        const avail = await apiCheckAvailability(b.data_evento, timeToCheck, estPessoas);

        if (avail && avail.ok) {
          b.data_info = {
            ano_2027_ou_posterior: avail.ano_2027_ou_posterior,
            dia_semana: avail.dia_semana,
            fim_de_semana: avail.fim_de_semana
          };
          b.availability = avail;

          if (avail.ano_2027_ou_posterior) b.forma_pagamento = null;
          if (avail.bloqueio_horario_limite || avail.nivel === "lotado") b.horario_chegada = null;

          const availMsgs = buildAvailabilityFeedback(avail);
          if (availMsgs.length > 0) replies.push(...availMsgs);

          if (avail.nivel === "contencao_pico" && !b.peakHoldRequested) {
            state.expectingField = "horario_chegada";
            await botSay(replies);
            state.isProcessing = false;
            return;
          }

          if (avail.bloqueio_horario_limite || avail.nivel === "lotado") {
            state.expectingField = "horario_chegada";
            await botSay(replies);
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

      // 7. Missing checklist items
      const missing = getMissingChecklistItems();
      if (missing.length === 0) {
        if (!checkedAvailability && b.data_evento && b.horario_chegada) {
          const totalPax = (b.adultos || 0) + (b.criancas || 0) + calcCourtesies(b.adultos || 0);
          const avail = await apiCheckAvailability(b.data_evento, b.horario_chegada, totalPax);
          if (avail && avail.ok) {
            b.availability = avail;
            if ((avail.nivel === "contencao_pico" && !b.peakHoldRequested) || avail.nivel === "lotado") {
              replies.push(...buildAvailabilityFeedback(avail));
              if (avail.nivel === "lotado") b.horario_chegada = null;
              state.expectingField = "horario_chegada";
              await botSay(replies);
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

      await botSay(replies);
    } catch (err) {
      console.error(err);
      hideTypingIndicator();
      await botSay(
        `Desculpe, tive uma instabilidade momentânea por aqui. Pode tentar enviar novamente em instantes? 😊`
      );
    } finally {
      hideTypingIndicator();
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

  function toggleDrawer(forceOpen) {
    const shouldOpen = typeof forceOpen === "boolean" ? forceOpen : !el.infoDrawer.classList.contains("open");
    el.infoDrawer.classList.toggle("open", shouldOpen);
  }

  if (el.btnOpenContactInfo) el.btnOpenContactInfo.addEventListener("click", () => toggleDrawer(true));
  if (el.btnCloseDrawer) el.btnCloseDrawer.addEventListener("click", () => toggleDrawer(false));

  function toggleTheme() {
    document.body.classList.toggle("wa-dark");
    const isDark = document.body.classList.contains("wa-dark");
    localStorage.setItem("tiole_wa_theme", isDark ? "dark" : "light");
  }

  if (el.btnThemeToggle) {
    el.btnThemeToggle.addEventListener("click", toggleTheme);
  }

  // =========================================================================
  // BOOTSTRAP
  // =========================================================================
  if (localStorage.getItem("tiole_wa_theme") === "dark") {
    document.body.classList.add("wa-dark");
  }

  ensureSupabaseConfig();

  const initialWelcome = buildWelcomeMessage();
  chatHistory.push({ role: "model", text: initialWelcome.join("\n\n") });
  botSay(initialWelcome).then(() => {
    el.messageInput.focus();
  });
})();
