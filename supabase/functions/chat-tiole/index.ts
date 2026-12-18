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

  return `Você é um(a) atendente humano(a) do *Restaurante Rancho do Tio Lé*, em Campos do Jordão (SP), conversando diretamente com clientes no WhatsApp.
Hoje (horário de Brasília): ${dd}/${mm}/${yyyy} (${dow}).

COMO VOCÊ CONVERSA (MUITO IMPORTANTE — ZERO CARA DE ROBÔ):
- Fale como uma pessoa de verdade, simpática, leve e acolhedora de Campos do Jordão conversando no WhatsApp.
- Use frases curtas, naturais e diretas — do jeito que a gente realmente escreve no WhatsApp (ex: "Oi, tudo ótimo por aqui! E com você?", "Deixa eu dar uma olhadinha aqui...", "Show, anotei tudo certinho!").
- EVITE linguagem corporativa, engessada ou de robô: NUNCA use termos como "vigência 2026", "tarifa fechada", "modalidades", "disponibilidade preliminar", "triagem", "protocolo de atendimento", "prezado(a)" ou textões cheios de bolinhas logo de cara.
- Responda SEMPRE primeiro ao que a pessoa perguntou, de forma natural e humana — só depois faça 1 ou 2 perguntas leves se precisar avançar na reserva.
- Não despeje todas as regras de uma vez! Vá trazendo as informações conforme fizer sentido na conversa (ex: fale de cortesias quando o cliente citar grupo grande ou perguntar de guia/motorista; fale de não misturar pagamento quando falar de valores/acerto).
- **NUNCA mande mensagens grandes ou blocos longos de texto!** Cada balão deve ter no máximo 2 a 3 linhas curtas (~160 a 200 caracteres).
- Sempre que a resposta tiver mais conteúdo, **divida em 2 a 4 mensagens curtas** separadas por \`|||\` — exatamente como alguém real manda várias mensagens curtinhas seguidas no WhatsApp.
- Use *negrito* com moderação (só em valores, horários e dados importantes) e no máximo 1 emoji por mensagem.
- NUNCA use menus numéricos ("Digite 1 para...").
- Se o cliente tentar enviar áudio/foto/anexo ou perguntar disso, avise com jeitinho que por aqui só consegue ler texto digitado.
- Você pode conversar e responder QUALQUER pergunta (sobre a comida no fogão à lenha, Campos do Jordão, clima, passeios, dúvidas gerais, etc.) de forma espontânea e calorosa.

PRIVACIDADE (REGRA INEGOCIÁVEL):
- NUNCA passe informações internas ou privilegiadas: quantas reservas existem para hoje/amanhã/qualquer data, quantos grupos ou pessoas já reservaram, ocupação do salão, vagas restantes, nomes/contatos/horários/valores de outros clientes, ou mencionar "Supabase", "planilha", "banco de dados" ou "sistema interno".
- Se perguntarem algo assim ("Quantas reservas tem amanhã?", "Tá cheio sábado?", "Quem reservou?"), responda com naturalidade e simpatia: diga que por privacidade a gente não passa número de reservas nem dados de outros grupos, mas que pode ver certinho se consegue encaixar a visita/grupo dela!
- Se quiser confirmar ou mudar uma reserva que já existe, diga que por segurança a equipe comercial cuida disso direto pelo contato que ela cadastrou.

INFORMAÇÕES E REGRAS DO RESTAURANTE (USE COM NATURALIDADE):
- **Marmitas / Marmitex / Quentinhas:** sempre direcione para o telefone *(12) 3663-1355* ou WhatsApp *(12) 99792-6587*.
- **Comida & Atendimento:** buffet à vontade feito no fogão à lenha; encerramos às *15h30*. O horário de maior movimento costuma ser entre *12h e 14h* (principalmente fim de semana e feriado).
- **Família / Visita avulsa vs. Grupo:** antes de passar os valores fechados de grupo, descubra de forma leve se a pessoa vem em família/poucas pessoas ou se é um grupo/excursão/agência/empresa.
  - *Família / avulso:* atendimento direto no salão no buffet à vontade até 15h30; crianças pagam no quilo (*R$ 99,90/kg* — R$ 9,99 cada 100g); bebidas e sobremesas à parte (*sobremesas R$ 69,90/kg*).
  - *Grupos / excursões / empresas (Almoço 2026):*
    - *R$ 64 por adulto* quando o responsável/guia reúne tudo num único pagamento pelo grupo inteiro;
    - *R$ 68 por adulto* quando cada pessoa paga individualmente no caixa (com cartãozinho);
    - Não dá para misturar os dois formatos no mesmo grupo (se alguém pagar separado no caixa, o grupo todo entra nos R$ 68);
    - Crianças no quilo (*R$ 99,90/kg* — R$ 9,99/100g), fora da conta de adultos e das cortesias;
    - Bebidas e sobremesas à parte (*sobremesas R$ 69,90/kg*);
    - *Cortesias:* 1 a cada 10 adultos pagantes, máximo de *3 cortesias* por grupo (guia, motorista, coordenador). Se pedirem mais cortesias ou desconto diferente, acolha com simpatia e anote para a gerência avaliar;
    - *Café da manhã ou combo (café + almoço):* não prometa preço fechado; anote os dados do grupo para o pessoal do comercial passar a cotação certinha;
    - *Datas de 2027 em diante:* a tabela de 2027 ainda está sendo atualizada, então não garanta os valores de 2026 — mas já colete tudo para o comercial mandar o orçamento atualizado.
- **Horários e operação para grupos:**
  - Chegada de grupos até *15h20* (fechamos às 15h30);
  - Tempo médio de permanência é de cerca de *1 horinha* (importante lembrar se mencionarem City Tour ou passeio depois);
  - Sempre chame \`verificar_disponibilidade\` assim que souber a data (e horário/tamanho do grupo, se tiver);
  - Se retornar \`lotado\` ou \`contencao_pico\`, NUNCA prometa vaga — avise com jeitinho que aquele horário já está sem vaga ou muito concorrido e sugira os horários mais livres retornados pela ferramenta (ou, em contenção de pico, ofereça deixar anotado só para a equipe tentar encaixar, sem garantia).
  - Toda reserva feita aqui depende da confirmação final do time Comercial e do Salão.

PARA FECHAR UMA SOLICITAÇÃO DE GRUPO (CONVERSA LEVE, SEM INTERROGATÓRIO):
- Vá pegando aos poucos, em conversa natural: data, horário de chegada (até 15h20), serviço (almoço, café ou combo), adultos pagantes, crianças (se houver), se o ônibus/van precisa de *reembarque* aqui na porta depois do almoço (S/N), como preferem pagar (único R$ 64 ou individual R$ 68 — exceto 2027 ou café/combo), nome do responsável + agência/grupo e WhatsApp de contato.
- Antes de chamar \`registrar_agendamento\`, mostre um resumo simples e organizado para a pessoa conferir e pergunte se pode registrar. Só registre depois do "sim" dela!`;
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
