param(
    [int]$Port = 8080
)

$ErrorActionPreference = 'Stop'
[Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12

$BaseDir = Split-Path -Parent $MyInvocation.MyCommand.Path
$ConfigPath = Join-Path $BaseDir "sheets-config.json"
$PendingPath = Join-Path $BaseDir "agendamentos-pendentes.json"
$Utf8Bom = New-Object System.Text.UTF8Encoding($true)
$Utf8NoBom = New-Object System.Text.UTF8Encoding($false)

$DefaultSpreadsheetId = "1gEt3r2IqUG9jXX9daJzIub0whu9hVv0dWnLIWJnz810"
$DefaultSpreadsheetUrl = "https://docs.google.com/spreadsheets/d/$DefaultSpreadsheetId/edit?usp=sharing"
$DefaultSpreadsheetTitle = "Contingência Agendamentos - Rancho do Tio Lé"
$DefaultFallbackTabs = @(
    @{ gid = "0"; name = "DEZEMBRO 2026" },
    @{ gid = "202701"; name = "JANEIRO 2027" },
    @{ gid = "1598483308"; name = "MARÇO 2027" },
    @{ gid = "1021205289"; name = "JULHO 2027" }
)

$script:SheetsCache = $null
$script:SheetsCacheTime = [DateTime]::MinValue
$script:CacheTtlSeconds = 15

function Load-SheetsConfig {
    $cfg = [ordered]@{
        spreadsheetId    = $DefaultSpreadsheetId
        spreadsheetUrl   = $DefaultSpreadsheetUrl
        spreadsheetTitle = $DefaultSpreadsheetTitle
        appsScriptUrl    = ""
        fallbackTabs     = $DefaultFallbackTabs
    }
    if (Test-Path -LiteralPath $ConfigPath) {
        try {
            $raw = [System.IO.File]::ReadAllText($ConfigPath, [System.Text.Encoding]::UTF8)
            $parsed = $raw | ConvertFrom-Json
            if ($parsed.spreadsheetId) { $cfg.spreadsheetId = [string]$parsed.spreadsheetId }
            if ($parsed.spreadsheetUrl) { $cfg.spreadsheetUrl = [string]$parsed.spreadsheetUrl }
            if ($parsed.spreadsheetTitle) { $cfg.spreadsheetTitle = [string]$parsed.spreadsheetTitle }
            if ($null -ne $parsed.appsScriptUrl) { $cfg.appsScriptUrl = ([string]$parsed.appsScriptUrl).Trim() }
            if ($parsed.fallbackTabs -and $parsed.fallbackTabs.Count -gt 0) {
                $tabs = @()
                foreach ($t in $parsed.fallbackTabs) {
                    $tabs += @{ gid = [string]$t.gid; name = [string]$t.name }
                }
                $cfg.fallbackTabs = $tabs
            }
        } catch {
            Write-Warning "Falha ao ler sheets-config.json: $($_.Exception.Message)"
        }
    }
    return $cfg
}

function Save-AppsScriptUrl([string]$url) {
    $cfg = Load-SheetsConfig
    $cfg.appsScriptUrl = if ($null -eq $url) { "" } else { $url.Trim() }
    $json = $cfg | ConvertTo-Json -Depth 6
    [System.IO.File]::WriteAllText($ConfigPath, $json + "`r`n", $Utf8NoBom)
    return $cfg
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

function Download-Utf8String([string]$url) {
    $wc = New-Object System.Net.WebClient
    $wc.Encoding = [System.Text.Encoding]::UTF8
    $wc.Headers.Add("User-Agent", "RanchoTioLe-WhatsApp-Server/2.0")
    $wc.Headers.Add("Cache-Control", "no-cache")
    try {
        return $wc.DownloadString($url)
    } finally {
        $wc.Dispose()
    }
}

function Parse-Rfc4180Csv([string]$csvText) {
    $rows = New-Object System.Collections.ArrayList
    if ([string]::IsNullOrEmpty($csvText)) { return $rows }

    $text = $csvText.TrimStart([char]0xFEFF)
    $len = $text.Length
    $currentRow = New-Object System.Collections.ArrayList
    $field = New-Object System.Text.StringBuilder
    $inQuotes = $false

    for ($i = 0; $i -lt $len; $i++) {
        $c = $text[$i]
        if ($inQuotes) {
            if ($c -eq '"') {
                if (($i + 1) -lt $len -and $text[$i + 1] -eq '"') {
                    [void]$field.Append('"')
                    $i++
                } else {
                    $inQuotes = $false
                }
            } else {
                [void]$field.Append($c)
            }
        } else {
            if ($c -eq '"') {
                $inQuotes = $true
            } elseif ($c -eq ',') {
                [void]$currentRow.Add($field.ToString())
                [void]$field.Clear()
            } elseif ($c -eq "`r") {
                if (($i + 1) -lt $len -and $text[$i + 1] -eq "`n") { $i++ }
                [void]$currentRow.Add($field.ToString())
                [void]$field.Clear()
                [void]$rows.Add(@($currentRow.ToArray()))
                $currentRow.Clear()
            } elseif ($c -eq "`n") {
                [void]$currentRow.Add($field.ToString())
                [void]$field.Clear()
                [void]$rows.Add(@($currentRow.ToArray()))
                $currentRow.Clear()
            } else {
                [void]$field.Append($c)
            }
        }
    }

    if ($field.Length -gt 0 -or $currentRow.Count -gt 0) {
        [void]$currentRow.Add($field.ToString())
        [void]$rows.Add(@($currentRow.ToArray()))
    }

    return $rows
}

function Normalize-DateBR([string]$dateStr) {
    if ([string]::IsNullOrWhiteSpace($dateStr)) { return "" }
    $s = $dateStr.Trim()
    if ($s -match "^(\d{4})[-/](\d{1,2})[-/](\d{1,2})$") {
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
            sortKey    = $dt.ToString("yyyyMMdd")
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
        return @{ hasTime = $false; startMin = -1; endMin = -1; isRange = $false }
    }
    $s = (Remove-Diacritics $rawTime).Trim()

    # Range: "11h as 12h", "11h30 as 12h00", "12h45 as 13h00", "19h as 23h", "17h - 23h"
    if ($s -match "(?i)(\d{1,2})\s*(?:h|:)\s*(\d{2})?\s*(?:as|a|-|–|—)\s*(\d{1,2})\s*(?:h|:)?\s*(\d{2})?") {
        $h1 = [int]$Matches[1]
        $m1 = if ($Matches[2]) { [int]$Matches[2] } else { 0 }
        $h2 = [int]$Matches[3]
        $m2 = if ($Matches[4]) { [int]$Matches[4] } else { 0 }
        if ($h1 -ge 0 -and $h1 -le 23 -and $h2 -ge 0 -and $h2 -le 23) {
            $startMin = ($h1 * 60) + $m1
            $rawEnd = ($h2 * 60) + $m2
            if ($rawEnd -le $startMin) { $rawEnd = $startMin + 60 }
            # Se a diferença < 60 min (ex: "11h30 às 12h00", "12h45 às 13h00"), representa janela de chegada + 1h de permanência.
            # Se >= 60 min (ex: "11h às 12h", "19h às 23h"), representa a janela explícita de permanência no salão.
            $endMin = if (($rawEnd - $startMin) -lt 60) { $rawEnd + 60 } else { $rawEnd }
            return @{ hasTime = $true; startMin = $startMin; endMin = $endMin; isRange = $true }
        }
    }

    # Single time: "12h30", "13h", "12:00", "~11h45"
    if ($s -match "(?i)^~?\s*(\d{1,2})\s*(?:h|:)\s*(\d{2})?$") {
        $h = [int]$Matches[1]
        $m = if ($Matches[2]) { [int]$Matches[2] } else { 0 }
        if ($h -ge 0 -and $h -le 23 -and $m -ge 0 -and $m -le 59) {
            $startMin = ($h * 60) + $m
            return @{ hasTime = $true; startMin = $startMin; endMin = ($startMin + 60); isRange = $false }
        }
    }

    return @{ hasTime = $false; startMin = -1; endMin = -1; isRange = $false }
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

function Discover-GoogleSheetTabs($cfg) {
    $tabs = New-Object System.Collections.ArrayList
    $seen = @{}
    $url = "https://docs.google.com/spreadsheets/d/$($cfg.spreadsheetId)/htmlview?_t=$([DateTimeOffset]::UtcNow.ToUnixTimeMilliseconds())"
    try {
        $html = Download-Utf8String $url
        $matches = [regex]::Matches($html, 'items\.push\(\{name:\s*"([^"]+)"[^}]*?gid:\s*"([0-9]+)"')
        foreach ($m in $matches) {
            $rawName = $m.Groups[1].Value
            # Unescape JSON unicode sequences if any
            $name = [regex]::Replace($rawName, '\\u([0-9a-fA-F]{4})', { param($x) [char][Convert]::ToInt32($x.Groups[1].Value, 16) })
            $gid = $m.Groups[2].Value
            if (-not $seen.ContainsKey($gid)) {
                $seen[$gid] = $true
                [void]$tabs.Add(@{ gid = $gid; name = $name })
            }
        }
    } catch {
        Write-Warning "Falha ao descobrir abas via htmlview (usando abas padrão): $($_.Exception.Message)"
    }

    if ($tabs.Count -eq 0) {
        foreach ($ft in $cfg.fallbackTabs) {
            [void]$tabs.Add(@{ gid = [string]$ft.gid; name = [string]$ft.name })
        }
    }
    return @($tabs.ToArray())
}

function Load-PendingBookings {
    $items = New-Object System.Collections.ArrayList
    if (-not (Test-Path -LiteralPath $PendingPath)) { return $items }
    try {
        $raw = [System.IO.File]::ReadAllText($PendingPath, [System.Text.Encoding]::UTF8)
        if ([string]::IsNullOrWhiteSpace($raw)) { return $items }
        $parsed = $raw | ConvertFrom-Json
        if ($parsed -is [System.Collections.IEnumerable] -and -not ($parsed -is [string])) {
            foreach ($p in $parsed) { [void]$items.Add($p) }
        } elseif ($null -ne $parsed) {
            [void]$items.Add($parsed)
        }
    } catch {
        Write-Warning "Erro ao ler agendamentos-pendentes.json: $($_.Exception.Message)"
    }
    return $items
}

function Save-PendingBookings($list) {
    $arr = @()
    foreach ($item in $list) { $arr += $item }
    $json = ConvertTo-Json -InputObject $arr -Depth 6
    [System.IO.File]::WriteAllText($PendingPath, $json + "`r`n", $Utf8NoBom)
}

function Normalize-SheetRecord($rawObj, [string]$abaName, [string]$idValue, [string]$origem) {
    $dateBR = Normalize-DateBR ([string]$rawObj.Data)
    if ([string]::IsNullOrWhiteSpace($dateBR)) { return $null }

    $horarioRaw = if ([string]::IsNullOrWhiteSpace([string]$rawObj.Horario)) { "?" } else { ([string]$rawObj.Horario).Trim() }
    $win = Parse-HorarioWindow $horarioRaw

    $resp = ([string]$rawObj.Responsavel_Grupo).Trim()
    $servico = if ([string]::IsNullOrWhiteSpace([string]$rawObj.Servico)) { "Almoço" } else { ([string]$rawObj.Servico).Trim() }
    $paxStr = ([string]$rawObj.Pagantes_Pax).Trim()
    $reembStr = if ([string]::IsNullOrWhiteSpace([string]$rawObj.Reembarque)) { "?" } else { ([string]$rawObj.Reembarque).Trim() }
    $status = if ([string]::IsNullOrWhiteSpace([string]$rawObj.Status)) { "Aguardando confirmação" } else { ([string]$rawObj.Status).Trim() }
    $obs = ([string]$rawObj.Observacoes).Trim()

    $paxNum = 0
    $paxClean = $paxStr -replace "\.", ""
    $hasPax = [int]::TryParse($paxClean, [ref]$paxNum)
    $paxIndefinido = -not $hasPax

    # Trata linhas onde o número de pagantes foi digitado na coluna Reembarque por deslocamento (ex: Christian Hurbano -> Pax=?, Reembarque=46)
    if ($paxIndefinido -and ($reembStr -match "^\d{1,4}$")) {
        $paxNum = [int]$reembStr
        $paxStr = $reembStr
        $reembStr = "?"
        $paxIndefinido = $false
    }

    if ($paxIndefinido) {
        $paxStr = "?"
        $paxNum = 0
    }

    $cancelado = ($status -match "(?i)cancelad")
    $dateInfo = Get-DateInfo $dateBR

    return [ordered]@{
        ID                = $idValue
        Aba               = $abaName
        Origem            = $origem
        Data              = $dateBR
        Data_ISO          = if ($dateInfo.valid) { $dateInfo.iso } else { "" }
        Dia_Semana        = if ($dateInfo.valid) { $dateInfo.dayName } else { "" }
        Horario           = $horarioRaw
        Horario_HHMM      = if ($win.hasTime) { Format-MinutesHHMM $win.startMin } else { "" }
        Tem_Horario       = $win.hasTime
        StartMin          = $win.startMin
        EndMin            = $win.endMin
        Responsavel_Grupo = if ([string]::IsNullOrWhiteSpace($resp)) { "Grupo sem identificação" } else { $resp }
        Servico           = $servico
        Pagantes_Pax      = $paxStr
        Pagantes_Num      = $paxNum
        Pax_Indefinido    = $paxIndefinido
        Reembarque        = $reembStr
        Status            = $status
        Cancelado         = $cancelado
        Observacoes       = $obs
    }
}

function Fetch-GoogleSheetsSnapshot([bool]$forceRefresh = $false) {
    $now = [DateTime]::UtcNow
    if (-not $forceRefresh -and $null -ne $script:SheetsCache -and (($now - $script:SheetsCacheTime).TotalSeconds -lt $script:CacheTtlSeconds)) {
        return $script:SheetsCache
    }

    $cfg = Load-SheetsConfig
    $tabs = Discover-GoogleSheetTabs $cfg
    $allRows = New-Object System.Collections.ArrayList
    $tabsMeta = New-Object System.Collections.ArrayList
    $counter = 0
    $ts = [DateTimeOffset]::UtcNow.ToUnixTimeMilliseconds()

    foreach ($tab in $tabs) {
        $gid = $tab.gid
        $tabName = $tab.name
        $csvText = $null

        $exportUrl = "https://docs.google.com/spreadsheets/d/$($cfg.spreadsheetId)/export?format=csv&gid=$gid&_t=$ts"
        $gvizUrl = "https://docs.google.com/spreadsheets/d/$($cfg.spreadsheetId)/gviz/tq?tqx=out:csv&gid=$gid&_t=$ts"

        try {
            $csvText = Download-Utf8String $exportUrl
        } catch {
            try {
                $csvText = Download-Utf8String $gvizUrl
            } catch {
                Write-Warning "Falha ao baixar aba '$tabName' (gid=$gid): $($_.Exception.Message)"
                continue
            }
        }

        $parsed = Parse-Rfc4180Csv $csvText
        $tabCount = 0
        $tabActivePax = 0

        if ($parsed.Count -gt 1) {
            $headerRow = $parsed[0]
            $colMap = @{}
            for ($c = 0; $c -lt $headerRow.Length; $c++) {
                $hk = Normalize-Key $headerRow[$c]
                if ($hk -match "^data") { $colMap["Data"] = $c }
                elseif ($hk -match "^horario") { $colMap["Horario"] = $c }
                elseif ($hk -match "responsavel|grupo") { $colMap["Responsavel_Grupo"] = $c }
                elseif ($hk -match "servico") { $colMap["Servico"] = $c }
                elseif ($hk -match "pagantes|pax") { $colMap["Pagantes_Pax"] = $c }
                elseif ($hk -match "reembarque") { $colMap["Reembarque"] = $c }
                elseif ($hk -match "status") { $colMap["Status"] = $c }
                elseif ($hk -match "observa") { $colMap["Observacoes"] = $c }
            }

            $idxData = if ($colMap.ContainsKey("Data")) { $colMap["Data"] } else { 0 }
            $idxHora = if ($colMap.ContainsKey("Horario")) { $colMap["Horario"] } else { 1 }
            $idxResp = if ($colMap.ContainsKey("Responsavel_Grupo")) { $colMap["Responsavel_Grupo"] } else { 2 }
            $idxServ = if ($colMap.ContainsKey("Servico")) { $colMap["Servico"] } else { 3 }
            $idxPax  = if ($colMap.ContainsKey("Pagantes_Pax")) { $colMap["Pagantes_Pax"] } else { 4 }
            $idxReem = if ($colMap.ContainsKey("Reembarque")) { $colMap["Reembarque"] } else { 5 }
            $idxStat = if ($colMap.ContainsKey("Status")) { $colMap["Status"] } else { 6 }
            $idxObs  = if ($colMap.ContainsKey("Observacoes")) { $colMap["Observacoes"] } else { 7 }

            for ($r = 1; $r -lt $parsed.Count; $r++) {
                $cols = $parsed[$r]
                $rawData = if ($idxData -lt $cols.Length) { $cols[$idxData].Trim() } else { "" }
                if ([string]::IsNullOrWhiteSpace($rawData) -or $rawData -match "(?i)^total") { continue }

                $rawObj = @{
                    Data              = $rawData
                    Horario           = if ($idxHora -lt $cols.Length) { $cols[$idxHora] } else { "" }
                    Responsavel_Grupo = if ($idxResp -lt $cols.Length) { $cols[$idxResp] } else { "" }
                    Servico           = if ($idxServ -lt $cols.Length) { $cols[$idxServ] } else { "" }
                    Pagantes_Pax      = if ($idxPax  -lt $cols.Length) { $cols[$idxPax]  } else { "" }
                    Reembarque        = if ($idxReem -lt $cols.Length) { $cols[$idxReem] } else { "" }
                    Status            = if ($idxStat -lt $cols.Length) { $cols[$idxStat] } else { "" }
                    Observacoes       = if ($idxObs  -lt $cols.Length) { $cols[$idxObs]  } else { "" }
                }

                $counter++
                $rec = Normalize-SheetRecord $rawObj $tabName ("GS-{0:D3}" -f $counter) "google_sheets"
                if ($null -ne $rec) {
                    [void]$allRows.Add($rec)
                    $tabCount++
                    if (-not $rec.Cancelado) { $tabActivePax += $rec.Pagantes_Num }
                }
            }
        }

        [void]$tabsMeta.Add([ordered]@{
            gid        = $gid
            name       = $tabName
            registros  = $tabCount
            pax_ativos = $tabActivePax
        })
    }

    # Merge any local pending bookings (not yet reflected in Google Sheets)
    $pending = Load-PendingBookings
    $pendCount = 0
    foreach ($p in $pending) {
        $pDate = Normalize-DateBR ([string]$p.Data)
        $pResp = ([string]$p.Responsavel_Grupo).Trim()
        $pHora = ([string]$p.Horario).Trim()
        $existsInSheet = $false
        foreach ($existing in $allRows) {
            if ($existing.Data -eq $pDate -and (Normalize-Key $existing.Responsavel_Grupo) -eq (Normalize-Key $pResp) -and (Normalize-Key $existing.Horario) -eq (Normalize-Key $pHora)) {
                $existsInSheet = $true
                break
            }
        }
        if (-not $existsInSheet) {
            $pendCount++
            $pId = if ($p.ID) { [string]$p.ID } else { "PEND-{0:D3}" -f $pendCount }
            $pAba = if ($p.Aba) { [string]$p.Aba } else { Get-TabNameForDate $pDate }
            $rec = Normalize-SheetRecord $p $pAba $pId "local_pendente"
            if ($null -ne $rec) { [void]$allRows.Add($rec) }
        }
    }

    $snapshot = [ordered]@{
        ok                    = $true
        fonte                 = "google_sheets"
        spreadsheet_id        = $cfg.spreadsheetId
        spreadsheet_url       = $cfg.spreadsheetUrl
        spreadsheet_title     = $cfg.spreadsheetTitle
        apps_script_configured = -not [string]::IsNullOrWhiteSpace($cfg.appsScriptUrl)
        synced_at             = (Get-Date).ToString("dd/MM/yyyy HH:mm:ss")
        capacidade_total      = 250
        abas                  = @($tabsMeta.ToArray())
        total_registros       = $allRows.Count
        pendentes_locais      = $pendCount
        agendamentos          = @($allRows.ToArray())
    }

    $script:SheetsCache = $snapshot
    $script:SheetsCacheTime = $now
    return $snapshot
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

        # Sobreposição de intervalos [startMin, endMin) com [targetMin, targetMin + 60)
        if ($r.StartMin -lt $targetEnd -and $targetMin -lt $r.EndMin) {
            $occupied += [int]$r.Pagantes_Num
            $groupsCount += 1
            if ($r.Pax_Indefinido) { $unknownPaxGroups += 1 }
            if ($r.Reembarque -match "(?i)^s") { $reembarqueCount += 1 }
            [void]$overlapping.Add([ordered]@{
                id          = $r.ID
                horario     = $r.Horario
                grupo       = $r.Responsavel_Grupo
                servico     = $r.Servico
                pessoas     = $r.Pagantes_Num
                pax_raw     = $r.Pagantes_Pax
                reembarque  = $r.Reembarque
                status      = $r.Status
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

function Check-Availability([string]$rawDate, [string]$rawTime, [int]$pessoas, [bool]$forceRefresh = $false) {
    $dateBR = Normalize-DateBR $rawDate
    $dateInfo = Get-DateInfo $dateBR
    if (-not $dateInfo.valid) {
        return @{ ok = $false; erro = "Data inválida. Use o formato DD/MM/AAAA." }
    }

    $snap = Fetch-GoogleSheetsSnapshot $forceRefresh
    $rows = $snap.agendamentos

    $capacidadeTotal = 250
    $limiteContencaoPico = 160
    $picoInicio = 12 * 60       # 12:00
    $picoFim = 14 * 60          # 14:00
    $limiteChegada = 15 * 60 + 20 # 15:20

    $reservasDia = New-Object System.Collections.ArrayList
    $gruposSemHorario = 0
    $pessoasSemHorario = 0
    $gruposPaxIndefinidoDia = 0
    $totalPaxDia = 0

    foreach ($r in $rows) {
        if ($r.Data -eq $dateBR -and (-not $r.Cancelado)) {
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
        ok                        = $true
        fonte                     = "google_sheets"
        synced_at                 = $snap.synced_at
        data                      = $dateBR
        aba_mes                   = Get-TabNameForDate $dateBR
        dia_semana                = $dateInfo.dayName
        fim_de_semana             = $dateInfo.isWeekend
        ano_2027_ou_posterior     = $dateInfo.is2027Plus
        capacidade_total          = $capacidadeTotal
        total_pax_no_dia          = $totalPaxDia
        grupos_sem_horario_no_dia = $gruposSemHorario
        pessoas_sem_horario_no_dia = $pessoasSemHorario
        grupos_pax_indefinido_dia = $gruposPaxIndefinidoDia
        reservas_no_dia           = @($reservasDia.ToArray())
        horarios_sugeridos        = @($horariosLivres.ToArray())
        horarios_fora_pico        = @($horariosForaPicoLivres.ToArray())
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
        $vagasRestantesSalao = [Math]::Max(0, $capacidadeTotal - $slot.occupied)

        $result["faixa_pico"] = $inPeak
        $result["ocupacao_atual_janela_1h"] = $slot.occupied
        $result["grupos_na_janela_1h"] = $slot.groupsCount
        $result["grupos_pax_indefinido_janela"] = $slot.unknownPaxGroups
        $result["reembarques_na_janela"] = $slot.reembarqueCount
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
            $result["motivo"] = "Horário com disponibilidade preliminar na planilha Google Sheets (sujeito à confirmação definitiva do time Comercial e Salão)."
        }
    }

    return $result
}

function Search-Bookings([string]$query, [string]$dateFilter, [string]$abaFilter, [bool]$forceRefresh = $false) {
    $snap = Fetch-GoogleSheetsSnapshot $forceRefresh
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
        fonte            = "google_sheets"
        synced_at        = $snap.synced_at
        spreadsheet_url  = $snap.spreadsheet_url
        total_encontrado = $matched.Count
        agendamentos     = @($matched.ToArray())
    }
}

function Register-Booking($payload) {
    $cfg = Load-SheetsConfig
    $dateBR = Normalize-DateBR ([string]$payload.data_evento)
    if ([string]::IsNullOrWhiteSpace($dateBR)) {
        $dateBR = Normalize-DateBR ([string]$payload.data)
    }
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

    $horario = Format-TimeDisplayBR (if ($payload.horario) { [string]$payload.horario } else { [string]$payload.horario_chegada })
    $servico = if ($payload.servico) { ([string]$payload.servico).Trim() } else { "Almoço" }
    $reembarque = if ($payload.reembarque) { ([string]$payload.reembarque).Trim() } else { "?" }
    $status = if ($payload.status) { ([string]$payload.status).Trim() } else { "Aguardando confirmação" }

    # Monta observação completa no padrão operacional da planilha
    $obsParts = New-Object System.Collections.ArrayList
    if ($payload.forma_pagamento) {
        $pagText = [string]$payload.forma_pagamento
        if ($payload.valor_estimado_adultos) { $pagText += " (est. $($payload.valor_estimado_adultos))" }
        [void]$obsParts.Add($pagText)
    }
    if ($criancas -gt 0) {
        [void]$obsParts.Add("+$criancas criança(s) no quilo (R$ 99,90/kg)")
    }
    if ($cortesias -gt 0) {
        [void]$obsParts.Add("Até $cortesias cortesia(s) pela regra 1/10")
    }
    if ($totalSalao -gt 0) {
        [void]$obsParts.Add("$totalSalao pessoas no total no salão")
    }
    if ($payload.telefone_contato) {
        [void]$obsParts.Add("Contato: $([string]$payload.telefone_contato)")
    }
    if ($payload.observacoes) {
        [void]$obsParts.Add(([string]$payload.observacoes).Trim())
    }
    $obsFinal = ($obsParts.ToArray()) -join " | "

    $sheetPayload = [ordered]@{
        aba               = $targetAba
        data              = $dateBR
        horario           = $horario
        responsavel_grupo = $respGrupo
        servico           = $servico
        pagantes          = $adultos
        reembarque        = $reembarque
        status            = $status
        observacoes       = $obsFinal
    }

    $scriptUrl = if ($payload.apps_script_url -and -not [string]::IsNullOrWhiteSpace([string]$payload.apps_script_url)) {
        ([string]$payload.apps_script_url).Trim()
    } else {
        $cfg.appsScriptUrl
    }

    $savedToSheets = $false
    $sheetsError = ""
    if (-not [string]::IsNullOrWhiteSpace($scriptUrl)) {
        try {
            $jsonBody = $sheetPayload | ConvertTo-Json -Depth 5
            $respWeb = Invoke-RestMethod -Uri $scriptUrl -Method Post -Body ([System.Text.Encoding]::UTF8.GetBytes($jsonBody)) -ContentType "text/plain; charset=utf-8" -TimeoutSec 20
            if ($respWeb -and $respWeb.ok -eq $true) {
                $savedToSheets = $true
            } else {
                $sheetsError = if ($respWeb -and $respWeb.erro) { [string]$respWeb.erro } else { "Resposta inesperada do Apps Script." }
            }
        } catch {
            $sheetsError = $_.Exception.Message
            Write-Warning "Falha ao gravar no Apps Script: $sheetsError"
        }
    }

    $protoId = "AG-" + (Get-Date).ToString("ddMM-HHmm")
    $normalized = Normalize-SheetRecord ([ordered]@{
        Data              = $dateBR
        Horario           = $horario
        Responsavel_Grupo = $respGrupo
        Servico           = $servico
        Pagantes_Pax      = [string]$adultos
        Reembarque        = $reembarque
        Status            = $status
        Observacoes       = $obsFinal
    }) $targetAba $protoId (if ($savedToSheets) { "google_sheets" } else { "local_pendente" })

    if (-not $savedToSheets) {
        $pending = Load-PendingBookings
        [void]$pending.Add([ordered]@{
            ID                = $protoId
            Aba               = $targetAba
            Data              = $dateBR
            Horario           = $horario
            Responsavel_Grupo = $respGrupo
            Servico           = $servico
            Pagantes_Pax      = [string]$adultos
            Reembarque        = $reembarque
            Status            = $status
            Observacoes       = $obsFinal
            Registrado_Em     = (Get-Date).ToString("dd/MM/yyyy HH:mm")
        })
        Save-PendingBookings $pending
    }

    # Invalidate cache so next read fetches live data from Google Sheets
    $script:SheetsCache = $null

    return [ordered]@{
        ok                     = $true
        gravado_google_sheets  = $savedToSheets
        pendente_sincronizacao = (-not $savedToSheets)
        erro_apps_script       = $sheetsError
        aba                    = $targetAba
        spreadsheet_url        = $cfg.spreadsheetUrl
        mensagem               = if ($savedToSheets) { "Agendamento gravado diretamente na planilha Google Sheets (aba $targetAba)." } else { "Agendamento registrado e aguardando sincronização na planilha Google Sheets (aba $targetAba)." }
        agendamento            = $normalized
    }
}

function Escape-CsvCell([string]$val) {
    if ($null -eq $val) { return "" }
    $s = $val -replace "`r`n", " " -replace "`n", " " -replace "`r", " "
    if ($s.Contains(",") -or $s.Contains('"')) {
        return '"' + ($s -replace '"', '""') + '"'
    }
    return $s
}

function Build-ExportCsvBytes($snap) {
    $sb = New-Object System.Text.StringBuilder
    [void]$sb.AppendLine("Aba,Data,Horário,Responsável / Grupo,Serviço,Pagantes (Pax),Reembarque,Status,Observações")
    foreach ($r in $snap.agendamentos) {
        $cols = @(
            (Escape-CsvCell $r.Aba),
            (Escape-CsvCell $r.Data),
            (Escape-CsvCell $r.Horario),
            (Escape-CsvCell $r.Responsavel_Grupo),
            (Escape-CsvCell $r.Servico),
            (Escape-CsvCell $r.Pagantes_Pax),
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

$cfgBoot = Load-SheetsConfig
$listener = New-Object System.Net.HttpListener
$prefix = "http://localhost:$Port/"
$listener.Prefixes.Add($prefix)
$listener.Start()

Write-Host "==================================================================" -ForegroundColor Green
Write-Host " Restaurante Rancho do Tio Le - WhatsApp Atendimento IA" -ForegroundColor Yellow
Write-Host " Servidor ativo em: $prefix" -ForegroundColor Cyan
Write-Host " Google Sheets ID:  $($cfgBoot.spreadsheetId)" -ForegroundColor White
Write-Host " Planilha URL:      $($cfgBoot.spreadsheetUrl)" -ForegroundColor White
Write-Host " Pressione Ctrl+C para encerrar." -ForegroundColor Gray
Write-Host "==================================================================" -ForegroundColor Green

try {
    while ($listener.IsListening) {
        $context = $listener.GetContext()
        $req = $context.Request
        $res = $context.Response
        $path = [System.Uri]::UnescapeDataString($req.Url.AbsolutePath)

        try {
            if ($path -eq "/api/agendamentos" -and $req.HttpMethod -eq "GET") {
                $q = Parse-QueryString $req.Url.Query
                $force = ($q.ContainsKey("refresh") -and $q["refresh"] -eq "1")
                $snap = Fetch-GoogleSheetsSnapshot $force

                if ($q.ContainsKey("aba") -or $q.ContainsKey("data") -or $q.ContainsKey("q")) {
                    $abaF = if ($q.ContainsKey("aba")) { $q["aba"] } else { "" }
                    $dataF = if ($q.ContainsKey("data")) { $q["data"] } else { "" }
                    $qF = if ($q.ContainsKey("q")) { $q["q"] } else { "" }
                    $filtered = Search-Bookings $qF $dataF $abaF $false
                    Send-JsonResponse $res ([ordered]@{
                        ok                     = $true
                        fonte                  = $snap.fonte
                        spreadsheet_id         = $snap.spreadsheet_id
                        spreadsheet_url        = $snap.spreadsheet_url
                        spreadsheet_title      = $snap.spreadsheet_title
                        apps_script_configured = $snap.apps_script_configured
                        synced_at              = $snap.synced_at
                        capacidade_total       = $snap.capacidade_total
                        abas                   = $snap.abas
                        total_registros        = $filtered.total_encontrado
                        pendentes_locais       = $snap.pendentes_locais
                        agendamentos           = $filtered.agendamentos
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
                $saved = Register-Booking $payload
                Send-JsonResponse $res $saved 201
            }
            elseif ($path -eq "/api/disponibilidade" -and $req.HttpMethod -eq "GET") {
                $q = Parse-QueryString $req.Url.Query
                $pessoas = 0
                if ($q.ContainsKey("pessoas")) { [void][int]::TryParse($q["pessoas"], [ref]$pessoas) }
                $dataParam = if ($q.ContainsKey("data")) { $q["data"] } else { "" }
                $horaParam = if ($q.ContainsKey("horario")) { $q["horario"] } else { "" }
                $force = ($q.ContainsKey("refresh") -and $q["refresh"] -eq "1")
                $avail = Check-Availability $dataParam $horaParam $pessoas $force
                Send-JsonResponse $res $avail 200
            }
            elseif ($path -eq "/api/consultar" -and $req.HttpMethod -eq "GET") {
                $q = Parse-QueryString $req.Url.Query
                $qParam = if ($q.ContainsKey("q")) { $q["q"] } else { "" }
                $dataParam = if ($q.ContainsKey("data")) { $q["data"] } else { "" }
                $abaParam = if ($q.ContainsKey("aba")) { $q["aba"] } else { "" }
                $force = ($q.ContainsKey("refresh") -and $q["refresh"] -eq "1")
                $resSearch = Search-Bookings $qParam $dataParam $abaParam $force
                Send-JsonResponse $res $resSearch 200
            }
            elseif ($path -eq "/api/config" -and $req.HttpMethod -eq "GET") {
                $cfgNow = Load-SheetsConfig
                Send-JsonResponse $res ([ordered]@{
                    ok               = $true
                    spreadsheetId    = $cfgNow.spreadsheetId
                    spreadsheetUrl   = $cfgNow.spreadsheetUrl
                    spreadsheetTitle = $cfgNow.spreadsheetTitle
                    appsScriptUrl    = $cfgNow.appsScriptUrl
                }) 200
            }
            elseif ($path -eq "/api/config" -and $req.HttpMethod -eq "POST") {
                $reader = New-Object System.IO.StreamReader($req.InputStream, [System.Text.Encoding]::UTF8)
                $body = $reader.ReadToEnd()
                $reader.Close()
                $payload = $body | ConvertFrom-Json
                $updated = Save-AppsScriptUrl ([string]$payload.appsScriptUrl)
                $script:SheetsCache = $null
                Send-JsonResponse $res ([ordered]@{
                    ok            = $true
                    appsScriptUrl = $updated.appsScriptUrl
                }) 200
            }
            elseif ($path -eq "/api/csv" -and $req.HttpMethod -eq "GET") {
                $snap = Fetch-GoogleSheetsSnapshot $true
                $bytes = Build-ExportCsvBytes $snap
                $downloadName = "Agendamentos Rancho do Tio Le (Google Sheets).csv"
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
                    ".gs"   { "text/plain; charset=utf-8" }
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
