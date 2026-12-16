#!/bin/bash
# Build the Next.js frontend and deploy to the correct Frappe folders:
#   HTML pages  → portal/www/portal/   (served at /portal/...)
#   JS/CSS/etc  → portal/public/       (served at /assets/portal/...)
#
# Run from the app root: bash apps/portal/build.sh

set -e

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
FRONTEND_DIR="$SCRIPT_DIR/frontend"
WWW_DIR="$SCRIPT_DIR/portal/www/portal"
PUBLIC_DIR="$SCRIPT_DIR/portal/public"

echo ""
echo "=== Portal — Build Frontend ==="
echo ""

# Check Node.js
if ! command -v node &>/dev/null; then
    echo "ERROR: Node.js não encontrado."
    echo "Instalar: curl -fsSL https://deb.nodesource.com/setup_20.x | sudo -E bash - && sudo apt-get install -y nodejs"
    exit 1
fi

echo "Node: $(node --version)  NPM: $(npm --version)"

# Check .env.local
if [ ! -f "$FRONTEND_DIR/.env.local" ]; then
    echo ""
    echo "ERROR: frontend/.env.local não encontrado!"
    echo "  cp $FRONTEND_DIR/.env.example $FRONTEND_DIR/.env.local"
    echo "  nano $FRONTEND_DIR/.env.local"
    exit 1
fi

if grep -q "your-erpnext.domain.com" "$FRONTEND_DIR/.env.local"; then
    echo "AVISO: Configure NEXT_PUBLIC_FRAPPE_URL em frontend/.env.local!"
    echo ""
fi

echo "A instalar dependências..."
cd "$FRONTEND_DIR"
npm install --silent

OUT_DIR="$FRONTEND_DIR/out"

# Apagar o build anterior: se o "next build" parar a meio, não se copia um "out/" antigo
# (aconteceu: o build parou sem erro e o script publicou a versão anterior como se fosse nova).
rm -rf "$OUT_DIR"

# Memória do Node para o build (usa a swap se a RAM não chegar); a cache antiga do .next também sai
export NODE_OPTIONS="${NODE_OPTIONS:---max-old-space-size=2048}"
export NEXT_TELEMETRY_DISABLED=1
rm -rf "$FRONTEND_DIR/.next"
echo "Memória livre antes do build:"; free -m | sed -n '1,3p'

echo "A compilar o frontend..."
if ! npm run build; then
    echo ""
    echo "ERRO: o 'next build' falhou (ver acima). Nada foi publicado; o portal continua como estava."
    exit 1
fi

if [ ! -f "$OUT_DIR/index.html" ]; then
    echo ""
    echo "ERRO: o 'next build' terminou mas não gerou $OUT_DIR/index.html."
    echo "  Causa mais comum: falta de memória (o processo é morto sem mensagem)."
    echo "  Ver:  free -m   e   dmesg -T | grep -i -E 'killed process|out of memory' | tail"
    echo "  Nada foi publicado; o portal continua como estava."
    exit 1
fi
echo "Build OK: $(find "$OUT_DIR" -name '*.html' | wc -l) páginas geradas."

# ── HTML pages → portal/www/portal/ ──────────────────────────────────────────
# Frappe renders all files in www/ through Jinja. We must:
#   1. Only put .html files here (not JS/CSS)
#   2. Prepend safe_render: 0 front matter to suppress the ".__" security check
echo "A copiar páginas HTML para www/portal/..."
rm -rf "$WWW_DIR"
mkdir -p "$WWW_DIR"

find "$OUT_DIR" -name "*.html" | while IFS= read -r f; do
    rel="${f#$OUT_DIR/}"
    dest="$WWW_DIR/$rel"
    mkdir -p "$(dirname "$dest")"
    # Frappe front matter:
    # - safe_render: 0  → disable Jinja security check on Next.js inline scripts
    # - no_cache: 1     → don't cache the HTML
    # - base_template_path → use our minimal template instead of Frappe's base
    #   (prevents Frappe from injecting socket.io/frappe.js which throws
    #    "Connection closed." as a global JS error caught by React)
    printf -- "---\nsafe_render: 0\nno_cache: 1\nbase_template_path: templates/portal_page.html\n---\n" > "$dest"
    cat "$f" >> "$dest"
done

# Copy RSC payload .txt files (Next.js fetches these for client-side navigation)
find "$OUT_DIR" -name "*.txt" | while IFS= read -r f; do
    rel="${f#$OUT_DIR/}"
    dest="$WWW_DIR/$rel"
    mkdir -p "$(dirname "$dest")"
    cp "$f" "$dest"
done

# ── _next/ static assets → portal/public/ ────────────────────────────────────
# Frappe serves portal/public/ at /assets/portal/ as true static files.
# next.config.mjs sets assetPrefix: '/assets/portal' so HTML files reference
# JS/CSS at /assets/portal/_next/static/...
echo "A copiar assets estáticos para public/..."
mkdir -p "$PUBLIC_DIR"
rm -rf "$PUBLIC_DIR/_next"
cp -r "$OUT_DIR/_next" "$PUBLIC_DIR/_next"

# ── Limpar a cache do site ───────────────────────────────────────────────────
# O Frappe guarda em cache as respostas "página não encontrada" (website_404) e a lista de páginas.
# Sem isto, uma página nova (ex.: /portal/pauta/) visitada antes do build continua a dar "not found".
BENCH_DIR="$(cd "$SCRIPT_DIR/../.." && pwd)"
if command -v bench &>/dev/null && [ -d "$BENCH_DIR/sites" ]; then
    echo "A limpar a cache do site..."
    (cd "$BENCH_DIR" && bench --site all clear-website-cache) \
        || echo "AVISO: não foi possível limpar a cache. Corra: bench --site <site> clear-website-cache"
else
    echo "AVISO: corra 'bench --site <site> clear-website-cache' para as páginas novas aparecerem."
fi

echo ""
echo "Build concluído!"
echo "  HTML  → $WWW_DIR"
echo "  Assets → $PUBLIC_DIR/_next"
echo ""
