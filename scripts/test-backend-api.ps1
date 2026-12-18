# Test Backend API Endpoints (PowerShell)

Write-Host "================================" -ForegroundColor Cyan
Write-Host "Testing Winvest Backend API" -ForegroundColor Cyan
Write-Host "================================`n" -ForegroundColor Cyan

$WALLET = "0x4ce35e88eb79ea9bd41f9e328c668d938abd8211"

# Test 1: Config endpoint
Write-Host "Test 1: GET /api/relayer/7702/config" -ForegroundColor Yellow
Write-Host "--------------------------------------"
try {
    $response = Invoke-RestMethod -Uri "http://localhost:3000/api/relayer/7702/config" -Method Get
    Write-Host ($response | ConvertTo-Json -Depth 10) -ForegroundColor Green
} catch {
    Write-Host "❌ Failed: $_" -ForegroundColor Red
}
Write-Host "`n"

# Test 2: Prepare endpoint
Write-Host "Test 2: POST /api/relayer/7702/prepare" -ForegroundColor Yellow
Write-Host "--------------------------------------"
try {
    $body = @{ user = $WALLET } | ConvertTo-Json
    $response = Invoke-RestMethod -Uri "http://localhost:3000/api/relayer/7702/prepare" -Method Post -Body $body -ContentType "application/json"
    Write-Host ($response | ConvertTo-Json -Depth 10) -ForegroundColor Green
} catch {
    Write-Host "❌ Failed: $_" -ForegroundColor Red
}
Write-Host "`n"

# Test 3: Delegation check
Write-Host "Test 3: GET /api/relayer/7702/delegation/$WALLET" -ForegroundColor Yellow
Write-Host "--------------------------------------"
try {
    $response = Invoke-RestMethod -Uri "http://localhost:3000/api/relayer/7702/delegation/$WALLET" -Method Get
    Write-Host ($response | ConvertTo-Json -Depth 10) -ForegroundColor Green
} catch {
    Write-Host "❌ Failed: $_" -ForegroundColor Red
}
Write-Host "`n"

# Test 4: Backend health
Write-Host "Test 4: Backend Health" -ForegroundColor Yellow
Write-Host "--------------------------------------"
try {
    $response = Invoke-WebRequest -Uri "http://localhost:3000/api/relayer/7702/config" -Method Get -UseBasicParsing
    if ($response.StatusCode -eq 200) {
        Write-Host "✅ Backend is responding (HTTP $($response.StatusCode))" -ForegroundColor Green
    } else {
        Write-Host "⚠️ Backend returned HTTP $($response.StatusCode)" -ForegroundColor Yellow
    }
} catch {
    Write-Host "❌ Backend is not responding: $_" -ForegroundColor Red
}
Write-Host "`n"

Write-Host "================================" -ForegroundColor Cyan
Write-Host "If all tests show JSON responses," -ForegroundColor Cyan
Write-Host "then the backend is working!" -ForegroundColor Cyan
Write-Host "================================" -ForegroundColor Cyan
