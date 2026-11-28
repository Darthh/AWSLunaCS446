param(
    [Parameter(Mandatory = $true)]
    [ValidatePattern('^\d{12}$')]
    [string]$AccountId,
    [string]$Profile = 'aws-luna-cs446'
)

$ErrorActionPreference = 'Stop'
$PSNativeCommandUseErrorActionPreference = $true
$region = 'us-east-1'
$stack = 'aws-luna-cs446'
$artifacts = "$stack-artifacts-$AccountId"

function Invoke-Aws {
    & aws @args --region $region --profile $Profile --no-cli-pager
    if ($LASTEXITCODE -ne 0) { throw "AWS CLI failed ($LASTEXITCODE): $($args[0]) $($args[1])" }
}

$actualAccount = (Invoke-Aws sts get-caller-identity --query Account --output text).Trim()
if ($actualAccount -ne $AccountId) { throw 'The active AWS profile points to a different account.' }

$bucket = (Invoke-Aws cloudformation describe-stacks --stack-name $stack --query "Stacks[0].Outputs[?OutputKey=='Bucket'].OutputValue | [0]" --output text).Trim()
if ($bucket -notlike "$stack-site-*") { throw 'The stack did not return its expected class site bucket.' }

Invoke-Aws s3 rm "s3://$bucket" --recursive --only-show-errors
Invoke-Aws cloudformation delete-stack --stack-name $stack
Invoke-Aws cloudformation wait stack-delete-complete --stack-name $stack
Invoke-Aws s3 rb "s3://$artifacts" --force
Write-Output 'The class stack and its artifact bucket were removed.'
