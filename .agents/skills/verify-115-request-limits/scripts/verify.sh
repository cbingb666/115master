#!/usr/bin/env bash
set -euo pipefail

scripts=$(CDPATH= cd -- "$(dirname -- "$0")" && pwd)
root=$(CDPATH= cd -- "$scripts/../../../.." && pwd)
cd "$root"

if [[ $# -ne 0 ]]; then
  echo '用法：.agents/skills/verify-115-request-limits/scripts/verify.sh' >&2
  exit 2
fi

missing() {
  echo "$1" >&2
  exit 2
}

if [[ ! -d node_modules || ! -d packages/mcp/node_modules ]]; then
  missing '缺少依赖：先在仓库根目录执行 pnpm install --frozen-lockfile'
fi

java_bin=${TLA115_JAVA:-$HOME/.local/share/mise/installs/java/temurin-25/bin/java}
tla_jar=${TLA115_TLA_JAR:-$HOME/.local/share/mise/installs/http-tla2tools/1.7.4/tla2tools.jar}
expected_sha=936a262061c914694dfd669a543be24573c45d5aa0ff20a8b96b23d01e050e88

[[ -x "$java_bin" ]] || missing "缺少 Java 25.0.5：$java_bin（可用 mise use java@temurin-25 安装，或用 TLA115_JAVA 指定同版本）"
[[ -f "$tla_jar" ]] || missing "缺少 tla2tools 1.7.4：$tla_jar（可用 mise use http:tla2tools@1.7.4 安装，或用 TLA115_TLA_JAR 指定同版本）"

actual_sha=$(sha256sum "$tla_jar" | awk '{print $1}')
[[ "$actual_sha" == "$expected_sha" ]] || missing "tla2tools 校验失败：期望 $expected_sha，实际 $actual_sha"

java_version=$("$java_bin" -version 2>&1 | head -n 1)
[[ "$java_version" == *'"25.0.5"'* ]] || missing "Java 版本不符：$java_version（需要 Temurin 25.0.5）"

tla_dir=.agents/skills/verify-115-request-limits/tla
mkdir -p .audit/verify-115-request-limits
output=$(mktemp -d ".audit/verify-115-request-limits/$(date +%Y%m%d-%H%M%S).XXXXXX")
metadir=$(mktemp -d "${TMPDIR:-/tmp}/verify-115-request-limits.XXXXXX")
cleanup() { rm -rf "$metadir"; }
trap cleanup EXIT
printf '证据目录：%s\n' "$output"

tla_exit=0
run_tla() {
  local cfg=$1
  local log="$output/$cfg.log"
  mkdir -p "$metadir/$cfg"
  set +e
  timeout 180 "$java_bin" -XX:+UseParallelGC -cp "$tla_jar" tlc2.TLC \
    -workers 1 -config "$tla_dir/configs/$cfg.cfg" -metadir "$metadir/$cfg" \
    "$tla_dir/RequestLimits.tla" >"$log" 2>&1
  tla_exit=$?
  set -e
}

status=0
for cfg in core_biz core_auth core_data_media core_data_oss core_cooldown core_clean; do
  run_tla "$cfg"
  if [[ "$tla_exit" -eq 0 ]] && grep -q 'No error has been found' "$output/$cfg.log"; then
    echo "PASS 契约 $cfg"
  else
    echo "FAIL 契约 $cfg（exit=$tla_exit，日志 $output/$cfg.log）" >&2
    grep -m1 -E 'Error: ' "$output/$cfg.log" >&2 || true
    status=1
  fi
done

for entry in \
  ref_quiet:RefQuietPerLane \
  ref_global_quiet:RefGlobalQuiet \
  ref_waf_global:RefGlobalWafStop \
  ref_verify:RefVerifyStopsTasks \
  ref_serial:RefSerial \
  ref_rate1:RefOnePerSecond \
  ref_rate2:RefTwoPerSecond \
  ref_rate5:RefFivePerSecond \
  ref_recovery_a:RefRecoverySchedule \
  ref_recovery_b:RefRecoverySchedule \
  ref_daily:RefDailyBudget
do
  cfg=${entry%%:*}
  inv=${entry#*:}
  run_tla "$cfg"
  log="$output/$cfg.log"
  if [[ "$tla_exit" -eq 0 ]] && grep -q 'No error has been found' "$log"; then
    echo "PASS 参考 $cfg：$inv"
  elif [[ "$tla_exit" -eq 12 ]] && grep -Fq "Error: Invariant $inv is violated." "$log"; then
    echo "FAIL 参考 $cfg：$inv 被违反（参考限制退化，日志 $log）" >&2
    status=1
  elif grep -q 'Error: Invariant' "$log"; then
    other=$(grep -m1 -oE 'Invariant [A-Za-z0-9_]+' "$log" || true)
    echo "FAIL 参考 $cfg：预期 $inv 通过，实际为 ${other:-未知不变量}（日志 $log）" >&2
    status=1
  else
    echo "FAIL 参考 $cfg：TLC 未正常完成（exit=$tla_exit，日志 $log）" >&2
    grep -m1 -E 'Error: ' "$log" >&2 || true
    status=1
  fi
done

echo '== 构建工作区依赖'
if ! pnpm turbo run build --filter='@115master/mcp^...' >"$output/build.log" 2>&1; then
  echo "FAIL 构建工作区依赖（日志 $output/build.log）" >&2
  tail -n 20 "$output/build.log" >&2
  status=1
else
  echo 'PASS 构建工作区依赖'
fi

echo '== 运行代码一致性测试（模型常量同步 + RequestControl 契约）'
if pnpm --filter @115master/mcp exec vitest run \
  src/runtime/requestControlLimits.test.ts \
  src/runtime/requestControl.test.ts >"$output/vitest.log" 2>&1; then
  echo 'PASS 代码一致性测试'
else
  echo "FAIL 代码一致性测试（日志 $output/vitest.log）" >&2
  tail -n 30 "$output/vitest.log" >&2
  status=1
fi

echo '== 运行 Playwright 调试入口闸门测试'
if pnpm --filter @115master/playwright115 exec vitest run src/requestGate.test.ts >"$output/playwright-gate.log" 2>&1; then
  echo 'PASS Playwright 调试入口闸门'
else
  echo "FAIL Playwright 调试入口闸门（日志 $output/playwright-gate.log）" >&2
  tail -n 30 "$output/playwright-gate.log" >&2
  status=1
fi

echo '== 运行 Monkey 账号级闸门测试'
if pnpm --filter @115master/monkey exec vitest run --project=unit \
  src/utils/request/__tests__/accountGate.test.ts \
  src/utils/request/__tests__/gmRequestGate.test.ts \
  src/utils/request/__tests__/gateCoverage.test.ts >"$output/monkey-gate.log" 2>&1; then
  echo 'PASS Monkey 账号级闸门'
else
  echo "FAIL Monkey 账号级闸门（日志 $output/monkey-gate.log）" >&2
  tail -n 30 "$output/monkey-gate.log" >&2
  status=1
fi

if [[ "$status" -eq 0 ]]; then
  echo "完成：契约与 11 个参考限制配置全部通过，MCP/Playwright/Monkey 闸门测试通过；日志 $output"
else
  echo "失败：存在契约违反、参考限制退化或检查错误；日志 $output" >&2
fi
exit "$status"
