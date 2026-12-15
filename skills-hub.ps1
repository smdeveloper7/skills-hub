<#
.SYNOPSIS
  skills-hub CLI — Unified AI agent skill manager with pluggable providers/*.json.
  Structure: capabilities/ + preferences/ + overlays/ + providers/ + external.json.
#>
[CmdletBinding()]
param(
    [Parameter(ValueFromRemainingArguments = $true)]
    [string[]]$CliArgs
)

$ErrorActionPreference = "Stop"

$HubRoot      = Split-Path -Parent $MyInvocation.MyCommand.Path
$CapDir       = Join-Path $HubRoot "capabilities"
$PrefDir      = Join-Path $HubRoot "preferences"
$OverlaysDir  = Join-Path $HubRoot "overlays"
$ProvidersDir = Join-Path $HubRoot "providers"
$LegacyDir    = Join-Path $HubRoot "skills"
$ExternalConf = Join-Path $HubRoot "external.json"
$GlobalConf   = Join-Path $HubRoot "global.json"
$SecretsDir   = Join-Path $HOME ".secrets\skills"

function Expand-UserPath([string]$RawPath) {
    if ([string]::IsNullOrWhiteSpace($RawPath)) { return "" }
    $p = $RawPath.Trim()
    if ($p -eq "~") { return $HOME }
    if ($p.StartsWith("~/") -or $p.StartsWith("~\")) {
        return Join-Path $HOME ($p.Substring(2) -replace '/', '\')
    }
    return ($p -replace '/', '\')
}

function Get-AllProviders {
    $list = @()
    if (-not (Test-Path -LiteralPath $ProvidersDir)) { return @() }
    $files = Get-ChildItem -LiteralPath $ProvidersDir -Filter "*.json" -File | Sort-Object Name
    foreach ($f in $files) {
        try {
            $j = Get-Content -LiteralPath $f.FullName -Raw -Encoding UTF8 | ConvertFrom-Json
            $id = if ($j.PSObject.Properties["id"] -and $j.id) { [string]$j.id } else { $f.BaseName }
            $label = if ($j.PSObject.Properties["label"] -and $j.label) { [string]$j.label } else { $id.ToUpperInvariant() }
            $name = if ($j.PSObject.Properties["name"] -and $j.name) { [string]$j.name } else { $id }
            $order = if ($j.PSObject.Properties["order"] -and $null -ne $j.order) { [int]$j.order } else { 99 }
            $enabled = if ($j.PSObject.Properties["enabled"] -and $null -ne $j.enabled) { [bool]$j.enabled } else { $true }
            $globalPath = Expand-UserPath ([string]$j.globalPath)
            $projectPath = if ($j.PSObject.Properties["projectPath"] -and $j.projectPath) { ([string]$j.projectPath -replace '/', '\') } else { "" }
            $projectManifest = if ($j.PSObject.Properties["projectManifest"] -and $j.projectManifest) { ([string]$j.projectManifest -replace '/', '\') } else { "" }
            $reserved = @()
            if ($j.PSObject.Properties["reserved"] -and $j.reserved) { $reserved = @($j.reserved) }

            $list += [PSCustomObject]@{
                Id              = $id
                Label           = $label
                Name            = $name
                Order           = $order
                Enabled         = $enabled
                GlobalPath      = $globalPath
                RawGlobalPath   = [string]$j.globalPath
                ProjectPath     = $projectPath
                ProjectManifest = $projectManifest
                Reserved        = $reserved
                FilePath        = $f.FullName
            }
        } catch {
            Write-Host "경고: provider 설정 파싱 실패 ($($f.Name)): $($_.Exception.Message)" -ForegroundColor Yellow
        }
    }
    return @($list | Sort-Object Order, Id)
}

function Get-EnabledProviders {
    return @(Get-AllProviders | Where-Object { $_.Enabled })
}

function Get-AllReservedNames {
    $set = @(".system", ".trash", "synced")
    foreach ($p in (Get-AllProviders)) {
        foreach ($r in $p.Reserved) {
            if ($r -and ($set -notcontains $r)) { $set += $r }
        }
    }
    return $set
}

function Test-IsReparsePoint([string]$Path) {
    if (-not (Test-Path -LiteralPath $Path)) { return $false }
    $attr = [System.IO.File]::GetAttributes($Path)
    return (($attr -band [System.IO.FileAttributes]::ReparsePoint) -ne 0)
}

function Get-JunctionTarget([string]$Path) {
    $item = Get-Item -LiteralPath $Path -Force -ErrorAction SilentlyContinue
    if ($null -eq $item) { return $null }
    if ($item.Target) {
        if ($item.Target -is [array]) { return $item.Target[0] }
        return [string]$item.Target
    }
    return $null
}

function Normalize-Path([string]$p) {
    if ([string]::IsNullOrWhiteSpace($p)) { return "" }
    $clean = $p -replace '^\\\?\?\\', ''
    return $clean.TrimEnd('\').ToLowerInvariant()
}

function Test-IsHubManagedPath([string]$TargetPath) {
    $norm = Normalize-Path $TargetPath
    foreach ($root in @($CapDir, $PrefDir, $LegacyDir)) {
        $nRoot = Normalize-Path $root
        if ($norm.StartsWith($nRoot + "\")) { return $true }
    }
    return $false
}

function Remove-JunctionSafely([string]$Path) {
    [System.IO.Directory]::Delete($Path, $false)
}

function Get-ExternalEntries {
    if (-not (Test-Path -LiteralPath $ExternalConf)) { return @() }
    try {
        $json = Get-Content -LiteralPath $ExternalConf -Raw -Encoding UTF8 | ConvertFrom-Json
        if ($json -and $json.skills) { return @($json.skills) }
    } catch {}
    return @()
}

function Get-ExternalNameSet {
    $set = @{}
    foreach ($e in (Get-ExternalEntries)) {
        if ($e.name) { $set[$e.name.ToLowerInvariant()] = $e }
    }
    return $set
}

function Get-GlobalExcludeSet {
    $set = @{}
    if (Test-Path -LiteralPath $GlobalConf) {
        try {
            $json = Get-Content -LiteralPath $GlobalConf -Raw -Encoding UTF8 | ConvertFrom-Json
            if ($json.exclude) {
                foreach ($name in $json.exclude) {
                    if ($name) { $set[$name.ToLowerInvariant()] = $true }
                }
            }
        } catch {}
    }
    return $set
}

function Save-GlobalExcludeList([string[]]$List) {
    $sorted = @($List | Where-Object { -not [string]::IsNullOrWhiteSpace($_) } | Sort-Object -Unique)
    $obj = [ordered]@{ exclude = $sorted }
    $json = $obj | ConvertTo-Json -Depth 4
    [System.IO.File]::WriteAllText($GlobalConf, $json + "`n", (New-Object System.Text.UTF8Encoding($false)))
}

function Get-AllHubSkills {
    $extSet = Get-ExternalNameSet
    $reserved = Get-AllReservedNames
    $results = @()
    $roots = @(
        @{ Dir = $CapDir;  Category = "cap";  RelRoot = "capabilities" },
        @{ Dir = $PrefDir; Category = "pref"; RelRoot = "preferences"  }
    )
    foreach ($r in $roots) {
        if (-not (Test-Path -LiteralPath $r.Dir)) { continue }
        $dirs = Get-ChildItem -LiteralPath $r.Dir -Directory | Where-Object {
            ($reserved -notcontains $_.Name) -and ($_.Name -notlike ".*")
        }
        foreach ($d in $dirs) {
            $results += [PSCustomObject]@{
                Name       = $d.Name
                FullName   = $d.FullName
                Category   = $r.Category
                RelRoot    = $r.RelRoot
                IsExternal = $extSet.ContainsKey($d.Name.ToLowerInvariant())
            }
        }
    }
    return @($results | Sort-Object Name)
}

function Resolve-HubSkill([string]$Name) {
    if ([string]::IsNullOrWhiteSpace($Name)) { return $null }
    return (Get-AllHubSkills | Where-Object { $_.Name -ieq $Name } | Select-Object -First 1)
}

function Sync-SkillOverlay($SkillObj, [bool]$DryRun) {
    $ovFile = Join-Path $OverlaysDir ($SkillObj.Name + ".md")
    $dstLocal = Join-Path $SkillObj.FullName "LOCAL.md"
    if (Test-Path -LiteralPath $ovFile) {
        if (-not $DryRun) {
            Copy-Item -LiteralPath $ovFile -Destination $dstLocal -Force
        }
    } elseif (Test-Path -LiteralPath $dstLocal) {
        if (-not $DryRun) {
            Remove-Item -LiteralPath $dstLocal -Force
        }
    }
}

function Show-Help {
    Write-Host @"
skills-hub — AI 에이전트 스킬 통합 관리 CLI (pluggable providers/*.json)
구조: capabilities/ + preferences/ + overlays/ + providers/ + external.json

[외부 스킬 설치 · 업데이트] (external.json -> capabilities/)
  skills-hub install [스킬명] [--dry-run]             미설치 외부 스킬 내려받기 + sync
  skills-hub update  [스킬명] [--dry-run]             외부 스킬 최신 재다운로드 + sync

[전역 동기화] (providers/*.json 활성 타깃 전체)
  skills-hub sync [스킬명] [--dry-run] [--force]      전역 활성 스킬 동기화
  skills-hub <스킬명> sync                            특정 스킬만 동기화
  skills-hub disable <스킬명>                         전역 비활성화 (원본 유지, 링크 제거)
  skills-hub enable  <스킬명>                         전역 재활성화

[프로젝트 전용 활성화] (현재 폴더 또는 --project <경로>)
  skills-hub use   <스킬명> [--json]                  현재 프로젝트에 연결
  skills-hub unuse <스킬명>                           현재 프로젝트에서 해제
  skills-hub project list                             현재 프로젝트 스킬 목록

[Provider 관리] (providers/<id>.json)
  skills-hub providers                                등록된 provider 목록 조회
  skills-hub provider enable|disable <id>             특정 provider 켜기/끄기

[조회 · 가져오기 · 시크릿]
  skills-hub list                                     전체 스킬 목록 (유형/출처/연결상태)
  skills-hub status                                   연결 상태 + 시크릿 점검 + 미등록 스킬 + Git 상태
  skills-hub secrets                                  ~/.secrets/skills/<스킬명>.json 설정 점검
  skills-hub import <스킬명> [--cap|--pref]           로컬 스킬을 hub로 통합 (기본: preferences)
  skills-hub open                                     skills-hub 폴더 열기
"@
}

function Invoke-ProvidersList {
    $providers = Get-AllProviders
    Write-Host ("{0,-14} {1,-8} {2,-8} {3,-30} {4}" -f "ID", "LABEL", "STATUS", "GLOBAL PATH", "PROJECT PATH") -ForegroundColor Cyan
    Write-Host ("-" * 80) -ForegroundColor DarkGray
    foreach ($p in $providers) {
        $st = if ($p.Enabled) { "ON" } else { "OFF" }
        $color = if ($p.Enabled) { "White" } else { "DarkGray" }
        Write-Host ("{0,-14} {1,-8} {2,-8} {3,-30} {4}" -f $p.Id, $p.Label, $st, $p.RawGlobalPath, $p.ProjectPath) -ForegroundColor $color
    }
    Write-Host "`n설정 위치: $ProvidersDir (새 에이전트는 <id>.json 파일 추가만으로 확장)" -ForegroundColor DarkGray
}

function Invoke-ProviderToggle([string]$ProviderId, [bool]$Enable) {
    if ([string]::IsNullOrWhiteSpace($ProviderId)) {
        Write-Host "사용법: skills-hub provider enable|disable <id>" -ForegroundColor Yellow
        exit 1
    }
    $p = Get-AllProviders | Where-Object { $_.Id -ieq $ProviderId } | Select-Object -First 1
    if ($null -eq $p) {
        Write-Host "오류: '$ProviderId' provider를 $ProvidersDir 에서 찾을 수 없습니다." -ForegroundColor Red
        exit 1
    }
    $j = Get-Content -LiteralPath $p.FilePath -Raw -Encoding UTF8 | ConvertFrom-Json
    $j | Add-Member -NotePropertyName enabled -NotePropertyValue $Enable -Force
    $out = $j | ConvertTo-Json -Depth 6
    [System.IO.File]::WriteAllText($p.FilePath, $out + "`n", (New-Object System.Text.UTF8Encoding($false)))
    $state = if ($Enable) { "ENABLED" } else { "DISABLED" }
    Write-Host "[PROVIDER $state] $($p.Id) ($($p.FilePath))" -ForegroundColor Green
}

function Invoke-ExternalFetch([string]$SkillFilter, [bool]$ForceUpdate, [bool]$DryRun) {
    $entries = Get-ExternalEntries
    if ($entries.Count -eq 0) {
        Write-Host "external.json에 등록된 외부 스킬이 없습니다." -ForegroundColor Yellow
        return
    }
    if (-not [string]::IsNullOrWhiteSpace($SkillFilter)) {
        $entries = @($entries | Where-Object { $_.name -ieq $SkillFilter })
        if ($entries.Count -eq 0) {
            Write-Host "오류: '$SkillFilter'이 external.json에 없습니다." -ForegroundColor Red
            exit 1
        }
    }

    if (-not (Test-Path -LiteralPath $CapDir) -and -not $DryRun) {
        New-Item -ItemType Directory -Path $CapDir -Force | Out-Null
    }

    $todo = @()
    foreach ($e in $entries) {
        $dst = Join-Path $CapDir $e.name
        if ((Test-Path -LiteralPath $dst) -and (-not $ForceUpdate)) {
            Write-Host "  [SKIP] $($e.name) (already installed)" -ForegroundColor DarkGray
            continue
        }
        $todo += $e
    }

    if ($todo.Count -eq 0) {
        Write-Host "모든 외부 스킬이 이미 설치되어 있습니다. (최신화: skills-hub update)" -ForegroundColor DarkGreen
        return
    }

    $modeName = if ($ForceUpdate) { "update" } else { "install" }
    Write-Host "=== skills-hub $modeName ($($todo.Count) skills) ===" -ForegroundColor Cyan

    if ($DryRun) {
        foreach ($e in $todo) {
            $srcDesc = if ($e.PSObject.Properties["url"] -and $e.url) { $e.url } else { "$($e.repo) ($($e.subpath))" }
            Write-Host "  [DRY RUN] $($e.name) <- $srcDesc" -ForegroundColor Yellow
        }
        return
    }

    $tmpRoot = Join-Path ([System.IO.Path]::GetTempPath()) ("skills-hub-" + [guid]::NewGuid().ToString("N").Substring(0, 8))
    New-Item -ItemType Directory -Path $tmpRoot -Force | Out-Null
    $clonedRepos = @{}

    try {
        foreach ($e in $todo) {
            # Single-file URL mode (e.g. https://officecli.ai/SKILL.md)
            if ($e.PSObject.Properties["url"] -and $e.url) {
                $dst = Join-Path $CapDir $e.name
                if (-not (Test-Path -LiteralPath $dst)) { New-Item -ItemType Directory -Path $dst -Force | Out-Null }
                Invoke-WebRequest -Uri $e.url -OutFile (Join-Path $dst "SKILL.md") -UseBasicParsing
                Write-Host "  [OK] $($e.name) -> capabilities\$($e.name)\SKILL.md" -ForegroundColor Green
                continue
            }

            $repoUrl = [string]$e.repo
            $commit  = if ($e.PSObject.Properties["commit"]) { [string]$e.commit } else { "" }
            $ref     = if ($e.PSObject.Properties["ref"])    { [string]$e.ref }    else { "" }
            $subpath = if ($e.PSObject.Properties["subpath"] -and $e.subpath) { [string]$e.subpath } else { "." }

            $cacheKey = "$repoUrl|$commit|$ref"
            if (-not $clonedRepos.ContainsKey($cacheKey)) {
                $repoTmp = Join-Path $tmpRoot ("repo_" + $clonedRepos.Count)
                Write-Host "  [CLONE] $repoUrl" -ForegroundColor Cyan
                $prevEap = $ErrorActionPreference
                $ErrorActionPreference = "Continue"
                try {
                    if (-not [string]::IsNullOrWhiteSpace($commit) -and (-not $ForceUpdate)) {
                        & git clone -q --filter=blob:none --no-checkout $repoUrl $repoTmp 2>&1 | Out-Null
                        if ($LASTEXITCODE -ne 0) {
                            & git clone -q $repoUrl $repoTmp 2>&1 | Out-Null
                        }
                        Push-Location $repoTmp
                        try {
                            & git checkout -q $commit 2>&1 | Out-Null
                        } finally { Pop-Location }
                    } elseif (-not [string]::IsNullOrWhiteSpace($ref)) {
                        & git clone -q --depth 1 --branch $ref $repoUrl $repoTmp 2>&1 | Out-Null
                    } else {
                        & git clone -q --depth 1 $repoUrl $repoTmp 2>&1 | Out-Null
                    }
                    $cloneExit = $LASTEXITCODE
                } finally {
                    $ErrorActionPreference = $prevEap
                }
                if ($cloneExit -ne 0) {
                    Write-Host "  [FAIL] git clone 실패: $repoUrl" -ForegroundColor Red
                    continue
                }
                $clonedRepos[$cacheKey] = $repoTmp
            }

            $repoDir = $clonedRepos[$cacheKey]
            $srcDir = if ($subpath -eq "." -or $subpath -eq "") { $repoDir } else { Join-Path $repoDir ($subpath -replace '/', '\') }
            if (-not (Test-Path -LiteralPath $srcDir)) {
                Write-Host "  [FAIL] $($e.name): subpath '$subpath' not found in $repoUrl" -ForegroundColor Red
                continue
            }

            $dst = Join-Path $CapDir $e.name
            if (Test-Path -LiteralPath $dst) {
                Remove-Item -LiteralPath $dst -Recurse -Force
            }
            New-Item -ItemType Directory -Path $dst -Force | Out-Null
            Get-ChildItem -LiteralPath $srcDir -Force | Where-Object { $_.Name -ne ".git" } | ForEach-Object {
                Copy-Item -LiteralPath $_.FullName -Destination $dst -Recurse -Force
            }
            Write-Host "  [OK] $($e.name) -> capabilities\$($e.name)" -ForegroundColor Green
        }
    } finally {
        if (Test-Path -LiteralPath $tmpRoot) {
            Remove-Item -LiteralPath $tmpRoot -Recurse -Force -ErrorAction SilentlyContinue
        }
    }

    Invoke-Sync -SkillFilter $SkillFilter -DryRun $DryRun -ForceReplace $false
}

function Invoke-Sync([string]$SkillFilter, [bool]$DryRun, [bool]$ForceReplace) {
    $Targets = Get-EnabledProviders
    $ReservedNames = Get-AllReservedNames
    $ExcludeSet = Get-GlobalExcludeSet
    $AllSkillDirs = Get-AllHubSkills

    if ($Targets.Count -eq 0) {
        Write-Host "오류: 활성화된 provider가 없습니다. ($ProvidersDir 확인)" -ForegroundColor Red
        exit 1
    }

    if (-not [string]::IsNullOrWhiteSpace($SkillFilter)) {
        $SkillDirs = @($AllSkillDirs | Where-Object { $_.Name -ieq $SkillFilter })
        if ($SkillDirs.Count -eq 0) {
            Write-Host "오류: '$SkillFilter' 스킬을 capabilities/ 또는 preferences/ 에서 찾을 수 없습니다." -ForegroundColor Red
            exit 1
        }
        if ($ExcludeSet.ContainsKey($SkillDirs[0].Name.ToLowerInvariant())) {
            Write-Host "안내: '$($SkillDirs[0].Name)'은 현재 전역 비활성화(global.json exclude) 상태입니다." -ForegroundColor Yellow
            Write-Host "전역에 다시 켜려면 'skills-hub enable $($SkillDirs[0].Name)'을 실행하세요." -ForegroundColor DarkGray
            return
        }
    } else {
        $SkillDirs = @($AllSkillDirs | Where-Object { -not $ExcludeSet.ContainsKey($_.Name.ToLowerInvariant()) })
    }

    foreach ($s in $SkillDirs) { Sync-SkillOverlay -SkillObj $s -DryRun $DryRun }

    $ActiveSkillNameSet = @{}
    foreach ($s in $SkillDirs) { $ActiveSkillNameSet[$s.Name.ToLowerInvariant()] = $true }

    $Stats = @{ Linked = 0; Ok = 0; Pruned = 0; Conflicts = 0; Updated = 0 }

    Write-Host "=== skills-hub sync ===" -ForegroundColor Cyan
    if ($SkillFilter) {
        Write-Host "Target    : $($SkillDirs[0].Name) ($($SkillDirs[0].RelRoot))"
    } else {
        Write-Host "Source    : $HubRoot ($($SkillDirs.Count) active / $($AllSkillDirs.Count) total)"
        Write-Host "Providers : $(($Targets | ForEach-Object { $_.Id }) -join ', ')"
        if ($ExcludeSet.Count -gt 0) {
            Write-Host "Excluded  : $(($ExcludeSet.Keys | Sort-Object) -join ', ')" -ForegroundColor DarkGray
        }
    }
    if ($DryRun) { Write-Host "Mode      : DRY RUN (no changes made)" -ForegroundColor Yellow }

    foreach ($t in $Targets) {
        $tPath = $t.GlobalPath
        if ([string]::IsNullOrWhiteSpace($tPath)) { continue }
        Write-Host "`n[$($t.Name) ($($t.Id))] $tPath" -ForegroundColor White

        if (-not (Test-Path -LiteralPath $tPath)) {
            if ($DryRun) {
                Write-Host "  [CREATE DIR] $tPath" -ForegroundColor Cyan
            } else {
                New-Item -ItemType Directory -Path $tPath -Force | Out-Null
            }
        }

        if ([string]::IsNullOrWhiteSpace($SkillFilter) -and (Test-Path -LiteralPath $tPath)) {
            $existingItems = Get-ChildItem -LiteralPath $tPath -Force -ErrorAction SilentlyContinue
            foreach ($item in $existingItems) {
                if ($ReservedNames -contains $item.Name) { continue }
                if (Test-IsReparsePoint $item.FullName) {
                    $jTarget = Get-JunctionTarget $item.FullName
                    if (Test-IsHubManagedPath $jTarget) {
                        if (-not $ActiveSkillNameSet.ContainsKey($item.Name.ToLowerInvariant())) {
                            if ($DryRun) {
                                Write-Host "  [PRUNE] $($item.Name) (excluded/stale -> $jTarget)" -ForegroundColor DarkYellow
                            } else {
                                Remove-JunctionSafely $item.FullName
                                Write-Host "  [PRUNE] $($item.Name)" -ForegroundColor DarkYellow
                            }
                            $Stats.Pruned++
                        }
                    }
                }
            }
        }

        foreach ($skill in $SkillDirs) {
            $dst = Join-Path $tPath $skill.Name
            $expectedTarget = $skill.FullName
            $normExpected = Normalize-Path $expectedTarget

            if (Test-Path -LiteralPath $dst) {
                if (Test-IsReparsePoint $dst) {
                    $curTarget = Get-JunctionTarget $dst
                    if ((Normalize-Path $curTarget) -eq $normExpected) {
                        if ($SkillFilter) { Write-Host "  [OK] $($skill.Name)" -ForegroundColor DarkGreen }
                        $Stats.Ok++
                        continue
                    } else {
                        if ($DryRun) {
                            Write-Host "  [RELINK] $($skill.Name): $curTarget -> $expectedTarget" -ForegroundColor Magenta
                        } else {
                            Remove-JunctionSafely $dst
                            New-Item -ItemType Junction -Path $dst -Target $expectedTarget | Out-Null
                            Write-Host "  [RELINK] $($skill.Name)" -ForegroundColor Magenta
                        }
                        $Stats.Updated++
                    }
                } else {
                    if ($ForceReplace) {
                        if ($DryRun) {
                            Write-Host "  [REPLACE DIR] $($skill.Name) (real dir -> junction)" -ForegroundColor Yellow
                        } else {
                            Remove-Item -LiteralPath $dst -Recurse -Force
                            New-Item -ItemType Junction -Path $dst -Target $expectedTarget | Out-Null
                            Write-Host "  [REPLACE DIR] $($skill.Name)" -ForegroundColor Yellow
                        }
                        $Stats.Updated++
                    } else {
                        Write-Host "  [CONFLICT] $($skill.Name) already exists as a real folder (use --force to replace)" -ForegroundColor Red
                        $Stats.Conflicts++
                    }
                }
            } else {
                if ($DryRun) {
                    Write-Host "  [LINK] $($skill.Name) -> $expectedTarget" -ForegroundColor Green
                } else {
                    New-Item -ItemType Junction -Path $dst -Target $expectedTarget | Out-Null
                    Write-Host "  [LINK] $($skill.Name)" -ForegroundColor Green
                }
                $Stats.Linked++
            }
        }
    }

    Write-Host "`n=== Summary ===" -ForegroundColor Cyan
    Write-Host ("OK: {0} | Linked: {1} | Relinked: {2} | Pruned: {3} | Conflicts: {4}" -f $Stats.Ok, $Stats.Linked, $Stats.Updated, $Stats.Pruned, $Stats.Conflicts)
    if ($Stats.Conflicts -gt 0) { exit 2 }
}

function Invoke-GlobalToggle([string]$SkillName, [bool]$Enable, [bool]$DryRun) {
    $skill = Resolve-HubSkill $SkillName
    if ($null -eq $skill) {
        Write-Host "오류: '$SkillName' 스킬을 찾을 수 없습니다." -ForegroundColor Red
        exit 1
    }
    $realName = $skill.Name
    $excl = Get-GlobalExcludeSet
    $key = $realName.ToLowerInvariant()

    if ($Enable) {
        $excl.Remove($key)
        if (-not $DryRun) { Save-GlobalExcludeList @($excl.Keys) }
        Write-Host "[GLOBAL ENABLE] $realName" -ForegroundColor Green
        Invoke-Sync -SkillFilter $realName -DryRun $DryRun -ForceReplace $false
    } else {
        $excl[$key] = $true
        if (-not $DryRun) { Save-GlobalExcludeList @($excl.Keys) }
        Write-Host "[GLOBAL DISABLE] $realName (원본 유지, 전역 링크 제거)" -ForegroundColor Yellow
        foreach ($t in (Get-AllProviders)) {
            if ([string]::IsNullOrWhiteSpace($t.GlobalPath)) { continue }
            $dst = Join-Path $t.GlobalPath $realName
            if ((Test-Path -LiteralPath $dst) -and (Test-IsReparsePoint $dst)) {
                $cur = Get-JunctionTarget $dst
                if (Test-IsHubManagedPath $cur) {
                    if ($DryRun) {
                        Write-Host "  [UNLINK] $($t.Id): $dst" -ForegroundColor DarkYellow
                    } else {
                        Remove-JunctionSafely $dst
                        Write-Host "  [UNLINK] $($t.Id): $dst" -ForegroundColor DarkYellow
                    }
                }
            }
        }
        Write-Host "팁: 특정 프로젝트에서만 쓰려면 해당 프로젝트 폴더에서 'skills-hub use $realName'을 실행하세요." -ForegroundColor DarkGray
    }
}

function Get-UniqueProjectPaths {
    $seen = @{}
    $result = @()
    foreach ($p in (Get-EnabledProviders)) {
        if ([string]::IsNullOrWhiteSpace($p.ProjectPath)) { continue }
        $k = $p.ProjectPath.ToLowerInvariant()
        if (-not $seen.ContainsKey($k)) {
            $seen[$k] = @($p.Label)
            $result += [PSCustomObject]@{ SubPath = $p.ProjectPath; Labels = @($p.Label) }
        } else {
            $item = $result | Where-Object { $_.SubPath.ToLowerInvariant() -eq $k } | Select-Object -First 1
            $item.Labels += $p.Label
        }
    }
    return $result
}

function Invoke-ProjectUse([string]$SkillName, [string]$ProjectDir, [bool]$UseJson, [bool]$DryRun) {
    $skill = Resolve-HubSkill $SkillName
    if ($null -eq $skill) {
        Write-Host "오류: '$SkillName' 스킬을 찾을 수 없습니다." -ForegroundColor Red
        exit 1
    }
    Sync-SkillOverlay -SkillObj $skill -DryRun $DryRun
    $realName = $skill.Name
    $projRoot = (Resolve-Path -LiteralPath $ProjectDir).Path
    Write-Host "=== skills-hub use ($realName) ===" -ForegroundColor Cyan
    Write-Host "Project: $projRoot"

    if ($UseJson) {
        $manifestProvider = Get-EnabledProviders | Where-Object { -not [string]::IsNullOrWhiteSpace($_.ProjectManifest) } | Select-Object -First 1
        $manifestRel = if ($manifestProvider) { $manifestProvider.ProjectManifest } else { ".agents\skills.json" }
        $jsonPath = Join-Path $projRoot $manifestRel
        $parentDir = Split-Path -Parent $jsonPath
        if (-not $DryRun -and -not (Test-Path -LiteralPath $parentDir)) {
            New-Item -ItemType Directory -Path $parentDir -Force | Out-Null
        }
        $data = $null
        if (Test-Path -LiteralPath $jsonPath) {
            $data = Get-Content -LiteralPath $jsonPath -Raw -Encoding UTF8 | ConvertFrom-Json
        }
        $entries = @()
        if ($data -and $data.entries) { $entries = @($data.entries) }
        $relPath = "~/skills-hub/$($skill.RelRoot)"
        $hubEntry = $entries | Where-Object { $_.path -eq $relPath } | Select-Object -First 1
        if ($null -eq $hubEntry) {
            $hubEntry = [PSCustomObject]@{ path = $relPath; include_only = @($realName) }
            $entries += $hubEntry
        } else {
            $inc = @()
            if ($hubEntry.include_only) { $inc = @($hubEntry.include_only) }
            if ($inc -notcontains $realName) { $inc += $realName }
            $hubEntry | Add-Member -NotePropertyName include_only -NotePropertyValue @($inc | Sort-Object -Unique) -Force
        }
        $outObj = [ordered]@{ entries = $entries }
        $outJson = $outObj | ConvertTo-Json -Depth 6
        if ($DryRun) {
            Write-Host "  [DRY RUN] Would write $jsonPath`:`n$outJson" -ForegroundColor Yellow
        } else {
            [System.IO.File]::WriteAllText($jsonPath, $outJson + "`n", (New-Object System.Text.UTF8Encoding($false)))
            Write-Host "  [UPDATED] $jsonPath (include_only += $realName)" -ForegroundColor Green
        }
        return
    }

    foreach ($pt in (Get-UniqueProjectPaths)) {
        $dirPath = Join-Path $projRoot $pt.SubPath
        $labelStr = "$($pt.SubPath) ($($pt.Labels -join '/'))"
        if (-not (Test-Path -LiteralPath $dirPath)) {
            if (-not $DryRun) { New-Item -ItemType Directory -Path $dirPath -Force | Out-Null }
        }
        $dst = Join-Path $dirPath $realName
        if (Test-Path -LiteralPath $dst) {
            if (Test-IsReparsePoint $dst) {
                $cur = Normalize-Path (Get-JunctionTarget $dst)
                if ($cur -eq (Normalize-Path $skill.FullName)) {
                    Write-Host "  [OK] $labelStr -> $realName" -ForegroundColor DarkGreen
                    continue
                }
                if (-not $DryRun) {
                    Remove-JunctionSafely $dst
                    New-Item -ItemType Junction -Path $dst -Target $skill.FullName | Out-Null
                }
                Write-Host "  [RELINK] $labelStr -> $realName" -ForegroundColor Magenta
            } else {
                Write-Host "  [CONFLICT] $dst already exists as a real folder" -ForegroundColor Red
            }
        } else {
            if (-not $DryRun) {
                New-Item -ItemType Junction -Path $dst -Target $skill.FullName | Out-Null
            }
            Write-Host "  [LINK] $labelStr -> $realName" -ForegroundColor Green
        }
    }
    Write-Host "팁: Antigravity CLI에서는 '/skills reload'로 즉시 활성화됩니다." -ForegroundColor DarkGray
}

function Invoke-ProjectUnuse([string]$SkillName, [string]$ProjectDir, [bool]$DryRun) {
    if ([string]::IsNullOrWhiteSpace($SkillName)) {
        Write-Host "사용법: skills-hub unuse <스킬명>" -ForegroundColor Yellow
        exit 1
    }
    $projRoot = (Resolve-Path -LiteralPath $ProjectDir).Path
    Write-Host "=== skills-hub unuse ($SkillName) ===" -ForegroundColor Cyan
    Write-Host "Project: $projRoot"

    foreach ($pt in (Get-UniqueProjectPaths)) {
        $dst = Join-Path (Join-Path $projRoot $pt.SubPath) $SkillName
        if ((Test-Path -LiteralPath $dst) -and (Test-IsReparsePoint $dst)) {
            $cur = Get-JunctionTarget $dst
            if (Test-IsHubManagedPath $cur) {
                if (-not $DryRun) { Remove-JunctionSafely $dst }
                Write-Host "  [UNLINK] $($pt.SubPath)\$SkillName" -ForegroundColor DarkYellow
            }
        }
    }

    $jsonPath = Join-Path $projRoot ".agents\skills.json"
    if (Test-Path -LiteralPath $jsonPath) {
        $data = Get-Content -LiteralPath $jsonPath -Raw -Encoding UTF8 | ConvertFrom-Json
        if ($data -and $data.entries) {
            $changed = $false
            foreach ($e in $data.entries) {
                if (($e.path -like "~/skills-hub/*") -and $e.include_only) {
                    $filtered = @($e.include_only | Where-Object { $_ -ine $SkillName })
                    if ($filtered.Count -ne @($e.include_only).Count) {
                        $e.include_only = $filtered
                        $changed = $true
                    }
                }
            }
            if ($changed -and -not $DryRun) {
                $outJson = $data | ConvertTo-Json -Depth 6
                [System.IO.File]::WriteAllText($jsonPath, $outJson + "`n", (New-Object System.Text.UTF8Encoding($false)))
                Write-Host "  [UPDATED] .agents\skills.json (removed $SkillName)" -ForegroundColor DarkYellow
            }
        }
    }
}

function Invoke-ProjectList([string]$ProjectDir) {
    $projRoot = (Resolve-Path -LiteralPath $ProjectDir).Path
    Write-Host "=== Project Skills: $projRoot ===" -ForegroundColor Cyan
    foreach ($pt in (Get-UniqueProjectPaths)) {
        $dir = Join-Path $projRoot $pt.SubPath
        Write-Host "`n[$($pt.SubPath) ($($pt.Labels -join '/'))]" -ForegroundColor White
        if (Test-Path -LiteralPath $dir) {
            $items = Get-ChildItem -LiteralPath $dir -Directory -Force -ErrorAction SilentlyContinue
            if ($items) {
                foreach ($it in $items) {
                    $kind = if (Test-IsReparsePoint $it.FullName) { "Junction -> $(Get-JunctionTarget $it.FullName)" } else { "RealDir" }
                    Write-Host "  - $($it.Name) ($kind)"
                }
            } else {
                Write-Host "  (empty)" -ForegroundColor DarkGray
            }
        } else {
            Write-Host "  (not configured)" -ForegroundColor DarkGray
        }
    }
    $jsonPath = Join-Path $projRoot ".agents\skills.json"
    if (Test-Path -LiteralPath $jsonPath) {
        Write-Host "`n[.agents\skills.json]" -ForegroundColor White
        Get-Content -LiteralPath $jsonPath | ForEach-Object { Write-Host "  $_" }
    }
}

function Invoke-SecretsCheck {
    Write-Host "=== Skill Secrets ($SecretsDir) ===" -ForegroundColor Cyan
    $skills = Get-AllHubSkills
    $foundAny = $false
    foreach ($s in $skills) {
        $example = Join-Path $s.FullName "config.example.json"
        $secretFile = Join-Path $SecretsDir ($s.Name + ".json")
        if ((Test-Path -LiteralPath $example) -or (Test-Path -LiteralPath $secretFile)) {
            $foundAny = $true
            $st = if (Test-Path -LiteralPath $secretFile) { "OK" } else { "MISSING (copy config.example.json)" }
            $color = if ($st -eq "OK") { "Green" } else { "Yellow" }
            Write-Host ("  {0,-22} {1}" -f $s.Name, $st) -ForegroundColor $color
        }
    }
    if (-not $foundAny) {
        Write-Host "  (no secret configs defined)" -ForegroundColor DarkGray
    }
}

function Invoke-List {
    $Targets = Get-EnabledProviders
    $ExcludeSet = Get-GlobalExcludeSet
    $SkillDirs = Get-AllHubSkills
    $ExtEntries = Get-ExternalEntries
    $InstalledSet = @{}
    foreach ($s in $SkillDirs) { $InstalledSet[$s.Name.ToLowerInvariant()] = $true }

    $header = ("{0,-21} {1,-5} {2,-4} {3,-8}" -f "SKILL", "TYPE", "SRC", "SCOPE")
    foreach ($t in $Targets) { $header += (" {0,-7}" -f $t.Label) }
    Write-Host $header -ForegroundColor Cyan
    Write-Host ("-" * ($header.Length + 2)) -ForegroundColor DarkGray

    foreach ($s in $SkillDirs) {
        $normExp = Normalize-Path $s.FullName
        $scope = if ($ExcludeSet.ContainsKey($s.Name.ToLowerInvariant())) { "project" } else { "global" }
        $src   = if ($s.IsExternal) { "ext" } else { "git" }
        $row = ("{0,-21} {1,-5} {2,-4} {3,-8}" -f $s.Name, $s.Category, $src, $scope)
        foreach ($t in $Targets) {
            $dst = Join-Path $t.GlobalPath $s.Name
            if (-not (Test-Path -LiteralPath $dst)) {
                $mark = if ($scope -eq "project") { "-" } else { "MISS" }
            } elseif (Test-IsReparsePoint $dst) {
                $cur = Normalize-Path (Get-JunctionTarget $dst)
                $mark = if ($cur -eq $normExp) { "OK" } else { "OTHER" }
            } else {
                $mark = "REAL!"
            }
            $row += (" {0,-7}" -f $mark)
        }
        Write-Host $row
    }

    $missingExt = @($ExtEntries | Where-Object { -not $InstalledSet.ContainsKey($_.name.ToLowerInvariant()) })
    if ($missingExt.Count -gt 0) {
        Write-Host "`n[미설치 외부 스킬 — 'skills-hub install'로 설치]" -ForegroundColor Yellow
        $missingExt | ForEach-Object { Write-Host "  - $($_.name) ($($_.repo))" }
    }

    $capCount  = @($SkillDirs | Where-Object { $_.Category -eq "cap" }).Count
    $prefCount = @($SkillDirs | Where-Object { $_.Category -eq "pref" }).Count
    Write-Host "`n총 $($SkillDirs.Count)개 스킬 (capabilities: $capCount, preferences: $prefCount) | providers: $($Targets.Count)개 활성" -ForegroundColor DarkGray
}

function Invoke-Status {
    Invoke-List
    Invoke-SecretsCheck
    $Targets = Get-EnabledProviders
    $ReservedNames = Get-AllReservedNames
    $hubNames = @{}
    Get-AllHubSkills | ForEach-Object { $hubNames[$_.Name.ToLowerInvariant()] = $true }
    $untracked = @()
    foreach ($t in $Targets) {
        if (-not (Test-Path -LiteralPath $t.GlobalPath)) { continue }
        Get-ChildItem -LiteralPath $t.GlobalPath -Directory -Force | ForEach-Object {
            if (($ReservedNames -notcontains $_.Name) -and ($_.Name -notlike ".*") -and (-not (Test-IsReparsePoint $_.FullName))) {
                if (-not $hubNames.ContainsKey($_.Name.ToLowerInvariant())) {
                    $untracked += "$($t.Id): $($_.Name)"
                }
            }
        }
    }
    if ($untracked.Count -gt 0) {
        Write-Host "`n[Hub 미등록 로컬 스킬 발견 — 'skills-hub import <이름>'으로 통합 가능]" -ForegroundColor Yellow
        $untracked | ForEach-Object { Write-Host "  - $_" }
    }
    Write-Host "`n=== Git Status ($HubRoot) ===" -ForegroundColor Cyan
    Push-Location $HubRoot
    try {
        $gs = git status -s
        if ($gs) { $gs | ForEach-Object { Write-Host "  $_" } } else { Write-Host "  (clean)" -ForegroundColor DarkGreen }
    } finally {
        Pop-Location
    }
}

function Invoke-Import([string]$SkillName, [string]$Category) {
    if ([string]::IsNullOrWhiteSpace($SkillName)) {
        Write-Host "사용법: skills-hub import <스킬명> [--cap|--pref]" -ForegroundColor Yellow
        exit 1
    }
    $existing = Resolve-HubSkill $SkillName
    if ($null -ne $existing) {
        Write-Host "이미 skills-hub에 '$SkillName'이 존재합니다: $($existing.FullName)" -ForegroundColor Yellow
        exit 1
    }
    $destBase = if ($Category -eq "cap") { $CapDir } else { $PrefDir }
    if (-not (Test-Path -LiteralPath $destBase)) { New-Item -ItemType Directory -Path $destBase -Force | Out-Null }
    $hubDst = Join-Path $destBase $SkillName

    $found = $null
    foreach ($t in (Get-AllProviders)) {
        if ([string]::IsNullOrWhiteSpace($t.GlobalPath)) { continue }
        $cand = Join-Path $t.GlobalPath $SkillName
        if ((Test-Path -LiteralPath $cand) -and (-not (Test-IsReparsePoint $cand))) {
            $found = $cand
            break
        }
    }
    if ($null -eq $found) {
        Write-Host "오류: 등록된 provider 전역 폴더에서 실제 폴더 '$SkillName'을 찾지 못했습니다." -ForegroundColor Red
        exit 1
    }
    Write-Host "[IMPORT] $found -> $hubDst" -ForegroundColor Cyan
    Copy-Item -LiteralPath $found -Destination $hubDst -Recurse -Force
    Invoke-Sync -SkillFilter $SkillName -DryRun $false -ForceReplace $true
}

# ===== Parse CLI arguments =====
$DryRun = $false
$ForceReplace = $false
$UseJson = $false
$ImportCat = "pref"
$ProjectDir = (Get-Location).Path
$Positional = @()

for ($i = 0; $i -lt $CliArgs.Count; $i++) {
    $arg = $CliArgs[$i]
    switch -Regex ($arg) {
        '^(--dry-run|-DryRun|-n)$'     { $DryRun = $true }
        '^(--force|-ForceReplace|-f)$' { $ForceReplace = $true }
        '^(--json)$'                   { $UseJson = $true }
        '^(--cap|--capability)$'       { $ImportCat = "cap" }
        '^(--pref|--preference)$'      { $ImportCat = "pref" }
        '^(--project|-p)$'             {
            if ($i + 1 -lt $CliArgs.Count) { $ProjectDir = $CliArgs[++$i] }
        }
        '^(--help|-h|/\?)$'            { Show-Help; exit 0 }
        default                        { $Positional += $arg }
    }
}

if ($Positional.Count -eq 0) {
    Show-Help
    exit 0
}

$cmd = $Positional[0].ToLowerInvariant()
switch ($cmd) {
    "help"      { Show-Help }
    "list"      { Invoke-List }
    "ls"        { Invoke-List }
    "status"    { Invoke-Status }
    "secrets"   { Invoke-SecretsCheck }
    "providers" { Invoke-ProvidersList }
    "provider"  {
        $sub = if ($Positional.Count -ge 2) { $Positional[1].ToLowerInvariant() } else { "list" }
        if ($sub -eq "list" -or $sub -eq "ls")         { Invoke-ProvidersList }
        elseif ($sub -eq "enable" -or $sub -eq "on")   { Invoke-ProviderToggle -ProviderId ($Positional[2]) -Enable $true }
        elseif ($sub -eq "disable" -or $sub -eq "off") { Invoke-ProviderToggle -ProviderId ($Positional[2]) -Enable $false }
        else { Write-Host "사용법: skills-hub provider list | enable <id> | disable <id>" -ForegroundColor Yellow; exit 1 }
    }
    "open"      { Start-Process explorer.exe $HubRoot }
    "install"   {
        $filter = if ($Positional.Count -ge 2) { $Positional[1] } else { "" }
        Invoke-ExternalFetch -SkillFilter $filter -ForceUpdate $false -DryRun $DryRun
    }
    "update"    {
        $filter = if ($Positional.Count -ge 2) { $Positional[1] } else { "" }
        Invoke-ExternalFetch -SkillFilter $filter -ForceUpdate $true -DryRun $DryRun
    }
    "import"    { Invoke-Import -SkillName ($Positional[1]) -Category $ImportCat }
    "enable"    { Invoke-GlobalToggle -SkillName ($Positional[1]) -Enable $true  -DryRun $DryRun }
    "disable"   { Invoke-GlobalToggle -SkillName ($Positional[1]) -Enable $false -DryRun $DryRun }
    "use"       { Invoke-ProjectUse   -SkillName ($Positional[1]) -ProjectDir $ProjectDir -UseJson $UseJson -DryRun $DryRun }
    "unuse"     { Invoke-ProjectUnuse -SkillName ($Positional[1]) -ProjectDir $ProjectDir -DryRun $DryRun }
    "global"    {
        $sub = if ($Positional.Count -ge 2) { $Positional[1].ToLowerInvariant() } else { "" }
        if ($sub -eq "add" -or $sub -eq "enable")         { Invoke-GlobalToggle -SkillName ($Positional[2]) -Enable $true  -DryRun $DryRun }
        elseif ($sub -eq "remove" -or $sub -eq "disable") { Invoke-GlobalToggle -SkillName ($Positional[2]) -Enable $false -DryRun $DryRun }
        else { Write-Host "사용법: skills-hub global add|remove <스킬명>" -ForegroundColor Yellow; exit 1 }
    }
    "project"   {
        $sub = if ($Positional.Count -ge 2) { $Positional[1].ToLowerInvariant() } else { "list" }
        if ($sub -eq "add" -or $sub -eq "use")            { Invoke-ProjectUse   -SkillName ($Positional[2]) -ProjectDir $ProjectDir -UseJson $UseJson -DryRun $DryRun }
        elseif ($sub -eq "remove" -or $sub -eq "unuse")   { Invoke-ProjectUnuse -SkillName ($Positional[2]) -ProjectDir $ProjectDir -DryRun $DryRun }
        elseif ($sub -eq "list" -or $sub -eq "ls")        { Invoke-ProjectList  -ProjectDir $ProjectDir }
        else { Write-Host "사용법: skills-hub project list | add <스킬명> | remove <스킬명>" -ForegroundColor Yellow; exit 1 }
    }
    "sync"      {
        $filter = if ($Positional.Count -ge 2) { $Positional[1] } else { "" }
        Invoke-Sync -SkillFilter $filter -DryRun $DryRun -ForceReplace $ForceReplace
    }
    default     {
        if ($Positional.Count -ge 2 -and $Positional[1].ToLowerInvariant() -eq "sync") {
            Invoke-Sync -SkillFilter $Positional[0] -DryRun $DryRun -ForceReplace $ForceReplace
        } else {
            Write-Host "알 수 없는 명령입니다: $($Positional -join ' ')" -ForegroundColor Red
            Write-Host ""
            Show-Help
            exit 1
        }
    }
}
