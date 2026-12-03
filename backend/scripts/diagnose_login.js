const { spawn } = require('child_process');
const path = require('path');
const fs = require('fs');

const CHROME_PATH = 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe';
const DEBUG_PORT = 9224;

function delay(ms) {
  return new Promise(r => setTimeout(r, ms));
}

async function diagnose() {
  const tempProfile = path.join(process.env.TEMP || 'C:\\Temp', 'diag_chrome_' + Date.now());
  const proc = spawn(CHROME_PATH, [
    '--headless=new',
    `--remote-debugging-port=${DEBUG_PORT}`,
    `--user-data-dir=${tempProfile}`,
    'about:blank'
  ]);

  await delay(1000);

  const res = await fetch(`http://127.0.0.1:${DEBUG_PORT}/json/list`);
  const pages = await res.json();
  const wsUrl = pages[0].webSocketDebuggerUrl;

  const ws = new WebSocket(wsUrl);
  let id = 0;
  function send(method, params = {}) {
    return new Promise(r => {
      const curId = ++id;
      const handler = event => {
        const d = JSON.parse(event.data);
        if (d.id === curId) {
          ws.removeEventListener('message', handler);
          r(d.result);
        }
      };
      ws.addEventListener('message', handler);
      ws.send(JSON.stringify({ id: curId, method, params }));
    });
  }

  await new Promise(r => ws.onopen = r);
  ws.onmessage = e => {
    const d = JSON.parse(e.data);
    if (d.method === 'Runtime.consoleAPICalled') {
      console.log('[BROWSER CONSOLE]', d.params.type, d.params.args.map(a => a.value || a.description).join(' '));
    }
  };

  await send('Runtime.enable');
  await send('Page.enable');

  await send('Page.navigate', { url: 'http://127.0.0.1:5000/login' });
  await delay(1000);

  console.log('[*] Logging in...');
  await send('Runtime.evaluate', {
    expression: `(async () => {
      await window.Auth.login('admin@performance.edu', 'SuperAdmin@2026');
      window.location.href = '/admin';
    })()`,
    awaitPromise: true
  });

  await delay(2000);

  const curUrl = await send('Runtime.evaluate', {
    expression: 'window.location.href',
    returnByValue: true
  });
  console.log('[*] Current URL after /admin navigation:', curUrl.result?.value);

  const adminName = await send('Runtime.evaluate', {
    expression: 'document.querySelector(".user-display-name")?.textContent',
    returnByValue: true
  });
  console.log('[*] User display name:', adminName.result?.value);

  ws.close();
  proc.kill();
  try { fs.rmSync(tempProfile, { recursive: true, force: true }); } catch (e) {}
}

diagnose();
