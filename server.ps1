param(
    [int]$Port = 8080
)

$ErrorActionPreference = 'Stop'
[Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12

$BaseDir = Split-Path -Parent $MyInvocation.MyCommand.Path
$ConfigPath = Join-Path $BaseDir "supabase-config.json"
$Utf8Bom = New-Object System.Text.UTF8Encoding($true)
$Utf8NoBom = New-Object System.Text.UTF8Encoding($false)

$DefaultProjectRef = "dfvqawrcpdfpcosczcql"
$DefaultSupabaseUrl = "https://dfvqawrcpdfpcosczcql.supabase.co"
$DefaultTableName = "agendamentos"
$DefaultDashboardUrl = "https://supabase.com/dashboard/project/dfvqawrcpdfpcosczcql/editor"

function Load-SupabaseConfig {
    $cfg = [ordered]@{
        projectRef     = $DefaultProjectRef
        supabaseUrl    = $DefaultSupabaseUrl
        publishableKey = ""
        tableName      = $DefaultTableName
        dashboardUrl   = $DefaultDashboardUrl
    }
    if (Test-Path -LiteralPath $ConfigPath) {
        try {
            $raw = [System.IO.File]::ReadAllText($ConfigPath, [System.Text.Encoding]::UTF8)
            $parsed = $raw | ConvertFrom-Json
            if ($parsed.projectRef) { $cfg.projectRef = ([string]$parsed.projectRef).Trim() }
            if ($parsed.supabaseUrl) { $cfg.supabaseUrl = ([string]$parsed.supabaseUrl).Trim().TrimEnd("/") }
            if ($null -ne $parsed.publishableKey) { $cfg.publishableKey = ([string]$parsed.publishableKey).Trim() }
            if ($parsed.tableName) { $cfg.tableName = ([string]$parsed.tableName).Trim() }
            if ($parsed.dashboardUrl) { $cfg.dashboardUrl = ([string]$parsed.dashboardUrl).Trim() }
        } catch {
            Write-Warning "Falha ao ler supabase-config.json: $($_.Exception.Message)"
        }
    }
    if ([string]::IsNullOrWhiteSpace($cfg.publishableKey) -and -not [string]::IsNullOrWhiteSpace($env:SUPABASE_PUBLISHABLE_KEY)) {
        $cfg.publishableKey = $env:SUPABASE_PUBLISHABLE_KEY.Trim()
    }
    return $cfg
}

function Test-IsUnsafePrivateKey([string]$key) {
    if ([string]::IsNullOrWhiteSpace($key)) { return $false }
    $k = $key.Trim()
    return ($k -match "^sb_secret_" -or $k -match "^sbp_")
}

function Save-PublishableKey([string]$key) {
    $clean = if ($null -eq $key) { "" } else { $key.Trim() }
    if (Test-IsUnsafePrivateKey $clean) {
        throw "Chave inválida para cliente público: use apenas a Publishable key (sb_publishable_...) ou anon key, nunca sb_secret_ ou sbp_."
    }
    $cfg = Load-SupabaseConfig
    $cfg.publishableKey = $clean
    $json = $cfg | ConvertTo-Json -Depth 6
    [System.IO.File]::WriteAllText($ConfigPath, $json + "`r`n", $Utf8NoBom)
    return $cfg
}

function Build-SupabaseHeaders([string]$apiKey, $extra = @{}) {
    $headers = @{
        "apikey" = $apiKey
        "Accept" = "application/json"
    }
    # Chaves publishable modernas (sb_publishable_...) vão apenas no header apikey;
    # somente chaves JWT legadas (eyJ...) usam Authorization: Bearer.
    if ($apiKey -match "^eyJ") {
        $headers["Authorization"] = "Bearer $apiKey"
    }
    foreach ($k in $extra.Keys) {
        $headers[$k] = $extra[$k]
    }
    return $headers
}

function Invoke-SupabaseRest([string]$method, [string]$queryString = "", $bodyObj = $null, [string]$overrideKey = "", $extraHeaders = @{}) {
    $cfg = Load-SupabaseConfig
    $apiKey = if (-not [string]::IsNullOrWhiteSpace($overrideKey)) { $overrideKey.Trim() } else { $cfg.publishableKey }
    if ([string]::IsNullOrWhiteSpace($apiKey)) {
        throw "Chave pública do Supabase (publishableKey) não configurada em supabase-config.json."
    }
    if (Test-IsUnsafePrivateKey $apiKey) {
        throw "Chave privada detectada. Configure apenas a Publishable key (sb_publishable_...)."
    }

    $uri = "$($cfg.supabaseUrl)/rest/v1/$($cfg.tableName)"
    if (-not [string]::IsNullOrWhiteSpace($queryString)) {
        $uri += "?" + $queryString.TrimStart("?")
    }

    $headers = Build-SupabaseHeaders $apiKey $extraHeaders

    if ($null -ne $bodyObj) {
        $jsonBody = $bodyObj | ConvertTo-Json -Depth 6
        $bytes = [System.Text.Encoding]::UTF8.GetBytes($jsonBody)
        return Invoke-RestMethod -Uri $uri -Method $method -Headers $headers -ContentType "application/json; charset=utf-8" -Body $bytes -TimeoutSec 20
    } else {
        return Invoke-RestMethod -Uri $uri -Method $method -Headers $headers -TimeoutSec 20
    }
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
            month      = $dt.Month
            day        = $dt.Day
            is2027Plus = ($dt.Year -ge 2027)
            isWeekend  = $isWeekend
            dayName    = $dayNames[$dow.ToString()]
            iso        = $dt.ToString("yyyy-MM-dd")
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

function Format-MinutesHHMM([int]$mins) {
    if ($mins -lt 0) { return "" }
    $h = [int][Math]::Floor($mins / 60)
    $m = $mins % 60
    return ("{0:D2}:{1:D2}" -f $h, $m)
}

function Format-TimeDisplayBR([string]$rawTime) {
    if ([string]::IsNullOrWhiteSpace($rawTime)) { return "?" }
    $t = $rawTime.Trim()
    if ($t -match "^(\d{1,2}):(\d{2})$") {
        return ("{0:D2}h{1}" -f [int]$Matches[1], $Matches[2])
    }
    return $t
}

function Normalize-DbRow($row) {
    $dateBR = Normalize-DateBR ([string]$row.data_evento)
    $dateInfo = Get-DateInfo $dateBR

    $hasStart = ($null -ne $row.horario_inicio_min -and "$($row.horario_inicio_min)" -ne "")
    $hasEnd = ($null -ne $row.horario_fim_min -and "$($row.horario_fim_min)" -ne "")
    $startMin = if ($hasStart) { [int]$row.horario_inicio_min } else { -1 }
    $endMin = if ($hasEnd) { [int]$row.horario_fim_min } elseif ($hasStart) { [Math]::Min(1440, $startMin + 60) } else { -1 }

    $paxIndefinido = ($null -eq $row.pagantes_pax -or "$($row.pagantes_pax)" -eq "")
    $paxNum = if ($paxIndefinido) { 0 } else { [int]$row.pagantes_pax }
    $paxStr = if ($paxIndefinido) { "?" } else { [string]$paxNum }

    return [ordered]@{
        ID                = "SB-$($row.id)"
        Db_ID             = [int64]$row.id
        Aba               = [string]$row.aba
        Origem            = if ($row.origem) { [string]$row.origem } else { "supabase" }
        Data              = $dateBR
        Data_ISO          = if ($dateInfo.valid) { $dateInfo.iso } else { [string]$row.data_evento }
        Dia_Semana        = if ($dateInfo.valid) { $dateInfo.dayName } else { "" }
        Horario           = if ($row.horario) { [string]$row.horario } else { "?" }
        Horario_HHMM      = if ($hasStart) { Format-MinutesHHMM $startMin } else { "" }
        Tem_Horario       = $hasStart
        StartMin          = $startMin
        EndMin            = $endMin
        Responsavel_Grupo = if ($row.responsavel_grupo) { [string]$row.responsavel_grupo } else { "Grupo sem identificação" }
        Servico           = if ($row.servico) { [string]$row.servico } else { "Almoço" }
        Pagantes_Pax      = $paxStr
        Pagantes_Num      = $paxNum
        Pax_Indefinido    = $paxIndefinido
        Criancas          = if ($null -ne $row.criancas) { [int]$row.criancas } else { 0 }
        Cortesias         = if ($null -ne $row.cortesias) { [int]$row.cortesias } else { 0 }
        Reembarque        = if ($row.reembarque) { [string]$row.reembarque } else { "?" }
        Forma_Pagamento   = if ($row.forma_pagamento) { [string]$row.forma_pagamento } else { "" }
        Telefone_Contato  = if ($row.telefone_contato) { [string]$row.telefone_contato } else { "" }
        Status            = if ($row.status) { [string]$row.status } else { "Aguardando confirmação" }
        Cancelado         = [bool]$row.cancelado
        Observacoes       = if ($row.observacoes) { [string]$row.observacoes } else { "" }
        Created_At        = if ($row.created_at) { [string]$row.created_at } else { "" }
    }
}

function Fetch-SupabaseSnapshot([string]$overrideKey = "") {
    $cfg = Load-SupabaseConfig
    $rawRows = Invoke-SupabaseRest "GET" "select=*&order=data_evento.asc,horario_inicio_min.asc.nullslast,id.asc" $null $overrideKey
    $arr = New-Object System.Collections.ArrayList
    $tabsOrder = New-Object System.Collections.ArrayList
    $tabsMap = @{}

    if ($null -ne $rawRows) {
        $list = if ($rawRows -is [System.Array]) { $rawRows } else { @($rawRows) }
        foreach ($r in $list) {
            $rec = Normalize-DbRow $r
            [void]$arr.Add($rec)

            $abaKey = $rec.Aba
            if (-not $tabsMap.ContainsKey($abaKey)) {
                $tabsMap[$abaKey] = [ordered]@{
                    name       = $abaKey
                    registros  = 0
                    pax_ativos = 0
                }
                [void]$tabsOrder.Add($abaKey)
            }
            $tabsMap[$abaKey].registros += 1
            if (-not $rec.Cancelado) {
                $tabsMap[$abaKey].pax_ativos += [int]$rec.Pagantes_Num
            }
        }
    }

    $abasMeta = New-Object System.Collections.ArrayList
    foreach ($tk in $tabsOrder) {
        [void]$abasMeta.Add($tabsMap[$tk])
    }

    return [ordered]@{
        ok               = $true
        fonte            = "supabase"
        project_ref      = $cfg.projectRef
        supabase_url     = $cfg.supabaseUrl
        dashboard_url    = $cfg.dashboardUrl
        synced_at        = (Get-Date).ToString("dd/MM/yyyy HH:mm:ss")
        capacidade_total = 250
        abas             = @($abasMeta.ToArray())
        total_registros  = $arr.Count
        agendamentos     = @($arr.ToArray())
    }
}

function Get-SlotOccupancy($rows, [string]$dateBR, [int]$targetMin) {
    $occupied = 0
    $groupsCount = 0
    $unknownPaxGroups = 0
    $reembarqueCount = 0
    $overlapping = New-Object System.Collections.ArrayList
    $targetEnd = $targetMin + 60

    foreach ($r in $rows) {
        if ($r.Data -ne $dateBR) { continue }
        if ($r.Cancelado) { continue }
        if (-not $r.Tem_Horario) { continue }
        if ($r.StartMin -lt $targetEnd -and $targetMin -lt $r.EndMin) {
            $occupied += [int]$r.Pagantes_Num
            $groupsCount += 1
            if ($r.Pax_Indefinido) { $unknownPaxGroups += 1 }
            if ($r.Reembarque -match "(?i)^s") { $reembarqueCount += 1 }
            [void]$overlapping.Add([ordered]@{
                id         = $r.ID
                horario    = $r.Horario
                grupo      = $r.Responsavel_Grupo
                servico    = $r.Servico
                pessoas    = $r.Pagantes_Num
                pax_raw    = $r.Pagantes_Pax
                reembarque = $r.Reembarque
                status     = $r.Status
            })
        }
    }

    return @{
        occupied         = $occupied
        groupsCount      = $groupsCount
        unknownPaxGroups = $unknownPaxGroups
        reembarqueCount  = $reembarqueCount
        overlapping      = @($overlapping.ToArray())
    }
}

function Check-Availability([string]$rawDate, [string]$rawTime, [int]$pessoas, [string]$overrideKey = "") {
    $dateBR = Normalize-DateBR $rawDate
    $dateInfo = Get-DateInfo $dateBR
    if (-not $dateInfo.valid) {
        return @{ ok = $false; erro = "Data inválida. Use o formato DD/MM/AAAA." }
    }

    $rawRows = Invoke-SupabaseRest "GET" "select=*&data_evento=eq.$($dateInfo.iso)&cancelado=eq.false&order=horario_inicio_min.asc.nullslast,id.asc" $null $overrideKey
    $rows = New-Object System.Collections.ArrayList
    if ($null -ne $rawRows) {
        $list = if ($rawRows -is [System.Array]) { $rawRows } else { @($rawRows) }
        foreach ($r in $list) { [void]$rows.Add((Normalize-DbRow $r)) }
    }

    $capacidadeTotal = 250
    $limiteContencaoPico = 160
    $picoInicio = 12 * 60
    $picoFim = 14 * 60
    $limiteChegada = 15 * 60 + 20

    $reservasDia = New-Object System.Collections.ArrayList
    $gruposSemHorario = 0
    $pessoasSemHorario = 0
    $gruposPaxIndefinidoDia = 0
    $totalPaxDia = 0

    foreach ($r in $rows) {
        $totalPaxDia += [int]$r.Pagantes_Num
        if ($r.Pax_Indefinido) { $gruposPaxIndefinidoDia += 1 }
        if (-not $r.Tem_Horario) {
            $gruposSemHorario += 1
            $pessoasSemHorario += [int]$r.Pagantes_Num
        }
        [void]$reservasDia.Add([ordered]@{
            id          = $r.ID
            aba         = $r.Aba
            horario     = $r.Horario
            tem_horario = $r.Tem_Horario
            grupo       = $r.Responsavel_Grupo
            servico     = $r.Servico
            pessoas     = $r.Pagantes_Num
            pax_raw     = $r.Pagantes_Pax
            reembarque  = $r.Reembarque
            status      = $r.Status
            origem      = $r.Origem
        })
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
            if (-not $inPeak) { [void]$horariosForaPicoLivres.Add($t) }
        }
    }

    $result = [ordered]@{
        ok                         = $true
        fonte                      = "supabase"
        synced_at                  = (Get-Date).ToString("dd/MM/yyyy HH:mm:ss")
        data                       = $dateBR
        aba_mes                    = Get-TabNameForDate $dateBR
        dia_semana                 = $dateInfo.dayName
        fim_de_semana              = $dateInfo.isWeekend
        ano_2027_ou_posterior      = $dateInfo.is2027Plus
        capacidade_total           = $capacidadeTotal
        total_pax_no_dia           = $totalPaxDia
        grupos_sem_horario_no_dia  = $gruposSemHorario
        pessoas_sem_horario_no_dia = $pessoasSemHorario
        grupos_pax_indefinido_dia  = $gruposPaxIndefinidoDia
        reservas_no_dia            = @($reservasDia.ToArray())
        horarios_sugeridos         = @($horariosLivres.ToArray())
        horarios_fora_pico         = @($horariosForaPicoLivres.ToArray())
    }

    if (-not [string]::IsNullOrWhiteSpace($rawTime)) {
        $reqMin = Parse-TimeToMinutes $rawTime
        if ($reqMin -lt 0) {
            $result["horario_valido"] = $false
            $result["motivo"] = "Horário inválido."
            return $result
        }
        $result["horario_valido"] = $true
        $result["horario_solicitado"] = Format-MinutesHHMM $reqMin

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

        $result["faixa_pico"] = $inPeak
        $result["ocupacao_atual_janela_1h"] = $slot.occupied
        $result["grupos_na_janela_1h"] = $slot.groupsCount
        $result["grupos_pax_indefinido_janela"] = $slot.unknownPaxGroups
        $result["reembarques_na_janela"] = $slot.reembarqueCount
        $result["vagas_restantes_salao"] = [Math]::Max(0, $capacidadeTotal - $slot.occupied)
        $result["projecao_com_grupo"] = $projTotal

        if ($projTotal -gt $capacidadeTotal) {
            $result["disponivel"] = $false
            $result["alta_ocupacao_pico"] = $inPeak
            $result["nivel"] = "lotado"
        } elseif ($inPeak -and ($slot.occupied -ge 120 -or $projTotal -gt $limiteContencaoPico)) {
            $result["disponivel"] = $false
            $result["alta_ocupacao_pico"] = $true
            $result["nivel"] = "contencao_pico"
        } else {
            $result["disponivel"] = $true
            $result["alta_ocupacao_pico"] = $false
            $result["nivel"] = if ($inPeak) { "disponivel_pico_atencao" } else { "disponivel" }
        }
    }

    return $result
}

function Search-Bookings([string]$query, [string]$dateFilter, [string]$abaFilter, [string]$overrideKey = "") {
    $snap = Fetch-SupabaseSnapshot $overrideKey
    $qNorm = Normalize-Key $query
    $dateBR = if ([string]::IsNullOrWhiteSpace($dateFilter)) { "" } else { Normalize-DateBR $dateFilter }
    $abaNorm = Normalize-Key $abaFilter

    $matched = New-Object System.Collections.ArrayList
    foreach ($r in $snap.agendamentos) {
        if ($dateBR -and $r.Data -ne $dateBR) { continue }
        if ($abaNorm -and (Normalize-Key $r.Aba) -ne $abaNorm) { continue }
        if ($qNorm) {
            $haystack = Normalize-Key "$($r.Data) $($r.Horario) $($r.Responsavel_Grupo) $($r.Servico) $($r.Status) $($r.Observacoes) $($r.Aba)"
            if (-not $haystack.Contains($qNorm)) { continue }
        }
        [void]$matched.Add($r)
    }

    return [ordered]@{
        ok               = $true
        fonte            = "supabase"
        synced_at        = $snap.synced_at
        dashboard_url    = $snap.dashboard_url
        total_encontrado = $matched.Count
        agendamentos     = @($matched.ToArray())
    }
}

function Register-Booking($payload, [string]$overrideKey = "") {
    $dateBR = Normalize-DateBR ([string]$payload.data_evento)
    if ([string]::IsNullOrWhiteSpace($dateBR)) { $dateBR = Normalize-DateBR ([string]$payload.data) }
    $dateInfo = Get-DateInfo $dateBR
    if (-not $dateInfo.valid) { throw "Data do evento inválida." }

    $targetAba = if ($payload.aba) { [string]$payload.aba } else { Get-TabNameForDate $dateBR }

    $adultos = 0; [void][int]::TryParse([string]$payload.adultos, [ref]$adultos)
    $criancas = 0; [void][int]::TryParse([string]$payload.criancas, [ref]$criancas)
    $cortesias = 0; [void][int]::TryParse([string]$payload.cortesias, [ref]$cortesias)
    $cortesiasRegra = [Math]::Min(3, [int][Math]::Floor($adultos / 10))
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

    $rawHorario = if ($payload.horario) { [string]$payload.horario } else { [string]$payload.horario_chegada }
    $horario = Format-TimeDisplayBR $rawHorario
    $win = Parse-HorarioWindow $horario
    $servico = if ($payload.servico) { ([string]$payload.servico).Trim() } else { "Almoço" }
    $reembarque = if ($payload.reembarque) { ([string]$payload.reembarque).Trim() } else { "?" }
    $status = if ($payload.status) { ([string]$payload.status).Trim() } else { "Aguardando confirmação" }

    $obsParts = New-Object System.Collections.ArrayList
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

    $inserted = Invoke-SupabaseRest "POST" "" $insertRow $overrideKey @{ "Prefer" = "return=representation" }
    $rowObj = if ($inserted -is [System.Array]) { $inserted[0] } else { $inserted }
    $normalized = Normalize-DbRow $rowObj

    return [ordered]@{
        ok               = $true
        gravado_supabase = $true
        aba              = $targetAba
        mensagem         = "Agendamento gravado automaticamente no Supabase (ID $($normalized.ID))."
        agendamento      = $normalized
    }
}

function Escape-CsvCell([string]$val) {
    if ($null -eq $val) { return "" }
    $s = $val -replace "`r`n", " " -replace "`n", " " -replace "`r", " "
    if ($s.Contains(",") -or $s.Contains('"')) { return '"' + ($s -replace '"', '""') + '"' }
    return $s
}

function Build-ExportCsvBytes($snap) {
    $sb = New-Object System.Text.StringBuilder
    [void]$sb.AppendLine("ID,Aba,Data,Horário,Responsável / Grupo,Serviço,Pagantes (Pax),Crianças,Cortesias,Reembarque,Status,Observações")
    foreach ($r in $snap.agendamentos) {
        $cols = @(
            (Escape-CsvCell $r.ID),
            (Escape-CsvCell $r.Aba),
            (Escape-CsvCell $r.Data),
            (Escape-CsvCell $r.Horario),
            (Escape-CsvCell $r.Responsavel_Grupo),
            (Escape-CsvCell $r.Servico),
            (Escape-CsvCell $r.Pagantes_Pax),
            (Escape-CsvCell ([string]$r.Criancas)),
            (Escape-CsvCell ([string]$r.Cortesias)),
            (Escape-CsvCell $r.Reembarque),
            (Escape-CsvCell $r.Status),
            (Escape-CsvCell $r.Observacoes)
        )
        [void]$sb.AppendLine(($cols -join ","))
    }
    $preamble = $Utf8Bom.GetPreamble()
    $body = $Utf8NoBom.GetBytes($sb.ToString())
    $out = New-Object byte[] ($preamble.Length + $body.Length)
    [Buffer]::BlockCopy($preamble, 0, $out, 0, $preamble.Length)
    [Buffer]::BlockCopy($body, 0, $out, $preamble.Length, $body.Length)
    return $out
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

$cfgBoot = Load-SupabaseConfig
$listener = New-Object System.Net.HttpListener
$prefix = "http://localhost:$Port/"
$listener.Prefixes.Add($prefix)
$listener.Start()

Write-Host "==================================================================" -ForegroundColor Green
Write-Host " Restaurante Rancho do Tio Le - WhatsApp Atendimento IA" -ForegroundColor Yellow
Write-Host " Servidor ativo em: $prefix" -ForegroundColor Cyan
Write-Host " Supabase URL:      $($cfgBoot.supabaseUrl)" -ForegroundColor White
Write-Host " Tabela:            public.$($cfgBoot.tableName)" -ForegroundColor White
Write-Host " Pressione Ctrl+C para encerrar." -ForegroundColor Gray
Write-Host "==================================================================" -ForegroundColor Green

try {
    while ($listener.IsListening) {
        $context = $listener.GetContext()
        $req = $context.Request
        $res = $context.Response
        $path = [System.Uri]::UnescapeDataString($req.Url.AbsolutePath)
        $headerKey = $req.Headers["x-supabase-key"]

        try {
            if ($path -eq "/api/agendamentos" -and $req.HttpMethod -eq "GET") {
                $q = Parse-QueryString $req.Url.Query
                $snap = Fetch-SupabaseSnapshot $headerKey

                if ($q.ContainsKey("aba") -or $q.ContainsKey("data") -or $q.ContainsKey("q")) {
                    $abaF = if ($q.ContainsKey("aba")) { $q["aba"] } else { "" }
                    $dataF = if ($q.ContainsKey("data")) { $q["data"] } else { "" }
                    $qF = if ($q.ContainsKey("q")) { $q["q"] } else { "" }
                    $filtered = Search-Bookings $qF $dataF $abaF $headerKey
                    Send-JsonResponse $res ([ordered]@{
                        ok               = $true
                        fonte            = "supabase"
                        project_ref      = $snap.project_ref
                        supabase_url     = $snap.supabase_url
                        dashboard_url    = $snap.dashboard_url
                        synced_at        = $snap.synced_at
                        capacidade_total = $snap.capacidade_total
                        abas             = $snap.abas
                        total_registros  = $filtered.total_encontrado
                        agendamentos     = $filtered.agendamentos
                    }) 200
                } else {
                    Send-JsonResponse $res $snap 200
                }
            }
            elseif ($path -eq "/api/agendamentos" -and $req.HttpMethod -eq "POST") {
                $reader = New-Object System.IO.StreamReader($req.InputStream, [System.Text.Encoding]::UTF8)
                $body = $reader.ReadToEnd()
                $reader.Close()
                $payload = $body | ConvertFrom-Json
                $saved = Register-Booking $payload $headerKey
                Send-JsonResponse $res $saved 201
            }
            elseif ($path -eq "/api/disponibilidade" -and $req.HttpMethod -eq "GET") {
                $q = Parse-QueryString $req.Url.Query
                $pessoas = 0
                if ($q.ContainsKey("pessoas")) { [void][int]::TryParse($q["pessoas"], [ref]$pessoas) }
                $dataParam = if ($q.ContainsKey("data")) { $q["data"] } else { "" }
                $horaParam = if ($q.ContainsKey("horario")) { $q["horario"] } else { "" }
                $avail = Check-Availability $dataParam $horaParam $pessoas $headerKey
                Send-JsonResponse $res $avail 200
            }
            elseif ($path -eq "/api/consultar" -and $req.HttpMethod -eq "GET") {
                $q = Parse-QueryString $req.Url.Query
                $qParam = if ($q.ContainsKey("q")) { $q["q"] } else { "" }
                $dataParam = if ($q.ContainsKey("data")) { $q["data"] } else { "" }
                $abaParam = if ($q.ContainsKey("aba")) { $q["aba"] } else { "" }
                $resSearch = Search-Bookings $qParam $dataParam $abaParam $headerKey
                Send-JsonResponse $res $resSearch 200
            }
            elseif ($path -eq "/api/config" -and $req.HttpMethod -eq "GET") {
                $cfgNow = Load-SupabaseConfig
                Send-JsonResponse $res ([ordered]@{
                    ok             = $true
                    projectRef     = $cfgNow.projectRef
                    supabaseUrl    = $cfgNow.supabaseUrl
                    publishableKey = $cfgNow.publishableKey
                    tableName      = $cfgNow.tableName
                    dashboardUrl   = $cfgNow.dashboardUrl
                }) 200
            }
            elseif ($path -eq "/api/config" -and $req.HttpMethod -eq "POST") {
                $reader = New-Object System.IO.StreamReader($req.InputStream, [System.Text.Encoding]::UTF8)
                $body = $reader.ReadToEnd()
                $reader.Close()
                $payload = $body | ConvertFrom-Json
                $updated = Save-PublishableKey ([string]$payload.publishableKey)
                Send-JsonResponse $res ([ordered]@{
                    ok             = $true
                    publishableKey = $updated.publishableKey
                }) 200
            }
            elseif ($path -eq "/api/csv" -and $req.HttpMethod -eq "GET") {
                $snap = Fetch-SupabaseSnapshot $headerKey
                $bytes = Build-ExportCsvBytes $snap
                $downloadName = "Agendamentos Rancho do Tio Le (Supabase).csv"
                $encodedName = [System.Uri]::EscapeDataString($downloadName)
                $res.StatusCode = 200
                $res.ContentType = "text/csv; charset=utf-8"
                $res.Headers.Add("Content-Disposition", "attachment; filename*=UTF-8''$encodedName")
                $res.Headers.Add("Cache-Control", "no-store")
                $res.ContentLength64 = $bytes.Length
                $res.OutputStream.Write($bytes, 0, $bytes.Length)
                $res.OutputStream.Close()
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
                    ".sql"  { "text/plain; charset=utf-8" }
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
