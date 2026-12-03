# freeze-check v2 for Windows PowerShell: the same scan as freeze-check.sh, no Git Bash needed.
#
# Downloads the first 256 KB of public test files of hosting providers and shows which networks
# freeze from your connection. Writes the same results file (format v2) as the bash version.
#
# Usage (Windows 10 or 11, PowerShell 5.1 or newer; uses the curl.exe that ships with Windows):
#   powershell -ExecutionPolicy Bypass -File freeze-check.ps1 scan [--quick]
#
# Options:
#   --quick           one point per network (205 files) instead of all 435
#   --wait            start now, turn the VPN off afterwards: waits up to 10 min for a Russian address
#   --any-country     run even if the connection does not exit in Russia
#   --out FILE        results file (default: results\scan-<date>.tsv next to this script)
#   --no-retry        do not re-check points that failed (default: 2 more attempts each)
#   --no-route-check  skip the bypass check (asks ident.me which country it sees you in)
#   --no-ask          do not ask for the connection type at the end
#   --use-proxy       allow the proxy settings from the environment
#   --label TEXT      free-form note saved in the results
#   --link KIND       connection type without the question: home, mobile or office
#   --stream          also print a service line for every checked point (for the freeze-check app)
#
# Only `scan` is here. url, cdn, owner, serve, summary and check-targets are in freeze-check.sh.
# Privacy: nothing is uploaded anywhere; the results stay with you and hold no IP address of yours.
# Asked over the network besides the test files: ipinfo.io (your country and network name),
# cloudflare.com/cdn-cgi/trace if ipinfo is silent, ident.me for the bypass check.
# These services see your address like any website. The script never writes or prints it.

$ErrorActionPreference = 'Stop'
try { [Console]::OutputEncoding = [Text.Encoding]::UTF8 } catch { }
$Here = Split-Path -Parent $MyInvocation.MyCommand.Path
$Inv = [Globalization.CultureInfo]::InvariantCulture
$Version = 2
$Limit = 262144
$SlowMin = 65536
function EnvOr($name, $default) { $v = [Environment]::GetEnvironmentVariable($name); if ($v) { $v } else { $default } }
$MaxT = [int](EnvOr 'MAXT' 40)
$Jobs = [int](EnvOr 'JOBS' 16)
$RetryJobs = [int](EnvOr 'RETRY_JOBS' 4)
$RetryPause = [double]::Parse((EnvOr 'RETRY_PAUSE' '2'), $Inv)
$Targets = EnvOr 'FREEZE_TARGETS' (Join-Path $Here 'targets.tsv')
$IpInfo = EnvOr 'FREEZE_IPINFO' 'https://ipinfo.io'
$Trace = EnvOr 'FREEZE_TRACE' 'https://www.cloudflare.com/cdn-cgi/trace'
$IpEcho = EnvOr 'FREEZE_IPECHO' 'https://ident.me/json'
$Nets15 = '16276:OVH 63023:GTHost 36352:HostPapa 14061:DigitalOcean 9009:M247 20473:Vultr 62240:Clouvider 42708:Glesys 20860:iomart 24940:Hetzner 12876:Scaleway 53667:FranTech 62563:GlobalTeleHost 42831:UK_Dedicated 199741:TransitX'.Split(' ')

$Stream = $false
# --stream: service lines for the app (docs/app/stream-protocol.md). No-ops without --stream.
function Emit([string]$s) { if ($Stream) { [Console]::Out.Write("@fc $s`n"); [Console]::Out.Flush() } }
function Quit([int]$code, [string]$outcome) { Emit "end $outcome code=$code"; exit $code }
function Fail($m) { Write-Host "freeze-check: $m"; Quit 2 'error' }
trap { Write-Host "freeze-check: $_"; Quit 1 'error' }
function Help {       # the comment block at the top of this file
    foreach ($l in [IO.File]::ReadAllLines($PSCommandPath, [Text.Encoding]::UTF8)) {
        if (-not $l.StartsWith('#')) { break }
        Write-Host ($l -replace '^# ?', '')
    }
}

# ---- arguments (the same names as in freeze-check.sh) ----
$Cmd = 'help'
if ($args.Count -gt 0) { $Cmd = [string]$args[0] }
if ($Cmd -in 'help', '-h', '--help', '') { Help; exit 0 }
if ($Cmd -ne 'scan') { Fail "only 'scan' works in the PowerShell version; '$Cmd' is in freeze-check.sh (Git Bash, Linux, macOS)" }
$Quick = $false; $Wait = $false; $Any = $false; $Out = ''; $Label = ''; $Retry = 2; $LinkOpt = ''
$RouteCheck = $true; $Ask = $true; $UseProxy = $false
for ($i = 1; $i -lt $args.Count; $i++) {
    $a = [string]$args[$i]
    if ($a -eq '--quick') { $Quick = $true }
    elseif ($a -eq '--wait') { $Wait = $true }
    elseif ($a -eq '--any-country') { $Any = $true }
    elseif ($a -eq '--no-retry') { $Retry = 0 }
    elseif ($a -eq '--no-route-check') { $RouteCheck = $false }
    elseif ($a -eq '--no-ask') { $Ask = $false }
    elseif ($a -eq '--use-proxy') { $UseProxy = $true }
    elseif ($a -eq '--stream') { $Stream = $true }
    elseif ($a -eq '--link') { $i++; if ($i -lt $args.Count) { $LinkOpt = [string]$args[$i] } }
    elseif ($a -eq '--out') { $i++; if ($i -lt $args.Count) { $Out = [string]$args[$i] } }
    elseif ($a -eq '--label') { $i++; if ($i -lt $args.Count) { $Label = [string]$args[$i] } }
    else { Fail "unknown option $a" }
}
if ($LinkOpt -and $LinkOpt -notin 'home', 'mobile', 'office') { Fail '--link needs home, mobile or office' }
Emit 'start 2'

# ---- curl: the one that ships with Windows ----
$Curl = Join-Path $env:SystemRoot 'System32\curl.exe'
if (-not (Test-Path -LiteralPath $Curl)) {
    $c = Get-Command curl.exe -ErrorAction SilentlyContinue
    if ($c) { $Curl = $c.Source } else { Fail 'curl.exe was not found. It ships with Windows 10 (1803 and newer) and Windows 11.' }
}
$verLine = [string](& $Curl -V 2>$null | Select-Object -First 1)
$CurlV = 'unknown'
if ($verLine -match '^curl (\S+)') { $CurlV = ($Matches[1] -replace '[^0-9A-Za-z.\-]', '') }
$vp = $CurlV.Split('.')
$vOk = $false
if ($vp.Count -ge 2 -and $vp[0] -match '^\d+$' -and $vp[1] -match '^\d+$') { $vOk = ([int]$vp[0] -gt 7) -or ([int]$vp[0] -eq 7 -and [int]$vp[1] -ge 63) }
if (-not $vOk) { Fail "curl 7.63 or newer is needed, yours is '$CurlV'. Install Windows updates and run again." }
# (Backend) in brackets = built in, but not the one in use
$inUse = $verLine -replace '\([^)]*\)', ''
$Tls = 'unknown'
if ($inUse -match 'Schannel') { $Tls = 'schannel' } elseif ($inUse -match 'LibreSSL') { $Tls = 'libressl' } elseif ($inUse -match 'OpenSSL|BoringSSL|quictls|AWS-LC') { $Tls = 'openssl' }
$ProxyEnv = 'no'
foreach ($k in [Environment]::GetEnvironmentVariables().Keys) { if ($k -match '^(https?|all)_proxy$' -and [Environment]::GetEnvironmentVariable($k)) { $ProxyEnv = 'yes' } }
# Every request: no proxy from the environment unless --use-proxy, and no certificate revocation
# check with Schannel, where it often fails and would look like a block.
$Base = @()
if (-not $UseProxy) { $Base += @('--noproxy', '*') }
if ($Tls -eq 'schannel') { $Base += '--ssl-no-revoke' }
if ($UseProxy -and $ProxyEnv -eq 'yes') { $ProxyEnv = 'used' }

function CurlText([string[]]$more) {
    try { return ((& $Curl @Base -s -m 8 @more 2>$null) -join "`n") } catch { return '' }
}
function Country {
    $f = [Environment]::GetEnvironmentVariable('FREEZE_COUNTRY'); if ($f) { return $f }
    $c = (CurlText @("$IpInfo/country")).Trim()
    if ($c -cnotmatch '^[A-Z]{2}$') {
        $c = ''
        foreach ($l in (CurlText @($Trace)).Split("`n")) { if ($l.Trim() -cmatch '^loc=([A-Z]{2})$') { $c = $Matches[1] } }
    }
    return $c
}
function Network {
    if ([Environment]::GetEnvironmentVariable('FREEZE_COUNTRY') -and -not [Environment]::GetEnvironmentVariable('FREEZE_IPINFO')) { return (EnvOr 'FREEZE_NET' 'unknown') }
    $o = ((CurlText @("$IpInfo/org")).Split("`n")[0] -replace "[`r`t=]", '').Trim()
    if ($o.Length -gt 80) { $o = $o.Substring(0, 80) }
    if ($o -match '^AS\d+') { return $o } else { return 'unknown' }
}
# Bypass check: ident.me sits in Hetzner, one of the frozen networks; its answer is short and
# passes the freeze. We ask it which country it sees us in and read only the two-letter code from
# the answer. If the code is not RU, traffic to that network goes around the filter (router,
# system proxy, split tunnel). The address in the answer is never stored, printed or sent anywhere.
function RouteCheck {
    $c = ''
    if ((CurlText @($IpEcho)) -cmatch '"cc"\s*:\s*"([A-Z]{2})"') { $c = $Matches[1] }
    if ($c -cnotmatch '^[A-Z]{2}$') { return 'unknown' }
    if ($c -eq 'RU') { return 'direct' }
    return 'split'
}

# ---- one probe, run in parallel workers ----
# Returns: verdict bytes stage http rc t_dns t_tcp t_tls t_first t_total ipv redirects (tab-separated).
# verdict and stage follow the same rules as probe() in freeze-check.sh.
$Worker = {
    param([string]$curl, [string[]]$base, [string]$url, [int]$limit, [int]$slow, [int]$maxt, [double]$pause)
    try {
        if ($pause -gt 0) { Start-Sleep -Milliseconds ([int]($pause * 1000)) }
        $ci = [Globalization.CultureInfo]::InvariantCulture
        $wf = '%{stderr}%{http_code}|%{time_namelookup}|%{time_connect}|%{time_appconnect}|%{time_starttransfer}|%{time_total}|%{remote_ip}|%{num_redirects}'
        $a = @($base) + @('-sk', '-r', "0-$($limit - 1)", '--connect-timeout', '8', '--speed-time', '6', '--speed-limit', '1', '-m', "$maxt", '-w', $wf, $url)
        $psi = New-Object Diagnostics.ProcessStartInfo
        $psi.FileName = $curl
        $psi.Arguments = (($a | ForEach-Object { '"' + ($_ -replace '"', '\"') + '"' }) -join ' ')
        $psi.UseShellExecute = $false; $psi.CreateNoWindow = $true
        $psi.RedirectStandardOutput = $true; $psi.RedirectStandardError = $true
        $p = [Diagnostics.Process]::Start($psi)
        $errTask = $p.StandardError.ReadToEndAsync()
        $s = $p.StandardOutput.BaseStream
        $buf = New-Object byte[] 65536
        $got = 0
        while ($got -lt $limit) {
            $n = $s.Read($buf, 0, [Math]::Min($buf.Length, $limit - $got))
            if ($n -le 0) { break }
            $got += $n
        }
        # Like `head -c`: close our end, curl gets a write error and still prints the -w line.
        if ($got -ge $limit) { try { $s.Close() } catch { } }
        if (-not $p.WaitForExit(($maxt + 15) * 1000)) { try { $p.Kill() } catch { }; $p.WaitForExit() }
        $rc = $p.ExitCode
        $w = ''
        foreach ($l in ([string]$errTask.Result).Split("`n")) { if ($l.Trim()) { $w = $l.Trim() } }
        $f = $w.Split('|')
        $num = { param($x) $v = 0.0; [void][double]::TryParse([string]$x, [Globalization.NumberStyles]::Float, $ci, [ref]$v); $v }
        $http = '000'; $d = 0.0; $c = 0.0; $ap = 0.0; $fi = 0.0; $t = 0.0; $ip = ''; $red = '0'
        if ($f.Count -ge 8) {
            if ($f[0] -match '^\d{3}$') { $http = $f[0] }
            $d = & $num $f[1]; $c = & $num $f[2]; $ap = & $num $f[3]; $fi = & $num $f[4]; $t = & $num $f[5]
            $ip = $f[6]; if ($f[7] -match '^\d+$') { $red = $f[7] }
        }
        if ($got -ge $limit -or ($rc -eq 0 -and $got -gt 0)) { $v = 'PASS' }
        elseif ($got -ge $slow) { $v = 'SLOW' }
        elseif ($got -gt 0) { $v = 'FROZEN' }
        else { $v = 'NONE' }
        $hs = $url -match '^https://'
        $hostPart = ($url -replace '^[a-zA-Z]+://', '').Split('/')[0]
        if ($hostPart.Contains('@')) { $hostPart = $hostPart.Substring($hostPart.LastIndexOf('@') + 1) }
        # a URL with a literal address needs no DNS, so its failure is never "dns"
        $lit = $hostPart.StartsWith('[') -or ($hostPart -match '^\d+\.\d+\.\d+\.\d+(:\d+)?$')
        if ($d -eq 0 -and $c -eq 0 -and -not $lit) { $st = 'dns' }
        elseif ($c -eq 0) { $st = 'tcp' }
        elseif ($hs -and $ap -eq 0) { $st = 'tls' }
        elseif ($http -eq '000' -and $got -eq 0) { $st = 'noreply' }
        elseif ($http -ne '000' -and $http -ne '200' -and $http -ne '206') { $st = 'http' }
        elseif ($rc -eq 0 -and $got -eq 0) { $st = 'empty' }
        elseif ($v -eq 'PASS' -or $v -eq 'SLOW') { $st = 'ok' }
        else { $st = 'body' }
        # curl 8 reports t_tcp = 0 also when TCP opened but TLS did not finish. A TLS error means the
        # connection was there; a refused connection stays tcp; a timeout cannot tell: if a plain TCP
        # connection to the same port opens now, the stage is tcp_or_tls.
        if ($st -eq 'tcp' -and $hs) {
            if ($rc -eq 35 -or $rc -eq 56) { $st = 'tls' }
            elseif ($rc -ne 7) {
                $hp = $hostPart; if ($hp -notmatch ':\d+$') { $hp = "${hp}:443" }
                $o2 = ''
                try { $o2 = [string](& $curl @base -s -o NUL -m 3 --connect-timeout 3 -w '%{time_connect}' "http://$hp/" 2>$null) } catch { }
                if ((& $num $o2) -gt 0) { $st = 'tcp_or_tls' }
            }
        }
        $ms = { param($x) [int][Math]::Floor($x * 1000 + 0.5) }
        $ipv = '-'; if ($ip -match ':') { $ipv = '6' } elseif ($ip -match '\d') { $ipv = '4' }
        return (@($v, $got, $st, $http, $rc, (& $ms $d), (& $ms $c), (& $ms $ap), (& $ms $fi), (& $ms $t), $ipv, $red) -join "`t")
    } catch { return '' }
}

# Run the worker over a list of targets, $n at a time. Returns a hashtable url -> list of result strings.
# One service line for the app: 17 fields, the same as a result row without tries.
function EmitRow([string]$kind, $t, [string]$r) {
    $f = $r.Split("`t")
    $cells = @($f[0], $f[1], $t.asn, $t.owner, $t.brand, $t.country, $t.url, $f[2], $f[3]) + $f[4..11]
    Emit ($kind + ' ' + ($cells -join "`t"))
}
# Runs the probes of a list, $n at a time. Results are taken as soon as a probe is done (not in the
# order they were started), so the app sees every point right away.
function RunProbes($list, [int]$n, [double]$pause, [string]$what, [string]$kind) {
    $pool = [RunspaceFactory]::CreateRunspacePool(1, [Math]::Max(1, $n)); $pool.Open()
    $jobs = New-Object Collections.Generic.List[object]
    foreach ($tg in $list) {
        $ps = [PowerShell]::Create().AddScript($Worker).AddArgument($Curl).AddArgument([string[]]$Base).AddArgument($tg.url).AddArgument($Limit).AddArgument($SlowMin).AddArgument($MaxT).AddArgument($pause)
        $ps.RunspacePool = $pool
        $jobs.Add(@{ ps = $ps; h = $ps.BeginInvoke(); t = $tg; done = $false })
    }
    $res = @{}; $done = 0; $left = $jobs.Count
    while ($left -gt 0) {
        $any = $false
        foreach ($j in $jobs) {
            if ($j.done -or -not $j.h.IsCompleted) { continue }
            $any = $true; $j.done = $true; $left--
            $r = ''
            try { $x = $j.ps.EndInvoke($j.h); if ($x.Count -gt 0) { $r = [string]$x[0] } } catch { $r = '' }
            $j.ps.Dispose()
            $u = $j.t.url
            if (-not $res.ContainsKey($u)) { $res[$u] = New-Object Collections.Generic.List[string] }
            $res[$u].Add($r)
            if ($kind -and (RowOk $r)) { EmitRow $kind $j.t $r }
            $done++
            if ($done % 50 -eq 0) { Write-Host "  $what`: $done of $(@($list).Count)" }
        }
        if (-not $any) { Start-Sleep -Milliseconds 50 }
    }
    $pool.Close()
    return $res
}
function RowOk([string]$r) {
    $f = $r.Split("`t")
    return ($f.Count -eq 12 -and $f[0] -cmatch '^(PASS|SLOW|FROZEN|NONE)$' -and $f[1] -match '^\d+$' -and
        $f[2] -cmatch '^(dns|tcp|tcp_or_tls|tls|noreply|http|empty|body|ok)$' -and $f[3] -match '^\d{3}$')
}

# ---- before the scan ----
if (-not (Test-Path -LiteralPath $Targets)) { Fail "no target list at $Targets (download targets.tsv next to this script)" }
if (-not $Out) {
    $rd = Join-Path $Here 'results'
    if (-not (Test-Path -LiteralPath $rd)) { [void](New-Item -ItemType Directory -Path $rd) }
    $Out = Join-Path $rd ("scan-" + (Get-Date).ToUniversalTime().ToString('yyyyMMdd-HHmm') + '.tsv')
}
$Out = $ExecutionContext.SessionState.Path.GetUnresolvedProviderPathFromPSPath($Out)
$outDir = Split-Path -Parent $Out
if (-not (Test-Path -LiteralPath $outDir -PathType Container)) { Fail "folder '$outDir' does not exist (--out)" }
if (Test-Path -LiteralPath $Out -PathType Container) { Fail "'$Out' is a folder; give a file name (--out)" }
try { $probeFile = "$Out.part." + [IO.Path]::GetRandomFileName(); [IO.File]::WriteAllText($probeFile, ''); Remove-Item -LiteralPath $probeFile }
catch { Fail "cannot write to '$outDir' (--out)" }

if ($ProxyEnv -eq 'yes') { Write-Host 'A proxy is set in your environment (HTTPS_PROXY/HTTP_PROXY/ALL_PROXY). Ignoring it: connecting directly.'; Emit 'warn proxy-ignored' }
if ($ProxyEnv -eq 'used') { Write-Host 'Proxy settings from your environment are allowed (--use-proxy): this may measure the proxy, not your ISP.'; Emit 'warn proxy-used' }
$C = Country
if ($C -ne 'RU' -and $Wait) {
    $shown = $C; if (-not $shown) { $shown = 'unknown' }
    Write-Host "Connection exits in '$shown'. Turn the VPN off now; waiting up to 10 minutes..."
    for ($k = 0; $k -lt 120 -and $C -ne 'RU'; $k++) { Start-Sleep -Seconds 5; $C = Country }
    if ($C -eq 'RU') { Write-Host 'Russian address seen, starting.' }
}
if ($C -ne 'RU' -and -not $Any) {
    $shown = $C; if (-not $shown) { $shown = 'unknown' }
    Write-Host "Your connection exits in '$shown', not in Russia."
    Write-Host 'Turn the VPN off and run again, or add --wait and turn it off after starting. To run anyway: --any-country'
    Quit 2 'refused-country'
}
$Net = Network
$Route = 'off'; if ($RouteCheck) { $Route = RouteCheck }
$Date = (Get-Date).ToUniversalTime().ToString('yyyy-MM-ddTHH:mm:ssZ')
$shownC = $C; if (-not $shownC) { $shownC = 'unknown' }
Write-Host "Country: $shownC. Network: $Net. Bypass check: $Route."
$cc2 = $C; if ($cc2 -cnotmatch '^[A-Z]{2}$') { $cc2 = '??' }
Emit "info country=$cc2 route=$Route"
if ($Route -eq 'split' -and $C -eq 'RU') {
    Emit 'warn route-split'
    Write-Host 'WARNING: a server in Hetzner sees a non-Russian address: part of your traffic goes around the filter'
    Write-Host '(VPN rules on the router, a proxy, a VPN app with split routing). The scan will run, but it will not'
    Write-Host 'show your ISP filter. Better stop (Ctrl+C), turn the bypass off and start again.'
}

# ---- targets ----
$all = New-Object Collections.Generic.List[object]
$seenHeader = $false
foreach ($l in [IO.File]::ReadAllLines($Targets, [Text.Encoding]::UTF8)) {
    $l = $l.TrimEnd("`r")
    if (-not $l -or $l.StartsWith('#')) { continue }
    if (-not $seenHeader) { $seenHeader = $true; continue }     # the column names
    $f = $l.Split("`t")
    if ($f.Count -lt 5) { continue }
    $ab = ''; if ($f.Count -ge 8) { $ab = $f[7] }
    $all.Add([pscustomobject]@{ asn = $f[0]; owner = $f[1]; brand = $f[2]; country = $f[3]; url = $f[4]; abroad = $ab })
}
$Mode = 'full'
$list = $all.ToArray()
if ($Quick) {
    $Mode = 'quick'; $seenAsn = @{}
    $list = @($all.ToArray() | Where-Object { if ($seenAsn.ContainsKey($_.asn)) { $false } else { $seenAsn[$_.asn] = 1; $true } })
}
$Expected = $list.Count
$RetryH = 'off'; if ($Retry -gt 0) { $RetryH = "$Retry" }
Emit "plan mode=$Mode total=$Expected retry=$RetryH"
Write-Host "Checking $Expected points, $Jobs at a time, up to ${MaxT}s each..."

# ---- main pass, then re-checks of everything that did not download ----
$first = RunProbes $list $Jobs 0 'checked' 'row'
$rows = New-Object Collections.Generic.List[object]
$MissPoints = 0
foreach ($tg in $list) {
    $r = ''; if ($first.ContainsKey($tg.url)) { $r = $first[$tg.url][0] }
    if (-not (RowOk $r)) { $MissPoints++; continue }
    $f = $r.Split("`t")
    $rows.Add([pscustomobject]@{ t = $tg; verdict = $f[0]; bytes = $f[1]; stage = $f[2]; http = $f[3]; rest = ($f[4..11] -join "`t"); tries = '0/1' })
}
if ($MissPoints -gt 0) { Write-Host "WARNING: $MissPoints of $Expected point(s) gave no result."; Emit 'warn missing-points' }
$failed = @($rows | Where-Object { $_.stage -ne 'ok' })
$MissRetry = 0
if ($Retry -gt 0 -and $failed.Count -ge 20 -and $failed.Count -eq $rows.Count) {
    Write-Host "WARNING: nothing downloaded at all ($($failed.Count) points). Check that the connection works. Re-checks are skipped."
    Emit 'warn nothing-downloaded'; Emit 'retry-skip skipped'
    $RetryH = 'skipped'
    foreach ($x in $failed) { $x.tries = '1/1' }
}
elseif ($Retry -gt 0 -and $failed.Count -gt 0) {
    Write-Host "Re-checking $($failed.Count) point(s) that did not download: $Retry more time(s), $RetryJobs at a time..."
    Emit "retry-start $($failed.Count)"
    $bad = @{}; $okc = @{}; $seen = @{}
    for ($round = 1; $round -le $Retry; $round++) {
        $again = RunProbes @($failed | ForEach-Object { $_.t }) $RetryJobs $RetryPause "re-check $round" 'retry'
        foreach ($x in $failed) {
            $u = $x.t.url; $r = ''
            if ($again.ContainsKey($u)) { $r = $again[$u][0] }
            if (-not (RowOk $r)) { $MissRetry++; continue }
            $seen[$u] = 1 + [int]$seen[$u]
            if ($r.Split("`t")[2] -eq 'ok') { $okc[$u] = 1 + [int]$okc[$u] } else { $bad[$u] = 1 + [int]$bad[$u] }
        }
    }
    foreach ($x in $failed) {
        $u = $x.t.url
        if ([int]$okc[$u] -gt 0) { $x.verdict = 'FLAKY' }
        $x.tries = "$(1 + [int]$bad[$u])/$(1 + [int]$seen[$u])"
    }
    if ($MissRetry -gt 0) { Write-Host "WARNING: $MissRetry re-check(s) gave no result; those points are counted as not re-checked."; Emit 'warn missing-retries' }
}
else {
    foreach ($x in $failed) { $x.tries = '1/1' }
    if ($Retry -gt 0) { Emit 'retry-start 0' } else { Emit 'retry-skip off' }
}

# ---- save first, ask second: Ctrl+C at the question must not lose the scan ----
$Link = '-'; if ($LinkOpt) { $Link = $LinkOpt }
function SaveOut {
    $lab = $Label; if (-not $lab) { $lab = '-' }
    $lab = ($lab -replace '=', ':') -replace "[`t`r`n]", ' '
    $cc = $C; if (-not $cc) { $cc = '?' }
    $head = "# freeze-check scan country=$cc label=$lab date=$Date v=$Version mode=$Mode net=$Net link=$Link route=$Route proxy_env=$ProxyEnv tls=$Tls os=windows jobs=$Jobs retry=$RetryH expected=$Expected missing=$MissPoints missing_retries=$MissRetry curl=$CurlV impl=ps"
    $sb = New-Object Text.StringBuilder
    [void]$sb.Append($head).Append("`n")
    [void]$sb.Append(('verdict bytes asn owner brand country url stage http rc t_dns t_tcp t_tls t_first t_total ipv redirects tries'.Split(' ') -join "`t")).Append("`n")
    foreach ($x in $rows) {
        [void]$sb.Append((@($x.verdict, $x.bytes, $x.t.asn, $x.t.owner, $x.t.brand, $x.t.country, $x.t.url, $x.stage, $x.http, $x.rest, $x.tries) -join "`t")).Append("`n")
    }
    $tmp = "$Out.part." + [IO.Path]::GetRandomFileName()
    try {
        [IO.File]::WriteAllText($tmp, $sb.ToString(), (New-Object Text.UTF8Encoding $false))
        Move-Item -LiteralPath $tmp -Destination $Out -Force
        Emit "saved $Out"
    } catch {
        try { Remove-Item -LiteralPath $tmp -ErrorAction SilentlyContinue } catch { }
        Fail "could not save $Out (is it open in another program?)"
    }
}
SaveOut
$interactive = $false
try { $interactive = [Environment]::UserInteractive -and -not [Console]::IsInputRedirected } catch { }
if ($Ask -and $interactive -and -not $LinkOpt) {
    Write-Host ''
    Write-Host 'What connection was this? 1 home, 2 mobile or phone hotspot, 3 office, Enter to skip'
    $ans = Read-Host 'Какое это подключение? 1 домашний, 2 мобильный или раздача, 3 офис, Enter - пропустить'
    if ($ans -eq '1') { $Link = 'home' } elseif ($ans -eq '2') { $Link = 'mobile' } elseif ($ans -eq '3') { $Link = 'office' }
    if ($Link -ne '-') { SaveOut }
}

# ---- summary: the same lines as freeze-check.sh prints for a v2 file ----
$hasAb = @($all.ToArray() | Where-Object { $_.abroad }).Count -gt 0
$cnt = @{ PASS = 0; SLOW = 0; FROZEN = 0; NONE = 0; ERR = 0; FLAKY = 0 }
$total = @{}; $nbad = @{}; $name = @{}; $brands = @{}; $ut = @{}; $ug = @{}; $stg = @{}; $hc = @{}
$okPts = 0; $nDead = 0
foreach ($x in $rows) {
    $a = $x.t.asn
    $good = ($x.stage -eq 'ok' -or $x.verdict -eq 'FLAKY')
    $dead = ($hasAb -and -not $good -and $x.t.abroad -and $x.t.abroad -ne 'PASS')
    if ($dead) { $nDead++ }
    else {
        $total[$a] = 1 + [int]$total[$a]; if (-not $good) { $nbad[$a] = 1 + [int]$nbad[$a] }
        $name[$a] = $x.t.owner
        if (-not $brands.ContainsKey($a)) { $brands[$a] = New-Object Collections.Generic.List[string] }
        if (-not $brands[$a].Contains($x.t.brand)) { $brands[$a].Add($x.t.brand) }
    }
    if ($x.verdict -eq 'FLAKY') { $cnt.FLAKY++ } elseif ($x.stage -eq 'http' -or $x.stage -eq 'empty') { $cnt.ERR++ } else { $cnt[$x.verdict]++ }
    if ($good) { $okPts++ } else { $stg[$x.stage] = 1 + [int]$stg[$x.stage]; if ($x.stage -eq 'http') { $hc[$x.http] = 1 + [int]$hc[$x.http] } }
    if (-not $hasAb -or $x.t.abroad -eq 'PASS') { $ut[$a] = 1 + [int]$ut[$a]; if ($good) { $ug[$a] = 1 + [int]$ug[$a] } }
}
$abroadRun = ($C -cmatch '^[A-Z]{2}$' -and $C -ne 'RU')
if ($C -cnotmatch '^[A-Z]{2}$') { Write-Host ''; Write-Host 'NOTE: the script could not tell which country this run was made from (the lookups did not answer).' }
if ($abroadRun) { Write-Host ''; Write-Host "NOTE: this run was made from $C, not from Russia: it does not show a Russian filter." }
elseif ($Route -eq 'split') {
    Write-Host ''
    Write-Host 'WARNING: part of your traffic seems to go around the filter (route=split): a server in Hetzner'
    Write-Host 'saw a non-Russian address. Such a run does not show your ISP filter. Check the router, system'
    Write-Host 'proxy and VPN apps, then repeat. / Похоже, часть трафика идёт в обход: такой замер не показывает фильтр провайдера.'
}
Write-Host ''
Write-Host "$($rows.Count) points: $($cnt.PASS) downloaded, $($cnt.SLOW) slow but alive, $($cnt.FROZEN) frozen, $($cnt.NONE) got nothing, $($cnt.ERR) answered with an error or an empty file, $($cnt.FLAKY) flaky."
if ($cnt.FLAKY) { Write-Host "$($cnt.FLAKY) flaky: failed at first, downloaded on a retry (FLAKY, not counted as failed)." }
$blocked = @(); $mixed = @(); $allOk = 0
foreach ($a in $total.Keys) {
    $nm = [string]$name[$a]; if ($nm.Length -gt 34) { $nm = $nm.Substring(0, 34) }
    $line = '  {0,-9} {1,-34} {2,5}  {3}' -f $a, $nm, "$([int]$nbad[$a])/$($total[$a])", ($brands[$a] -join ', ')
    if ([int]$nbad[$a] -eq $total[$a]) { $blocked += [pscustomobject]@{ n = $total[$a]; line = $line } }
    elseif ([int]$nbad[$a] -gt 0) { $mixed += $line }
    else { $allOk++ }
}
Write-Host ''
Write-Host "BLOCKED networks ($($blocked.Count)) - every point there failed:"
foreach ($b in ($blocked | Sort-Object -Property n -Descending)) { Write-Host $b.line }
if ($mixed.Count) {
    Write-Host ''
    Write-Host "MIXED networks ($($mixed.Count)) - some points failed; repeat before trusting:"
    foreach ($m in $mixed) { Write-Host $m }
}
Write-Host ''
Write-Host "Networks where everything downloaded: $allOk"
Write-Host ''
Write-Host 'A network with one failed point may just have a dead test server: repeat, or check it from abroad.'
Write-Host 'FROZEN = connection opened, then stopped after a few KB: the TSPU freeze.'
Write-Host 'NONE   = nothing arrived: on mobile this is usually the same freeze (it hits before TLS ends).'
$parts = @(); foreach ($s in 'dns', 'tcp', 'tcp_or_tls', 'tls', 'noreply', 'http', 'empty', 'body') { if ($stg[$s]) { $parts += "$s $($stg[$s])" } }
if ($parts.Count) { Write-Host "Where the failed points stopped (column stage): $($parts -join ', ')." }
if ($stg['http']) {
    $codes = @($hc.Keys | Sort-Object { [int]$_ } | ForEach-Object { "HTTP $_ x$($hc[$_])" })
    Write-Host "Answered with an error instead of the file: $($stg['http']) point(s) ($($codes -join ', ')). Not the freeze: 403/451 usually"
    Write-Host 'mean the service itself is closed to Russia, 404 or a redirect means a dead test file (column verdict keeps the v1 value).'
}
if ($stg['empty']) { Write-Host "Answered with an empty file: $($stg['empty']) point(s). Not the freeze: the test file is broken." }
if ($nDead) { Write-Host "Left out of the network lists above: $nDead test file(s) that fail from abroad too (dead servers, not the filter)." }
$np = 0; $nb = 0; $names = @()
foreach ($e in $Nets15) {
    $q = $e.Split(':'); $a = 'AS' + $q[0]
    if (-not $ut.ContainsKey($a)) { continue }
    $np++; if (-not [int]$ug[$a]) { $nb++; $names += ($q[1] -replace '_', ' ') }
}
Write-Host ''
if ($np) {
    $nl = 'none'; if ($nb) { $nl = $names -join ', ' }
    Write-Host "The 15 networks from the article: did not download at all here: $nl ($nb of $np)"
}
if ($hasAb) {
    $nab = @($ut.Keys | Where-Object { -not [int]$ug[$_] }).Count
    Write-Host "Not downloaded here, but downloading from abroad (our control, Finland, 2026-11-25): $nab network(s)"
    if ($nab -le 1 -and -not $abroadRun -and $Route -ne 'split') {
        if ($Route -eq 'direct') { Write-Host 'Almost nothing failed, and a server in Hetzner saw a Russian address: this connection looks unfiltered.' }
        else { Write-Host 'Almost nothing failed: either this connection is not filtered, or the run went through a foreign exit (VPN, proxy, corporate network).' }
    }
}
$netShort = 'сеть ?'
if ($Net -and $Net -ne 'unknown') {
    $n2 = (' ' + ($Net -replace '"', '') + ' ')
    while ($n2 -cmatch ' (PJSC|OJSC|CJSC|JSC|PAO|OAO|ZAO|AO|LLC|OOO|Ltd\.?|LTD|Limited|Inc\.?|GmbH)[ ,]') { $n2 = $n2.Replace($Matches[0], ' ') }
    $netShort = ($n2 -replace '\s+', ' ').Trim()
}
$lk = 'тип не указан'; if ($Link -eq 'home') { $lk = 'дом' } elseif ($Link -eq 'mobile') { $lk = 'мобильный' } elseif ($Link -eq 'office') { $lk = 'офис' }
$rt = 'не ясно'
if ($abroadRun) { $rt = 'замер не из России' } elseif ($Route -eq 'direct') { $rt = 'нет' } elseif ($Route -eq 'split') { $rt = 'да' } elseif ($Route -eq 'off') { $rt = 'не проверялся' }
$n15s = "$nb из $np"; if ($np -eq 15) { $n15s = "$nb" } elseif ($np -eq 0) { $n15s = 'нет в списке' }
Write-Host ''
Write-Host 'Line for a comment (no IP inside) / строка для комментария:'
Write-Host "freeze-check v2 | $($Date.Substring(0, 10)) | $netShort | $lk | $Mode $($rows.Count) | скачалось $okPts | 15 сетей: не открылись $n15s | обход: $rt"
Write-Host ''
Write-Host "Results: $Out (they stay on your computer; no IP address of yours inside)."
Write-Host 'You can turn the VPN back on.'
if ($MissPoints + $MissRetry -gt 0) {
    Write-Host ''
    Write-Host "INCOMPLETE: $MissPoints point(s) and $MissRetry re-check(s) gave no result. Repeat the run before sharing it."
    Quit 1 'incomplete'
}
Quit 0 'complete'
