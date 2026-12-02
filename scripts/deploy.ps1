param(
    [Parameter(Mandatory = $true)]
    [ValidatePattern('^\d{12}$')]
    [string]$AccountId,
    [string]$Profile = 'aws-luna-cs446',
    [switch]$Benchmark
)

$ErrorActionPreference = 'Stop'
$PSNativeCommandUseErrorActionPreference = $true
$project = Split-Path $PSScriptRoot -Parent
$region = 'us-east-1'
$stack = 'aws-luna-cs446'
$artifacts = "$stack-artifacts-$AccountId"

function Invoke-Aws {
    & aws @args --region $region --profile $Profile --no-cli-pager
    if ($LASTEXITCODE -ne 0) { throw "AWS CLI failed ($LASTEXITCODE): $($args[0]) $($args[1])" }
}

function Get-StackConfiguration {
    $outputs = Invoke-Aws cloudformation describe-stacks --stack-name $stack --query 'Stacks[0].Outputs' --output json | ConvertFrom-Json
    $configuration = @{}
    foreach ($item in $outputs) { $configuration[$item.OutputKey] = $item.OutputValue }
    return $configuration
}

$actualAccount = (Invoke-Aws sts get-caller-identity --query Account --output text).Trim()
if ($actualAccount -ne $AccountId) { throw 'The active AWS profile points to a different account.' }

Push-Location $project
try {
    $build = Join-Path $project '.build'
    New-Item -ItemType Directory -Force -Path $build | Out-Null
    $bundle = Join-Path $build 'function.zip'
    $configPath = Join-Path $build 'config.json'
    $benchmarkValue = $Benchmark.IsPresent.ToString().ToLowerInvariant()
    $ownsArtifactBucket = @(Invoke-Aws s3api list-buckets --query "Buckets[?Name=='$artifacts'].Name" --output json | ConvertFrom-Json) -contains $artifacts
    if (!$ownsArtifactBucket) {
        Invoke-Aws s3api create-bucket --bucket $artifacts | Out-Null
        Invoke-Aws s3api put-public-access-block --bucket $artifacts --public-access-block-configuration 'BlockPublicAcls=true,IgnorePublicAcls=true,BlockPublicPolicy=true,RestrictPublicBuckets=true'
    }

    npm ci --omit=dev
    if ($LASTEXITCODE -ne 0) { throw 'npm ci failed.' }
    if (Test-Path -LiteralPath $bundle) { Remove-Item -LiteralPath $bundle }
    tar -a -cf $bundle src package.json node_modules
    if ($LASTEXITCODE -ne 0) { throw 'Lambda packaging failed.' }
    # Restore dev dependencies: provision-user.mjs and verify-aws.mjs need the Cognito client.
    npm ci --no-audit --no-fund
    if ($LASTEXITCODE -ne 0) { throw 'npm ci failed.' }
    $hash = (Get-FileHash -Algorithm SHA256 -LiteralPath $bundle).Hash.ToLowerInvariant()
    $key = "lambda/$hash.zip"
    Invoke-Aws s3 cp $bundle "s3://$artifacts/$key" --only-show-errors
    $previousFlag = $env:LUNA_CLASS_BUILD
    $terminalSource = Join-Path $build ('terminal-' + [guid]::NewGuid().ToString('N'))
    node scripts/stage-terminal.mjs $terminalSource
    if ($LASTEXITCODE -ne 0) { throw 'Terminal source staging failed.' }
    Push-Location $terminalSource
    try {
        $env:LUNA_CLASS_BUILD = 'true'
        npm ci --no-audit --no-fund
        if ($LASTEXITCODE -ne 0) { throw 'Terminal dependencies failed to install.' }
        node scripts/build-aws.mjs
        if ($LASTEXITCODE -ne 0) { throw 'Terminal build failed.' }
        $terminalBundle = Join-Path $build 'terminal.zip'
        if (Test-Path -LiteralPath $terminalBundle) { Remove-Item -LiteralPath $terminalBundle }
        tar -a -cf $terminalBundle -C .open-next/server-functions/default .
        if ($LASTEXITCODE -ne 0) { throw 'Terminal packaging failed.' }
        $terminalHash = (Get-FileHash -Algorithm SHA256 -LiteralPath $terminalBundle).Hash.ToLowerInvariant()
        $terminalKey = "terminal/$terminalHash.zip"
        $terminalBuildId = (Get-Content -Raw -LiteralPath '.open-next/assets/BUILD_ID').Trim()
        Invoke-Aws s3 cp $terminalBundle "s3://$artifacts/$terminalKey" --only-show-errors
        Invoke-Aws s3 sync .open-next/cache "s3://$artifacts/terminal-cache" --only-show-errors
    } finally {
        $env:LUNA_CLASS_BUILD = $previousFlag
        Pop-Location
    }
    Invoke-Aws cloudformation deploy --stack-name $stack --template-file infra/template.yml --capabilities CAPABILITY_IAM --no-fail-on-empty-changeset --parameter-overrides "CodeBucket=$artifacts" "CodeKey=$key" "TerminalCodeKey=$terminalKey" "TerminalBuildId=$terminalBuildId" "BenchmarkEnabled=$benchmarkValue" --tags 'Project=AWSLunaCS446' 'Course=CS446'

    $config = Get-StackConfiguration
    @{
        cognitoHost = $config.CognitoHost
        clientId = $config.CognitoClientId
    } | ConvertTo-Json -Compress | Set-Content -LiteralPath $configPath -Encoding ascii
    $bucketUrl = "s3://$($config.Bucket)"
    Invoke-Aws s3 sync (Join-Path $terminalSource '.open-next/assets') $bucketUrl --only-show-errors
    Invoke-Aws s3 cp $configPath "$bucketUrl/config.json" --content-type application/json --cache-control no-store --only-show-errors
    Invoke-Aws cloudfront create-invalidation --distribution-id $config.DistributionId --paths '/*' --query 'Invalidation.Status' --output text
    Write-Output $config.Website
} finally {
    Pop-Location
    if ($terminalSource -and (Test-Path -LiteralPath $terminalSource)) {
        $resolvedBuild = (Resolve-Path -LiteralPath $build).Path
        $resolvedSource = (Resolve-Path -LiteralPath $terminalSource).Path
        if ((Split-Path $resolvedSource -Parent) -eq $resolvedBuild -and (Split-Path $resolvedSource -Leaf) -match '^terminal-[0-9a-f]{32}$') {
            Remove-Item -LiteralPath $resolvedSource -Recurse -Force
        }
    }
}
