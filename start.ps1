# Starts HomePost with your keys loaded from keys.local.ps1 (if it exists).
Set-Location -LiteralPath $PSScriptRoot
$keys = Join-Path $PSScriptRoot 'keys.local.ps1'
if (Test-Path $keys) { . $keys } else { Write-Host 'No keys.local.ps1 found: running in test mode (no real payments or emails).' }
Write-Host ('Stripe key loaded: ' + [bool]$env:STRIPE_SECRET_KEY + '   Resend key loaded: ' + [bool]$env:RESEND_API_KEY)
& 'C:\Program Files\nodejs\node.exe' server.js
