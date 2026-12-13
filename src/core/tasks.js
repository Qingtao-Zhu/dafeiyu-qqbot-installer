'use strict';
const path = require('node:path');
const fs = require('node:fs');
const { execFile } = require('node:child_process');

// All generated .ps1 files are pure ASCII. Non-ASCII paths are passed as UTF-8
// base64 string literals and decoded inside PowerShell at run time.

function b64(value) {
  return Buffer.from(String(value == null ? '' : value), 'utf8').toString('base64');
}

function encodedCommand(script) {
  return Buffer.from(String(script), 'utf16le').toString('base64');
}

function decodeExpr(literal) {
  return "[Text.Encoding]::UTF8.GetString([Convert]::FromBase64String('" + literal + "'))";
}

function asciiOnly(text) {
  return /^[\x00-\x7F]*$/.test(String(text));
}

function assertAscii(text) {
  if (!asciiOnly(text)) throw new Error('生成的 PowerShell 脚本不是纯 ASCII');
  return text;
}

function taskNames(sandbox) {
  const p = sandbox ? 'QQBotInstaller-Sandbox-' : 'QQBotInstaller-';
  return {
    autostart: p + 'Autostart',
    watchdog: p + 'Watchdog',
    revive: p + 'Revive',
    test: 'QQBotInstaller-Sandbox-Test',
  };
}

function makeRegisterScript(spec) {
  const name = spec.name;
  const trigger = spec.trigger || 'logon';
  const interval = Number(spec.intervalMinutes || 5);
  let triggerLine;
  if (trigger === 'interval') {
    triggerLine = '$trigger = New-ScheduledTaskTrigger -Once -At (Get-Date) -RepetitionInterval (New-TimeSpan -Minutes ' + interval + ') -RepetitionDuration (New-TimeSpan -Days 3650)';
  } else if (trigger === 'daily') {
    triggerLine = '$trigger = New-ScheduledTaskTrigger -Daily -At (Get-Date).Date';
  } else {
    triggerLine = '$trigger = New-ScheduledTaskTrigger -AtLogOn';
  }
  const exe = spec.execute || 'powershell.exe';
  const args = spec.arguments || '';
  const text = [
    '$ErrorActionPreference = \'Stop\'',
    '$taskName = ' + decodeExpr(b64(name)),
    '$execute = ' + decodeExpr(b64(exe)),
    '$arguments = ' + decodeExpr(b64(args)),
    '$description = ' + decodeExpr(b64(spec.description || 'QQ Bot installer managed task')),
    triggerLine,
    '$action = New-ScheduledTaskAction -Execute $execute -Argument $arguments',
    '$principal = New-ScheduledTaskPrincipal -UserId ($env:USERDOMAIN + \'\\\' + $env:USERNAME) -LogonType Interactive -RunLevel Limited',
    '$settings = New-ScheduledTaskSettingsSet -StartWhenAvailable -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -ExecutionTimeLimit (New-TimeSpan -Minutes 10)',
    'Unregister-ScheduledTask -TaskName $taskName -Confirm:$false -ErrorAction SilentlyContinue',
    'Register-ScheduledTask -TaskName $taskName -Action $action -Trigger $trigger -Principal $principal -Settings $settings -Description $description | Out-Null',
    '$found = Get-ScheduledTask -TaskName $taskName -ErrorAction SilentlyContinue',
    'if ($null -eq $found) { throw \'REGISTER_VERIFY_FAILED\' }',
    'Write-Output (\'REGISTERED=\' + $found.TaskName)',
  ].join('\r\n') + '\r\n';
  return assertAscii(text);
}

function makeUnregisterScript(names) {
  const list = (Array.isArray(names) ? names : [names]).map((n) => "'" + b64(n) + "'").join(',');
  const text = [
    '$ErrorActionPreference = \'Stop\'',
    '$names = @(' + list + ') | ForEach-Object { [Text.Encoding]::UTF8.GetString([Convert]::FromBase64String($_)) }',
    'foreach ($taskName in $names) {',
    '  Unregister-ScheduledTask -TaskName $taskName -Confirm:$false -ErrorAction SilentlyContinue',
    '  $found = Get-ScheduledTask -TaskName $taskName -ErrorAction SilentlyContinue',
    '  if ($null -ne $found) { throw (\'UNREGISTER_VERIFY_FAILED=\' + $taskName) }',
    '  Write-Output (\'UNREGISTERED=\' + $taskName)',
    '}',
  ].join('\r\n') + '\r\n';
  return assertAscii(text);
}

function makeVerifyScript(names) {
  const list = (Array.isArray(names) ? names : [names]).map((n) => "'" + b64(n) + "'").join(',');
  const text = [
    '$names = @(' + list + ') | ForEach-Object { [Text.Encoding]::UTF8.GetString([Convert]::FromBase64String($_)) }',
    'foreach ($taskName in $names) {',
    '  $found = Get-ScheduledTask -TaskName $taskName -ErrorAction SilentlyContinue',
    '  if ($null -ne $found) { Write-Output (\'EXISTS=\' + $found.TaskName) } else { Write-Output (\'MISSING=\' + $taskName) }',
    '}',
  ].join('\r\n') + '\r\n';
  return assertAscii(text);
}

function makeHeartbeatScript(targetFile, note) {
  const text = [
    '$ErrorActionPreference = \'Stop\'',
    '$target = ' + decodeExpr(b64(targetFile)),
    '$note = ' + decodeExpr(b64(note || 'sandbox task heartbeat')),
    '$dir = Split-Path -Parent $target',
    'if (-not (Test-Path $dir)) { New-Item -ItemType Directory -Force -Path $dir | Out-Null }',
    '$obj = [ordered]@{ at = (Get-Date).ToString(\'o\'); note = $note }',
    '$obj | ConvertTo-Json -Compress | Out-File -FilePath $target -Encoding utf8',
    'Write-Output \'HEARTBEAT_OK\'',
  ].join('\r\n') + '\r\n';
  return assertAscii(text);
}

function makeWatchdogScript(options) {
  const opts = options || {};
  const target = opts.logFile || path.join(require('node:os').tmpdir(), 'qqbot-watchdog.json');
  const mode = opts.mode || 'watchdog';
  const text = [
    '$ErrorActionPreference = \'Stop\'',
    '$target = ' + decodeExpr(b64(target)),
    '$mode = ' + decodeExpr(b64(mode)),
    '$dir = Split-Path -Parent $target',
    'if (-not (Test-Path $dir)) { New-Item -ItemType Directory -Force -Path $dir | Out-Null }',
    '$obj = [ordered]@{ at = (Get-Date).ToString(\'o\'); mode = $mode; status = \'invoked\'; detail = \'scheduled task action executed; probes are read from installer state\' }',
    '$obj | ConvertTo-Json -Compress | Out-File -FilePath $target -Encoding utf8',
    'Write-Output \'WATCHDOG_ACTION_OK\'',
  ].join('\r\n') + '\r\n';
  return assertAscii(text);
}

function writeScript(file, text) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const ascii = assertAscii(text);
  fs.writeFileSync(file, Buffer.from(ascii, 'ascii'), { encoding: 'ascii' });
  const bytes = fs.readFileSync(file);
  if (bytes[0] === 0xEF || !asciiOnly(bytes.toString('ascii'))) throw new Error('脚本写入校验失败：非 ASCII 或带 BOM');
  return file;
}

function runPowerShell(scriptFile, timeoutMs) {
  return new Promise((resolve) => {
    execFile('powershell.exe', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-NonInteractive', '-File', scriptFile],
      { windowsHide: true, timeout: timeoutMs || 30000, encoding: 'utf8', maxBuffer: 4 * 1024 * 1024 },
      (error, stdout, stderr) => resolve({
        ok: !error,
        exitCode: error ? (error.code || 1) : 0,
        stdout: String(stdout || '').trim(),
        stderr: String(stderr || '').trim(),
        message: error ? error.message : '',
      }));
  });
}

function registerManagedTasks(options) {
  const opts = options || {};
  const dir = opts.scriptDir;
  const names = taskNames(!!opts.sandbox);
  const results = [];
  const specs = [
    { key: 'autostart', name: names.autostart, trigger: 'logon', description: 'QQ Bot autostart at logon' },
    { key: 'watchdog', name: names.watchdog, trigger: 'interval', intervalMinutes: 5, description: 'QQ Bot watchdog every 5 minutes' },
    { key: 'revive', name: names.revive, trigger: 'interval', intervalMinutes: 10, description: 'QQ Bot revive check every 10 minutes' },
  ];
  for (const spec of specs) {
    if (opts[spec.key] === false) continue;
    const script = path.join(dir, spec.key + '-register.ps1');
    writeScript(script, makeRegisterScript({
      name: spec.name,
      trigger: spec.trigger,
      intervalMinutes: spec.intervalMinutes,
      description: spec.description,
      execute: 'powershell.exe',
      arguments: '-NoProfile -ExecutionPolicy Bypass -NonInteractive -File "' + opts.actionFile + '"',
    }));
    results.push({ key: spec.key, name: spec.name, result: null, script });
  }
  return { names, results };
}

module.exports = {
  b64, encodedCommand, assertAscii, asciiOnly, taskNames,
  makeRegisterScript, makeUnregisterScript, makeVerifyScript,
  makeHeartbeatScript, makeWatchdogScript, writeScript, runPowerShell, registerManagedTasks,
};
