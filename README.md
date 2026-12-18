# Restaurante Rancho do Tio Lé — Atendimento WhatsApp (Reservas e Grupos)

Interface web responsiva inspirada no WhatsApp para atendimento comercial humanizado, triagem de clientes avulsos/grupos e **consulta, leitura e gravação automática de agendamentos diretamente no Supabase** (`public.agendamentos`).

## Banco de Dados Oficial (Supabase)
- **Projeto:** `dfvqawrcpdfpcosczcql` (`https://dfvqawrcpdfpcosczcql.supabase.co`)
- **Tabela:** `public.agendamentos` (criada via [`supabase/migrations/20261218134500_create_agendamentos.sql`](./supabase/migrations/20261218134500_create_agendamentos.sql))
- **Carga inicial migrada da planilha Google Sheets:** 51 registros reais das 4 abas (`DEZEMBRO 2026`, `JANEIRO 2027`, `MARÇO 2027`, `JULHO 2027`), versionada em [`supabase/seed.sql`](./supabase/seed.sql).
- **Segurança (RLS):** Row Level Security habilitado com leitura pública (`SELECT`) e inserção controlada (`INSERT`) apenas para novas solicitações com `origem = 'whatsapp_ia'` e status inicial pendente. Alterações (`UPDATE`) e exclusões (`DELETE`) são bloqueadas para a chave pública (`anon`).

## Configuração da Chave Pública (`publishableKey`)
Em [`supabase-config.json`](./supabase-config.json), configure a chave pública **Publishable key** (`sb_publishable_...`) do projeto (disponível em *Supabase Dashboard > Project Settings > API Keys*) — ou cole diretamente no painel **Dados do contato > Conexão Supabase** na interface.

> **Segurança:** nunca utilize chaves `sb_secret_...`, `service_role` ou tokens `sbp_...` no frontend ou em `supabase-config.json`.

## Recursos
- **Visual WhatsApp Web & Mobile responsivo** (modo claro e escuro) com foto de perfil oficial do Restaurante Rancho do Tio Lé.
- **Exclusivo por texto digitado** (sem microfone/áudio e sem envio de anexos).
- **Atendimento humanizado sem menus numéricos**, com indicador `digitando...` variando naturalmente entre **3 e 6 segundos**.
- **Consultas e inserções automáticas no Supabase:**
  - Verifica disponibilidade em tempo real por janela de 1 hora (suportando faixas como `11h às 12h`, `11h30 às 12h00`, `19h às 23h`, alertas de grupos sem horário definido, pax pendente e reembarque).
  - Permite consultar reservas diretamente no chat (ex.: *"consultar reserva da Fernanda"*, *"quais reservas tem dia 20/12"*, *"ver agenda de janeiro 2027"*).
  - Grava novas solicitações automaticamente na tabela `public.agendamentos` ao confirmar no chat.
  - Painel **Dados do contato** com abas por mês, busca em tempo real, link direto para o Supabase e exportação CSV.
- **Regras comerciais completas (Campos do Jordão - SP):**
  - Triagem obrigatória (família/avulso vs. grupo/excursão/agência/empresa).
  - Tabela 2026 para grupos: Pagamento Único (**R$ 64,00/adulto**, sem misturar modalidades) e Pagamento Individual (**R$ 68,00/adulto**).
  - Crianças no quilo (**R$ 99,90/kg** — R$ 9,99/100g), fora da base de cortesias.
  - Bebidas e sobremesas à parte (**R$ 69,90/kg**).
  - Café da Manhã / Combos e Virada de Ano (2027+) encaminhados para cotação comercial sem garantia prévia de tarifa.
  - Cortesias: 1 a cada 10 adultos pagantes (teto máximo de 3 cortesias).
  - Operação: capacidade total de **250 lugares**, permanência média de **1 hora**, horário limite de chegada **15h20** (fechamento às 15h30), controle de **reembarque** (`S`/`N`) e contenção na faixa de pico (**12h00–14h00**).

## Como Executar
- **Modo local (Windows):** execute `Iniciar Atendimento Tio Le.bat` (servidor PowerShell nativo em `http://localhost:8080/`) com APIs `/api/agendamentos`, `/api/disponibilidade`, `/api/consultar`, `/api/config` e `/api/csv` integradas ao Supabase.
- **Modo estático (GitHub Pages):** comunica-se diretamente do navegador com a Data API REST do Supabase (`https://dfvqawrcpdfpcosczcql.supabase.co/rest/v1/agendamentos`).
