#!/usr/bin/env bash
set -Eeuo pipefail

# Los runners de GitHub Actions suelen tener un PATH reducido sin /usr/sbin.
export PATH="${PATH}:/usr/local/sbin:/usr/sbin:/sbin"

# ==============================================================================
# Deploy atómico para YonKode (self-hosted runner en Linux, usuario yucef)
#
# Nginx debe apuntar su `root` a:
#   /var/www/yonkode/current
#
# Variables configurables por entorno (opcional):
#   BASE_DIR         Directorio base de despliegues (default: /var/www/yonkode)
#   KEEP_RELEASES    Cantidad de releases a conservar (default: 5)
#   HEALTHCHECK_URL  URL para validar respuesta HTTP (default: https://yonkode.dev)
#   NGINX_RELOAD     "true" para validar y recargar Nginx (default: false)
#   BUILD_OUTPUT_DIR Carpeta de salida del build si hay package.json (auto: dist/build/out)
# ==============================================================================

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
REPO_DIR="$(cd "${SCRIPT_DIR}/.." && pwd)"

BASE_DIR="${BASE_DIR:-/var/www/yonkode}"
RELEASES_DIR="${BASE_DIR}/releases"
CURRENT_LINK="${BASE_DIR}/current"
KEEP_RELEASES="${KEEP_RELEASES:-5}"
HEALTHCHECK_URL="${HEALTHCHECK_URL:-https://yonkode.dev}"
NGINX_RELOAD="${NGINX_RELOAD:-false}"
BUILD_OUTPUT_DIR="${BUILD_OUTPUT_DIR:-}"

TIMESTAMP="$(date -u +%Y%m%d%H%M%S)"
GIT_SHA="$(git -C "${REPO_DIR}" rev-parse --short HEAD 2>/dev/null || echo "manual")"
NEW_RELEASE="${RELEASES_DIR}/${TIMESTAMP}-${GIT_SHA}"
PREV_RELEASE=""
SWAPPED="false"

log() {
  printf '[deploy %s] %s\n' "$(date -u +%H:%M:%S)" "$*"
}

fail() {
  printf '[deploy ERROR] %s\n' "$*" >&2
  exit 1
}

rollback() {
  if [[ "${SWAPPED}" == "true" ]]; then
    if [[ -n "${PREV_RELEASE}" && -d "${PREV_RELEASE}" ]]; then
      log "Revirtiendo a la release anterior: ${PREV_RELEASE}"
      ln -sfn "${PREV_RELEASE}" "${CURRENT_LINK}.tmp"
      mv -Tf "${CURRENT_LINK}.tmp" "${CURRENT_LINK}"
      if [[ "${NGINX_RELOAD}" == "true" ]]; then
        SYSTEMCTL_BIN="$(command -v systemctl || true)"
        if [[ -n "${SYSTEMCTL_BIN}" ]]; then
          sudo -n "${SYSTEMCTL_BIN}" reload nginx || true
        fi
      fi
    else
      log "No hay release anterior para hacer rollback; removiendo enlace fallido."
      rm -f "${CURRENT_LINK}"
    fi
  fi
  if [[ -d "${NEW_RELEASE}" ]]; then
    rm -rf "${NEW_RELEASE}"
  fi
}

on_error() {
  local exit_code=$?
  log "Fallo detectado (exit ${exit_code}). Ejecutando limpieza/rollback..."
  rollback
  exit "${exit_code}"
}

trap on_error ERR

# 1. Verificar dependencias básicas
command -v rsync >/dev/null 2>&1 || fail "rsync no está instalado."

# 2. Build opcional si existe package.json
SOURCE_DIR="${REPO_DIR}"

if [[ -f "${REPO_DIR}/package.json" ]]; then
  log "Detectado package.json. Verificando dependencias y build..."
  command -v node >/dev/null 2>&1 || fail "node no está instalado."
  command -v npm >/dev/null 2>&1 || fail "npm no está instalado."

  if [[ -f "${REPO_DIR}/package-lock.json" ]]; then
    (cd "${REPO_DIR}" && npm ci)
  else
    (cd "${REPO_DIR}" && npm install)
  fi

  if node -e "const p = require('${REPO_DIR}/package.json'); process.exit(p.scripts && p.scripts.build ? 0 : 1)"; then
    (cd "${REPO_DIR}" && npm run build)

    if [[ -n "${BUILD_OUTPUT_DIR}" ]]; then
      SOURCE_DIR="${REPO_DIR}/${BUILD_OUTPUT_DIR}"
    elif [[ -d "${REPO_DIR}/dist" ]]; then
      SOURCE_DIR="${REPO_DIR}/dist"
    elif [[ -d "${REPO_DIR}/build" ]]; then
      SOURCE_DIR="${REPO_DIR}/build"
    elif [[ -d "${REPO_DIR}/out" ]]; then
      SOURCE_DIR="${REPO_DIR}/out"
    else
      fail "Se ejecutó 'npm run build' pero no se encontró dist/, build/ ni out/. Define BUILD_OUTPUT_DIR."
    fi
  else
    log "package.json no define script 'build'; se desplegará el contenido estático."
  fi
else
  log "Sin package.json; modo sitio estático directo."
fi

# 3. Validaciones previas al deploy
log "Validando archivos en ${SOURCE_DIR}..."
[[ -d "${SOURCE_DIR}" ]] || fail "El directorio fuente no existe: ${SOURCE_DIR}"
[[ -s "${SOURCE_DIR}/index.html" ]] || fail "Falta index.html o está vacío en ${SOURCE_DIR}"

# 4. Crear nueva release con rsync
log "Preparando directorio base: ${BASE_DIR}"
mkdir -p "${RELEASES_DIR}"

if [[ -L "${CURRENT_LINK}" ]]; then
  PREV_RELEASE="$(readlink -f "${CURRENT_LINK}")"
elif [[ -e "${CURRENT_LINK}" ]]; then
  fail "${CURRENT_LINK} existe pero no es un enlace simbólico. Revisa la estructura en el servidor."
fi

log "Copiando archivos a nueva release: ${NEW_RELEASE}"
mkdir -p "${NEW_RELEASE}"

rsync -a --delete \
  --exclude='.git/' \
  --exclude='.github/' \
  --exclude='deploy/' \
  --exclude='node_modules/' \
  --exclude='.env' \
  --exclude='.env.*' \
  --exclude='*.log' \
  --exclude='.vscode/' \
  --exclude='.idea/' \
  --exclude='.DS_Store' \
  --exclude='Thumbs.db' \
  "${SOURCE_DIR}/" "${NEW_RELEASE}/"

chmod -R a+rX "${NEW_RELEASE}"

# 5. Cambio atómico del symlink current
log "Activando release ${NEW_RELEASE} -> ${CURRENT_LINK}"
ln -sfn "${NEW_RELEASE}" "${CURRENT_LINK}.tmp"
mv -Tf "${CURRENT_LINK}.tmp" "${CURRENT_LINK}"
SWAPPED="true"

# 6. Validar y recargar Nginx
if [[ "${NGINX_RELOAD}" == "true" ]]; then
  NGINX_BIN="$(command -v nginx || true)"
  [[ -n "${NGINX_BIN}" ]] || fail "nginx no está instalado o no está en PATH (o define NGINX_RELOAD=false)."
  SYSTEMCTL_BIN="$(command -v systemctl || true)"
  [[ -n "${SYSTEMCTL_BIN}" ]] || fail "systemctl no está disponible en PATH."
  log "Validando configuración de Nginx (${NGINX_BIN})..."
  sudo -n "${NGINX_BIN}" -t || fail "Falló 'sudo -n ${NGINX_BIN} -t'. Verifica permisos sudoers para el usuario del runner."
  log "Recargando Nginx..."
  sudo -n "${SYSTEMCTL_BIN}" reload nginx || fail "Falló 'sudo -n ${SYSTEMCTL_BIN} reload nginx'."
else
  log "NGINX_RELOAD=false; se omite recarga de Nginx."
fi

# 7. Healthcheck HTTP
if [[ -n "${HEALTHCHECK_URL}" ]]; then
  command -v curl >/dev/null 2>&1 || fail "curl no está instalado."
  log "Ejecutando healthcheck en ${HEALTHCHECK_URL}..."
  ok="false"
  for attempt in 1 2 3 4 5; do
    if curl -fsSL --max-time 5 "${HEALTHCHECK_URL}" >/dev/null; then
      ok="true"
      break
    fi
    log "Intento ${attempt}/5 falló, reintentando en 2s..."
    sleep 2
  done
  [[ "${ok}" == "true" ]] || fail "Healthcheck falló para ${HEALTHCHECK_URL}."
  log "Healthcheck OK."
else
  log "Aviso: HEALTHCHECK_URL no está definida; se omite validación HTTP."
fi

# 8. Limpiar releases antiguas
log "Limpiando releases antiguas (conservando últimas ${KEEP_RELEASES})..."
if [[ -d "${RELEASES_DIR}" ]]; then
  mapfile -t releases < <(ls -1dt "${RELEASES_DIR}"/*/ 2>/dev/null || true)
  count=0
  for dir in "${releases[@]}"; do
    dir="${dir%/}"
    if [[ "${dir}" == "${NEW_RELEASE}" ]]; then
      count=$((count + 1))
      continue
    fi
    count=$((count + 1))
    if (( count > KEEP_RELEASES )); then
      log "Eliminando release antigua: ${dir}"
      rm -rf "${dir}"
    fi
  done
fi

trap - ERR
log "Deploy completado exitosamente: ${NEW_RELEASE}"
