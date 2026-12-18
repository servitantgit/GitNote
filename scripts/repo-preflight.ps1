[CmdletBinding()]
param(
    [switch]$AllowDirty
)

$ErrorActionPreference = 'Stop'
$expectedRepository = 'servitantgit/GitNote'
$expectedBranch = 'main'

function Invoke-GitText([string[]]$Arguments) {
    $value = & git @Arguments
    if ($LASTEXITCODE -ne 0) {
        throw "git $($Arguments -join ' ') failed with exit code $LASTEXITCODE"
    }
    return ($value | Out-String).Trim()
}

$root = Invoke-GitText @('rev-parse', '--show-toplevel')
Set-Location $root
$origin = Invoke-GitText @('remote', 'get-url', 'origin')
if ($origin -notmatch 'github\.com[:/](?<repo>[^/]+/[^/]+?)(?:\.git)?$') {
    throw "Origin is not a recognizable GitHub repository URL: $origin"
}
$actualRepository = $Matches.repo -replace '\.git$', ''
if ($actualRepository -ne $expectedRepository) {
    throw "Wrong repository. Expected $expectedRepository, got $actualRepository ($origin)"
}

$branch = Invoke-GitText @('branch', '--show-current')
if ($branch -ne $expectedBranch) {
    throw "Wrong branch. Expected $expectedBranch, got '$branch'"
}

$status = Invoke-GitText @('status', '--porcelain')
if ($status -and -not $AllowDirty) {
    throw ("Working tree is not clean. Review or commit/stash changes, or explicitly rerun with -AllowDirty." + [Environment]::NewLine + $status)
}

Invoke-GitText @('fetch', '--quiet', 'origin', $expectedBranch) | Out-Null
$localHead = Invoke-GitText @('rev-parse', 'HEAD')
$remoteHead = Invoke-GitText @('rev-parse', "refs/remotes/origin/$expectedBranch")
if ($localHead -ne $remoteHead) {
    throw "Local HEAD ($localHead) differs from origin/$expectedBranch ($remoteHead). Review and synchronize before proceeding."
}

Write-Host "Preflight passed: $expectedRepository / $expectedBranch / $localHead"
if ($status) { Write-Warning 'Working tree is dirty; -AllowDirty was explicitly supplied.' }
