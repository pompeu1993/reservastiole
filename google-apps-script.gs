/**
 * Google Apps Script — Conector de Gravação Direta na Planilha do Rancho do Tio Lé
 * Planilha: https://docs.google.com/spreadsheets/d/1gEt3r2IqUG9jXX9daJzIub0whu9hVv0dWnLIWJnz810/edit?usp=sharing
 *
 * COMO ATIVAR A GRAVAÇÃO AUTOMÁTICA NA PLANILHA:
 * 1. Abra a planilha no Google Sheets.
 * 2. Vá em: Extensões > Apps Script.
 * 3. Cole todo este código no editor e salve.
 * 4. Clique em: Implantar > Nova implantação > Tipo: App da Web.
 *    - Executar como: Eu (sua conta Google com permissão de edição)
 *    - Quem pode acessar: Qualquer pessoa
 * 5. Copie a URL do App da Web gerada (termina em /exec).
 * 6. Cole essa URL em "sheets-config.json" (campo "appsScriptUrl") OU no painel
 *    "Dados do contato > Gravação direta no Google Sheets" dentro do chat.
 */

const SPREADSHEET_ID = "1gEt3r2IqUG9jXX9daJzIub0whu9hVv0dWnLIWJnz810";

const HEADERS = [
  "Data",
  "Horário",
  "Responsável / Grupo",
  "Serviço",
  "Pagantes (Pax)",
  "Reembarque",
  "Status",
  "Observações"
];

const MONTHS_PT = [
  "JANEIRO", "FEVEREIRO", "MARÇO", "ABRIL", "MAIO", "JUNHO",
  "JULHO", "AGOSTO", "SETEMBRO", "OUTUBRO", "NOVEMBRO", "DEZEMBRO"
];

function jsonResponse(payload) {
  return ContentService
    .createTextOutput(JSON.stringify(payload))
    .setMimeType(ContentService.MimeType.JSON);
}

function getTabNameForDate(dateBR) {
  const m = /^(\d{2})\/(\d{2})\/(\d{4})$/.exec(String(dateBR || "").trim());
  if (!m) return "DEZEMBRO 2026";
  const monthIdx = parseInt(m[2], 10) - 1;
  const year = m[3];
  if (monthIdx < 0 || monthIdx > 11) return "DEZEMBRO 2026";
  return MONTHS_PT[monthIdx] + " " + year;
}

function doGet() {
  const ss = SpreadsheetApp.openById(SPREADSHEET_ID);
  const tabs = ss.getSheets().map(function (sh) {
    return { name: sh.getName(), gid: String(sh.getSheetId()) };
  });
  return jsonResponse({
    ok: true,
    spreadsheet: ss.getName(),
    tabs: tabs
  });
}

function doPost(e) {
  try {
    const raw = (e && e.postData && e.postData.contents) ? e.postData.contents : "{}";
    const data = JSON.parse(raw);

    const ss = SpreadsheetApp.openById(SPREADSHEET_ID);
    const targetTabName = data.aba || getTabNameForDate(data.data || data.data_evento);

    let sheet = ss.getSheetByName(targetTabName);
    if (!sheet) {
      sheet = ss.insertSheet(targetTabName);
      sheet.appendRow(HEADERS);
      sheet.getRange(1, 1, 1, HEADERS.length).setFontWeight("bold");
    }

    const paxRaw = data.pagantes !== undefined ? data.pagantes : data.adultos;
    const paxVal = (paxRaw === "" || paxRaw === null || paxRaw === undefined || paxRaw === "?")
      ? "?"
      : Number(paxRaw);

    const rowValues = [
      String(data.data || data.data_evento || "").trim(),
      String(data.horario || data.horario_chegada || "?").trim(),
      String(data.responsavel_grupo || "").trim(),
      String(data.servico || "Almoço").trim(),
      isNaN(paxVal) ? "?" : paxVal,
      String(data.reembarque || "?").trim(),
      String(data.status || "Aguardando confirmação").trim(),
      String(data.observacoes || "").trim()
    ];

    // Se existir linha "Total" no rodapé da aba, insere imediatamente acima dela
    // para manter intactas as fórmulas de soma/contagem da planilha.
    const lastRow = sheet.getLastRow();
    let insertedRow = lastRow + 1;

    if (lastRow >= 2) {
      const colA = sheet.getRange(1, 1, lastRow, 1).getDisplayValues();
      for (let r = lastRow; r >= 2; r--) {
        const label = String(colA[r - 1][0] || "").trim().toLowerCase();
        if (label === "total" || label.indexOf("total") === 0) {
          sheet.insertRowBefore(r);
          sheet.getRange(r, 1, 1, rowValues.length).setValues([rowValues]);
          insertedRow = r;
          return jsonResponse({
            ok: true,
            aba: targetTabName,
            linha: insertedRow,
            registro: {
              Data: rowValues[0],
              Horario: rowValues[1],
              Responsavel_Grupo: rowValues[2],
              Servico: rowValues[3],
              Pagantes_Pax: String(rowValues[4]),
              Reembarque: rowValues[5],
              Status: rowValues[6],
              Observacoes: rowValues[7]
            }
          });
        }
      }
    }

    sheet.appendRow(rowValues);
    insertedRow = sheet.getLastRow();

    return jsonResponse({
      ok: true,
      aba: targetTabName,
      linha: insertedRow,
      registro: {
        Data: rowValues[0],
        Horario: rowValues[1],
        Responsavel_Grupo: rowValues[2],
        Servico: rowValues[3],
        Pagantes_Pax: String(rowValues[4]),
        Reembarque: rowValues[5],
        Status: rowValues[6],
        Observacoes: rowValues[7]
      }
    });
  } catch (err) {
    return jsonResponse({
      ok: false,
      erro: String(err && err.message ? err.message : err)
    });
  }
}
