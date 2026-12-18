param(
    [int]$Port = 8080
)

$ErrorActionPreference = 'Stop'
$BaseDir = Split-Path -Parent $MyInvocation.MyCommand.Path
$CsvFileName = "testes Agendamentos TIO LÉ.csv"
$CsvPath = Join-Path $BaseDir $CsvFileName
$Utf8Bom = New-Object System.Text.UTF8Encoding($true)
$Utf8NoBom = New-Object System.Text.UTF8Encoding($false)

$CsvHeaders = @(
    "ID",
    "Data_Registro",
    "Tipo_Cliente",
    "Nome_Responsavel",
    "Empresa_Agencia",
    "Telefone_Contato",
    "Data_Evento",
    "Horario_Chegada",
    "Servico",
    "Adultos_Pagantes",
    "Criancas",
    "Cortesias",
    "Total_Pessoas_Salao",
    "Forma_Pagamento",
    "Valor_Estimado_Adultos",
    "Observacoes",
    "Status"
)

function Ensure-CsvFile {
    if (-not (Test-Path -LiteralPath $CsvPath)) {
        [System.IO.File]::WriteAllText($CsvPath, ($CsvHeaders -join ";") + "`r`n", $Utf8Bom)
    } else {
        # Ensure UTF-8 BOM for clean Portuguese display in Excel
        $bytes = [System.IO.File]::ReadAllBytes($CsvPath)
        if ($bytes.Length -lt 3 -or $bytes[0] -ne 0xEF -or $bytes[1] -ne 0xBB -or $bytes[2] -ne 0xBF) {
            $text = [System.IO.File]::ReadAllText($CsvPath, $Utf8NoBom)
            [System.IO.File]::WriteAllText($CsvPath, $text, $Utf8Bom)
        }
    }
}

function Escape-CsvField([string]$val) {
    if ($null -eq $val) { return "" }
    $clean = $val -replace "`r`n", " " -replace "`n", " " -replace "`r", " " -replace ";", ","
    return $clean.Trim()
}

function Read-CsvRows {
    Ensure-CsvFile
    $lines = [System.IO.File]::ReadAllLines($CsvPath, [System.Text.Encoding]::UTF8)
    $rows = New-Object System.Collections.ArrayList
    if ($lines.Length -le 1) { return $rows }

    $headerLine = $lines[0].TrimStart([char]0xFEFF)
    $headers = $headerLine -split ";"

    for ($i = 1; $i -lt $lines.Length; $i++) {
        $line = $lines[$i]
        if ([string]::IsNullOrWhiteSpace($line)) { continue }
        $cols = $line -split ";"
        $obj = [ordered]@{}
        for ($c = 0; $c -lt $headers.Length; $c++) {
            $key = $headers[$c].Trim()
            $val = if ($c -lt $cols.Length) { $cols[$c].Trim() } else { "" }
            $obj[$key] = $val
        }
        [void]$rows.Add($obj)
    }
    return $rows
}

function Parse-TimeToMinutes([string]$timeStr) {
    if ([string]::IsNullOrWhiteSpace($timeStr)) { return -1 }
    if ($timeStr -match "^(\d{1,2})[:hH](\d{2})$") {
        $h = [int]$Matches[1]
        $m = [int]$Matches[2]
        if ($h -ge 0 -and $h -le 23 -and $m -ge 0 -and $m -le 59) {
            return ($h * 60) + $m
        }
    }
    return -1
}

function Normalize-DateBR([string]$dateStr) {
    if ([string]::IsNullOrWhiteSpace($dateStr)) { return "" }
    $s = $dateStr.Trim()
    if ($s -match "^(\d{4})-(\d{2})-(\d{2})$") {
        return "$($Matches[3])/$($Matches[2])/$($Matches[1])"
    }
    if ($s -match "^(\d{1,2})/(\d{1,2})/(\d{4})$") {
        return ("{0:D2}/{1:D2}/{2}" -f [int]$Matches[1], [int]$Matches[2], $Matches[3])
    }
    return $s
}

function Get-DateInfo([string]$dateBR) {
    try {
        $dt = [DateTime]::ParseExact($dateBR, "dd/MM/yyyy", [System.Globalization.CultureInfo]::InvariantCulture)
        $dow = $dt.DayOfWeek
        $isWeekend = ($dow -eq [DayOfWeek]::Saturday -or $dow -eq [DayOfWeek]::Sunday)
        $dayNames = @{
            "Sunday"    = "domingo"
            "Monday"    = "segunda-feira"
            "Tuesday"   = "terça-feira"
            "Wednesday" = "quarta-feira"
            "Thursday"  = "quinta-feira"
            "Friday"    = "sexta-feira"
            "Saturday"  = "sábado"
        }
        return @{
            valid      = $true
            year       = $dt.Year
            is2027Plus = ($dt.Year -ge 2027)
            isWeekend  = $isWeekend
            dayName    = $dayNames[$dow.ToString()]
            iso        = $dt.ToString("yyyy-MM-dd")
        }
    } catch {
        return @{ valid = $false }
    }
}

function Get-SlotOccupancy($rows, [string]$dateBR, [int]$targetMin) {
    $occupied = 0
    $groupsCount = 0
    $overlapping = New-Object System.Collections.ArrayList
    foreach ($r in $rows) {
        if ($r["Data_Evento"] -ne $dateBR) { continue }
        if ($r["Status"] -match "Cancelado") { continue }
        $rowMin = Parse-TimeToMinutes $r["Horario_Chegada"]
        if ($rowMin -lt 0) { continue }
        # Tempo médio de permanência no salão: 1 hora (60 min)
        if ([Math]::Abs($rowMin - $targetMin) -lt 60) {
            $tot = 0
            [void][int]::TryParse($r["Total_Pessoas_Salao"], [ref]$tot)
            $occupied += $tot
            $groupsCount += 1
            [void]$overlapping.Add(@{
                id      = $r["ID"]
                horario = $r["Horario_Chegada"]
                grupo   = $r["Empresa_Agencia"]
                pessoas = $tot
                status  = $r["Status"]
            })
        }
    }
    return @{
        occupied    = $occupied
        groupsCount = $groupsCount
        overlapping = $overlapping
    }
}

function Check-Availability([string]$rawDate, [string]$rawTime, [int]$pessoas) {
    $dateBR = Normalize-DateBR $rawDate
    $dateInfo = Get-DateInfo $dateBR
    if (-not $dateInfo.valid) {
        return @{ ok = $false; erro = "Data inválida. Use o formato DD/MM/AAAA." }
    }

    $rows = Read-CsvRows
    $capacidadeTotal = 250
    $limiteContencaoPico = 160 # Contenção no pico (12h00-14h00) para preservar espaço aos clientes avulsos
    $picoInicio = 12 * 60      # 12:00
    $picoFim = 14 * 60         # 14:00
    $limiteChegada = 15 * 60 + 20 # 15:20

    # List bookings on this date
    $reservasDia = New-Object System.Collections.ArrayList
    foreach ($r in $rows) {
        if ($r["Data_Evento"] -eq $dateBR -and ($r["Status"] -notmatch "Cancelado")) {
            [void]$reservasDia.Add(@{
                id      = $r["ID"]
                horario = $r["Horario_Chegada"]
                empresa = $r["Empresa_Agencia"]
                pessoas = [int]$r["Total_Pessoas_Salao"]
                status  = $r["Status"]
            })
        }
    }

    $candidateTimes = @("11:00", "11:30", "12:00", "12:30", "13:00", "13:30", "14:00", "14:15", "14:30", "15:00", "15:20")
    $horariosLivres = New-Object System.Collections.ArrayList
    $horariosForaPicoLivres = New-Object System.Collections.ArrayList

    foreach ($t in $candidateTimes) {
        $tm = Parse-TimeToMinutes $t
        $occ = Get-SlotOccupancy $rows $dateBR $tm
        $inPeak = ($tm -ge $picoInicio -and $tm -le $picoFim)
        $limit = if ($inPeak) { $limiteContencaoPico } else { $capacidadeTotal }
        if (($occ.occupied + $pessoas) -le $limit) {
            [void]$horariosLivres.Add($t)
            if (-not $inPeak) {
                [void]$horariosForaPicoLivres.Add($t)
            }
        }
    }

    $result = [ordered]@{
        ok                       = $true
        data                     = $dateBR
        dia_semana               = $dateInfo.dayName
        fim_de_semana            = $dateInfo.isWeekend
        ano_2027_ou_posterior    = $dateInfo.is2027Plus
        capacidade_total         = $capacidadeTotal
        reservas_no_dia          = @($reservasDia)
        horarios_sugeridos       = @($horariosLivres)
        horarios_fora_pico       = @($horariosForaPicoLivres)
    }

    if (-not [string]::IsNullOrWhiteSpace($rawTime)) {
        $reqMin = Parse-TimeToMinutes $rawTime
        if ($reqMin -lt 0) {
            $result["horario_valido"] = $false
            $result["motivo"] = "Horário inválido."
            return $result
        }
        $result["horario_valido"] = $true
        $result["horario_solicitado"] = $rawTime

        if ($reqMin -gt $limiteChegada) {
            $result["disponivel"] = $false
            $result["bloqueio_horario_limite"] = $true
            $result["nivel"] = "apos_limite"
            $result["motivo"] = "O último horário permitido para chegada de grupos é 15h20 (o restaurante encerra às 15h30)."
            return $result
        }

        $slot = Get-SlotOccupancy $rows $dateBR $reqMin
        $inPeak = ($reqMin -ge $picoInicio -and $reqMin -le $picoFim)
        $projTotal = $slot.occupied + $pessoas
        $vagasRestantesSalao = [Math]::Max(0, $capacidadeTotal - $slot.occupied)

        $result["faixa_pico"] = $inPeak
        $result["ocupacao_atual_janela_1h"] = $slot.occupied
        $result["grupos_na_janela_1h"] = $slot.groupsCount
        $result["vagas_restantes_salao"] = $vagasRestantesSalao
        $result["projecao_com_grupo"] = $projTotal

        if ($projTotal -gt $capacidadeTotal) {
            $result["disponivel"] = $false
            $result["alta_ocupacao_pico"] = $inPeak
            $result["nivel"] = "lotado"
            $result["motivo"] = "A projeção ultrapassa a capacidade total do salão (250 lugares) nesta janela de 1 hora."
        } elseif ($inPeak -and ($slot.occupied -ge 120 -or $projTotal -gt $limiteContencaoPico)) {
            $result["disponivel"] = $false
            $result["alta_ocupacao_pico"] = $true
            $result["nivel"] = "contencao_pico"
            $result["motivo"] = "Alta ocupação / contenção na faixa de pico (12h00 às 14h00). Não é permitido prometer vaga sem validação do salão e comercial."
        } else {
            $result["disponivel"] = $true
            $result["alta_ocupacao_pico"] = $false
            $result["nivel"] = if ($inPeak) { "disponivel_pico_atencao" } else { "disponivel" }
            $result["motivo"] = "Horário com disponibilidade preliminar na agenda (sujeito à confirmação definitiva do time Comercial e Salão)."
        }
    }

    return $result
}

function Append-Booking($payload) {
    $rows = Read-CsvRows
    $nextNum = 1
    foreach ($r in $rows) {
        if ($r["ID"] -match "^AG-(\d+)$") {
            $n = [int]$Matches[1]
            if ($n -ge $nextNum) { $nextNum = $n + 1 }
        }
    }
    $newId = "AG-{0:D4}" -f $nextNum
    $nowStr = (Get-Date).ToString("dd/MM/yyyy HH:mm")

    $adultos = 0; [void][int]::TryParse([string]$payload.adultos, [ref]$adultos)
    $criancas = 0; [void][int]::TryParse([string]$payload.criancas, [ref]$criancas)
    $cortesias = 0; [void][int]::TryParse([string]$payload.cortesias, [ref]$cortesias)
    # Enforce courtesy policy server-side as well (1 per 10 paying adults, max 3)
    $cortesiasRegra = [Math]::Min(3, [int][Math]::Floor($adultos / 10))
    if ($cortesias -gt $cortesiasRegra) { $cortesias = $cortesiasRegra }
    $totalSalao = $adultos + $criancas + $cortesias

    $record = [ordered]@{
        ID                     = $newId
        Data_Registro          = $nowStr
        Tipo_Cliente           = Escape-CsvField ([string]$payload.tipo_cliente)
        Nome_Responsavel       = Escape-CsvField ([string]$payload.nome_responsavel)
        Empresa_Agencia        = Escape-CsvField ([string]$payload.empresa_agencia)
        Telefone_Contato       = Escape-CsvField ([string]$payload.telefone_contato)
        Data_Evento            = Normalize-DateBR ([string]$payload.data_evento)
        Horario_Chegada        = Escape-CsvField ([string]$payload.horario_chegada)
        Servico                = Escape-CsvField ([string]$payload.servico)
        Adultos_Pagantes       = [string]$adultos
        Criancas               = [string]$criancas
        Cortesias              = [string]$cortesias
        Total_Pessoas_Salao    = [string]$totalSalao
        Forma_Pagamento        = Escape-CsvField ([string]$payload.forma_pagamento)
        Valor_Estimado_Adultos = Escape-CsvField ([string]$payload.valor_estimado_adultos)
        Observacoes            = Escape-CsvField ([string]$payload.observacoes)
        Status                 = Escape-CsvField ([string]$payload.status)
    }

    $line = ($CsvHeaders | ForEach-Object { $record[$_] }) -join ";"
    $existing = [System.IO.File]::ReadAllText($CsvPath, [System.Text.Encoding]::UTF8)
    if (-not $existing.EndsWith("`n")) { $existing += "`r`n" }
    $existing += $line + "`r`n"
    [System.IO.File]::WriteAllText($CsvPath, $existing, $Utf8Bom)

    return $record
}

function Send-JsonResponse($response, $data, [int]$statusCode = 200) {
    $json = $data | ConvertTo-Json -Depth 6
    $bytes = $Utf8NoBom.GetBytes($json)
    $response.StatusCode = $statusCode
    $response.ContentType = "application/json; charset=utf-8"
    $response.Headers.Add("Cache-Control", "no-store")
    $response.ContentLength64 = $bytes.Length
    $response.OutputStream.Write($bytes, 0, $bytes.Length)
    $response.OutputStream.Close()
}

function Send-FileResponse($response, [string]$filePath, [string]$contentType, [string]$downloadName = "") {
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
    if (-not [string]::IsNullOrEmpty($downloadName)) {
        $encodedName = [System.Uri]::EscapeDataString($downloadName)
        $response.Headers.Add("Content-Disposition", "attachment; filename*=UTF-8''$encodedName")
    }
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

Ensure-CsvFile

$listener = New-Object System.Net.HttpListener
$prefix = "http://localhost:$Port/"
$listener.Prefixes.Add($prefix)
$listener.Start()

Write-Host "==========================================================" -ForegroundColor Green
Write-Host " Restaurante Rancho do Tio Le - WhatsApp Atendimento IA" -ForegroundColor Yellow
Write-Host " Servidor ativo em: $prefix" -ForegroundColor Cyan
Write-Host " Planilha CSV: $CsvPath" -ForegroundColor White
Write-Host " Pressione Ctrl+C para encerrar." -ForegroundColor Gray
Write-Host "==========================================================" -ForegroundColor Green

try {
    while ($listener.IsListening) {
        $context = $listener.GetContext()
        $req = $context.Request
        $res = $context.Response
        $path = [System.Uri]::UnescapeDataString($req.Url.AbsolutePath)

        try {
            if ($path -eq "/api/agendamentos" -and $req.HttpMethod -eq "GET") {
                $rows = Read-CsvRows
                $arr = @()
                foreach ($r in $rows) { $arr += $r }
                Send-JsonResponse $res ([ordered]@{
                    ok               = $true
                    arquivo          = $CsvFileName
                    capacidade_total = 250
                    total_registros  = $arr.Count
                    agendamentos     = $arr
                }) 200
            }
            elseif ($path -eq "/api/agendamentos" -and $req.HttpMethod -eq "POST") {
                $reader = New-Object System.IO.StreamReader($req.InputStream, [System.Text.Encoding]::UTF8)
                $body = $reader.ReadToEnd()
                $reader.Close()
                $payload = $body | ConvertFrom-Json
                $saved = Append-Booking $payload
                Send-JsonResponse $res ([ordered]@{
                    ok          = $true
                    mensagem    = "Agendamento registrado na planilha $CsvFileName"
                    agendamento = $saved
                }) 201
            }
            elseif ($path -eq "/api/disponibilidade" -and $req.HttpMethod -eq "GET") {
                $q = Parse-QueryString $req.Url.Query
                $pessoas = 0
                if ($q.ContainsKey("pessoas")) { [void][int]::TryParse($q["pessoas"], [ref]$pessoas) }
                $dataParam = if ($q.ContainsKey("data")) { $q["data"] } else { "" }
                $horaParam = if ($q.ContainsKey("horario")) { $q["horario"] } else { "" }
                $avail = Check-Availability $dataParam $horaParam $pessoas
                Send-JsonResponse $res $avail 200
            }
            elseif ($path -eq "/api/csv" -and $req.HttpMethod -eq "GET") {
                Ensure-CsvFile
                Send-FileResponse $res $CsvPath "text/csv; charset=utf-8" $CsvFileName
            }
            else {
                if ($path -eq "/" -or $path -eq "") { $path = "/index.html" }
                $relPath = $path.TrimStart("/") -replace "/", "\"
                # Prevent path traversal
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
                    ".csv"  { "text/csv; charset=utf-8" }
                    default { "application/octet-stream" }
                }
                Send-FileResponse $res $fullPath $mime
            }
        } catch {
            $errMsg = $_.Exception.Message
            Write-Warning "Erro em $($req.HttpMethod) $path : $errMsg"
            Send-JsonResponse $res @{ ok = $false; erro = $errMsg } 500
        }
    }
} finally {
    $listener.Stop()
    $listener.Close()
}
