# Restaurante Rancho do Tio Lé — Atendimento WhatsApp (Reservas e Grupos)

Interface web responsiva inspirada no WhatsApp para atendimento comercial humanizado, triagem de clientes avulsos/grupos, **consulta e leitura ao vivo de agendamentos e reservas direto no Google Sheets** e registro de novas solicitações.

## Planilha Oficial Conectada (Google Sheets)
- **Planilha:** [Contingência Agendamentos - Rancho do Tio Lé](https://docs.google.com/spreadsheets/d/1gEt3r2IqUG9jXX9daJzIub0whu9hVv0dWnLIWJnz810/edit?usp=sharing)
- **Leitura automática de todas as abas:** descobre dinamicamente todas as abas mensais da planilha (`DEZEMBRO 2026`, `JANEIRO 2027`, `MARÇO 2027`, `JULHO 2027` e qualquer nova aba criada futuramente).
- **Colunas lidas diretamente da planilha:** `Data`, `Horário`, `Responsável / Grupo`, `Serviço`, `Pagantes (Pax)`, `Reembarque`, `Status` e `Observações`.

## Recursos
- **Visual WhatsApp Web & Mobile responsivo** (modo claro e escuro) com foto de perfil oficial do Restaurante Rancho do Tio Lé.
- **Exclusivo por texto digitado** (sem microfone/áudio e sem envio de anexos).
- **Atendimento humanizado sem menus numéricos**, com indicador `digitando...` variando naturalmente entre **3 e 6 segundos**.
- **Consultas ao vivo direto pelo chat e pelo painel lateral:**
  - Consulte a disponibilidade de qualquer data/horário diretamente contra as reservas da planilha Google Sheets (incluindo faixas de horário como `11h às 12h`, `11h30 às 12h00`, `19h às 23h`, alertas de grupos sem horário definido, pax pendente e reembarque).
  - Consulte reservas específicas no chat (ex.: *"consultar reserva da Fernanda"*, *"quais reservas tem dia 20/12"*, *"ver agenda de janeiro 2027"*).
  - Filtre por aba mensal e pesquise por data, grupo, responsável ou status no painel **Dados do contato**.
- **Regras comerciais completas (Campos do Jordão - SP):**
  - Triagem obrigatória (família/avulso vs. grupo/excursão/agência/empresa).
  - Tabela 2026 para grupos: Pagamento Único (**R$ 64,00/adulto**, sem misturar modalidades) e Pagamento Individual (**R$ 68,00/adulto**).
  - Crianças no quilo (**R$ 99,90/kg** — R$ 9,99/100g), fora da base de cortesias.
  - Bebidas e sobremesas à parte (**R$ 69,90/kg**).
  - Café da Manhã / Combos e Virada de Ano (2027+) encaminhados para cotação comercial sem garantia prévia de tarifa.
  - Cortesias: 1 a cada 10 adultos pagantes (teto máximo de 3 cortesias).
  - Operação: capacidade total de **250 lugares**, permanência média de **1 hora**, horário limite de chegada **15h20** (fechamento às 15h30), controle de **reembarque** (`S`/`N`) e contenção na faixa de pico (**12h00–14h00**).

## Como Executar
- **Modo local (Windows):** execute `Iniciar Atendimento Tio Le.bat` (servidor PowerShell nativo em `http://localhost:8080/`) com APIs `/api/agendamentos`, `/api/disponibilidade`, `/api/consultar` e `/api/csv` conectadas ao vivo ao Google Sheets.
- **Modo estático (GitHub Pages):** funciona diretamente no navegador lendo todas as abas do Google Sheets em tempo real (sem necessidade de backend).

## Ativar Gravação Automática de Novas Reservas no Google Sheets (Opcional)
A consulta e leitura da planilha funcionam imediatamente sem nenhuma configuração extra. Para que novas solicitações confirmadas no chat também sejam **gravadas automaticamente** na aba do mês correspondente dentro do Google Sheets:
1. Abra a planilha no Google Sheets e vá em **Extensões > Apps Script**.
2. Cole o conteúdo do arquivo [`google-apps-script.gs`](./google-apps-script.gs) e salve.
3. Clique em **Implantar > Nova implantação > App da Web** (*Executar como: Eu* / *Quem pode acessar: Qualquer pessoa*).
4. Copie a URL `/exec` gerada e cole em `sheets-config.json` (campo `appsScriptUrl`) ou direto no painel lateral **Dados do contato > Configurar gravação automática (Apps Script)**.
5. Enquanto o Apps Script não estiver ativado, novos agendamentos ficam visíveis na fila local do painel com o botão **Copiar linha p/ Sheets** (pronto para colar com `Ctrl+V` nas 8 colunas da planilha).
