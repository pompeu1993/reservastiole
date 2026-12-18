param(
    [int]$Port = 8080
)

$ErrorActionPreference = 'Stop'
[Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12

$BaseDir = Split-Path -Parent $MyInvocation.MyCommand.Path
$ConfigPath = Join-Path $BaseDir "supabase-config.json"
$LocalGeminiConfigPath = Join-Path $BaseDir "gemini.local.json"
$DotEnvPath = Join-Path $BaseDir ".env"
$Utf8NoBom = New-Object System.Text.UTF8Encoding($false)

$DefaultProjectRef = "dfvqawrcpdfpcosczcql"
$DefaultSupabaseUrl = "https://dfvqawrcpdfpcosczcql.supabase.co"
$DefaultPublishableKey = "sb_publishable_Lym0vcvAT8HyL_oOBDhAvg_5oyQU1xR"
$DefaultTableName = "agendamentos"
$DefaultChatFunctionUrl = "https://dfvqawrcpdfpcosczcql.supabase.co/functions/v1/chat-tiole"

function Load-SupabaseConfig {
    $cfg = [ordered]@{
        projectRef      = $DefaultProjectRef
        supabaseUrl     = $DefaultSupabaseUrl
        publishableKey  = $DefaultPublishableKey
        tableName       = $DefaultTableName
        chatFunctionUrl = $DefaultChatFunctionUrl
    }
    if (Test-Path -LiteralPath $ConfigPath) {
        try {
            $raw = [System.IO.File]::ReadAllText($ConfigPath, [System.Text.Encoding]::UTF8)
            $parsed = $raw | ConvertFrom-Json
            if ($parsed.projectRef) { $cfg.projectRef = ([string]$parsed.projectRef).Trim() }
            if ($parsed.supabaseUrl) { $cfg.supabaseUrl = ([string]$parsed.supabaseUrl).Trim().TrimEnd("/") }
            if ($parsed.publishableKey) { $cfg.publishableKey = ([string]$parsed.publishableKey).Trim() }
            if ($parsed.tableName) { $cfg.tableName = ([string]$parsed.tableName).Trim() }
            if ($parsed.chatFunctionUrl) { $cfg.chatFunctionUrl = ([string]$parsed.chatFunctionUrl).Trim() }
        } catch {
            Write-Warning "Falha ao ler supabase-config.json: $($_.Exception.Message)"
        }
    }
    return $cfg
}

function Load-LocalGeminiConfig {
    $apiKey = if ($env:GEMINI_API_KEY) { $env:GEMINI_API_KEY.Trim() } else { "" }
    $model = if ($env:GEMINI_MODEL) { $env:GEMINI_MODEL.Trim() } else { "gemini-2.5-flash" }

    if ([string]::IsNullOrWhiteSpace($apiKey) -and (Test-Path -LiteralPath $LocalGeminiConfigPath)) {
        try {
            $g = [System.IO.File]::ReadAllText($LocalGeminiConfigPath, [System.Text.Encoding]::UTF8) | ConvertFrom-Json
            if ($g.apiKey) { $apiKey = ([string]$g.apiKey).Trim() }
            if ($g.model) { $model = ([string]$g.model).Trim() }
        } catch {}
    }

    if ([string]::IsNullOrWhiteSpace($apiKey) -and (Test-Path -LiteralPath $DotEnvPath)) {
        try {
            foreach ($line in [System.IO.File]::ReadAllLines($DotEnvPath, [System.Text.Encoding]::UTF8)) {
                if ($line -match '^\s*GEMINI_API_KEY\s*=\s*"?([^"#\r\n]+)"?') {
                    $apiKey = $Matches[1].Trim()
                } elseif ($line -match '^\s*GEMINI_MODEL\s*=\s*"?([^"#\r\n]+)"?') {
                    $model = $Matches[1].Trim()
                }
            }
        } catch {}
    }

    return @{ apiKey = $apiKey; model = $model }
}

function Build-SupabaseHeaders([string]$apiKey, $extra = @{}) {
    $headers = @{
        "apikey" = $apiKey
        "Accept" = "application/json"
    }
    if ($apiKey -match "^eyJ") {
        $headers["Authorization"] = "Bearer $apiKey"
    }
    foreach ($k in $extra.Keys) {
        $headers[$k] = $extra[$k]
    }
    return $headers
}

function Remove-Diacritics([string]$text) {
    if ([string]::IsNullOrEmpty($text)) { return "" }
    $norm = $text.Normalize([System.Text.NormalizationForm]::FormD)
    $sb = New-Object System.Text.StringBuilder
    foreach ($ch in $norm.ToCharArray()) {
        $cat = [System.Globalization.CharUnicodeInfo]::GetUnicodeCategory($ch)
        if ($cat -ne [System.Globalization.UnicodeCategory]::NonSpacingMark) {
            [void]$sb.Append($ch)
        }
    }
    return $sb.ToString().Normalize([System.Text.NormalizationForm]::FormC)
}

function Normalize-Key([string]$text) {
    return (Remove-Diacritics $text).ToLowerInvariant().Trim()
}

function Normalize-DateBR([string]$dateStr) {
    if ([string]::IsNullOrWhiteSpace($dateStr)) { return "" }
    $s = $dateStr.Trim()
    if ($s -match "^(\d{4})[-/](\d{1,2})[-/](\d{1,2})") {
        $y = [int]$Matches[1]; $mo = [int]$Matches[2]; $d = [int]$Matches[3]
        if ($d -ge 1 -and $d -le 31 -and $mo -ge 1 -and $mo -le 12) {
            return ("{0:D2}/{1:D2}/{2:D4}" -f $d, $mo, $y)
        }
    }
    if ($s -match "^(\d{1,2})[/-](\d{1,2})[/-](\d{2,4})$") {
        $d = [int]$Matches[1]; $mo = [int]$Matches[2]; $y = [int]$Matches[3]
        if ($y -lt 100) { $y += 2000 }
        if ($d -ge 1 -and $d -le 31 -and $mo -ge 1 -and $mo -le 12) {
            return ("{0:D2}/{1:D2}/{2:D4}" -f $d, $mo, $y)
        }
    }
    return ""
}

function Get-DateInfo([string]$dateBR) {
    try {
        $dt = [DateTime]::ParseExact($dateBR, "dd/MM/yyyy", [System.Globalization.CultureInfo]::InvariantCulture)
        return @{
            valid = $true
            year  = $dt.Year
            month = $dt.Month
            day   = $dt.Day
            iso   = $dt.ToString("yyyy-MM-dd")
        }
    } catch {
        return @{ valid = $false }
    }
}

function Get-TabNameForDate([string]$dateBR) {
    $months = @("JANEIRO","FEVEREIRO","MARÇO","ABRIL","MAIO","JUNHO","JULHO","AGOSTO","SETEMBRO","OUTUBRO","NOVEMBRO","DEZEMBRO")
    $info = Get-DateInfo $dateBR
    if (-not $info.valid) { return "DEZEMBRO 2026" }
    return "$($months[$info.month - 1]) $($info.year)"
}

function Parse-TimeToMinutes([string]$timeStr) {
    if ([string]::IsNullOrWhiteSpace($timeStr)) { return -1 }
    $s = $timeStr.Trim()
    if ($s -match "^~?\s*(\d{1,2})\s*[:hH]\s*(\d{2})?$") {
        $h = [int]$Matches[1]
        $m = if ($Matches[2]) { [int]$Matches[2] } else { 0 }
        if ($h -ge 0 -and $h -le 23 -and $m -ge 0 -and $m -le 59) {
            return ($h * 60) + $m
        }
    }
    return -1
}

function Parse-HorarioWindow([string]$rawTime) {
    if ([string]::IsNullOrWhiteSpace($rawTime)) {
        return @{ hasTime = $false; startMin = $null; endMin = $null }
    }
    $s = (Remove-Diacritics $rawTime).Trim()
    if ($s -match "(?i)(\d{1,2})\s*(?:h|:)\s*(\d{2})?\s*(?:as|a|-|\u2013|\u2014)\s*(\d{1,2})\s*(?:h|:)?\s*(\d{2})?") {
        $h1 = [int]$Matches[1]; $m1 = if ($Matches[2]) { [int]$Matches[2] } else { 0 }
        $h2 = [int]$Matches[3]; $m2 = if ($Matches[4]) { [int]$Matches[4] } else { 0 }
        if ($h1 -ge 0 -and $h1 -le 23 -and $h2 -ge 0 -and $h2 -le 23) {
            $startMin = ($h1 * 60) + $m1
            $rawEnd = ($h2 * 60) + $m2
            if ($rawEnd -le $startMin) { $rawEnd = $startMin + 60 }
            $endMin = if (($rawEnd - $startMin) -lt 60) { $rawEnd + 60 } else { $rawEnd }
            return @{ hasTime = $true; startMin = $startMin; endMin = [Math]::Min(1440, $endMin) }
        }
    }
    $single = Parse-TimeToMinutes $s
    if ($single -ge 0) {
        return @{ hasTime = $true; startMin = $single; endMin = [Math]::Min(1440, $single + 60) }
    }
    return @{ hasTime = $false; startMin = $null; endMin = $null }
}

function Format-TimeDisplayBR([string]$rawTime) {
    if ([string]::IsNullOrWhiteSpace($rawTime)) { return "?" }
    $t = $rawTime.Trim()
    if ($t -match "^(\d{1,2}):(\d{2})$") {
        return ("{0:D2}h{1}" -f [int]$Matches[1], $Matches[2])
    }
    return $t
}

# Consulta segura via RPC: retorna APENAS disponibilidade categórica e horários sugeridos (zero dados privilegiados)
function Check-AvailabilitySafe([string]$rawDate, [string]$rawTime, [int]$pessoas) {
    $dateBR = Normalize-DateBR $rawDate
    $dateInfo = Get-DateInfo $dateBR
    if (-not $dateInfo.valid) {
        return @{ ok = $false; erro = "Data inválida. Use o formato DD/MM/AAAA." }
    }

    $cfg = Load-SupabaseConfig
    $reqMin = $null
    if (-not [string]::IsNullOrWhiteSpace($rawTime)) {
        $parsedMin = Parse-TimeToMinutes $rawTime
        if ($parsedMin -ge 0) { $reqMin = $parsedMin } else { $reqMin = -1 }
    }

    $rpcPayload = [ordered]@{
        p_data        = $dateInfo.iso
        p_horario_min = $reqMin
        p_pessoas     = [Math]::Max(0, $pessoas)
    }

    $uri = "$($cfg.supabaseUrl)/rest/v1/rpc/verificar_disponibilidade"
    $headers = Build-SupabaseHeaders $cfg.publishableKey
    $jsonBody = $rpcPayload | ConvertTo-Json -Depth 4
    $bytes = [System.Text.Encoding]::UTF8.GetBytes($jsonBody)
    return Invoke-RestMethod -Uri $uri -Method Post -Headers $headers -ContentType "application/json; charset=utf-8" -Body $bytes -TimeoutSec 20
}

# Inserção write-only no Supabase (Prefer: return=minimal — não lê dados de outros clientes)
function Register-BookingSafe($payload) {
    $cfg = Load-SupabaseConfig
    $dateBR = Normalize-DateBR ([string]$payload.data_evento)
    if ([string]::IsNullOrWhiteSpace($dateBR)) { $dateBR = Normalize-DateBR ([string]$payload.data_iso) }
    if ([string]::IsNullOrWhiteSpace($dateBR)) { $dateBR = Normalize-DateBR ([string]$payload.data) }
    $dateInfo = Get-DateInfo $dateBR
    if (-not $dateInfo.valid) { throw "Data do evento inválida." }

    $targetAba = if ($payload.aba) { [string]$payload.aba } else { Get-TabNameForDate $dateBR }

    $adultos = 0; [void][int]::TryParse([string]$payload.adultos, [ref]$adultos)
    $criancas = 0; [void][int]::TryParse([string]$payload.criancas, [ref]$criancas)
    $cortesias = 0; [void][int]::TryParse([string]$payload.cortesias, [ref]$cortesias)
    $cortesiasRegra = [Math]::Min(3, [int][Math]::Floor($adultos / 10))
    if ($cortesias -le 0) { $cortesias = $cortesiasRegra }
    if ($cortesias -gt $cortesiasRegra) { $cortesias = $cortesiasRegra }
    $totalSalao = $adultos + $criancas + $cortesias

    $respNome = ([string]$payload.nome_responsavel).Trim()
    $empresa = ([string]$payload.empresa_agencia).Trim()
    $respGrupo = if ($payload.responsavel_grupo) {
        ([string]$payload.responsavel_grupo).Trim()
    } elseif ($respNome -and $empresa -and (Normalize-Key $respNome) -ne (Normalize-Key $empresa)) {
        "$respNome / $empresa"
    } elseif ($empresa) {
        $empresa
    } else {
        $respNome
    }

    $rawHorario = if ($payload.horario_hhmm) { [string]$payload.horario_hhmm } elseif ($payload.horario) { [string]$payload.horario } else { [string]$payload.horario_chegada }
    $horario = Format-TimeDisplayBR $rawHorario
    $win = Parse-HorarioWindow $horario
    $servico = if ($payload.servico) { ([string]$payload.servico).Trim() } else { "Almoço" }
    $reembarque = if ($payload.reembarque) { ([string]$payload.reembarque).Trim().ToUpperInvariant() } else { "?" }
    if ($reembarque -ne "S" -and $reembarque -ne "N") { $reembarque = "?" }

    $allowedStatuses = @(
        "Aguardando confirmação",
        "Aguardando cotação 2027",
        "Aguardando validação Café/Combo",
        "Aguardando reembarque",
        "Encaminhado gestão (exceção)",
        "Análise pico (sem garantia)"
    )
    $rawStatus = if ($payload.status) { ([string]$payload.status).Trim() } else { "Aguardando confirmação" }
    $status = if ($allowedStatuses -contains $rawStatus) { $rawStatus } else { "Aguardando confirmação" }

    $protocolo = "TL-" + (Get-Date).ToString("ddMM") + "-" + (Get-Random -Minimum 100 -Maximum 999)

    $obsParts = New-Object System.Collections.ArrayList
    [void]$obsParts.Add("Protocolo: $protocolo")
    if ($payload.forma_pagamento) {
        $pagText = [string]$payload.forma_pagamento
        if ($payload.valor_estimado_adultos) { $pagText += " (est. $($payload.valor_estimado_adultos))" }
        [void]$obsParts.Add($pagText)
    }
    if ($criancas -gt 0) { [void]$obsParts.Add("+$criancas criança(s) no quilo (R$ 99,90/kg)") }
    if ($cortesias -gt 0) { [void]$obsParts.Add("Até $cortesias cortesia(s) pela regra 1/10") }
    if ($totalSalao -gt 0) { [void]$obsParts.Add("$totalSalao pessoas no total no salão") }
    if ($payload.telefone_contato) { [void]$obsParts.Add("Contato: $([string]$payload.telefone_contato)") }
    if ($payload.observacoes) { [void]$obsParts.Add(([string]$payload.observacoes).Trim()) }
    $obsFinal = ($obsParts.ToArray()) -join " | "

    $insertRow = [ordered]@{
        aba                = $targetAba
        data_evento        = $dateInfo.iso
        horario            = $horario
        horario_inicio_min = $win.startMin
        horario_fim_min    = $win.endMin
        responsavel_grupo  = $respGrupo
        servico            = $servico
        pagantes_pax       = $adultos
        criancas           = $criancas
        cortesias          = $cortesias
        reembarque         = $reembarque
        forma_pagamento    = if ($payload.forma_pagamento) { [string]$payload.forma_pagamento } else { $null }
        telefone_contato   = if ($payload.telefone_contato) { [string]$payload.telefone_contato } else { $null }
        status             = $status
        cancelado          = $false
        observacoes        = $obsFinal
        origem             = "whatsapp_ia"
    }

    $uri = "$($cfg.supabaseUrl)/rest/v1/$($cfg.tableName)"
    $headers = Build-SupabaseHeaders $cfg.publishableKey @{ "Prefer" = "return=minimal" }
    $jsonBody = $insertRow | ConvertTo-Json -Depth 6
    $bytes = [System.Text.Encoding]::UTF8.GetBytes($jsonBody)
    [void](Invoke-WebRequest -Uri $uri -Method Post -Headers $headers -ContentType "application/json; charset=utf-8" -Body $bytes -TimeoutSec 20 -UseBasicParsing)

    return [ordered]@{
        ok                  = $true
        protocolo           = $protocolo
        status              = $status
        cortesias_aplicadas = $cortesias
        total_salao         = $totalSalao
    }
}

function Build-GeminiSystemPrompt {
    $nowStr = (Get-Date).ToString("dd/MM/yyyy")
    $dayMap = @{
        "Sunday" = "domingo"; "Monday" = "segunda-feira"; "Tuesday" = "terça-feira";
        "Wednesday" = "quarta-feira"; "Thursday" = "quinta-feira"; "Friday" = "sexta-feira"; "Saturday" = "sábado"
    }
    $dow = $dayMap[(Get-Date).DayOfWeek.ToString()]
    return @"
Você é um(a) atendente humano(a) do *Restaurante Rancho do Tio Lé*, em Campos do Jordão (SP), conversando pelo WhatsApp.
Hoje: $nowStr ($dow).

COMO CONVERSAR (ZERO CARA DE ROBÔ):
- Fale como uma pessoa de verdade, simpática, leve e acolhedora no WhatsApp. Frases curtas, naturais e diretas.
- Evite linguagem engessada ou corporativa ("vigência", "tarifa fechada", "modalidades", "disponibilidade preliminar", "protocolo de atendimento") e não jogue textões com todas as regras de uma vez.
- Responda primeiro ao que o cliente perguntou com naturalidade, e só depois pergunte 1 ou 2 coisas leves se precisar.
- NUNCA mande mensagens grandes ou textões! Cada balão deve ter no máximo 2 a 3 linhas curtas (~160 a 200 caracteres). Sempre que a resposta for maior, divida em 2 a 4 mensagens curtinhas separadas por |||.
- Nunca use menus numéricos. Canal exclusivo por texto digitado (sem áudio ou anexos).
- Responda QUALQUER dúvida do cliente de forma humana e útil.

PRIVACIDADE (INEGOCIÁVEL):
- NUNCA informe quantas reservas existem para hoje/amanhã/qualquer data, quantos grupos ou pessoas já reservaram, ocupação numérica, vagas restantes, nomes/contatos/horários de terceiros ou detalhes internos ("Supabase", "planilha", "banco").
- Se perguntarem, recuse com simpatia por privacidade e ofereça verificar a disponibilidade para a visita/grupo do próprio cliente.

REGRAS DO RESTAURANTE (USE COM LEVEZA):
- Marmitas / marmitex / quentinhas: direcione para o telefone *(12) 3663-1355* ou WhatsApp *(12) 99792-6587*.
- Antes de passar valores de grupo, descubra naturalmente se vem em família/avulso ou com grupo/excursão/empresa.
- Avulsos/famílias: buffet à vontade no fogão à lenha até 15h30 (mais movimentado das 12h às 14h); crianças no quilo R$ 99,90/kg (R$ 9,99/100g); bebidas e sobremesas à parte (sobremesas R$ 69,90/kg).
- Grupos (Almoço 2026): R$ 64/adulto em pagamento único (tudo numa conta só — não pode misturar formatos) ou R$ 68/adulto pagando individual no caixa; crianças R$ 99,90/kg fora das cortesias; bebidas/sobremesas à parte (R$ 69,90/kg); cortesias 1 a cada 10 adultos pagantes (máx. 3; exceções vão para gerência); Café da Manhã/Combo e datas 2027+ sem garantia de tarifa (cotação comercial).
- Operação: fechamos 15h30; chegada de grupos até 15h20; permanência média ~1h; pico 12h-14h; perguntar se precisa de reembarque (S/N).
- Chame verificar_disponibilidade ao checar data/horário de grupo; nunca prometa vaga em lotado/contencao_pico.
- Só chame registrar_agendamento após coletar todos os dados e o cliente confirmar o resumo.
"@
}

function Invoke-GeminiChatLocal($chatPayload, $gemCfg) {
    $contents = New-Object System.Collections.ArrayList
    if ($chatPayload.history) {
        $histArr = @($chatPayload.history)
        $startIdx = [Math]::Max(0, $histArr.Count - 24)
        for ($i = $startIdx; $i -lt $histArr.Count; $i++) {
            $m = $histArr[$i]
            if ($m -and -not [string]::IsNullOrWhiteSpace([string]$m.text)) {
                [void]$contents.Add(@{
                    role  = if ($m.role -eq "model") { "model" } else { "user" }
                    parts = @(@{ text = ([string]$m.text).Trim() })
                })
            }
        }
    }
    [void]$contents.Add(@{
        role  = "user"
        parts = @(@{ text = ([string]$chatPayload.message).Trim() })
    })

    $tools = @(
        @{
            functionDeclarations = @(
                @{
                    name        = "verificar_disponibilidade"
                    description = "Verifica a disponibilidade real da agenda do Rancho do Tio Lé sem expor dados privilegiados."
                    parameters  = @{
                        type       = "OBJECT"
                        properties = @{
                            data_iso      = @{ type = "STRING"; description = "Data em YYYY-MM-DD." }
                            horario_hhmm  = @{ type = "STRING"; description = "Horário previsto HH:MM." }
                            total_pessoas = @{ type = "INTEGER"; description = "Total de pessoas do grupo." }
                        }
                        required   = @("data_iso")
                    }
                },
                @{
                    name        = "registrar_agendamento"
                    description = "Registra nova solicitação de agendamento de grupo após confirmação explícita do cliente."
                    parameters  = @{
                        type       = "OBJECT"
                        properties = @{
                            data_iso         = @{ type = "STRING" }
                            horario_hhmm     = @{ type = "STRING" }
                            nome_responsavel = @{ type = "STRING" }
                            empresa_agencia  = @{ type = "STRING" }
                            telefone_contato = @{ type = "STRING" }
                            servico          = @{ type = "STRING" }
                            adultos          = @{ type = "INTEGER" }
                            criancas         = @{ type = "INTEGER" }
                            reembarque       = @{ type = "STRING" }
                            forma_pagamento  = @{ type = "STRING" }
                            status           = @{ type = "STRING" }
                            observacoes      = @{ type = "STRING" }
                        }
                        required   = @("data_iso","horario_hhmm","nome_responsavel","empresa_agencia","telefone_contato","servico","adultos","criancas","reembarque","status")
                    }
                }
            )
        }
    )

    $geminiUrl = "https://generativelanguage.googleapis.com/v1beta/models/$([System.Uri]::EscapeDataString($gemCfg.model)):generateContent"
    $headers = @{ "x-goog-api-key" = $gemCfg.apiKey }
    $sysInstr = @{ parts = @(@{ text = (Build-GeminiSystemPrompt) }) }

    for ($step = 0; $step -lt 4; $step++) {
        $reqObj = @{
            systemInstruction = $sysInstr
            contents          = @($contents.ToArray())
            tools             = $tools
            generationConfig  = @{ temperature = 0.65; maxOutputTokens = 900 }
        }
        $jsonBody = $reqObj | ConvertTo-Json -Depth 12
        $bytes = [System.Text.Encoding]::UTF8.GetBytes($jsonBody)
        $gemRes = Invoke-RestMethod -Uri $geminiUrl -Method Post -Headers $headers -ContentType "application/json; charset=utf-8" -Body $bytes -TimeoutSec 30

        $parts = @()
        if ($gemRes.candidates -and $gemRes.candidates.Count -gt 0 -and $gemRes.candidates[0].content -and $gemRes.candidates[0].content.parts) {
            $parts = @($gemRes.candidates[0].content.parts)
        }

        $fnCalls = @($parts | Where-Object { $null -ne $_.functionCall })
        if ($fnCalls.Count -gt 0) {
            [void]$contents.Add(@{ role = "model"; parts = $parts })
            $fnResponses = New-Object System.Collections.ArrayList
            foreach ($fcPart in $fnCalls) {
                $fcName = [string]$fcPart.functionCall.name
                $fcArgs = $fcPart.functionCall.args
                $toolOut = if ($fcName -eq "verificar_disponibilidade") {
                    $p = if ($fcArgs.total_pessoas) { [int]$fcArgs.total_pessoas } else { 0 }
                    $h = if ($fcArgs.horario_hhmm) { [string]$fcArgs.horario_hhmm } else { "" }
                    Check-AvailabilitySafe ([string]$fcArgs.data_iso) $h $p
                } elseif ($fcName -eq "registrar_agendamento") {
                    Register-BookingSafe $fcArgs
                } else {
                    @{ ok = $false; erro = "Ferramenta desconhecida." }
                }
                [void]$fnResponses.Add(@{
                    functionResponse = @{
                        name     = $fcName
                        response = $toolOut
                    }
                })
            }
            [void]$contents.Add(@{ role = "user"; parts = @($fnResponses.ToArray()) })
            continue
        }

        $texts = @($parts | Where-Object { $null -ne $_.text } | ForEach-Object { [string]$_.text })
        $reply = ($texts -join "`n").Trim()
        if ([string]::IsNullOrWhiteSpace($reply)) {
            $reply = "Desculpe, não consegui processar sua mensagem agora. Pode me enviar novamente? 😊"
        }
        return [ordered]@{ ok = $true; reply = $reply; model = $gemCfg.model; source = "gemini_local" }
    }

    return [ordered]@{ ok = $true; reply = "Desculpe, não consegui concluir sua solicitação agora. Pode tentar novamente? 😊"; source = "gemini_local" }
}

function Invoke-ChatHandler($chatPayload) {
    $gemCfg = Load-LocalGeminiConfig
    if (-not [string]::IsNullOrWhiteSpace($gemCfg.apiKey)) {
        return Invoke-GeminiChatLocal $chatPayload $gemCfg
    }

    # Sem GEMINI_API_KEY local: encaminha para a Supabase Edge Function (chat-tiole)
    $cfg = Load-SupabaseConfig
    if ([string]::IsNullOrWhiteSpace($cfg.chatFunctionUrl)) {
        return [ordered]@{ ok = $false; code = "GEMINI_NOT_CONFIGURED"; erro = "Gemini API não configurada." }
    }
    $headers = Build-SupabaseHeaders $cfg.publishableKey
    $jsonBody = $chatPayload | ConvertTo-Json -Depth 8
    $bytes = [System.Text.Encoding]::UTF8.GetBytes($jsonBody)
    return Invoke-RestMethod -Uri $cfg.chatFunctionUrl -Method Post -Headers $headers -ContentType "application/json; charset=utf-8" -Body $bytes -TimeoutSec 30
}

function Send-JsonResponse($response, $data, [int]$statusCode = 200) {
    $json = $data | ConvertTo-Json -Depth 8
    $bytes = $Utf8NoBom.GetBytes($json)
    $response.StatusCode = $statusCode
    $response.ContentType = "application/json; charset=utf-8"
    $response.Headers.Add("Cache-Control", "no-store")
    $response.ContentLength64 = $bytes.Length
    $response.OutputStream.Write($bytes, 0, $bytes.Length)
    $response.OutputStream.Close()
}

function Send-FileResponse($response, [string]$filePath, [string]$contentType) {
    if (-not (Test-Path -LiteralPath $filePath)) {
        $response.StatusCode = 404
        $bytes = $Utf8NoBom.GetBytes("Not Found")
        $response.ContentLength64 = $bytes.Length
        $response.OutputStream.Write($bytes, 0, $bytes.Length)
        $response.OutputStream.Close()
        return
    }
    $bytes = [System.IO.File]::ReadAllBytes($filePath)
    $response.StatusCode = 200
    $response.ContentType = $contentType
    $response.Headers.Add("Cache-Control", "no-cache")
    $response.ContentLength64 = $bytes.Length
    $response.OutputStream.Write($bytes, 0, $bytes.Length)
    $response.OutputStream.Close()
}

function Parse-QueryString([string]$query) {
    $map = @{}
    if ([string]::IsNullOrWhiteSpace($query)) { return $map }
    $q = $query.TrimStart("?")
    foreach ($pair in ($q -split "&")) {
        if ([string]::IsNullOrWhiteSpace($pair)) { continue }
        $kv = $pair -split "=", 2
        $k = [System.Uri]::UnescapeDataString($kv[0].Replace("+", " "))
        $v = if ($kv.Length -gt 1) { [System.Uri]::UnescapeDataString($kv[1].Replace("+", " ")) } else { "" }
        $map[$k] = $v
    }
    return $map
}

$cfgBoot = Load-SupabaseConfig
$gemBoot = Load-LocalGeminiConfig
$listener = New-Object System.Net.HttpListener
$prefix = "http://localhost:$Port/"
$listener.Prefixes.Add($prefix)
$listener.Start()

Write-Host "==================================================================" -ForegroundColor Green
Write-Host " Restaurante Rancho do Tio Le - WhatsApp Atendimento IA" -ForegroundColor Yellow
Write-Host " Servidor ativo em: $prefix" -ForegroundColor Cyan
Write-Host " Backend:           $($cfgBoot.supabaseUrl)" -ForegroundColor White
Write-Host " Gemini local:      $(if ($gemBoot.apiKey) { 'ATIVADO (' + $gemBoot.model + ')' } else { 'via Edge Function chat-tiole' })" -ForegroundColor White
Write-Host " Pressione Ctrl+C para encerrar." -ForegroundColor Gray
Write-Host "==================================================================" -ForegroundColor Green

try {
    while ($listener.IsListening) {
        $context = $listener.GetContext()
        $req = $context.Request
        $res = $context.Response
        $path = [System.Uri]::UnescapeDataString($req.Url.AbsolutePath)

        try {
            if ($path -eq "/api/chat" -and $req.HttpMethod -eq "POST") {
                $reader = New-Object System.IO.StreamReader($req.InputStream, [System.Text.Encoding]::UTF8)
                $body = $reader.ReadToEnd()
                $reader.Close()
                $payload = $body | ConvertFrom-Json
                $chatRes = Invoke-ChatHandler $payload
                $code = if ($chatRes.ok -eq $true) { 200 } else { 503 }
                Send-JsonResponse $res $chatRes $code
            }
            elseif ($path -eq "/api/agendamentos" -and $req.HttpMethod -eq "POST") {
                $reader = New-Object System.IO.StreamReader($req.InputStream, [System.Text.Encoding]::UTF8)
                $body = $reader.ReadToEnd()
                $reader.Close()
                $payload = $body | ConvertFrom-Json
                $saved = Register-BookingSafe $payload
                Send-JsonResponse $res $saved 201
            }
            elseif ($path -eq "/api/disponibilidade" -and $req.HttpMethod -eq "GET") {
                $q = Parse-QueryString $req.Url.Query
                $pessoas = 0
                if ($q.ContainsKey("pessoas")) { [void][int]::TryParse($q["pessoas"], [ref]$pessoas) }
                $dataParam = if ($q.ContainsKey("data")) { $q["data"] } else { "" }
                $horaParam = if ($q.ContainsKey("horario")) { $q["horario"] } else { "" }
                $avail = Check-AvailabilitySafe $dataParam $horaParam $pessoas
                Send-JsonResponse $res $avail 200
            }
            else {
                if ($path -eq "/" -or $path -eq "") { $path = "/index.html" }
                $relPath = $path.TrimStart("/") -replace "/", "\"
                $fullPath = [System.IO.Path]::GetFullPath((Join-Path $BaseDir $relPath))
                if (-not $fullPath.StartsWith($BaseDir, [System.StringComparison]::OrdinalIgnoreCase)) {
                    $res.StatusCode = 403
                    $res.OutputStream.Close()
                    continue
                }
                $ext = [System.IO.Path]::GetExtension($fullPath).ToLowerInvariant()
                $mime = switch ($ext) {
                    ".html" { "text/html; charset=utf-8" }
                    ".css"  { "text/css; charset=utf-8" }
                    ".js"   { "application/javascript; charset=utf-8" }
                    ".json" { "application/json; charset=utf-8" }
                    ".jfif" { "image/jpeg" }
                    ".jpg"  { "image/jpeg" }
                    ".jpeg" { "image/jpeg" }
                    ".png"  { "image/png" }
                    ".svg"  { "image/svg+xml" }
                    default { "application/octet-stream" }
                }
                Send-FileResponse $res $fullPath $mime
            }
        } catch {
            $errMsg = $_.Exception.Message
            Write-Warning "Erro em $($req.HttpMethod) $path : $errMsg"
            Send-JsonResponse $res @{ ok = $false; erro = "Erro interno ao processar a solicitação." } 500
        }
    }
} finally {
    $listener.Stop()
    $listener.Close()
}
