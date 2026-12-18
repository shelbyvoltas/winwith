#!/bin/bash
# Test Backend API Endpoints

echo "================================"
echo "Testing Winvest Backend API"
echo "================================"
echo ""

# Test 1: Config endpoint
echo "Test 1: GET /api/relayer/7702/config"
echo "--------------------------------------"
curl -s http://localhost:3000/api/relayer/7702/config | jq . || echo "❌ Failed to get config"
echo ""
echo ""

# Test 2: Prepare endpoint  
WALLET="0x4ce35e88eb79ea9bd41f9e328c668d938abd8211"
echo "Test 2: POST /api/relayer/7702/prepare"
echo "--------------------------------------"
curl -s -X POST http://localhost:3000/api/relayer/7702/prepare \
  -H "Content-Type: application/json" \
  -d "{\"user\":\"$WALLET\"}" | jq . || echo "❌ Failed to prepare"
echo ""
echo ""

# Test 3: Delegation check
echo "Test 3: GET /api/relayer/7702/delegation/$WALLET"
echo "--------------------------------------"
curl -s "http://localhost:3000/api/relayer/7702/delegation/$WALLET" | jq . || echo "❌ Failed to check delegation"
echo ""
echo ""

# Test 4: Check if backend is responding
echo "Test 4: Backend Health"
echo "--------------------------------------"
HTTP_CODE=$(curl -s -o /dev/null -w "%{http_code}" http://localhost:3000/api/relayer/7702/config)
if [ "$HTTP_CODE" = "200" ]; then
  echo "✅ Backend is responding (HTTP $HTTP_CODE)"
else
  echo "❌ Backend returned HTTP $HTTP_CODE"
fi
echo ""

echo "================================"
echo "If all tests show JSON responses,"
echo "then the backend is working!"
echo "================================"
