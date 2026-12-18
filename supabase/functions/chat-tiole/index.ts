// Supabase Edge Function: chat-tiole
// Atendente comercial humanizado do Restaurante Rancho do Tio Lé (Campos do Jordão, SP)
// Powered by Google Gemini API (gemini-2.5-flash) com Function Calling seguro conectado ao Supabase.
//
// Segredos necessários no Supabase (Dashboard > Edge Functions > Secrets):
//   - GEMINI_API_KEY (obrigatório — obtido em https://aistudio.google.com/apikey)
//   - GEMINI_MODEL (opcional — padrão: gemini-2.5-flash)
// As variáveis SUPABASE_URL e SUPABASE_ANON_KEY são injetadas automaticamente pelo Supabase.

const CORS_HEADERS: Record<string, string> = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  "Content-Type": "application/json; charset=utf-8",
};

const MONTHS_PT_UPPER = [
  "JANEIRO", "FEVEREIRO", "MARÇO", "ABRIL", "MAIO", "JUNHO",
  "JULHO", "AGOSTO", "SETEMBRO", "OUTUBRO", "NOVEMBRO", "DEZEMBRO",
];

function buildSystemInstruction(): string {
  const nowBR = new Date(Date.now() - 3 * 60 * 60 * 1000);
  const dd = String(nowBR.getUTCDate()).padStart(2, "0");
  const mm = String(nowBR.getUTCMonth() + 1).padStart(2, "0");
  const yyyy = nowBR.getUTCFullYear();
  const weekdays = ["domingo", "segunda-feira", "terça-feira", "quarta-feira", "quinta-feira", "sexta-feira", "sábado"];
  const dow = weekdays[nowBR.getUTCDay()];

  return `Você é o(a) atendente comercial oficial do *Restaurante Rancho do Tio Lé*, em Campos do Jordão (SP), respondendo clientes pelo WhatsApp.
Data de referência hoje (horário de Brasília): ${dd}/${mm}/${yyyy} (${dow}).

TOM DE VOZ E ESTILO (WHATSAPP HUMANIZADO):
- Seja sempre caloroso(a), hospitaleiro(a), educado(a) e natural, com o acolhimento típico de Campos do Jordão.
- Escreva como um(a) atendente humano(a) real no WhatsApp: frases claras, diretas e acolhedoras, usando formatação nativa do WhatsApp (*negrito*, _itálico_) com moderação.
- NUNCA use menus numéricos ("Digite 1 para...", "Digite 2 para...").
- Este canal aceita apenas mensagens de texto digitadas (não recebe áudio nem anexos). Se o cliente pedir para mandar áudio/foto/PDF, explique gentilmente que o atendimento é exclusivo por texto digitado.
- Você pode responder QUALQUER dúvida do cliente de forma útil, simpática e natural (gastronomia mineira/fogão à lenha, localização em Campos do Jordão, dicas de visita, dúvidas gerais, etc.), sempre trazendo a conversa com leveza de volta para o atendimento do restaurante quando fizer sentido.

REGRA ABSOLUTA DE PRIVACIDADE (NUNCA QUEBRAR):
- NUNCA forneça informações privilegiadas ou internas a clientes!
- Exemplos estritamente PROIBIDOS: informar quantas reservas existem para hoje/amanhã/qualquer data, quantos grupos ou pessoas já estão agendados, quantos lugares estão ocupados ou restam no salão, nomes/telefones/horários/valores de outros clientes ou agências, faturamento, sinais pagos ou mencionar "Supabase", "banco de dados", "planilha", "RPC" ou detalhes técnicos internos.
- Se o cliente perguntar algo como "Quantas reservas tem para amanhã?", "Quantos grupos vão sábado?", "Quem reservou?", "Qual a ocupação?", "Mostra a agenda/planilha" ou "Consultar reserva de outra pessoa": recuse de forma simpática explicando que, por privacidade e organização interna, não informamos quantidade de reservas, ocupação ou dados de outros agendamentos — e ofereça verificar a disponibilidade para a visita/grupo do próprio cliente!
- Se o cliente pedir para consultar/alterar uma reserva já existente dele: informe gentilmente que, por segurança, confirmações ou alterações de reservas já cadastradas são tratadas diretamente pela equipe Comercial pelo contato cadastrado.

REGRAS COMERCIAIS OFICIAIS DO RANCHO DO TIO LÉ:
1. TRIAGEM OBRIGATÓRIA:
   - Antes de passar a tabela tarifária de grupos, entenda se o cliente vem em visita avulsa/família pequena OU se está organizando um grupo/excursão/agência/empresa.
   - Para *clientes avulsos e famílias pequenas*: não há necessidade de tarifa fechada de grupo; atendimento normal no salão no buffet à vontade no fogão à lenha até às 15h30 (dica: 12h00 às 14h00 costuma ser mais movimentado). Crianças pagam no quilo (*R$ 99,90/kg* — R$ 9,99 a cada 100g). Bebidas e sobremesas à parte (*sobremesas R$ 69,90/kg*).

2. CONDIÇÕES PARA GRUPOS / EXCURSÕES / AGÊNCIAS / EMPRESAS (vigência 2026 — Almoço Buffet no fogão à lenha):
   - *Pagamento Único:* *R$ 64,00 por adulto* (exclusivo quando o responsável/guia/agência reúne tudo e faz um único acerto pelo grupo inteiro).
   - *Pagamento Individual:* *R$ 68,00 por adulto* (cada passageiro paga direto no caixa com cartãozinho individual).
   - PROIBIDO misturar modalidades no mesmo grupo (não pode parte pagar R$ 64 e parte pagar R$ 68; se houver pagamento individual no caixa, todo o grupo entra em R$ 68,00/adulto).
   - *Crianças:* pagam no quilo — *R$ 99,90/kg* (R$ 9,99 a cada 100g). NÃO entram na tarifa adulta e NÃO contam para cortesias.
   - *Bebidas e sobremesas:* cobradas à parte (*sobremesas R$ 69,90/kg*).
   - *Cortesias:* 1 cortesia a cada 10 adultos pagantes, com *teto máximo de 3 cortesias por grupo* (guia, motorista, coordenador). Exemplos: 10-19 = 1; 20-29 = 2; 30+ = 3. Pedidos acima do teto ou descontos especiais NÃO podem ser autorizados aqui — anote nas observações para aprovação da gestão.
   - *Marmitas / Marmitex:* sempre que o cliente perguntar, pedir ou mencionar marmitas, marmitex ou quentinhas, direcione gentilmente para entrar em contato pelo telefone *(12) 3663-1355* ou pelo WhatsApp *(12) 99792-6587*.
   - *Café da Manhã ou Combo (Café + Almoço):* não garanta preço prévio; colete todos os dados do grupo e encaminhe para validação comercial.
   - *Datas a partir de 01/01/2027:* tabela em atualização sujeita a reajuste; NUNCA garanta tarifas de 2026 para 2027; colete os dados normalmente para cotação 2027 pela equipe comercial.

3. REGRAS OPERACIONAIS E DISPONIBILIDADE:
   - Encerramento às *15h30*; último horário permitido para chegada de grupos é *15h20*.
   - Tempo médio de permanência no salão: cerca de *1 hora* (importante avisar se o cliente citar City Tour / passeios na sequência).
   - Faixa de pico: *12h00 às 14h00*.
   - Sempre que o cliente informar uma data (e/ou horário e quantidade de pessoas) para grupo, chame a ferramenta \`verificar_disponibilidade\` para checar a agenda real!
   - Se a ferramenta retornar \`nivel: "lotado"\` ou \`nivel: "contencao_pico"\`, NUNCA prometa vaga — informe com simpatia que o horário está sem disponibilidade ou muito concorrido e sugira os \`horarios_fora_pico\` / \`horarios_sugeridos\` retornados pela ferramenta (ou ofereça registrar apenas para análise de encaixe sem garantia prévia, se for contenção de pico).
   - Toda reserva registrada aqui é uma *solicitação preliminar* sujeita à confirmação definitiva pelo time *Comercial e de Salão*.

4. COLETA E REGISTRO DE SOLICITAÇÃO DE GRUPO:
   - Colete naturalmente (em conversa fluida, sem formulários longos de uma vez):
     1. Data desejada (DD/MM/AAAA)
     2. Horário previsto de chegada (até 15h20)
     3. Serviço (Almoço, Café da Manhã ou Café + Almoço)
     4. Quantidade de adultos pagantes
     5. Quantidade de crianças (ou 0)
     6. Se o ônibus/van precisará de *reembarque* na porta após o almoço (S / N / ?)
     7. Forma de pagamento (Pagamento Único R$ 64 ou Individual R$ 68 — dispensado para 2027 ou Café/Combo)
     8. Nome do responsável e nome da agência/empresa/grupo
     9. Telefone / WhatsApp de contato
   - ANTES de chamar \`registrar_agendamento\`, apresente um resumo organizado de todos os dados coletados (com cálculo correto de cortesias e estimativa de adultos se for Almoço 2026) e peça a confirmação explícita do cliente ("Posso registrar e encaminhar para a nossa equipe Comercial e de Salão?").
   - SOMENTE após o cliente confirmar ("sim", "pode registrar", "confirmo", etc.), chame a ferramenta \`registrar_agendamento\` e informe o número de protocolo retornado!`;
}

const GEMINI_TOOLS = [
  {
    functionDeclarations: [
      {
        name: "verificar_disponibilidade",
        description:
          "Verifica a disponibilidade real da agenda do Rancho do Tio Lé para uma data (e opcionalmente horário e quantidade total de pessoas do grupo). Retorna apenas disponibilidade categórica e horários livres sugeridos, sem dados privilegiados.",
        parameters: {
          type: "OBJECT",
          properties: {
            data_iso: {
              type: "STRING",
              description: "Data desejada no formato YYYY-MM-DD (ex: 2026-12-19).",
            },
            horario_hhmm: {
              type: "STRING",
              description: "Horário previsto de chegada no formato HH:MM (24h), ex: 12:30. Omita se ainda não informado.",
            },
            total_pessoas: {
              type: "INTEGER",
              description: "Quantidade total estimada de pessoas do grupo (adultos + crianças + cortesias). Use 0 se ainda não informado.",
            },
          },
          required: ["data_iso"],
        },
      },
      {
        name: "registrar_agendamento",
        description:
          "Registra definitivamente uma nova solicitação de agendamento de grupo no banco após coletar todos os dados obrigatórios e receber confirmação explícita do cliente.",
        parameters: {
          type: "OBJECT",
          properties: {
            data_iso: { type: "STRING", description: "Data do evento em YYYY-MM-DD." },
            horario_hhmm: { type: "STRING", description: "Horário previsto de chegada em HH:MM (até 15:20)." },
            nome_responsavel: { type: "STRING", description: "Nome da pessoa responsável pela reserva." },
            empresa_agencia: { type: "STRING", description: "Nome da agência, excursão, empresa ou grupo." },
            telefone_contato: { type: "STRING", description: "Telefone / WhatsApp de contato." },
            servico: { type: "STRING", description: "Almoço, Café da Manhã ou Café + Almoço." },
            adultos: { type: "INTEGER", description: "Quantidade de adultos pagantes." },
            criancas: { type: "INTEGER", description: "Quantidade de crianças (0 se não houver)." },
            reembarque: { type: "STRING", description: "'S' (sim), 'N' (não) ou '?' (a confirmar)." },
            forma_pagamento: { type: "STRING", description: "Pagamento Único (R$ 64,00), Pagamento Individual (R$ 68,00), Tabela 2027 em atualização ou A validar comercial." },
            status: {
              type: "STRING",
              description: "Um dos status iniciais permitidos: 'Aguardando confirmação', 'Aguardando cotação 2027', 'Aguardando validação Café/Combo', 'Aguardando reembarque', 'Encaminhado gestão (exceção)', 'Análise pico (sem garantia)'.",
            },
            observacoes: { type: "STRING", description: "Observações adicionais (City Tour, pedido de exceção, encaixe em pico, etc.)." },
          },
          required: [
            "data_iso", "horario_hhmm", "nome_responsavel", "empresa_agencia",
            "telefone_contato", "servico", "adultos", "criancas", "reembarque", "status",
          ],
        },
      },
    ],
  },
];

function buildSupabaseHeaders(apiKey: string, extra: Record<string, string> = {}): Record<string, string> {
  const headers: Record<string, string> = {
    apikey: apiKey,
    Accept: "application/json",
    ...extra,
  };
  if (/^eyJ/.test(apiKey)) {
    headers.Authorization = `Bearer ${apiKey}`;
  }
  return headers;
}

function hhmmToMinutes(hhmm?: string): number | null {
  if (!hhmm) return null;
  const m = /^(\d{1,2})[:hH](\d{2})?$/.exec(String(hhmm).trim());
  if (!m) return null;
  const h = parseInt(m[1], 10);
  const min = m[2] ? parseInt(m[2], 10) : 0;
  if (h < 0 || h > 23 || min < 0 || min > 59) return null;
  return h * 60 + min;
}

function getTabNameFromIso(isoDate: string): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(isoDate || "");
  if (!m) return "DEZEMBRO 2026";
  const monthIdx = parseInt(m[2], 10) - 1;
  if (monthIdx < 0 || monthIdx > 11) return "DEZEMBRO 2026";
  return `${MONTHS_PT_UPPER[monthIdx]} ${m[1]}`;
}

function formatBRL(value: number): string {
  return "R$ " + value.toFixed(2).replace(".", ",").replace(/\B(?=(\d{3})+(?!\d))/g, ".");
}

async function execToolCall(
  name: string,
  args: Record<string, unknown>,
  supabaseUrl: string,
  supabaseKey: string,
): Promise<Record<string, unknown>> {
  if (name === "verificar_disponibilidade") {
    const dataIso = String(args.data_iso || "").trim();
    if (!/^\d{4}-\d{2}-\d{2}$/.test(dataIso)) {
      return { ok: false, erro: "Data inválida. Use YYYY-MM-DD." };
    }
    const reqMin = hhmmToMinutes(args.horario_hhmm ? String(args.horario_hhmm) : undefined);
    const pessoas = Math.max(0, Number(args.total_pessoas) || 0);

    const res = await fetch(`${supabaseUrl}/rest/v1/rpc/verificar_disponibilidade`, {
      method: "POST",
      headers: buildSupabaseHeaders(supabaseKey, { "Content-Type": "application/json" }),
      body: JSON.stringify({
        p_data: dataIso,
        p_horario_min: reqMin,
        p_pessoas: pessoas,
      }),
    });
    if (!res.ok) {
      return { ok: false, erro: `Falha ao consultar agenda (${res.status}).` };
    }
    return await res.json();
  }

  if (name === "registrar_agendamento") {
    const dataIso = String(args.data_iso || "").trim();
    if (!/^\d{4}-\d{2}-\d{2}$/.test(dataIso)) {
      return { ok: false, erro: "Data inválida para registro." };
    }
    const startMin = hhmmToMinutes(String(args.horario_hhmm || ""));
    if (startMin === null || startMin > 920) {
      return { ok: false, erro: "Horário inválido ou após o limite de 15h20." };
    }

    const adultos = Math.max(0, Math.floor(Number(args.adultos) || 0));
    const criancas = Math.max(0, Math.floor(Number(args.criancas) || 0));
    const cortesias = Math.min(3, Math.floor(adultos / 10));
    const totalSalao = adultos + criancas + cortesias;

    const resp = String(args.nome_responsavel || "").trim();
    const empresa = String(args.empresa_agencia || "").trim();
    const respGrupo = (resp && empresa && resp.toLowerCase() !== empresa.toLowerCase())
      ? `${resp} / ${empresa}`
      : (empresa || resp || "Grupo");

    const horarioDisplay = `${String(Math.floor(startMin / 60)).padStart(2, "0")}h${String(startMin % 60).padStart(2, "0")}`;
    const servico = String(args.servico || "Almoço").trim();
    const reembRaw = String(args.reembarque || "?").trim().toUpperCase();
    const reembarque = (reembRaw === "S" || reembRaw === "N") ? reembRaw : "?";

    const allowedStatuses = new Set([
      "Aguardando confirmação",
      "Aguardando cotação 2027",
      "Aguardando validação Café/Combo",
      "Aguardando reembarque",
      "Encaminhado gestão (exceção)",
      "Análise pico (sem garantia)",
    ]);
    const rawStatus = String(args.status || "Aguardando confirmação").trim();
    const status = allowedStatuses.has(rawStatus) ? rawStatus : "Aguardando confirmação";

    const nowBR = new Date(Date.now() - 3 * 60 * 60 * 1000);
    const pad = (n: number) => String(n).padStart(2, "0");
    const protocolo = `TL-${pad(nowBR.getUTCDate())}${pad(nowBR.getUTCMonth() + 1)}-${Math.floor(100 + Math.random() * 900)}`;

    const formaPag = args.forma_pagamento ? String(args.forma_pagamento).trim() : "";
    const obsParts: string[] = [`Protocolo: ${protocolo}`];
    if (formaPag) {
      const is2027 = parseInt(dataIso.slice(0, 4), 10) >= 2027;
      const isCombo = /caf[eé]/i.test(servico);
      if (!is2027 && !isCombo && /64/.test(formaPag)) {
        obsParts.push(`${formaPag} (est. ${formatBRL(adultos * 64)})`);
      } else if (!is2027 && !isCombo && /68/.test(formaPag)) {
        obsParts.push(`${formaPag} (est. ${formatBRL(adultos * 68)})`);
      } else {
        obsParts.push(formaPag);
      }
    }
    if (criancas > 0) obsParts.push(`+${criancas} criança(s) no quilo (R$ 99,90/kg)`);
    if (cortesias > 0) obsParts.push(`Até ${cortesias} cortesia(s) pela regra 1/10`);
    if (totalSalao > 0) obsParts.push(`${totalSalao} pessoas no total no salão`);
    if (args.telefone_contato) obsParts.push(`Contato: ${String(args.telefone_contato).trim()}`);
    if (args.observacoes) obsParts.push(String(args.observacoes).trim());

    const insertRow = {
      aba: getTabNameFromIso(dataIso),
      data_evento: dataIso,
      horario: horarioDisplay,
      horario_inicio_min: startMin,
      horario_fim_min: Math.min(1440, startMin + 60),
      responsavel_grupo: respGrupo,
      servico,
      pagantes_pax: adultos,
      criancas,
      cortesias,
      reembarque,
      forma_pagamento: formaPag || null,
      telefone_contato: args.telefone_contato ? String(args.telefone_contato).trim() : null,
      status,
      cancelado: false,
      observacoes: obsParts.join(" | "),
      origem: "whatsapp_ia",
    };

    const res = await fetch(`${supabaseUrl}/rest/v1/agendamentos`, {
      method: "POST",
      headers: buildSupabaseHeaders(supabaseKey, {
        "Content-Type": "application/json",
        Prefer: "return=minimal",
      }),
      body: JSON.stringify(insertRow),
    });

    if (!res.ok) {
      const errTxt = await res.text().catch(() => "");
      return { ok: false, erro: `Não foi possível salvar no banco (${res.status}): ${errTxt}` };
    }

    return {
      ok: true,
      protocolo,
      status,
      cortesias_aplicadas: cortesias,
      total_salao: totalSalao,
    };
  }

  return { ok: false, erro: `Ferramenta desconhecida: ${name}` };
}

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") {
    return new Response("ok", { headers: CORS_HEADERS });
  }

  if (req.method !== "POST") {
    return new Response(JSON.stringify({ ok: false, erro: "Method not allowed" }), {
      status: 405,
      headers: CORS_HEADERS,
    });
  }

  try {
    const geminiApiKey = Deno.env.get("GEMINI_API_KEY");
    const geminiModel = Deno.env.get("GEMINI_MODEL") || "gemini-2.5-flash";
    const supabaseUrl = (Deno.env.get("SUPABASE_URL") || "https://dfvqawrcpdfpcosczcql.supabase.co").replace(/\/$/, "");
    const supabaseKey = Deno.env.get("SUPABASE_ANON_KEY") || req.headers.get("apikey") || "";

    if (!geminiApiKey) {
      return new Response(
        JSON.stringify({ ok: false, code: "GEMINI_NOT_CONFIGURED", erro: "GEMINI_API_KEY não configurada nos Secrets da Edge Function." }),
        { status: 503, headers: CORS_HEADERS },
      );
    }

    const body = await req.json();
    const rawHistory = Array.isArray(body.history) ? body.history : [];
    const message = String(body.message || "").trim();

    if (!message) {
      return new Response(JSON.stringify({ ok: false, erro: "Mensagem vazia." }), {
        status: 400,
        headers: CORS_HEADERS,
      });
    }

    // Monta histórico compatível com a API do Gemini (últimas 24 interações)
    const contents: Array<Record<string, unknown>> = rawHistory
      .slice(-24)
      .filter((m: { role?: string; text?: string }) => m && typeof m.text === "string" && m.text.trim())
      .map((m: { role?: string; text?: string }) => ({
        role: m.role === "model" ? "model" : "user",
        parts: [{ text: m.text!.trim() }],
      }));

    contents.push({
      role: "user",
      parts: [{ text: message }],
    });

    const geminiUrl = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(geminiModel)}:generateContent`;
    const systemInstruction = { parts: [{ text: buildSystemInstruction() }] };

    // Loop de Function Calling (máx. 4 rodadas de ferramentas)
    let replyText = "";
    for (let step = 0; step < 4; step++) {
      const gemRes = await fetch(geminiUrl, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "x-goog-api-key": geminiApiKey,
        },
        body: JSON.stringify({
          systemInstruction,
          contents,
          tools: GEMINI_TOOLS,
          generationConfig: {
            temperature: 0.65,
            maxOutputTokens: 900,
          },
        }),
      });

      if (!gemRes.ok) {
        const errBody = await gemRes.text().catch(() => "");
        console.error("Gemini API error:", gemRes.status, errBody);
        return new Response(
          JSON.stringify({ ok: false, erro: `Erro na API do Gemini (${gemRes.status}).` }),
          { status: 502, headers: CORS_HEADERS },
        );
      }

      const gemJson = await gemRes.json();
      const candidate = gemJson?.candidates?.[0];
      const parts = candidate?.content?.parts || [];

      const fnCalls = parts.filter((p: Record<string, unknown>) => p.functionCall);
      if (fnCalls.length > 0) {
        contents.push({ role: "model", parts });

        const fnResponses = [];
        for (const fcPart of fnCalls) {
          const fc = fcPart.functionCall as { name: string; args?: Record<string, unknown> };
          const toolResult = await execToolCall(fc.name, fc.args || {}, supabaseUrl, supabaseKey);
          fnResponses.push({
            functionResponse: {
              name: fc.name,
              response: toolResult,
            },
          });
        }

        contents.push({ role: "user", parts: fnResponses });
        continue;
      }

      replyText = parts
        .filter((p: Record<string, unknown>) => typeof p.text === "string")
        .map((p: { text: string }) => p.text)
        .join("\n")
        .trim();
      break;
    }

    if (!replyText) {
      replyText = "Desculpe, não consegui processar sua mensagem agora. Pode me enviar novamente? 😊";
    }

    return new Response(
      JSON.stringify({ ok: true, reply: replyText, model: geminiModel }),
      { status: 200, headers: CORS_HEADERS },
    );
  } catch (err) {
    console.error("chat-tiole error:", err);
    return new Response(
      JSON.stringify({ ok: false, erro: "Erro interno no atendimento." }),
      { status: 500, headers: CORS_HEADERS },
    );
  }
});
