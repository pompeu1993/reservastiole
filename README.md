# Restaurante Rancho do Tio Lé — Atendimento WhatsApp (Reservas e Grupos)

Interface web responsiva inspirada no WhatsApp para atendimento comercial humanizado com **API do Google Gemini (`gemini-2.5-flash`)** e **Supabase** (`public.agendamentos`), protegendo integralmente informações privilegiadas e internas do restaurante.

## Arquitetura (Gemini + Supabase + Privacidade)
- **Atendimento inteligente com API do Gemini:**
  - Edge Function [`supabase/functions/chat-tiole/index.ts`](./supabase/functions/chat-tiole/index.ts) usando `gemini-2.5-flash` com **Function Calling** nativo para responder qualquer pergunta de forma natural, consultar disponibilidade e registrar reservas após confirmação do cliente.
  - Suporte também em modo local no [`server.ps1`](./server.ps1) via `/api/chat` (usando variável `GEMINI_API_KEY` ou `.env` / `gemini.local.json`, ambos no `.gitignore`).
  - Fallback automático para o motor de regras local caso a Edge Function ainda não esteja implantada.
- **Banco de dados Supabase (`dfvqawrcpdfpcosczcql`):**
  - Tabela `public.agendamentos` criada via [`supabase/migrations/20261218134500_create_agendamentos.sql`](./supabase/migrations/20261218134500_create_agendamentos.sql) com os **51 registros reais** migrados em [`supabase/seed.sql`](./supabase/seed.sql).
  - **Blindagem de privacidade ([`supabase/migrations/20261218141000_restrict_public_reads_add_availability_rpc.sql`](./supabase/migrations/20261218141000_restrict_public_reads_add_availability_rpc.sql)):**
    - Visitantes públicos (`anon`) **não** possuem `SELECT` na tabela `public.agendamentos` (impede vazamento de nomes, telefones, observações ou quantidades de reservas).
    - A verificação de disponibilidade roda via RPC `public.verificar_disponibilidade` (calculando internamente em schema `private`), retornando **apenas** disponibilidade categórica e horários livres sugeridos — zero dados privilegiados.
    - Novas solicitações são gravadas via `INSERT` controlado por RLS (`origem = 'whatsapp_ia'`, status pendente, `Prefer: return=minimal`).

## Ativar a API do Gemini (Passo Único — Chave Protegida)
> **Segurança:** nunca coloque sua `GEMINI_API_KEY` no código-fonte ou no GitHub.

### Opção A — Para funcionar no GitHub Pages e em qualquer dispositivo (Recomendado)
1. Gere sua chave gratuita em https://aistudio.google.com/apikey.
2. Cadastre o segredo no Supabase:
   - Pelo painel: **Supabase Dashboard > Edge Functions > Secrets** → adicione `GEMINI_API_KEY` com sua chave; **ou**
   - Via CLI: `npx supabase secrets set GEMINI_API_KEY=sua_chave_aqui --project-ref dfvqawrcpdfpcosczcql`
3. Implante a função `chat-tiole`:
   ```bash
   npx supabase functions deploy chat-tiole --project-ref dfvqawrcpdfpcosczcql --no-verify-jwt
   ```

### Opção B — Para testar imediatamente no computador local (`server.ps1`)
Crie um arquivo `.env` na pasta do projeto (ignorado pelo Git) com:
```env
GEMINI_API_KEY=sua_chave_aqui
```
E execute `Iniciar Atendimento Tio Le.bat` (`http://localhost:8080/`).

## Recursos
- **Visual WhatsApp Web & Mobile responsivo** (modo claro e escuro), sem menus numéricos e sem exposição da agenda interna na tela do cliente.
- **Indicador `Digitando...`** sincronizado entre a lista de conversas lateral, cabeçalho e balão (3 a 6 segundos naturais).
- **Exclusivo por texto digitado** (sem microfone/áudio e sem envio de anexos).
- **Regras comerciais completas (Campos do Jordão - SP):** triagem obrigatória (avulso vs. grupo), tabela 2026 (R$ 64 único sem misturar modalidades / R$ 68 individual), crianças R$ 99,90/kg, bebidas/sobremesas à parte (R$ 69,90/kg), 1 cortesia a cada 10 adultos pagantes (máx. 3), marmitas direcionadas para **(12) 3663-1355** / WhatsApp **(12) 99792-6587**, Café/Combo e 2027+ sob cotação comercial, chegada até 15h20 (encerramento 15h30), contenção no pico (12h00–14h00) e reembarque (`S`/`N`).
