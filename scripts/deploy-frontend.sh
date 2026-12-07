#!/bin/bash

# ===========================================
# Blue-Green Deployment Script
# ===========================================

set -e

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
PROJECT_DIR="$(dirname "$SCRIPT_DIR")"

cd "$PROJECT_DIR"

echo "======================================"
echo "  藍綠部署 (Blue-Green Deployment)"
echo "======================================"
echo ""

# Load environment variables
if [ -f .env ]; then
    export $(cat .env | grep -v '^#' | xargs)
    echo "✓ 已載入 .env 環境變數"
else
    echo "✗ 錯誤: .env 檔案不存在"
    exit 1
fi

PROXY_CONF="./docker/nginx/proxy.conf"

# Determine current active color
get_current_color() {
    if grep -q "server frontend-blue:80" "$PROXY_CONF" 2>/dev/null; then
        echo "blue"
    else
        echo "green"
    fi
}

CURRENT_COLOR=$(get_current_color)

if [ "$CURRENT_COLOR" = "blue" ]; then
    NEW_COLOR="green"
    OLD_COLOR="blue"
else
    NEW_COLOR="blue"
    OLD_COLOR="green"
fi

echo "目前運行: $OLD_COLOR"
echo "即將部署: $NEW_COLOR"
echo ""

# Step 1: Build new version
echo "► 步驟 1: 建置新版本 (frontend-$NEW_COLOR)..."
echo "-------------------------------------------"
# 正常約 30 秒；設上限避免主機資源不足時卡死整個部署（逾時則不切換流量，舊版持續服務）
BUILD_TIMEOUT="${FRONTEND_BUILD_TIMEOUT:-5m}"
code=0
timeout --kill-after=15s "$BUILD_TIMEOUT" docker compose build frontend-$NEW_COLOR || code=$?
if [ "$code" != "0" ]; then
    echo ""
    if [ "$code" = "124" ] || [ "$code" = "137" ]; then
        echo "✗ 建置超過 $BUILD_TIMEOUT 被中止，請檢查主機資源："
        free -h || true
        df -h . || true
    else
        echo "✗ 建置失敗 (exit $code)"
    fi
    echo "流量未切換，目前仍由 frontend-$OLD_COLOR 提供服務"
    exit "$code"
fi

# Step 2: Start new container
echo ""
echo "► 步驟 2: 啟動新容器..."
echo "-------------------------------------------"
docker compose up -d frontend-$NEW_COLOR

# Step 3: Wait for health check
echo ""
echo "► 步驟 3: 等待新容器就緒..."
echo "-------------------------------------------"
sleep 5

# Check if new container is healthy
if docker compose ps frontend-$NEW_COLOR | grep -q "Up"; then
    echo "✓ frontend-$NEW_COLOR 已就緒"
else
    echo "✗ frontend-$NEW_COLOR 啟動失敗"
    exit 1
fi

# Step 4: Switch proxy to new color
echo ""
echo "► 步驟 4: 切換流量至 $NEW_COLOR..."
echo "-------------------------------------------"

cat > "$PROXY_CONF" << EOF
# Blue-Green Deployment Proxy Config
# Active: $NEW_COLOR (Updated: $(date))

upstream frontend {
    server frontend-$NEW_COLOR:80;
}

upstream backend {
    server backend-nginx:80;
}

server {
    listen 80;
    server_name localhost;

    # 前面還有 Nginx Proxy Manager（NPM）。信任來自內網/docker 網段的 X-Real-IP，
    # 讓 \$remote_addr 還原成真實客戶端 IP，再透過下方 X-Real-IP 傳給後端。
    # NPM 預設會以 \$remote_addr 覆寫 X-Real-IP，客戶端無法偽造。
    set_real_ip_from 10.0.0.0/8;
    set_real_ip_from 172.16.0.0/12;
    set_real_ip_from 192.168.0.0/16;
    set_real_ip_from 127.0.0.1;
    # NPM 主機（與正式機同一台）以公網 IP 轉發進來，來源會是這個位址
    set_real_ip_from 139.162.15.125;
    real_ip_header X-Real-IP;

    # 媒體上傳：圖片 ≤10MB、影片 ≤200MB，multipart 另留 overhead
    location ^~ /api/media {
        client_max_body_size 210m;
        client_body_timeout 300s;

        proxy_pass http://backend;
        proxy_http_version 1.1;
        proxy_set_header Host \$host;
        proxy_set_header X-Real-IP \$remote_addr;
        proxy_set_header X-Forwarded-For \$proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto \$scheme;

        # 大檔上傳／預覽圖產生（ffmpeg）可能超過預設 60 秒
        proxy_read_timeout 300s;
        proxy_send_timeout 300s;

        # CORS headers
        add_header 'Access-Control-Allow-Origin' '*' always;
        add_header 'Access-Control-Allow-Methods' 'GET, POST, PUT, DELETE, OPTIONS' always;
        add_header 'Access-Control-Allow-Headers' 'Origin, X-Requested-With, Content-Type, Accept, Authorization' always;

        if (\$request_method = 'OPTIONS') {
            add_header 'Access-Control-Allow-Origin' '*';
            add_header 'Access-Control-Allow-Methods' 'GET, POST, PUT, DELETE, OPTIONS';
            add_header 'Access-Control-Allow-Headers' 'Origin, X-Requested-With, Content-Type, Accept, Authorization';
            add_header 'Access-Control-Max-Age' 86400;
            add_header 'Content-Length' 0;
            add_header 'Content-Type' 'text/plain charset=UTF-8';
            return 204;
        }
    }

    # 公開媒體檔案由 backend nginx 直接提供（LINE 需免登入下載）
    location ^~ /media/ {
        proxy_pass http://backend;
        proxy_http_version 1.1;
        proxy_set_header Host \$host;
        proxy_set_header X-Real-IP \$remote_addr;
        proxy_set_header X-Forwarded-For \$proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto \$scheme;
        proxy_cache_bypass \$http_upgrade;

        # 影片檔較大，避免預設 60 秒讀取逾時
        proxy_read_timeout 300s;
        proxy_send_timeout 300s;
    }

    # API requests go to backend
    location /api/ {
        proxy_pass http://backend;
        proxy_http_version 1.1;
        proxy_set_header Host \$host;
        proxy_set_header X-Real-IP \$remote_addr;
        proxy_set_header X-Forwarded-For \$proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto \$scheme;

        # 大量發送是同步逐筆呼叫 LINE API（約 0.3 秒/筆），預設 60 秒不夠
        proxy_read_timeout 300s;
        proxy_send_timeout 300s;

        # CORS headers
        add_header 'Access-Control-Allow-Origin' '*' always;
        add_header 'Access-Control-Allow-Methods' 'GET, POST, PUT, DELETE, OPTIONS' always;
        add_header 'Access-Control-Allow-Headers' 'Origin, X-Requested-With, Content-Type, Accept, Authorization' always;
        
        if (\$request_method = 'OPTIONS') {
            add_header 'Access-Control-Allow-Origin' '*';
            add_header 'Access-Control-Allow-Methods' 'GET, POST, PUT, DELETE, OPTIONS';
            add_header 'Access-Control-Allow-Headers' 'Origin, X-Requested-With, Content-Type, Accept, Authorization';
            add_header 'Access-Control-Max-Age' 86400;
            add_header 'Content-Length' 0;
            add_header 'Content-Type' 'text/plain charset=UTF-8';
            return 204;
        }
    }

    # Frontend requests
    location / {
        proxy_pass http://frontend;
        proxy_http_version 1.1;
        proxy_set_header Upgrade \$http_upgrade;
        proxy_set_header Connection 'upgrade';
        proxy_set_header Host \$host;
        proxy_set_header X-Real-IP \$remote_addr;
        proxy_set_header X-Forwarded-For \$proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto \$scheme;
        proxy_cache_bypass \$http_upgrade;
    }

    location /health {
        return 200 'OK';
        add_header Content-Type text/plain;
    }
}
EOF

# Reload proxy
docker compose exec -T proxy nginx -s reload

echo "✓ 流量已切換至 $NEW_COLOR"

# Step 5: Optionally stop old container
echo ""
echo "► 步驟 5: 保留舊版本供回滾..."
echo "-------------------------------------------"
echo "舊版本 frontend-$OLD_COLOR 仍在運行，可使用以下命令回滾："
echo "  ./scripts/rollback.sh"
echo ""

echo "======================================"
echo "  ✓ 部署完成!"
echo "======================================"
echo ""
echo "服務端口: http://localhost:${FRONTEND_PORT:-8080}"
echo "目前運行版本: $NEW_COLOR"
echo ""
