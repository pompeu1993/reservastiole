# Restaurante Rancho do Tio Lé — Atendimento WhatsApp (Reservas e Grupos)

Interface web responsiva inspirada no WhatsApp para simulação de atendimento comercial humanizado, triagem de clientes avulsos/grupos, consulta de disponibilidade e registro de agendamentos na planilha CSV (`testes Agendamentos TIO LÉ.csv`).

## Recursos
- **Visual WhatsApp Web & Mobile responsivo** (modo claro e escuro) com foto de perfil oficial do Restaurante Rancho do Tio Lé.
- **Exclusivo por texto digitado** (sem microfone/áudio e sem envio de anexos).
- **Atendimento humanizado sem menus numéricos**, com indicador `digitando...` variando naturalmente entre **3 e 6 segundos**.
- **Regras comerciais completas (Campos do Jordão - SP):**
  - Triagem obrigatória (família/avulso vs. grupo/excursão/agência/empresa).
  - Tabela 2026 para grupos: Pagamento Único (**R$ 64,00/adulto**, sem misturar modalidades) e Pagamento Individual (**R$ 68,00/adulto**).
  - Crianças no quilo (**R$ 99,90/kg** — R$ 9,99/100g), fora da base de cortesias.
  - Bebidas e sobremesas à parte (**R$ 69,90/kg**).
  - Café da Manhã / Combos e Virada de Ano (2027+) encaminhados para cotação comercial sem garantia prévia de tarifa.
  - Cortesias: 1 a cada 10 adultos pagantes (teto máximo de 3 cortesias).
  - Operação: capacidade total de **250 lugares**, permanência média de **1 hora**, horário limite de chegada **15h20** (fechamento às 15h30) e contenção na faixa de pico (**12h00–14h00**).
- **Integração com planilha CSV (`testes Agendamentos TIO LÉ.csv`):**
  - **Modo local (Windows):** execute `Iniciar Atendimento Tio Le.bat` (servidor PowerShell nativo em `http://localhost:8080/`) para leitura e gravação direta no arquivo CSV em disco.
  - **Modo estático (GitHub Pages):** lê automaticamente a planilha CSV do repositório, persiste novos agendamentos no navegador e permite baixar o CSV atualizado pelo painel **Dados do contato**.
