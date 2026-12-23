#!/usr/bin/env bash

set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
RUN_DIR="${AYF_SERVICE_RUN_DIR:-$ROOT_DIR/.run}"
LOG_DIR="${AYF_SERVICE_LOG_DIR:-$ROOT_DIR/logs}"
PID_FILE="$RUN_DIR/app.pid"
LOG_FILE="$LOG_DIR/app.log"
PREVIOUS_LOG_FILE="$LOG_DIR/app.previous.log"

say() {
  printf '%s\n' "$*"
}

fail() {
  printf 'Error: %s\n' "$*" >&2
  exit 1
}

ensure_runtime_dirs() {
  mkdir -p "$RUN_DIR" "$LOG_DIR"
}

read_service_pid() {
  local pid
  [[ -f "$PID_FILE" ]] || return 1
  pid="$(tr -d '[:space:]' < "$PID_FILE")"
  [[ "$pid" =~ ^[0-9]+$ ]] || fail "Invalid PID file: $PID_FILE"
  printf '%s' "$pid"
}

process_exists() {
  kill -0 "$1" 2>/dev/null
}

is_managed_process() {
  local pid="$1"
  local command cwd pgid

  process_exists "$pid" || return 1
  command="$(ps -p "$pid" -o args= 2>/dev/null || true)"
  cwd="$(readlink "/proc/$pid/cwd" 2>/dev/null || true)"
  pgid="$(ps -p "$pid" -o pgid= 2>/dev/null | tr -d '[:space:]')"

  [[ "$cwd" == "$ROOT_DIR" ]] || return 1
  [[ "$pgid" == "$pid" ]] || return 1
  [[ "$command" == *"npm start"* || "$command" == *"npm run start"* ]]
}

prepare_start() {
  local pid

  ensure_runtime_dirs
  if ! pid="$(read_service_pid)"; then
    return
  fi

  if is_managed_process "$pid"; then
    fail "Service is already running with PID $pid. Use npm run service:restart."
  fi

  if process_exists "$pid"; then
    fail "PID $pid belongs to another process. Refusing to overwrite $PID_FILE."
  fi

  rm -f "$PID_FILE"
  say "Removed stale PID file."
}

build_production() {
  say "Building the production application..."
  (cd "$ROOT_DIR" && npm run build)
}

rotate_log() {
  ensure_runtime_dirs
  if [[ -f "$LOG_FILE" ]]; then
    mv -f "$LOG_FILE" "$PREVIOUS_LOG_FILE"
  fi
  printf '=== Web Tools Everything started %s ===\n' "$(date -Is)" > "$LOG_FILE"
}

launch_service() {
  local npm_bin pid attempt

  npm_bin="$(command -v npm)" || fail "npm was not found in PATH."
  rotate_log

  setsid bash -c '
    pid_file="$1"
    root_dir="$2"
    npm_bin="$3"
    printf "%s\n" "$$" > "$pid_file"
    cd "$root_dir"
    exec "$npm_bin" start
  ' ayf-service "$PID_FILE" "$ROOT_DIR" "$npm_bin" >> "$LOG_FILE" 2>&1 < /dev/null &

  for ((attempt = 0; attempt < 50; attempt += 1)); do
    [[ -s "$PID_FILE" ]] && break
    sleep 0.1
  done

  if ! pid="$(read_service_pid)"; then
    tail -n 40 "$LOG_FILE" >&2 || true
    fail "Service did not create its PID file."
  fi

  sleep 2
  if ! is_managed_process "$pid"; then
    if ! process_exists "$pid"; then
      rm -f "$PID_FILE"
    fi
    tail -n 40 "$LOG_FILE" >&2 || true
    fail "Service exited during startup. Review $LOG_FILE."
  fi

  say "Service started in the background with PID $pid."
  say "Log: $LOG_FILE"
}

start_service() {
  prepare_start
  build_production
  launch_service
}

stop_service() {
  local pid attempt

  if ! pid="$(read_service_pid)"; then
    say "Service is not running (no PID file)."
    return
  fi

  if ! process_exists "$pid"; then
    rm -f "$PID_FILE"
    say "Removed stale PID file; service was already stopped."
    return
  fi

  is_managed_process "$pid" || fail "PID $pid is not the managed AYF service; refusing to stop it."

  say "Stopping service process group $pid..."
  kill -TERM -- "-$pid"
  for ((attempt = 0; attempt < 100; attempt += 1)); do
    if ! process_exists "$pid"; then
      rm -f "$PID_FILE"
      say "Service stopped."
      return
    fi
    sleep 0.1
  done

  fail "Service did not stop within 10 seconds. Inspect it with: ps -fp $pid"
}

restart_service() {
  local pid

  if pid="$(read_service_pid)" && process_exists "$pid" && ! is_managed_process "$pid"; then
    fail "PID $pid is not the managed AYF service; refusing to restart it."
  fi

  build_production
  stop_service
  prepare_start
  launch_service
}

show_status() {
  local pid

  if ! pid="$(read_service_pid)"; then
    say "Service status: stopped"
    return
  fi

  if is_managed_process "$pid"; then
    say "Service status: running"
    ps -p "$pid" -o pid=,ppid=,pgid=,etime=,args=
    say "Log: $LOG_FILE"
    return
  fi

  if process_exists "$pid"; then
    fail "Service status: PID file points to an unrelated process ($pid)."
  fi

  say "Service status: stopped (stale PID file: $PID_FILE)"
}

show_logs() {
  local mode="${1:-follow}"

  [[ -f "$LOG_FILE" ]] || fail "No service log exists yet: $LOG_FILE"
  if [[ "$mode" == "--no-follow" ]]; then
    tail -n 100 "$LOG_FILE"
  else
    tail -n 100 -f "$LOG_FILE"
  fi
}

case "${1:-}" in
  start)
    start_service
    ;;
  stop)
    stop_service
    ;;
  restart)
    restart_service
    ;;
  status)
    show_status
    ;;
  logs)
    show_logs "${2:-follow}"
    ;;
  *)
    fail "Usage: scripts/service.sh <start|stop|restart|status|logs [--no-follow]>"
    ;;
esac
