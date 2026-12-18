#!/bin/bash

echo "========================================"
echo "Restarting Backend Server"
echo "========================================"
echo ""

# Find and kill Node process on port 8081
echo "Looking for process on port 8081..."
PID=$(lsof -ti:8081)

if [ ! -z "$PID" ]; then
    echo "Found PID: $PID"
    echo "Killing process..."
    kill -9 $PID
    echo "✅ Process killed"
else
    echo "No process found on port 8081"
fi

echo ""
echo "Waiting 2 seconds..."
sleep 2

echo ""
echo "Starting server..."
cd "$(dirname "$0")"
npm start

echo ""
echo "========================================"
echo "Server started!"
echo "========================================"
