# One optional local test in Windows PowerShell 5.1 with Docker Desktop/Linux containers.
# The image build downloads dependencies; the test itself has neither networking nor published ports.
$ErrorActionPreference = 'Stop'
$root = (Resolve-Path (Join-Path $PSScriptRoot '..\..\..')).Path
$tag = 'alegria-mailman-local:' + [Guid]::NewGuid().ToString('N')
$id = $null
$imageBuilt = $false
Push-Location $root
try {
    docker build --platform linux/amd64 -t $tag -f deploy/mailman/lab/interactive/Dockerfile .
    if ($LASTEXITCODE -ne 0) { throw 'Docker build failed. No rehearsal was started.' }
    $imageBuilt = $true
    $started = docker run -d --pull=never --network=none --cap-drop=ALL --read-only `
        --security-opt=no-new-privileges --tmpfs=/tmp:rw,nosuid,size=512m,mode=1777 `
        --memory=1024m --memory-swap=1024m --pids-limit=256 $tag
    if ($LASTEXITCODE -ne 0 -or $started -notmatch '^[a-f0-9]{64}$') {
        throw 'Docker did not return an exact rehearsal container ID.'
    }
    $id = $started
    docker exec $id /opt/rehearsal-python/bin/python deploy/mailman/lab/interactive/verify-http.py
    if ($LASTEXITCODE -ne 0) { throw 'The synthetic Mailman scenario failed.' }
    Write-Output 'Mailman: synthetic list creation, local delivery, removal and rebuild verified.'
} finally {
    try {
        if ($id) {
            docker rm -f -v $id | Out-Null
            if ($LASTEXITCODE -ne 0) { throw "Could not remove the rehearsal container: $id" }
        }
        if ($imageBuilt) {
            docker image rm $tag | Out-Null
            if ($LASTEXITCODE -ne 0) { Write-Warning "Could not remove the rehearsal image tag: $tag" }
        }
    } finally {
        Pop-Location
    }
}
